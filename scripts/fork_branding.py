"""Plan the fork's display branding without changing upstream compatibility names."""

import json
from pathlib import Path
import plistlib
import re
import subprocess
from typing import Union

from fork_json import _json, _newline, _set_json
from fork_numbers import FRAME_NUMBERS as _FRAME_NUMBERS, frame_numbers as _frame_numbers
from fork_visuals import ACCENT_NAME, TRANSLATED_NAMES, brand_visual, plan_visuals
from fork_words import (
    _INTERFACE_SOURCES, _INTERFACE_TRANSLATIONS, _INTERFACE_TRANSLATIONS_OF, _INTERFACE_WORDS,
    _PERSON_AUDIT, _PERSON_NAMES, _TARGETED_AFTER, _TARGETED_DISPLAY,
)


_REQUIRED = ("package.json", "src-tauri/tauri.conf.json", "index.html", "README.md")
_NATIVE = {
    "src-tauri/build.rs",
    "src-tauri/Cargo.toml",
    "crates/ide-cli/src/args.rs",
    "crates/ide-cli/src/install.rs",
    "crates/ide-cli/src/lib.rs",
    "crates/ide-agent/src/native/codex/mod.rs",
    "crates/ide-dap/src/lib.rs",
    "crates/ide-lsp/src/lib.rs",
    "crates/ide-profiler/src/plan.rs",
    "crates/ide-plugin/src/wit_host.rs",
    "crates/ide-host/src/mcp/util.rs",
    "crates/ide-host/src/mcp/run/build.rs",
    "crates/ide-host/src/mcp/run/configs.rs",
    "crates/ide-host/src/mcp/vcs.rs",
    "src-tauri/src/lib.rs",
    "src-tauri/src/macos_webview.rs",
    "src-tauri/src/windows.rs",
    "src-tauri/src/windows_webview_recovery.rs",
    "src-tauri/src/menu.rs",
    "crates/ide-host/src/menu.rs",
    "src-tauri/src/cli.rs",
    "src-tauri/src/windows/single_instance.rs",
    "crates/ide-plugin/src/runtime.rs",
    "crates/ide-dap/src/adapter.rs",
    "crates/ide-workspace/src/settings.rs",
    "crates/ide-mcp/src/stdio.rs",
    "crates/ide-mcp/src/protocol.rs",
    "crates/ide-agent/src/lib.rs",
    "crates/ide-agent/src/tests.rs",
    "crates/ide-terminal/src/lib.rs",
    "crates/ide-tools/src/server.rs",
}
_COMMENT = re.compile(r"\s*(?://|/\*|\*)")
_TEST_FILE = re.compile(r"\.test\.tsx?$|/__tests__/|Testing\.tsx?$")
_CLI_FILES = {
    "crates/ide-cli/src/args.rs", "crates/ide-cli/src/install.rs", "crates/ide-cli/src/lib.rs",
    "src-tauri/src/cli.rs", "src-tauri/src/menu.rs", "crates/ide-host/src/menu.rs",
    "src/features/app/cliCommand.ts", "src/features/app/__tests__/cliCommand.test.ts",
}
_CLI_LABELS = (
    "Install 'openidea' Command", "Uninstall 'openidea' Command",
    "The openidea command is installed", "The openidea command is uninstalled",
    "The openidea command is not installed", "Cannot install the openidea command",
    "Cannot uninstall the openidea command", "Open a new terminal to use the openidea command.",
)
_PLATFORM_CONFIGS = {"src-tauri/tauri.linux.conf.json", "src-tauri/tauri.windows.conf.json"}
_BRAND_TESTS = {"e2e/boot.spec.ts", "e2e/updates.spec.ts"}
_VISUAL_ONLY = {"crates/ide-core/src/settings.rs", "scripts/theme/tokens.ts", "src-tauri/src/theme_frame.rs", "scripts/nightly-prepare.test.ts", "plugins/themes.md", "e2e/themes.spec.ts"}
_PRESERVE = {
    "src/bindings.ts",
    "src/ui/icons.tsx",
    "src/workbench/projectColor.test.ts",  # A project-name initials fixture, not branding.
}
_BRAND = re.compile(
    r"(?<!]133;)(?<![A-Za-z0-9_-])OpenIDEA(?![A-Za-z0-9_-]| Mono\b| User Font\b| contributors\b|;ClearScrollback\b|[/\\]bin\b)"
)
_CREDIT = re.compile(r"copyright|©|contributors|attribution|authors\s*:", re.IGNORECASE)
_README_START = "<!-- coldwave:fork:start -->"
_README_END = "<!-- coldwave:fork:end -->"
_README_INTRO = """<!-- coldwave:fork:start -->

# Coldwave: the editor

The editor for [Coldwave](https://coldwave.sh), a game engine for 2D and 3D where every run
replays. Open a game, play it inside the window, step it, read and change its things and their
parts while it runs, edit its Luau or C# scripts, and work on it with a coding agent that sees
the same game you do. It is a modified version of [OpenIDEA](https://github.com/l0ng-ai/openidea),
under the same Apache-2.0 licence.
<!-- coldwave:fork:end -->
"""


