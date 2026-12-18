"""`./coldwave drift`: how far upstream has moved past the accepted baseline, and what importing it costs.

It fetches upstream's branch (that remote-tracking ref is the one thing it writes), then works
the import out the way `source-import` and `import-autofix` would, in a temporary repository:
how many commits behind, which files would conflict, which of those the tool resolves by its
own rules and which a person resolves, and which of our recorded differences (a seam row, a
line of .coldwave/differs.txt) each of the person's files is. It also names the crates the
new Cargo.lock asks for that this machine's cache does not hold (fetching one is a
maintainer's decision) and the furthest upstream commit whose lock asks for none.

It reads committed history only: the company side is HEAD as committed, so it runs in a
checkout with work in progress. It schedules nothing and calls no service but `git fetch`.
"""
from collections import Counter
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import tomllib

import fork_differs
from fork_import import MANIFEST, Importer
from fork_seams import seam_for

CRATE_CACHE = "registry/cache"


def area(path):
    """The part of the tree a path belongs to, as the conflict table groups it."""
    parts = path.split("/")
    if path.startswith("src/features/") or path.startswith("crates/") and len(parts) > 2:
        return "/".join(parts[:3] if path.startswith("src/features/") else parts[:2])
    if path.startswith("src/") and len(parts) > 2:
        return "/".join(parts[:2])
    return parts[0] if len(parts) > 1 else path


def cached_crates(cargo_home=None):
    """name-version of every crate file in the machine's cargo cache."""
    home = Path(cargo_home or os.environ.get("CARGO_HOME") or Path.home() / ".cargo")
    held = set()
    for registry in (home / CRATE_CACHE).glob("*/"):
        held.update(p.name[: -len(".crate")] for p in registry.glob("*.crate"))
    return held


def lock_crates(text):
    """name-version of every registry crate a Cargo.lock pins."""
    lock = tomllib.loads(text)
    return {f"{p['name']}-{p['version']}" for p in lock.get("package", ())
            if str(p.get("source", "")).startswith(("registry+", "sparse+"))}


class Drift:
    def __init__(self, root, error):
        self.root = Path(root).resolve()
        self.error = error
        self.importer = Importer(self.root, error)

    def git(self, *args, check=True):
        return self.importer.git(self.root, *args, check=check)

    def text(self, *args):
        return self.importer.text(self.root, *args)

    def lock_at(self, commit):
        shown = self.git("show", commit + ":Cargo.lock", check=False)
        return shown.stdout.decode() if shown.returncode == 0 else ""

    def crates(self, base, company, target, held):
        """Crates the target's lock pins that neither the cache nor our lock holds, and the
        furthest first-parent commit up to the target whose lock asks for none."""
        ours = lock_crates(self.lock_at(company))
        missing = lambda commit: sorted(lock_crates(self.lock_at(commit)) - held - ours)
        wanted = missing(target)
        furthest = target
        if wanted:
            furthest = base
            changes = self.text("rev-list", "--first-parent", "--reverse", base + ".." + target, "--", "Cargo.lock").split()
            for commit in changes:
                if missing(commit):
                    # The commit before the first lock that asks for a crate the cache lacks.
                    furthest = self.text("rev-parse", commit + "^1")
                    break
        return wanted, furthest

    def measure(self, target, cargo_home=None):
        head = self.text("rev-parse", "HEAD")
        manifest = json.loads(self.git("show", head + ":" + MANIFEST).stdout)
        base = manifest["acceptedUpstream"]
        if not self.importer.ancestor(self.root, base, target):
            raise self.error("The accepted baseline " + base + " is not an ancestor of " + target + ".")
        behind = int(self.text("rev-list", "--count", base + ".." + target))
        report = {
            "base": base, "company": head, "target": target, "behind": behind,
            "behindFirstParent": int(self.text("rev-list", "--count", "--first-parent", base + ".." + target)),
            "baseDate": self.text("show", "-s", "--format=%cI", base),
            "targetDate": self.text("show", "-s", "--format=%cI", target),
        }
        if behind == 0:
            return {**report, "conflicts": 0, "byTool": 0, "byHand": [], "byCategory": {}}
        with tempfile.TemporaryDirectory(prefix="coldwave-drift-") as tmp:
            repo = Path(tmp) / "candidate"
            state = self.importer.calculate(repo, base, head, target)
            self.importer.materialize(repo, state)
            plan = self.importer.autofix_plan(argparse.Namespace(candidate=str(repo), dry_run=True)) if state["mergeExitCode"] else {"resolved": [], "remaining": []}
            hunks = {}
            for item in plan["remaining"]:
                path = repo / item["path"]
                body = path.read_text(errors="replace") if path.is_file() else ""
                hunks[item["path"]] = len(re.findall(r"^<<<<<<< ", body, re.M))
        listed = fork_differs.listed(self.root) if (self.root / fork_differs.LIST).exists() else {}
        conflicts = {s["path"] for s in state["stages"]}
        by_hand = []
        for item in plan["remaining"]:
            path = item["path"]
            seam = seam_for(path)
            by_hand.append({"path": path, "area": area(path), "category": item["category"], "hunks": hunks.get(path, 0),
                            "recorded": ("seam", seam[0]) if seam else ("differs", listed[path]) if path in listed else ("none", "")})
        wanted, furthest = self.crates(base, head, target, cached_crates(cargo_home))
        return {
            **report,
            "conflicts": len(conflicts),
            "byCategory": state["conflictTaxonomy"]["byCategory"],
            "byTool": sum(1 for r in plan["resolved"] if r["path"] in conflicts),
            "byHand": by_hand,
            "seamFilesUpstreamChanged": sum(len(i["paths"]) for i in state["sharedSurfaceImpacts"]),
            "cratesNotCached": wanted,
            "furthestWithoutNewCrates": furthest,
            "furthestWithoutNewCratesBehind": int(self.text("rev-list", "--count", base + ".." + furthest)),
        }


