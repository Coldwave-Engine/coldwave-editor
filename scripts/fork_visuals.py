"""Coldwave's vector assets (the Coldwave logo kit's), native icons, and repeatable theme overlay.

The native icons are drawn by scripts/branding/make_icons.py; this copies them in."""

from pathlib import Path
import re
from typing import Dict, Union


ASSETS = Path(__file__).resolve().parent / "branding"
# The brand's own colours (the Coldwave logo kit's USAGE.md): the mark is ice on a dark
# ground and ink on a light one, in one colour, and never the theme's accent.
BRAND = {"ice": "#d3e5ee", "ink": "#0a0e13"}

# Coldwave Dusk, in the Coldwave kit's colours: ink grounds, cold greys, the kit's ice blue
# (#88c0d0) as the accent, and its tints for what is selected. Status colours keep their meaning.
DARK = {
    "--bg-app": "#10161d",
    "--bg-elev": "#151d26",
    "--bg-popup": "#1a232e",
    "--bg-frame": "#0a0e13",
    "--bg-island": "#10161d",
    "--bg-input": "#10161d",
    "--border": "#232c38",
    "--fg-strong": "#e5e9f0",
    "--fg-emphasis": "#e5e9f0",
    "--fg": "#e5e9f0",
    "--fg-muted": "#93a9b9",
    "--fg-faint": "#5f6c7a",
    "--accent": "#88c0d0",
    "--link": "#88c0d0",
    "--link-hover": "#b4d8e2",
    "--warning": "#d9b98a",
    "--success": "#7fd6a4",
    "--info": "#8fb7ff",
    # A selected row is a raised neutral surface, never a tint of the accent.
    "--bg-selected": "#1f2933",
    "--bg-selected-strong": "#1d3a45",
    "--bg-tab-selected": "#17303a",
    "--border-tab-selected": "#3f7182",
    "--bg-tree-selected": "#1f2933",
    "--bg-toolbar-selected": "#1d3a45",
    "--bg-toolbar-selected-hover": "#24495a",
    "--bg-editor-selection": "#23404d",
    "--bg-editor-selection-inactive": "#1a2c35",
    "--focus-ring-soft": "#3f7182",
    "--fg-on-accent": "#0a0e13",
    "--fg-button-primary": "#0a0e13",
    "--fg-stripe-selected-active": "#ffffff",
}

# Coldwave Dawn, in the Coldwave kit's colours: the kit's paper (#eef2f4) as the frame, cold
# greys, ink text, and a darker ice blue (#1f6378) as the accent, AA on the light grounds.
LIGHT = {
    "--bg-app": "#f7f9fa",
    "--bg-elev": "#eef2f4",
    "--bg-popup": "#f7f9fa",  # Popups hold body text, so they stay on the ground colour.
    "--bg-frame": "#eef2f4",
    "--bg-island": "#f7f9fa",
    "--bg-input": "#f7f9fa",
    "--border": "#d0d8de",  # The kit's --ln: the seams between panes are the kit's line.
    "--fg-strong": "#0a0e13",
    "--fg-emphasis": "#0a0e13",
    "--fg": "#0a0e13",
    "--fg-muted": "#56636f",
    "--fg-faint": "#9aa5af",
    "--accent": "#1f6378",
    "--link": "#1f6378",
    "--link-hover": "#154654",
    "--warning": "#8a6a34",
    "--success": "#2e7d53",
    "--info": "#2f62c4",
    # The upstream values below were chosen for a white ground; these keep the
    # contrast the theme tests require on the paper one.
    "--fg-subtle": "#626d77",
    "--danger": "#ba4a53",
    "--vcs-deleted": "#6b6f7d",
    "--vcs-conflict": "#db1b2d",
    "--syn-comment": "#868686",
    "--syn-annotation": "#9c860d",
    "--syn-inline-value": "#868686",
    "--fg-gutter": "#aaafbe",
    "--gutter-added": "#78bd7d",
    "--bg-selected": "#e1e8ed",
    "--bg-selected-strong": "#cfe3ea",
    "--bg-tab-selected": "#e2eff3",
    "--border-tab-selected": "#7fb0c0",
    "--bg-tree-selected": "#e1e8ed",
    "--bg-toolbar-selected": "#cfe3ea",
    "--bg-toolbar-selected-hover": "#bcd8e2",
    "--bg-editor-selection": "#cfe3ea",
    "--bg-editor-selection-inactive": "#e1ebef",
    "--focus-ring-soft": "#7fb0c0",
    "--bg-button-primary-hover": "var(--accent-hover)",
    "--fg-button-primary": "#ffffff",
}