# What Coldwave is, in the words About uses (src/features/app/ColdwaveAbout.tsx).
_WHAT_IT_IS = "A game engine and its editor"
_WHAT_IT_IS_LONG = "Coldwave is a game engine and its editor. Games are text, scripted in Luau, and test themselves."
# The same in each catalog: the line under the name (`app.about.tagline`).
_TAGLINE = {
    "en": _WHAT_IT_IS,
    "es": "Un motor de juegos y su editor",
    "fr": "Un moteur de jeu et son éditeur",
    "ko": "게임 엔진과 그 에디터",
    "pl": "Silnik gier i jego edytor",
    "pt": "Um motor de jogos e seu editor",
    "zh": "游戏引擎及其编辑器",
    "zh-TW": "遊戲引擎及其編輯器",
    "tr": "Bir oyun motoru ve düzenleyicisi",
    "ru": "Игровой движок и его редактор",
}
_OUR_COPYRIGHT = "Copyright © 2026 The Coldwave contributors"


def _interface_words(relative: str, text: str) -> str:
    catalog = relative.startswith("src/platform/locales/") and relative.endswith(".json")
    if not catalog and relative not in _INTERFACE_SOURCES and not relative.startswith("src/"):
        return text
    lines = []
    for line in text.split("\n"):
        if not _COMMENT.match(line):
            for old, new in _INTERFACE_WORDS:
                line = line.replace(old, new)
            if catalog:
                for old, new in _INTERFACE_TRANSLATIONS + _INTERFACE_TRANSLATIONS_OF.get(Path(relative).stem, ()):
                    line = line.replace(": " + json.dumps(old, ensure_ascii=False), ": " + json.dumps(new, ensure_ascii=False))
        lines.append(line)
    return "\n".join(lines)


# Coldwave publishes no plugin index, and the app must not ask upstream's host for one. The
# plugin host is given no default marketplace, so its own code lists nothing and its timer
# (a minute after start, then daily) asks nobody, until the person sets an index themselves.
_MARKET_HOST = "src-tauri/src/commands/plugin.rs"
_THEIR_MARKET = "    // The official plugins (published with each release) are listed until the user picks another index.\n"
_OUR_MARKET = ("    // Coldwave publishes no plugin index and asks nobody else's: nothing is listed or fetched\n"
               "    // until the person sets a marketplace (Plugins, the gear menu, Plugin Repository…).\n")


def _no_default_market(text: str) -> str:
    text = re.sub(r"\bset_default_market_url\(\s*Some\([^\n]*\)\);", "set_default_market_url(None);", text)
    return text.replace(_THEIR_MARKET, _OUR_MARKET)


# Upstream's page says there is no repository only where a plugin's details would be, and
# those are never empty while a local package is listed. Ours says it in the list itself.
_MARKET_PAGE = "src/features/plugins/PluginsPage.tsx"
_MARKET_ERROR_ROW = "              {marketError && <li className={clsx(styles.listEmpty, styles.errorText)}>{marketError}</li>}\n"
_NO_MARKET_ROW = "              {!marketUrl && !marketError && <li className={styles.listEmpty}>{tx(NO_REPOSITORY)}</li>}\n"


def _says_no_marketplace(text: str) -> str:
    if _NO_MARKET_ROW in text:
        return text
    return text.replace(_MARKET_ERROR_ROW, _MARKET_ERROR_ROW + _NO_MARKET_ROW, 1)


# The identifier of a debug build, and so the name of its data folder: ours, with the
# worktree's hash after it as upstream has it. It must not start with the installed app's
# identifier, nor that with it (src/features/studio/automation.test.ts holds both).
_DEV_IDENTITY_FILES = ("src-tauri/src/dev.rs", "scripts/dev-session.ts", "scripts/dev-session.test.ts")
_DEV_PREFIX = "com.joydle.dev.coldwave.w"


def _dev_identity(text: str) -> str:
    return text.replace("ai.l0ng.openidea.dev.w", _DEV_PREFIX)


def _as_pattern(name: str) -> str:
    return name.replace(".", "\\.").replace("/", "\\/")


def _person_names(text: str) -> str:
    for old, new in _PERSON_NAMES:
        if old.startswith("."):
            # The project's folder, not the end of a longer name (an application identifier).
            # A test may hold it after a line break written as `\n`, or as a pattern with its
            # dots and slashes escaped.
            text = re.sub(r"(?:(?<![\w.])|(?<=\\n))" + re.escape(old), new, text)
            text = text.replace(_as_pattern(old), _as_pattern(new))
        else:
            text = text.replace(old, new)
    return text


def audit_person_names(root: Path, tracked) -> list[str]:
    """Tracked sources where the old name would still reach a person, as `path:line: text`."""
    found = []
    for relative in sorted(tracked):
        patterns = [pattern for pattern, prefixes in _PERSON_AUDIT if relative.startswith(prefixes)]
        if not patterns or relative in _PRESERVE or _TEST_FILE.search(relative):
            continue
        try:
            text = (Path(root) / relative).read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        lines = text.split("\n")
        for pattern in patterns:
            for match in pattern.finditer(text):
                number = text.count("\n", 0, match.start())
                if _COMMENT.match(lines[number]):
                    continue
                found.append(f"{relative}:{number + 1}: {lines[number].strip()[:120]}")
    return found


def _display_names(text: str) -> str:
    lines = []
    for line in text.splitlines(keepends=True):
        if _CREDIT.search(line) or line.lstrip().startswith(("//", "/*", "*", "<!--")):
            lines.append(line)
        else:
            branded = _BRAND.sub("Coldwave", line)
            branded = re.sub(r"\ban (?=Coldwave\b)", "a ", branded)
            branded = re.sub(r"\bAn (?=Coldwave\b)", "A ", branded)
            lines.append(branded)
    return "".join(lines)



