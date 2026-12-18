"""`./coldwave install`: the packages the lockfile pins, with whichever pnpm the machine has.

Upstream writes pnpm-lock.yaml with pnpm 11, which lists a patched package there as
`name: hash`. A pnpm before 11 expects `name: {hash, path}` and refuses a frozen install of
that file (ERR_PNPM_LOCKFILE_CONFIG_MISMATCH). The lockfile stays upstream's, byte for
byte: for an older pnpm the install runs against the same file with that one block in the
older layout, and the file is put back when the install ends.

Nothing an install runs may write git's hooks. Here they are the tracked `.githooks/`
(core.hooksPath), and upstream's simple-git-hooks writes them from its install step: on
7 Dec 2026 an install replaced pre-commit with upstream's and deleted pre-push, the gate. So
the install runs with that step told to stand down (SKIP_INSTALL_SIMPLE_GIT_HOOKS), and when
the hooks are not as they were before it, they are put back and the command fails.
"""
import os
from pathlib import Path
import re
import signal
import subprocess

LOCKFILE = "pnpm-lock.yaml"
WORKSPACE = "pnpm-workspace.yaml"
# The first pnpm that reads and writes the block as `name: hash`.
HASH_ONLY_FROM = 11
_BLOCK = re.compile(r"^patchedDependencies:\n((?:[ \t]+\S.*\n)+)", re.M)
_ENTRY = re.compile(r"^  (?P<name>'[^']+'|\"[^\"]+\"|[^\s:'\"][^\s:]*):[ \t]*(?P<value>\S.*)?$")


def _name(token):
    return token[1:-1] if token[:1] in "'\"" else token


def patch_paths(workspace_text):
    """The patch file of each patched package, as the workspace file names them."""
    block = _BLOCK.search(workspace_text)
    paths = {}
    for line in block.group(1).splitlines() if block else ():
        entry = _ENTRY.match(line)
        if entry and entry.group("value"):
            paths[_name(entry.group("name"))] = _name(entry.group("value"))
    return paths


def lockfile_for_older_pnpm(lock_text, workspace_text):
    """`lock_text` with its patched packages as a pnpm before 11 reads them.

    Entries already in that layout stay as they are. ValueError when a patched package
    has no patch file in the workspace file: the two files do not belong together.
    """
    block = _BLOCK.search(lock_text)
    if not block:
        return lock_text
    paths = patch_paths(workspace_text)
    lines = []
    for line in block.group(1).splitlines():
        entry = _ENTRY.match(line)
        if not entry or not entry.group("value"):
            lines.append(line)
            continue
        name = _name(entry.group("name"))
        if name not in paths:
            raise ValueError("No patch file is named for " + name + " in " + WORKSPACE)
        lines += ["  " + entry.group("name") + ":", "    hash: " + entry.group("value"), "    path: " + paths[name]]
    return lock_text[:block.start(1)] + "\n".join(lines) + "\n" + lock_text[block.end(1):]


def pnpm_major(run=subprocess.run):
    result = run(["pnpm", "--version"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=False)
    found = re.match(r"(\d+)\.", result.stdout.strip()) if result.returncode == 0 else None
    return int(found.group(1)) if found else None


HOOKS = ".githooks"


def hooks_snapshot(root):
    """{name: (bytes, mode)} of every file under .githooks/ (empty when there is none)."""
    folder = Path(root) / HOOKS
    if not folder.is_dir():
        return {}
    return {str(p.relative_to(folder)): (p.read_bytes(), p.stat().st_mode & 0o777)
            for p in sorted(folder.rglob("*")) if p.is_file()}


def restore_hooks(root, snapshot):
    """Puts .githooks/ back as `snapshot` had it; the names that differed, sorted."""
    folder = Path(root) / HOOKS
    now = hooks_snapshot(root)
    changed = sorted(name for name in set(now) | set(snapshot) if now.get(name) != snapshot.get(name))
    for name in changed:
        path = folder / name
        if name in snapshot:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(snapshot[name][0])
            path.chmod(snapshot[name][1])
        else:
            path.unlink()
    return changed


def install(root, error, offline=False, run=subprocess.run):
    hooks = hooks_snapshot(root)
    try:
        code = _install(root, error, offline, run)
    finally:
        changed = restore_hooks(root, hooks)
    if changed:
        raise error("The install rewrote git's hooks (" + ", ".join(HOOKS + "/" + n for n in changed)
                    + "); they are put back as they were. Something it ran writes hooks: find it before installing again.")
    return code


def _install(root, error, offline, run):
    command = ["pnpm", "install", "--frozen-lockfile"] + (["--offline"] if offline else [])
    major = pnpm_major(run)
    if major is None:
        raise error("pnpm is not installed or not on PATH.")
    # Upstream's simple-git-hooks writes git's hooks from its install step unless told not to.
    env = {**os.environ, "SKIP_INSTALL_SIMPLE_GIT_HOOKS": "1"}
    lockfile = Path(root) / LOCKFILE
    original = lockfile.read_bytes()
    try:
        older = lockfile_for_older_pnpm(original.decode("utf-8"), (Path(root) / WORKSPACE).read_text("utf-8")).encode("utf-8")
    except ValueError as problem:
        raise error(str(problem))
    if major >= HASH_ONLY_FROM or older == original:
        return run(command, cwd=root, check=False, env=env).returncode

    def stop(signum, _frame):
        raise SystemExit(128 + signum)

    before = {sig: signal.signal(sig, stop) for sig in (signal.SIGTERM, signal.SIGHUP)}
    try:
        lockfile.write_bytes(older)
        return run(command, cwd=root, check=False, env=env).returncode
    finally:
        lockfile.write_bytes(original)
        for sig, handler in before.items():
            signal.signal(sig, handler)


def register(commands, root, error):
    parser = commands.add_parser("install", help="install the packages the lockfile pins, with pnpm 10 or 11")
    parser.add_argument("--offline", action="store_true", help="resolve from the machine's store; download nothing")
    parser.set_defaults(run=lambda args: install(root, error, offline=args.offline))