# Display names of the two built-in themes; their ids stay "dark" and "light".
_THEME_NAMES = (("Islands Dark", "Coldwave Dusk"), ("Islands Light", "Coldwave Dawn"))
# The names an earlier run of this step wrote, before the Coldwave names: renamed the same way.
_OLD_THEME_NAMES = (("Coldwave Dusk", "Coldwave Dusk"), ("Coldwave Dawn", "Coldwave Dawn"))
# The default accent preset's name, and the labels it had before (upstream's, then ours).
ACCENT_NAME = "Coldwave Ice"
_OLD_ACCENT_NAMES = ("Red", "Cyan")
# The Coldwave names where a catalog translates them; elsewhere the English name shows.
TRANSLATED_NAMES = {
    "zh": {"Coldwave Dusk": "冷浪深色", "Coldwave Dawn": "冷浪浅色", ACCENT_NAME: "冷浪冰蓝"},
    "zh-TW": {"Coldwave Dusk": "冷浪深色", "Coldwave Dawn": "冷浪淺色", ACCENT_NAME: "冷浪冰藍"},
}
# The dark frame was 0x242424 upstream until v0.1.51 and is 0x26282c since; both become ours.
# The frames before the Coldwave colours (0x0d0f13, 0xe9e5de) become the kit's ink and paper too.
_FRAMES = (
    ("0x24, 0x24, 0x24", "0x0a, 0x0e, 0x13"),
    ("0x26, 0x28, 0x2c", "0x0a, 0x0e, 0x13"),
    ("0x0d, 0x0f, 0x13", "0x0a, 0x0e, 0x13"),
    ("0xe9, 0xea, 0xee", "0xee, 0xf2, 0xf4"),
    ("0xe9, 0xe5, 0xde", "0xee, 0xf2, 0xf4"),
)
# The accent before the Coldwave colours, written by earlier runs of this step: each rule below
# takes it as well as upstream's, so a checkout branded before is branded again.
_OLD_ACCENT = "#f2364b"
ACCENT = DARK["--accent"]


def _rgb(hex_colour: str) -> str:
    return "rgb(" + ", ".join(str(int(hex_colour[i : i + 2], 16)) for i in (1, 3, 5)) + ")"


def _rebrand(text: str, old: str, new: str) -> str:
    """Text an earlier run of this step wrote, as this one writes it."""
    return text.replace(old, new)


def _theme_names(path: str, text: str) -> str:
    """Rename the quoted labels (and catalog entries) of the two built-in themes."""
    catalog = path.startswith("src/platform/locales/text/")
    translated = TRANSLATED_NAMES.get(Path(path).stem, {}) if catalog else {}
    for old, new in _THEME_NAMES + _OLD_THEME_NAMES:
        if catalog:
            word = old.split()[0]

            def entry(m, old=old, new=new, word=word):
                value = new if m.group(1) == old else m.group(1).replace(word, "Coldwave")
                return '  "' + new + '": "' + translated.get(new, value) + '"'

            text = re.sub(r'(?m)^  "' + old + r'": "([^"]*)"', entry, text)
        else:
            text = text.replace('"' + old + '"', '"' + new + '"')
    if catalog and Path(path).stem in ("en", "zh") and '\n  "' + ACCENT_NAME + '": ' not in text:
        # The accent preset's name, beside the themes' (an entry at the end would meet every
        # other entry added there).
        value = translated.get(ACCENT_NAME, ACCENT_NAME)
        text = re.sub(r'(?m)^(  "Coldwave Dusk": "[^"]*",\n)', lambda m: m.group(1) + '  "' + ACCENT_NAME + '": "' + value + '",\n', text, count=1)
    if catalog:
        for name, value in translated.items():
            text = re.sub(r'(?m)^  "' + re.escape(name) + r'": "[^"]*"', '  "' + name + '": "' + value + '"', text)
    return text


