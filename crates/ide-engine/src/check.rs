//! The engine's check of a game that is not running: `frost check --json GAME.toml`. A game
//! the engine refuses to start has no server to ask, and this is what says where the fault is.
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use ide_core::{IdeError, IdeResult};

use crate::types::{EngineCheck, EngineCosts, EngineNames, EngineProblem, EngineReference, EngineSceneNames};

/// Runs `frost check` on `project` (its `game.toml`). Files are made absolute and lines
/// 0-based, as [`crate::Session::check`] gives them.
pub fn check_files(frost: &Path, project: &Path) -> IdeResult<EngineCheck> {
    let folder = project.parent().unwrap_or(Path::new(""));
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command)
        .arg("check")
        .arg("--json")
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
    read_check(&String::from_utf8_lossy(&output.stdout), folder).ok_or_else(|| {
        let said = String::from_utf8_lossy(&output.stderr);
        IdeError::unavailable(format!(
            "The engine tool did not answer the check. It needs to be a newer one. {}",
            last_words(&said)
        ))
    })
}

/// What the game's files cost a download, as the engine counts them (`frost check --costs
/// --json GAME.toml`). `None` when the engine does not count them (one from before
/// `--costs`, which refuses the option) or the game does not load (the check line then has no
/// `costs`).
pub fn costs(frost: &Path, project: &Path) -> IdeResult<Option<EngineCosts>> {
    let folder = project.parent().unwrap_or(Path::new(""));
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command)
        .args(["check", "--costs", "--json"])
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
    Ok(read_costs(&String::from_utf8_lossy(&output.stdout)))
}

/// The `costs` of the check line in what the tool printed, when it has them.
pub fn read_costs(printed: &str) -> Option<EngineCosts> {
    printed.lines().rev().find_map(|line| {
        let got: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
        let mut costs = got.get("costs")?.clone();
        // The engine names the saving's bytes `hint_bytes`; the editor's names are camel case.
        for file in costs["files"].as_array_mut().into_iter().flatten() {
            if let Some(object) = file.as_object_mut()
                && let Some(bytes) = object.remove("hint_bytes")
            {
                object.insert("hintBytes".into(), bytes);
            }
        }
        let took = got["took_ms"].as_u64().and_then(|ms| u32::try_from(ms).ok());
        serde_json::from_value(costs).ok().map(|costs| EngineCosts { took_ms: took, ..costs })
    })
}

/// The check as the engine gives it (`frost check --json`, `game.check`, and the last line a
/// failed start writes): files made absolute under `folder`, lines 0-based.
/// The solution the engine wrote for each game folder with a C# script, as its last check said
/// (`csharp.solution`): what a C# language server is started on. The engine writes it in its
/// own cache, beside the project it compiles the scripts with; an editor writes neither.
static CSHARP_SOLUTIONS: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<PathBuf, PathBuf>>> =
    std::sync::LazyLock::new(Default::default);

/// The C# solution of the game in `folder`, as the engine's last check of it named one.
pub fn csharp_solution(folder: &Path) -> Option<PathBuf> {
    CSHARP_SOLUTIONS.lock().ok()?.get(folder).cloned()
}

