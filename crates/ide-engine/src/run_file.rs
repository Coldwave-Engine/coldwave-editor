//! Saved input history, read by the same parser as the timeline and loaded onto its tape.
use crate::replay::{held_runs, parse_recording};
use crate::runs::KeptRun;
use crate::session::Session;
use ide_core::{IdeError, IdeResult};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

fn table(path: &Path) -> IdeResult<toml::Table> {
    std::fs::read_to_string(path)?.parse().map_err(|e| IdeError::invalid(format!("{}: {e}", path.display())))
}

pub(crate) fn run_path(root: &Path, path: &str) -> IdeResult<PathBuf> {
    let name = path.strip_prefix("tests/").and_then(|p| p.strip_suffix(".run"));
    if !name.is_some_and(|n| !n.is_empty() && !n.contains(['/', '\\']) && n != "..") {
        return Err(IdeError::invalid("A recorded run is a .run file in tests."));
    }
    let full = root.join(path).canonicalize()?;
    if !full.starts_with(root.canonicalize()?) {
        return Err(IdeError::invalid("The run is outside the game's folder."));
    }
    Ok(full)
}

fn length(table: &toml::Table) -> IdeResult<u32> {
    let mut players = BTreeMap::<i64, u32>::new();
    let runs = table
        .get("recording")
        .and_then(toml::Value::as_array)
        .ok_or_else(|| IdeError::invalid("The run has no recording."))?;
    for run in runs {
        let player = run
            .get("player")
            .map_or(Some(0), toml::Value::as_integer)
            .filter(|p| u32::try_from(*p).is_ok())
            .ok_or_else(|| IdeError::invalid("The run has an invalid player."))?;
        let steps = run
            .get("steps")
            .and_then(toml::Value::as_integer)
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| *n > 0)
            .ok_or_else(|| IdeError::invalid("The run has an invalid number of steps."))?;
        let total = players.entry(player).or_default();
        *total = total.checked_add(steps).ok_or_else(|| IdeError::invalid("The run is too long."))?;
    }
    Ok(players.values().copied().max().unwrap_or_default())
}

/// The project files whose input recording is this file, in stable order. Names alone are no proof.
fn projects(root: &Path, file: &Path) -> IdeResult<Vec<String>> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(root)? {
        let path = entry?.path();
        if path.extension().and_then(|e| e.to_str()) != Some("toml") {
            continue;
        }
        let Ok(t) = table(&path) else { continue };
        let recording = t.get("input").and_then(|v| v.get("recording")).and_then(toml::Value::as_str);
        if t.get("scene").and_then(toml::Value::as_str).is_some()
            && recording.is_some_and(|p| root.join(p).canonicalize().is_ok_and(|p| p == file))
        {
            found.push(path.file_name().unwrap().to_string_lossy().into_owned());
        }
    }
    found.sort();
    Ok(found)
}

/// A named test may keep an existing recording under its original name.
pub(crate) fn saved_test_file(root: &Path, file: &Path) -> bool {
    if file.file_name().and_then(|n| n.to_str()) == Some("game.toml") {
        return false;
    }
    let Ok(text) = std::fs::read_to_string(file) else { return false };
    crate::project::may_set(&text, "replay")
        && text.parse::<toml::Table>().is_ok_and(|t| {
            t.contains_key("replay")
                && t.get("input")
                    .and_then(|v| v.get("recording"))
                    .and_then(toml::Value::as_str)
                    .is_some_and(|path| run_path(root, path.trim_start_matches("./")).is_ok())
        })
}

impl Session {
    /// What each player held since the game's start, as runs, from the engine's record of
    /// its input (`input.history`). Never changes the game.
    pub fn input_runs(&self) -> IdeResult<Vec<crate::types::EngineInputRun>> {
        // Gone back to a moment, the run played after it is kept, and is the run's input still.
        if let Some(held) = crate::wind::kept_input(&self.wind) {
            return Ok(crate::replay::held_runs(&held));
        }
        Ok(crate::replay::held_runs(&self.history()?.held))
    }