def _tokens(text: str, selector: str, values: Dict[str, str]) -> str:
    pattern = re.compile(r"(?m)^" + re.escape(selector) + r" \{\n(.*?)^\}", re.S)
    match = pattern.search(text)
    if match is None:
        raise ValueError("Cannot locate theme block " + selector)
    block = match.group(1)
    if selector == ':root[data-theme="light"]':
        block = re.sub(r"(?m)^  --bg-button-primary: (?:var\(--accent\)|#[0-9a-f]{6});\n", "", block)
    for name, value in values.items():
        rule = re.compile(r"(?m)^(  " + re.escape(name) + r": )[^;]+;")
        block, count = rule.subn(lambda m: m.group(1) + value + ";", block)
        if count != 1:
            raise ValueError("Expected one " + name + " in " + selector)
    return text[:match.start(1)] + block + text[match.end(1):]


def _replace_setting(text: str, old: str, new: str, path: str) -> str:
    if text.count(old) == 1:
        return text.replace(old, new, 1)
    if old not in text and text.count(new) == 1:
        return text
    raise ValueError("Cannot locate the expected branding setting in " + path)


def _theme_reference(text: str) -> str:
    begin = "<!-- BEGIN GENERATED TOKEN REFERENCE: pnpm gen:theme-docs -->"
    end = "<!-- END GENERATED TOKEN REFERENCE -->"
    start, stop = text.find(begin), text.find(end)
    if start < 0 or stop < start:
        raise ValueError("Cannot locate the generated token reference in plugins/themes.md")
    reference = text[start:stop]
    for token in DARK.keys() | LIGHT.keys():
        row = re.compile(r"(?m)^\| `" + re.escape(token) + r"` \| `([^`]*)` \| `([^`]*)` \|$")
        reference, count = row.subn(
            lambda m: f"| `{token}` | `{DARK.get(token, m.group(1))}` | `{LIGHT.get(token, m.group(2))}` |",
            reference,
        )
        if count != 1:
            raise ValueError("Expected one reference row for " + token + " in plugins/themes.md")
    return text[:start] + reference + text[stop:]