pub fn check_from(got: &serde_json::Value, folder: &Path) -> EngineCheck {
    if let Some(solution) = got["csharp"]["solution"].as_str()
        && let Ok(mut known) = CSHARP_SOLUTIONS.lock()
    {
        known.insert(folder.to_path_buf(), PathBuf::from(solution));
    }
    let text = |value: &serde_json::Value| value.as_str().unwrap_or_default().to_owned();
    let problems: Vec<EngineProblem> = got["problems"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .map(|problem| EngineProblem {
            file: problem["file"].as_str().map(|file| folder.join(file).to_string_lossy().into_owned()),
            line: problem["line"].as_u64().map(|line| line.saturating_sub(1) as u32),
            message: text(&problem["message"]),
            code: problem["code"].as_str().map(str::to_owned),
            error: problem["severity"] != "warning",
            entity: problem["entity"].as_str().map(str::to_owned),
            nil: None,
        })
        .collect();
    let warnings = problems.iter().filter(|p| !p.error).count() as u32;
    EngineCheck {
        errors: got["errors"].as_u64().map_or(problems.len() as u32 - warnings, |n| n as u32),
        warnings: got["warnings"].as_u64().map_or(warnings, |n| n as u32),
        problems,
    }
}

/// The check in what the tool printed: the last line that is a JSON object with problems.
pub fn read_check(printed: &str, folder: &Path) -> Option<EngineCheck> {
    printed.lines().rev().find_map(|line| {
        let got: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
        got["problems"].is_array().then(|| check_from(&got, folder))
    })
}

/// What the tool said in words: its output without the line that is for programs.
pub fn last_words(printed: &str) -> String {
    let lines: Vec<&str> = printed
        .lines()
        .filter(|line| {
            !(line.trim_start().starts_with('{') && serde_json::from_str::<serde_json::Value>(line.trim()).is_ok())
        })
        .collect();
    lines.join("\n").trim().to_owned()
}

/// The script API of the game at `project` as the tool writes it: the type definitions
/// (`frost reference --types GAME.toml`) and the whole reference page (`frost reference --all`;
/// before r274 the plain `frost reference` printed it whole, and refuses `--all`, so that is
/// asked when `--all` is refused: from r274 on the plain command prints only a small core
/// and index). The tool writes no types for a game it cannot load (a script with a syntax error), so then the
/// types are the engine's alone. An engine that cannot write those either is an error.
pub fn reference(frost: &Path, project: &Path) -> IdeResult<EngineReference> {
    let folder = project.parent().unwrap_or(Path::new(""));
    let said = |args: &[&std::ffi::OsStr]| -> IdeResult<String> {
        let mut command = Command::new(frost);
        crate::children::limit_env(&mut command).args(args).current_dir(folder).stdin(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let output = command
            .output()
            .map_err(|e| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display())))?;
        if !output.status.success() {
            return Err(IdeError::unavailable(format!(
                "The engine tool did not write its reference. {}",
                last_words(&String::from_utf8_lossy(&output.stderr))
            )));
        }
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    };
    let of_game = said(&["reference".as_ref(), "--types".as_ref(), project.as_os_str()]);
    let game = of_game.is_ok();
    let types = of_game.or_else(|_| said(&["reference".as_ref(), "--types".as_ref()]))?;
    let text =
        said(&["reference".as_ref(), "--all".as_ref()]).or_else(|_| said(&["reference".as_ref()])).unwrap_or_default();
    Ok(EngineReference { types, text, game, names: names(project) })
}

/// The names the project file and its scenes declare. A file that cannot be read gives none.
fn names(project: &Path) -> EngineNames {
    let folder = project.parent().unwrap_or(Path::new(""));
    let read = |file: &Path| -> toml::Table {
        std::fs::read_to_string(file).ok().and_then(|text| toml::from_str(&text).ok()).unwrap_or_default()
    };
    let game = read(project);
    let entities = |file: &str| -> Vec<String> {
        let (included, own) = scene_names(&folder.join(file));
        let mut names: Vec<String> = included.iter().flat_map(|file| scene_names(&folder.join(file)).1).collect();
        names.extend(own);
        names
    };
    let mut files: Vec<String> =
        game.get("scene").and_then(toml::Value::as_str).map(str::to_owned).into_iter().collect();
    for file in texts(game.get("scenes")) {
        if !files.contains(&file) {
            files.push(file);
        }
    }
    EngineNames {
        actions: texts(game.get("input").and_then(|input| input.get("actions"))),
        sounds: texts(game.get("sounds")),
        libraries: texts(game.get("libraries")),
        scenes: files.into_iter().map(|file| EngineSceneNames { entities: entities(&file), file }).collect(),
    }
}