def _cli_labels(text: str) -> str:
    for label in _CLI_LABELS:
        text = text.replace(label, label.replace("openidea", "coldwave"))
    return text


def _cli_catalog(text: str) -> str:
    labels = [label for old in _CLI_LABELS for label in (old, old.replace("openidea", "coldwave"))]
    pattern = re.compile("(" + "|".join(re.escape(json.dumps(label)) for label in labels) +
                         r')(\s*:\s*)("(?:[^"\\]|\\.)*")')
    def replace(match):
        key = json.loads(match.group(1)).replace("openidea", "coldwave")
        value = json.loads(match.group(3)).replace("openidea", "coldwave")
        return json.dumps(key, ensure_ascii=False) + match.group(2) + json.dumps(value, ensure_ascii=False)
    return pattern.sub(replace, text)


def _text_catalog(text: str) -> str:
    # Reject malformed source duplicates before allowing collisions introduced by branding.
    _json(text)
    updated = _cli_catalog(_display_names(text))
    coalesced = False

    def same_translation(pairs):
        nonlocal coalesced
        result = {}
        for key, value in pairs:
            if key in result:
                if not isinstance(value, str) or not isinstance(result[key], str) or result[key] != value:
                    raise ValueError(f"Conflicting JSON values after branding: {key!r}")
                coalesced = True
            else:
                result[key] = value
        return result

    entries = json.loads(updated, object_pairs_hook=same_translation)
    if not coalesced:
        return updated
    newline = _newline(text)
    return json.dumps(entries, ensure_ascii=False, indent=2).replace("\n", newline) + (
        newline if text.endswith("\n") else ""
    )


def _cli_menu_catalog(text: str) -> str:
    catalog = _json(text)
    for key in ("menu.app.installCli", "menu.app.uninstallCli"):
        value = catalog.get(key)
        if isinstance(value, str):
            text = _set_json(text, (key,), value.replace("openidea", "coldwave"))
    return text


def _cli_source(relative: str, text: str) -> str:
    text = _cli_labels(_display_names(text))
    if relative in {"src/features/app/cliCommand.ts", "src/features/app/__tests__/cliCommand.test.ts"}:
        return text.replace("openidea", "coldwave")
    if relative in {"src-tauri/src/menu.rs", "crates/ide-host/src/menu.rs"}:
        return text
    text = text.replace("`openidea`", "`coldwave`").replace("`dir/openidea`", "`dir/coldwave`")
    text = text.replace("the openidea command", "the coldwave command").replace("an `coldwave`", "a `coldwave`")
    if relative == "crates/ide-cli/src/args.rs":
        text = text.replace("Usage: openidea ", "Usage: coldwave ").replace("       openidea diff ", "       coldwave diff ").replace("       openidea agent ", "       coldwave agent ")
    if relative == "crates/ide-cli/src/install.rs":
        text = text.replace('pub const COMMAND: &str = "openidea";', 'pub const COMMAND: &str = "coldwave";')
        text = text.replace('dir.join(if windows { "openidea.cmd" } else { COMMAND })',
                            'dir.join(if windows { "coldwave.cmd" } else { COMMAND })')
        text = text.replace(r"bin\\openidea.cmd", r"bin\\coldwave.cmd")
        # Existing wrapper ownership markers and storage directories remain compatible.
        text = text.replace('const WRAPPER_MARKER: &str = "Coldwave command launcher v1";',
                            'const WRAPPER_MARKER: &str = "OpenIDEA command launcher v1";')
        text = text.replace("an Coldwave", "a Coldwave")
    if relative == "src-tauri/src/cli.rs":
        text = text.replace('eprintln!("openidea:', 'eprintln!("coldwave:')
    return text


def _package(text: str) -> str:
    data = _json(text)
    if not isinstance(data, dict) or not isinstance(data.get("name"), str):
        raise ValueError("package.json must contain a package name")
    if not isinstance(data.get("scripts"), dict):
        raise ValueError("package.json must contain a scripts object")
    text = _set_json(text, ("name",), "coldwave")
    if isinstance(data.get("description"), str):
        text = _set_json(text, ("description",), _WHAT_IT_IS)
    for command, invocation in {
        "fork:rename": "python3 scripts/fork.py rename",
        "fork:sync": "python3 scripts/fork.py sync",
        "fork:test": "python3 scripts/test_fork.py",
    }.items():
        text = _set_json(text, ("scripts", command), invocation)
    return text


def _tauri(text: str) -> str:
    data = _json(text)
    if not isinstance(data, dict):
        raise ValueError("src-tauri/tauri.conf.json must contain an object")
    for key in ("productName", "identifier"):
        if not isinstance(data.get(key), str):
            raise ValueError(f"Tauri configuration must contain {key}")
    if not isinstance(data.get("bundle"), dict):
        raise ValueError("Tauri configuration must contain a bundle object")
    if not isinstance(data.get("plugins"), dict) or not isinstance(data["plugins"].get("updater"), dict):
        raise ValueError("Tauri configuration must contain the updater configuration")
    app = data.get("app")
    windows = app.get("windows") if isinstance(app, dict) else None
    if not isinstance(windows, list):
        raise ValueError("Tauri configuration must contain app.windows")
    text = _set_json(text, ("productName",), "Coldwave")
    text = _set_json(text, ("identifier",), "com.joydle.coldwave")
    text = _set_json(text, ("bundle", "createUpdaterArtifacts"), False)
    text = _set_json(text, ("plugins", "updater", "endpoints"), [])
    # Packaged builds ship the bundled plugin packages as <resources>/plugins.
    text = _set_json(text, ("bundle", "resources"), {"../target/bundled-plugins/": "plugins/"})
    for index, window in enumerate(windows):
        if not isinstance(window, dict):
            raise ValueError("Every Tauri window must be an object")
        if isinstance(window.get("title"), str):
            text = _set_json(text, ("app", "windows", index, "title"), _display_names(window["title"]))
    # What the system shows of the bundle (Finder's Get Info, a package's description) says
    # what Coldwave is, and whose it is. Upstream's copyright stays where the licence asks
    # for it: NOTICE, LICENSE, and About's Acknowledgements.
    for key, value in (("shortDescription", _WHAT_IT_IS), ("longDescription", _WHAT_IT_IS_LONG)):
        if isinstance(data["bundle"].get(key), str):
            text = _set_json(text, ("bundle", key), value)
    if isinstance(data["bundle"].get("copyright"), str):
        text = _set_json(text, ("bundle", "copyright"), _OUR_COPYRIGHT)
    return text