    /// Inspect, play or keep a saved run. Inspect reads only; play uses the existing timeline tape;
    /// keep enters the existing Save the test flow and never overwrites the source recording.
    pub fn run_file(&self, path: &str, mode: &str) -> IdeResult<String> {
        if !["read", "play", "keep"].contains(&mode) {
            return Err(IdeError::invalid("Unknown run operation."));
        }
        let root = self.project.parent().unwrap_or(Path::new(""));
        let full = run_path(root, path)?;
        let recording = std::fs::read_to_string(&full)?;
        let t = table(&full)?;
        let steps = length(&t)?;
        let held = parse_recording(&recording)?;
        let projects = projects(root, &full)?;
        let source = projects.first().map_or_else(|| self.project.clone(), |p| root.join(p));
        let project = table(&source)?;
        let scene = project.get("scene").and_then(toml::Value::as_str).map(str::to_owned);
        let mut answer = json!({ "steps": steps, "rate": crate::session::STEPS_PER_SECOND,
            "inputs": held_runs(&held), "projects": projects });
        if mode == "keep" {
            *self.kept_run.lock() = Some(KeptRun { source: Some(path.to_owned()), recording, steps, scene });
        } else if mode == "play" {
            // A tape plays the current game. Do not silently lose a recorded starting save or
            // run a different project's scripts. The engine's project check supplies its refusals.
            let check = crate::check::check_files(&self.frost, &source)?;
            if let Some(problem) = check.problems.iter().find(|p| p.error) {
                return Err(IdeError::invalid(problem.message.clone()));
            }
            let current = table(&self.project)?;
            for key in ["scripts", "libraries"] {
                if project.get(key) != current.get(key) {
                    return Err(IdeError::invalid(
                        "This test uses different game scripts. It cannot play on the current stage.",
                    ));
                }
            }
            let scene = scene.filter(|scene| current.get("scene").and_then(toml::Value::as_str) != Some(scene));
            let seed = project.get("seed").and_then(toml::Value::as_integer).unwrap_or(0);
            answer["frame"] = serde_json::to_value(self.load_run_tape(
                held,
                Value::from(seed),
                steps,
                scene,
                Some(t.get("saves").cloned().unwrap_or_else(|| toml::Value::Table(toml::Table::new()))),
            )?)
            .map_err(|e| IdeError::internal(e.to_string()))?;
        }
        Ok(answer.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn length_is_the_longest_players_track_including_rest() {
        let t = "recording = [{ steps = 6, jump = 1 }, { steps = 4 }, { player = 1, steps = 7 }]".parse().unwrap();
        assert_eq!(length(&t).unwrap(), 10);
        assert!(length(&"recording = [{ steps = -1 }]".parse().unwrap()).is_err());
        assert!(length(&"recording = [{ steps = 1.5 }]".parse().unwrap()).is_err());
        assert!(length(&"recording = [{ player = 4294967296, steps = 1 }]".parse().unwrap()).is_err());
    }

    #[test]
    fn ownership_reads_the_recording_reference_not_the_project_name() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir(root.join("tests")).unwrap();
        std::fs::write(root.join("tests/jump.run"), "recording = []").unwrap();
        std::fs::write(root.join("jump.toml"), "scene = 'room.toml'").unwrap();
        std::fs::write(root.join("another.toml"), "scene = 'room.toml'\n[input]\nrecording = './tests/jump.run'")
            .unwrap();
        let file = run_path(root, "tests/jump.run").unwrap();
        assert_eq!(projects(root, &file).unwrap(), ["another.toml"]);
        assert!(run_path(root, "tests/../../secret.run").is_err());
    }
}

#[cfg(test)]
mod tape_tests {
    use super::*;
    use crate::connection::Connection;
    use std::io::{Cursor, Write};
    use std::sync::{Arc, Mutex};