/// The words of a list of words; anything else gives none.
fn texts(value: Option<&toml::Value>) -> Vec<String> {
    let items = value.and_then(toml::Value::as_array).into_iter().flatten();
    items.filter_map(|item| item.as_str().map(str::to_owned)).collect()
}

/// The scenes `include`s and the things a scene file declares, read by its lines and never parsed
/// whole: a scene of 100,000 things is 13 MB of text, and a tree of it took 789 MB for a second, to
/// be read for its names alone. Its root (the text before its first table) is parsed for `include`
/// and any thing written there inline; after it each table's header, parsed alone, names its
/// thing (`[a.b]` is `a`'s), except a list of tables (`[[a]]`). A header is a line that starts
/// with `[` outside a text of several lines and outside a value's list still open. Sorted, as the
/// parsed table had them.
fn scene_names(file: &Path) -> (Vec<String>, Vec<String>) {
    let Ok(text) = std::fs::read_to_string(file) else { return Default::default() };
    let lines: Vec<&str> = text.split('\n').collect();
    let long = crate::tweak::in_long_text(&lines);
    let mut open = 0usize;
    let mut heads = Vec::new();
    for (at, line) in lines.iter().enumerate() {
        if long[at] {
            continue;
        }
        if open == 0 && line.trim_start().starts_with('[') {
            heads.push(at);
        } else {
            open = depth_after(line, open);
        }
    }
    let first = heads.first().copied().unwrap_or(lines.len());
    let root: toml::Table = toml::from_str(&lines[..first].join("\n")).unwrap_or_default();
    let mut things: BTreeSet<String> = root.iter().filter(|(_, v)| v.is_table()).map(|(k, _)| k.clone()).collect();
    let mut lists = BTreeSet::new();
    for at in heads {
        let Ok(head) = toml::from_str::<toml::Table>(lines[at]) else { continue };
        if let Some((name, value)) = head.into_iter().next() {
            if value.is_array() {
                lists.insert(name);
            } else {
                things.insert(name);
            }
        }
    }
    things.retain(|name| !lists.contains(name));
    (texts(root.get("include")), things.into_iter().collect())
}

/// How many lists and inline tables are still open after `line`, `open` before it: its brackets outside its strings
/// and its comment.
fn depth_after(line: &str, mut open: usize) -> usize {
    let mut quote: Option<char> = None;
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        match (quote, c) {
            (Some('"'), '\\') => {
                chars.next();
            }
            (Some(q), c) if c == q => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(c),
            (None, '#') => break,
            (None, '[' | '{') => open += 1,
            (None, ']' | '}') => open = open.saturating_sub(1),
            _ => {}
        }
    }
    open
}

/// How far into the game its first picture is taken: past a blank first frame, short of play.
const FIRST_PICTURE_STEPS: u32 = 30;
/// A game that has not drawn by then gets no picture. A bound for an engine that hangs, not a
/// speed: a busy machine takes longer than a quiet one to draw half a second. The same as a
/// recorded run's strip waits (`STRIP_WAIT`).
const FIRST_PICTURE_WAIT: std::time::Duration = std::time::Duration::from_secs(60);

/// Runs the game without a window for half a second and writes what it shows to `out`, a
/// PNG. For games nobody has opened here yet: the start screen shows them as they look.
pub fn first_picture(frost: &Path, project: &Path, out: &Path) -> IdeResult<()> {
    let folder = project.parent().unwrap_or(Path::new(""));
    let mut shot = std::ffi::OsString::from(format!("{FIRST_PICTURE_STEPS}="));
    shot.push(out);
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command)
        .args(["run", "--headless", "--steps", &FIRST_PICTURE_STEPS.to_string(), "--shot"])
        .arg(shot)
        .arg(project)
        .current_dir(folder)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command
        .spawn()
        .map_err(|e| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display())))?;
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() && out.is_file() => return Ok(()),
            Ok(Some(_)) => return Err(IdeError::unavailable("The game did not draw a first picture")),
            Ok(None) if started.elapsed() < FIRST_PICTURE_WAIT => {
                std::thread::sleep(std::time::Duration::from_millis(20))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(IdeError::unavailable("The game took too long to draw a first picture"));
            }
        }
    }
}

