#!/usr/bin/env python3
"""Moves the engine pin: one command from an engine commit (or a release already built) to a
tree whose tests read the new engine, checked.

    python3 scripts/engine_pin.py --engine ../coldwave --commit COMMIT
    python3 scripts/engine_pin.py --release ~/.cache/coldwave/release/out/coldwave-0.0.1-rN-macos-arm64-csharp

With `--commit` it builds the engine's release with C# from that commit first (the engine's
`scripts/release --no-phones`, in a worktree of the engine checkout `--engine` names, into
`--out`): what it needs from the machine is the engine's script's to say (FROST_WABT, cmake,
emcc, FROST_CSHARP_WEB_PACKAGES). Its proof is the engine's; a release whose players and
archives were packed is pinned even when a later step of that proof stopped, and the script
says so. With `--release` it takes that folder as it is.

Then, in this tree:

1. `git config verify.frost` names the release's `frost`.
2. The six recordings the tests read are made again on it (copies, copies-keep, sources,
   two-hands, assets-cooked, arm-3d), and the old ones are removed.
3. Every place that names the pinned build or its recordings names the new one:
   `PINNED_ENGINE`, the landing's version, AGENTS.md, docs/fork/verify.md and phone.md,
   the recordings' names in the tests. A note of when the engine first gave something
   ("engine r457 on") is history and stays.
4. The narrow checks: the unit tests that read the recordings, and the engine crate's tests
   against the real engine.

It commits nothing: read `git status`, look at what the recordings changed, and commit with
the gate. A test that fails here is the new engine's answer differing from what the editor
expects: read it before anything is changed to make it pass.
"""

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "e2e/fixtures/studio"
RECORDINGS = ["copies", "copies-keep", "sources", "two-hands", "assets-cooked", "arm-3d"]
# The unit tests that read a recording, run after it is made again.
READERS = [
    "src/features/studio/copyWordsR258.test.ts",
    "src/features/studio/landing.test.ts",
    "src/features/studio/fidelityTwoHands.test.tsx",
    "src/features/studio/twoHandsValues.test.tsx",
    "src/features/studio/frames3d.test.ts",
    "src/features/studio/inspectorR289.test.tsx",
    "src/features/studio/shapes3d.test.ts",
    "src/features/studio/ModelPaint.test.tsx",
    "src/features/studio/assetsCooked.test.ts",
    "src/features/studio/enginePin.test.ts",
]
PINNED = re.compile(r'PINNED_ENGINE = "([^"]+)"')


def say(line):
    print(line, flush=True)


def run(command, **kwargs):
    say("  $ " + " ".join(str(part) for part in command))
    subprocess.run(command, check=True, **kwargs)


def version_of(frost):
    """`0.0.1 r487 (commit bdbc44c9da50, source 2e41cc357074e2eb)`: what `frost --version` says, without
    `frost ` and the C# marks, as PINNED_ENGINE writes it."""
    said = subprocess.run([str(frost), "--version"], check=True, capture_output=True, text=True).stdout.strip()
    line = said.removeprefix("frost ").replace(" +csharp", "").replace(" +dotnet", "").strip()
    if "+csharp" not in said:
        sys.exit(f"engine_pin: {frost} is built without C# ({said}); pin the release whose folder ends in -csharp")
    return line


def revision(line):
    return re.search(r"\br\d+\b", line).group(0)


def build(engine, commit, out):
    """The engine's release with C# from `commit`, in a worktree of `engine`; its folder."""
    commit = subprocess.run(["git", "-C", str(engine), "rev-parse", "--short=8", commit], check=True,
                            capture_output=True, text=True).stdout.strip()
    worktree = engine.parent / f"{engine.name}-wt" / f"pin-{commit}"
    if not worktree.exists():
        run(["git", "-C", str(engine), "worktree", "add", "--detach", str(worktree), commit])
    log = out / f"release-{commit}.log"
    say(f"building the engine's release at {commit} (log: {log})")
    with open(log, "w") as written:
        done = subprocess.run([sys.executable, "scripts/release", "--out", str(out), "--no-phones"],
                              cwd=worktree, stdout=written, stderr=subprocess.STDOUT)
    built = sorted(out.glob("coldwave-*-csharp/frost"), key=lambda p: p.stat().st_mtime)
    if not built or built[-1].stat().st_mtime < log.stat().st_ctime - 5:
        sys.exit(f"engine_pin: the release did not pack its folder with C#; read {log}")
    if done.returncode != 0:
        say(f"  the release's proof stopped after the folder was packed: {log.read_text().strip().splitlines()[-1]}")
    return built[-1].parent


