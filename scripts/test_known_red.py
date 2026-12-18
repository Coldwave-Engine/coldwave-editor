#!/usr/bin/env python3
"""The whole browser run's judge and its list (scripts/known_red.py, e2e/known-red.json)."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
sys.path.insert(0, str(SCRIPTS))
import known_red  # noqa: E402

# How many entries of each kind the list has. The list only shrinks: when a test is fixed its
# entry goes and its kind's number here goes down in the same commit. A number goes up in two
# cases only. At an import, for a test that the run on upstream's own tree shows red there
# (FORK.md says how). And for an unsteady test: red in the whole run, green when its file runs
# again alone on one worker, listed with both runs as its reason.
# An entry whose cause is found moves to the kind the cause says, with the cause as its reason:
# the unexplained number goes down and that kind's goes up, and the sum stays (TOTAL below).
ENTRIES = {
    known_red.NOT_EXPLAINED: 0,
    known_red.MEANT: 13,
    known_red.CARRIED: 11,
    known_red.UPSTREAMS: 7,
    known_red.UNSTEADY: 11,
}


def run_of(*tests):
    """A result as playwright's json reporter writes it: (spec file, title, status), one suite a file."""
    suites = {}
    for spec, title, status in tests:
        suite = suites.setdefault(spec, {"title": spec, "file": spec, "specs": []})
        suite["specs"].append({"title": title, "line": 1, "tests": [{"projectName": "chromium", "status": status}]})
    return {"suites": list(suites.values())}


def entry(spec, title, kind=known_red.NOT_EXPLAINED, **more):
    return dict({"spec": spec, "line": 1, "title": title, "kind": kind, "reason": "not traced"}, **more)


class Judge(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)

    def judged(self, entries, run, upstream=False, every_tool=()):
        folder = Path(self.folder.name)
        (folder / "list.json").write_text(json.dumps({"everyTool": list(every_tool), "red": entries}))
        (folder / "run.json").write_text(json.dumps(run))
        return known_red.judge_file(folder / "run.json", folder / "list.json", upstream=upstream)

    def test_a_run_whose_red_tests_are_all_listed_passes_and_says_how_many_of_each_kind(self):
        code, said = self.judged(
            [entry("a.spec.ts", "opens"), entry("b.spec.ts", "closes", known_red.CARRIED)],
            run_of(("a.spec.ts", "opens", "unexpected"), ("a.spec.ts", "draws", "expected"), ("b.spec.ts", "closes", "unexpected")),
        )
        self.assertEqual(code, 0, said)
        self.assertEqual(said, "3 tests in 2 spec files, 2 red, 0 not known (1 ours, not explained, 1 carried, a maintainer's decision)")

    def test_a_red_test_that_is_not_listed_fails_by_name(self):
        code, said = self.judged([], run_of(("a.spec.ts", "opens", "unexpected"), ("a.spec.ts", "draws", "expected")))
        self.assertEqual(code, 1)
        self.assertIn("Red, and not on the list", said)
        self.assertIn("  a.spec.ts: opens", said)
        self.assertNotIn("draws", said)

    def test_a_listed_test_that_passes_must_come_off_the_list(self):
        code, said = self.judged([entry("a.spec.ts", "opens")], run_of(("a.spec.ts", "opens", "expected")))
        self.assertEqual(code, 1)
        self.assertIn("Listed as red, and it passes", said)
        self.assertIn("a.spec.ts: opens", said)

    def test_an_unsteady_test_fails_nobody_either_way(self):
        unsteady = [entry("a.spec.ts", "opens", known_red.UNSTEADY)]
        for status in ("expected", "unexpected"):
            code, said = self.judged(unsteady, run_of(("a.spec.ts", "opens", status)))
            self.assertEqual(code, 0, said)

    def test_a_test_that_failed_and_passed_on_a_retry_is_red(self):
        code, said = self.judged([], run_of(("a.spec.ts", "opens", "flaky")))
        self.assertEqual(code, 1)
        self.assertIn("a.spec.ts: opens", said)

    def test_a_listed_test_whose_file_ran_without_it_was_renamed_or_removed(self):
        code, said = self.judged([entry("a.spec.ts", "opens")], run_of(("a.spec.ts", "opens the door", "expected")))
        self.assertEqual(code, 1)
        self.assertIn("renamed or removed", said)

    def test_a_run_of_part_of_the_set_is_judged_for_the_files_it_ran(self):
        code, said = self.judged([entry("a.spec.ts", "opens"), entry("z.spec.ts", "far away")], run_of(("a.spec.ts", "opens", "unexpected")))
        self.assertEqual(code, 0, said)

    def test_a_skipped_test_is_no_result_and_a_run_of_nothing_is_not_a_pass(self):
        code, said = self.judged([], run_of(("a.spec.ts", "opens", "skipped")))
        self.assertEqual(code, 1)
        self.assertIn("no test ran", said)

    def test_the_title_carries_the_groups_above_the_test(self):
        run = {"suites": [{"title": "a.spec.ts", "file": "a.spec.ts", "specs": [], "suites": [{"title": "the door", "specs": [{"title": "opens", "tests": [{"status": "unexpected"}]}]}]}]}
        code, said = self.judged([entry("a.spec.ts", "the door › opens")], run)
        self.assertEqual(code, 0, said)

    def test_the_list_itself_is_checked_before_any_run(self):
        run = run_of(("a.spec.ts", "opens", "unexpected"))
        for wrong, sentence in (
            ([entry("a.spec.ts", "opens", "known")], "kind is one of"),
            ([entry("a.spec.ts", "opens", reason=" ")], "a reason is needed"),
            ([entry("a.spec.ts", "opens", known_red.UPSTREAMS)], "at which commit"),
            ([entry("a.spec.ts", "opens"), entry("a.spec.ts", "opens")], "listed twice"),
            ([entry("a.spec.ts", "opens", known_red.CARRIED), entry("a.spec.ts", "draws")], "in the order of the kinds"),
            ([entry("a.spec.ts", "opens", why="because")], "an entry has spec, title, kind and reason"),
        ):
            code, said = self.judged(wrong, run)
            self.assertEqual(code, 1, sentence)
            self.assertIn(sentence, said)
        code, said = self.judged([], run, every_tool=["b.spec.ts", "a.spec.ts"])
        self.assertIn("everyTool is sorted", said)


