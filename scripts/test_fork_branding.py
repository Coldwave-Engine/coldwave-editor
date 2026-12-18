"""Branding: what the fork tool rewrites, what it leaves, and what its check finds."""

import json
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import unittest


SCRIPTS = Path(__file__).resolve().parent

sys.path.insert(0, str(SCRIPTS))
import gitenv  # noqa: E402
from fixture_fork import ForkFixture  # noqa: E402

gitenv.refuse("test_fork_branding")


class UpstreamStatementTests(unittest.TestCase):
    """The readme and FORK.md say which upstream commit the fork is synced to, from the manifest."""

    def test_this_repository_states_its_accepted_baseline(self):
        from fork_branding import UPSTREAM_MANIFEST, upstream_statement
        root = SCRIPTS.parent
        manifest = json.loads((root / UPSTREAM_MANIFEST).read_text(encoding="utf-8"))
        statement = upstream_statement(manifest)
        commit = manifest["acceptedUpstream"]
        for words in ("[OpenIDEA](https://github.com/l0ng-ai/openidea)", f"/commit/{commit})",
                      f" of {manifest['acceptedUpstreamDate']}.", f"/compare/{commit}...main",
                      f"git log --oneline {commit}..FETCH_HEAD"):
            self.assertIn(words, statement)
        for relative in ("README.md", "FORK.md"):
            self.assertEqual((root / relative).read_text(encoding="utf-8").count(statement), 1, relative)

    def test_a_baseline_without_its_date_is_refused(self):
        from fork_branding import upstream_statement
        with self.assertRaises(ValueError):
            upstream_statement({"acceptedUpstream": "a" * 40})
        with self.assertRaises(ValueError):
            upstream_statement({"acceptedUpstream": "a" * 12, "acceptedUpstreamDate": "2026-11-28"})

    def test_the_statement_is_replaced_in_place_and_put_under_its_line_once(self):
        from fork_branding import _with_statement, upstream_statement
        old = upstream_statement({"acceptedUpstream": "a" * 40, "acceptedUpstreamDate": "2026-11-01"})
        new = upstream_statement({"acceptedUpstream": "b" * 40, "acceptedUpstreamDate": "2026-12-01"})
        readme = "intro\n<!-- coldwave:fork:end -->\n\n## Next\n"
        placed = _with_statement("README.md", readme, old)
        self.assertEqual(placed, "intro\n<!-- coldwave:fork:end -->\n\n" + old + "\n\n## Next\n")
        self.assertEqual(_with_statement("README.md", placed, new), placed.replace(old, new))
        with self.assertRaises(ValueError):
            _with_statement("README.md", placed + old, new)