def brand_visual(path: str, text: str) -> str:
    """Apply visual changes after the display-name replacement, preserving other themes."""
    if path.startswith("src/") and path.endswith((".ts", ".tsx", ".json")) or path == "e2e/themes.spec.ts":
        text = _theme_names(path, text)
    if path in {"plugins/themes.md", "scripts/theme/tokens.ts"}:
        for old, new in _THEME_NAMES + _OLD_THEME_NAMES:
            text = text.replace(old, new)
    if path in {"src-tauri/src/windows.rs", "src-tauri/src/theme_frame.rs"}:
        for old, new in _FRAMES:
            text = text.replace("Color(" + old + ", 0xff)", "Color(" + new + ", 0xff)")
    if path == "plugins/themes.md":
        text = _theme_reference(text)
    elif path == "e2e/themes.spec.ts":
        text = _rebrand(text, '"rgb(21, 23, 28)"', '"' + _rgb(DARK["--bg-app"]) + '"')
        text = _rebrand(text, '? "rgb(247, 244, 239)"', '? "' + _rgb(LIGHT["--bg-app"]) + '"')
        text = _replace_setting(text, '"rgb(25, 26, 28)"', '"' + _rgb(DARK["--bg-app"]) + '"', path)
        text = _replace_setting(
            text, '(label === "Coldwave Dawn"\n        ? "rgb(255, 255, 255)"',
            '(label === "Coldwave Dawn"\n        ? "' + _rgb(LIGHT["--bg-app"]) + '"', path,
        )
    elif path == "src/platform/colorScheme.test.ts":
        text = text.replace('foreground: "#8c8c8c"', 'foreground: "' + LIGHT["--syn-comment"] + '"')
    elif path == "src/workbench/theme.ts":
        text = _rebrand(text, 'export const DEFAULT_ACCENT = "' + _OLD_ACCENT + '";', 'export const DEFAULT_ACCENT = "' + ACCENT + '";')
        for old in _OLD_ACCENT_NAMES:
            text = _rebrand(text, '{ value: DEFAULT_ACCENT, label: "' + old + '" }', '{ value: DEFAULT_ACCENT, label: "' + ACCENT_NAME + '" }')
        for old, new in (
            ('export const DEFAULT_ACCENT = "#3871e1";', 'export const DEFAULT_ACCENT = "' + ACCENT + '";'),
            ('{ value: DEFAULT_ACCENT, label: "Blue" }', '{ value: DEFAULT_ACCENT, label: "' + ACCENT_NAME + '" }'),
            # The red that was the default before the Coldwave colours, as a profile saved it, is
            # the theme's own accent too: it shows as the ice blue, not as red.
            ('const THEME_ACCENTS = new Set([DEFAULT_ACCENT, "#8fa5d6"]);',
             'const THEME_ACCENTS = new Set([DEFAULT_ACCENT, "#8fa5d6", "' + _OLD_ACCENT + '"]);'),
            ('{ value: "#e08855", label: "Orange" }', '{ value: "#3871e1", label: "Blue" }'),
        ):
            text = _replace_setting(text, old, new, path)
        text = _rebrand(text, "/** Coldwave Red: the default preset uses each theme's own accent. */",
                        "/** Coldwave's ice blue: the default preset uses each theme's own accent. */")
        text = text.replace(
            "/** PyCharm's brand blue: the accent both Islands themes ship with. */",
            "/** Coldwave's ice blue: the default preset uses each theme's own accent. */",
        )
    elif path == "src/features/settings/model/schema.ts":
        text = _rebrand(text, 'appearance: { theme: "light", accent: "' + _OLD_ACCENT + '",', 'appearance: { theme: "light", accent: "' + ACCENT + '",')
        text = _replace_setting(text, 'appearance: { theme: "light", accent: "#3871e1",', 'appearance: { theme: "light", accent: "' + ACCENT + '",', path)
    elif path == "src/features/settings/__tests__/staging.test.ts":
        text = _rebrand(text, 'toMatchObject({ theme: "light", accent: "' + _OLD_ACCENT + '",', 'toMatchObject({ theme: "light", accent: "' + ACCENT + '",')
        text = _replace_setting(text, 'toMatchObject({ theme: "light", accent: "#3871e1",', 'toMatchObject({ theme: "light", accent: "' + ACCENT + '",', path)
    elif path == "crates/ide-core/src/settings.rs":
        text = _rebrand(text, 'accent: "' + _OLD_ACCENT + '".into(),', 'accent: "' + ACCENT + '".into(),')
        text = _replace_setting(text, 'accent: "#3871e1".into(),', 'accent: "' + ACCENT + '".into(),', path)
    elif path == "scripts/nightly-prepare.test.ts":
        old = '    expect(conf.bundle.createUpdaterArtifacts).toBe(true);\n  });'
        new = (
            '  });\n\n'
            '  it.each([true, false])("preserves the configured updater artifacts setting (%s)", (enabled) => {\n'
            '    const source = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));\n'
            '    source.bundle.createUpdaterArtifacts = enabled;\n'
            '    const nightly = JSON.parse(setNightlyIdentity(JSON.stringify(source)));\n'
            '    expect(nightly.bundle.createUpdaterArtifacts).toBe(enabled);\n'
            '  });'
        )
        text = _replace_setting(text, old, new, path)
    elif path == "src/styles/tokens.css":
        text = _tokens(text, ":root", DARK)
        text = _tokens(text, ':root[data-theme="light"]', LIGHT)
        for old in ("/* accent (PyCharm brand blue; the appearance setting can override it) */",
                    "/* Coldwave Red; the appearance setting can override it. */"):
            text = text.replace(old, "/* Coldwave's ice blue; the appearance setting can override it. */")
    elif path == "public/splash.css":
        for old in ("#3871e1", _OLD_ACCENT):
            text = text.replace("var(--accent, " + old + ")", "var(--accent, " + ACCENT + ")")
        for old in ("#26282c", "#0d0f13"):
            text = text.replace("var(--boot-frame, " + old + ")", "var(--boot-frame, " + DARK["--bg-frame"] + ")")
        for old in ("#e9eaee", "#e9e5de"):
            text = text.replace("var(--boot-frame, " + old + ")", "var(--boot-frame, " + LIGHT["--bg-frame"] + ")")
        text = text.replace("/* 15px Inter: 2048 units per em, the line box from ascender to descender. */\n", "")
        text = re.sub(
            r"\.splash-wordmark \{[^}]*\}",
            ".splash-wordmark {\n  width: 154px;\n  height: 32px;\n  color: var(--fg-strong, currentColor);\n}",
            text,
        )
    elif path == "index.html":
        text = _splash_markup(text)
    elif path.startswith("src-tauri/tauri") and path.endswith(".conf.json"):
        # The window's ground before the page draws: the kit's paper, as the light frame.
        text = text.replace('"backgroundColor": "#E9EAEE"', '"backgroundColor": "' + LIGHT["--bg-frame"].upper() + '"')
    elif path in {"src/features/welcome/WelcomeView.tsx", "src/features/vcs/clone.tsx"}:
        # The logo at 40 and 20 px: the kit's small cut, not the app icon's mid cut scaled down.
        text = text.replace('import logo from "../../../src-tauri/icons/128x128.png";',
                            'import logo from "../../../src-tauri/icons/source/coldwave-small.svg";')
    elif path == "src/workbench/Workbench.tsx":
        text = text.replace("icons/source/openidea-mark.svg", "icons/source/coldwave.svg")
    elif path == "README.md":
        header = (
            '<!-- coldwave-brand -->\n'
            '<p align="center">\n'
            '  <img src="public/coldwave-mark.svg" alt="" width="64" height="64">\n'
            '</p>\n'
            '<!-- /coldwave-brand -->'
        )
        if "<!-- coldwave-brand -->" in text:
            text = re.sub(r'<!-- coldwave-brand -->.*?<!-- /coldwave-brand -->', header, text, flags=re.S)
        else:
            text = header + "\n\n" + text

    return text


