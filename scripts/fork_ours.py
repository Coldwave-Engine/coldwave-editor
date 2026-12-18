"""Which files are ours: the tracked files upstream's tree does not have.

That is the import tool's own definition (the files it calls the company's additions). An
import knows upstream's tree; a checkout between imports does not hold it. So `import-accept`
writes upstream's paths beside the baseline it accepts, and anything that has to tell our
files from upstream's reads them here. Nothing is kept by hand: a file added in this
repository is ours from the commit that adds it, wherever it lies.
"""
from pathlib import Path
import subprocess

UPSTREAM_PATHS = ".coldwave/upstream-paths.txt"
HEADER = "# Upstream's paths at the accepted baseline, one a line. Written by import-accept (scripts/fork_ours.py). Never edit.\n"


def listing(tree_names):
    """The file's text for `git ls-tree -r --name-only -z` output: the header, then one path a line, sorted."""
    names = sorted(name.decode("utf-8", "surrogateescape") for name in tree_names.split(b"\0") if name)
    if any("\n" in name for name in names):
        raise ValueError("A path of upstream's holds a line break; the list is one path a line.")
    return HEADER + "".join(name + "\n" for name in names)


def upstream(root):
    listed = Path(root, UPSTREAM_PATHS)
    if not listed.is_file():
        raise SystemExit(f"{UPSTREAM_PATHS} is missing: import-accept writes it, and without it nothing says which files are ours.")
    text = listed.read_text(encoding="utf-8", errors="surrogateescape")
    if not text.startswith(HEADER):
        raise SystemExit(f"{UPSTREAM_PATHS} does not begin with the line import-accept writes: it was edited or cut. Restore it from main.")
    return set(text[len(HEADER):].split("\n")) - {""}


def ours(root):
    """The tracked files upstream does not have, as sorted paths from the root."""
    theirs = upstream(root)
    tracked = subprocess.run(["git", "-C", str(root), "ls-files", "-z"], stdout=subprocess.PIPE, check=True).stdout
    names = (name.decode("utf-8", "surrogateescape") for name in tracked.split(b"\0") if name)
    return sorted(name for name in names if name not in theirs)