def summary(report, markdown=False):
    """The report as lines to read, or as the body of an issue."""
    hand = report["byHand"]
    areas = Counter(item["area"] for item in hand)
    hunks = Counter()
    for item in hand:
        hunks[item["area"]] += item["hunks"]
    recorded = Counter(item["recorded"][0] for item in hand)
    head = (f"Upstream is {report['behind']} commits ({report['behindFirstParent']} on its main line) past the accepted baseline "
            f"{report['base'][:9]} ({report['baseDate'][:10]} to {report['targetDate'][:10]}, target {report['target'][:9]}).")
    lines = [head]
    if report["behind"]:
        lines.append(f"An import would conflict in {report['conflicts']} files: the tool settles {report['byTool']}, "
                     f"a person resolves {len(hand)} ({sum(i['hunks'] for i in hand)} conflicting hunks).")
        lines.append(f"Of the person's files, {recorded['seam']} are seams, {recorded['differs']} are listed in "
                     f".coldwave/differs.txt and {recorded['none']} are recorded nowhere.")
        if report["cratesNotCached"]:
            lines.append(f"Its Cargo.lock asks for {len(report['cratesNotCached'])} crates this machine's cache does not hold "
                         f"(fetching them is a maintainer's decision); the furthest commit that asks for none is "
                         f"{report['furthestWithoutNewCrates'][:9]}, {report['furthestWithoutNewCratesBehind']} commits past the baseline.")
        else:
            lines.append("Its Cargo.lock asks for no crate the cache lacks.")
    if not markdown:
        rows = [f"  {name}: {count} files, {hunks[name]} hunks" for name, count in areas.most_common()]
        return "\n".join(lines + (["By area:"] + rows if rows else []))
    out = ["## Upstream drift", "", *lines, ""]
    if hand:
        out += ["| Area | Files | Hunks |", "| --- | --- | --- |"]
        out += [f"| `{name}` | {count} | {hunks[name]} |" for name, count in areas.most_common()]
        out += ["", "<details><summary>Files a person resolves</summary>", "",
                "| File | Hunks | Recorded as |", "| --- | --- | --- |"]
        out += [f"| `{i['path']}` | {i['hunks']} | {i['recorded'][0]} {('`' + i['recorded'][1] + '`') if i['recorded'][1] else ''} |"
                for i in sorted(hand, key=lambda i: (-i["hunks"], i["path"]))]
        out += ["", "</details>"]
    if report.get("cratesNotCached"):
        out += ["", "<details><summary>Crates not in the cache</summary>", "", ", ".join(report["cratesNotCached"]), "", "</details>"]
    out += ["", f"Measured by `./coldwave drift` at company {report['company'][:9]}."]
    return "\n".join(out)


def run(root, error, args):
    drift = Drift(root, error)
    if args.target:
        target = drift.importer.commit(drift.root, args.target)
    else:
        ref = f"refs/remotes/{args.remote}/{args.branch}"
        if not args.no_fetch:
            drift.git("fetch", "--no-tags", args.remote, f"+refs/heads/{args.branch}:{ref}")
        target = drift.text("rev-parse", ref)
    report = drift.measure(target)
    print(json.dumps(report, indent=2) if args.json else summary(report, markdown=args.markdown))
    return 0


def register(commands, root, error):
    parser = commands.add_parser("drift", help="measure what importing upstream now would cost; writes nothing but the fetched ref")
    parser.add_argument("--remote", default="upstream")
    parser.add_argument("--branch", default="main")
    parser.add_argument("--target", help="a full upstream commit to measure instead of the fetched branch")
    parser.add_argument("--no-fetch", action="store_true", help="measure the remote-tracking ref as it is")
    shape = parser.add_mutually_exclusive_group()
    shape.add_argument("--json", action="store_true", help="the whole report as JSON")
    shape.add_argument("--markdown", action="store_true", help="the summary as an issue body")
    parser.set_defaults(run=lambda args: run(root, error, args))
