#!/usr/bin/env python3
"""Record the complete r258 car fixture in two passes. Requires a GPU and a join socket.

python3 scripts/record_car_r258.py --frost /path/to/frost
The first pass supplies the camera and car's actual transforms. The editor's own
camera operations derive all eight browser eyes; a second real_car pass records
them. Only a validated complete second pass atomically replaces the destination.
No engine answers or existing recording are used as substitute answers.
"""
import argparse
import base64
from decimal import Decimal
import json
import math
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import zlib

ROOT = Path(__file__).resolve().parent.parent
VERSION = "frost 0.0.1 r258 (commit 25dcea5b1494, source a4310254af6f133e)"
OLD = ROOT / "e2e/fixtures/studio/car-3d.json"
DESTINATION = ROOT / "e2e/fixtures/studio/car-3d-r258.json"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def host_float(text):
    """The recorder's serde_json default parser: integer significand, then f64 scaling.

    TypeScript derives the eyes and writes JSON; real_car reads that JSON through
    serde_json::Value, without float_roundtrip. Python's correctly rounded decimal
    parser can differ by one ULP. Derive the *host's* input here, without rounding
    the camera maths or allowing a tolerance in validation. Fail closed outside
    the short, finite decimals used by these eyes; no overflow-parser imitation.
    """
    sign, digits, exponent = Decimal(text).as_tuple()
    significand = int("".join(map(str, digits)))
    require(significand <= 2**64 - 1 and -308 <= exponent <= 308,
            f"eye number outside the host float derivation: {text}")
    number = float(significand)
    scale = float(f"1e{abs(exponent)}")
    number = number * scale if exponent >= 0 else number / scale
    require(math.isfinite(number), f"eye number outside the host float derivation: {text}")
    return -number if sign else number


def read_eyes(path):
    return json.loads(path.read_text(), parse_float=host_float)


def first_difference(recorded, derived, field=""):
    if isinstance(recorded, dict) and isinstance(derived, dict):
        for key in dict.fromkeys([*derived, *recorded]):
            at = f"{field}.{key}" if field else key
            if key not in recorded or key not in derived:
                return at
            difference = first_difference(recorded[key], derived[key], at)
            if difference is not None:
                return difference
    elif isinstance(recorded, list) and isinstance(derived, list):
        if len(recorded) != len(derived):
            return f"{field}.length"
        for i, (left, right) in enumerate(zip(recorded, derived)):
            difference = first_difference(left, right, f"{field}[{i}]")
            if difference is not None:
                return difference
    elif recorded != derived:
        return field
    return None


def png_complete(frame):
    data = base64.b64decode(frame["png"], validate=True)
    require(data[:8] == b"\x89PNG\r\n\x1a\n", "frame is not a PNG")
    offset, packed, ended = 8, bytearray(), False
    while offset < len(data):
        require(offset + 12 <= len(data), "truncated PNG chunk")
        size = struct.unpack_from(">I", data, offset)[0]
        kind = data[offset + 4:offset + 8]
        payload = data[offset + 8:offset + 8 + size]
        end = offset + 12 + size
        require(end <= len(data), "truncated PNG data")
        crc = struct.unpack_from(">I", data, end - 4)[0]
        require(zlib.crc32(kind + payload) == crc, "PNG checksum mismatch")
        if offset == 8:
            require(kind == b"IHDR" and size == 13, "missing PNG header")
            require(struct.unpack_from(">II", payload) == (frame["width"], frame["height"]), "PNG dimensions differ from frame")
        if kind == b"IDAT":
            packed.extend(payload)
        offset = end
        if kind == b"IEND":
            require(size == 0 and offset == len(data), "data after PNG end")
            ended = True
            break
    require(ended and packed, "incomplete PNG")
    decoder = zlib.decompressobj()
    pixels = decoder.decompress(bytes(packed)) + decoder.flush()
    require(pixels and decoder.eof and not decoder.unused_data, "incomplete PNG pixel stream")


