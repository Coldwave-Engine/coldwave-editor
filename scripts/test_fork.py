"""Exercise the fork tools against disposable local Git repositories: the ancestry-based sync.

Run as a script, this file runs every fork tool test: branding, the tree's rules and the
source-import fixtures with its own.
"""

from pathlib import Path
import sys
import unittest


SCRIPTS = Path(__file__).resolve().parent

sys.path.insert(0, str(SCRIPTS))
import gitenv  # noqa: E402
from fixture_fork import ForkFixture  # noqa: E402

gitenv.refuse("test_fork")


class ForkWorkflowTests(ForkFixture):
    def test_sync_preserves_history_rebrands_new_files_and_leaves_commit_for_review(self):
        fork_head = self.brand_and_commit()
        upstream_head = self.advance_upstream("src/features/new.ts", 'export const name = "OpenIDEA";\n')
        self.git("tag", "v99.0.0", cwd=self.upstream)
        self.cli("sync")
        review_branch = self.git("branch", "--show-current")
        self.assertTrue(review_branch.startswith("codex/sync-upstream-"), review_branch)
        self.assertEqual(self.git("rev-parse", "main"), fork_head)
        self.assertEqual(self.git("rev-parse", "HEAD"), fork_head)
        self.assertEqual(self.git("rev-parse", "MERGE_HEAD"), upstream_head)
        self.assertIn('"Coldwave"', (self.root / "src/features/new.ts").read_text())
        self.assertEqual(self.git("diff"), "", "all branding and merged files should be staged")
        self.assertEqual(self.git("tag", "--list", "v99.0.0"), "")
        self.cli("rename", "--check")
        self.commit(self.root, "merge upstream and reapply Coldwave branding")
        self.assertEqual(self.git("rev-parse", "HEAD^1"), fork_head)
        self.assertEqual(self.git("rev-parse", "HEAD^2"), upstream_head)
        self.cli("status")

    def test_sync_refuses_tracked_and_untracked_work(self):
        self.brand_and_commit()
        head = self.git("rev-parse", "HEAD")
        self.write("untracked.txt", "keep this\n")
        self.cli("sync", ok=False)
        self.assertEqual((self.root / "untracked.txt").read_text(), "keep this\n")
        (self.root / "untracked.txt").unlink()
        self.write("conflict.txt", "keep edited file\n")
        self.cli("sync", ok=False)
        self.assertEqual((self.root / "conflict.txt").read_text(), "keep edited file\n")
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assertEqual(self.git("branch", "--show-current"), "main")
        self.assert_no_merge()

    def test_sync_dry_run_does_not_fetch_or_change_git_state(self):
        self.brand_and_commit()
        self.advance_upstream()
        self.git("remote", "set-url", "upstream", str(self.base / "does-not-exist"))
        refs = self.git("show-ref")
        head = self.git("rev-parse", "HEAD")
        self.cli("sync", "--dry-run")
        self.assertEqual(self.git("show-ref"), refs)
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), "")
        self.assert_no_merge()

    def assert_source_import_sync_refused(self, *args):
        original = self.brand_and_commit()
        imported = self.git("-c", "commit.gpgSign=false", "commit-tree", "HEAD^{tree}", "-m", "independent source import")
        self.git("update-ref", "refs/heads/main", imported, original)
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), "")
        self.assertEqual(self.git("rev-list", "--parents", "-n", "1", "HEAD"), imported)
        refs = self.git("show-ref")
        result = self.cli("sync", *args, ok=False)
        text = result.stdout + result.stderr
        self.assertIn("no shared ancestor", text)
        self.assertIn("FORK.md", text)
        self.assertNotIn("continue", text)
        self.assertNotIn("Would fetch", text)
        self.assertNotIn("Review branch:", text)
        self.assertEqual(self.git("rev-parse", "HEAD"), imported)
        self.assertEqual(self.git("branch", "--show-current"), "main")
        self.assertEqual(self.git("show-ref"), refs)
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), "")
        self.assert_no_merge()
        for name in ("coldwave-sync.json", "coldwave-maintenance.lock", "ORIG_HEAD"):
            path = Path(self.git("rev-parse", "--git-path", name))
            self.assertFalse((path if path.is_absolute() else self.root / path).exists(), name)
        if "--dry-run" in args:
            self.assertFalse((self.root / ".git/FETCH_HEAD").exists())

    def test_sync_dry_run_refuses_independent_source_import_without_writes(self):
        self.assert_source_import_sync_refused("--dry-run")

    def test_sync_refuses_independent_source_import_before_review_refs_or_state(self):
        self.assert_source_import_sync_refused()

    def test_failed_fetch_does_not_switch_branch(self):
        self.brand_and_commit()
        self.git("remote", "set-url", "upstream", str(self.base / "does-not-exist"))
        head = self.git("rev-parse", "HEAD")
        self.cli("sync", ok=False)
        self.assertEqual(self.git("branch", "--show-current"), "main")
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), "")
        self.assert_no_merge()

    def test_conflict_continue_reapplies_branding(self):
        self.brand_and_commit()
        self.write("conflict.txt", "fork value\n")
        fork_head = self.commit(self.root, "fork change")
        upstream_head = self.advance_upstream("conflict.txt", "upstream value\n")
        self.cli("sync", ok=False)
        self.assertEqual(self.git("rev-parse", "MERGE_HEAD"), upstream_head)
        self.cli("continue", ok=False)
        self.assertIn("<<<<<<<", (self.root / "conflict.txt").read_text())
        self.write("conflict.txt", "resolved value\n")
        self.git("add", "conflict.txt")
        self.cli("continue")
        self.assertEqual(self.git("rev-parse", "HEAD"), fork_head)
        self.cli("rename", "--check")
        self.commit(self.root, "resolved merge")
        self.assertEqual(self.git("rev-parse", "HEAD^2"), upstream_head)

    def test_abort_restores_original_branch_and_worktree(self):
        self.brand_and_commit()
        self.write("conflict.txt", "fork value\n")
        head = self.commit(self.root, "fork change")
        self.advance_upstream("conflict.txt", "upstream value\n")
        self.cli("sync", ok=False)
        self.cli("abort")
        self.assertEqual(self.git("branch", "--show-current"), "main")
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assertEqual((self.root / "conflict.txt").read_text(), "fork value\n")
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), "")
        self.assert_no_merge()

    def test_abort_also_reverts_a_clean_prepared_merge(self):
        head = self.brand_and_commit()
        self.advance_upstream("src/features/new.ts", 'export const name = "OpenIDEA";\n')
        self.cli("sync")
        self.cli("abort")
        self.assertEqual(self.git("branch", "--show-current"), "main")
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assertFalse((self.root / "src/features/new.ts").exists())
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), "")
        self.assert_no_merge()

    def test_another_sync_can_follow_a_committed_sync(self):
        self.brand_and_commit()
        self.advance_upstream("first.txt", "first feature\n")
        self.cli("sync")
        first_branch = self.git("branch", "--show-current")
        first_head = self.commit(self.root, "first upstream sync")
        second_upstream = self.advance_upstream("second.txt", "second feature\n")
        self.cli("sync")
        self.assertNotEqual(self.git("branch", "--show-current"), first_branch)
        self.assertEqual(self.git("rev-parse", first_branch), first_head)
        self.assertEqual(self.git("rev-parse", "HEAD"), first_head)
        self.assertEqual(self.git("rev-parse", "MERGE_HEAD"), second_upstream)
        self.commit(self.root, "second upstream sync")
        refs = self.git("show-ref")
        self.cli("sync")
        self.assertEqual(self.git("show-ref"), refs)
        self.assert_no_merge()

    def test_sync_refuses_detached_head_and_invalid_arguments(self):
        self.brand_and_commit()
        self.cli("sync", "--branch=--upload-pack=malicious", ok=False)
        self.cli("sync", "--remote=--all", ok=False)
        self.cli("sync", "--unknown-option", ok=False)
        self.git("checkout", "--detach")
        head = self.git("rev-parse", "HEAD")
        self.cli("sync", ok=False)
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assert_no_merge()

    def test_sync_after_integrating_and_deleting_review_branch(self):
        self.brand_and_commit()
        self.advance_upstream("first.txt", "first feature\n")
        self.cli("sync")
        review = self.git("branch", "--show-current")
        merged = self.commit(self.root, "first upstream sync")
        self.git("switch", "main")
        self.git("merge", "--ff-only", review)
        self.git("branch", "-d", review)
        incoming = self.advance_upstream("second.txt", "second feature\n")
        self.cli("sync")
        self.assertEqual(self.git("rev-parse", "HEAD"), merged)
        self.assertEqual(self.git("rev-parse", "MERGE_HEAD"), incoming)

    def test_concurrent_maintenance_lock_preserves_worktree(self):
        self.brand_and_commit()
        lock = Path(self.git("rev-parse", "--git-path", "coldwave-maintenance.lock"))
        if not lock.is_absolute():
            lock = self.root / lock
        lock.write_text("another process\n")
        head = self.git("rev-parse", "HEAD")
        self.cli("sync", ok=False)
        self.cli("rename", ok=False)
        self.cli("rename", "--check")
        self.assertEqual(lock.read_text(), "another process\n")
        self.assertEqual(self.git("rev-parse", "HEAD"), head)
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), "")

    def test_sync_refuses_an_unrelated_merge(self):
        self.brand_and_commit()
        self.git("checkout", "-b", "other")
        self.write("conflict.txt", "other\n")
        self.commit(self.root, "other change")
        self.git("checkout", "main")
        self.write("conflict.txt", "main\n")
        self.commit(self.root, "main change")
        merge = self.git("merge", "other", check=False)
        self.assertNotEqual(merge.returncode, 0)
        merge_head = self.git("rev-parse", "MERGE_HEAD")
        self.cli("sync", ok=False)
        self.cli("abort", ok=False)
        self.cli("continue", ok=False)
        self.assertEqual(self.git("rev-parse", "MERGE_HEAD"), merge_head)

    def test_replaced_merge_is_not_resumed_or_aborted(self):
        self.brand_and_commit()
        self.git("checkout", "-b", "unrelated")
        self.write("unrelated.txt", "keep unrelated merge\n")
        unrelated_head = self.commit(self.root, "unrelated feature")
        self.git("checkout", "main")
        self.advance_upstream()
        self.cli("sync")
        self.git("merge", "--abort")
        self.git("merge", "--no-ff", "--no-commit", "unrelated")
        self.assertEqual(self.git("rev-parse", "MERGE_HEAD"), unrelated_head)
        self.cli("continue", ok=False)
        self.cli("abort", ok=False)
        self.assertEqual(self.git("rev-parse", "MERGE_HEAD"), unrelated_head)
        self.assertEqual((self.root / "unrelated.txt").read_text(), "keep unrelated merge\n")


if __name__ == "__main__":
    from test_fork_branding import ForkBrandingTests  # noqa: F401
    from test_fork_drift import DriftReport, InstallLeavesHooksAlone  # noqa: F401
    from test_fork_import import SourceImportTests  # noqa: F401
    from test_fork_rules import InstallCommand, LaunchSplash, RepositoryRules  # noqa: F401

    unittest.main(verbosity=2)