# The desktop target. It must differ from the terminal client's `coldwave` binary by
# more than letter case: both land in one target directory, and macOS and Windows file
# systems would make them the same file.
_GUI_BIN = "ColdwaveStudio"


def _cargo_gui(text: str) -> str:
    headers = list(re.finditer(r"(?m)^[ \t]*(\[\[?[^\]\r\n]+\]\]?)[ \t]*(?:#[^\r\n]*)?(?:\r?\n|$)", text))
    sections = [(header.group(1), header.end(), headers[index + 1].start() if index + 1 < len(headers) else len(text))
                for index, header in enumerate(headers)]
    packages = [section for section in sections if section[0] == "[package]"]
    if len(packages) != 1:
        raise ValueError("Expected one Cargo package table for the desktop GUI")

    def field(body, key):
        matches = list(re.finditer(r"(?m)^[ \t]*" + re.escape(key) + r"[ \t]*=[ \t]*(['\"])([^'\"\r\n]*)\1[ \t]*(?:#[^\r\n]*)?\r?$", body))
        if len(matches) > 1 or (not matches and re.search(r"(?m)^[ \t]*" + re.escape(key) + r"[ \t]*=", body)):
            raise ValueError(f"Unsupported Cargo GUI field: {key}")
        return matches[0] if matches else None

    def set_field(body, key, value):
        match = field(body, key)
        if match:
            return body[:match.start(2)] + value + body[match.end(2):]
        return key + " = " + json.dumps(value) + _newline(text) + body

    _, start, end = packages[0]
    package_name = field(text[start:end], "name")
    if not package_name:
        raise ValueError("Desktop Cargo package must have a literal name")
    package_name = package_name.group(2)
    package = set_field(text[start:end], "default-run", _GUI_BIN)
    if field(package, "description"):
        package = set_field(package, "description", "Coldwave desktop shell: " + _WHAT_IT_IS[0].lower() + _WHAT_IT_IS[1:])
    edits = [(start, end, package)]
    main_bins = []
    for kind, start, end in sections:
        if kind != "[[bin]]":
            continue
        body = text[start:end]
        name = field(body, "name")
        path = field(body, "path")
        if (path and path.group(2) == "src/main.rs") or (not path and name and name.group(2) == package_name):
            main_bins.append((start, end, body))
        elif name and name.group(2) == _GUI_BIN:
            raise ValueError("The desktop Cargo target name is already assigned to another entry point")
    if len(main_bins) > 1:
        raise ValueError("More than one Cargo target uses the desktop GUI entry point")
    if main_bins:
        start, end, body = main_bins[0]
        edits.append((start, end, set_field(set_field(body, "path", "src/main.rs"), "name", _GUI_BIN)))
    else:
        libraries = [header for header in headers if header.group(1) == "[lib]"]
        if len(libraries) != 1:
            raise ValueError("Cannot locate the desktop library before adding the GUI target")
        pos = libraries[0].start()
        block = ('[[bin]]\nname = "' + _GUI_BIN + '"\npath = "src/main.rs"\n\n').replace("\n", _newline(text))
        edits.append((pos, pos, block))
    for start, end, replacement in sorted(edits, reverse=True):
        text = text[:start] + replacement + text[end:]
    return text


_STAGE_CALL = (
    "    // Packaged builds ship the bundled plugin packages as <resources>/plugins\n"
    "    // (bundle.resources in tauri.conf.json), without sources or build byproducts.\n"
    "    stage_bundled_plugins(&root);\n"
)
_STAGE_FN = '''
const UNBUNDLED: &[&str] =
    &["src", "web-src", "spike", "tests", "target", "node_modules", "Cargo.toml", "Cargo.lock", "build-package.mjs"];

fn stage_bundled_plugins(root: &std::path::Path) {
    let source = root.join("plugins/company");
    let staged = root.join("target/bundled-plugins");
    println!("cargo:rerun-if-changed={}", source.display());
    let _ = std::fs::remove_dir_all(&staged);
    std::fs::create_dir_all(&staged).expect("staging directory for bundled plugins");
    for package in std::fs::read_dir(&source).into_iter().flatten().flatten() {
        if package.path().join("plugin.toml").is_file() {
            copy_package(&package.path(), &staged.join(package.file_name()));
        }
    }
}

fn copy_package(from: &std::path::Path, to: &std::path::Path) {
    std::fs::create_dir_all(to).expect("staged plugin directory");
    for entry in std::fs::read_dir(from).expect("plugin package directory").flatten() {
        let name = entry.file_name();
        let text = name.to_string_lossy();
        if text.starts_with('.') || UNBUNDLED.contains(&text.as_ref()) {
            continue;
        }
        let kind = entry.file_type().expect("plugin package entry");
        if kind.is_dir() {
            copy_package(&entry.path(), &to.join(&name));
        } else if kind.is_file() {
            std::fs::copy(entry.path(), to.join(&name)).expect("staged plugin file");
        }
    }
}
'''