class AgainstUpstreamsTree(unittest.TestCase):
    """The run on upstream's own tree, before anything of ours, says whose a red test is."""

    judged = Judge.judged
    setUp = Judge.setUp

    def test_what_is_called_upstreams_own_is_red_there_and_what_is_ours_is_green_there(self):
        entries = [
            entry("a.spec.ts", "opens"),
            entry("b.spec.ts", "ours alone", known_red.CARRIED),
            entry("a.spec.ts", "clones", known_red.UPSTREAMS, upstream="abc1234"),
        ]
        # A carried entry is a test upstream lacks, or one of upstream's that carried behaviour fails: green there.
        entries.append(entry("a.spec.ts", "names a file", known_red.CARRIED))
        entries.sort(key=lambda e: (known_red.KINDS.index(e["kind"]), e["spec"]))
        run = run_of(("a.spec.ts", "opens", "expected"), ("a.spec.ts", "clones", "unexpected"), ("a.spec.ts", "zooms", "unexpected"), ("a.spec.ts", "names a file", "expected"))
        code, said = self.judged(entries, run, upstream=True)
        self.assertEqual(code, 0, said)
        self.assertEqual(said.splitlines()[0], "red before anything of ours: 2 of 4 tests in 1 spec files; 1 of them on our list, 1 not")
        self.assertIn("  red on upstream's tree only: a.spec.ts: zooms", said)

    def test_an_entry_of_the_wrong_kind_is_named(self):
        entries = [
            entry("a.spec.ts", "opens"),
            entry("a.spec.ts", "carried along", known_red.CARRIED),
            entry("a.spec.ts", "clones", known_red.UPSTREAMS, upstream="abc1234"),
        ]
        run = run_of(("a.spec.ts", "opens", "unexpected"), ("a.spec.ts", "clones", "expected"), ("a.spec.ts", "carried along", "unexpected"))
        code, said = self.judged(entries, run, upstream=True)
        self.assertEqual(code, 1)
        self.assertIn("red on upstream's tree too, so upstream's own: a.spec.ts: opens", said)
        self.assertIn("green on upstream's tree, so not upstream's own: a.spec.ts: clones", said)
        self.assertIn("red on upstream's tree too, so upstream's own: a.spec.ts: carried along", said)


# All entries. It rises only with an entry of the two cases above, and never by a move between kinds.
TOTAL = 42


