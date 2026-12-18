#!/usr/bin/env python3
"""The judge of the whole browser run: every red test is one we know, and every known one is still red.

    python3 scripts/known_red.py RESULT.json              judge a run of playwright.whole.config.ts
    python3 scripts/known_red.py --upstream RESULT.json   hold the list against a run on upstream's own tree
    python3 scripts/known_red.py --specs                  the spec files the list names, for that run

`e2e/known-red.json` is the list. It only shrinks: a red test that is not on it fails the run, a
listed test that passes fails the run until it is taken off, and the fork tools' tests hold the
number of entries of each kind. `scripts/verify --whole` runs the set and calls this; the gate
before a commit does not (the set takes half an hour and more).

RESULT.json is what playwright's `json` reporter writes. A run of part of the set is judged for
the spec files it ran.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIST = ROOT / "e2e" / "known-red.json"

# Whose a red test is. Carried: the test, or the behaviour that fails it, came with the tree main
# began from. The first is the work still owed: red here, green on upstream's tree, and
# nobody has said why. An unsteady test is listed so that it fails nobody; it may pass or fail.
NOT_EXPLAINED = "ours, not explained"
MEANT = "ours, meant"
CARRIED = "carried, a maintainer's decision"
UPSTREAMS = "upstream's own"
UNSTEADY = "unsteady"
KINDS = [NOT_EXPLAINED, MEANT, CARRIED, UPSTREAMS, UNSTEADY]


def listed(path=LIST):
    """The list's entries, by (spec file, title)."""
    return {(entry["spec"], entry["title"]): entry for entry in json.loads(Path(path).read_text())["red"]}


def faults(path=LIST):
    """What is wrong with the list itself, as sentences; none when it is in order."""
    data = json.loads(Path(path).read_text())
    said, seen = [], set()
    for entry in data["red"]:
        name = f"{entry.get('spec')}: {entry.get('title')}"
        if set(entry) - {"spec", "line", "title", "kind", "reason", "upstream"} or not {"spec", "title", "kind", "reason"} <= set(entry):
            said.append(f"{name}: an entry has spec, title, kind and reason, and may have line and upstream")
        if entry.get("kind") not in KINDS:
            said.append(f"{name}: kind is one of {', '.join(KINDS)}")
        if not str(entry.get("reason", "")).strip():
            said.append(f'{name}: a reason is needed; "not traced" is one')
        # Upstream's own is a claim about another tree, so it names the run that showed it.
        if entry.get("kind") == UPSTREAMS and not entry.get("upstream"):
            said.append(f"{name}: an entry that is upstream's own says in `upstream` at which commit it was seen red there")
        if (entry.get("spec"), entry.get("title")) in seen:
            said.append(f"{name}: listed twice")
        seen.add((entry.get("spec"), entry.get("title")))
    order = [(KINDS.index(e["kind"]) if e.get("kind") in KINDS else 0, e.get("spec", ""), e.get("line", 0)) for e in data["red"]]
    if order != sorted(order):
        said.append("the entries are in the order of the kinds, the unexplained first, then by spec file and line")
    if data["everyTool"] != sorted(set(data["everyTool"])):
        said.append("everyTool is sorted and names each spec file once")
    return said


def results(path):
    """What each test did in a run: {(spec file, title): "red" | "green"}, and the spec files that ran.

    A test that failed and then passed on a retry is red: it failed once, and an unsteady test is listed.
    """
    found, files = {}, set()

    def walk(suite, file, above):
        file = suite.get("file") or file
        for spec in suite.get("specs", []):
            did = {test.get("status") for test in spec.get("tests", [])} - {"skipped"}
            if did:
                files.add(file)
                found[(file, " › ".join(above + [spec["title"]]))] = "green" if did == {"expected"} else "red"
        for child in suite.get("suites", []):
            walk(child, file, above + [child["title"]] if child.get("title") and child.get("title") != file else above)

    for suite in json.loads(Path(path).read_text()).get("suites", []):
        walk(suite, None, [])
    return found, files


