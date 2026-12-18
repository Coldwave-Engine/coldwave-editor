"""The gate runs the same from a git hook as from a shell, and harms no repository."""

import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parent
VERIFY = SCRIPTS / "verify"

sys.path.insert(0, str(SCRIPTS))
import gitenv  # noqa: E402


class GateFromAHook(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="verify test-")
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name) / "repo"
        self.repo.mkdir()
        self.env = {k: v for k, v in os.environ.items() if k not in gitenv.inherited()}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                        GIT_AUTHOR_NAME="Gate test", GIT_AUTHOR_EMAIL="gate@example.invalid",
                        GIT_COMMITTER_NAME="Gate test", GIT_COMMITTER_EMAIL="gate@example.invalid")
        self.git("init", "--initial-branch=main")

    def git(self, *args, check=True):
        return subprocess.run(["git", "-C", str(self.repo), *args], env=self.env, check=check,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

    def hook(self, name, body):
        hooks = self.repo / ".git" / "hooks"
        hooks.mkdir(exist_ok=True)
        path = hooks / name
        path.write_text("#!/bin/sh\n" + body)
        path.chmod(0o755)

    def test_git_points_a_hook_at_its_repository(self):
        # The premise of everything below: without care, a hook's children inherit these.
        seen = self.repo / "seen"
        self.hook("pre-commit", f'env | grep "^GIT_" > "{seen}"\n')
        (self.repo / "a.txt").write_text("a\n")
        self.git("add", "a.txt")
        self.git("commit", "-m", "one")
        self.assertIn("GIT_INDEX_FILE=", seen.read_text())

    def test_the_gate_called_from_a_real_hook_sees_none_of_them(self):
        out = self.repo / "environment.json"
        self.hook("pre-commit", f'"{sys.executable}" "{VERIFY}" --environment > "{out}"\n')
        (self.repo / "a.txt").write_text("a\n")
        self.git("add", "a.txt")
        self.git("commit", "-m", "one")
        seen = json.loads(out.read_text())
        # Nothing of the hook's repository is left for the checks, and the gate works on
        # its own checkout, not on the repository whose hook called it.
        self.assertEqual(seen["git"], [])
        self.assertEqual(seen["root"], str(SCRIPTS.parent))
        self.assertIn(seen["engine"], ("found", "missing", "skipped"))

    def test_the_tests_that_build_repositories_refuse_a_hook_environment(self):
        before = self.git("config", "--local", "--list").stdout
        for module in ("test_fork", "test_fork_branding", "test_fork_rules", "test_fork_import"):
            done = subprocess.run([sys.executable, "-m", "unittest", module], cwd=SCRIPTS,
                                  env=dict(self.env, GIT_DIR=str(self.repo / ".git"), GIT_WORK_TREE=str(self.repo)),
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            self.assertNotEqual(done.returncode, 0, module)
            self.assertIn("will not run while git is pointed at a real one", done.stdout)
        # The repository they were pointed at is as it was: no commit, no changed setting.
        self.assertEqual(self.git("config", "--local", "--list").stdout, before)
        self.assertNotEqual(self.git("rev-parse", "--verify", "HEAD", check=False).returncode, 0)

    def test_the_browser_tests_get_a_port_nobody_listens_on(self):
        import socket

        first = json.loads(subprocess.run([sys.executable, str(VERIFY), "--environment"], env=self.env,
                                          stdout=subprocess.PIPE, text=True, check=True).stdout)["port"]
        with socket.socket() as taken:
            taken.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            taken.bind(("127.0.0.1", first))
            taken.listen()
            second = json.loads(subprocess.run([sys.executable, str(VERIFY), "--environment"], env=self.env,
                                               stdout=subprocess.PIPE, text=True, check=True).stdout)["port"]
        self.assertNotEqual(second, first)

    def test_a_missing_engine_tool_is_said_not_passed_over(self):
        def engine(**env):
            return json.loads(subprocess.run([sys.executable, str(VERIFY), "--environment"],
                                             env=dict(self.env, **env), stdout=subprocess.PIPE, text=True,
                                             check=True).stdout)["engine"]

        self.assertEqual(engine(FROST_BIN=str(self.repo / "no-such-tool")), "missing")
        self.assertEqual(engine(FROST_BIN="none"), "skipped")
        self.assertEqual(engine(FROST_BIN=sys.executable), "found")


class BrowserRuns(unittest.TestCase):
    """What a browser run is given, by upstream's configuration with our three lines and by the gate."""

    CONFIG = (SCRIPTS.parent / "playwright.config.ts").read_text(encoding="utf-8")

    def test_every_run_has_two_workers_unless_asked_and_starts_warm_on_a_server_of_its_own(self):
        self.assertIn("workers: Number(process.env.COLDWAVE_E2E_WORKERS) || 2,", self.CONFIG)
        self.assertNotIn("workers: process.env.CI", self.CONFIG)
        self.assertIn('globalSetup: "./e2e/warmStart.ts",', self.CONFIG)
        self.assertTrue((SCRIPTS.parent / "e2e/warmStart.ts").is_file())
        self.assertIn('reuseExistingServer: process.env.COLDWAVE_E2E_REUSE === "1",', self.CONFIG)
        # Load is not answered with a longer wait: the test's clock and the wait for one thing are upstream's.
        self.assertIn("  timeout: 30_000,\n  expect: { timeout: 10_000 },", self.CONFIG)

    def test_the_whole_run_takes_the_same_three_from_the_gates_configuration(self):
        whole = (SCRIPTS.parent / "playwright.whole.config.ts").read_text(encoding="utf-8")
        self.assertIn('import base from "./playwright.config";', whole)
        self.assertIn("  ...base,", whole)
        for ours in ("workers", "globalSetup", "webServer"):
            self.assertNotIn(f"  {ours}:", whole, ours)

    def test_the_gates_browser_stage_has_half_the_cores_on_a_quiet_machine_and_three_on_a_busy_one(self):
        import importlib.machinery
        import importlib.util
        loader = importlib.machinery.SourceFileLoader("verify_gate", str(VERIFY))
        gate = importlib.util.module_from_spec(importlib.util.spec_from_loader("verify_gate", loader))
        loader.exec_module(gate)
        self.assertEqual(gate.browser_workers({}, cores=14, load=13.9), "7")
        self.assertEqual(gate.browser_workers({}, cores=14, load=14), "3")
        self.assertEqual(gate.browser_workers({}, cores=14, load=156), "3")
        self.assertEqual(gate.browser_workers({}, cores=2, load=0.5), "2")
        self.assertEqual(gate.browser_workers({}, cores=2, load=40), "2")
        self.assertEqual(gate.browser_workers({"CI": "1"}, cores=14, load=0), "2")
        self.assertEqual(gate.browser_workers({"COLDWAVE_E2E_WORKERS": "5"}, cores=14, load=156), "5")
        self.assertEqual(gate.browser_workers({"COLDWAVE_E2E_WORKERS": "3", "CI": "1"}, cores=14, load=0), "3")
        self.assertIn("WORKERS_VARIABLE: browser_workers()", VERIFY.read_text())

    def test_a_run_that_passed_says_what_it_could_not_judge(self):
        import importlib.machinery
        import importlib.util
        loader = importlib.machinery.SourceFileLoader("verify_gate", str(VERIFY))
        gate = importlib.util.module_from_spec(importlib.util.spec_from_loader("verify_gate", loader))
        loader.exec_module(gate)
        out = "ok 1\nNOT JUDGED: the machine was busy\nstderr | x > NOT JUDGED: another, 12 ms\nok 2\n"
        self.assertEqual(gate.judged((0, out)), (0, "NOT JUDGED: the machine was busy; NOT JUDGED: another, 12 ms"))
        self.assertEqual(gate.judged((0, "ok\n")), (0, "every claim judged"))
        self.assertEqual(gate.judged((1, "NOT JUDGED: x\nfailed\n")), (1, "NOT JUDGED: x\nfailed\n"))
        self.assertIn('("unit tests, ours", lambda: judged(run(', VERIFY.read_text())


class HooksAsCommitted(unittest.TestCase):
    """A run that leaves the hooks other than committed fails: the next push would run whatever was written there."""

    setUp_repository = GateFromAHook.setUp
    git = GateFromAHook.git

    def setUp(self):
        self.setUp_repository()
        import importlib.machinery
        import importlib.util

        loader = importlib.machinery.SourceFileLoader("verify_gate", str(VERIFY))
        self.gate = importlib.util.module_from_spec(importlib.util.spec_from_loader("verify_gate", loader))
        loader.exec_module(self.gate)
        self.hooks = self.repo / ".githooks"
        self.hooks.mkdir()
        for name in ("pre-commit", "pre-push"):
            (self.hooks / name).write_text(f"#!/bin/sh\nexec scripts/verify  # {name}\n")
        (self.repo / "a.txt").write_text("a\n")
        self.git("add", "-A")
        self.git("commit", "-m", "hooks")

    def test_hooks_as_committed_pass(self):
        self.assertEqual(self.gate.hooks_as_committed(self.repo), (0, ""))
        self.assertEqual(self.gate.hooks_as_committed(self.repo, None), (0, ""))
        # Other files may change in a run; only the hooks are held here.
        (self.repo / "a.txt").write_text("b\n")
        self.assertEqual(self.gate.hooks_as_committed(self.repo), (0, ""))

    def test_what_upstreams_hook_installer_did_on_7_dec_fails_by_name(self):
        # simple-git-hooks wrote its own pre-commit into the hooks path and removed the hook it had no command for.
        (self.hooks / "pre-commit").write_text('#!/bin/sh\nif [ "$SKIP_SIMPLE_GIT_HOOKS" = "1" ]; then\n    exit 0\nfi\npnpm lint-staged')
        (self.hooks / "pre-push").unlink()
        code, said = self.gate.hooks_as_committed(self.repo)
        self.assertEqual(code, 1)
        self.assertIn("  M .githooks/pre-commit\n", said)
        self.assertIn("  D .githooks/pre-push\n", said)
        self.assertIn("`git checkout HEAD -- .githooks`", said)

    def test_a_hook_written_beside_ours_fails(self):
        (self.hooks / "post-merge").write_text("#!/bin/sh\n")
        code, said = self.gate.hooks_as_committed(self.repo)
        self.assertEqual(code, 1)
        self.assertIn("  ? .githooks/post-merge\n", said)

    def test_before_a_commit_the_hooks_are_held_to_the_index_and_before_a_push_to_the_commit(self):
        (self.hooks / "pre-push").write_text("#!/bin/sh\nexec scripts/verify --all\n")
        self.git("add", ".githooks/pre-push")
        # A commit that changes a hook on purpose passes its own pre-commit, which runs the fast gate.
        self.assertEqual(self.gate.hooks_as_committed(self.repo, None), (0, ""))
        self.assertEqual(self.gate.hooks_as_committed(self.repo)[0], 1)

    def test_every_mode_checks_the_hooks_last(self):
        for mode in ("fast", "full", "all", "whole"):
            self.assertEqual(self.gate.checks(mode)[-1][0], "git hooks as committed", mode)

    def test_no_install_runs_upstreams_hook_installer(self):
        # The cause on 7 Dec 2026: pnpm installs before a script when the packages are not as the
        # lockfile says, and simple-git-hooks' own install step writes git's hooks, which are ours here.
        workspace = (SCRIPTS.parent / "pnpm-workspace.yaml").read_text(encoding="utf-8")
        self.assertIn("allowBuilds:\n  simple-git-hooks: false\n", workspace)


class LengthsOfOurFiles(unittest.TestCase):
    """scripts/lengths.py, in a repository of its own: an upstream file, files of ours, data."""

    def setUp(self):
        import fork_ours
        import lengths

        self.lengths, self.paths = lengths, fork_ours.UPSTREAM_PATHS
        self.tmp = tempfile.TemporaryDirectory(prefix="lengths test-")
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name) / "repo"
        self.repo.mkdir()
        self.env = {k: v for k, v in os.environ.items() if k not in gitenv.inherited()}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        subprocess.run(["git", "-C", str(self.repo), "init", "-q", "--initial-branch=main"], env=self.env, check=True)
        self.write(self.paths, fork_ours.HEADER + "up/long.ts\nup/short.ts\n")
        self.write("up/long.ts", "x\n" * 5000)     # upstream's: any length
        self.write("ours/short.ts", "x\n" * 999)
        self.write("ours/data.json", "1\n" * 5000)  # ours, and not source
        self.write("ours/notes.md", "a\n" * 5000)

    def write(self, name, text, track=True):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        if track:
            subprocess.run(["git", "-C", str(self.repo), "add", "--", name], env=self.env, check=True)

    def check(self, ceilings=None):
        return self.lengths.check(self.repo, ceilings or {})

    def test_a_file_of_ours_under_the_limit_passes_and_upstreams_and_data_are_not_counted(self):
        self.assertEqual(self.lengths.ours(self.repo), ["ours/short.ts"])
        self.assertEqual(self.check(), (0, "0 of 1 over, by 0 lines in all"))

    def test_a_file_of_ours_at_the_limit_fails_by_name(self):
        self.write("ours/long.ts", "x\n" * 1000)
        code, said = self.check()
        self.assertEqual(code, 1)
        self.assertEqual(said.splitlines(), ["ours/long.ts: 1000 lines. A source file of ours has fewer than 1000. Move code out to a new module, by what its parts are for."])
        # A test file's message says where the new test goes.
        self.write("ours/long.spec.ts", "x\n" * 1000, track=False)
        self.assertEqual(self.lengths.instead("ours/long.spec.ts"), "Put the new test in a new file beside it.")
        for name in ("e2e/studioFixture.ts", "crates/x/tests/real.rs", "scripts/test_fork.py", "src/a/b.test.tsx", "plugins/p/src/conversation_tests.rs"):
            self.assertEqual(self.lengths.instead(name), "Put the new test in a new file beside it.", name)
        # A last line with no end is a line.
        self.write("ours/long.ts", "x\n" * 998 + "x")
        self.assertEqual(self.check()[0], 0)
        self.write("ours/long.ts", "x\n" * 999 + "x")
        self.assertEqual(self.check()[0], 1)

    def test_a_new_file_is_seen_once_it_is_staged_and_a_file_beside_upstreams_is_ours(self):
        self.write("up/ours-beside.rs", "x\n" * 1200, track=False)
        self.assertEqual(self.check()[0], 0)
        self.write("up/ours-beside.rs", "x\n" * 1200)
        code, said = self.check()
        self.assertEqual((code, said.split(":")[0]), (1, "up/ours-beside.rs"))

    def test_a_listed_file_may_shrink_and_may_not_grow(self):
        self.write("ours/long.css", "x\n" * 1500)
        listed = {"ours/long.css": (1500, "its owner")}
        self.assertEqual(self.check(listed), (0, "1 of 2 over, by 501 lines in all"))
        self.write("ours/long.css", "x\n" * 1200)
        self.assertEqual(self.check(listed), (0, "1 of 2 over, by 201 lines in all"))
        self.write("ours/long.css", "x\n" * 1501)
        code, said = self.check(listed)
        self.assertEqual((code, said.strip()), (1, "ours/long.css: 1501 lines, 1 over its ceiling of 1500. A listed file may only shrink. Move code out to a new module, by what its parts are for."))

    def test_a_listed_file_under_the_limit_or_gone_must_come_off_the_list(self):
        self.write("ours/long.py", "x\n" * 999)
        code, said = self.check({"ours/long.py": (1500, "its owner")})
        self.assertEqual((code, said.strip()), (1, "ours/long.py: 999 lines, under 1000 now. Take it off the list in scripts/lengths.py."))
        code, said = self.check({"ours/gone.py": (1500, "its owner"), "up/long.ts": (5000, "its owner")})
        self.assertEqual(code, 1)
        self.assertEqual([line.split(":")[0] for line in said.splitlines()], ["ours/gone.py", "up/long.ts"])

    def test_lowering_closes_the_room_a_shrunk_file_left_and_touches_nothing_else(self):
        self.write("ours/long.css", "x\n" * 1200)
        self.write("ours/full.rs", "x\n" * 1300)
        self.write("ours/grown.ts", "x\n" * 1010)
        self.write("ours/small.py", "x\n" * 999)
        text = (
            "# a comment, kept\n"
            "CEILINGS = {\n"
            '    "ours/long.css": (1500, "its owner"),\n'
            '    "ours/full.rs": (1300, "its owner"),\n'
            '    "ours/grown.ts": (1005, "its owner"),\n'
            '    "ours/small.py": (1400, "its owner"),\n'
            '    "ours/gone.py": (1100, "carried, no owner"),\n'
            "}\n"
            'OTHER = {"ours/long.css": (1500, "not an entry: not on a line of its own")}\n'
        )
        new, said = self.lengths.lowered(text, self.lengths.sizes_of(self.repo))
        self.assertEqual(new, (
            "# a comment, kept\n"
            "CEILINGS = {\n"
            '    "ours/long.css": (1200, "its owner"),\n'
            '    "ours/full.rs": (1300, "its owner"),\n'
            '    "ours/grown.ts": (1005, "its owner"),\n'
            "}\n"
            'OTHER = {"ours/long.css": (1500, "not an entry: not on a line of its own")}\n'
        ))
        self.assertEqual(said, [
            "ours/long.css: 1500 -> 1200, 300 lines of room closed",
            "ours/grown.ts: left at 1005; the file has 1010 lines, 5 over. The check fails on it.",
            "ours/small.py: off the list, 999 lines, under 1000 now",
            "ours/gone.py: off the list, no source file of ours is at that path",
        ])
        # Lowered once, there is nothing more to lower: the same text, and only the grown file said.
        again, said = self.lengths.lowered(new, self.lengths.sizes_of(self.repo))
        self.assertEqual(again, new)
        self.assertEqual([line.split(":")[0] for line in said], ["ours/grown.ts"])

    def test_the_list_here_is_written_as_lowering_reads_it(self):
        # Every entry of the real list is one the rewrite finds: an entry written another way would never be lowered.
        text = Path(self.lengths.__file__).read_text(encoding="utf-8")
        found = [m["name"] for m in map(self.lengths.ENTRY.match, text.split("\n")) if m]
        self.assertEqual(found, list(self.lengths.CEILINGS))
        # With every file at its own ceiling the text comes back as it went in.
        at_ceiling = {name: ceiling for name, (ceiling, _) in self.lengths.CEILINGS.items()}
        self.assertEqual(self.lengths.lowered(text, at_ceiling), (text, []))
        # And the tool has the mode: one word, written into this file, nothing else.
        with contextlib.redirect_stderr(io.StringIO()) as said:
            self.assertEqual(self.lengths.main(["--raise"]), 2)
        self.assertEqual(said.getvalue(), "usage: python3 scripts/lengths.py [--lower]\n")

    def test_without_upstreams_paths_the_check_refuses_to_guess(self):
        (self.repo / self.paths).unlink()
        with self.assertRaises(SystemExit) as stopped:
            self.check()
        self.assertIn("upstream-paths.txt is missing", str(stopped.exception))
        # Nor does it read a list that lost its first line: every path would then count as upstream's or as ours by accident.
        self.write(self.paths, "up/long.ts\nup/short.ts\n")
        with self.assertRaises(SystemExit) as stopped:
            self.check()
        self.assertIn("does not begin with the line import-accept writes", str(stopped.exception))

    def test_upstreams_paths_here_are_the_accepted_upstreams_tree(self):
        import fork_ours

        root = SCRIPTS.parent
        text = (root / fork_ours.UPSTREAM_PATHS).read_text(encoding="utf-8")
        self.assertTrue(text.startswith(fork_ours.HEADER))
        names = text[len(fork_ours.HEADER):].split("\n")
        self.assertEqual(names.pop(), "")
        self.assertEqual(names, sorted(set(names)))
        # A file of ours that everything here rests on is not on it; one of upstream's is.
        self.assertNotIn("scripts/verify", names)
        self.assertNotIn(fork_ours.UPSTREAM_PATHS, names)
        self.assertIn("package.json", names)
        accepted = json.loads((root / ".coldwave/upstream-import.json").read_text())["acceptedUpstream"]
        tree = subprocess.run(["git", "-C", str(root), "ls-tree", "-r", "--name-only", "-z", accepted],
                              env=self.env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        if tree.returncode != 0:
            self.skipTest("upstream's commit is not in this clone; import-accept wrote the list from it")
        self.assertEqual(fork_ours.listing(tree.stdout), text)

    def test_this_tree_passes_and_every_ceiling_is_a_file_that_still_needs_it(self):
        code, said = self.lengths.check(SCRIPTS.parent)
        self.assertEqual(code, 0, said)
        for name, (ceiling, owner) in self.lengths.CEILINGS.items():
            self.assertGreaterEqual(ceiling, self.lengths.LIMIT, name)
            self.assertIn(owner, ("the game's window", "the engine door", "the sync", "carried, no owner"), name)
        # The gate runs it before a commit.
        self.assertIn('("lengths, ours", lambda: lengths.check(ROOT))', VERIFY.read_text())


class BrowserSpecsOfOurs(unittest.TestCase):
    """Every browser spec that is not upstream's is run by the gate, or listed beside the gate's list with its reason."""

    def setUp(self):
        import importlib.machinery
        import importlib.util

        loader = importlib.machinery.SourceFileLoader("verify_gate", str(VERIFY))
        self.gate = importlib.util.module_from_spec(importlib.util.spec_from_loader("verify_gate", loader))
        loader.exec_module(self.gate)

    def check(self, specs, browser, outside):
        return self.gate.specs_of_ours(specs, browser, outside)

    def test_a_spec_in_the_gate_and_one_outside_it_with_a_reason_pass(self):
        code, said = self.check(["e2e/a.spec.ts", "e2e/b.spec.ts"], ["e2e/a.spec.ts"], {"e2e/b.spec.ts": "carried"})
        self.assertEqual((code, said), (0, "1 in the gate, 1 outside it with a reason"))

    def test_a_new_spec_of_ours_in_neither_list_fails_and_the_sentence_says_where_to_add_it(self):
        code, said = self.check(["e2e/a.spec.ts", "e2e/new.spec.ts"], ["e2e/a.spec.ts"], {})
        self.assertEqual(code, 1)
        self.assertIn("e2e/new.spec.ts: a browser spec of ours that the gate does not run. Add it to BROWSER in scripts/verify", said)
        self.assertNotIn("e2e/a.spec.ts", said)

    def test_a_listed_file_that_is_gone_or_upstreams_or_in_both_lists_or_without_a_reason_fails(self):
        code, said = self.check(["e2e/a.spec.ts"], ["e2e/a.spec.ts", "e2e/gone.spec.ts"], {"e2e/a.spec.ts": " ", "e2e/theirs.spec.ts": "why"})
        self.assertEqual(code, 1)
        for sentence in (
            "e2e/gone.spec.ts: listed in scripts/verify, and no spec file of ours is at that path",
            "e2e/theirs.spec.ts: listed in scripts/verify, and no spec file of ours is at that path",
            "e2e/a.spec.ts: in BROWSER and in NOT_IN_THE_GATE",
            "e2e/a.spec.ts: NOT_IN_THE_GATE gives a reason for each file",
        ):
            self.assertIn(sentence, said)

    def test_this_tree_passes_and_the_fast_gate_runs_the_check(self):
        code, said = self.gate.specs_of_ours()
        self.assertEqual(code, 0, said)
        self.assertIn("browser specs, ours", [name for name, _ in self.gate.checks("fast")])


class UnitTestFilesOfOurs(BrowserSpecsOfOurs):
    """The same for unit tests: every test file that is not upstream's is under an entry of OURS, or listed with its reason."""

    def check(self, tests, inside, outside):
        return self.gate.units_of_ours(tests, inside, outside)

    def test_a_spec_in_the_gate_and_one_outside_it_with_a_reason_pass(self):
        code, said = self.check(["src/a/x.test.ts", "src/b.test.tsx", "src/c.test.ts"], ["src/a", "src/b.test.tsx"], {"src/c.test.ts": "carried"})
        self.assertEqual((code, said), (0, "2 files in the gate, 1 outside it with a reason"))

    def test_a_new_spec_of_ours_in_neither_list_fails_and_the_sentence_says_where_to_add_it(self):
        code, said = self.check(["src/a/x.test.ts", "src/ab/new.test.ts"], ["src/a"], {})
        self.assertEqual(code, 1)
        self.assertIn("src/ab/new.test.ts: a unit test file of ours that the gate does not run. Add it, or its folder, to OURS in scripts/verify.", said)
        self.assertNotIn("src/a/x.test.ts", said)

    def test_a_listed_file_that_is_gone_or_upstreams_or_in_both_lists_or_without_a_reason_fails(self):
        code, said = self.check(["src/a/x.test.ts"], ["src/a"], {"src/a/x.test.ts": " ", "src/theirs.test.ts": "why"})
        self.assertEqual(code, 1)
        for sentence in (
            "src/theirs.test.ts: listed in UNITS_NOT_IN_THE_GATE, and no test file of ours is at that path",
            "src/a/x.test.ts: run by OURS and in UNITS_NOT_IN_THE_GATE",
            "src/a/x.test.ts: UNITS_NOT_IN_THE_GATE gives a reason for each file",
        ):
            self.assertIn(sentence, said)

    def test_this_tree_passes_and_the_fast_gate_runs_the_check(self):
        code, said = self.gate.units_of_ours()
        self.assertEqual(code, 0, said)
        self.assertIn("unit test files, ours", [name for name, _ in self.gate.checks("fast")])
        # 26 Nov 2026: 132 carried files. The number only goes down.
        self.assertEqual(len(self.gate.UNITS_NOT_IN_THE_GATE), 131)


if __name__ == "__main__":
    unittest.main()