class TheListOfThisTree(unittest.TestCase):
    def setUp(self):
        self.data = json.loads(known_red.LIST.read_text())

    def test_the_list_is_in_order(self):
        self.assertEqual(known_red.faults(), [])

    def test_the_list_only_shrinks(self):
        have = {kind: sum(1 for e in self.data["red"] if e["kind"] == kind) for kind in known_red.KINDS}
        self.assertEqual(
            have,
            ENTRIES,
            "e2e/known-red.json and ENTRIES in scripts/test_known_red.py disagree. The list only shrinks: an entry goes when its "
            "test is fixed, and its kind's number goes down with it. Nothing is added to make a red run pass.",
        )
        self.assertEqual(sum(ENTRIES.values()), TOTAL, "ENTRIES and TOTAL disagree: a move between kinds leaves the sum as it was.")

    def test_every_entry_and_every_file_of_the_second_project_names_a_spec_file_here(self):
        named = {e["spec"] for e in self.data["red"]} | set(self.data["everyTool"])
        self.assertEqual(sorted(spec for spec in named if not (ROOT / "e2e" / spec).is_file()), [])

    def test_an_entrys_title_is_a_test_of_its_spec_file(self):
        # A title may be built in the file (a test per theme, per settings page), so the whole of it need
        # not be written there: four words in a row of it are.
        for e in self.data["red"]:
            source = (ROOT / "e2e" / e["spec"]).read_text()
            words = e["title"].split(" › ")[-1].split()
            runs = [" ".join(words[i : i + 4]) for i in range(max(1, len(words) - 3))]
            self.assertTrue(any(run in source for run in runs), f"{e['spec']}: {e['title']}")

    def test_the_second_project_sets_the_persons_own_setting_and_the_run_has_no_switch_of_its_own(self):
        # Until 25 Nov 2026 the run had a storage key of its own for the whole chrome. A folder that is not a
        # game now follows the setting a person ticks, and the old key is in nothing shipped or tested.
        found = subprocess.run(["git", "grep", "-l", "coldwave.chrome.whole", "--", "src", "e2e", "src-tauri", "crates", "plugins", "*.ts", "*.json"], cwd=ROOT, capture_output=True, text=True).stdout.split()
        self.assertEqual(found, [])
        config = (ROOT / "playwright.whole.config.ts").read_text()
        self.assertIn('const switchedOn = [{ name: "coldwave.features.everyTool", value: "1" }];', config)
        self.assertIn('"coldwave.features.everyTool"', (ROOT / "src/features/engine/features.ts").read_text())

    def gate(self):
        import importlib.machinery
        import importlib.util

        loader = importlib.machinery.SourceFileLoader("verify_gate", str(SCRIPTS / "verify"))
        gate = importlib.util.module_from_spec(importlib.util.spec_from_loader("verify_gate", loader))
        loader.exec_module(gate)
        return gate

    def test_the_whole_run_is_a_mode_of_its_own_and_no_part_of_the_gate_before_a_commit_or_a_push(self):
        gate = self.gate()
        # Then, as after every mode, the check that the run left the git hooks as committed.
        self.assertEqual([name for name, _ in gate.checks("whole")], ["browser tests, the whole set", "git hooks as committed"])
        for mode in ("fast", "full", "all"):
            self.assertNotIn("browser tests, the whole set", [name for name, _ in gate.checks(mode)])
        self.assertIn("test_known_red", gate.TOOL_TESTS)

    def test_the_whole_run_is_two_workers_and_no_retry_and_its_answer_is_the_judges(self):
        gate = self.gate()
        asked = []

        def ran(command, cwd=None, env=None):
            asked.append(command)
            # What playwright leaves: a red test that is listed nowhere, and its own exit code for one failure.
            Path(env["PLAYWRIGHT_JSON_OUTPUT_NAME"]).write_text(json.dumps(run_of(("zz.spec.ts", "is new", "unexpected"))))
            return 1, ""

        gate.run = ran
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        gate.WHOLE_RESULT = Path(folder.name) / "whole.json"
        code, said = gate.whole_browser_set()
        self.assertEqual(code, 1)
        self.assertIn("  zz.spec.ts: is new", said)
        self.assertEqual(said.splitlines()[-1], "1 tests in 1 spec files, 1 red, 1 not known")
        [command] = asked
        for pair in (["--config", "playwright.whole.config.ts"], ["--workers", "2"], ["--retries", "0"], ["--reporter", "json"]):
            self.assertEqual(command[command.index(pair[0]) + 1], pair[1])
        # A run that left no result is its own failure, never the judge's "no test ran" on an old file.
        gate.run = lambda command, cwd=None, env=None: (2, "the server did not start")
        self.assertEqual(gate.whole_browser_set(), (2, "the server did not start"))

    def test_the_command_lists_the_spec_files_for_the_run_on_upstreams_tree(self):
        said = subprocess.run([sys.executable, str(SCRIPTS / "known_red.py"), "--specs"], capture_output=True, text=True)
        self.assertEqual(said.returncode, 0, said.stderr)
        self.assertEqual(set(said.stdout.split()), {f"e2e/{spec}" for spec in {e["spec"] for e in self.data["red"]} | set(self.data["everyTool"])})


if __name__ == "__main__":
    unittest.main()
