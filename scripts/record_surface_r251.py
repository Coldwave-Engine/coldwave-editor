#!/usr/bin/env python3
"""Replay the surface fixture over the engine's streams; optionally record pictures for review."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("frost", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--pictures", action="store_true")
    args = parser.parse_args()
    seed = json.loads((ROOT / "e2e/fixtures/studio/surface-r251.json").read_text())
    with tempfile.TemporaryDirectory(prefix="surface-r251-") as temp:
        game = Path(temp) / "car"
        shutil.copytree(ROOT / "crates/ide-engine/tests/fixtures/car-3d", game)
        (game / "road.toml").write_text(seed["scene"])
        (game / "drive.luau").write_text("function step(dt) end\n")
        with (Path(temp) / "stderr.log").open("w+") as errors:
            process = subprocess.Popen(
                [str(args.frost), "serve", str(game / "game.toml")],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors,
                text=True, env=dict(os.environ, FROST_CACHE="off"),
            )
            def ask(method, params):
                process.stdin.write(json.dumps(dict(jsonrpc="2.0", id=1, method=method, params=params)) + "\n")
                process.stdin.flush()
                for line in process.stdout:
                    answer = json.loads(line)
                    if answer.get("id") != 1:
                        continue
                    if "error" in answer:
                        raise RuntimeError(answer["error"])
                    return answer["result"]
                errors.seek(0)
                raise RuntimeError(errors.read())
            try:
                before = ask("game.info", {})
                answer = {
                    "engine": subprocess.check_output([str(args.frost), "--version"], text=True).strip(),
                    "made": "scripts/record_surface_r251.py: car-3d with the scene below and no-op drive.luau; FROST_CACHE=off frost serve game.toml over standard streams, no port or join-file. No stepping.",
                    "scene": seed["scene"], "asked": seed["asked"],
                    "entities": ask("world.entities", {}),
                    "cooked": ask("assets.cooked", {"path": "box.glb"}),
                    "at": ask("frame.at", seed["asked"]),
                    "passes": ask("render.passes", {}),
                }
                if args.pictures:
                    answer["modelPicture"] = ask("assets.picture", {
                        "path": "box.glb", "width": 640, "height": 480, "yaw": 30, "pitch": 20,
                    })
                    answer["frame"] = ask("frame.capture", {})
                else:
                    answer["made"] += " No pictures drawn."
                after = ask("game.info", {})
                assert before["step"] == after["step"]
                assert before["checksum"] == after["checksum"]
                args.output.write_text(json.dumps(answer, indent=2) + "\n")
            finally:
                process.stdin.close()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.terminate()
                    process.wait(timeout=10)


if __name__ == "__main__":
    main()