SPLASH_STYLE = "public/coldwave-splash.css"
# Each after upstream's own, with the same start as upstream's path (`/` or, since upstream's
# v0.1.53 serves the page from any folder, `./`): our stylesheet after splash.css, and our boot
# script after boot.js, so the splash is light or dark as the system is while the editor follows it.
_SPLASH_LINK = '<link rel="stylesheet" href="{}coldwave-splash.css" />'
_BOOT_SCRIPT = '<script src="{}coldwave-boot.js"></script>'
# Upstream's `.splash-bar` stays as it is: platform/splash.ts fills it before the splash leaves.
# The symbol in its mid cut (drawn for 33 to 95 px; the splash shows it at 84) and, under it,
# the wordmark with a plain O: beside the symbol the O is never cut a second time.
_SPLASH_BODY = (
    '<span class="splash-cut"></span>\n'
    '      <svg class="splash-mark" viewBox="0 0 512 512" aria-hidden="true">\n'
    '        <g transform="translate(15.32,15.32) scale(0.9402)">\n'
    '          <path\n'
    '            class="splash-arc-top"\n'
    '            d="M256,60 A196,196 0 0 1 450.3,230 L387.5,230 A134,134 0 0 0 256,122 L256,60 Z'
    ' M256,60 A196,196 0 0 0 61.7,230 L124.5,230 A134,134 0 0 1 256,122 L256,60 Z"\n'
    '          />\n'
    '          <path\n'
    '            class="splash-arc-bottom"\n'
    '            d="M450.3,282 A196,196 0 0 1 256,452 L256,452 L256,416 A160,160 0 0 0 413.9,282 Z'
    ' M61.7,282 A196,196 0 0 0 256,452 L256,452 L256,416 A160,160 0 0 1 98.1,282 Z"\n'
    '          />\n'
    '          <path class="splash-blade" d="M26,247 L486,247 L486,265 L26,265 Z" />\n'
    '        </g>\n'
    '      </svg>\n'
    '      <svg class="splash-word" viewBox="0 -2 716 104" role="img" aria-label="Coldwave">\n'
    '        <path\n'
    '          fill-rule="evenodd"\n'
    '          d="M82.5,16.2 A47,51.5 0 1 0 82.5,83.8 L70.2,82.5 A34,44.5 0 1 1 70.2,17.5 Z'
    ' M101.5,50 A48,51.5 0 1 1 197.5,50 A48,51.5 0 1 1 101.5,50 Z M114.5,50 A35,44.5 0 1 0 184.5,50 A35,44.5 0 1 0 114.5,50 Z'
    ' M221.5,0 L234.5,0 L234.5,92 L270.5,92 L273.5,100 L221.5,100 Z'
    ' M290.5,0 L320.5,0 A50,50 0 0 1 320.5,100 L290.5,100 Z M303.5,8 L320.5,8 A37,42 0 0 1 320.5,92 L303.5,92 Z'
    ' M386.5,0 L399,0 L423.5,73.1 L448.5,-1.5 L473.5,73.1 L498,0 L504.5,0 L470.5,101.5 L445.5,26.9 L420.5,101.5 Z'
    ' M541.5,-1.5 L575.5,100 L563,100 L538.5,26.9 L514,100 L507.5,100 Z'
    ' M578.5,0 L591,0 L615.5,73.1 L640,0 L646.5,0 L612.5,101.5 Z'
    ' M661.5,0 L712.5,0 L715.5,8 L674.5,8 L674.5,46 L704.5,46 L706.5,54 L674.5,54 L674.5,92 L712.5,92 L715.5,100 L661.5,100 Z"\n'
    '        />\n'
    '      </svg>\n'
    '      <div class="splash-bar" role="progressbar" aria-label="Loading"><i></i></div>\n'
    '      <div class="splash-foot">\n'
    '        <span class="splash-status" role="status"></span>\n'
    '        <span class="splash-version"></span>\n'
    '      </div>'
)


