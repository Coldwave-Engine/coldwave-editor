"""What this checkout must hold: the rules of the tree, the launch splash, the install command."""

import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest


SCRIPTS = Path(__file__).resolve().parent

sys.path.insert(0, str(SCRIPTS))
import gitenv  # noqa: E402

gitenv.refuse("test_fork_rules")


class RepositoryRules(unittest.TestCase):
    def test_upstream_only_workflows_start_by_hand(self):
        from fork_branding import _manual_only
        text = (
            "name: Release\non:\n  push:\n    tags: [\"v*\"]\n  # by hand\n  workflow_dispatch:\n    inputs:\n"
            "      tag:\n        required: true\n  schedule:\n    - cron: \"17 * * * *\"\n\npermissions:\n  contents: read\n"
        )
        want = "name: Release\non:\n  workflow_dispatch:\n    inputs:\n      tag:\n        required: true\n\npermissions:\n  contents: read\n"
        self.assertEqual(_manual_only(text), want)
        self.assertEqual(_manual_only(want), want)
        self.assertEqual(_manual_only("on:\n  push:\n\njobs: {}\n"), "on:\n  workflow_dispatch:\n\njobs: {}\n")

    def test_the_tree_has_none_of_upstreams_community_files(self):
        from fork_import import KEPT_OURS
        root = Path(__file__).resolve().parent.parent
        tracked = subprocess.run(["git", "-C", str(root), "ls-files", ".github", "README*"],
                                 stdout=subprocess.PIPE, check=True).stdout.decode().split()
        # Under .github: our workflows, our issue forms and pull-request template, and the tool
        # versions the Language smoke workflow reads. A new file of upstream's there fails here,
        # and a person decides what it is.
        ours = [".github/ISSUE_TEMPLATE/bug.yml", ".github/ISSUE_TEMPLATE/config.yml",
                ".github/ISSUE_TEMPLATE/feature.yml", ".github/pull_request_template.md"]
        other = [path for path in tracked if path.startswith(".github/") and not path.startswith(".github/workflows/")]
        self.assertEqual(other, ours + [".github/tool-versions.env"])
        self.assertEqual([path for path in tracked if path.startswith("README")], ["README.md"])
        absent = [prefix for prefix in KEPT_OURS if prefix.startswith((".github/", "README")) and prefix != ".github/workflows/"]
        self.assertEqual(len(absent), 6)
        self.assertEqual([path for path in tracked if path.startswith(tuple(absent))], ours)

    def test_the_tree_has_none_of_upstreams_documentation_site(self):
        from fork_import import KEPT_OURS
        root = Path(__file__).resolve().parent.parent
        self.assertIn("docs/", KEPT_OURS)
        tracked = subprocess.run(["git", "-C", str(root), "ls-files", "docs"],
                                 stdout=subprocess.PIPE, check=True).stdout.decode().split()
        # Under docs/: how this repository's tools work, and two plans. A page of upstream's
        # site there fails here, and a person decides what it is.
        self.assertTrue(tracked)
        self.assertEqual([path for path in tracked if not path.startswith(("docs/fork/", "docs/superpowers/"))], [])
        self.assertIn("docs/fork/seams.md", tracked)
        # The guide sends nobody to a page of that site.
        guide = (root / "AGENTS.md").read_text(encoding="utf-8")
        for gone in ("docs/en", "docs/zh", "docs.json", "mint dev"):
            self.assertNotIn(gone, guide, gone)

    def test_a_source_folder_named_target_stays_tracked(self):
        from fork_branding import _gitignore
        once = _gitignore("node_modules\n# Rust\ntarget/\n*.log\n")
        self.assertEqual(once, "node_modules\n# Rust\ntarget/\n!crates/*/src/target/\n*.log\n")
        self.assertEqual(_gitignore(once), once)

    def test_the_tree_has_every_module_file_a_crate_declares_under_src_target(self):
        root = Path(__file__).resolve().parent.parent
        tracked = subprocess.run(["git", "-C", str(root), "ls-files", "crates/ide-ssh/src/target"],
                                 stdout=subprocess.PIPE, check=True).stdout.decode().split()
        self.assertIn("crates/ide-ssh/src/target/remote_url.rs", tracked)

    def test_luau_is_its_own_language(self):
        from fork_branding import _builtin_luau, _lua_without_luau
        lua = 'id = "lua"\nextensions = ["lua", "luau", "rockspec"]\ntree-sitter = "lua"\n'
        once = _lua_without_luau(lua)
        self.assertEqual(once, 'id = "lua"\nextensions = ["lua", "rockspec"]\ntree-sitter = "lua"\n')
        self.assertEqual(_lua_without_luau(once), once)
        registry = (
            '    ("log", include_str!("../../../languages/log.toml")),\n'
            '    ("lua", include_str!("../../../languages/lua.toml")),\n'
            '    ("makefile", include_str!("../../../languages/makefile.toml")),\n'
        )
        once = _builtin_luau(registry)
        self.assertEqual(once.splitlines()[2], '    ("luau", include_str!("../../../languages/luau.toml")),')
        self.assertEqual(len(once.splitlines()), 4)
        self.assertEqual(_builtin_luau(once), once)

    def test_the_tree_keeps_luau_out_of_lua(self):
        root = Path(__file__).resolve().parent.parent
        self.assertNotIn('"luau"', (root / "languages/lua.toml").read_text(encoding="utf-8"))
        luau = (root / "languages/luau.toml").read_text(encoding="utf-8")
        self.assertIn('extensions = ["luau"]', luau)
        self.assertNotIn("tree-sitter", luau.split("\nid = ")[1])
        self.assertNotIn("language-servers", luau)

    def test_the_device_preview_is_named_in_what_people_and_agents_read(self):
        from fork_branding import _is_preview_text, _preview_text
        source = (
            '    return Err(IdeError::not_found("Display preview has closed."));\n'
            '    AgentError::Unavailable => "Display is unavailable.",\n'
            '    description:"Lists only Display targets.",\n'
            '    if line.trim() == "Display class: 0" { let input = DisplayInput::Tap; }\n'
        )
        once = _preview_text(source)
        self.assertIn('"Device Preview has closed."', once)
        self.assertIn('"Device Preview is unavailable."', once)
        self.assertIn('"Lists only Device Preview targets."', once)
        self.assertIn('"Display class: 0" { let input = DisplayInput::Tap; }', once)
        self.assertEqual(_preview_text(once), once)
        self.assertTrue(_is_preview_text("crates/ide-display/src/service.rs"))
        self.assertTrue(_is_preview_text("src-tauri/src/display_mcp.rs"))
        self.assertFalse(_is_preview_text("crates/ide-display/src/native/macos/input/fixture_tests.rs"))
        self.assertFalse(_is_preview_text("crates/ide-display/tests/android_emulator.rs"))

    def test_luau_types_like_lua(self):
        from fork_branding import _LUAU_TYPING, _luau_types_like_lua
        root = Path(__file__).resolve().parent.parent
        for relative, (before, after) in _LUAU_TYPING.items():
            rule = _luau_types_like_lua(relative)
            once = rule("head\n" + before + "tail\n")
            self.assertIn(after, once)
            self.assertEqual(rule(once), once)
            self.assertEqual(rule("nothing of it"), "nothing of it")
            self.assertIn(after, (root / relative).read_text(encoding="utf-8"), relative)

    def test_the_window_with_no_project_is_titled_for_the_studio(self):
        from fork_branding import _WELCOME_TITLE, _welcome_title
        once = _welcome_title('<TitleBar minimal title="Welcome to Coldwave" />')
        self.assertEqual(once, '<TitleBar minimal title="Welcome to Coldwave" />')
        self.assertEqual(_welcome_title(once), once)
        root = Path(__file__).resolve().parent.parent
        self.assertIn(f'title="{_WELCOME_TITLE}"', (root / "src/workbench/Welcome.tsx").read_text(encoding="utf-8"))
        for locale in ("en", "zh"):
            catalog = json.loads((root / f"src/platform/locales/text/{locale}.json").read_text(encoding="utf-8"))
            self.assertIn(_WELCOME_TITLE, catalog)
        self.assertNotEqual(catalog[_WELCOME_TITLE], _WELCOME_TITLE)

    def test_the_tree_has_the_agents_guide_and_the_shared_skills(self):
        from fork_import import KEPT_OURS
        root = Path(__file__).resolve().parent.parent
        ours = ("AGENTS.md", "CLAUDE.md", ".agents/", ".claude/skills/")
        for prefix in ours:
            self.assertIn(prefix, KEPT_OURS)
        # Every kept path is the workflows, one of upstream's absent community files, one of
        # these, docs/ (test_the_tree_has_none_of_upstreams_documentation_site), or git's hooks
        # (test_fork_drift.InstallLeavesHooksAlone).
        self.assertEqual(len(KEPT_OURS), 1 + 6 + len(ours) + 1 + 1)
        listed = subprocess.run(["git", "-C", str(root), "ls-files", "-s", "--", "AGENTS.md", "CLAUDE.md", ".agents", ".claude"],
                                stdout=subprocess.PIPE, check=True).stdout.decode().splitlines()
        modes = {line.split("\t", 1)[1]: line.split()[0] for line in listed}
        skills = ("eval", "issue-fix", "verify")
        self.assertEqual(sorted(modes), sorted(
            ["AGENTS.md", "CLAUDE.md"] + [f".agents/skills/{name}/SKILL.md" for name in skills]
            + [f".claude/skills/{name}" for name in skills]))
        # CLAUDE.md and the three entries under .claude/skills are links to the files beside them.
        links = sorted(path for path, mode in modes.items() if mode == "120000")
        self.assertEqual(links, sorted(["CLAUDE.md"] + [f".claude/skills/{name}" for name in skills]))
        # Upstream's ignore file names them since it took its own out; ours must not, or a new skill is never seen.
        ignored = subprocess.run(["git", "-C", str(root), "check-ignore", "--no-index", "AGENTS.md", "CLAUDE.md",
                                  ".agents/skills/new/SKILL.md", ".claude/skills/verify"], stdout=subprocess.PIPE)
        self.assertEqual((ignored.returncode, ignored.stdout), (1, b""))
        # Neither sends an agent to a file this repository does not have.
        for relative in ("AGENTS.md", ".agents/skills/issue-fix/SKILL.md"):
            self.assertNotIn("pull_request_template", (root / relative).read_text(encoding="utf-8"), relative)