def _build_script(text: str) -> str:
    eol = _newline(text)
    watch = '    println!("cargo:rerun-if-changed=Info.plist");'
    main = "fn main() {"
    if watch not in text:
        if text.count(main) != 1:
            raise ValueError("Cannot locate build.rs main for macOS display metadata invalidation")
        text = text.replace(main, main + eol + watch, 1)
    if "fn stage_bundled_plugins" not in text:
        build = "    tauri_build::try_build("
        if text.count(build) != 1 or "let root = " not in text:
            raise ValueError("Cannot locate the Tauri build step in build.rs")
        text = text.replace(build, _STAGE_CALL.replace("\n", eol) + build, 1)
        text = text.rstrip("\r\n") + eol + _STAGE_FN.replace("\n", eol)
    return text


def _platform_titles(text: str) -> str:
    data = _json(text)
    windows = data.get("app", {}).get("windows") if isinstance(data, dict) else None
    if not isinstance(windows, list):
        raise ValueError("Platform Tauri configuration must contain app.windows")
    for index, window in enumerate(windows):
        if not isinstance(window, dict):
            raise ValueError("Every platform Tauri window must be an object")
        if isinstance(window.get("title"), str):
            text = _set_json(text, ("app", "windows", index, "title"), _display_names(window["title"]))
    return text


def _macos_info_plist(root: Path) -> dict[str, bytes]:
    relative = "src-tauri/Info.plist"
    path = root / relative
    if path.is_symlink() or root not in path.resolve().parents:
        raise ValueError(f"Branding requires a regular file inside the checkout: {relative}")
    if path.exists():
        if not path.is_file():
            raise ValueError(f"Branding requires a regular file: {relative}")
        try:
            data = plistlib.loads(path.read_bytes())
        except Exception as error:
            raise ValueError(f"Cannot read macOS branding metadata: {relative}") from error
        if not isinstance(data, dict):
            raise ValueError(f"macOS branding metadata must contain a dictionary: {relative}")
    else:
        data = {}
    if data.get("CFBundleDisplayName") == "Coldwave":
        return {}
    data["CFBundleDisplayName"] = "Coldwave"
    return {relative: plistlib.dumps(data, fmt=plistlib.FMT_XML, sort_keys=False)}


def _index(text: str) -> str:
    text = _display_names(text)
    return re.sub(
        r'^[ \t]*<!-- "OpenIDEA" in Inter 500 as outlines:.*?-->\r?\n',
        "", text, flags=re.MULTILINE,
    )


def _catalog_test(text: str) -> str:
    upstream = '  "OpenIDEA",'
    fork = '  "Coldwave",'
    if upstream not in text and fork not in text:
        raise ValueError("Cannot locate the brand exemptions in textCatalog.test.ts")
    if upstream not in text:
        return text.replace(fork, upstream + _newline(text) + fork, 1)
    if fork not in text:
        return text.replace(upstream, upstream + _newline(text) + fork, 1)
    return text


def _i18n_test(text: str) -> str:
    pattern = re.compile(r"(  const SAME_AS_ENGLISH = new Set\(\[\r?\n)(.*?)(  \]\);)", re.DOTALL)
    match = pattern.search(text)
    if not match:
        raise ValueError("Cannot locate SAME_AS_ENGLISH in i18n.test.ts")
    if '"Coldwave"' in match.group(2):
        return text
    return text[:match.end(1)] + '    "Coldwave",' + _newline(text) + text[match.end(1):]


def _readme(text: str) -> str:
    newline = _newline(text)
    intro = _README_INTRO.replace("\n", newline)
    start_count, end_count = text.count(_README_START), text.count(_README_END)
    if start_count != end_count or start_count > 1:
        raise ValueError("README.md has incomplete or repeated Coldwave section markers")
    if start_count:
        start, end = text.index(_README_START), text.index(_README_END)
        if end < start:
            raise ValueError("README.md has reversed Coldwave section markers")
        return text[:start] + intro.rstrip("\r\n") + text[end + len(_README_END):]
    return intro + newline + text


# Which upstream commit the fork is synced to, said where a reader looks (the readme and
# FORK.md), from the accepted baseline import-accept records: written by the tool, never by hand.
UPSTREAM_MANIFEST = ".coldwave/upstream-import.json"
UPSTREAM_REPOSITORY = "https://github.com/l0ng-ai/openidea"
_UPSTREAM_START = "<!-- coldwave:upstream:start -->"
_UPSTREAM_END = "<!-- coldwave:upstream:end -->"
# Each file the statement is in, and the line it goes under when the file has none yet.
_UPSTREAM_FILES = {"README.md": _README_END, "FORK.md": "# Maintaining Coldwave"}


