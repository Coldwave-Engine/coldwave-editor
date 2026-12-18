"""The gate's record serves a check only on the inputs it passed on, never a check that said it
left something unchecked, and stops no gate whatever its file holds."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))
import gate_record  # noqa: E402
import gitenv  # noqa: E402

ENV = {"HOME": "/home/gate", "LANG": "C", "TERM": "xterm", "CARGO_BUILD_JOBS": "4"}
TOOLS = {"machine": "Darwin arm64", "node": "v24", "pnpm": "11", "rustc": "rustc 1.95", "cargo": "cargo 1.95",
         "playwright": "chromium-1248", "packages": "aa bb", "engine": "cc"}


class TheRecord(unittest.TestCase):
    def setUp(self):
        gitenv.refuse("test_gate_record")
        self.tmp = tempfile.TemporaryDirectory(prefix="gate record test-")
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name) / "repo"
        self.repo.mkdir()
        self.path = Path(self.tmp.name) / "passed.jsonl"
        env = dict(os.environ, GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                   GIT_AUTHOR_NAME="Gate test", GIT_AUTHOR_EMAIL="gate@example.invalid",
                   GIT_COMMITTER_NAME="Gate test", GIT_COMMITTER_EMAIL="gate@example.invalid")
        for args in (["init", "--initial-branch=main"], ["add", "-A"], ["commit", "-qm", "one"]):
            if args[0] == "add":
                (self.repo / "a.txt").write_text("a\n")
            subprocess.run(["git", "-C", str(self.repo), *args], env=env, check=True, capture_output=True)

    def record(self, env=ENV, tools=TOOLS, reading=True):
        return gate_record.Record(self.repo, None, reading=reading, path=self.path, env=env, tools=tools)

    def passes(self, *names, out="ok\n", env=ENV, tools=TOOLS):
        record = self.record(env, tools)
        for name in names:
            record.ran_one(name, 0, 12.0, out)
        record.finish()
        return record

    def test_a_check_that_passed_on_these_inputs_is_served_with_its_time(self):
        self.passes("lint", "browser tests")
        again = self.record()
        self.assertEqual(again.served("browser tests"), 12.0)
        self.assertIsNone(again.served("typecheck"))
        self.assertEqual(again.closing(), "record: served 1 checks, 12 s when they last ran; ran 0 checks, 0 s")

    def test_another_variable_or_tool_serves_nothing_and_says_which(self):
        self.passes("lint")
        other = self.record(env=dict(ENV, FROST_BIN="/elsewhere/frost"))
        self.assertIsNone(other.served("lint"))
        self.assertIn("variable FROST_BIN", other.missed)
        other = self.record(tools=dict(TOOLS, engine="dd"))
        self.assertIsNone(other.served("lint"))
        self.assertIn("tool engine", other.missed)
        # The runner's own knobs are no input.
        self.assertEqual(self.record(env=dict(ENV, CARGO_BUILD_JOBS="2", COLDWAVE_E2E_WORKERS="3")).served("lint"), 12.0)

    def test_another_tree_serves_nothing(self):
        self.passes("lint")
        (self.repo / "a.txt").write_text("b\n")
        self.assertIsNone(self.record().served("lint"))

    def test_a_check_that_left_something_unchecked_is_not_put_on_record(self):
        for out in ("NOT JUDGED: the machine was busy; NOT JUDGED: another",
                    "stderr | x > NOT JUDGED: the machine was busy\nok",
                    "Ran 40 tests in 9.1s\n\nOK (skipped=1)",
                    "SKIPPED: no frost tool found",
                    "  skipped the player's picture: no graphics adapter"):
            self.path.unlink(missing_ok=True)
            record = self.passes("engine crate tests", out=out)
            self.assertTrue(record.held and record.held[0].startswith("engine crate tests passed and said"), out)
            self.assertIsNone(self.record().served("engine crate tests"), out)
        # A count of skipped tests in a summary, or a word inside a line, is not such a line.
        self.path.unlink(missing_ok=True)
        self.passes("unit tests, ours", out="Tests  348 passed | 0 skipped (348)\nevery claim judged")
        self.assertEqual(self.record().served("unit tests, ours"), 12.0)

    def test_a_check_kept_off_the_record_or_failed_is_not_served(self):
        record = self.record()
        record.ran_one("public", 0, 2.0, "ok", recorded=False)
        record.ran_one("lint", 1, 2.0, "error")
        record.finish()
        self.assertFalse(self.path.exists())
        self.assertIsNone(self.record().served("public"))

    def test_a_torn_or_foreign_line_stops_nothing_and_serves_nothing(self):
        self.passes("lint")
        whole = self.path.read_text()
        torn = json.dumps(dict(json.loads(whole), passed=["typecheck"]))
        self.path.write_text(torn[: len(torn) // 2] + "\n[1, 2]\n{\"tree\": 3}\nnot json\n" + whole)
        again = self.record()
        self.assertEqual(again.served("lint"), 12.0)
        self.assertIsNone(again.served("typecheck"))
        self.assertIn("  (4 lines of the record are not the gate's and are left out)", again.finish())

    def test_a_run_with_no_record_serves_nothing_and_still_records(self):
        self.passes("lint")
        fresh = self.record(reading=False)
        self.assertIsNone(fresh.served("lint"))
        self.assertEqual(fresh.missed, "")
        fresh.ran_one("typecheck", 0, 3.0, "ok")
        fresh.finish()
        self.assertEqual(self.record().served("typecheck"), 3.0)

    def test_nothing_is_put_on_record_when_a_file_changed_while_the_run_went_on(self):
        record = self.record()
        record.ran_one("lint", 0, 1.0, "ok")
        (self.repo / "a.txt").write_text("changed\n")
        self.assertIn("  a file changed while this ran: nothing is put on record", record.finish())
        self.assertFalse(self.path.exists())

    def test_a_line_is_one_write_of_one_line(self):
        self.passes("lint")
        self.passes("typecheck")
        lines = self.path.read_text().split("\n")
        self.assertEqual([json.loads(line)["passed"] for line in lines if line], [["lint"], ["typecheck"]])


class FromAHook(unittest.TestCase):
    def test_a_hook_s_run_and_a_run_by_hand_have_one_key(self):
        hand = dict(ENV, PATH="/usr/bin:/bin")
        hook = dict(hand, PATH="/X/Developer/git-core:/usr/bin:/bin", GIT_EXEC_PATH="/X/Developer/git-core",
                    GIT_AUTHOR_NAME="Gate test", GIT_AUTHOR_EMAIL="gate@example.invalid", GIT_AUTHOR_DATE="@1 +0000",
                    SDKROOT="/X/SDKs/MacOSX.sdk", CPATH="/usr/local/include", LIBRARY_PATH="/usr/local/lib")
        self.assertNotEqual(gate_record.key(None, None, hook, TOOLS)["env"], gate_record.key(None, None, hand, TOOLS)["env"])
        gitenv.drop_hooks(hook, exec_path="/X/Developer/git-core")
        self.assertEqual(hook, hand)
        self.assertEqual(gate_record.key(None, None, hook, TOOLS), gate_record.key(None, None, hand, TOOLS))


if __name__ == "__main__":
    unittest.main()
