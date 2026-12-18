"""Source-import behavior against independent disposable Git histories."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parent

sys.path.insert(0, str(SCRIPTS))
import gitenv  # noqa: E402

gitenv.refuse("test_fork_import")


class SourceImportTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="source-import test-")
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        self.root, self.upstream, self.candidate = (self.home / n for n in ("company", "upstream", "candidate"))
        self.env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull,
                    "GIT_AUTHOR_NAME": "Import fixture", "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                    "GIT_COMMITTER_NAME": "Import fixture", "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
                    "PYTHONDONTWRITEBYTECODE": "1"}
        for repo in (self.upstream, self.root):
            repo.mkdir()
            self.git(repo, "init", "--initial-branch=main")
            self.write(repo, "shared.txt", "base\n")
            self.write(repo, "company-edit.txt", "base\n")
        self.base = self.commit(self.upstream, "upstream base")
        for script in SCRIPTS.glob("fork*.py"):
            self.write(self.root, "scripts/" + script.name, script.read_text())
        self.write(self.root, "company-added.txt", "keep company product\n")
        self.write(self.root, "company-edit.txt", "company change\n")
        self.company = self.commit(self.root, "independent company import")
        self.write(self.upstream, "shared.txt", "upstream change\n")
        self.write(self.upstream, "upstream-added.txt", "new upstream feature\n")
        self.target = self.commit(self.upstream, "upstream target")
        self.fetch(self.root, self.target)

    def write(self, repo, path, text):
        dest = repo / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text)

    def git(self, repo, *args, ok=True):
        p = subprocess.run(["git", "-C", str(repo), "-c", "core.hooksPath=" + os.devnull, *args],
                           env=self.env, capture_output=True)
        if ok:
            self.assertEqual(p.returncode, 0, p.stderr.decode(errors="replace"))
        return p

    def commit(self, repo, message):
        self.git(repo, "add", "--all")
        self.git(repo, "-c", "commit.gpgSign=false", "commit", "-m", message)
        return self.git(repo, "rev-parse", "HEAD").stdout.decode().strip()

    def fetch(self, repo, target):
        self.git(repo, "fetch", "--no-tags", str(self.upstream), target)

    def cli(self, *args, root=None, ok=True):
        root = root or self.root
        p = subprocess.run([sys.executable, str(root / "scripts/fork.py"), *args], cwd=root,
                           env=self.env, capture_output=True, text=True)
        if ok:
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        else:
            self.assertNotEqual(p.returncode, 0, p.stdout + p.stderr)
        return p

    def start(self, *extra, ok=True):
        return self.cli("source-import", "--base", self.base, "--company", self.company,
                        "--target", self.target, "--candidate", str(self.candidate), *extra, ok=ok)

    def state(self):
        return json.loads((self.candidate / ".git/coldwave-import/state.json").read_text())

    def source_snapshot(self):
        return (self.git(self.root, "show-ref").stdout, (self.root / ".git/index").read_bytes(),
                self.git(self.root, "status", "--porcelain=v1", "-z").stdout)

    def test_clean_import_preserves_company_changes_and_has_durable_independent_objects(self):
        before = self.source_snapshot()
        self.start()
        self.assertEqual(self.source_snapshot(), before)
        self.assertEqual((self.candidate / "shared.txt").read_text(), "upstream change\n")
        self.assertEqual((self.candidate / "company-edit.txt").read_text(), "company change\n")
        self.assertEqual((self.candidate / "company-added.txt").read_text(), "keep company product\n")
        self.assertTrue(all(a["preserved"] for a in self.state()["companyAdditions"]))
        self.assertEqual(self.git(self.candidate, "rev-parse", "HEAD").stdout.decode().strip(), self.company)
        self.assertNotEqual(self.git(self.candidate, "merge-base", self.company, self.target, ok=False).returncode, 0)
        self.assertFalse((self.candidate / ".git/objects/info/alternates").exists())
        self.root.rename(self.home / "source-unavailable")
        self.upstream.rename(self.home / "upstream-unavailable")
        self.git(self.candidate, "fsck", "--full", "--no-dangling")

    def test_dry_run_calculates_without_source_refs_index_or_candidate_changes(self):
        before = self.source_snapshot()
        result = json.loads(self.start("--dry-run").stdout)
        self.assertEqual(result["status"], "dry-run")
        self.assertEqual(result["company"], self.company)
        self.assertTrue(result["candidateTree"])
        self.assertEqual(self.source_snapshot(), before)
        self.assertFalse(self.candidate.exists())

    def conflict(self):
        self.write(self.root, "shared.txt", "company conflicting change\n")
        self.company = self.commit(self.root, "company modification")
        self.start(ok=False)

    def test_conflicts_have_real_stages_and_resume_keeps_resolutions(self):
        self.conflict()
        before = self.source_snapshot()
        entries = self.git(self.candidate, "ls-files", "--unmerged").stdout.decode()
        for stage in (1, 2, 3):
            self.assertIn(str(stage) + "\tshared.txt", entries)
        self.assertIn("<<<<<<<", (self.candidate / "shared.txt").read_text())
        self.assertEqual(len([s for s in self.state()["stages"] if s["path"] == "shared.txt"]), 3)
        self.cli("import-continue", "--candidate", str(self.candidate), ok=False)
        self.write(self.candidate, "shared.txt", "reviewed combined resolution\n")
        self.git(self.candidate, "add", "shared.txt")
        self.cli("import-continue", "--candidate", str(self.candidate))
        self.assertEqual(self.state()["phase"], "ready")
        self.assertEqual((self.candidate / "shared.txt").read_text(), "reviewed combined resolution\n")
        self.assertFalse(self.git(self.root, "status", "--porcelain").stdout)
        self.assertEqual(before, self.source_snapshot())

    def test_abort_preserves_candidate_work_and_never_changes_source(self):
        self.conflict()
        before = self.source_snapshot()
        self.write(self.candidate, "untracked-notes.txt", "keep these review notes\n")
        work = (self.candidate / "shared.txt").read_bytes()
        self.cli("import-abort", "--candidate", str(self.candidate))
        self.assertEqual(self.state()["phase"], "aborted")
        self.assertEqual((self.candidate / "shared.txt").read_bytes(), work)
        self.assertTrue((self.candidate / "untracked-notes.txt").exists())
        self.assertEqual(self.source_snapshot(), before)
        self.cli("import-continue", "--candidate", str(self.candidate), ok=False)

    def test_dirty_wrong_sha_and_existing_destination_fail_before_candidate_creation(self):
        self.write(self.root, "new-work.txt", "unsaved\n")
        self.start(ok=False)
        self.assertFalse(self.candidate.exists())
        (self.root / "new-work.txt").unlink()
        self.cli("source-import", "--base", self.base[:12], "--company", self.company,
                 "--target", self.target, "--candidate", str(self.candidate), ok=False)
        self.assertFalse(self.candidate.exists())
        self.candidate.mkdir()
        self.write(self.candidate, "keep.txt", "not importer-owned\n")
        self.start(ok=False)
        self.assertEqual((self.candidate / "keep.txt").read_text(), "not importer-owned\n")

    def test_wrong_upstream_ancestry_and_changed_input_refs_fail_closed(self):
        self.cli("source-import", "--base", self.company, "--company", self.company,
                 "--target", self.target, "--candidate", str(self.candidate), ok=False)
        self.assertFalse(self.candidate.exists())
        self.start()
        self.git(self.candidate, "update-ref", "refs/coldwave/import/target", self.base)
        self.cli("import-continue", "--candidate", str(self.candidate), ok=False)

    def verification(self):
        p = self.home / "verification.json"
        p.write_text(json.dumps({"status": "passed", "commit": self.git(self.candidate, "rev-parse", "HEAD").stdout.decode().strip(),
                                 "checks": ["Fixture source and preservation reviewed"]}))
        return str(p)

    def test_acceptance_requires_committed_verified_result_and_supports_next_baseline(self):
        self.start()
        args = ("import-accept", "--candidate", str(self.candidate), "--verification", self.verification())
        self.cli(*args, ok=False)
        result = self.commit(self.candidate, "reviewed upstream source import")
        self.cli(*args, ok=False)  # The old receipt is bound to the previous commit.
        self.verification()
        self.cli(*args)
        manifest = json.loads((self.candidate / ".coldwave/upstream-import.json").read_text())
        self.assertEqual(manifest["companyResult"], result)
        self.assertEqual(manifest["acceptedUpstream"], self.target)
        # Upstream's paths at the accepted baseline are staged with it: they say which files are ours.
        import fork_ours
        self.assertEqual((self.candidate / fork_ours.UPSTREAM_PATHS).read_text(),
                         fork_ours.HEADER + "company-edit.txt\nshared.txt\nupstream-added.txt\n")
        self.assertEqual(self.git(self.candidate, "diff", "--cached", "--name-only").stdout.decode().split(),
                         [".coldwave/upstream-import.json", fork_ours.UPSTREAM_PATHS])
        accepted = self.commit(self.candidate, "record verified baseline")
        mine = fork_ours.ours(self.candidate)
        self.assertIn("company-added.txt", mine)
        self.assertIn(fork_ours.UPSTREAM_PATHS, mine)
        self.assertEqual([name for name in mine if name in ("shared.txt", "company-edit.txt", "upstream-added.txt")], [])
        second = self.home / "second"
        self.cli("source-import", "--base", self.base, "--company", accepted, "--target", self.target,
                 "--candidate", str(second), root=self.candidate, ok=False)
        repeat = self.cli("source-import", "--base", self.target, "--company", accepted, "--target", self.target,
                          "--candidate", str(second), root=self.candidate)
        self.assertEqual(json.loads(repeat.stdout)["status"], "already-at-baseline")
        self.assertFalse(second.exists())
        self.write(self.upstream, "second-upstream.txt", "next imported feature\n")
        newer = self.commit(self.upstream, "next upstream")
        self.fetch(self.candidate, newer)
        self.cli("source-import", "--base", self.target, "--company", accepted, "--target", newer,
                 "--candidate", str(second), root=self.candidate)
        self.assertEqual((second / "second-upstream.txt").read_text(), "next imported feature\n")
        self.assertEqual((second / "company-added.txt").read_text(), "keep company product\n")

    def test_acceptance_states_the_new_baseline_where_a_reader_looks(self):
        self.start()
        self.write(self.candidate, "FORK.md", "# Maintaining Coldwave\n\nHow the fork is kept.\n")
        self.commit(self.candidate, "reviewed source import")
        self.cli("import-accept", "--candidate", str(self.candidate), "--verification", self.verification())
        date = self.git(self.upstream, "show", "-s", "--format=%cs", self.target).stdout.decode().strip()
        manifest = json.loads((self.candidate / ".coldwave/upstream-import.json").read_text())
        self.assertEqual(manifest["acceptedUpstreamDate"], date)
        fork = (self.candidate / "FORK.md").read_text()
        self.assertTrue(fork.startswith("# Maintaining Coldwave\n\n<!-- coldwave:upstream:start -->\n\n**Synced to upstream:**"), fork)
        self.assertIn(f"at commit\n[`{self.target[:9]}`](https://github.com/l0ng-ai/openidea/commit/{self.target}) of {date}.", fork)
        self.assertIn(f"https://github.com/l0ng-ai/openidea/compare/{self.target}...main", fork)
        self.assertTrue(fork.endswith("<!-- coldwave:upstream:end -->\n\nHow the fork is kept.\n"), fork)
        self.assertIn("FORK.md", self.git(self.candidate, "diff", "--cached", "--name-only").stdout.decode().split())

    def test_acceptance_requires_review_of_changed_company_additions(self):
        self.start()
        self.write(self.candidate, "company-added.txt", "reviewed intentional alteration\n")
        self.commit(self.candidate, "reviewed source import")
        args = ("import-accept", "--candidate", str(self.candidate), "--verification", self.verification())
        self.cli(*args, ok=False)
        reviewed = self.home / "reviewed.json"
        reviewed.write_text(json.dumps(["company-added.txt"]))
        self.cli(*args, "--review-preservation", str(reviewed))
        self.assertEqual(self.state()["phase"], "accepted")

    def test_binary_add_add_conflict_does_not_silently_overwrite_company(self):
        (self.root / "binary.dat").write_bytes(b"company\0bytes")
        self.company = self.commit(self.root, "company binary")
        (self.upstream / "binary.dat").write_bytes(b"upstream\0bytes")
        self.target = self.commit(self.upstream, "upstream binary")
        self.fetch(self.root, self.target)
        self.start(ok=False)
        self.assertIn("binary.dat", self.git(self.candidate, "ls-files", "--unmerged").stdout.decode())
        self.assertTrue(any(m["kind"].startswith("CONFLICT") for m in self.state()["messages"]))

    def test_dry_run_reports_shared_surface_impacts_for_terminal_and_agent_crates(self):
        self.write(self.upstream, "crates/ide-agent/src/lib.rs", "// upstream change to shared agent crate\n")
        self.write(self.upstream, "src-tauri/src/cli.rs", "// upstream change to cli dispatch\n")
        self.target = self.commit(self.upstream, "upstream touches shared agent and cli surfaces")
        self.fetch(self.root, self.target)
        res = self.cli("source-import", "--base", self.base, "--company", self.company,
                       "--target", self.target, "--candidate", str(self.candidate), "--dry-run")
        payload = json.loads(res.stdout)
        surfaces = {item["surface"]: item for item in payload["sharedSurfaceImpacts"]}
        self.assertIn("crates/ide-agent/", surfaces)
        self.assertIn("src-tauri/src/cli.rs", surfaces)
        self.assertIn("ide-tui", surfaces["crates/ide-agent/"]["verify"])
        self.assertFalse(self.candidate.exists())

    def test_dry_run_reports_the_studio_seams_in_upstream_files(self):
        seams = ("src/workbench/TitleBar.tsx", "src/workbench/Workbench.tsx", "src/workbench/toolwindows/ToolWindows.tsx",
                 "crates/ide-host/src/ops/agent.rs", "crates/ide-host/src/lib.rs", "src/features/index.ts")
        for path in seams:
            self.write(self.upstream, path, "// upstream change\n")
        self.write(self.upstream, "src/platform/keymaps/intellij-macos.ts", "// upstream change\n")
        self.target = self.commit(self.upstream, "upstream touches files the studio hooks into")
        self.fetch(self.root, self.target)
        res = self.cli("source-import", "--base", self.base, "--company", self.company,
                       "--target", self.target, "--candidate", str(self.candidate), "--dry-run")
        surfaces = {item["surface"]: item for item in json.loads(res.stdout)["sharedSurfaceImpacts"]}
        for path in (*seams, "src/platform/keymaps/"):
            self.assertIn(path, surfaces)
            self.assertTrue(surfaces[path]["verify"])
        self.assertIn("ops::engine", surfaces["crates/ide-host/src/ops/agent.rs"]["verify"])

    @unittest.skipIf(os.name == "nt", "POSIX shell shim test")
    def test_git_239_merge_tree_fallback_matches_explicit_merge_base(self):
        import shutil
        self.write(self.root, "shared.txt", "company conflict\n")
        self.company = self.commit(self.root, "company conflict")
        direct = json.loads(
            self.cli("source-import", "--base", self.base, "--company", self.company,
                     "--target", self.target, "--candidate", str(self.candidate), "--dry-run").stdout
        )
        real_git = shutil.which("git")
        shim_dir = self.home / "git-shim"
        shim_dir.mkdir()
        shim = shim_dir / "git"
        shim.write_text(
            "#!/bin/sh\n"
            "for arg in \"$@\"; do\n"
            "  case \"$arg\" in\n"
            "    --merge-base=*)\n"
            "      echo \"error: unknown option \\`merge-base=${arg#--merge-base=}'\" >&2\n"
            "      exit 129\n"
            "      ;;\n"
            "  esac\n"
            "done\n"
            f"exec \"{real_git}\" \"$@\"\n"
        )
        shim.chmod(0o755)
        old_path = self.env["PATH"]
        self.env["PATH"] = f"{shim_dir}:{old_path}"
        try:
            fallback = json.loads(
                self.cli("source-import", "--base", self.base, "--company", self.company,
                         "--target", self.target, "--candidate", str(self.candidate), "--dry-run").stdout
            )
            self.start(ok=False)
            self.assertEqual(self.git(self.candidate, "for-each-ref", "refs/replace").stdout, b"")
        finally:
            self.env["PATH"] = old_path
        self.assertEqual(fallback, direct)
        self.assertEqual(self.state()["candidateTree"], direct["candidateTree"])

    def test_import_autofix_resolves_generated_locale_and_capability_conflicts_and_fails_closed_on_semantic_clashes(self):
        # Base: catalogs, a capability scoped by upstream's "windows", generated files
        base_en = json.dumps({"app.title": "OpenIDEA", "shared.keep": "Same"}, indent=2) + "\n"
        base_cap = json.dumps({"identifier": "default", "windows": ["main", "settings-*"], "permissions": ["core:default"]}, indent=2) + "\n"
        for repo in (self.upstream, self.root):
            self.write(repo, "src/bindings.ts", "// base bindings\n")
            self.write(repo, "src/platform/locales/text/en.json", base_en)
            self.write(repo, "src-tauri/capabilities/default.json", base_cap)
            self.write(repo, "src/features/agents/store.ts", "// base store\n")
        self.base = self.commit(self.upstream, "base with json and bindings")
        # Reset company onto new base snapshot while keeping independent history
        self.write(self.root, "src/bindings.ts", "// company bindings (+62 commands)\n")
        self.write(self.root, "src/platform/locales/text/en.json",
                   json.dumps({"app.title": "Coldwave", "shared.keep": "Same", "company.setup": "Setup"}, indent=2) + "\n")
        self.write(self.root, "src-tauri/capabilities/default.json",
                   json.dumps({"identifier": "default", "webviews": ["main", "settings-*"], "permissions": ["core:default", "company:crew"]}, indent=2) + "\n")
        self.write(self.root, "src/features/agents/store.ts", "// company crew route hook\n")
        self.company = self.commit(self.root, "company changes")

        # Upstream also edits the exact same files at EOF
        self.write(self.upstream, "src/bindings.ts", "// upstream bindings (+12 commands)\n")
        self.write(self.upstream, "src/platform/locales/text/en.json",
                   json.dumps({"app.title": "OpenIDEA", "shared.keep": "Same", "upstream.new": "Feature"}, indent=2) + "\n")
        self.write(self.upstream, "src-tauri/capabilities/default.json",
                   json.dumps({"identifier": "default", "windows": ["main", "settings-*", "editor-*"], "permissions": ["core:default", "upstream:new"]}, indent=2) + "\n")
        self.write(self.upstream, "src/features/agents/store.ts", "// upstream store change\n")
        self.target = self.commit(self.upstream, "upstream v0.1.49 changes")
        self.fetch(self.root, self.target)

        dry = json.loads(
            self.cli("source-import", "--base", self.base, "--company", self.company,
                     "--target", self.target, "--candidate", str(self.candidate), "--dry-run").stdout
        )
        self.assertIn("conflictTaxonomy", dry)
        self.assertGreaterEqual(dry["conflictTaxonomy"]["total"], 4)

        self.start(ok=False)
        preview = json.loads(self.cli("import-autofix", "--candidate", str(self.candidate), "--dry-run").stdout)
        self.assertTrue(preview["dryRun"])
        self.assertEqual(preview["resolvedCount"], 3)

        applied = json.loads(self.cli("import-autofix", "--candidate", str(self.candidate)).stdout)
        self.assertFalse(applied["dryRun"])
        self.assertEqual(applied["resolvedCount"], 3)

        # Semantic conflict (`store.ts`) MUST remain unmerged (fail-closed)
        unmerged = self.git(self.candidate, "diff", "--name-only", "--diff-filter=U").stdout.decode().splitlines()
        self.assertIn("src/features/agents/store.ts", unmerged)
        self.assertNotIn("src/bindings.ts", unmerged)
        self.assertNotIn("src/platform/locales/text/en.json", unmerged)
        self.assertNotIn("src-tauri/capabilities/default.json", unmerged)

        # Verify lossless 3-way merged JSON contents
        merged_en = json.loads((self.candidate / "src/platform/locales/text/en.json").read_text())
        self.assertEqual(merged_en["company.setup"], "Setup")
        self.assertEqual(merged_en["upstream.new"], "Feature")
        merged_cap = json.loads((self.candidate / "src-tauri/capabilities/default.json").read_text())
        # Our scoping by webview is kept, and it takes the window upstream added.
        self.assertNotIn("windows", merged_cap)
        self.assertEqual(merged_cap["webviews"], ["main", "settings-*", "editor-*"])
        self.assertIn("pnpm exec oxfmt src-tauri/capabilities/default.json src/platform/locales/text/en.json",
                      applied["postContinueCommands"])
        self.assertEqual(merged_cap["permissions"], ["core:default", "upstream:new", "company:crew"])

    def test_manifest_merges_keep_our_identity_and_our_version(self):
        from fork_import import _merge_manifest_json_3way

        b_pkg = {"name": "openidea", "version": "0.1.48", "scripts": {"build": "vite build"}, "dependencies": {"a": "1"}}
        c_pkg = {"name": "coldwave", "version": "0.5.0", "dependencies": {"a": "1"},
                 "scripts": {"build": "node scripts/check-module-paths.ts && vite build", "fork:test": "python3 scripts/test_fork.py"}}
        u_pkg = {"name": "openidea", "version": "0.1.49", "scripts": {"build": "vite build", "check:new": "tsc"},
                 "dependencies": {"a": "2", "katex": "1"}}
        merge = lambda path, *objs: _merge_manifest_json_3way(path, *(json.dumps(o).encode() for o in objs))
        merged = json.loads(merge("package.json", b_pkg, c_pkg, u_pkg))
        self.assertEqual(merged["name"], "coldwave")
        self.assertEqual(merged["version"], "0.5.0")
        self.assertEqual(merged["scripts"], {"build": c_pkg["scripts"]["build"], "check:new": "tsc", "fork:test": "python3 scripts/test_fork.py"})
        self.assertEqual(merged["dependencies"], {"a": "2", "katex": "1"})
        # Both sides rewrote one script differently: nobody is picked.
        clash = dict(u_pkg, scripts={"build": "vite build --mode x"})
        self.assertIsNone(merge("package.json", b_pkg, c_pkg, clash))

        b_conf = {"productName": "OpenIDEA", "version": "0.1.48", "identifier": "ai.example.upstream",
                  "bundle": {"createUpdaterArtifacts": True, "targets": "all"}, "plugins": {"updater": {"endpoints": ["https://up"]}}}
        c_conf = {"productName": "Coldwave", "version": "0.5.0", "identifier": "com.example.coldwave",
                  "bundle": {"createUpdaterArtifacts": False, "targets": "all", "resources": {"a/": "plugins/"}},
                  "plugins": {"updater": {"endpoints": []}}}
        u_conf = {"productName": "OpenIDEA", "version": "0.1.49", "identifier": "ai.example.upstream",
                  "bundle": {"createUpdaterArtifacts": True, "targets": "all", "fileAssociations": []},
                  "plugins": {"updater": {"endpoints": ["https://up"]}}}
        merged = json.loads(merge("src-tauri/tauri.conf.json", b_conf, c_conf, u_conf))
        self.assertEqual((merged["productName"], merged["identifier"], merged["version"]), ("Coldwave", "com.example.coldwave", "0.5.0"))
        self.assertEqual(merged["bundle"], {"createUpdaterArtifacts": False, "targets": "all", "fileAssociations": [], "resources": {"a/": "plugins/"}})
        self.assertEqual(merged["plugins"]["updater"]["endpoints"], [])

    def test_engine_version_bump_keeps_our_lines_and_refuses_anything_more(self):
        from fork_import import _merge_extension_manifest_3way

        base = b'pub const ENGINE_VERSION: &str = "1.11.0";\npub const HOST_FEATURES: &[&str] = &["git"];\n'
        ours = b'pub const ENGINE_VERSION: &str = "1.11.0";\npub const HOST_FEATURES: &[&str] = &["git", "game"];\n'
        bumped = b'pub const ENGINE_VERSION: &str = "1.13.0";\npub const HOST_FEATURES: &[&str] = &["git"];\n'
        merged = _merge_extension_manifest_3way(base, ours, bumped).decode()
        self.assertIn('ENGINE_VERSION: &str = "1.13.0"', merged)
        self.assertIn('"game"', merged)
        # Upstream changed more than the version, or we moved the version ourselves: left to a person.
        self.assertIsNone(_merge_extension_manifest_3way(base, ours, bumped.replace(b'"git"', b'"git", "ssh"')))
        self.assertIsNone(_merge_extension_manifest_3way(base, ours.replace(b"1.11.0", b"1.12.0"), bumped))

    def test_locale_key_added_by_both_sides_is_upstreams_unless_ours_names_something_of_ours(self):
        from fork_import import _merge_locale_catalog_3way

        dump = lambda obj: json.dumps(obj, ensure_ascii=False).encode("utf-8")
        base = dump({"Save": "保存"})
        target = dump({"Save": "保存", "Skills": "技能", "OpenIDEA Skills": "OpenIDEA 技能", "About OpenIDEA": "关于 OpenIDEA"})
        ours = dump({"Save": "保存", "Skills": "技能列表", "Open in Studio": "在 Studio 中打开", "About OpenIDEA": "关于 Coldwave"})
        merged = json.loads(_merge_locale_catalog_3way(base, base, ours, target).decode("utf-8"))
        self.assertEqual(merged["Skills"], "技能")
        self.assertEqual(merged["Open in Studio"], "在 Studio 中打开")
        self.assertEqual(merged["OpenIDEA Skills"], "OpenIDEA 技能")
        # Ours is upstream's wording with the name changed: one entry, ours.
        self.assertEqual(merged["About OpenIDEA"], "关于 Coldwave")
        # A key of ours that upstream words differently is not decided by the tool.
        for term_key, mine, theirs in (("Device Preview", "设备预览", "预览"), ("Start", "开始 Coldwave", "开始")):
            self.assertIsNone(_merge_locale_catalog_3way(base, base, dump({"Save": "保存", term_key: mine}), dump({"Save": "保存", term_key: theirs})))

    def test_a_string_upstream_rewords_leaves_with_the_key_branding_wrote_for_it(self):
        from fork_import import _merge_locale_catalog_3way

        dump = lambda obj: json.dumps(obj, ensure_ascii=False).encode("utf-8")
        base = dump({"Save": "Save", "Restart OpenIDEA": "Restart OpenIDEA"})
        branded = dump({"Save": "Save", "Restart Coldwave": "Restart Coldwave"})
        ours = dump({"Save": "Save", "Restart Coldwave": "Restart Coldwave", "Play": "Play"})
        # Upstream rewords the string: its old key is gone on both sides, so is ours for it.
        target = dump({"Save": "Save", "Restart OpenIDEA now": "Restart OpenIDEA now"})
        merged = json.loads(_merge_locale_catalog_3way(base, branded, ours, target).decode("utf-8"))
        self.assertEqual(merged, {"Save": "Save", "Restart OpenIDEA now": "Restart OpenIDEA now", "Play": "Play"})
        # Upstream keeps the string: the key is upstream's again, and the branding step renames it.
        kept = json.loads(_merge_locale_catalog_3way(base, branded, ours, base).decode("utf-8"))
        self.assertEqual(kept, {"Save": "Save", "Restart OpenIDEA": "Restart OpenIDEA", "Play": "Play"})
        # A wording of ours for a renamed key is not the branding's: it stays.
        mine = dump({"Save": "Save", "Restart Coldwave": "Restart the editor"})
        self.assertEqual(json.loads(_merge_locale_catalog_3way(base, branded, mine, base).decode("utf-8"))["Restart Coldwave"], "Restart the editor")
        # Upstream changes a string we took out: still not the tool's to decide.
        self.assertIsNone(_merge_locale_catalog_3way(base, branded, dump({"Restart Coldwave": "Restart Coldwave"}), dump({"Save": "Save!", "Restart OpenIDEA": "Restart OpenIDEA"})))

    def test_a_wording_of_ours_for_a_renamed_key_takes_the_place_of_upstreams_string(self):
        from fork_import import _merge_locale_catalog_3way

        dump = lambda obj: json.dumps(obj, ensure_ascii=False).encode("utf-8")
        base = dump({"Save": "保存", "Project (.openidea/plugins)": "项目 (.openidea/plugins)"})
        branded = dump({"Save": "保存", "Project plugins": "项目 (.coldwave/plugins)"})
        mine = dump({"Save": "保存", "Project plugins": "项目插件"})
        # Upstream keeps its string: its key would be renamed onto ours by the branding step, so it goes.
        merged = json.loads(_merge_locale_catalog_3way(base, branded, mine, base).decode("utf-8"))
        self.assertEqual(merged, {"Save": "保存", "Project plugins": "项目插件"})
        # Upstream changes its string: not the tool's to decide.
        changed = dump({"Save": "保存", "Project (.openidea/plugins)": "项目（.openidea/plugins）"})
        self.assertIsNone(_merge_locale_catalog_3way(base, branded, mine, changed))

    def test_a_string_we_reword_in_the_source_leaves_the_catalog_under_both_its_keys(self):
        from fork_import import _merge_locale_catalog_3way

        dump = lambda obj: json.dumps(obj, ensure_ascii=False).encode("utf-8")
        base = dump({"Save": "Save", "Workspace (.openidea/settings.toml)": "Workspace (.openidea/settings.toml)"})
        branded = dump({"Save": "Save", "Workspace (.coldwave/settings.toml)": "Workspace (.coldwave/settings.toml)"})
        # A targeted rule words the source "Workspace (project settings)": neither key is ours.
        ours = dump({"Save": "Save", "Workspace (project settings)": "Workspace (project settings)"})
        merged = json.loads(_merge_locale_catalog_3way(base, branded, ours, base).decode("utf-8"))
        self.assertEqual(merged, {"Save": "Save", "Workspace (project settings)": "Workspace (project settings)"})

    def test_a_catalog_upstream_adds_comes_without_the_keys_we_removed_from_the_ones_we_had(self):
        from fork_import import _catalog_keys_we_removed, _prune_new_locale_catalog

        base = {"Save": "Guardar", "Allow tool call?": "¿Permitir?", "About OpenIDEA": "Acerca de OpenIDEA", "Zoom In IDE": "Acercar"}
        branded = {"Save": "Guardar", "Allow tool call?": "¿Permitir?", "About Coldwave": "Acerca de Coldwave", "Zoom In IDE": "Acercar"}
        ours = {"Save": "Guardar", "About Coldwave": "Acerca de Coldwave", "Zoom In": "Acercar"}
        # Another catalog still carries one of the keys: it is not a text we stopped saying.
        other = ({"Zoom In IDE": "放大"}, {"Zoom In IDE": "放大"}, {"Zoom In IDE": "放大"})
        self.assertEqual(_catalog_keys_we_removed([(base, branded, ours)]), {"Allow tool call?", "Zoom In IDE"})
        removed = _catalog_keys_we_removed([(base, branded, ours), other])
        self.assertEqual(removed, {"Allow tool call?"})
        # Branding that also drops an entry leaves the places unknown: a renamed key then counts as kept.
        shorter = {key: value for key, value in branded.items() if key != "Save"}
        self.assertEqual(_catalog_keys_we_removed([(base, shorter, ours)]), {"Allow tool call?", "Zoom In IDE"})

        dump = lambda obj: json.dumps(obj, ensure_ascii=False).encode("utf-8")
        added = {"Save": "Kaydet", "Allow tool call?": "İzin ver?", "About OpenIDEA": "OpenIDEA hakkında", "Zoom In IDE": "Yakınlaştır"}
        pruned = json.loads(_prune_new_locale_catalog(dump(added), removed).decode("utf-8"))
        self.assertEqual(list(pruned), ["Save", "About OpenIDEA", "Zoom In IDE"])
        self.assertIsNone(_prune_new_locale_catalog(dump({"Save": "Kaydet"}), removed))

    def test_autofix_takes_upstreams_built_components_and_keeps_a_removed_plugin_removed(self):
        kept, fixture, gone = "plugins/official/csv-editor", "crates/ide-plugin/tests/fixtures/hello", "plugins/official/checkstyle"
        for repo in (self.upstream, self.root):
            for plugin in (kept, fixture, gone):
                self.write(repo, plugin + "/plugin.toml", "id = 1\n")
                self.write(repo, plugin + "/dist/plugin.wasm", "base build\n")
                self.write(repo, plugin + "/dist/plugin.wasm.sources", "base\n")
        self.base = self.commit(self.upstream, "base with built components")
        for plugin in (kept, fixture):
            self.write(self.root, plugin + "/dist/plugin.wasm", "our build of branded sources\n")
            self.write(self.root, plugin + "/dist/plugin.wasm.sources", "ours\n")
        shutil.rmtree(self.root / gone)
        self.company = self.commit(self.root, "our builds, one plugin removed")
        for plugin in (kept, fixture, gone):
            self.write(self.upstream, plugin + "/dist/plugin.wasm", "upstream build for the new interface\n")
            self.write(self.upstream, plugin + "/dist/plugin.wasm.sources", "upstream\n")
        self.target = self.commit(self.upstream, "upstream rebuilt its plugins")
        self.fetch(self.root, self.target)

        dry = json.loads(self.cli("source-import", "--base", self.base, "--company", self.company,
                                  "--target", self.target, "--candidate", str(self.candidate), "--dry-run").stdout)
        self.assertEqual(dry["conflictTaxonomy"]["byCategory"], {"built-plugin-component": 6})
        self.start(ok=False)
        applied = json.loads(self.cli("import-autofix", "--candidate", str(self.candidate)).stdout)
        self.assertEqual((applied["resolvedCount"], applied["remainingCount"]), (6, 0))
        self.assertEqual(applied["postContinueCommands"], ["plugins/build.sh"])
        self.assertEqual((self.candidate / kept / "dist/plugin.wasm").read_text(), "upstream build for the new interface\n")
        self.assertEqual((self.candidate / fixture / "dist/plugin.wasm.sources").read_text(), "upstream\n")
        self.assertFalse((self.candidate / gone).exists())
        self.assertEqual(self.git(self.candidate, "ls-files", "--", gone).stdout, b"")
        self.assertEqual(self.git(self.candidate, "diff", "--name-only", "--diff-filter=U").stdout, b"")
        self.cli("import-continue", "--candidate", str(self.candidate))

    def test_autofix_keeps_our_agents_guide_and_skills_when_upstream_removes_its_own(self):
        guide, skill, link, alias = "AGENTS.md", ".agents/skills/verify/SKILL.md", ".claude/skills/verify", "CLAUDE.md"
        for repo in (self.upstream, self.root):
            self.write(repo, guide, "# Rules\n")
            self.write(repo, skill, "Run the gate.\n")
            (repo / ".claude/skills").mkdir(parents=True)
            os.symlink("../../.agents/skills/verify", repo / link)
            os.symlink("AGENTS.md", repo / alias)
            self.git(repo, "add", "--", link, alias)
            self.write(repo, "a.txt", "base\n")
        self.base = self.commit(self.upstream, "base with a guide and a skill")
        self.write(self.root, "a.txt", "ours\n")
        self.company = self.commit(self.root, "ours")
        # Upstream takes all four out, names them in its ignore file, and adds a skill of its own.
        self.git(self.upstream, "rm", "-q", "-r", "--", guide, alias, ".agents", ".claude")
        self.write(self.upstream, ".gitignore", "AGENTS.md\nCLAUDE.md\n.agents/\n.claude/\n")
        self.write(self.upstream, "a.txt", "theirs\n")
        self.target = self.commit(self.upstream, "upstream removed its guide and skills")
        self.fetch(self.root, self.target)
        self.start(ok=False)
        for path in (guide, skill, link, alias):
            self.assertFalse(os.path.lexists(self.candidate / path), path)
        applied = json.loads(self.cli("import-autofix", "--candidate", str(self.candidate)).stdout)
        kept = sorted(r["path"] for r in applied["resolved"] if r["strategy"] == "kept-ours")
        self.assertEqual(kept, sorted([guide, skill, link, alias]))
        self.assertEqual((self.candidate / guide).read_text(), "# Rules\n")
        self.assertEqual((self.candidate / skill).read_text(), "Run the gate.\n")
        # A link comes back as a link, staged although upstream's ignore file names it.
        self.assertEqual(os.readlink(self.candidate / link), "../../.agents/skills/verify")
        self.assertEqual(os.readlink(self.candidate / alias), "AGENTS.md")
        staged = self.git(self.candidate, "ls-files", "-s", "--", link, alias).stdout.decode().splitlines()
        self.assertEqual([line.split()[0] for line in staged], ["120000", "120000"])
        self.assertEqual(self.git(self.candidate, "diff", "--cached", "--name-only", self.company, "--",
                                  guide, alias, ".agents", ".claude").stdout, b"")
        self.assertEqual([r["path"] for r in applied["remaining"]], ["a.txt"])

    def test_autofix_keeps_our_workflows_whatever_upstream_did_to_them(self):
        ours, changed, added = ".github/workflows/ci.yml", ".github/workflows/smoke.yml", ".github/workflows/new.yml"
        for repo in (self.upstream, self.root):
            self.write(repo, ours, "on: push\n")
            self.write(repo, changed, "on: push\n")
            self.write(repo, "a.txt", "base\n")
        self.base = self.commit(self.upstream, "base with workflows")
        self.write(self.root, ours, "on: workflow_dispatch\n")
        self.write(self.root, "a.txt", "ours\n")
        self.company = self.commit(self.root, "our workflow")
        self.write(self.upstream, ours, "on: pull_request\n")
        self.write(self.upstream, changed, "on: schedule\n")
        self.write(self.upstream, added, "on: push\n")
        self.write(self.upstream, "a.txt", "theirs\n")
        self.target = self.commit(self.upstream, "upstream changed its workflows")
        self.fetch(self.root, self.target)
        self.start(ok=False)
        applied = json.loads(self.cli("import-autofix", "--candidate", str(self.candidate)).stdout)
        kept = sorted(r["path"] for r in applied["resolved"] if r["strategy"] == "kept-ours")
        self.assertEqual(kept, [ours, added, changed])
        self.assertEqual((self.candidate / ours).read_text(), "on: workflow_dispatch\n")
        self.assertEqual((self.candidate / changed).read_text(), "on: push\n")
        self.assertFalse((self.candidate / added).exists())
        self.assertEqual(self.git(self.candidate, "diff", "--cached", "--name-only", self.company, "--", ".github").stdout, b"")
        self.assertEqual([r["path"] for r in applied["remaining"]], ["a.txt"])

    def test_autofix_leaves_upstreams_community_files_absent(self):
        funding, form, readme = ".github/FUNDING.yml", ".github/ISSUE_TEMPLATE/bug_report.yml", "README.zh-CN.md"
        old, new = ".github/assets/group-3.png", ".github/assets/group-4.png"
        for path in (funding, form, readme, old):
            self.write(self.upstream, path, "upstream's own\n")
        for repo in (self.upstream, self.root):
            self.write(repo, ".github/tool-versions.env", "NODE=22\n")
            self.write(repo, "a.txt", "base\n")
        self.base = self.commit(self.upstream, "base with community files")
        self.write(self.root, "a.txt", "ours\n")
        self.company = self.commit(self.root, "this repository does not have them")
        # Upstream changes three, replaces a picture with a new one and adds a template.
        for path in (funding, form, readme):
            self.write(self.upstream, path, "upstream's own, changed\n")
        self.git(self.upstream, "rm", "-q", "--", old)
        self.write(self.upstream, new, "a new picture\n")
        self.write(self.upstream, ".github/pull_request_template.md", "## What and why\n")
        self.write(self.upstream, ".github/tool-versions.env", "NODE=24\n")
        self.write(self.upstream, "a.txt", "theirs\n")
        self.target = self.commit(self.upstream, "upstream changed its community files")
        self.fetch(self.root, self.target)
        self.start(ok=False)
        applied = json.loads(self.cli("import-autofix", "--candidate", str(self.candidate)).stdout)
        kept = sorted(r["path"] for r in applied["resolved"] if r["strategy"] == "kept-ours")
        self.assertEqual(kept, sorted([funding, form, readme, new, ".github/pull_request_template.md"]))
        for path in (funding, form, readme, old, new, ".github/pull_request_template.md"):
            self.assertFalse((self.candidate / path).exists(), path)
            self.assertEqual(self.git(self.candidate, "ls-files", "--", path).stdout, b"", path)
        # What is not on the list still follows upstream: the tool versions our smoke workflow reads.
        self.assertEqual((self.candidate / ".github/tool-versions.env").read_text(), "NODE=24\n")
        self.assertEqual([r["path"] for r in applied["remaining"]], ["a.txt"])

    def test_autofix_leaves_upstreams_documentation_site_absent(self):
        page, other, site, mark = "docs/en/start.mdx", "docs/zh/start.mdx", "docs/docs.json", "docs/logo/dark.svg"
        ours = "docs/fork/seams.md"
        for path in (page, other, site, mark):
            self.write(self.upstream, path, "upstream's site\n")
        for repo in (self.upstream, self.root):
            self.write(repo, "a.txt", "base\n")
        self.base = self.commit(self.upstream, "base with the documentation site")
        self.write(self.root, ours, "how the seams work here\n")
        self.write(self.root, "a.txt", "ours\n")
        self.company = self.commit(self.root, "this repository has its own pages and none of the site")
        # Upstream rewrites a page and the site's index, adds a page and a whole language, drops a
        # picture, and leaves the other language's page as it was.
        for path in (page, site):
            self.write(self.upstream, path, "upstream's site, changed\n")
        self.write(self.upstream, "docs/en/new.mdx", "a new page\n")
        self.write(self.upstream, "docs/ja/start.mdx", "a new language\n")
        self.git(self.upstream, "rm", "-q", "--", mark)
        self.write(self.upstream, "a.txt", "theirs\n")
        self.target = self.commit(self.upstream, "upstream changed its documentation site")
        self.fetch(self.root, self.target)
        self.start(ok=False)
        applied = json.loads(self.cli("import-autofix", "--candidate", str(self.candidate)).stdout)
        kept = sorted(r["path"] for r in applied["resolved"] if r["strategy"] == "kept-ours")
        self.assertEqual(kept, sorted([page, site, "docs/en/new.mdx", "docs/ja/start.mdx"]))
        for path in (page, other, site, mark, "docs/en/new.mdx", "docs/ja/start.mdx"):
            self.assertFalse((self.candidate / path).exists(), path)
        # Nothing under docs/ but ours, as this side committed it.
        self.assertEqual(self.git(self.candidate, "ls-files", "--", "docs").stdout.decode().split(), [ours])
        self.assertEqual((self.candidate / ours).read_text(), "how the seams work here\n")
        self.assertEqual(self.git(self.candidate, "diff", "--cached", "--name-only", self.company, "--", "docs").stdout, b"")
        self.assertEqual([r["path"] for r in applied["remaining"]], ["a.txt"])

    def test_lazy_split_pairs_name_files_of_this_checkout(self):
        from fork_import import LAZY_SPLIT_TARGETS

        repo = SCRIPTS.parent
        for wrapper, body in LAZY_SPLIT_TARGETS.items():
            self.assertTrue((repo / wrapper).is_file(), wrapper)
            self.assertTrue((repo / body).is_file(), body)
        self.assertEqual(LAZY_SPLIT_TARGETS["src/editor/core/model/document.ts"], "src/editor/core/model/docModel.ts")
        # A pair is a file upstream has and a file only we have: the body upstream's change is carried into.
        upstreams = set(Path(repo / ".coldwave" / "upstream-paths.txt").read_text().split())
        for wrapper, body in LAZY_SPLIT_TARGETS.items():
            self.assertIn(wrapper, upstreams, wrapper)
            self.assertNotIn(body, upstreams, body)
        # Two pairs that stood unrecorded until 25 Nov 2026: an import met them with no advice.
        self.assertEqual(LAZY_SPLIT_TARGETS["src/editor/core/model/attachment.ts"], "src/editor/core/model/attachmentView.ts")
        self.assertEqual(LAZY_SPLIT_TARGETS["src/editor/core/view/PasteHistoryDialog.tsx"], "src/editor/core/view/PasteHistoryView.tsx")
        # Upstream's two source-control files are taken whole: their dialogs are not split out here any more.
        self.assertFalse([wrapper for wrapper in LAZY_SPLIT_TARGETS if wrapper.startswith("src/features/vcs/")])
        # Nor are the two log editors (a plugin's and a container's): their wrappers held nothing of ours.
        self.assertFalse([wrapper for wrapper in LAZY_SPLIT_TARGETS if wrapper.endswith("/logEditor.tsx")])

    def test_a_conflict_in_a_seam_says_what_must_keep_holding(self):
        from fork_import import seam_for, summarize_conflicts

        self.assertEqual(seam_for("src/features/agents/session/SessionStatus.tsx")[0], "src/features/agents/session/SessionStatus.tsx")
        self.assertEqual(seam_for("src/features/agents/session/turns.tsx")[0], "src/features/agents/session/")
        self.assertIsNone(seam_for("src/features/run/index.ts"))
        stages = [{"path": p, "mode": "100644", "oid": "0" * 40, "stage": n}
                  for p in ("src-tauri/src/menu.rs", "package.json", "crates/ide-extension/src/manifest.rs", "src/features/run/index.ts")
                  for n in (1, 2, 3)]
        items = {item["path"]: item for item in summarize_conflicts(stages)["items"]}
        self.assertIn("coldwave_menu::bar", items["src-tauri/src/menu.rs"]["seam"]["contract"])
        self.assertIn("--lib menu", items["src-tauri/src/menu.rs"]["seam"]["verify"])
        self.assertNotIn("seam", items["src/features/run/index.ts"])
        self.assertEqual(items["package.json"]["category"], "manifest-version-or-config")
        self.assertEqual(items["crates/ide-extension/src/manifest.rs"]["category"], "manifest-version-or-config")

    def test_autofix_merges_the_manifests_and_asks_for_a_plugin_rebuild_when_the_interface_moved(self):
        engine = 'pub const ENGINE_VERSION: &str = "%s";\npub const HOST_FEATURES: &[&str] = &[%s];\n'
        package = lambda name, version, extra: json.dumps({"name": name, "version": version, "scripts": {"dev": "vite", **extra}}, indent=2) + "\n"
        for repo in (self.upstream, self.root):
            self.write(repo, "package.json", package("openidea", "0.1.48", {}))
            self.write(repo, "crates/ide-extension/src/manifest.rs", engine % ("1.11.0", '"git"'))
            self.write(repo, "wit/world.wit", "package example:plugin@1.11.0;\n")
        self.base = self.commit(self.upstream, "base with manifests")
        self.write(self.root, "package.json", package("coldwave", "0.1.48", {"fork:test": "python3 scripts/test_fork.py"}))
        self.write(self.root, "crates/ide-extension/src/manifest.rs", engine % ("1.11.0", '"git", "game"'))
        self.write(self.root, "plugins/company/coldwave-ledger/Cargo.toml", "[package]\n")
        self.write(self.root, "plugins/company/coldwave-crew/Cargo.toml", "[package]\n")
        self.write(self.root, "plugins/company/coldwave-preview/plugin.toml", "id = 1\n")
        self.company = self.commit(self.root, "our manifests")
        self.write(self.upstream, "package.json", package("openidea", "0.1.49", {"check:new": "tsc"}))
        self.write(self.upstream, "crates/ide-extension/src/manifest.rs", engine % ("1.13.0", '"git"'))
        self.write(self.upstream, "wit/world.wit", "package example:plugin@1.13.0;\n")
        self.target = self.commit(self.upstream, "upstream release")
        self.fetch(self.root, self.target)

        self.start(ok=False)
        applied = json.loads(self.cli("import-autofix", "--candidate", str(self.candidate)).stdout)
        self.assertEqual({r["path"]: r["strategy"] for r in applied["resolved"]},
                         {"package.json": "json-manifest-3way-merge", "crates/ide-extension/src/manifest.rs": "extension-engine-version-bump"})
        self.assertEqual(applied["postContinueCommands"],
                         ["pnpm exec oxfmt package.json", "plugins/build.sh company/coldwave-crew company/coldwave-ledger"])
        self.assertEqual(self.state()["postContinueCommands"], applied["postContinueCommands"])
        merged = json.loads((self.candidate / "package.json").read_text())
        # Our version is our own: an import of upstream keeps it.
        self.assertEqual((merged["name"], merged["version"]), ("coldwave", "0.1.48"))
        self.assertEqual(merged["scripts"], {"dev": "vite", "check:new": "tsc", "fork:test": "python3 scripts/test_fork.py"})
        rust = (self.candidate / "crates/ide-extension/src/manifest.rs").read_text()
        self.assertIn('"1.13.0"', rust)
        self.assertIn('"game"', rust)
        self.assertEqual(self.git(self.candidate, "diff", "--name-only", "--diff-filter=U").stdout, b"")


if __name__ == "__main__":
    unittest.main()