def upstream_statement(manifest: dict) -> str:
    """The statement of the accepted baseline, between its markers."""
    commit, date = manifest["acceptedUpstream"], manifest.get("acceptedUpstreamDate")
    if not re.fullmatch(r"[0-9a-f]{40}", commit or "") or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date or ""):
        raise ValueError(f"{UPSTREAM_MANIFEST} needs acceptedUpstream (a full commit) and acceptedUpstreamDate (YYYY-MM-DD)")
    return "\n".join((
        _UPSTREAM_START,
        "",
        f"**Synced to upstream:** [OpenIDEA]({UPSTREAM_REPOSITORY}) at commit",
        f"[`{commit[:9]}`]({UPSTREAM_REPOSITORY}/commit/{commit}) of {date}. What upstream has changed",
        f"since: [{commit[:9]}...main]({UPSTREAM_REPOSITORY}/compare/{commit}...main), or",
        f"`git fetch {UPSTREAM_REPOSITORY} main && git log --oneline {commit}..FETCH_HEAD`.",
        f"`./coldwave import-accept` writes this paragraph from `{UPSTREAM_MANIFEST}` when it",
        "records a new baseline.",
        _UPSTREAM_END,
    ))


def _with_statement(relative: str, text: str, statement: str) -> str:
    newline = _newline(text)
    statement = statement.replace("\n", newline)
    starts, ends = text.count(_UPSTREAM_START), text.count(_UPSTREAM_END)
    if starts != ends or starts > 1:
        raise ValueError(f"{relative} has incomplete or repeated upstream statement markers")
    if starts:
        start, end = text.index(_UPSTREAM_START), text.index(_UPSTREAM_END)
        if end < start:
            raise ValueError(f"{relative} has reversed upstream statement markers")
        return text[:start] + statement + text[end + len(_UPSTREAM_END):]
    under = _UPSTREAM_FILES[relative]
    at = text.find(under + newline)
    if at < 0:
        raise ValueError(f"{relative} has no line `{under}` to put the upstream statement under")
    at += len(under + newline)
    return text[:at] + newline + statement + newline + text[at:]


def plan_upstream_statement(root: Path, pending=None) -> dict[str, str]:
    """The readme and FORK.md with the accepted baseline's statement, where it changes them.

    `pending` holds texts already planned for those files. Without a manifest (upstream's own
    tree) there is no baseline to state, and nothing changes."""
    root, pending = Path(root), pending or {}
    manifest = root / UPSTREAM_MANIFEST
    if not manifest.is_file():
        return {}
    statement = upstream_statement(json.loads(manifest.read_text(encoding="utf-8")))
    changes = {}
    for relative in _UPSTREAM_FILES:
        path = root / relative
        if not path.is_file():
            continue
        original = path.read_bytes().decode("utf-8")
        updated = _with_statement(relative, pending.get(relative, original), statement)
        if updated != original:
            changes[relative] = updated
    return changes


# Upstream workflows that publish, mirror or test for upstream's own project: here they
# run only when someone starts them.
_MANUAL_WORKFLOWS = {
    ".github/workflows/release.yml",
    ".github/workflows/plugins-index.yml",
    ".github/workflows/language-smoke.yml",
}
_KEEP_TRACKED = "!crates/*/src/target/"


def _manual_only(text: str) -> str:
    """Keep only the hand-started triggers (`workflow_dispatch`, `workflow_call`) of a workflow."""
    lines = text.split("\n")
    try:
        start = lines.index("on:")
    except ValueError:
        return text
    end = next((i for i in range(start + 1, len(lines)) if lines[i] and not lines[i][0].isspace() and not lines[i].startswith("#")), len(lines))
    kept, keep = [], False
    for line in lines[start + 1:end]:
        if line.startswith("  ") and not line.startswith("   ") and not line.lstrip().startswith("#"):
            keep = line.strip().rstrip(":") in {"workflow_dispatch", "workflow_call"}
        elif not line.strip() or (line.lstrip().startswith("#") and (not keep or not line.startswith("   "))):
            continue
        if keep:
            kept.append(line)
    if not kept:
        kept = ["  workflow_dispatch:"]
    return "\n".join(lines[:start + 1] + kept + [""] + lines[end:])


# The window with no project open is the studio's start screen.
_WELCOME_TITLE = "Welcome to Coldwave"
_WELCOME_TITLE_ZH = "欢迎使用 Coldwave"
_WELCOME_FILES = {"src/workbench/Welcome.tsx", "src/workbench/lightEdit.test.tsx"}
_LUAU_ENTRY = '    ("luau", include_str!("../../../languages/luau.toml")),'
_LUA_ENTRY = '    ("lua", include_str!("../../../languages/lua.toml")),'


def _welcome_title(text: str) -> str:
    return re.sub(r'"Welcome to Coldwave"', '"' + _WELCOME_TITLE + '"', text)


def _lua_without_luau(text: str) -> str:
    """Luau has its own definition (languages/luau.toml): Lua's grammar and server reject it."""
    return text.replace('extensions = ["lua", "luau", "rockspec"]', 'extensions = ["lua", "rockspec"]')


def _builtin_luau(text: str) -> str:
    if _LUAU_ENTRY in text or _LUA_ENTRY not in text:
        return text
    return text.replace(_LUA_ENTRY, _LUA_ENTRY + "\n" + _LUAU_ENTRY, 1)


# The apps-and-simulators preview is "Device Preview": the Display is where the game runs. Only
# the text a person or an agent reads is renamed; identifiers, tool names and parsed output stay.
_PREVIEW_TEXT_FILES = ("src-tauri/src/commands/display.rs", "src-tauri/src/display_mcp.rs")
_PREVIEW_TEXT_LINE = re.compile(r'IdeError::|ToolCallError::|description:|AgentError::\w+ => "')


def _is_preview_text(relative: str) -> bool:
    if relative in _PREVIEW_TEXT_FILES:
        return True
    return (relative.startswith("crates/ide-display/src/") and relative.endswith(".rs")
            and not relative.endswith("tests.rs"))


