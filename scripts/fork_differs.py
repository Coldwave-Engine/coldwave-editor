"""Upstream's files whose text differs here and that no seam records: the list, its causes, the check.

A file counts when upstream's accepted baseline has it, its text here is not upstream's text after
the branding step, and nothing else records why: no row of SHARED_CONTRACTS, no kept path, no pair
of LAZY_SPLIT_TARGETS, none of the import tool's own rules for generated files, built plugins,
catalogs and manifests. Every such file is one line of .coldwave/differs.txt with its cause, and
the causes are the rows of CAUSES. The list only shrinks: a file leaves it when it gets a seam
row or goes back to upstream's text. A file that differs and is not listed is a fault of the
change that made it differ.

`python3 scripts/fork_differs.py` says what does not agree; it needs upstream's baseline commit in
the repository (a checkout without it cannot check, and says so).
"""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import fork_import
import fork_seams
from fork_branding import plan_branding

LIST = ".coldwave/differs.txt"
HEADER = (
    "# Upstream's files whose text differs here with no seam row, one a line with its cause (scripts/fork_differs.py).\n"
    "# The list only shrinks: a file leaves it with a seam row or with upstream's text. Nothing is added.\n"
)
CARRIED = "carried from the tree main began from, a maintainer's decision"

# key, what it is, whose it is, and whether a person reaches it in Coldwave's editor today.
CAUSES = (
    ("data-tool", "The data tool: Redis, Couchbase, JDBC drivers, charts", CARRIED, "No: the data tool is among the tools not started; only with every tool asked for"),
    ("plugin-documents", "Plugin views with a document: the plugin API in the host, the SDK, templates, pop-ups and tabs", CARRIED, "Partly: the bundled drawing, brief and ledger plugins are started; Crew, the notebook, the browser and the preview are not"),
    ("loaded-on-first-use", "Parts loaded on first use, split out by hand: the code editor's language features, run, deployment, source control", CARRIED, "No door: it is how code loads, not a feature"),
    ("crew-preview-host", "Crew, the app preview and insight in the desktop host", CARRIED, "No for Crew and the preview, which are not started; insight answers an agent's client that asks"),
    ("fixes", "Fixes to upstream's behaviour, each with its test: diff scrolling, terminal focus, the file switcher, the listener's retry, a project's session, the close guard, the list's pointer", CARRIED, "Yes where the tool is drawn: source control, terminal and search; two are in the HTTP client, not started"),
    ("editor-core", "The editor core: documents owned by generation, paste history, attachment", CARRIED, "Yes: every code file opened"),
    ("composer", "The agent's composer and its tests", CARRIED, "Yes: the agent is in every layout"),
    ("notebook", "The notebook's workspace and kernel recovery", CARRIED, "No: the notebook is among the tools not started"),
    ("carried-look", "The look that came with the tree: buttons, the tab strip, one-colour icons, the status bar, the default accent's test", CARRIED, "Yes: every window"),
    ("removed", "Removed here: three official plugins (checkstyle, container-runner, mybatis) and the old folder's ignore file", CARRIED, "Not there to reach"),
)

# What the import tool settles by a rule of its own is recorded there.
SETTLED_BY_THE_IMPORT = {"generated-or-lockfile", "built-plugin-component", "json-locale-catalog", "json-capability-permissions", "manifest-version-or-config"}


def listed(root):
    """The list as {path: cause key}."""
    text = Path(root, LIST).read_text(encoding="utf-8")
    if not text.startswith(HEADER):
        raise SystemExit(f"{LIST} does not begin with its two header lines.")
    rows = [line.split("\t") for line in text[len(HEADER):].splitlines()]
    if any(len(row) != 2 for row in rows):
        raise SystemExit(f"{LIST}: every line is a path, a tab and a cause.")
    return {path: cause for path, cause in rows}


def baseline(root):
    """Upstream's accepted commit, or None when this repository does not hold it."""
    commit = json.loads(Path(root, ".coldwave/upstream-import.json").read_text())["acceptedUpstream"]
    held = subprocess.run(["git", "-C", str(root), "cat-file", "-e", commit + "^{commit}"], capture_output=True)
    return commit if held.returncode == 0 else None


def recorded(path):
    kept = any(path == k or (k.endswith("/") and path.startswith(k)) for k in fork_seams.KEPT_OURS)
    if kept or fork_seams.seam_for(path) or path in fork_seams.LAZY_SPLIT_TARGETS:
        return True
    return fork_import.classify_conflict_path(path, {path: [{"stage": 1}, {"stage": 2}, {"stage": 3}]})[0] in SETTLED_BY_THE_IMPORT


def differing(root, commit):
    """Upstream's files that differ here, after the branding step, with nothing that records why."""
    root = Path(root)
    with tempfile.TemporaryDirectory() as tree:
        # The branding step plans from a checkout, so the baseline is exported and made one.
        archive = subprocess.Popen(["git", "-C", str(root), "archive", commit], stdout=subprocess.PIPE)
        subprocess.run(["tar", "-x", "-C", tree], stdin=archive.stdout, check=True)
        archive.stdout.close()
        if archive.wait():
            raise SystemExit("git archive of upstream's baseline failed.")
        for command in (["init", "-q"], ["add", "-A", "-f"]):
            subprocess.run(["git", "-C", tree, *command], check=True, capture_output=True)
        plan = plan_branding(Path(tree))
        changed = subprocess.run(["git", "-C", str(root), "diff", "--name-status", "--no-renames", commit, "--"], capture_output=True, text=True, check=True).stdout
        found = set()
        for line in changed.splitlines():
            status, path = line.split("\t")
            if status == "A" or recorded(path):
                continue
            if status == "D":
                found.add(path)
                continue
            theirs = plan.get(path)
            theirs = Path(tree, path).read_bytes() if theirs is None else theirs.encode() if isinstance(theirs, str) else theirs
            if theirs != (root / path).read_bytes():
                found.add(path)
        return found


def check(root):
    """What does not agree, as lines to print; None when upstream's baseline is not here."""
    commit = baseline(root)
    if commit is None:
        return None
    on_list, found = listed(root), differing(root, commit)
    said = [
        f"{path}: differs from upstream's text and nothing records why. Give it a seam row (scripts/fork_seams.py and docs/fork/seams.md) or take upstream's text back; {LIST} is not added to."
        for path in sorted(found - set(on_list))
    ]
    said += [f"{path}: listed in {LIST} and no longer an unrecorded difference. Take its line off the list." for path in sorted(set(on_list) - found)]
    return said


if __name__ == "__main__":
    here = Path(__file__).resolve().parent.parent
    lines = check(here)
    if lines is None:
        sys.exit("Not checked: upstream's baseline commit is not in this repository.")
    print("\n".join(lines) if lines else f"{len(listed(here))} listed, and they are the files that differ with no seam.")
    sys.exit(1 if lines else 0)