    struct Written(Arc<Mutex<Vec<u8>>>);
    impl Write for Written {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn saved_input_fills_the_existing_tape_and_stops_exactly_at_its_end() {
        let answers = [
            json!({ "step": 0 }),
            json!({ "png": "picture", "width": 1, "height": 1 }),
            json!({ "step": 0 }),
            json!({}),
            json!({}),
            json!({ "step": 2 }),
            json!({}),
            json!({ "step": 3 }),
            json!({ "step": 3, "checksum": "ab" }),
            json!({ "step": 3, "checksum": "ab" }),
        ];
        let replies = answers
            .iter()
            .enumerate()
            .map(|(i, result)| format!("{}\n", json!({ "jsonrpc": "2.0", "id": i + 1, "result": result })))
            .collect::<String>();
        let bytes = Arc::new(Mutex::new(Vec::new()));
        let conn = Connection::new(Cursor::new(replies.into_bytes()), Written(bytes.clone()));
        let session = Session::over(conn, Path::new("game.toml"));
        let held = parse_recording("recording = [{ steps = 2, jump = 1 }, { steps = 1 }]").unwrap();
        let frame = session.load_run_tape(held, json!(7), 3, None, None).unwrap();
        assert_eq!((frame.step, frame.kept_to), (0, Some(3)));
        let input = session.input_runs().unwrap();
        assert_eq!((input[0].from, input[0].to), (0, Some(2)));
        // A slow display can owe more steps than the run has. None may spill into live play.
        assert_eq!(session.step(100).unwrap().step, 3);
        assert!(crate::wind::run_finished(&session.wind));
        assert_eq!(session.input_runs().unwrap(), input);
        let text = String::from_utf8(bytes.lock().unwrap().clone()).unwrap();
        let sent: Vec<Value> = text.lines().map(|line| serde_json::from_str(line).unwrap()).collect();
        let stepped: Vec<_> =
            sent.iter().filter(|v| v["method"] == "game.step").map(|v| v["params"]["steps"].clone()).collect();
        assert_eq!(stepped, [json!(2), json!(1)]);
        assert_eq!(sent[0]["params"]["seed"], 7);
    }
    #[test]
    fn the_input_lane_knows_the_end_of_a_value_held_through_the_whole_recording() {
        let answers = [json!({ "step": 0 }), json!({ "png": "picture" }), json!({ "step": 0 }), json!({})];
        let replies = answers
            .iter()
            .enumerate()
            .map(|(i, result)| format!("{}\n", json!({ "id": i + 1, "result": result })))
            .collect::<String>();
        let conn = Connection::new(Cursor::new(replies.into_bytes()), std::io::sink());
        let session = Session::over(conn, Path::new("game.toml"));
        let held = parse_recording("recording = [{ steps = 90, move_x = 1 }]").unwrap();
        session.load_run_tape(held, json!(0), 90, None, None).unwrap();
        let input = session.input_runs().unwrap();
        assert_eq!((input[0].from, input[0].to), (0, Some(90)));
    }
}

#[cfg(all(test, unix))]
mod save_tests {
    use super::*;
    use crate::test::{NewTest, save_test_from};
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn naming_an_existing_recording_keeps_that_file_and_makes_the_test_reference_it() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir(root.join("tests")).unwrap();
        let recording = "recording = [{ steps = 3, jump = 1 }]\n";
        std::fs::write(root.join("tests/original.run"), recording).unwrap();
        let project = root.join("game.toml");
        std::fs::write(&project, "scene = 'room.toml'\n[input]\nactions = ['jump']\n").unwrap();
        let tool = root.join("tool");
        std::fs::write(
            &tool,
            "#!/bin/sh\nprintf './named.toml: ok: 3 steps to run checksum aa\\ntested 1 game: all passed\\n'\n",
        )
        .unwrap();
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        let test = NewTest { name: "named", recording, steps: 3, scene: None, shots: &[] };
        save_test_from(&tool, &project, &test, Some("tests/original.run")).unwrap();
        let written = table(&root.join("named.toml")).unwrap();
        assert_eq!(written["input"]["recording"].as_str(), Some("tests/original.run"));
        assert_eq!(std::fs::read_to_string(root.join("tests/original.run")).unwrap(), recording);
        assert!(!root.join("tests/named.run").exists());
        assert!(crate::project_files(root).iter().all(|p| p.file != "named.toml"));
        // A name already taken never replaces the test or the recording.
        assert!(save_test_from(&tool, &project, &test, Some("tests/original.run")).is_err());
    }

    #[test]
    fn a_refused_save_never_deletes_the_original_recording() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir(root.join("tests")).unwrap();
        let recording = "recording = [{ steps = 3 }]\n";
        std::fs::write(root.join("tests/original.run"), recording).unwrap();
        let project = root.join("game.toml");
        std::fs::write(&project, "scene = 'room.toml'").unwrap();
        let test = NewTest { name: "named", recording, steps: 3, scene: None, shots: &[] };
        assert!(save_test_from(Path::new("/missing/engine"), &project, &test, Some("tests/original.run")).is_err());
        assert_eq!(std::fs::read_to_string(root.join("tests/original.run")).unwrap(), recording);
        assert!(!root.join("named.toml").exists());
    }
}