def _preview_text(text: str) -> str:
    def literal(match: "re.Match[str]") -> str:
        words = match.group(0).replace("Display preview", "Device Preview")
        return re.sub(r"\bDisplay\b", "Device Preview", words)

    lines = text.split("\n")
    for i, line in enumerate(lines):
        if _PREVIEW_TEXT_LINE.search(line):
            lines[i] = re.sub(r'"(?:[^"\\]|\\.)*"', literal, line)
    return "\n".join(lines)


# Luau blocks open and close the way Lua's do, so the editor's Lua typing rules are Luau's too.
_LUAU_TYPING = {
    "src/editor/core/cm/editing.ts": ('  "lua",\n', '  "lua",\n  "luau",\n'),
    "src/editor/core/cm/languages.ts": ('new Set(["elixir", "ruby", "lua"])', 'new Set(["elixir", "ruby", "lua", "luau"])'),
    "src/editor/core/cm/structural.ts": (
        '    opener: () => "do",\n  },\n};\n',
        '    opener: () => "do",\n  },\n};\nKEYWORD_BLOCKS.luau = KEYWORD_BLOCKS.lua!;\n',
    ),
}


def _luau_types_like_lua(relative: str):
    before, after = _LUAU_TYPING[relative]

    def rule(text: str) -> str:
        return text if after in text or before not in text else text.replace(before, after, 1)
    return rule


def _gitignore(text: str) -> str:
    """A source folder named `target` is not build output: keep it tracked."""
    lines = text.split("\n")
    if _KEEP_TRACKED in lines or "target/" not in lines:
        return text
    at = lines.index("target/") + 1
    return "\n".join(lines[:at] + [_KEEP_TRACKED] + lines[at:])


