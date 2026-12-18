#!/usr/bin/env python3
"""Repeat the two r198 copy recipes with a real join file; requires local sockets.

python3 scripts/record_copies.py --frost /path/to/frost --recipe copies
python3 scripts/record_copies.py --frost /path/to/frost --recipe copies-keep
The latest recording of the recipe (RECIPE-rN.json, the highest N) supplies only the request
sequence, never a recorded answer. The new one is named by the engine's revision as
`frost --version` says it. Nothing is written to the output until the whole recipe succeeds.
"""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

from record_assets import ROOT, revision, served


def edit(path, before, after):
    text = path.read_text()
    assert before in text, f"{path.name} no longer contains {before!r}"
    path.write_text(text.replace(before, after, 1))


def play_as_agent(frost, file):
    process = subprocess.Popen(
        [str(frost), "mcp", "--join-file", file, "--who", "agent-a"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
    )

    def call(number, method, params):
        process.stdin.write(json.dumps(dict(jsonrpc="2.0", id=number, method=method, params=params)) + "\n")
        process.stdin.flush()
        for line in process.stdout:
            answer = json.loads(line)
            if answer.get("id") == number:
                if "error" in answer:
                    raise RuntimeError(answer["error"])
                return answer["result"]
        raise RuntimeError("The joined agent stopped before answering")

    try:
        call(1, "initialize", {
            "protocolVersion": "2024-11-05", "capabilities": {},
            "clientInfo": {"name": "agent-a", "version": "test"},
        })
        result = call(2, "tools/call", {"name": "game_step", "arguments": {"steps": 360}})
        assert result.get("isError") is False, result
    finally:
        process.stdin.close()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait(timeout=10)
        process.stdout.close()


def make_copies(ask, keep):
    copies = []
    recipes = [
        ("lip", "agent-a", "A wider last note", 16),
        ("paint", "agent-b", "Paint the platform", None),
    ]
    if not keep:
        recipes.append(("wider", "agent-c", "An even wider last note", 18))
    for name, who, about, width in recipes:
        copy = ask("copy.make", **{"name": name, "for": who, "about": about, "mode": "trial"})
        scene = Path(copy["folder"]) / "demo.toml"
        if width is None:
            edit(scene, "color = 0x5d616b", "color = 0x7d816b")
        else:
            before = "Transform = { x = 880, y = 118 }\nRect = { w = 14, h = 14, color = 0xd9b98a"
            edit(scene, before, before.replace("w = 14", f"w = {width}"))
        copies.append(copy)
    return copies


def replay(ask, requests):
    steps = []
    for request in requests:
        method, params = request["method"], request["params"]
        try:
            if method == "copy.wake":
                # The editor's wake command is game.info addressed to that copy.
                answer = ask("game.info", **params)["step"]
            else:
                answer = ask(method, **params)
                if method == "copy.give":
                    answer.pop("file", None)  # The door never exposes the join file.
        except RuntimeError as error:
            # Only the recorded conflict is expected to be a protocol refusal.
            if method != "copy.land" or params.get("copy") != "wider":
                raise
            answer = error.args[0]
            assert isinstance(answer, dict) and answer.get("data", {}).get("code") == "E0477", answer
        steps.append({"method": method, "params": params, "answer": answer})
    return steps


def latest(recipe):
    """The recording of RECIPE of the latest revision, whose requests are made again."""
    folder = ROOT / "e2e/fixtures/studio"
    found = sorted(folder.glob(f"{recipe}-r[0-9]*.json"), key=lambda p: int(p.stem.rsplit("-r", 1)[1]))
    assert found, f"no recording of {recipe} to take the requests from"
    return found[-1]


def record(frost, recipe, output):
    seed = json.loads(latest(recipe).read_text())
    keep = recipe == "copies-keep"
    version = subprocess.check_output([str(frost), "--version"], text=True).strip()
    output = output or ROOT / f"e2e/fixtures/studio/{recipe}-{revision(version)}.json"
    with tempfile.TemporaryDirectory(prefix="copies-") as folder:
        root = Path(folder) / "game"
        shutil.copytree(ROOT / "crates/ide-engine/tests/fixtures/first-2d", root)
        game = root / "game.toml"
        edit(game, 'scripts = ["demo.luau"]\n',
             'scripts = ["demo.luau"]\nreplay = { steps = 360, checksum = "0000000000000000" }\n')
        subprocess.run([str(frost), "test", "--write", str(game)], check=True, stdout=subprocess.DEVNULL)
        join_args = ["--join-file", str(Path(folder) / "join.json")]
        answer = {
            "engine": version,
            "made": f"scripts/record_copies.py --recipe {recipe}: first-2d with its run recorded; lip last-note width 16, paint platform colour 0x7d816b, wider last-note width 18 for copies only. Copies have agent-a/b/c hands. Repeats the r198 request sequence over stdio with real join files; copies joins agent-a and plays 360, copies-keep steps 30, parks, wakes, gives to c2, lands and restarts. Root replaced by {{root}}; copy.give join file omitted; copy.wake reduced to step.",
        }
        with served(frost, game, join_args) as ask:
            copies = make_copies(ask, keep)
            if keep:
                answer["session"] = replay(ask, seed["session"])
            else:
                play_as_agent(frost, copies[0]["file"])
                answer["steps"] = replay(ask, seed["steps"])
        if keep:
            with served(frost, game, join_args) as ask:
                answer["servedAgain"] = replay(ask, seed["servedAgain"])
        output.write_text(json.dumps(answer, indent=2).replace(str(root), "{root}") + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frost", required=True, type=Path)
    parser.add_argument("--recipe", choices=["copies", "copies-keep"], required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    record(args.frost, args.recipe, args.output)
