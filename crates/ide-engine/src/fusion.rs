//! What Fusion, the engine's own C# compiler, makes of a game's scripts marked `[FusionCompile]`:
//! `frost fusion inspect --json GAME.toml`. The scripts it compiles into one module, the module's
//! size, and each loop over a part's rows or an array: four rows at a time, or one with the first
//! thing in the way, in the engine's words. A game with a line Fusion refuses (CW100) has no
//! module: its refusals are the check's to say (`game.check`), at their lines. And which way an
//! export takes each script, as `frost check --json` says it (`routes`, from engines after r488).
use std::path::Path;
use std::process::{Command, Stdio};

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;

/// Fusion's module of a game, as its inspector says it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFusion {
    /// The scripts it compiles, absolute, in the project's order: those with a marked class.
    pub scripts: Vec<String>,
    /// The module's size in bytes.
    pub module_bytes: u64,
    pub loops: Vec<EngineFusionLoop>,
}

/// One loop of a script's own file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFusionLoop {
    /// The script, absolute.
    pub file: String,
    /// From 0.
    pub line: u32,
    /// The function it is compiled in (a method folded into another is said under that one).
    pub method: String,
    /// It runs four rows at a time.
    pub wide: bool,
    /// Its vectors are written by hand.
    pub by_hand: bool,
    /// Why it runs one row at a time: the first thing in the way.
    pub why: Option<String>,
}

/// Fusion's word on a game: its module, and each script's way on export.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFusionSaid {
    pub module: Option<EngineFusion>,
    /// Empty from an engine that does not say (r488 and before), or for a game that does not load.
    pub routes: Vec<EngineFusionRoute>,
}

/// Which way an export with nothing more said takes a C# script, and why.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFusionRoute {
    /// The script, absolute.
    pub file: String,
    /// `"fusion"` (Fusion's code), `"whole"` (Fusion compiles all of it, and .NET's by default), or `"dotnet"`.
    pub way: String,
    /// Fusion compiles all of it.
    pub whole: bool,
    /// The first method Fusion does not compile, in the engine's words.
    pub why: Option<String>,
    /// The engine's line for it.
    pub said: String,
}

/// Fusion's module and the routes of the game in `project`.
pub fn fusion_said(frost: &Path, project: &Path) -> IdeResult<EngineFusionSaid> {
    let module = fusion_inspect(frost, project)?;
    let folder = project.parent().unwrap_or(Path::new(""));
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command)
        .args(["check", "--json"])
        .arg(project)
        .current_dir(folder)
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let routes = command
        .output()
        .map(|output| read_routes(&String::from_utf8_lossy(&output.stdout), folder))
        .unwrap_or_default();
    Ok(EngineFusionSaid { module, routes })
}

/// The check's `routes` in what the tool printed; none from an engine that does not say them.
pub fn read_routes(printed: &str, folder: &Path) -> Vec<EngineFusionRoute> {
    let Some(got) = printed.lines().rev().find_map(|line| {
        let got: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
        got["problems"].is_array().then_some(got)
    }) else {
        return Vec::new();
    };
    got["routes"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|route| {
            Some(EngineFusionRoute {
                file: folder.join(route["script"].as_str()?).to_string_lossy().into_owned(),
                way: route["way"].as_str()?.to_owned(),
                whole: route["whole"].as_bool().unwrap_or(false),
                why: route["why"].as_str().map(str::to_owned),
                said: route["said"].as_str().unwrap_or_default().to_owned(),
            })
        })
        .collect()
}

/// Runs `frost fusion inspect --json` on `project` (its `game.toml`). `None` when the engine has no
/// module to say: a line is refused, the game has no script marked, or the engine is one without
/// C# or from before the inspector.
pub fn fusion_inspect(frost: &Path, project: &Path) -> IdeResult<Option<EngineFusion>> {
    let folder = project.parent().unwrap_or(Path::new(""));
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command)
        .args(["fusion", "inspect", "--json"])
        .arg(project)
        .current_dir(folder)
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = command
        .output()
        .map_err(|e| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display())))?;
    Ok(read_fusion(&String::from_utf8_lossy(&output.stdout), folder))
}