def judge(found, files, known):
    """(exit code, what to print) for a run's results against the list."""
    name = lambda key: f"{key[0]}: {key[1]}"
    new = sorted(key for key, did in found.items() if did == "red" and key not in known)
    ran = {key: entry for key, entry in known.items() if key[0] in files}
    green = sorted(key for key, entry in ran.items() if found.get(key) == "green" and entry["kind"] != UNSTEADY)
    gone = sorted(key for key in ran if key not in found)
    said = []
    if new:
        said.append("Red, and not on the list (e2e/known-red.json). Fix it; the list only shrinks.")
        said.append("(Run its file again alone, one worker. If it passes there, it is unsteady: list it as that, with both runs as the reason.)")
        said += [f"  {name(key)}" for key in new]
    if green:
        said.append("Listed as red, and it passes. Take it off the list and lower its kind's number in scripts/test_known_red.py:")
        said += [f"  {name(key)}  ({known[key]['kind']})" for key in green]
    if gone:
        said.append("Listed, and its spec file ran without it: the test was renamed or removed. Correct the entry:")
        said += [f"  {name(key)}" for key in gone]
    red = [key for key in ran if found.get(key) == "red"]
    count = lambda kind: sum(1 for key in red if known[key]["kind"] == kind)
    kinds = ", ".join(f"{count(kind)} {kind}" for kind in KINDS if count(kind))
    summary = f"{len(found)} tests in {len(files)} spec files, {len(red) + len(new)} red, {len(new)} not known" + (f" ({kinds})" if kinds else "")
    return (1 if new or green or gone else 0), "\n".join(said + [summary])


def against_upstream(found, files, known):
    """The list held against a run on upstream's own tree: what is called upstream's own is red there, and nothing else listed is."""
    said, red_there = [], 0
    for key, entry in sorted(known.items(), key=lambda item: (KINDS.index(item[1]["kind"]), item[0])):
        if key[0] not in files:
            continue
        did, name = found.get(key), f"{key[0]}: {key[1]}  ({entry['kind']})"
        red_there += did == "red"
        if entry["kind"] == UPSTREAMS and did != "red":
            said.append(f"  {'green' if did else 'not a test'} on upstream's tree, so not upstream's own: {name}")
        elif entry["kind"] in (NOT_EXPLAINED, MEANT, CARRIED) and did == "red":
            said.append(f"  red on upstream's tree too, so upstream's own: {name}")
    other = sorted(key for key, did in found.items() if did == "red" and key not in known)
    head = f"red before anything of ours: {sum(1 for did in found.values() if did == 'red')} of {len(found)} tests in {len(files)} spec files; {red_there} of them on our list, {len(other)} not"
    lines = [head] + [f"  red on upstream's tree only: {key[0]}: {key[1]}" for key in other]
    if said:
        lines += ["The list's kinds do not agree with upstream's tree:"] + said
    return (1 if said else 0), "\n".join(lines)


def judge_file(result, path=LIST, upstream=False):
    wrong = faults(path)
    if wrong:
        return 1, "e2e/known-red.json is not in order:\n" + "\n".join(f"  {line}" for line in wrong)
    if not Path(result).is_file():
        return 1, f"{result}: no such file. It is what playwright's json reporter writes (PLAYWRIGHT_JSON_OUTPUT_NAME)."
    found, files = results(result)
    if not found:
        return 1, f"{result}: no test ran"
    return (against_upstream if upstream else judge)(found, files, listed(path))


def main(argv):
    if argv == ["--specs"]:
        data = json.loads(LIST.read_text())
        print("\n".join(f"e2e/{spec}" for spec in sorted({entry["spec"] for entry in data["red"]} | set(data["everyTool"]))))
        return 0
    upstream = argv[:1] == ["--upstream"]
    rest = argv[1:] if upstream else argv
    if len(rest) != 1 or rest[0].startswith("-"):
        print(__doc__)
        return 2
    code, said = judge_file(rest[0], upstream=upstream)
    print(said)
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