/// How many pictures a game's recorded run is shown by on the start screen.
pub const STRIP_PICTURES: u32 = 24;
/// A run that has not drawn its pictures by then gets none.
const STRIP_WAIT: std::time::Duration = std::time::Duration::from_secs(60);

/// How many steps the run a project records is (`replay = { steps = N, … }` in its project
/// file), and the run's checksum, which changes when anything in the run does. None for a
/// project that records no run.
pub fn recorded_run(project: &Path) -> Option<(u32, String)> {
    let table: toml::Table = std::fs::read_to_string(project).ok()?.parse().ok()?;
    let replay = table.get("replay")?.as_table()?;
    let steps = u32::try_from(replay.get("steps")?.as_integer()?).ok().filter(|steps| *steps > 0)?;
    let checksum = replay.get("checksum").and_then(|c| c.as_str()).unwrap_or_default().to_owned();
    Some((steps, checksum))
}

/// Pictures of the run the project records, [`STRIP_PICTURES`] of them spread over it, as the
/// engine draws them with no window (`frost run --headless --frames`), written into `dir`: each
/// with the step it shows. None for a project that records no run.
pub fn run_strip(frost: &Path, project: &Path, dir: &Path) -> IdeResult<Vec<(u32, PathBuf)>> {
    let Some((steps, _)) = recorded_run(project) else { return Ok(Vec::new()) };
    Ok(draw_run(frost, project, dir, steps, None)?.0)
}

/// Pictures of a run, each with the step it shows.
pub type Strip = Vec<(u32, PathBuf)>;

/// Plays `steps` of the game with no window, on the input in `tape` (a file in the form
/// `input.history` gives it) or else on the project's own recording, and keeps
/// [`STRIP_PICTURES`] pictures spread over it in `dir`. The pictures by step, and the world's
/// checksum at the last step as the engine printed it.
pub fn draw_run(
    frost: &Path,
    project: &Path,
    dir: &Path,
    steps: u32,
    tape: Option<&Path>,
) -> IdeResult<(Strip, Option<String>)> {
    let every = (steps / STRIP_PICTURES).max(1);
    std::fs::create_dir_all(dir)?;
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command)
        .args(["run", "--headless", "--steps", &steps.to_string(), "--frames"])
        .arg(dir)
        .args(["--every", &every.to_string()]);
    if let Some(tape) = tape {
        command.arg("--input").arg(tape);
    }
    command
        .arg(project)
        .current_dir(project.parent().unwrap_or(Path::new("")))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = command
        .spawn()
        .map_err(|e| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display())))?;
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return Err(IdeError::unavailable("The game's run did not play to its end")),
            Ok(None) if started.elapsed() < STRIP_WAIT => std::thread::sleep(std::time::Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(IdeError::unavailable("The game's run took too long to draw"));
            }
        }
    }
    let mut said = String::new();
    if let Some(mut out) = child.stdout.take() {
        use std::io::Read;
        let _ = out.read_to_string(&mut said);
    }
    let checksum = said.lines().find_map(|line| line.strip_prefix("world checksum:")).map(|c| c.trim().to_owned());
    Ok((strip_in(dir)?, checksum))
}

/// The pictures of a strip already in `dir` (`frame_00089.png` shows step 89), by step.
pub fn strip_in(dir: &Path) -> IdeResult<Vec<(u32, PathBuf)>> {
    let mut found: Vec<(u32, PathBuf)> = std::fs::read_dir(dir)?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let step = name.strip_prefix("frame_")?.strip_suffix(".png")?.parse().ok()?;
            Some((step, entry.path()))
        })
        .collect();
    found.sort();
    Ok(found)
}