def validate(data, eyes=None):
    require(data["engine"] == VERSION, "recording came from another engine")
    require(data["components"], "missing parts")
    for key in ("blame", "value", "made"):
        require(data["why20"][key], f"missing why20.{key}")
    for key in ("static", "noCollider", "wheel"):
        require(data["refused"][key], f"missing refusal {key}")
    turns = [(data["step20"], 20), (data["step120"], 120)]
    if eyes is not None:
        require(len(eyes) == 8, "expected eight derived eyes")
        require(data["eye20"] is not None and len(data["more20"]) == 7, "missing browser views")
        views = [data["eye20"], *data["more20"]]
        for i, (view, eye) in enumerate(zip(views, eyes)):
            difference = first_difference(view["asked"], eye)
            require(difference is None,
                    f"recorded eye differs from derived eye at eyes[{i}].{difference}; "
                    f"recorded={json.dumps(view['asked'], sort_keys=True)}; "
                    f"derived={json.dumps(eye, sort_keys=True)}")
            require((view["frame"]["width"], view["frame"]["height"]) == (eye["width"], eye["height"]), "eye picture has the wrong dimensions")
        turns.extend((view, 20) for view in views)
    for turn, step in turns:
        for key in ("values", "entities", "physics", "read", "boxes", "pick", "picks", "frame"):
            require(key in turn and turn[key] is not None, f"missing step {step} {key}")
        require(turn["values"].get("car") and turn["values"].get("eye"), "missing car or camera values")
        frame = turn["frame"]
        require(frame["step"] == step and turn["physics"]["step"] == step, "wrong recorded step")
        require(len(frame["viewProjection"]) == 16, "missing camera matrix")
        png_complete(frame)


def run(command, env):
    print("Running:", " ".join(map(str, command)), flush=True)
    subprocess.run(command, cwd=ROOT, env=env, check=True, timeout=900)


def record(frost, output):
    frost = frost.resolve(strict=True)
    require(output.resolve() != OLD.resolve(), "the old recording must be preserved")
    version = subprocess.check_output([str(frost), "--version"], text=True, timeout=30).strip()
    require(version == VERSION, f"expected {VERSION}; got {version}")
    env = dict(os.environ, FROST_BIN=str(frost), FROST_CACHE="off", CARGO_INCREMENTAL="0")
    env.pop("RECORD_CAR_EYE", None)
    command = ["nice", "-n", "15", "cargo", "test", "--offline", "-q", "-j", "4", "-p", "ide-engine", "--test", "real_car"]
    with tempfile.TemporaryDirectory(prefix="car-r258-") as directory:
        temp = Path(directory)
        first, eyes_file, complete = (temp / name for name in ("first.json", "eyes.json", "complete.json"))
        run(command, dict(env, RECORD_CAR=str(first)))
        validate(json.loads(first.read_text()))
        run(["pnpm", "exec", "vitest", "run", "src/features/studio/carRecording.test.ts"],
            dict(env, CAR_RECORDING_FIRST_PASS=str(first), CAR_RECORDING_EYES=str(eyes_file)))
        eyes = read_eyes(eyes_file)
        run(command, dict(env, RECORD_CAR=str(complete), RECORD_CAR_EYE=str(eyes_file)))
        data = json.loads(complete.read_text())
        validate(data, eyes)
        # Same-directory rename: failed commands/validation never touch the destination.
        output.parent.mkdir(parents=True, exist_ok=True)
        staged = None
        try:
            with tempfile.NamedTemporaryFile(dir=output.parent, prefix=".car-r258-", delete=False) as file:
                staged = Path(file.name)
                file.write(complete.read_bytes())
                file.flush()
                os.fsync(file.fileno())
            os.replace(staged, output)
        finally:
            if staged is not None:
                staged.unlink(missing_ok=True)
    print(f"Recorded all ten pictures, eight eyes and why20: {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frost", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=DESTINATION)
    args = parser.parse_args()
    try:
        record(args.frost, args.output.resolve())
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Car recording failed; destination was not replaced: {error}\n")