class ForkBrandingTests(ForkFixture):
    def test_rename_is_idempotent_and_check_reports_drift(self):
        self.cli("rename", "--check", ok=False)
        self.cli("rename")
        package = json.loads((self.root / "package.json").read_text())
        config = json.loads((self.root / "src-tauri/tauri.conf.json").read_text())
        self.assertEqual(package["name"], "coldwave")
        self.assertEqual(config["productName"], "Coldwave")
        self.assertEqual(config["identifier"], "com.joydle.coldwave")
        self.assertEqual(config["mainBinaryName"], "openidea")
        self.assertEqual(config["plugins"]["updater"]["endpoints"], [])
        self.assertFalse(config["bundle"]["createUpdaterArtifacts"])
        # Finder shows this line; upstream's copyright is kept in NOTICE, LICENSE and About's Acknowledgements.
        self.assertEqual(config["bundle"]["copyright"], "Copyright © 2026 The Coldwave contributors")
        self.assertIn("Coldwave", (self.root / "src/workbench/TitleBar.tsx").read_text())
        before = self.git("diff")
        self.cli("rename")
        self.assertEqual(self.git("diff"), before)
        self.cli("rename", "--check")
        self.write("src/workbench/TitleBar.tsx", 'export const title = "OpenIDEA";\n')
        self.cli("rename", "--check", ok=False)

    def test_macos_display_name_is_generated_reapplied_and_preserves_other_metadata(self):
        self.cli("branding")
        path = self.root / "src-tauri/Info.plist"
        self.assertEqual(plistlib.loads(path.read_bytes()), {"CFBundleDisplayName": "Coldwave"})
        metadata = {
            "CFBundleDisplayName": "OpenIDEA",
            "CFBundleIdentifier": "preserved.internal.identifier",
            "CFBundleExecutable": "openidea",
            "NSMicrophoneUsageDescription": "Existing permission text",
            "CustomValues": ["keep", 42, True],
        }
        path.write_bytes(plistlib.dumps(metadata))
        self.cli("branding", "--check", ok=False)
        self.cli("branding")
        self.assertEqual(plistlib.loads(path.read_bytes()), {**metadata, "CFBundleDisplayName": "Coldwave"})
        before = path.read_bytes()
        self.cli("branding")
        self.assertEqual(path.read_bytes(), before)
        self.cli("branding", "--check")
        path.unlink()
        self.cli("branding", "--check", ok=False)
        self.cli("branding")
        self.assertEqual(plistlib.loads(path.read_bytes())["CFBundleDisplayName"], "Coldwave")

    def test_invalid_macos_metadata_fails_before_any_branding_write(self):
        self.write("src-tauri/Info.plist", "not a plist")
        before = (self.root / "package.json").read_bytes()
        self.cli("branding", ok=False)
        self.assertEqual((self.root / "package.json").read_bytes(), before)
        self.assertEqual((self.root / "src-tauri/Info.plist").read_text(), "not a plist")

    def test_rename_dry_run_does_not_write(self):
        before = self.git("status", "--porcelain=v1", "--untracked-files=all")
        self.cli("rename", "--dry-run")
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), before)
        self.assertEqual(json.loads((self.root / "package.json").read_text())["name"], "openidea")

    def test_rename_preserves_protocol_font_and_credits(self):
        self.write(
            "src/protocol.ts",
            'export const header = "X-OpenIDEA-Project";\n'
            'export const font = "OpenIDEA Mono";\n'
            'export const marker = "\\x1b]133;OpenIDEA;ClearScrollback\\x07";\n'
            'export const partialMarker = "\\x1b]133;OpenIDEA;Clear";\n'
            '// Copyright 2026 OpenIDEA contributors\n'
            'export const message = "Welcome to OpenIDEA";\n',
        )
        self.write("src/bindings.ts", 'export const generated = "OpenIDEA";\n')
        self.commit(self.root, "protocol fixture")
        self.cli("rename")
        content = (self.root / "src/protocol.ts").read_text()
        self.assertIn('"X-OpenIDEA-Project"', content)
        self.assertIn('"OpenIDEA Mono"', content)
        self.assertIn(r'\x1b]133;OpenIDEA;ClearScrollback\x07', content)
        self.assertIn(r'\x1b]133;OpenIDEA;Clear"', content)
        self.assertIn("Copyright 2026 OpenIDEA contributors", content)
        self.assertIn('"Welcome to Coldwave"', content)
        self.assertEqual((self.root / "src/bindings.ts").read_text(), 'export const generated = "OpenIDEA";\n')

    def test_platform_titles_and_backend_display_branding_preserve_compatibility_names(self):
        rust_paths = (
            "src-tauri/src/windows/single_instance.rs",
            "crates/ide-plugin/src/runtime.rs", "crates/ide-dap/src/adapter.rs",
            "crates/ide-workspace/src/settings.rs", "crates/ide-mcp/src/stdio.rs",
            "crates/ide-mcp/src/protocol.rs", "crates/ide-agent/src/lib.rs",
            "crates/ide-agent/src/tests.rs", "crates/ide-terminal/src/lib.rs",
            "crates/ide-agent/src/native/codex/mod.rs", "crates/ide-dap/src/lib.rs",
            "crates/ide-lsp/src/lib.rs", "crates/ide-profiler/src/plan.rs",
            "crates/ide-plugin/src/wit_host.rs", "crates/ide-host/src/mcp/util.rs",
            "crates/ide-host/src/mcp/run/build.rs", "crates/ide-host/src/mcp/run/configs.rs",
            "crates/ide-host/src/mcp/vcs.rs",
        )
        for relative in rust_paths:
            self.write(relative, 'const MESSAGE: &str = "an OpenIDEA instance";\n'
                       'const HEADER: &str = "X-OpenIDEA-Project";\n'
                       'const BINARY: &str = "openidea";\n')
        for platform in ("linux", "windows"):
            self.write(f"src-tauri/tauri.{platform}.conf.json", json.dumps({
                "app": {"windows": [{"title": "OpenIDEA", "label": "main"}]},
                "bundle": {"fixture": "OpenIDEA protocol name must remain here"},
            }))
        self.write("src-tauri/build.rs", "fn main() {\n    let root = std::path::PathBuf::new();\n"
                   "    tauri_build::try_build(tauri_build::Attributes::new()).unwrap();\n}\n")
        self.write("src/features/app/projectActions.ts", 'const options = { defaultPath: "openidea-settings.json" };\n')
        adapter_test = "src/features/debugger/__tests__/missingAdapter.test.ts"
        self.write(adapter_test, 'const expected = "OpenIDEA adapter unavailable";\n')
        self.commit(self.root, "display branding fixtures")
        self.cli("branding")
        for relative in rust_paths:
            content = (self.root / relative).read_text()
            self.assertIn('"a Coldwave instance"', content)
            self.assertIn('"X-OpenIDEA-Project"', content)
            self.assertIn('"openidea"', content)
        for platform in ("linux", "windows"):
            config = json.loads((self.root / f"src-tauri/tauri.{platform}.conf.json").read_text())
            self.assertEqual(config["app"]["windows"][0]["title"], "Coldwave")
            self.assertEqual(config["bundle"]["fixture"], "OpenIDEA protocol name must remain here")
        self.assertIn('"coldwave-settings.json"', (self.root / "src/features/app/projectActions.ts").read_text())
        self.assertIn('"Coldwave adapter unavailable"', (self.root / adapter_test).read_text())
        build_script = (self.root / "src-tauri/build.rs").read_text()
        self.assertEqual(build_script.count('println!("cargo:rerun-if-changed=Info.plist");'), 1)
        self.assertEqual(build_script.count("    stage_bundled_plugins(&root);\n    tauri_build::try_build("), 1)
        self.assertEqual(build_script.count("fn stage_bundled_plugins("), 1)
        self.cli("branding", "--check")

    def test_the_old_name_does_not_reach_a_person_and_the_check_finds_a_new_place(self):
        self.write("src/features/agents/McpServersPage.tsx",
                   "// Project scope: `.openidea/settings.toml`.\n"
                   'const hint = ".openidea/settings.toml · overrides Global by name";\n')
        self.write("src/features/vim/rc.ts", 'export const RC_FILES = [".openideavimrc", ".ideavimrc"] as const;\n')
        self.write("src/features/run/index.ts", "const CONFIG = /(?:^|\\/)\\.(?:coldwave|openidea)\\/run\\.toml/;\n")
        self.write("src/features/vcs/__tests__/worktreeInclude.test.tsx",
                   'expect(content).toContain("\\n.openidea/run.local.toml\\n");\n'
                   "expect(content.match(/\\.openidea\\/settings\\.toml/g)).toHaveLength(1);\n")
        self.write("crates/ide-host/src/project.rs",
                   'fn worktrees() { home_dir().join(".openidea")\n        .join("worktrees"); }\n')
        self.write("src-tauri/src/logging.rs", 'const PREFIX: &str = "openidea";\n')
        self.write("crates/ide-http/src/client.rs", 'fn agent() { b.user_agent(concat!("OpenIDEA-HttpClient/", "1")); }\n')
        self.commit(self.root, "names a person can meet")
        self.cli("branding")
        page = (self.root / "src/features/agents/McpServersPage.tsx").read_text()
        self.assertIn('".coldwave/settings.toml · overrides Global by name"', page)
        self.assertIn('".coldwavevimrc", ".ideavimrc"', (self.root / "src/features/vim/rc.ts").read_text())
        # A test's expectation follows what the app now writes: after a line break, and as a pattern.
        include = (self.root / "src/features/vcs/__tests__/worktreeInclude.test.tsx").read_text()
        self.assertIn('"\\n.coldwave/run.local.toml\\n"', include)
        self.assertIn("/\\.coldwave\\/settings\\.toml/g", include)
        # The pattern that still reads a project made with the old folder is left alone.
        self.assertIn("(?:coldwave|openidea)", (self.root / "src/features/run/index.ts").read_text())
        self.assertIn('.join(".coldwave")', (self.root / "crates/ide-host/src/project.rs").read_text())
        self.assertIn('PREFIX: &str = "coldwave"', (self.root / "src-tauri/src/logging.rs").read_text())
        self.assertIn('"Coldwave-HttpClient/"', (self.root / "crates/ide-http/src/client.rs").read_text())
        self.cli("branding", "--check")

        # A string no rule knows: branding has nothing to rewrite, and the check still refuses it.
        self.write("src/features/todo/hint.ts",
                   "// Kept in `.openidea/todo.json`.\n"
                   'export const hint = "Saved to .openidea/todo.json";\n')
        self.write("src/features/todo/hint.test.ts", 'const legacy = "/p/.openidea/todo.json";\n')
        self.commit(self.root, "a new place")
        result = self.cli("branding", "--check", ok=False)
        self.assertEqual(result.returncode, 1)
        self.assertIn("src/features/todo/hint.ts:2:", result.stdout)
        self.assertNotIn("hint.ts:1:", result.stdout)
        self.assertNotIn("hint.test.ts", result.stdout)

    def test_what_the_app_says_it_is_names_coldwave_and_the_check_finds_a_new_place(self):
        tagline = "An open-source IDE inspired by IntelliJ IDEA"
        self.write("package.json", json.dumps({"name": "openidea", "description": tagline, "scripts": {}}, indent=2) + "\n")
        config = json.loads((self.root / "src-tauri/tauri.conf.json").read_text())
        config["bundle"].update({
            "copyright": "Copyright © 2026 OpenIDEA contributors",
            "shortDescription": tagline,
            "longDescription": "OpenIDEA is an open-source IDE inspired by IntelliJ IDEA. Not affiliated with JetBrains.",
        })
        self.write("src-tauri/tauri.conf.json", json.dumps(config, ensure_ascii=False, indent=2) + "\n")
        self.write("src-tauri/Cargo.toml", '[package]\nname = "openidea"\n'
                   'description = "OpenIDEA desktop shell: an open-source IDE inspired by IntelliJ IDEA"\n\n'
                   '[lib]\nname = "openidea_lib"\n')
        self.write("src-tauri/src/main.rs", "fn main() {}\n")
        self.write("src-tauri/src/menu.rs",
                   '// File › Manage IDE Settings: as upstream names it.\n'
                   'sub("manageIdeSettings", "Manage IDE Settings", vec![]);\n'
                   'act("view.zoomIn", "Zoom In IDE");\nact("view.zoomOut", "Zoom Out IDE");\n'
                   'act("view.resetZoom", "Reset IDE Zoom");\n'
                   'act("file.importJetBrainsSettings", "Import Settings from JetBrains IDE…");\n')
        self.write("src-tauri/src/macos_webview.rs", 'eprintln!("OpenIDEA: could not relaunch: {error}");\n')
        self.write("src/features/settings/appearanceRuntime.ts", 'const zoom = { title: "Zoom In IDE" };\n')
        self.write("src-tauri/src/dev.rs", 'fn identifier(hash: u64) -> String {\n'
                   '    format!("ai.l0ng.openidea.dev.w{hash:016x}")\n}\n'
                   '#[test]\nfn same() { assert_eq!(identifier(1), "ai.l0ng.openidea.dev.w0000000000000001"); }\n')
        self.write("scripts/dev-session.ts", "export const id = (hash: string) => `ai.l0ng.openidea.dev.w${hash}`;\n")
        self.write("scripts/dev-session.test.ts", 'expect(id("1")).toBe("ai.l0ng.openidea.dev.w1");\n')
        self.write("src/features/app/index.ts", 'import { AboutOverlay } from "./AboutDialog";\n'
                   'registerOverlay({ id: "app.about", component: AboutOverlay });\n')
        self.write("src/features/app/AboutDialog.tsx", 'export function AboutOverlay() {\n  return t("app.about.tagline");\n}\n')
        catalogs = {
            "en": ("About OpenIDEA", tagline, "Manage IDE Settings", "Zoom In IDE"),
            "fr": ("À propos d'OpenIDEA", "Un IDE open source inspiré d'IntelliJ IDEA", "Gérer les paramètres de l'IDE",
                   "Zoom avant de l'IDE"),
            "zh": ("关于 OpenIDEA", "受 IntelliJ IDEA 启发的开源 IDE", "管理 IDE 设置", "放大 IDE"),
            "ru": ("О программе OpenIDEA", "IDE с открытым исходным кодом, вдохновлённая IntelliJ IDEA",
                   "Управление настройками IDE", "Увеличить масштаб IDE"),
        }
        for locale, (title, line, settings, zoom) in catalogs.items():
            self.write(f"src/platform/locales/{locale}.json", json.dumps({
                "app.about.copyright": "Copyright © 2026 OpenIDEA contributors",
                "app.about.tagline": line,
                "app.about.title": title,
                "menu.file.importJetBrainsSettings": "Import Settings from JetBrains IDE…",
                "menu.manageIdeSettings": settings,
                "menu.view.zoomIn": zoom,
            }, ensure_ascii=False, indent=2) + "\n")
            self.write(f"src/platform/locales/text/{locale}.json",
                       json.dumps({"Zoom In IDE": zoom}, ensure_ascii=False, indent=2) + "\n")
        self.commit(self.root, "what the app says it is")
        self.cli("branding")
        self.assertEqual(json.loads((self.root / "package.json").read_text())["description"],
                         "A game engine and its editor")
        bundle = json.loads((self.root / "src-tauri/tauri.conf.json").read_text())["bundle"]
        self.assertEqual(bundle["shortDescription"], "A game engine and its editor")
        self.assertEqual(bundle["longDescription"], "Coldwave is a game engine and its editor. "
                         "Games are text, scripted in Luau, and test themselves.")
        self.assertEqual(bundle["copyright"], "Copyright © 2026 The Coldwave contributors")
        self.assertIn('description = "Coldwave desktop shell: a game engine and its editor"',
                      (self.root / "src-tauri/Cargo.toml").read_text())
        menu = (self.root / "src-tauri/src/menu.rs").read_text()
        for label in ('"Manage Settings"', '"Zoom In Interface"', '"Zoom Out Interface"', '"Reset Interface Zoom"'):
            self.assertIn(label, menu)
        # The submenu's id, the comment and another product's own name stay.
        self.assertIn('"manageIdeSettings"', menu)
        self.assertIn("// File › Manage IDE Settings: as upstream names it.", menu)
        self.assertIn('"Import Settings from JetBrains IDE…"', menu)
        self.assertIn('"Coldwave: could not relaunch', (self.root / "src-tauri/src/macos_webview.rs").read_text())
        self.assertIn('"Zoom In Interface"', (self.root / "src/features/settings/appearanceRuntime.ts").read_text())
        # A debug build's identifier, and with it its data folder, is ours in both places that compute it.
        dev = (self.root / "src-tauri/src/dev.rs").read_text()
        self.assertIn('format!("com.joydle.dev.coldwave.w{hash:016x}")', dev)
        self.assertIn('"com.joydle.dev.coldwave.w0000000000000001"', dev)
        self.assertIn("`com.joydle.dev.coldwave.w${hash}`", (self.root / "scripts/dev-session.ts").read_text())
        self.assertIn('"com.joydle.dev.coldwave.w1"', (self.root / "scripts/dev-session.test.ts").read_text())
        # The app registers our About; upstream's file is not rewritten.
        self.assertIn('import { AboutOverlay } from "./ColdwaveAbout";',
                      (self.root / "src/features/app/index.ts").read_text())
        self.assertIn('t("app.about.tagline")', (self.root / "src/features/app/AboutDialog.tsx").read_text())
        expected = {
            "en": ("About Coldwave", "A game engine and its editor", "Manage Settings", "Zoom In Interface"),
            "fr": ("À propos de Coldwave", "Un moteur de jeu et son éditeur", "Gérer les paramètres",
                   "Zoom avant de l'interface"),
            "zh": ("关于 Coldwave", "游戏引擎及其编辑器", "管理设置", "放大界面"),
            "ru": ("О программе Coldwave", "Игровой движок и его редактор", "Управление настройками",
                   "Увеличить масштаб интерфейса"),
        }
        for locale, (title, line, settings, zoom) in expected.items():
            catalog = json.loads((self.root / f"src/platform/locales/{locale}.json").read_text())
            self.assertEqual((catalog["app.about.title"], catalog["app.about.tagline"]), (title, line))
            self.assertEqual((catalog["menu.manageIdeSettings"], catalog["menu.view.zoomIn"]), (settings, zoom))
            self.assertEqual(catalog["app.about.copyright"], "Copyright © 2026 OpenIDEA contributors")
            self.assertEqual(catalog["menu.file.importJetBrainsSettings"], "Import Settings from JetBrains IDE…")
            text = json.loads((self.root / f"src/platform/locales/text/{locale}.json").read_text())
            self.assertEqual(text["Zoom In Interface"], zoom)
            self.assertNotIn("Zoom In IDE", text)
        before = self.git("diff")
        self.cli("branding")
        self.assertEqual(self.git("diff"), before)
        self.cli("branding", "--check")

        # A catalog no rule knows: branding has nothing to write there, and the check still refuses it.
        self.commit(self.root, "branded")
        self.write("src/platform/locales/it.json", json.dumps({
            "app.about.tagline": "Un IDE open source ispirato a IntelliJ IDEA",
        }, ensure_ascii=False, indent=2) + "\n")
        self.commit(self.root, "a new catalog")
        result = self.cli("branding", "--check", ok=False)
        self.assertEqual(result.returncode, 1)
        self.assertIn("src/platform/locales/it.json:2:", result.stdout)

        # Upstream's About comes back under a spelling the rule does not know: the check refuses that too.
        self.write("src/platform/locales/it.json", "{}\n")
        self.write("src/features/app/index.ts", 'import { AboutOverlay, useAbout } from "./AboutDialog";\n')
        self.commit(self.root, "upstream's About again")
        result = self.cli("branding", "--check", ok=False)
        self.assertIn("src/features/app/index.ts:1:", result.stdout)

    def test_no_marketplace_is_asked_and_agents_read_of_the_editor(self):
        self.write("src-tauri/src/commands/plugin.rs",
                   'fn start(host: &PluginHost) {\n'
                   '    // The official plugins (published with each release) are listed until the user picks another index.\n'
                   '    host.set_default_market_url(Some(ide_host::plugins::OFFICIAL_MARKET_INDEX.into()));\n'
                   '    if host.market_url().is_some() { let _ = host.refresh_market(); }\n}\n')
        self.write("src/features/plugins/PluginsPage.tsx",
                   'export const NO_REPOSITORY = "There is no online plugin repository";\n'
                   'const hint = <T>Leave empty to use the default repository.</T>;\n'
                   '            <ul aria-label={tx("Available plugins")}>\n'
                   '              {marketError && <li className={clsx(styles.listEmpty, styles.errorText)}>{marketError}</li>}\n'
                   '            </ul>\n')
        self.write("src/features/agents/McpPicker.tsx", '<T>IDE</T>\n<T>Built-in IDE tools</T>\n')
        self.write("src/features/agents/McpServersPage.tsx", '<T>Built-in IDE</T>\n<T>IDE MCP Settings</T>\n'
                   '<span className={styles.serverName}>openidea</span>\n')
        self.write("src/features/settings/pages/mcpServer.tsx",
                   '// Agents › IDE MCP Server: the page.\n'
                   'const page = { title: "IDE MCP Server", hint: "The stdio one starts the executable, which relays to the running IDE." };\n'
                   'const row = { hint: "For unattended agents. Only the IDE\'s own settings can turn this on, not a project\'s." };\n')
        self.write("src/features/settings/dialog/SettingsDialog.tsx",
                   'const about = {\n'
                   '  Appearance: "Customize IDE appearance and behavior.",\n'
                   '  Agents: "Install coding agents and configure how they launch, chat and connect to the IDE.",\n};\n')
        self.write("src/features/crew/chat.ts",
                   'const label = tx("Open in IDE chat");\nconst action = { title: "Open Crew member in IDE chat" };\n')
        catalogs = {
            "zh": {
                "Built-in IDE tools": "内置 IDE 工具", "Built-in IDE": "内置 IDE", "IDE MCP Settings": "IDE MCP 设置",
                "IDE MCP Server": "IDE MCP 服务器", "Open in IDE chat": "在 IDE 聊天中打开",
                "Open Crew member in IDE chat": "在 IDE 聊天中打开 Crew 成员",
                "Install coding agents and configure how they launch, chat and connect to the IDE.":
                    "安装编程 Agent，并配置其启动方式、聊天行为以及与 IDE 的连接。",
                "Customize IDE appearance and behavior.": "自定义 IDE 的外观和行为。",
                "There is no online plugin repository": "没有在线插件仓库",
                "Leave empty to use the default repository.": "留空则使用默认仓库。",
            },
            "es": {
                "There is no online plugin repository": "No hay ningún repositorio de plugins en línea",
                "Leave empty to use the default repository.": "Déjelo vacío para usar el repositorio predeterminado.",
            },
        }
        for locale, entries in catalogs.items():
            self.write(f"src/platform/locales/text/{locale}.json", json.dumps(entries, ensure_ascii=False, indent=2) + "\n")
        self.commit(self.root, "upstream's marketplace and its words for itself")
        self.cli("branding")

        # The host is given no marketplace; the guarded fetch is left as upstream wrote it.
        host = (self.root / "src-tauri/src/commands/plugin.rs").read_text()
        self.assertIn("    host.set_default_market_url(None);\n", host)
        self.assertNotIn("OFFICIAL_MARKET_INDEX", host)
        self.assertNotIn("official plugins", host)
        self.assertIn("if host.market_url().is_some() { let _ = host.refresh_market(); }", host)
        page = (self.root / "src/features/plugins/PluginsPage.tsx").read_text()
        self.assertIn('NO_REPOSITORY = "No plugin marketplace is set"', page)
        self.assertIn("<T>Leave empty for no marketplace.</T>", page)
        # The list itself says it, once, under the row for a marketplace that could not be read.
        self.assertEqual(page.count("{!marketUrl && !marketError && <li className={styles.listEmpty}>{tx(NO_REPOSITORY)}</li>}"), 1)
        self.assertLess(page.index("{marketError && <li"), page.index("{!marketUrl && !marketError"))

        self.assertEqual((self.root / "src/features/agents/McpPicker.tsx").read_text(),
                         "<T>Editor</T>\n<T>Built-in editor tools</T>\n")
        self.assertEqual((self.root / "src/features/agents/McpServersPage.tsx").read_text(),
                         "<T>Built into the editor</T>\n<T>Editor MCP Settings</T>\n"
                         '<span className={styles.serverName}>{tx("The editor")}</span>\n')
        settings = (self.root / "src/features/settings/pages/mcpServer.tsx").read_text()
        self.assertIn('title: "Editor MCP Server"', settings)
        self.assertIn("which relays to the running editor.", settings)
        self.assertIn("Only the editor's own settings can turn this on, not a project's.", settings)
        self.assertIn("// Agents › IDE MCP Server: the page.", settings)
        dialog = (self.root / "src/features/settings/dialog/SettingsDialog.tsx").read_text()
        self.assertIn("chat and connect to the editor.", dialog)
        # Only what agents and the editor's own tools say changes; the rest of upstream's wording stays.
        self.assertIn('"Customize IDE appearance and behavior."', dialog)
        crew = (self.root / "src/features/crew/chat.ts").read_text()
        self.assertIn('tx("Open in editor chat")', crew)
        self.assertIn('title: "Open Crew member in editor chat"', crew)

        zh = json.loads((self.root / "src/platform/locales/text/zh.json").read_text())
        for key, value in {
            "Built-in editor tools": "内置编辑器工具", "Built into the editor": "编辑器内置",
            "Editor MCP Settings": "编辑器 MCP 设置", "Editor MCP Server": "编辑器 MCP 服务器",
            "Open in editor chat": "在编辑器聊天中打开", "Open Crew member in editor chat": "在编辑器聊天中打开 Crew 成员",
            "Install coding agents and configure how they launch, chat and connect to the editor.":
                "安装编程 Agent，并配置其启动方式、聊天行为以及与编辑器的连接。",
            "Customize IDE appearance and behavior.": "自定义 IDE 的外观和行为。",
            "No plugin marketplace is set": "未设置插件市场",
            "Leave empty for no marketplace.": "留空则不使用插件市场。",
        }.items():
            self.assertEqual(zh[key], value)
        self.assertFalse([key for key in zh if "Built-in IDE" in key or "IDE MCP" in key or "IDE chat" in key])
        es = json.loads((self.root / "src/platform/locales/text/es.json").read_text())
        self.assertEqual(es["No plugin marketplace is set"], "No hay ningún Marketplace de plugins configurado")
        self.assertEqual(es["Leave empty for no marketplace."], "Déjelo vacío para no usar ningún Marketplace.")

        before = self.git("diff")
        self.cli("branding")
        self.assertEqual(self.git("diff"), before)
        self.cli("branding", "--check")

        # A default marketplace given somewhere the rule does not write: the check refuses it.
        self.commit(self.root, "branded")
        self.write("src-tauri/src/lib.rs", "fn run(host: &PluginHost) {\n    host.set_default_market_url(Some(INDEX.into()));\n}\n")
        self.commit(self.root, "a marketplace of someone's")
        result = self.cli("branding", "--check", ok=False)
        self.assertEqual(result.returncode, 1)
        self.assertIn("src-tauri/src/lib.rs:2:", result.stdout)

        # An agents view that calls the app an IDE in words no rule knows: refused too.
        self.write("src-tauri/src/lib.rs", "fn run() {}\n")
        self.write("src/features/agents/ToolsPanel.tsx", "<T>Tools of the IDE</T>\n")
        self.commit(self.root, "a new agents view")
        result = self.cli("branding", "--check", ok=False)
        self.assertIn("src/features/agents/ToolsPanel.tsx:1:", result.stdout)

    def test_the_app_opens_on_its_landing_unless_reopening_is_turned_on(self):
        self.write("crates/ide-core/src/settings.rs",
                   "impl Default for GeneralSettings {\n    fn default() -> Self {\n        Self {\n"
                   "            reopen_last_project: true,\n            confirm_exit: true,\n        }\n    }\n}\n"
                   'fn appearance() -> Appearance { Appearance { accent: "#3871e1".into(), } }\n')
        self.write("src/features/settings/model/schema.ts",
                   "export const DEFAULT_SETTINGS = {\n  general: {\n    reopenLastProject: true,\n    confirmExit: true,\n  },\n"
                   '  appearance: { theme: "light", accent: "#3871e1", uiFontSize: 13 },\n};\n')
        self.write("src/features/welcome/session.ts",
                   'export const useSession = create(() => ({\n  reopenPref: read(PREF_KEY) !== "false",\n}));\n'
                   'export function reset() {\n  useSession.setState({ reopenPref: read(PREF_KEY) !== "false" });\n}\n')
        self.commit(self.root, "upstream reopens the last project")
        self.cli("branding")
        settings = (self.root / "crates/ide-core/src/settings.rs").read_text()
        self.assertIn("            reopen_last_project: false,\n            confirm_exit: true,", settings)
        schema = (self.root / "src/features/settings/model/schema.ts").read_text()
        self.assertIn("    reopenLastProject: false,\n    confirmExit: true,", schema)
        session = (self.root / "src/features/welcome/session.ts").read_text()
        self.assertEqual(session.count('read(PREF_KEY) === "true"'), 2)
        self.assertNotIn('!== "false"', session)
        before = self.git("diff")
        self.cli("branding")
        self.assertEqual(self.git("diff"), before)
        self.cli("branding", "--check")

    def test_the_editor_follows_the_system_until_a_theme_is_picked(self):
        self.write("crates/ide-core/src/settings.rs",
                   "impl Default for AppearanceSettings {\n    fn default() -> Self {\n        Self {\n"
                   '            theme: "light".into(),\n            accent: "#3871e1".into(),\n'
                   '            locale: "en".into(),\n            sync_with_os: false,\n'
                   '            preferred_light_theme: "light".into(),\n        }\n    }\n}\n')
        self.write("src-tauri/src/windows.rs",
                   "fn frame_color_follows_theme_and_os_mode() {\n"
                   "        let mut a = AppearanceSettings::default();\n"
                   "        assert_eq!(frame_color(&a, true), Color(0xe9, 0xe5, 0xde, 0xff));\n}\n"
                   "fn palettes() {\n"
                   "            let mut a = AppearanceSettings { theme: id.into(), ..Default::default() };\n}\n")
        self.commit(self.root, "upstream keeps the theme that was picked")
        self.cli("branding")
        settings = (self.root / "crates/ide-core/src/settings.rs").read_text()
        self.assertIn('            locale: "en".into(),\n            sync_with_os: true,\n', settings)
        windows = (self.root / "src-tauri/src/windows.rs").read_text()
        self.assertIn("let mut a = AppearanceSettings { sync_with_os: false, ..Default::default() };", windows)
        self.assertIn("AppearanceSettings { theme: id.into(), sync_with_os: false, ..Default::default() };", windows)
        before = self.git("diff")
        self.cli("branding")
        self.assertEqual(self.git("diff"), before)
        self.cli("branding", "--check")

    def test_the_window_bar_is_37_in_all_in_every_window(self):
        self.write("src-tauri/src/windows.rs",
                   "fn initial_titlebar_height(a: &AppearanceSettings, opens_project: bool) -> f64 {\n"
                   "    const HEIGHT: f64 = 40.0;\n    const COMPACT_HEIGHT: f64 = 32.0;\n    HEIGHT\n}\n"
                   "fn test() {\n        assert_eq!(initial_titlebar_height(&a, true), 40.0);\n"
                   "        assert_eq!(initial_titlebar_height(&a, true), 45.0);\n}\n")
        self.commit(self.root, "upstream's 40 px bar")
        self.cli("branding")
        windows = (self.root / "src-tauri/src/windows.rs").read_text()
        self.assertIn("    const HEIGHT: f64 = 37.0;\n    const COMPACT_HEIGHT: f64 = 32.0;", windows)
        self.assertIn("initial_titlebar_height(&a, true), 37.0);", windows)
        # The zoomed case there is the compact header's (30), which stays.
        self.assertIn("initial_titlebar_height(&a, true), 45.0);", windows)
        before = self.git("diff")
        self.cli("branding")
        self.assertEqual(self.git("diff"), before)
        self.cli("branding", "--check")
        # The page's token, with compact mode's own left as it is.
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        import fork_branding
        tokens = ":root {\n  --h-titlebar: 40px;\n}\n:root[data-compact] {\n  --h-titlebar: 32px;\n}\n"
        self.assertEqual(
            fork_branding._frame_numbers("src/styles/tokens.css", tokens),
            ":root {\n  --h-titlebar: 37px;\n}\n:root[data-compact] {\n  --h-titlebar: 32px;\n}\n",
        )

    def test_branding_rewrites_whats_new_and_remote_server_release_url(self):
        whats_new = "src/features/whats-new/WhatsNew.tsx"
        server_rs = "crates/ide-tools/src/server.rs"
        self.write(
            whats_new,
            'const RELEASES_URL = "https://github.com/l0ng-ai/openidea/releases";\n'
            'const label = "What\'s new in OpenIDEA";\n',
        )
        self.write(
            server_rs,
            'const RELEASES: &str = "https://github.com/l0ng-ai/openidea/releases/download";\n\n'
            'pub fn fetch() {\n'
            '    let url = format!("{RELEASES}/v{version}/{name}");\n'
            '}\n',
        )
        self.commit(self.root, "upstream release URLs in WhatsNew and server.rs")
        self.cli("branding")
        wn_text = (self.root / whats_new).read_text()
        self.assertIn("https://github.com/Coldwave-Engine/coldwave-editor/releases", wn_text)
        self.assertNotIn("l0ng-ai/openidea", wn_text)
        self.assertIn("What's new in Coldwave", wn_text)
        srv_text = (self.root / server_rs).read_text()
        self.assertIn(
            'const RELEASES: &str = "https://github.com/Coldwave-Engine/coldwave-editor/releases/download";', srv_text
        )
        self.assertIn('let url = format!("{RELEASES}/v{version}/{name}");', srv_text)
        self.assertNotIn("l0ng-ai/openidea", srv_text)
        self.cli("branding", "--check")

    def test_new_gradle_and_windows_recovery_labels_preserve_protocol_names(self):
        gradle = "src/features/run/gradleRun.gradle"
        recovery = "src-tauri/src/windows_webview_recovery.rs"
        self.write(gradle, "t.description = 'Runs a main class for OpenIDEA.';\n"
                   "def task = 'openideaRun';\n"
                   "def project = System.getProperty('openidea.run.project');\n"
                   "def metadata = 'OpenIDEA protocol value';\n")
        self.write(recovery, 'const TITLE: &str = "OpenIDEA";\n'
                   'const ACTION: &str = "Restart OpenIDEA";\n'
                   'const BODY: &str = "This restarts all OpenIDEA windows.";\n'
                   'const HEADER: &str = "X-OpenIDEA-Project";\n'
                   'const BINARY: &str = "openidea";\n')
        self.commit(self.root, "new native and delegated run display labels")
        self.cli("branding")
        script = (self.root / gradle).read_text()
        self.assertIn("Runs a main class for Coldwave.", script)
        self.assertIn("'openideaRun'", script)
        self.assertIn("'openidea.run.project'", script)
        self.assertIn("'OpenIDEA protocol value'", script)
        native = (self.root / recovery).read_text()
        self.assertIn('"Coldwave"', native)
        self.assertIn('"Restart Coldwave"', native)
        self.assertIn('"This restarts all Coldwave windows."', native)
        self.assertIn('"X-OpenIDEA-Project"', native)
        self.assertIn('"openidea"', native)
        self.cli("branding", "--check")

    def test_cli_branding_changes_real_command_and_localized_labels_without_touching_internals(self):
        self.write("crates/ide-cli/src/install.rs",
                   'pub const COMMAND: &str = "openidea";\n'
                   'const LAUNCHER: &str = "Contents/Resources/bin/openidea";\n'
                   'const WRAPPER_MARKER: &str = "OpenIDEA command launcher v1";\n'
                   'dir.join(if windows { "openidea.cmd" } else { COMMAND })\n'
                   'let legacy = dir.join("openidea.cmd");\n'
                   'let storage = dir.join("OpenIDEA/bin");\n'
                   'let error = "already exists and is not an OpenIDEA command";\n')
        self.write("crates/ide-cli/src/args.rs",
                   '//! Arguments of `openidea`.\n'
                   'Usage: openidea [options]\n       openidea diff <left> <right>\n'
                   'Opens the running OpenIDEA.\n')
        self.write("crates/ide-cli/src/lib.rs", '//! The `openidea` command.\n')
        self.write("src-tauri/src/cli.rs", 'eprintln!("openidea: {message}");\n'
                   'let executable = "Contents/MacOS/openidea";\n')
        self.write("src-tauri/src/menu.rs", 'act("app.installCli", "Install \'openidea\' Command");\n')
        self.write("src/features/app/cliCommand.ts", 'tx("Install \'openidea\' Command");\n')
        self.write("src/features/app/__tests__/cliCommand.test.ts", 'const path = "C:/OpenIDEA/bin/openidea.cmd";\n')
        for locale, translated in (("en", "Install 'openidea' Command"), ("zh", "安装 'openidea' 命令"),
                                   ("tr", "'openidea' Komutunu Yükle")):
            self.write(f"src/platform/locales/{locale}.json", json.dumps({
                "menu.app.installCli": translated,
                "menu.app.uninstallCli": "卸载 'openidea' 命令",
                "app.about.copyright": "Copyright © 2026 OpenIDEA contributors",
                "compatibility.path": ".openidea/settings.toml",
            }, ensure_ascii=False, indent=2) + "\n")
            self.write(f"src/platform/locales/text/{locale}.json", json.dumps({
                "Install 'openidea' Command": translated,
                "Workspace (.openidea/settings.toml)": ".openidea/settings.toml",
            }, ensure_ascii=False, indent=2) + "\n")
        self.write("crates/ide-extension/src/package.rs", 'let error = "is not an OpenIDEA plugin";\n'
                   'index.pin_publisher(OFFICIAL_PUBLISHER, "OpenIDEA");\n')
        self.write("crates/ide-host/src/plugins/market.rs", 'let error = "the marketplace needs a newer OpenIDEA: update OpenIDEA";\n'
                   'index.pin_publisher(OFFICIAL_PUBLISHER, "OpenIDEA");\n')
        self.commit(self.root, "CLI branding fixtures")
        self.cli("branding")
        installed = (self.root / "crates/ide-cli/src/install.rs").read_text()
        self.assertIn('COMMAND: &str = "coldwave"', installed)
        self.assertIn('dir.join(if windows { "coldwave.cmd" } else { COMMAND })', installed)
        self.assertIn('"Contents/Resources/bin/openidea"', installed)
        self.assertIn('"OpenIDEA command launcher v1"', installed)
        self.assertIn('let legacy = dir.join("openidea.cmd")', installed)
        self.assertIn('"OpenIDEA/bin"', installed)
        self.assertIn('not a Coldwave command', installed)
        usage = (self.root / "crates/ide-cli/src/args.rs").read_text()
        self.assertIn("Usage: coldwave", usage)
        self.assertIn("coldwave diff", usage)
        self.assertIn("running Coldwave", usage)
        self.assertIn('eprintln!("coldwave:', (self.root / "src-tauri/src/cli.rs").read_text())
        self.assertIn('"Contents/MacOS/openidea"', (self.root / "src-tauri/src/cli.rs").read_text())
        self.assertIn("Install 'coldwave' Command", (self.root / "src-tauri/src/menu.rs").read_text())
        self.assertIn('"C:/OpenIDEA/bin/coldwave.cmd"',
                      (self.root / "src/features/app/__tests__/cliCommand.test.ts").read_text())
        for locale in ("en", "zh", "tr"):
            catalog = json.loads((self.root / f"src/platform/locales/text/{locale}.json").read_text())
            self.assertNotIn("Install 'openidea' Command", catalog)
            self.assertIn("coldwave", catalog["Install 'coldwave' Command"])
            # The folder as the app's own text names it is ours; the catalog key follows its source string.
            self.assertEqual(catalog["Workspace (.coldwave/settings.toml)"], ".coldwave/settings.toml")
            self.assertNotIn("Workspace (.openidea/settings.toml)", catalog)
            menu = json.loads((self.root / f"src/platform/locales/{locale}.json").read_text())
            self.assertIn("'coldwave'", menu["menu.app.installCli"])
            self.assertEqual(menu["menu.app.uninstallCli"], "卸载 'coldwave' 命令")
            self.assertEqual(menu["app.about.copyright"], "Copyright © 2026 OpenIDEA contributors")
            self.assertEqual(menu["compatibility.path"], ".coldwave/settings.toml")
        for relative in ("crates/ide-extension/src/package.rs", "crates/ide-host/src/plugins/market.rs"):
            self.assertIn('pin_publisher(OFFICIAL_PUBLISHER, "OpenIDEA")', (self.root / relative).read_text())
            self.assertIn("Coldwave", (self.root / relative).read_text())
        self.cli("branding", "--check")

    def test_branding_coalesces_identical_translated_catalog_collisions(self):
        relative = "src/platform/locales/text/zh.json"
        old = "Not available in OpenIDEA ({length}): {join}."
        branded = old.replace("OpenIDEA", "Coldwave")
        value = "OpenIDEA 中不可用（{length}）：{join}。"
        self.write(relative, json.dumps({
            old: value,
            branded: value.replace("OpenIDEA", "Coldwave"),
            "Install 'coldwave' Command": "安装 'coldwave' 命令",
            "Install 'openidea' Command": "安装 'openidea' 命令",
            "Keep": "不变 \"quoted\"\nnext line",
        }, ensure_ascii=False, indent=2) + "\n")
        self.commit(self.root, "identical catalog collision fixture")
        before = (self.root / relative).read_bytes()
        status = self.git("status", "--porcelain=v1", "--untracked-files=all")
        self.cli("branding", "--dry-run")
        self.assertEqual((self.root / relative).read_bytes(), before)
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), status)
        self.cli("branding")
        pairs = json.loads((self.root / relative).read_text(), object_pairs_hook=list)
        self.assertEqual(sum(key == branded for key, _ in pairs), 1)
        self.assertEqual(sum(key == "Install 'coldwave' Command" for key, _ in pairs), 1)
        catalog = dict(pairs)
        self.assertNotIn(old, catalog)
        self.assertEqual(catalog[branded], value.replace("OpenIDEA", "Coldwave"))
        self.assertEqual(catalog["Install 'coldwave' Command"], "安装 'coldwave' 命令")
        self.assertEqual(catalog["Keep"], "不变 \"quoted\"\nnext line")
        branded_bytes = (self.root / relative).read_bytes()
        self.cli("branding")
        self.assertEqual((self.root / relative).read_bytes(), branded_bytes)
        self.cli("branding", "--check")

    def test_a_new_catalog_with_upstream_wording_adds_no_half_branded_english_key(self):
        theirs = "It starts OpenIDEA's executable, which relays to the running IDE."
        ours = "It starts Coldwave's executable, which relays to the running editor."
        self.write("src/platform/locales/text/en.json", json.dumps({ours: ours}, indent=2) + "\n")
        self.write("src/platform/locales/text/tr.json", json.dumps({theirs: "çeviri"}, ensure_ascii=False, indent=2) + "\n")
        self.commit(self.root, "a new catalog that still has upstream's key")
        self.cli("branding")
        english = json.loads((self.root / "src/platform/locales/text/en.json").read_text(), object_pairs_hook=list)
        self.assertEqual([key for key, _ in english if "which relays" in key], [ours])
        self.assertEqual(list(json.loads((self.root / "src/platform/locales/text/tr.json").read_text())), [ours])
        self.commit(self.root, "branded")
        self.cli("branding", "--check")

    def test_branding_refuses_differing_or_nontext_catalog_collisions_without_writes(self):
        relative = "src/platform/locales/text/zh.json"
        for upstream, company in [("OpenIDEA 原译文", "Coldwave 修订译文"),
                                  ("OpenIDEA e\u0301", "Coldwave é"), (False, 0)]:
            for reverse in (False, True):
                with self.subTest(upstream=upstream, company=company, reverse=reverse):
                    entries = [("Welcome to OpenIDEA", upstream), ("Welcome to Coldwave", company)]
                    self.write(relative, json.dumps(dict(reversed(entries) if reverse else entries), ensure_ascii=False) + "\n")
                    self.commit(self.root, "conflicting catalog fixture")
                    before = {path: (self.root / path).read_bytes() for path in
                              (relative, "package.json", "src-tauri/tauri.conf.json", "README.md")}
                    self.cli("branding", ok=False)
                    self.assertEqual({path: (self.root / path).read_bytes() for path in before}, before)
                    self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), "")

    def test_branding_still_rejects_duplicate_input_catalog_keys(self):
        relative = "src/platform/locales/text/zh.json"
        self.write(relative, '{"Welcome to OpenIDEA":"same", "Welcome to OpenIDEA":"same"}\n')
        self.commit(self.root, "malformed duplicate catalog")
        before = (self.root / relative).read_bytes()
        self.cli("branding", ok=False)
        self.assertEqual((self.root / relative).read_bytes(), before)
        self.assertEqual(self.git("status", "--porcelain=v1", "--untracked-files=all"), "")

    def test_gui_target_preserves_package_library_and_extra_binaries(self):
        self.write("src-tauri/Cargo.toml", '[package]\nname = "openidea"\nversion = "1.0.0"\nedition = "2024"\n\n'
                   '[lib]\nname = "openidea_lib"\n\n'
                   '[[bin]]\nname = "helper"\npath = "src/bin/helper.rs"\n')
        self.write("src-tauri/src/main.rs", "fn main() {}\n")
        self.write("src-tauri/src/lib.rs", "pub fn placeholder() {}\n")
        self.write("src-tauri/src/bin/helper.rs", "fn main() {}\n")
        self.commit(self.root, "GUI target fixture")
        self.cli("branding")
        path = self.root / "src-tauri/Cargo.toml"
        branded = path.read_text()
        self.assertIn('default-run = "ColdwaveStudio"', branded)
        self.assertIn('[package]\ndefault-run = "ColdwaveStudio"\nname = "openidea"', branded)
        self.assertIn('[lib]\nname = "openidea_lib"', branded)
        self.assertEqual(branded.count('name = "ColdwaveStudio"'), 1)
        self.assertIn('name = "helper"\npath = "src/bin/helper.rs"', branded)
        self.cli("branding", "--check")
        path.write_text(branded.replace('default-run = "ColdwaveStudio"', 'default-run = "openidea"')
                        .replace('name = "ColdwaveStudio"', 'name = "openidea"'))
        self.cli("branding", "--check", ok=False)
        self.cli("branding")
        self.assertEqual(path.read_text(), branded)
        self.assertEqual(json.loads((self.root / "src-tauri/tauri.conf.json").read_text())["mainBinaryName"], "openidea")
        cargo = shutil.which("cargo")
        if cargo:
            result = subprocess.run([cargo, "metadata", "--offline", "--no-deps", "--format-version", "1",
                                     "--manifest-path", str(path)], cwd=self.root, env=self.env, text=True,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            self.assertEqual(result.returncode, 0, result.stderr)
            package = json.loads(result.stdout)["packages"][0]
            self.assertEqual(package["name"], "openidea")
            self.assertEqual(package["default_run"], "ColdwaveStudio")
            self.assertEqual(sorted(target["name"] for target in package["targets"] if "bin" in target["kind"]),
                             ["ColdwaveStudio", "helper"])
            self.assertEqual([target["name"] for target in package["targets"] if "lib" in target["kind"]],
                             ["openidea_lib"])

    def test_gui_target_collision_fails_before_branding_writes(self):
        self.write("src-tauri/Cargo.toml", '[package]\nname = "openidea"\nversion = "1.0.0"\n\n'
                   '[lib]\nname = "openidea_lib"\n\n'
                   '[[bin]]\nname = "ColdwaveStudio"\npath = "src/bin/other.rs"\n')
        self.commit(self.root, "conflicting GUI target")
        before = (self.root / "package.json").read_bytes()
        self.cli("branding", ok=False)
        self.assertEqual((self.root / "package.json").read_bytes(), before)

    def test_gui_target_differs_from_the_terminal_client_on_case_insensitive_file_systems(self):
        gui = (SCRIPTS.parent / "src-tauri/Cargo.toml").read_text()
        tui = (SCRIPTS.parent / "crates/ide-tui/Cargo.toml").read_text()
        names = re.findall(r'(?m)^\[\[bin\]\]\nname = "([^"]+)"', gui + "\n" + tui)
        self.assertEqual(len(names), len({name.lower() for name in names}), names)

    def test_rename_validates_before_writing(self):
        self.write("src-tauri/tauri.conf.json", "{ invalid json }\n")
        before = (self.root / "package.json").read_bytes()
        self.cli("rename", ok=False)
        self.assertEqual((self.root / "package.json").read_bytes(), before)


if __name__ == "__main__":
    unittest.main(verbosity=2)
