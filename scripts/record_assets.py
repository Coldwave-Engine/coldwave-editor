#!/usr/bin/env python3
"""Run real_assets.rs's two recording recipes over stdio (no listening socket).

python3 scripts/record_assets.py --frost /path/to/frost
All answers are recorded unmodified. FROST_CACHE=off avoids the system cache. The files are
named by the engine's revision as `frost --version` says it: sources-rN.json and
assets-cooked-rN.json.
"""
import argparse
from contextlib import contextmanager
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent


def revision(version):
    """The revision `frost --version` names (`r274`), which a recording's file is named by."""
    found = re.search(r"\br\d+\b", version)
    assert found, f"no revision in {version!r}"
    return found.group(0)


@contextmanager
def served(frost, game, extra_args=()):
    with tempfile.TemporaryFile(mode="w+") as errors:
        process = subprocess.Popen(
            [str(frost), "serve", str(game), *extra_args], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, stderr=errors, text=True,
            env=dict(os.environ, FROST_CACHE="off"),
        )
        number = 0

        def ask(method, **params):
            nonlocal number
            number += 1
            process.stdin.write(json.dumps(dict(
                jsonrpc="2.0", id=number, method=method, params=params,
            )) + "\n")
            process.stdin.flush()
            for line in process.stdout:
                answer = json.loads(line)
                if answer.get("id") != number:
                    continue
                if "error" in answer:
                    raise RuntimeError(answer["error"])
                return answer["result"]
            errors.seek(0)
            raise RuntimeError(errors.read())

        try:
            yield ask
        finally:
            process.stdin.close()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=10)
            process.stdout.close()


def record(frost, output):
    version = subprocess.check_output([str(frost), "--version"], text=True).strip()
    rev = revision(version)
    with tempfile.TemporaryDirectory(prefix="assets-") as folder:
        root = Path(folder)
        car = root / "car"
        shutil.copytree(ROOT / "crates/ide-engine/tests/fixtures/car-3d", car)
        with served(frost, car / "game.toml") as ask:
            car_answers = {
                "sources": ask("assets.sources"),
                "cooked": {p: ask("assets.cooked", path=p) for p in ["box.glb", "wheel.glb"]},
            }
        (car / "wheel.glb.from.toml").write_text(
            'by = "brought"\nfrom = "a model pack from a friend"\n',
        )
        (car / "box.glb.from.toml").write_text(
            'by = "service"\nservice = "stub"\nmodel = "box-maker"\nasked = "a box"\nseed = 7\n',
        )
        with served(frost, car / "game.toml") as ask:
            sources = {
                "engine": version,
                "made": "scripts/record_assets.py repeats real_assets.rs's sources recipe: car-3d over stdio with wheel.glb brought/from and box.glb service/model/asked/seed notes; assets.sources and assets.from for wheel.glb, box.glb and drive.luau. FROST_CACHE=off; no socket.",
                "sources": ask("assets.sources"),
                "from": {p: ask("assets.from", path=p) for p in ["wheel.glb", "box.glb", "drive.luau"]},
            }
        output.mkdir(parents=True, exist_ok=True)
        (output / f"sources-{rev}.json").write_text(json.dumps(sources, indent=2) + "\n")
        print(f"Recorded sources-{rev}.json", flush=True)
        ballast = root / "ballast"
        subprocess.run([str(frost), "new", str(ballast), "--template", "ballast"], check=True)
        (ballast / "art/hero.atlas.toml").write_text(
            'sheet = "hero.png"\ngrid = [16, 24]\nnames = ["idle", "run_0", "run_1", "run_2", "run_3", "jump", "fall", "hurt"]\n',
        )
        game = ballast / "game.toml"
        original = game.read_text()
        named = original.replace('images = ["art/things.png"]', 'images = ["art/things.png", "art/hero.atlas.toml"]')
        assert named != original, "the template's images list moved"
        game.write_text(named)
        with served(frost, game) as ask:
            assets = {
                "engine": version,
                "made": "scripts/record_assets.py repeats real_assets.rs's cooked recipe: car-3d models, ballast with hero.atlas.toml added to images, its atlas, tiles and jump sound. Unmodified assets.sources/assets.cooked answers over stdio; FROST_CACHE=off; no socket.",
                "car": car_answers,
                "ballast": {
                    "sources": ask("assets.sources"),
                    "cooked": {p: ask("assets.cooked", path=p) for p in [
                        "art/hero.atlas.toml", "art/tiles.png", "sounds/jump.wav",
                    ]},
                },
            }
        (output / f"assets-cooked-{rev}.json").write_text(json.dumps(assets, indent=2) + "\n")
        print(f"Recorded assets-cooked-{rev}.json", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frost", required=True, type=Path)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "e2e/fixtures/studio")
    args = parser.parse_args()
    record(args.frost, args.output_dir)