#[cfg(test)]
mod tests {

    #[test]
    fn a_check_of_a_game_in_csharp_says_the_solution_its_language_server_is_started_on() {
        let folder = Path::new("/games/vigil");
        assert_eq!(csharp_solution(folder), None);
        let said = serde_json::json!({
            "errors": 0, "warnings": 0, "problems": [],
            "csharp": {"solution": "/tmp/frost-csharp/editor/vigil-1/game.slnx", "dotnet": "11", "compiler": "5.12.0"}
        });
        check_from(&said, folder);
        assert_eq!(csharp_solution(folder), Some(PathBuf::from("/tmp/frost-csharp/editor/vigil-1/game.slnx")));
        // A game in Luau alone names none, and another folder is not this one.
        check_from(&serde_json::json!({"problems": [], "csharp": null}), Path::new("/games/pong"));
        assert_eq!(csharp_solution(Path::new("/games/pong")), None);
    }

    #[test]
    fn what_the_files_cost_is_read_from_the_check_line_when_the_engine_counts_it() {
        // ef42b9b's answer for the platformer template, in a folder named acme-api.
        let costs = read_costs(include_str!("../tests/fixtures/costs-check.json")).unwrap();
        assert_eq!((costs.bytes, costs.gzip), (245_834, 104_526));
        assert_eq!(costs.kinds[0].kind, "sounds");
        assert_eq!(costs.kinds[0].files, 7);
        assert_eq!(costs.largest[0], "sounds/theme.wav");
        let theme = costs.files.iter().find(|file| file.path == "sounds/theme.wav").unwrap();
        assert_eq!((theme.bytes, theme.hint_bytes), (160_396, Some(25_500)));
        assert!(theme.hint.as_deref().unwrap().starts_with("14.5 s of sound"));
        assert_eq!(costs.files.iter().map(|file| file.bytes).sum::<u64>(), costs.bytes);
        // An engine that does not count them refuses the option and prints no check line; a game
        // that does not load has a check line without them.
        assert_eq!(read_costs(""), None);
        assert_eq!(read_costs(r#"{"errors":1,"warnings":0,"problems":[]}"#), None);
    }

    use super::*;

    #[test]
    fn the_time_the_count_took_is_the_engines_own_when_it_says() {
        let line = r#"{"errors":0,"warnings":0,"problems":[],"costs":{"bytes":10,"gzip":5,"kinds":[],"files":[],"largest":[]},"took_ms":3}"#;
        assert_eq!(read_costs(line).unwrap().took_ms, Some(3));
        assert_eq!(read_costs(&line.replace(r#","took_ms":3"#, "")).unwrap().took_ms, None);
    }

    #[test]
    fn a_recorded_run_is_its_steps_and_checksum_and_a_strip_is_its_pictures_by_step() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("game.toml");
        std::fs::write(&project, "scene = \"s.toml\"\nreplay = { steps = 2124, checksum = \"ac03\" }\n").unwrap();
        assert_eq!(recorded_run(&project), Some((2124, "ac03".to_owned())));
        std::fs::write(&project, "scene = \"s.toml\"\n").unwrap();
        assert_eq!(recorded_run(&project), None);
        for name in ["frame_00089.png", "frame_00001.png", "notes.txt"] {
            std::fs::write(dir.path().join(name), "").unwrap();
        }
        let steps: Vec<u32> = strip_in(dir.path()).unwrap().into_iter().map(|(step, _)| step).collect();
        assert_eq!(steps, [1, 89]);
    }

    #[test]
    fn the_names_a_script_writes_come_from_the_project_file_and_its_scenes() {
        let dir = tempfile::tempdir().unwrap();
        let write = |file: &str, text: &str| std::fs::write(dir.path().join(file), text).unwrap();
        write(
            "game.toml",
            "scene = \"one.toml\"\nscenes = [\"two.toml\"]\nsounds = [\"hit.wav\"]\nlibraries = [\"kit.luau\"]\n\n[input]\nactions = [\"move\", \"jump\"]\n",
        );
        write("shared.toml", "[camera]\nCamera = {}\n");
        write("one.toml", "include = [\"shared.toml\"]\n\n[hero]\nTransform = {}\n");
        let names = names(&dir.path().join("game.toml"));
        assert_eq!(names.actions, ["move", "jump"]);
        assert_eq!((names.sounds, names.libraries), (vec!["hit.wav".to_owned()], vec!["kit.luau".to_owned()]));
        let scene = |file: &str, entities: &[&str]| EngineSceneNames {
            file: file.into(),
            entities: entities.iter().map(|name| (*name).to_owned()).collect(),
        };
        // A scene that is not there yet is still a name to load.
        assert_eq!(names.scenes, [scene("one.toml", &["camera", "hero"]), scene("two.toml", &[])]);
    }

    #[test]
    fn a_scene_read_by_its_lines_names_what_the_parsed_scene_names() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("scene.toml");
        // A thing written inline in the root, quoted and dotted headers, a list of tables, a
        // header's look inside a text of several lines, inside a list and inside an inline table
        // over several lines, a comment after a header.
        let text = "include = [\"shared.toml\"]\nzed = { Transform = {} }\n\n[hero]\nTransform = { x = 1 }\nnote = \"\"\"\n[not_a_thing]\n\"\"\"\n\n[\"the gate\"]\nSprite = {}\n\n[box.Transform]\nx = 2\n\n[[path]]\nat = 1\n\n[[path]]\nat = 2\n\n[camera] # the eye\npoints = [\n  [\"inside\"],\n  [1, 2]\n]\nlook = {\n  a = [\"also_inside\"],\n}\n\n[ 'plain' ]\n";
        std::fs::write(&file, text).unwrap();
        let parsed: toml::Table = toml::from_str(text).unwrap();
        let whole: Vec<String> = parsed.iter().filter(|(_, v)| v.is_table()).map(|(k, _)| k.clone()).collect();
        assert_eq!(whole, ["box", "camera", "hero", "plain", "the gate", "zed"]);
        assert_eq!(scene_names(&file), (vec!["shared.toml".to_owned()], whole));
        // A scene that is not there names nothing.
        assert_eq!(scene_names(&dir.path().join("none.toml")), (vec![], vec![]));
    }

    #[test]
    fn reads_the_file_line_code_and_severity_of_each_problem() {
        let printed = r#"frost check: 2 problems
{"errors":1,"warnings":1,"problems":[{"code":"E0301","file":"pong.luau","line":15,"message":"E0301 pong.luau line 15: the script is not valid Luau","severity":"error"},{"code":"W0210","file":null,"line":null,"message":"W0210 a picture is not used","severity":"warning"}]}"#;
        let check = read_check(printed, Path::new("/games/pong")).unwrap();
        assert_eq!((check.errors, check.warnings), (1, 1));
        let first = &check.problems[0];
        assert_eq!(first.file.as_deref(), Some("/games/pong/pong.luau"));
        assert_eq!((first.line, first.error), (Some(14), true));
        assert_eq!(first.code.as_deref(), Some("E0301"));
        assert_eq!((check.problems[1].file.as_deref(), check.problems[1].error), (None, false));
        assert_eq!(last_words(printed), "frost check: 2 problems");
    }

    #[test]
    fn a_clean_check_has_no_problems_and_words_alone_are_no_check() {
        let check = read_check(r#"{"errors":0,"warnings":0,"problems":[]}"#, Path::new("/games/pong")).unwrap();
        assert_eq!(check, EngineCheck { errors: 0, warnings: 0, problems: vec![] });
        assert!(read_check("checked 7 files: no problems\n", Path::new("/games/pong")).is_none());
        assert!(read_check("{\"step\": 3}", Path::new("/games/pong")).is_none());
    }
}