class LaunchSplash(unittest.TestCase):
    UPSTREAM = (
        '<head>\n    <script src="/boot.js"></script>\n    <link rel="stylesheet" href="/splash.css" />\n  </head>\n'
        '  <body>\n    <div id="root"></div>\n    <div id="splash" class="splash" data-tauri-drag-region>\n'
        '      <svg class="splash-logo" viewBox="0 0 64 64"><path d="M0 0" /></svg>\n'
        '      <svg class="splash-wordmark" role="img" aria-label="OpenIDEA"><path d="M0 0" /></svg>\n'
        '      <div class="splash-bar" role="progressbar" aria-label="Loading"><i></i></div>\n'
        '    </div>\n    <script type="module" src="/src/main.tsx"></script>\n  </body>\n'
    )

    def test_the_splash_replaces_upstreams_and_keeps_what_the_app_drives(self):
        from fork_visuals import brand_visual
        once = brand_visual("index.html", self.UPSTREAM)
        self.assertEqual(brand_visual("index.html", once), once)
        self.assertNotIn("splash-logo", once)
        self.assertNotIn("splash-wordmark", once)
        self.assertEqual(once.count('<div id="splash" class="splash" data-tauri-drag-region>'), 1)
        self.assertEqual(once.count('href="/coldwave-splash.css"'), 1)
        self.assertLess(once.index('href="/splash.css"'), once.index('href="/coldwave-splash.css"'))
        # Ours runs after upstream's boot.js, which restores the last theme: it then follows the system.
        self.assertEqual(once.count('<script src="/coldwave-boot.js"></script>'), 1)
        self.assertLess(once.index('src="/boot.js"'), once.index('src="/coldwave-boot.js"'))
        self.assertLess(once.index('src="/coldwave-boot.js"'), once.index('href="/splash.css"'))
        # platform/splash.ts fills `.splash-bar > i` before the splash leaves.
        self.assertEqual(once.count('<div class="splash-bar" role="progressbar" aria-label="Loading"><i></i></div>'), 1)
        for part in ("splash-cut", "splash-arc-top", "splash-arc-bottom", "splash-blade", "splash-status", "splash-version"):
            self.assertIn('class="' + part + '"', once)
        # The symbol and, beside it, the wordmark with a plain O: outlined, no font and no red.
        self.assertIn('<svg class="splash-word" viewBox="0 -2 716 104" role="img" aria-label="Coldwave">', once)
        self.assertNotIn("polygon", once)
        self.assertNotIn("Studio", once)
        self.assertTrue(once.rstrip().endswith('<script type="module" src="/src/main.tsx"></script>\n  </body>'))

    def test_the_splash_follows_upstreams_paths_when_they_are_relative(self):
        from fork_visuals import brand_visual
        # Upstream's v0.1.53 serves the page from any folder: its assets are `./boot.js`, `./splash.css`.
        relative = self.UPSTREAM.replace('"/boot.js"', '"./boot.js"').replace('"/splash.css"', '"./splash.css"')
        once = brand_visual("index.html", relative)
        self.assertEqual(brand_visual("index.html", once), once)
        self.assertLess(once.index('src="./boot.js"'), once.index('<script src="./coldwave-boot.js"></script>'))
        self.assertLess(once.index('href="./splash.css"'), once.index('<link rel="stylesheet" href="./coldwave-splash.css" />'))
        self.assertNotIn('"/coldwave-', once)

    def test_the_stylesheet_takes_its_colours_from_the_palette_and_no_network(self):
        from fork_visuals import BRAND, DARK, LIGHT, splash_style
        style = splash_style()
        self.assertNotRegex(style, r"@(dusk|dawn|brand)\(")
        for palette in (DARK, LIGHT):
            for token in ("--fg-muted", "--fg-faint", "--border"):
                self.assertIn(palette[token], style)
        # The mark is the brand's ice and ink, never the theme's accent.
        self.assertEqual(set(re.findall(r"#[0-9a-fA-F]{3,8}\b", style)),
                         {p[t] for p in (DARK, LIGHT) for t in ("--fg-muted", "--fg-faint", "--border")} | set(BRAND.values()))
        self.assertNotIn("--accent", style)
        self.assertEqual(re.findall(r'url\("([^"]+)"\)', style), [])
        self.assertIn("prefers-reduced-motion: reduce", style)

    def test_the_frame_behind_the_splash_is_the_palettes_in_both_themes(self):
        from fork_visuals import DARK, LIGHT, brand_visual
        upstream = "a { background: var(--bg-frame, var(--boot-frame, #e9eaee)); }\nb { background: var(--bg-frame, var(--boot-frame, #26282c)); }\n"
        once = brand_visual("public/splash.css", upstream)
        self.assertIn("var(--boot-frame, " + LIGHT["--bg-frame"] + ")", once)
        self.assertIn("var(--boot-frame, " + DARK["--bg-frame"] + ")", once)
        self.assertEqual(brand_visual("public/splash.css", once), once)

    def test_the_checkout_carries_the_splash_the_tool_writes(self):
        from fork_visuals import ASSETS, splash_style
        root = Path(__file__).resolve().parent.parent
        self.assertEqual((root / "public/coldwave-splash.css").read_text(encoding="utf-8"), splash_style())
        for font in ("coldwave-serif.woff2", "coldwave-serif-italic.woff2"):
            self.assertEqual((root / "public/fonts" / font).read_bytes(), (ASSETS / "fonts" / font).read_bytes())