def plan_branding(root: Path) -> dict[str, Union[str, bytes]]:
    """Return changed paths and complete text or binary contents; never write files."""
    root = Path(root).resolve()
    result = subprocess.run(
        ["git", "-C", str(root), "ls-files", "-z"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if result.returncode:
        raise ValueError("Cannot list tracked files: " + result.stderr.decode("utf-8", errors="replace").strip())
    tracked = set(result.stdout.decode("utf-8").split("\0")) - {""}
    missing = set(_REQUIRED) - tracked
    if missing:
        raise ValueError("Required tracked branding files are missing: " + ", ".join(sorted(missing)))
    paths = set(_REQUIRED) | ((_NATIVE | _PLATFORM_CONFIGS | set(_TARGETED_DISPLAY) | _BRAND_TESTS | _VISUAL_ONLY) & tracked)
    paths.update(
        path for path in tracked
        if path.startswith("src/") and Path(path).suffix in {".ts", ".tsx", ".json"} and path not in _PRESERVE
    )
    paths.update({"public/boot.js", "public/splash.css", "src/styles/tokens.css"} & tracked)
    changes = {}
    branded_text_keys = {"Coldwave"}
    for relative in sorted(paths):
        path = root / relative
        if not path.is_file() or path.is_symlink() or root not in path.resolve().parents:
            raise ValueError(f"Branding requires a regular file inside the checkout: {relative}")
        original = path.read_bytes().decode("utf-8")
        if relative == "package.json":
            updated = _package(original)
        elif relative == "src-tauri/tauri.conf.json":
            updated = _tauri(original)
        elif relative == "src-tauri/Cargo.toml":
            updated = _cargo_gui(original)
        elif relative == "src-tauri/build.rs":
            updated = _build_script(original)
        elif relative in _PLATFORM_CONFIGS:
            updated = _platform_titles(original)
        elif relative == "index.html":
            updated = _index(original)
        elif relative == "README.md":
            updated = _readme(original)
        elif relative == "src/platform/locales/textCatalog.test.ts":
            updated = _catalog_test(original)
        elif relative == "src/platform/i18n.test.ts":
            updated = _i18n_test(original)
        elif relative in _VISUAL_ONLY:
            updated = original
        elif relative in _TARGETED_DISPLAY:
            updated = original
            for old, new in _TARGETED_DISPLAY[relative]:
                updated = updated.replace(old, new)
        elif relative in _CLI_FILES:
            updated = _cli_source(relative, original)
        elif relative.startswith("src/platform/locales/text/") and relative.endswith(".json"):
            updated = _text_catalog(original)
        elif relative.startswith("src/platform/locales/") and relative.endswith(".json"):
            updated = _cli_menu_catalog(_display_names(original))
            tagline = _TAGLINE.get(Path(relative).stem)
            if tagline and "app.about.tagline" in _json(updated):
                updated = _set_json(updated, ("app.about.tagline",), tagline)
        else:
            updated = _display_names(original)
        if relative.startswith("src/"):
            updated = _person_names(updated)
        updated = _interface_words(relative, updated)
        if relative.startswith("src/"):
            # The switch of the editor's own tools in a conversation, as a screen reader says it.
            updated = updated.replace("Enable openidea for this session", "Enable Coldwave's tools for this session")
            updated = updated.replace("在当前会话启用 openidea", "在当前会话启用 Coldwave 的工具")
        if relative == _MARKET_PAGE:
            updated = _says_no_marketplace(updated)
        if relative == "src/features/agents/McpPicker.tsx":
            # The group that holds the editor's own tools.
            updated = updated.replace("<T>IDE</T>", "<T>Editor</T>")
            # The editor's own tools by what they are, not by the server's name inside the app, and a
            # server on this computer by where it runs, not by its command line and a folder of the
            # machine's ("openidea" and "/Users/…/ven…" in the list).
            updated = updated.replace('name="openidea"', 'name={tx("The editor")}')
            updated = updated.replace(
                '  const sub =\n    srv.transport === "stdio"\n      ? [srv.command, ...srv.args].filter(Boolean).join(" ")\n'
                '      : (srv.url ?? srv.transport.toUpperCase());',
                '  const sub = srv.transport === "stdio" ? tx("Runs on this computer") : (srv.url ?? srv.transport.toUpperCase());',
            )
        if relative == "src/features/agents/McpServersPage.tsx":
            # The settings page names the editor's own tool server by what it is, as the session's
            # list does ("openidea" on the page).
            updated = updated.replace(
                "<span className={styles.serverName}>openidea</span>",
                '<span className={styles.serverName}>{tx("The editor")}</span>',
            )
        if relative == "src/features/app/index.ts":
            # About is a window of ours; upstream's own (AboutDialog.tsx) stays as it is, not drawn.
            updated = updated.replace('import { AboutOverlay } from "./AboutDialog";', 'import { AboutOverlay } from "./ColdwaveAbout";')
        if relative == "src/features/settings/pages/editor/colorScheme.tsx":
            # The sample repository in the colour scheme's preview.
            updated = updated.replace('{ name: "openidea", branch: "main"', '{ name: "coldwave", branch: "main"')
        if relative == "src/features/app/projectActions.ts":
            updated = updated.replace('defaultPath: "openidea-settings.json"', 'defaultPath: "coldwave-settings.json"')
        if relative in {"src/features/app/AboutDialog.tsx", "public/boot.js", "e2e/boot.spec.ts"}:
            updated = updated.replace("https://github.com/l0ng-ai/openidea/issues/", "https://github.com/Coldwave-Engine/coldwave-editor/issues/")
        if relative == "src/features/app/AboutDialog.tsx":
            # The longer address takes the call over the formatter's width: broken as it breaks it.
            updated = updated.replace(
                'coldwave-editor/issues/new/choose").catch(() => {})\n',
                'coldwave-editor/issues/new/choose").catch(\n                  () => {},\n                )\n',
            )
        if relative == "crates/ide-tools/src/server.rs":
            updated = updated.replace(
                "https://github.com/l0ng-ai/openidea/releases/download",
                "https://github.com/Coldwave-Engine/coldwave-editor/releases/download",
            )
        if relative == "src/features/whats-new/WhatsNew.tsx":
            updated = updated.replace("https://github.com/l0ng-ai/openidea/releases", "https://github.com/Coldwave-Engine/coldwave-editor/releases")
        for old, new in _TARGETED_AFTER.get(relative, ()):
            updated = updated.replace(old, new)
        updated = brand_visual(relative, updated.replace("\r\n", "\n"))
        if _newline(original) == "\r\n":
            updated = updated.replace("\n", "\r\n")
        if relative.endswith(".json"):
            _json(updated)
            if relative.startswith("src/platform/locales/text/"):
                # The keys as every rule leaves them (the name, then the wording), so a catalog
                # that still has upstream's key adds nothing where the English one is already ours.
                branded_text_keys.update(_json(updated).keys() - _json(original).keys())
        if relative in _WELCOME_FILES:
            updated = _welcome_title(updated)
        if updated != original:
            changes[relative] = updated
    for locale in ("en", "zh"):
        relative = f"src/platform/locales/text/{locale}.json"
        if relative not in tracked:
            continue
        original = (root / relative).read_bytes().decode("utf-8")
        updated = changes.get(relative, original)
        entries = _json(updated)
        for key in sorted(branded_text_keys - entries.keys()):
            updated = _set_json(updated, (key,), key)
        # The default accent preset's name, which no catalog of upstream's has.
        updated = _set_json(updated, (ACCENT_NAME,), TRANSLATED_NAMES.get(locale, {}).get(ACCENT_NAME, ACCENT_NAME))
        updated = _set_json(updated, (_WELCOME_TITLE,), _WELCOME_TITLE if locale == "en" else _WELCOME_TITLE_ZH)
        if updated != original:
            changes[relative] = updated
    rules = {".gitignore": _gitignore}
    for relative in _DEV_IDENTITY_FILES:
        rules[relative] = _dev_identity
    rules[_MARKET_HOST] = _no_default_market
    if "languages/luau.toml" in tracked or (root / "languages/luau.toml").is_file():
        rules["languages/lua.toml"] = _lua_without_luau
        rules["crates/ide-language/src/registry.rs"] = _builtin_luau
        for relative in _LUAU_TYPING:
            rules[relative] = _luau_types_like_lua(relative)
    for relative in tracked:
        if _is_preview_text(relative):
            rules[relative] = _preview_text
    for relative in sorted((_MANUAL_WORKFLOWS | set(rules)) & tracked):
        original = (root / relative).read_bytes().decode("utf-8")
        updated = rules.get(relative, _manual_only)(original)
        if updated != original:
            changes[relative] = updated
    changes.update(_macos_info_plist(root))
    changes.update(plan_visuals(root))
    # After the visual step, which writes the theme into some of the same files.
    for relative in sorted(set(_FRAME_NUMBERS) & tracked):
        original = (root / relative).read_bytes().decode("utf-8")
        updated = _frame_numbers(relative, changes.get(relative, original))
        if updated != original:
            changes[relative] = updated
    changes.update(plan_upstream_statement(root, changes))
    return changes
