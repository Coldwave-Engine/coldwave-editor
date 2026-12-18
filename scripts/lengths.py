"""No huge files of ours: a source file of ours has fewer than 1,000 lines.

Which files are ours is the import tool's definition, not a list kept by hand
(scripts/fork_ours.py): a tracked file is ours when upstream's tree has no file at its path.
So a file added here, also one beside upstream's files, is checked from the commit that adds
it. Upstream's own files are upstream's to split: a split of ours would meet every import.

The files that were over the limit when the rule came are listed with the size they had.
That size is a ceiling: the file may shrink and may not grow, and once it is under the limit
it comes off the list in the same commit. Nothing is added to the list; a file is split.

`python3 scripts/lengths.py --lower` closes the room a shrunk file left: it rewrites, in this
file, every ceiling above its file down to the file's lines, takes off the entries whose file
is under the limit or gone, and prints each change. It is run after a landing, by whoever
lands, and its result committed alone: a tip never has to touch the numbers, and two tips
that shrink one file do not meet on one. `python3 scripts/lengths.py` alone prints the check.
"""
from pathlib import Path
import re
import sys

import fork_ours

LIMIT = 1000
# What counts as source. Data (fixtures, lockfiles, catalogs) and prose are not counted.
SOURCE = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".rs", ".py", ".sh")

# path: (its lines when the rule came or when the list was last counted, who splits it).
# "carried, no owner": it came with the tree main began from, upstream does not have it,
# and nobody here works on it; whether it stays is the maintainers' to say.
CEILINGS = {
    "crates/ide-db/src/couchbase.rs": (1083, "carried, no owner"),
    "crates/ide-db/src/redis.rs": (1138, "carried, no owner"),
    "crates/ide-engine/src/session.rs": (1209, "the engine door"),
    "crates/ide-host/src/ops/engine.rs": (1756, "the engine door"),
    "crates/ide-tui/src/app.rs": (12660, "carried, no owner"),
    "crates/ide-tui/src/bento.rs": (1718, "carried, no owner"),
    "crates/ide-tui/src/collab.rs": (1833, "carried, no owner"),
    "crates/ide-tui/src/crew.rs": (1424, "carried, no owner"),
    "crates/ide-tui/src/harness.rs": (1502, "carried, no owner"),
    "crates/ide-tui/src/intel.rs": (3923, "carried, no owner"),
    "crates/ide-tui/src/lib.rs": (2604, "carried, no owner"),
    "crates/ide-tui/src/onboard.rs": (1637, "carried, no owner"),
    "crates/ide-tui/src/runtime.rs": (2790, "carried, no owner"),
    "crates/ide-tui/src/ui.rs": (10397, "carried, no owner"),
    "crates/ide-tui/src/workflow.rs": (2313, "carried, no owner"),
    "crates/ide-tui/tests/terminal.rs": (2055, "carried, no owner"),
    "crates/ide-web/src/crew-chat.test.mjs": (1121, "carried, no owner"),
    "e2e/column.spec.ts": (1230, "the game's window"),
    "e2e/studio.spec.ts": (1559, "the game's window"),
    "e2e/studioFixture.ts": (1311, "the game's window"),
    "e2e/surface.spec.ts": (1714, "the game's window"),
    "plugins/company/coldwave-atelier/web-src/browser.test.mjs": (2155, "carried, no owner"),
    "plugins/company/coldwave-brief/src/conversation.rs": (1402, "carried, no owner"),
    "plugins/company/coldwave-brief/src/conversation_tests.rs": (1098, "carried, no owner"),
    "src/features/agents/contextReferences.test.tsx": (2298, "carried, no owner"),
    "src/features/agents/conversationSessions.test.tsx": (1155, "carried, no owner"),
    "src/features/studio/ExportView.tsx": (1381, "the game's window"),
    "src/features/studio/Studio.module.css": (1326, "the game's window"),
    "src/features/studio/Surface.module.css": (2918, "the game's window"),
    "src/features/studio/Thread.tsx": (1155, "the game's window"),
    "src/features/studio/actions.ts": (1959, "the game's window"),
    "vendor/tauri-plugin-mcp-bridge/src/websocket.rs": (1010, "carried, no owner"),
}

