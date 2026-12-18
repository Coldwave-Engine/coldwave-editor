//! The engine's export of a game: `frost export web GAME.toml --out DIR` writes the folder a
//! static web host serves, `frost export desktop` a folder for this system with the player
//! and the game's files. The tool says what it wrote and how big it is; this crate chooses
//! the folder, runs it, hands its lines on and reads its count back.
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

use ide_core::{IdeError, IdeResult};

use crate::children::Children;
use crate::tool::{Ended, ToolRun, note, run_lines};
use crate::types::{EngineExportFile, EngineExportGroup, EngineExportTarget, EngineToolNote};

impl EngineExportTarget {
    /// The word the tool takes after `export`, and the name of the folder it goes to.
    pub fn word(self) -> &'static str {
        match self {
            Self::Web => "web",
            Self::Desktop => "desktop",
        }
    }
}

/// The folder inside a game that holds its exports. The engine's test passes over it: what
/// is in it is a copy of the game, not another one.
pub const EXPORTS: &str = "export";

/// What a folder may hold and still count as empty: the marks a file manager leaves.
const NOT_CONTENT: [&str; 3] = [".DS_Store", "Thumbs.db", "desktop.ini"];

/// Whether `folder` is missing or holds nothing of anyone's.
fn is_empty(folder: &Path) -> bool {
    match std::fs::read_dir(folder) {
        Ok(entries) => {
            entries.flatten().all(|entry| NOT_CONTENT.iter().any(|name| entry.file_name().to_str() == Some(*name)))
        }
        Err(_) => !folder.exists(),
    }
}

