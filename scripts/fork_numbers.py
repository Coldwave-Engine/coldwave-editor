"""Numbers and defaults of upstream's that Coldwave writes otherwise, through the branding step
after its visual step (which writes the theme into some of the same files): each file, with
upstream's text and ours."""

# Coldwave opens on its landing (the game you left, with Continue), not straight into the last
# project: "Reopen projects on startup" is off until the person turns it on. The default is
# written in the three places upstream keeps it: the host's settings, the settings page's
# model, and the welcome screen's own preference for when there are no settings.
OPENS_ON_THE_LANDING = {
    "crates/ide-core/src/settings.rs": (
        ("        Self {\n            reopen_last_project: true,\n", "        Self {\n            reopen_last_project: false,\n"),
    ),
    "src/features/settings/model/schema.ts": (
        ("  general: {\n    reopenLastProject: true,\n", "  general: {\n    reopenLastProject: false,\n"),
    ),
    # Read where the store starts and where tests reset it.
    "src/features/welcome/session.ts": (
        ('reopenPref: read(PREF_KEY) !== "false"', 'reopenPref: read(PREF_KEY) === "true"'),
    ),
}

# The editor follows the system's light or dark mode until the person picks a theme: "Sync
# with OS" is on in a fresh profile, with upstream's preferred light and dark themes. The app
# reads the host's settings, which carry every field, so the host's default is the one written;
# the page's own default stays upstream's for the browser runs, whose tests pick themes by hand.
# Picking a theme in Settings turns syncing off, as upstream does.
FOLLOWS_THE_OS = {
    "crates/ide-core/src/settings.rs": (
        ('            locale: "en".into(),\n            sync_with_os: false,\n',
         '            locale: "en".into(),\n            sync_with_os: true,\n'),
    ),
    # Upstream's tests of the native frame's colour pick a theme by hand, as a profile that turned
    # syncing off has it; they start from that rather than from the default, which now syncs.
    "src-tauri/src/windows.rs": (
        ("        let mut a = AppearanceSettings::default();\n        assert_eq!(frame_color(&a, true), Color(0xee, 0xf2, 0xf4, 0xff));\n",
         "        let mut a = AppearanceSettings { sync_with_os: false, ..Default::default() };\n        assert_eq!(frame_color(&a, true), Color(0xee, 0xf2, 0xf4, 0xff));\n"),
        ("            let mut a = AppearanceSettings { theme: id.into(), ..Default::default() };\n",
         "            let mut a = AppearanceSettings { theme: id.into(), sync_with_os: false, ..Default::default() };\n"),
    ),
}


# The code is drawn 12 on 18, as the code frame draws it (src/features/studio/CodeText.css), in a
# fresh profile: the editor's own settings put their size on every editor, after the kit's look,
# so the host's default is the one written. A size the person set in Settings is in their
# settings file and still wins; the page's own default stays upstream's for the browser runs,
# as FOLLOWS_THE_OS's does. Upstream's tests of a field left out and of a broken file read the
# default it now has.
CODE_LOOK = {
    "crates/ide-core/src/settings.rs": (
        ("            font_size: 13.0,\n            line_height: 22.0,\n", "            font_size: 12.0,\n            line_height: 18.0,\n"),
        ("        assert_eq!(s.editor.font_size, 13.0);\n", "        assert_eq!(s.editor.font_size, 12.0);\n"),
    ),
    # Upstream's test of a broken settings file, which falls back to the default.
    "crates/ide-workspace/src/settings.rs": (
        ("        assert_eq!(store.reload().editor.font_size, 13.0);\n", "        assert_eq!(store.reload().editor.font_size, 12.0);\n"),
    ),
}


def _merged(*tables: dict) -> dict:
    """One file's rules from several tables, in order (two tables may name the same file)."""
    out: dict = {}
    for table in tables:
        for relative, rules in table.items():
            out[relative] = out.get(relative, ()) + rules
    return out


# Numbers of upstream's that Coldwave's frames set otherwise, written after the visual step
# (which writes the theme into some of the same files): each file, with upstream's text and ours.
# The window's bar is 37 in all in every window (36 of bar and its 1 px line at the foot), as
# the frames draw it: the page's token, the height the native window buttons are centred on
# before the page draws, and that function's test.
FRAME_NUMBERS = _merged(OPENS_ON_THE_LANDING, FOLLOWS_THE_OS, CODE_LOOK, {
    "src/styles/tokens.css": (
        ("  --h-titlebar: 40px;\n", "  --h-titlebar: 37px;\n"),
    ),
    "src-tauri/src/windows.rs": (
        ("    const HEIGHT: f64 = 40.0;\n", "    const HEIGHT: f64 = 37.0;\n"),
        ("assert_eq!(initial_titlebar_height(&a, true), 40.0);", "assert_eq!(initial_titlebar_height(&a, true), 37.0);"),
    ),
})


def frame_numbers(relative: str, text: str) -> str:
    for theirs, ours in FRAME_NUMBERS[relative]:
        text = text.replace(theirs, ours)
    return text
