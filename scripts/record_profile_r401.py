#!/usr/bin/env python3
"""Record what the engine's profiler answers on a flat game and a 3D one, over its streams.

The Profiler's browser specs read these answers (e2e/fixtures/studio/profile-r401.json): the
step's spans, the frame's spans and the graphics card's passes, the frames kept, the summary,
the spikes and the passes as compiled. Each game is copied to a temporary folder and served
with `frost serve`, played a number of steps with a picture drawn every few, then asked.
Nothing is written to the games themselves.

    python3 scripts/record_profile_r401.py FROST OUTPUT
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "crates/ide-engine/tests/fixtures"
STEPS = 240
PICTURE_EVERY = 4


class Engine:
    def __init__(self, frost: Path, game: Path, errors):
        self.process = subprocess.Popen(
            [str(frost), "serve", str(game)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors,
            text=True, env=dict(os.environ, FROST_CACHE="off"),
        )
        self.errors = errors
        self.id = 0

    def ask(self, method, params):
        self.id += 1
        self.process.stdin.write(json.dumps(dict(jsonrpc="2.0", id=self.id, method=method, params=params)) + "\n")
        self.process.stdin.flush()
        for line in self.process.stdout:
            answer = json.loads(line)
            if answer.get("id") != self.id:
                continue
            if "error" in answer:
                return {"error": answer["error"]}
            return answer["result"]
        self.errors.seek(0)
        raise RuntimeError(self.errors.read())

    def close(self):
        self.process.stdin.close()
        try:
            self.process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.process.terminate()
            self.process.wait(timeout=10)


def record(frost: Path, folder: str, project: str, temp: Path) -> dict:
    game = temp / folder
    shutil.copytree(FIXTURES / folder, game)
    with (temp / f"{folder}.log").open("w+") as errors:
        engine = Engine(frost, game / project, errors)
        try:
            said = {"profile.frame (none yet)": engine.ask("profile.frame", {})}
            for step in range(1, STEPS + 1):
                engine.ask("game.step", {"steps": 1})
                if step % PICTURE_EVERY == 0:
                    # A picture drawn is a frame of the profiler's; its pixels are not kept here.
                    engine.ask("frame.capture", {})
            # The graphics card's times come back a few frames late: pictures at the last step bring them.
            for _ in range(4):
                engine.ask("frame.capture", {})
            worst = engine.ask("profile.steps", {})
            said.update({
                "game.info": engine.ask("game.info", {}),
                "profile.frame": engine.ask("profile.frame", {}),
                "profile.steps": worst,
                "profile.frames": engine.ask("profile.frames", {}),
                "profile.summary": engine.ask("profile.summary", {}),
                "profile.spikes": engine.ask("profile.spikes", {}),
                "render.passes": engine.ask("render.passes", {}),
            })
            slowest = (worst.get("worst") or [{}])[0].get("step") if isinstance(worst, dict) else None
            if slowest:
                said[f"profile.frame {{step: {slowest}}}"] = engine.ask("profile.frame", {"step": slowest})
            said[f"profile.frame {{step: {STEPS}}}"] = engine.ask("profile.frame", {"step": STEPS})
            return said
        finally:
            engine.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("frost", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="profile-r401-") as temp:
        answer = {
            "$comment": (
                "Answers of the engine's profiler, recorded by scripts/record_profile_r401.py over stdio "
                f"(frost serve, FROST_CACHE=off): {STEPS} steps, a picture drawn every {PICTURE_EVERY}th, "
                "on copies of the first-2d and lamp-3d fixtures. Times are this machine's at the time."
            ),
            "engine": subprocess.check_output([str(args.frost), "--version"], text=True).strip(),
            "flat": record(args.frost, "first-2d", "game.toml", Path(temp)),
            "depth": record(args.frost, "lamp-3d", "game.toml", Path(temp)),
        }
    args.output.write_text(json.dumps(answer, indent=2) + "\n")


if __name__ == "__main__":
    main()
