"""`./coldwave drift` and the guard that keeps an install from writing git's hooks."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parent

sys.path.insert(0, str(SCRIPTS))
import gitenv  # noqa: E402

gitenv.refuse("test_fork_drift")


class DriftReport(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="drift test-")
        self.addCleanup(self.tmp.cleanup)
        home = Path(self.tmp.name)
        self.env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
                    "GIT_AUTHOR_NAME": "Drift fixture", "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                    "GIT_COMMITTER_NAME": "Drift fixture", "GIT_COMMITTER_EMAIL": "fixture@example.invalid"}
        self.root, self.upstream, self.cargo = home / "company", home / "upstream", home / "cargo"
        lock = '[[package]]\nname = "old"\nversion = "1.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n'
        for repo in (self.upstream, self.root):
            repo.mkdir()
            self.git(repo, "init", "--initial-branch=main")
            self.write(repo, "shared.txt", "one\ntwo\nthree\n")
            self.write(repo, "Cargo.lock", lock)
        self.base = self.commit(self.upstream, "upstream base")
        self.write(self.root, "shared.txt", "one\nours\nthree\n")
        self.write(self.root, ".coldwave/upstream-import.json", json.dumps({"version": 1, "acceptedUpstream": self.base}))
        self.commit(self.root, "company")
        self.write(self.upstream, "added.txt", "new\n")
        self.quiet = self.commit(self.upstream, "upstream adds a file")
        self.write(self.upstream, "shared.txt", "one\ntheirs\nthree\n")
        self.write(self.upstream, "Cargo.lock", lock + lock.replace('"old"', '"fresh"'))
        self.target = self.commit(self.upstream, "upstream changes the shared line and needs a new crate")
        self.git(self.root, "fetch", str(self.upstream), "main")
        (self.cargo / "registry/cache/index.crates.io-0").mkdir(parents=True)
        (self.cargo / "registry/cache/index.crates.io-0/old-1.0.0.crate").write_bytes(b"")

    def write(self, repo, path, text):
        dest = repo / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text)

    def git(self, repo, *args):
        done = subprocess.run(["git", "-C", str(repo), "-c", "core.hooksPath=" + os.devnull, *args],
                              env=self.env, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout.strip()

    def commit(self, repo, message):
        self.git(repo, "add", "--all")
        self.git(repo, "-c", "commit.gpgSign=false", "commit", "-m", message)
        return self.git(repo, "rev-parse", "HEAD")

    def test_drift_counts_the_commits_the_conflicts_and_the_crates_the_cache_lacks(self):
        import fork_drift

        before = self.git(self.root, "for-each-ref")
        status = self.git(self.root, "status", "--porcelain")
        report = fork_drift.Drift(self.root, RuntimeError).measure(self.target, cargo_home=self.cargo)
        self.assertEqual((report["behind"], report["conflicts"]), (2, 1))
        self.assertEqual([(i["path"], i["hunks"], i["recorded"][0]) for i in report["byHand"]], [("shared.txt", 1, "none")])
        self.assertEqual(report["cratesNotCached"], ["fresh-1.0.0"])
        # The commit before the lock that asks for the crate is the furthest one importable.
        self.assertEqual((report["furthestWithoutNewCrates"], report["furthestWithoutNewCratesBehind"]), (self.quiet, 1))
        text = fork_drift.summary(report)
        self.assertIn("2 commits", text)
        self.assertIn("a person resolves 1", text)
        self.assertIn("| `shared.txt` | 1 | none  |", fork_drift.summary(report, markdown=True))
        # Nothing in the checkout moved.
        self.assertEqual(self.git(self.root, "for-each-ref"), before)
        self.assertEqual(self.git(self.root, "status", "--porcelain"), status)

    def test_drift_at_the_baseline_is_nothing_to_do(self):
        import fork_drift

        report = fork_drift.Drift(self.root, RuntimeError).measure(self.base, cargo_home=self.cargo)
        self.assertEqual((report["behind"], report["conflicts"], report["byHand"]), (0, 0, []))


class InstallLeavesHooksAlone(unittest.TestCase):
    def test_an_install_that_rewrites_the_hooks_has_them_put_back_and_fails(self):
        import fork_install

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "pnpm-workspace.yaml").write_text("packages: []\n", encoding="utf-8")
            (root / "pnpm-lock.yaml").write_text("lockfileVersion: '9.0'\n", encoding="utf-8")
            hooks = root / ".githooks"
            hooks.mkdir()
            (hooks / "pre-commit").write_text("#!/bin/sh\nours\n")
            (hooks / "pre-push").write_text("#!/bin/sh\nscripts/verify\n")
            (hooks / "pre-push").chmod(0o755)
            seen = []

            def run(command, **kwargs):
                if command[1] == "--version":
                    return subprocess.CompletedProcess(command, 0, stdout="11.0.0\n", stderr="")
                seen.append(kwargs["env"].get("SKIP_INSTALL_SIMPLE_GIT_HOOKS"))
                # What upstream's hook installer did on 7 Dec 2026.
                (hooks / "pre-commit").write_text("#!/bin/sh\npnpm lint-staged\n")
                (hooks / "pre-push").unlink()
                return subprocess.CompletedProcess(command, 0)

            with self.assertRaisesRegex(ValueError, r"\.githooks/pre-commit, \.githooks/pre-push"):
                fork_install.install(root, ValueError, run=run)
            self.assertEqual(seen, ["1"])
            self.assertEqual((hooks / "pre-commit").read_text(), "#!/bin/sh\nours\n")
            self.assertEqual((hooks / "pre-push").read_text(), "#!/bin/sh\nscripts/verify\n")
            self.assertEqual((hooks / "pre-push").stat().st_mode & 0o777, 0o755)

            def quiet(command, **kwargs):
                if command[1] == "--version":
                    return subprocess.CompletedProcess(command, 0, stdout="11.0.0\n", stderr="")
                return subprocess.CompletedProcess(command, 3)

            self.assertEqual(fork_install.install(root, ValueError, run=quiet), 3)

    def test_the_hooks_are_ours_through_an_import(self):
        import fork_seams

        self.assertIn(".githooks/", fork_seams.KEPT_OURS)


if __name__ == "__main__":
    unittest.main(verbosity=2)
