"""The gate's record: the checks that passed whole on exactly these inputs, so that a run on
the same inputs does not run them again. The engine's gate keeps the same record
(its scripts/affected); this is it in the editor's idiom, without the engine's rules of what
a change reaches: here a check counts for a tree only when it passed on that very tree.

THE KEY. A line is kept under the tree (every tracked and new file as the run found it, so a
commit message, an amend or a rebase that changes no file is the same key and any changed
byte is another), the machine, the environment but `NOISE` (a session's, a terminal's and the
runner's own variables), and the tools: node, pnpm, rustc, cargo, the Playwright browsers,
the packages installed (pnpm's own record of them) and the engine the tests run (its bytes).
A line of another key serves nothing, and says which variable or tool differs.

WHAT IS PUT ON RECORD. A check that passed and whose output says nothing was left unchecked
(`UNCHECKED`: a test SKIPPED, a claim NOT JUDGED, unittest's `skipped=`): such a pass is said
and never served. Nothing at all when a file changed while the run went on.

THE FILE. One JSON line a run, appended in one write, in git's common folder of this
repository (shared by its worktrees, never committed), or where COLDWAVE_GATE_RECORD says. A
line that is not one of ours (half written, another program's) is left out and said.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

NOISE = {
    "_", "PWD", "OLDPWD", "SHLVL", "PATH", "MANPATH", "COLORTERM", "OSLogRateLimit", "GIT_EDITOR",
    "SECURITYSESSIONID", "COMMAND_MODE", "LaunchInstanceID", "SCCACHE_CACHE_SIZE",
    "CARGO_BUILD_JOBS", "RUST_TEST_THREADS", "HEAVY_FIRST", "HEAVY_SLOTS",
    "COLDWAVE_GATE_RECORD", "COLDWAVE_E2E_WORKERS", "OPENIDEA_E2E_PORT",
}
NOISE_STARTS = ("CLAUDE", "AI_AGENT", "REX_", "OSC", "STARSHIP_", "XPC_", "__CF", "SSH_", "TERM", "ITERM", "LC_TERMINAL", "VSCODE_", "LAND_", "TMUX")

# A line of a check's output that says it left something unchecked: one that starts with one
# of these words, a claim NOT JUDGED anywhere in a line (vitest puts its own words before it),
# and unittest's count of the tests it skipped.
UNCHECKED = re.compile(r"^\s*(SKIPPED|skipped|NOT RUN|NOT HELD|NOT LINTED|NOT JUDGED|LEFT OUT)[ :]|NOT JUDGED:|\(skipped=\d+\)")


def unchecked(text):
    """The lines of a check's output that say it left something unchecked."""
    return [line.strip() for line in text.split("\n") if UNCHECKED.search(line)]


def noise(name):
    return name in NOISE or name.startswith(NOISE_STARTS)


def short(text):
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def git(root, *args, env=None):
    return subprocess.run(["git", "-C", str(root), *args], env=env, capture_output=True, text=True, check=True).stdout.strip()


def tree(root):
    """The tree hash of the checkout as it stands: HEAD's when nothing differs, else of every
    tracked and new file as it is now (written with a copy of the index)."""
    if not git(root, "status", "--porcelain"):
        return git(root, "rev-parse", "HEAD^{tree}")
    index = git(root, "rev-parse", "--path-format=absolute", "--git-path", "index")
    with tempfile.TemporaryDirectory() as folder:
        copy = os.path.join(folder, "index")
        if os.path.exists(index):
            shutil.copy(index, copy)
        env = dict(os.environ, GIT_INDEX_FILE=copy)
        git(root, "add", "-A", env=env)
        return git(root, "write-tree", env=env)


def file_hash(path):
    try:
        with open(path, "rb") as file:
            return hashlib.sha256(file.read()).hexdigest()[:16]
    except OSError:
        return "none"


def asked(command):
    try:
        done = subprocess.run(command, capture_output=True, text=True, timeout=60)
        return (done.stdout.strip() or done.stderr.strip()).split("\n")[0]
    except (OSError, subprocess.TimeoutExpired):
        return "none"


def tools_said(root, engine):
    """What the checks run outside the tree, a line each: the machine, node, pnpm, rustc,
    cargo, the Playwright browsers installed, the packages installed and the engine."""
    browsers = Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH") or Path.home() / "Library/Caches/ms-playwright")
    return {
        "machine": asked(["uname", "-sm"]),
        "node": asked(["node", "--version"]),
        "pnpm": asked(["pnpm", "--version"]),
        "rustc": asked(["rustc", "-V"]),
        "cargo": asked(["cargo", "-V"]),
        "playwright": " ".join(sorted(os.listdir(browsers))) if browsers.is_dir() else "none",
        "packages": file_hash(root / "node_modules/.modules.yaml") + " " + file_hash(root / "node_modules/.pnpm/lock.yaml"),
        "engine": file_hash(engine) if engine else "none",
    }