def rename_everywhere(old_line, new_line):
    old, new = revision(old_line), revision(new_line)
    tracked = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, check=True, capture_output=True, text=True).stdout
    skip = ("e2e/fixtures/", "src/platform/locales/", ".coldwave/", "src/bindings.ts")
    changed = []
    for name in filter(None, tracked.split("\0")):
        if name.startswith(skip) or not name.endswith((".ts", ".tsx", ".rs", ".md", ".py")):
            continue
        path = ROOT / name
        if path.is_symlink():
            continue
        text = path.read_text()
        after = text.replace(old_line, new_line)
        after = re.sub(rf"\b({'|'.join(map(re.escape, RECORDINGS))})-{old}\.json", rf"\1-{new}.json", after)
        after = after.replace(f'engine {old}")', f'engine {new}")')
        after = after.replace(f"The pin is {old}:", f"The pin is {new}:")
        after = after.replace(f"gate ({old})", f"gate ({new})")
        after = after.replace(f"the pinned engine {old}.", f"the pinned engine {new}.")
        after = re.sub(rf"^{old} \(`", f"{new} (`", after, flags=re.M)
        if after != text:
            path.write_text(after)
            changed.append(name)
    return changed


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--release", type=Path, help="a release folder with C# already built")
    parser.add_argument("--engine", type=Path, help="the engine's checkout, to build the release from --commit")
    parser.add_argument("--commit", help="the engine commit to pin (with --engine)")
    parser.add_argument("--out", type=Path, default=Path.home() / ".cache/coldwave/release/out")
    parser.add_argument("--no-checks", action="store_true", help="leave the narrow checks out")
    args = parser.parse_args()
    if bool(args.release) == bool(args.commit):
        parser.error("give --release, or --engine and --commit")
    folder = args.release or build(args.engine.expanduser(), args.commit, args.out.expanduser())
    frost = folder.expanduser().resolve() / "frost"
    new_line = version_of(frost)
    old_line = PINNED.search((ROOT / "e2e/studioFixture.ts").read_text()).group(1)
    old, new = revision(old_line), revision(new_line)
    say(f"the pin moves from {old_line} to {new_line}")
    if old == new:
        sys.exit("engine_pin: that is the pinned engine already")

    run(["git", "config", "verify.frost", str(frost)], cwd=ROOT)

    say("making the recordings again")
    env = dict(os.environ, FROST_CACHE="off", CARGO_INCREMENTAL="0")
    for recipe in ["copies", "copies-keep"]:
        run([sys.executable, "scripts/record_copies.py", "--frost", frost, "--recipe", recipe], cwd=ROOT, env=env)
    run([sys.executable, "scripts/record_two_hands.py", "--frost", frost], cwd=ROOT, env=env)
    run([sys.executable, "scripts/record_assets.py", "--frost", frost], cwd=ROOT, env=env)
    arm = FIXTURES / f"arm-3d-{new}.json"
    run(["cargo", "test", "-q", "-p", "ide-engine", "--test", "real_arm"], cwd=ROOT,
        env=dict(env, RECORD_ARM=str(arm), FROST_BIN=str(frost)))
    for name in RECORDINGS:
        if not (FIXTURES / f"{name}-{new}.json").is_file():
            sys.exit(f"engine_pin: {name}-{new}.json was not made")
        if (FIXTURES / f"{name}-{old}.json").is_file():
            run(["git", "rm", "-q", f"e2e/fixtures/studio/{name}-{old}.json"], cwd=ROOT)
    run(["git", "add", "e2e/fixtures/studio"], cwd=ROOT)

    changed = rename_everywhere(old_line, new_line)
    say(f"named {new} in {len(changed)} files")

    if not args.no_checks:
        say("the narrow checks")
        run(["pnpm", "exec", "vitest", "run", *READERS], cwd=ROOT)
        run(["cargo", "test", "-q", "-p", "ide-engine"], cwd=ROOT, env=dict(env, FROST_BIN=str(frost)))
    say(f"done: the tree pins {new}. Read `git status` and the recordings' diff, then commit and run the gate.")


if __name__ == "__main__":
    main()