/// The inspector's answer in what the tool printed: its last line that is a JSON object with
/// `scripts`. Files made absolute under `folder`, lines from 0.
pub fn read_fusion(printed: &str, folder: &Path) -> Option<EngineFusion> {
    let got = printed.lines().rev().find_map(|line| {
        let got: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
        got["scripts"].is_array().then_some(got)
    })?;
    let file = |name: &str| folder.join(name).to_string_lossy().into_owned();
    let scripts = got["scripts"].as_array()?.iter().filter_map(|s| s.as_str()).map(file).collect();
    Some(EngineFusion {
        scripts,
        module_bytes: got["module_bytes"].as_u64().unwrap_or(0),
        loops: loops_of(&got, folder),
    })
}

/// The inspector's `loops`, files absolute under `folder`, lines from 0.
pub(crate) fn loops_of(got: &serde_json::Value, folder: &Path) -> Vec<EngineFusionLoop> {
    got["loops"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|one| {
            Some(EngineFusionLoop {
                file: folder.join(one["script"].as_str()?).to_string_lossy().into_owned(),
                line: one["line"].as_u64()?.saturating_sub(1) as u32,
                method: one["method"].as_str().unwrap_or_default().to_owned(),
                wide: one["rows_at_a_time"].as_u64() == Some(4),
                by_hand: one["by_hand"].as_bool().unwrap_or(false),
                why: one["why"].as_str().map(str::to_owned),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_inspector_says_the_module_and_each_loop_with_absolute_files_and_lines_from_0() {
        // As the engine's r488 printed it for a game of two marked scripts.
        let printed = r#"{"asks_the_engine":true,"fast_math":false,"loops":[{"line":32,"method":"main_step","rows_at_a_time":1,"script":"main.cs","why":"`thing` is a struct, an object or an array, which has no lanes"},{"by_hand":true,"line":9,"method":"sums_step","rows_at_a_time":4,"script":"sums.cs","why":null}],"module_bytes":5046,"scripts":["main.cs","count.cs"]}"#;
        let got = read_fusion(printed, Path::new("/games/motes")).expect("a module");
        assert_eq!(got.scripts, ["/games/motes/main.cs", "/games/motes/count.cs"]);
        assert_eq!(got.module_bytes, 5046);
        assert_eq!(got.loops[0].file, "/games/motes/main.cs");
        assert_eq!((got.loops[0].line, got.loops[0].wide), (31, false));
        assert!(got.loops[0].why.as_deref().is_some_and(|why| why.contains("no lanes")));
        assert_eq!((got.loops[1].line, got.loops[1].wide, got.loops[1].by_hand), (8, true, true));
        assert_eq!(got.loops[1].why, None);
    }

    #[test]
    fn the_check_says_each_script_s_way_and_an_older_engine_none() {
        let printed = r#"{"errors":0,"problems":[],"routes":[{"script":"main.cs","way":"whole","whole":true,"why":null,"said":"whole: Fusion compiles all of it"},{"script":"judge.cs","way":"dotnet","whole":false,"why":"3 of 4 methods compile","said":".NET's: Fusion does not compile all of it: 3 of 4 methods compile"}],"warnings":0}"#;
        let got = read_routes(printed, Path::new("/g"));
        assert_eq!(got.len(), 2);
        assert_eq!((got[0].file.as_str(), got[0].way.as_str(), got[0].whole), ("/g/main.cs", "whole", true));
        assert_eq!(got[1].why.as_deref(), Some("3 of 4 methods compile"));
        assert!(read_routes(r#"{"errors":0,"problems":[],"warnings":0}"#, Path::new("/g")).is_empty());
    }

    #[test]
    fn a_refused_line_or_an_older_engine_has_no_module() {
        // A refusal is written to standard error and the tool ends with 2: nothing on standard output.
        assert_eq!(read_fusion("", Path::new("/g")), None);
        assert_eq!(read_fusion("Usage: frost <command>\n", Path::new("/g")), None);
        assert_eq!(read_fusion(r#"{"problems":[]}"#, Path::new("/g")), None);
    }
}
