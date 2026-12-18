"""Record two hands' test answers on the pinned engine over stdio, without opening a listening socket.

Run: python3 scripts/record_two_hands.py --frost /path/to/frost
The Rust integration test records through the editor door with RECORD_TWO_HANDS.
"""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent


def record(frost, output):
    with tempfile.TemporaryDirectory(prefix="two-hands-") as folder:
        root = Path(folder)
        for name in ["game.toml", "demo.toml", "demo.luau"]:
            shutil.copy(ROOT / "crates/ide-engine/tests/fixtures/first-2d" / name, root / name)
        game = root / "game.toml"
        game.write_text(game.read_text().replace(
            'scripts = ["demo.luau"]\n',
            'scripts = ["demo.luau"]\nreplay = { steps = 360, checksum = "0000000000000000" }\n',
        ).replace("[input]\n", "[tuning]\nledge = 0\n\n[input]\n"))
        subprocess.run([frost, "test", "--write", str(game)], check=True, stdout=subprocess.DEVNULL)
        process = subprocess.Popen(
            [frost, "serve", str(game)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, text=True,
        )
        number = 0

        def call(method, params):
            nonlocal number
            number += 1
            process.stdin.write(json.dumps(dict(jsonrpc="2.0", id=number, method=method, params=params)) + "\n")
            process.stdin.flush()
            while True:
                line = process.stdout.readline()
                if not line:
                    raise RuntimeError(process.stderr.read())
                answer = json.loads(line)
                if answer.get("id") == number:
                    if "error" in answer:
                        raise RuntimeError(answer["error"])
                    return answer["result"]

        try:
            lip = call("copy.make", dict(name="lip", about="A lip on the ledge, 4 px"))
            file = Path(lip["folder"]) / "game.toml"
            file.write_text(file.read_text().replace("ledge = 0", "ledge = 4"))
            thud = call("copy.make", dict(name="thud", about="The hero falls faster by the ledge"))
            file = Path(thud["folder"]) / "demo.luau"
            file.write_text(file.read_text().replace(
                "    vy -= TUNING.gravity * dt\n",
                "    vy -= TUNING.gravity * dt\n    if tuning.ledge then vy -= tuning.ledge * 60 * dt end\n",
            ))
            listed = call("copy.list", {})
            alone = {copy: call("change.test", dict(copy=copy, says=[])) for copy in ["lip", "thud"]}
            together = call("change.test", {"copy": "thud", "says": [], "with": [{"copy": "lip"}]})
            assert all(a["passes"] for a in alone.values()) and together["passes"] is False
            assert together["differs"]["entity"] == "player"
            assert together["differs"]["value"] != together["differs"]["was"]
            assert together["differs"]["writer"]
            assert together["on"]["with"] == ["lip"]
            assert [h["copy"] for h in together["hands"]] == ["lip", "thud"]
            assert {line["path"] for line in together["hands"][0]["lines"]}.isdisjoint(
                line["path"] for line in together["hands"][1]["lines"]
            )
            # Match the door's value-as-text contract; record the transport explicitly.
            for answer in [*alone.values(), together]:
                for key in ["value", "was"]:
                    if key in (answer.get("differs") or {}):
                        value = answer["differs"][key]
                        answer["differs"][key] = value if isinstance(value, str) else json.dumps(value)
            out = {
                "engine": subprocess.check_output([frost, "--version"], text=True).strip(),
                "transport": "stdio; no listening socket", "list": listed,
                "alone": alone, "together": together,
            }
            Path(output).write_text(json.dumps(out, indent=2).replace(folder, "{root}") + "\n")
            print("Two alone tests pass; together fails at step", together["differs"]["step"])
        finally:
            process.stdin.close()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frost", required=True)
    parser.add_argument("--output", help="left out: two-hands-rN.json, N the revision `frost --version` says")
    args = parser.parse_args()
    if args.output is None:
        import re

        version = subprocess.check_output([args.frost, "--version"], text=True)
        found = re.search(r"\br\d+\b", version)
        assert found, f"no revision in {version!r}"
        args.output = str(ROOT / f"e2e/fixtures/studio/two-hands-{found.group(0)}.json")
    record(args.frost, args.output)