def key(root, engine, env=None, tools=None):
    """A line's key beside its tree: the environment and the tools, each a hash, with a short
    hash of each variable and of each tool, so that a line that does not serve can say why."""
    env = os.environ if env is None else env
    tools = tools_said(root, engine) if tools is None else tools
    seen = {name: short(value)[:8] for name, value in env.items() if not noise(name)}
    return {
        "env": short("\n".join("%s=%s" % pair for pair in sorted(env.items()) if not noise(pair[0]))),
        "tools": short("\n".join("%s %s" % pair for pair in sorted(tools.items()))),
        "seen": seen,
        "tools_seen": {name: short(value)[:8] for name, value in tools.items()},
    }


def record_path(root):
    given = os.environ.get("COLDWAVE_GATE_RECORD")
    if given:
        return Path(given)
    return Path(git(root, "rev-parse", "--path-format=absolute", "--git-common-dir")) / "coldwave-gate" / "passed.jsonl"


class Record:
    """One run's look at the record and what it puts there. `reading` False: nothing is
    served (`scripts/verify --all` and `--whole`), and what passes is still put on record."""

    def __init__(self, root, engine, reading=True, path=None, env=None, tools=None):
        self.root, self.reading = Path(root), reading
        self.path = Path(path) if path else record_path(self.root)
        self.tree = tree(self.root)
        self.key = key(self.root, engine, env, tools)
        self.lines, self.left_out = self.read()
        self.passed, self.held, self.served_took, self.ran_took, self.ran, self.served_n = {}, [], 0.0, 0.0, 0, 0
        self.serves = {}
        others = []
        for line in self.lines:
            if line["tree"] != self.tree:
                continue
            if line.get("env") == self.key["env"] and line.get("tools") == self.key["tools"]:
                for name in line.get("passed", []):
                    self.serves[name] = (line.get("took") or {}).get(name, 0.0)
            else:
                others.append(line)
        self.missed = self.differs(others[-1]) if others and reading else ""

    def read(self):
        try:
            texts = [text for text in self.path.read_text(encoding="utf-8", errors="replace").split("\n") if text.strip()]
        except OSError:
            return [], 0
        lines = []
        for text in texts:
            try:
                line = json.loads(text)
            except ValueError:
                continue
            if isinstance(line, dict) and isinstance(line.get("tree"), str) and isinstance(line.get("passed"), list):
                lines.append(line)
        return lines, len(texts) - len(lines)

    def differs(self, line):
        said = []
        for part, words in (("seen", "variable"), ("tools_seen", "tool")):
            here, there = self.key[part], line.get(part) or {}
            said += ["%s %s" % (words, name) for name in sorted(set(here) | set(there)) if here.get(name) != there.get(name)]
        return "this tree passed checks at %s in another environment or with other tools, not used: %s" % (
            line.get("at", "?"), ", ".join(said) or "nothing it can name")

    def served(self, name):
        """The seconds the check took when it passed on these inputs, or None to run it."""
        if not self.reading or name not in self.serves:
            return None
        self.served_n += 1
        self.served_took += self.serves[name]
        return self.serves[name]

    def ran_one(self, name, code, took, out, recorded=True):
        """A check that ran: put on record when it passed, was not one kept off the record
        (`recorded`), and said nothing was left unchecked."""
        self.ran += 1
        self.ran_took += took
        if code != 0 or not recorded:
            return
        said = unchecked(out)
        if said:
            self.held.append("%s passed and said %r: not put on record" % (name, said[0][:120]))
        else:
            self.passed[name] = round(took, 1)

    def finish(self):
        """Writes this run's line in one write, unless a file changed while it ran. What it
        says, a line each."""
        said = ["  (%d lines of the record are not the gate's and are left out)" % self.left_out] if self.left_out else []
        said += ["  " + held for held in self.held]
        if not self.passed:
            return said
        if tree(self.root) != self.tree:
            return said + ["  a file changed while this ran: nothing is put on record"]
        line = dict(self.key, tree=self.tree, at=time.strftime("%Y-%m-%d %H:%M:%S"), passed=sorted(self.passed), took=self.passed)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
        try:
            os.write(fd, (json.dumps(line, sort_keys=True) + "\n").encode())
        finally:
            os.close(fd)
        return said

    def closing(self):
        return "record: served %d checks, %.0f s when they last ran; ran %d checks, %.0f s" % (
            self.served_n, self.served_took, self.ran, self.ran_took)


if __name__ == "__main__":
    sys.exit(__doc__)