/// `path` as the system names it: the part of it that is there resolved, and the rest
/// (a folder not made yet) as given under it.
fn real(path: &Path) -> PathBuf {
    let mut rest = Vec::new();
    let mut at = path;
    loop {
        if let Ok(found) = std::fs::canonicalize(at) {
            return rest.iter().rev().fold(found, |path, name| path.join(name));
        }
        match (at.parent(), at.file_name()) {
            (Some(parent), Some(name)) => {
                rest.push(name.to_owned());
                at = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// Where an export of `project` for `target` goes when nobody chose: `export/web` or
/// `export/desktop` in the game's folder.
pub fn default_export_folder(project: &Path, target: EngineExportTarget) -> PathBuf {
    project.parent().unwrap_or(Path::new("")).join(EXPORTS).join(target.word())
}

/// Where the export of `project` goes when the person chose the folder `chosen`, and
/// whether that place already holds files.
///
/// An empty folder was made for the export and is used as it is. In any other, the export
/// gets a folder of its own, named after the game and what it is for (`pong-web`), so a
/// press on the Desktop does not spill a game's files over it. The tool writes over the
/// files it makes and leaves every other file where it is, so a folder that held files
/// before is said to have.
///
/// Inside the game only its `export` folder takes an export: anywhere else the copy's
/// project file would be taken for a second game by the engine's test.
pub fn export_folder(chosen: &Path, project: &Path, target: EngineExportTarget) -> IdeResult<(PathBuf, bool)> {
    let game = real(project.parent().unwrap_or(Path::new("")));
    let place = real(chosen);
    if place.starts_with(&game) && !place.starts_with(game.join(EXPORTS)) {
        return Err(IdeError::invalid(
            "Choose a folder outside the game, or its export folder. An export anywhere else in it would be taken for a second game.",
        ));
    }
    if is_empty(chosen) {
        return Ok((chosen.to_path_buf(), false));
    }
    // The game's own export folder holds one export of each kind, written over each time.
    if place == game.join(EXPORTS).join(target.word()) {
        return Ok((chosen.to_path_buf(), true));
    }
    let name = game.file_name().and_then(|name| name.to_str()).filter(|name| !name.is_empty()).unwrap_or("game");
    let out = chosen.join(format!("{name}-{}", target.word()));
    let held = !is_empty(&out);
    Ok((out, held))
}

/// What the person chose for an export, as the tool's flags.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ExportChoices {
    /// Players of another engine than the tool's own are taken instead of refused (`--any-engine`).
    pub any_engine: bool,
    /// The players are built here with only what the game uses (`--slim`).
    pub slim: bool,
    /// A recording kept in a file of its own goes along (`--recording`).
    pub recording: bool,
}

/// Runs the export of `project` into `out` to its end, with `choices`, handing each line the
/// tool prints to `on_line`. `run` ends it early from another thread.
#[allow(clippy::too_many_arguments)]
pub fn export(
    frost: &Path,
    project: &Path,
    target: EngineExportTarget,
    out: &Path,
    choices: ExportChoices,
    children: Option<&Arc<Children>>,
    run: &ToolRun,
    on_line: impl FnMut(String),
) -> IdeResult<Ended> {
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command).arg("export").arg(target.word()).arg(project).arg("--out").arg(out);
    for (chosen, flag) in
        [(choices.any_engine, "--any-engine"), (choices.slim, "--slim"), (choices.recording, "--recording")]
    {
        if chosen {
            command.arg(flag);
        }
    }
    // From r538 an export says its folder in one line unless asked for each file, which the
    // editor shows as the engine counted them.
    if crate::join::help_says(frost, |help| help.contains("--verbose")) {
        command.arg("--verbose");
    }
    if let Some(folder) = project.parent() {
        command.current_dir(folder);
    }
    run_lines(&mut command, children, run, on_line)
}

/// What an export's lines say: whether it exported, its counts, its warnings and its
/// refusal, and the player it wrote for this computer (inside `out`).
#[derive(Debug, Default, PartialEq)]
pub struct ExportSaid {
    pub exported: bool,
    pub groups: Vec<EngineExportGroup>,
    pub warnings: Vec<EngineToolNote>,
    pub refusal: Option<EngineToolNote>,
    pub player: Option<PathBuf>,
}

/// Reads the lines `frost export` printed, in the order they came.
pub fn read_export(lines: &[String], target: EngineExportTarget, out: &Path) -> ExportSaid {
    let mut said = ExportSaid::default();
    // Files are counted under the heading just before them. Any other line at the left (what
    // the game's files cost, which a newer engine prints after the download sizes) ends that.
    let mut counting = false;
    for line in lines {
        if let Some((warning, found)) = note(line, "export") {
            if warning {
                said.warnings.push(found);
            } else if said.refusal.is_none() {
                said.refusal = Some(found);
            }
            counting = false;
        } else if line.starts_with("exported ") {
            said.exported = true;
            counting = false;
        } else if let Some(group) = heading(line) {
            said.groups.push(group);
            counting = true;
        } else if !line.starts_with(' ') {
            counting = false;
        } else if counting
            && let Some(group) = said.groups.last_mut()
            && let Some(file) = file_line(line, group.gzip.is_some())
        {
            group.files.push(file);
        }
    }
    if target == EngineExportTarget::Desktop {
        // The player is the one file beside the game's folder.
        said.player = said
            .groups
            .first()
            .and_then(|group| group.files.iter().find(|file| !file.path.contains('/')))
            .map(|file| out.join(&file.path));
    }
    said
}

/// A number as the tool prints it, with a comma between each three digits.
fn grouped(text: &str) -> Option<u64> {
    let digits: String = text.chars().filter(|c| *c != ',').collect();
    (!digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit())).then(|| digits.parse().ok())?
}

/// A heading of the count: `the folder is N bytes:` or `WHO downloads N bytes, M with gzip:`.
fn heading(line: &str) -> Option<EngineExportGroup> {
    if line.starts_with(' ') {
        return None;
    }
    let said = line.strip_suffix(':')?;
    let (who, rest) = said
        .split_once(" downloads ")
        .or_else(|| said.split_once(" is "))
        .filter(|(_, rest)| rest.contains(" bytes"))?;
    let (bytes, rest) = rest.split_once(" bytes")?;
    let gzip = rest.strip_prefix(", ").and_then(|rest| rest.strip_suffix(" with gzip")).and_then(grouped);
    Some(EngineExportGroup {
        said: said.to_owned(),
        who: who.to_owned(),
        bytes: grouped(bytes)?,
        gzip,
        files: Vec::new(),
    })
}

/// A file under a heading: two spaces, its path, its size and, under a heading that
/// counts with gzip, its size with gzip. The path may hold spaces.
fn file_line(line: &str, with_gzip: bool) -> Option<EngineExportFile> {
    let rest = line.strip_prefix("  ")?.trim_end();
    let (head, last) = rest.rsplit_once(' ')?;
    let last = grouped(last)?;
    let (path, bytes, gzip) = if with_gzip {
        let (path, bytes) = head.trim_end().rsplit_once(' ')?;
        (path, grouped(bytes)?, Some(last))
    } else {
        (head, last, None)
    };
    let path = path.trim();
    (!path.is_empty()).then(|| EngineExportFile { path: path.to_owned(), bytes, gzip })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(dir: &Path) -> PathBuf {
        let folder = dir.join("pong");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("game.toml"), "scene = \"court.toml\"\n").unwrap();
        folder.join("game.toml")
    }

    fn lines(text: &str) -> Vec<String> {
        text.lines().map(str::to_owned).collect()
    }

    #[test]
    fn an_empty_folder_is_used_as_it_is_and_any_other_gets_a_folder_named_after_the_game() {
        let dir = tempfile::tempdir().unwrap();
        let project = game(dir.path());
        let made = dir.path().join("for-the-web");
        std::fs::create_dir_all(&made).unwrap();
        // What a file manager leaves in a folder it showed is not content.
        std::fs::write(made.join(".DS_Store"), "").unwrap();
        assert_eq!(export_folder(&made, &project, EngineExportTarget::Web).unwrap(), (made.clone(), false));
        // A folder that is not there yet is the engine's to make.
        let new = dir.path().join("new");
        assert_eq!(export_folder(&new, &project, EngineExportTarget::Desktop).unwrap(), (new, false));

        let desktop = dir.path().join("Desktop");
        std::fs::create_dir_all(&desktop).unwrap();
        std::fs::write(desktop.join("notes.txt"), "mine").unwrap();
        assert_eq!(
            export_folder(&desktop, &project, EngineExportTarget::Web).unwrap(),
            (desktop.join("pong-web"), false)
        );
        assert_eq!(
            export_folder(&desktop, &project, EngineExportTarget::Desktop).unwrap(),
            (desktop.join("pong-desktop"), false)
        );
        // An export made there before is written over, and said to be.
        std::fs::create_dir_all(desktop.join("pong-web")).unwrap();
        std::fs::write(desktop.join("pong-web/index.html"), "old").unwrap();
        assert_eq!(
            export_folder(&desktop, &project, EngineExportTarget::Web).unwrap(),
            (desktop.join("pong-web"), true)
        );
    }

    #[test]
    fn inside_the_game_only_its_export_folder_takes_an_export() {
        let dir = tempfile::tempdir().unwrap();
        let project = game(dir.path());
        let folder = project.parent().unwrap();
        for inside in [folder.to_path_buf(), folder.join("build"), folder.join("a/b")] {
            let refused = export_folder(&inside, &project, EngineExportTarget::Web).unwrap_err();
            assert!(refused.message.starts_with("Choose a folder outside the game"), "{}", refused.message);
        }
        // The game's own export folder, as nobody chose: written over each time, and said to be.
        let web = default_export_folder(&project, EngineExportTarget::Web);
        assert_eq!(web, folder.join("export/web"));
        assert_eq!(export_folder(&web, &project, EngineExportTarget::Web).unwrap(), (web.clone(), false));
        std::fs::create_dir_all(&web).unwrap();
        std::fs::write(web.join("index.html"), "old").unwrap();
        assert_eq!(export_folder(&web, &project, EngineExportTarget::Web).unwrap(), (web, true));
        // The folder the game is in holds the game, so the export gets its own beside it.
        assert_eq!(
            export_folder(dir.path(), &project, EngineExportTarget::Web).unwrap(),
            (dir.path().join("pong-web"), false)
        );
        // A name that only begins like the game's folder is another folder.
        let beside = dir.path().join("pong-builds");
        assert_eq!(export_folder(&beside, &project, EngineExportTarget::Web).unwrap(), (beside, false));
    }

    #[test]
    fn an_export_for_the_web_is_read_as_what_each_browser_downloads() {
        // As r59 printed it, on both of its streams.
        let said = read_export(
            &lines(
                "using the gpu player that came with frost, in /frost/players: nothing is built
exported /games/pong/game.toml to /games/pong/export/web
a browser with WebGPU downloads 1,897,756 bytes, 799,128 with gzip:
  index.html                    19,060       6,190
  gpu/frost_player.wasm      1,838,240     778,836
  game/sounds/hit 2.wav            705         307
a browser without it (WebGL2) downloads 3,966,114 bytes, 1,532,833 with gzip:
  index.html                    19,060       6,190
  gl/frost_player.wasm       3,894,195   1,509,423",
            ),
            EngineExportTarget::Web,
            Path::new("/games/pong/export/web"),
        );
        assert!(said.exported && said.refusal.is_none() && said.warnings.is_empty() && said.player.is_none());
        assert_eq!(said.groups.len(), 2);
        let gpu = &said.groups[0];
        assert_eq!(gpu.said, "a browser with WebGPU downloads 1,897,756 bytes, 799,128 with gzip");
        assert_eq!((gpu.who.as_str(), gpu.bytes, gpu.gzip), ("a browser with WebGPU", 1_897_756, Some(799_128)));
        assert_eq!(
            gpu.files[2],
            EngineExportFile { path: "game/sounds/hit 2.wav".into(), bytes: 705, gzip: Some(307) }
        );
        assert_eq!(said.groups[1].who, "a browser without it (WebGL2)");
        assert_eq!(said.groups[1].files.len(), 2);
    }

    #[test]
    fn an_export_for_this_computer_is_read_with_its_player_and_its_warnings() {
        let out = Path::new("/out");
        let said = read_export(
            &lines(
                "using the desktop player that came with frost, in /frost/players: nothing is built
frost export: warning: W0452: the game saves and its project file gives no `id`, so the exported game keeps its saves under \"platformer\".
exported platformer/game.toml to /out
the folder is 3,999,831 bytes:
  platformer                 3,979,584
  game/game.toml                 3,023
  game/level 2.toml              1,014",
            ),
            EngineExportTarget::Desktop,
            out,
        );
        assert!(said.exported);
        assert_eq!(said.player, Some(out.join("platformer")));
        assert_eq!(said.groups[0].who, "the folder");
        assert_eq!(
            said.groups[0].files[2],
            EngineExportFile { path: "game/level 2.toml".into(), bytes: 1014, gzip: None }
        );
        assert_eq!((said.groups[0].bytes, said.groups[0].gzip), (3_999_831, None));
        assert_eq!(said.warnings[0].code.as_deref(), Some("W0452"));
        assert!(said.warnings[0].message.starts_with("the game saves and its project file gives no `id`"));
    }

    #[test]
    fn what_the_game_costs_after_the_sizes_is_not_counted_as_files_the_export_wrote() {
        // r80 prints `frost check --costs`'s report after the download sizes.
        let said = read_export(
            &lines(
                "exported game.toml to /out
a browser with WebGPU downloads 2,124,389 bytes, 898,350 with gzip:
  index.html                    20,090       6,488
the game's files are 245,834 bytes, 104,526 with gzip:
  sounds      7 files     184,857      78,408
the 5 largest with gzip:
  sounds/theme.wav             160,396      66,342
what could be smaller (estimates; nothing was changed):
  art/hero.png: the same pixels written with a palette are 320 bytes, not 378",
            ),
            EngineExportTarget::Web,
            Path::new("/out"),
        );
        assert_eq!(said.groups.len(), 1);
        assert_eq!(
            said.groups[0].files,
            [EngineExportFile { path: "index.html".into(), bytes: 20_090, gzip: Some(6_488) }]
        );
    }

    #[test]
    fn a_refusal_is_the_first_error_the_tool_gave() {
        let said = read_export(
            &lines(
                "frost export: E0517: this `frost` was built from the engine at commit 0502bda95149, and the checkout it builds players from (/e) is now at commit 1b20caf90326. `--any-engine` exports all the same.",
            ),
            EngineExportTarget::Web,
            Path::new("/out"),
        );
        assert!(!said.exported && said.groups.is_empty());
        let refusal = said.refusal.unwrap();
        assert_eq!(refusal.code.as_deref(), Some("E0517"));
        assert!(refusal.message.starts_with("this `frost` was built from the engine at commit 0502bda95149"));
    }

    /// The editor's end-to-end tests replay what r59 printed for a template, and what this
    /// door made of it: here the door is held to having made exactly that.
    #[test]
    fn the_recorded_runs_the_editors_tests_replay_are_read_as_recorded() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../../e2e/fixtures/studio/export.json")).unwrap();
        let lines =
            |case: &serde_json::Value| -> Vec<String> { serde_json::from_value(case["lines"].clone()).unwrap() };
        for (name, target) in [
            ("web", EngineExportTarget::Web),
            ("desktop", EngineExportTarget::Desktop),
            ("refused", EngineExportTarget::Desktop),
        ] {
            let case = &fixture[name];
            let out = PathBuf::from(case["folder"].as_str().unwrap());
            let said = read_export(&lines(case), target, &out);
            let result = &case["result"];
            assert_eq!(serde_json::to_value(&said.groups).unwrap(), result["groups"], "{name}");
            assert_eq!(serde_json::to_value(&said.warnings).unwrap(), result["warnings"], "{name}");
            assert_eq!(serde_json::to_value(&said.refusal).unwrap(), result["end"]["refusal"], "{name}");
            assert_eq!(said.exported, result["exported"], "{name}");
            assert_eq!(
                said.player.map(|player| player.to_string_lossy().into_owned()),
                result["player"].as_str().map(str::to_owned)
            );
        }
        // And the game's own test, as `frost test .` printed it in the game's folder.
        let test = &fixture["test"];
        let tested = crate::read_test(&lines(test).join("\n"), Path::new("/dev/acme-api"), "game.toml").unwrap();
        assert_eq!(serde_json::to_value(&tested).unwrap(), test["result"]);
    }

    #[cfg(unix)]
    #[test]
    fn the_tool_is_asked_for_the_export_in_the_games_folder_and_its_lines_are_handed_on() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let project = game(dir.path());
        // A stand-in that says what it was asked and where it ran.
        let tool = dir.path().join("frost");
        std::fs::write(&tool, "#!/bin/sh\necho \"$@\"\npwd -P\necho 'frost export: E0301 a problem' 1>&2\nexit 2\n")
            .unwrap();
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        let out = dir.path().join("out");
        let mut said = Vec::new();
        let choices = ExportChoices { any_engine: true, slim: false, recording: true };
        let ended =
            export(&tool, &project, EngineExportTarget::Desktop, &out, choices, None, &ToolRun::default(), |line| {
                said.push(line)
            })
            .unwrap();
        assert_eq!(ended.code, Some(2));
        assert!(!ended.ok());
        said.sort();
        let folder = std::fs::canonicalize(project.parent().unwrap()).unwrap();
        assert_eq!(
            said,
            [
                folder.to_string_lossy().into_owned(),
                format!("export desktop {} --out {} --any-engine --recording", project.display(), out.display()),
                "frost export: E0301 a problem".to_owned(),
            ]
        );
    }
}