class InstallCommand(unittest.TestCase):
    def test_install_reads_upstreams_lockfile_with_an_older_pnpm_and_leaves_the_file_as_it_was(self):
        import fork_install

        workspace = 'overrides:\n  a>b: ^1\npatchedDependencies:\n  "@scope/view": patches/@scope__view.patch\n  plain: patches/plain.patch\n'
        lock = "lockfileVersion: '9.0'\n\npatchedDependencies:\n  '@scope/view': 0ee1\n  plain: 1561\n\nimporters:\n\n  .: {}\n"
        older = fork_install.lockfile_for_older_pnpm(lock, workspace)
        self.assertEqual(older, (
            "lockfileVersion: '9.0'\n\npatchedDependencies:\n"
            "  '@scope/view':\n    hash: 0ee1\n    path: patches/@scope__view.patch\n"
            "  plain:\n    hash: 1561\n    path: patches/plain.patch\n"
            "\nimporters:\n\n  .: {}\n"
        ))
        # Already in the older layout, or nothing patched: left alone.
        self.assertEqual(fork_install.lockfile_for_older_pnpm(older, workspace), older)
        self.assertEqual(fork_install.lockfile_for_older_pnpm("lockfileVersion: '9.0'\n", workspace), "lockfileVersion: '9.0'\n")
        with self.assertRaisesRegex(ValueError, "plain"):
            fork_install.lockfile_for_older_pnpm(lock, 'patchedDependencies:\n  "@scope/view": patches/v.patch\n')

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "pnpm-workspace.yaml").write_text(workspace, encoding="utf-8")
            (root / "pnpm-lock.yaml").write_text(lock, encoding="utf-8")
            for version, seen_by_pnpm in (("10.28.2", older), ("11.0.3", lock)):
                seen = []

                def run(command, **kwargs):
                    if command[1] == "--version":
                        return subprocess.CompletedProcess(command, 0, stdout=version + "\n", stderr="")
                    seen.append((command, (root / "pnpm-lock.yaml").read_text(encoding="utf-8")))
                    return subprocess.CompletedProcess(command, 7)

                self.assertEqual(fork_install.install(root, ValueError, offline=True, run=run), 7)
                self.assertEqual(seen, [(["pnpm", "install", "--frozen-lockfile", "--offline"], seen_by_pnpm)])
                # Whatever the install did, the file is upstream's again.
                self.assertEqual((root / "pnpm-lock.yaml").read_text(encoding="utf-8"), lock)

            def fails(command, **kwargs):
                if command[1] == "--version":
                    return subprocess.CompletedProcess(command, 0, stdout="10.28.2\n", stderr="")
                raise OSError("no room")

            with self.assertRaises(OSError):
                fork_install.install(root, ValueError, run=fails)
            self.assertEqual((root / "pnpm-lock.yaml").read_text(encoding="utf-8"), lock)


if __name__ == "__main__":
    unittest.main(verbosity=2)