TEST = re.compile(r"(\.test\.|\.spec\.|(^|/)test_[^/]*\.py$|(^|/)tests/|_tests\.rs$|Fixture\.ts$)")


def lines(path):
    """As `wc -l` counts, and one more for a last line with no end."""
    data = Path(path).read_bytes()
    return data.count(b"\n") + (1 if data and not data.endswith(b"\n") else 0)


def ours(root):
    """The source files of ours, as paths from the root."""
    return [name for name in fork_ours.ours(root) if name.endswith(SOURCE)]


def instead(name):
    """What to do in place of adding to a long file; the person or agent reading a failure reads this."""
    if TEST.search(name):
        return "Put the new test in a new file beside it."
    return "Move code out to a new module, by what its parts are for."


def check(root, ceilings=None, limit=LIMIT):
    """(0, how many are over and by how much) when every file of ours is under the limit or at or under its ceiling; else (1, what is wrong)."""
    ceilings = CEILINGS if ceilings is None else ceilings
    # A link is the file it points at, counted there; a file staged for removal is gone.
    wrong, sizes = [], sizes_of(root)
    for name, size in sizes.items():
        ceiling = ceilings.get(name, (None,))[0]
        if ceiling is None:
            if size >= limit:
                wrong.append(f"{name}: {size} lines. A source file of ours has fewer than {limit}. {instead(name)}")
        elif size > ceiling:
            wrong.append(f"{name}: {size} lines, {size - ceiling} over its ceiling of {ceiling}. A listed file may only shrink. {instead(name)}")
        elif size < limit:
            wrong.append(f"{name}: {size} lines, under {limit} now. Take it off the list in scripts/lengths.py.")
    for name in sorted(set(ceilings) - set(sizes)):
        wrong.append(f"{name}: listed in scripts/lengths.py, and no source file of ours is at that path. Take it off the list.")
    if wrong:
        return 1, "\n".join(wrong) + "\n"
    over = [size for size in sizes.values() if size >= limit]
    return 0, f"{len(over)} of {len(sizes)} over, by {sum(size - limit + 1 for size in over)} lines in all"


def sizes_of(root):
    """The lines of every source file of ours that is a file here (a link is counted where it points)."""
    found = {}
    for name in ours(root):
        path = Path(root, name)
        if path.is_symlink() or not path.is_file():
            continue
        found[name] = lines(path)
    return found


ENTRY = re.compile(r'^    "(?P<name>[^"]+)": \((?P<ceiling>\d+), (?P<rest>.*\),)$')


def lowered(text, sizes, limit=LIMIT):
    """(this file's text with the list lowered to `sizes`, what changed as one line each).

    A ceiling above its file becomes the file's lines; an entry whose file is under the limit
    or is not a source file of ours comes off. A file over its ceiling is left as it is and
    said: the check fails on it, and lowering is not the place to let it grow.
    """
    out, said = [], []
    for line in text.split("\n"):
        entry = ENTRY.match(line)
        if not entry:
            out.append(line)
            continue
        name, ceiling = entry["name"], int(entry["ceiling"])
        size = sizes.get(name)
        if size is None:
            said.append(f"{name}: off the list, no source file of ours is at that path")
        elif size < limit:
            said.append(f"{name}: off the list, {size} lines, under {limit} now")
        elif size < ceiling:
            out.append(f'    "{name}": ({size}, {entry["rest"]}')
            said.append(f"{name}: {ceiling} -> {size}, {ceiling - size} lines of room closed")
        else:
            out.append(line)
            if size > ceiling:
                said.append(f"{name}: left at {ceiling}; the file has {size} lines, {size - ceiling} over. The check fails on it.")
    return "\n".join(out), said


def main(args):
    root = Path(__file__).resolve().parent.parent
    if args == ["--lower"]:
        here = Path(__file__)
        text, said = lowered(here.read_text(encoding="utf-8"), sizes_of(root))
        if text != here.read_text(encoding="utf-8"):
            here.write_text(text, encoding="utf-8")
        print("\n".join(said) if said else "Nothing to lower: every ceiling is its file's lines.")
        return 0
    if args:
        print("usage: python3 scripts/lengths.py [--lower]", file=sys.stderr)
        return 2
    code, said = check(root)
    print(said.rstrip("\n"))
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