def _splash_markup(text: str) -> str:
    """Put the launch splash inside upstream's `#splash`, link its stylesheet after upstream's and our boot script after upstream's."""
    text = re.sub(
        r'(<div id="splash"[^>]*>)\s*.*?(\s*</div>\s*<script type="module")',
        lambda m: m.group(1) + "\n      " + _SPLASH_BODY + m.group(2),
        text, count=1, flags=re.S,
    )
    for ours, theirs in ((_SPLASH_LINK, r'<link rel="stylesheet" href="(\.?/)splash\.css" />'),
                         (_BOOT_SCRIPT, r'<script src="(\.?/)boot\.js"></script>')):
        found = re.search(r"([ \t]*)(" + theirs + ")", text)
        if found and ours.format(found.group(3)) not in text:
            line = found.group(1) + ours.format(found.group(3))
            text = text[:found.end()] + "\n" + line + text[found.end():]
    return text


def splash_style() -> str:
    """The splash stylesheet, with the palette's and the brand's colours where the template names them."""
    template = (ASSETS / "coldwave-splash.css").read_text(encoding="utf-8")
    palettes = {"dusk": DARK, "dawn": LIGHT}
    template = re.sub(r"@brand\(([a-z]+)\)", lambda m: BRAND[m.group(1)], template)
    return re.sub(r"@(dusk|dawn)\((--[a-z-]+)\)", lambda m: palettes[m.group(1)][m.group(2)], template)


def plan_visuals(root: Path) -> Dict[str, Union[str, bytes]]:
    """Copy canonical brand assets; do not need Node, an image library, or a build."""
    plan: Dict[str, Union[str, bytes]] = {}
    sources = {
        "public/coldwave-mark.svg": ASSETS / "coldwave-mark.svg",
        "public/coldwave-wordmark.svg": ASSETS / "coldwave-wordmark.svg",
        "public/coldwave-wordmark-dark.svg": ASSETS / "coldwave-wordmark-dark.svg",
        "src-tauri/icons/source/coldwave.svg": ASSETS / "coldwave-mark.svg",
        # The small cut on its tile, for the logo at 16 to 40 px (a dialog's title, Welcome).
        "src-tauri/icons/source/coldwave-small.svg": ASSETS / "coldwave-small.svg",
    }
    sources.update({"src-tauri/icons/" + p.name: p for p in sorted((ASSETS / "icons").iterdir())
                    if p.suffix in {".png", ".ico", ".icns", ".car"}})
    sources.update({"public/fonts/" + p.name: p for p in sorted((ASSETS / "fonts").iterdir()) if p.suffix == ".woff2"})
    for path, source in sources.items():
        if source.is_symlink() or not source.is_file():
            raise ValueError("Expected a regular brand asset: " + str(source))
        source.resolve().relative_to(ASSETS.resolve())
        destination = root / path
        destination.resolve().relative_to(root.resolve())
        for part in [destination, *destination.parents]:
            if part == root:
                break
            if part.is_symlink():
                raise ValueError("Branding cannot write through a symlink: " + str(part))
        data = source.read_bytes()
        if not destination.is_file() or destination.read_bytes() != data:
            plan[path] = data.decode("utf-8") if source.suffix == ".svg" else data
    style = splash_style()
    target = root / SPLASH_STYLE
    if not target.is_file() or target.read_text(encoding="utf-8") != style:
        plan[SPLASH_STYLE] = style
    return plan
