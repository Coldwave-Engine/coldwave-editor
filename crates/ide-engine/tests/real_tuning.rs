//! The door's calls for the numbers a game is tuned by, against the real engine.

use ide_engine::Session;
use serde_json::Value;

mod common;
use common::{frost, rectangle_game};

const TUNING: &str = "\n# The numbers the game is tuned by.\n[tuning]\njump = { value = 280, min = 100, max = 500, step = 20 } # how high\ngravity = 900\n";

fn add(dir: &std::path::Path, name: &str, more: &str) {
    let file = dir.join(name);
    std::fs::write(&file, std::fs::read_to_string(&file).unwrap() + more).unwrap();
}

/// The rectangle game with numbers to tune and a script that reads one as it steps.
fn game(dir: &std::path::Path) -> std::path::PathBuf {
    let project = rectangle_game(dir);
    add(dir, "game.toml", TUNING);
    std::fs::write(dir.join("reads.luau"), "function step(dt)\n    state.jump = tuning.jump\nend\n").unwrap();
    let text = std::fs::read_to_string(&project).unwrap();
    let listed = text.replace("scripts = [\"demo.luau\"]", "scripts = [\"demo.luau\", \"reads.luau\"]");
    assert_ne!(listed, text);
    std::fs::write(&project, listed).unwrap();
    project
}

fn json(text: String) -> Value {
    serde_json::from_str(&text).unwrap()
}

#[test]
fn a_number_is_set_while_the_game_runs_and_says_where_it_was_set() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = game(dir.path());
    let written = std::fs::read(&project).unwrap();
    let session = Session::start(&frost, &project).unwrap();
    let of = |name: &str| session.tuning().unwrap().into_iter().find(|one| one.name == name).unwrap();

    // As loaded: what the file writes, on its line, set at no step.
    let jump = of("jump");
    assert_eq!((jump.value, jump.default, jump.file, jump.set_at), (280.0, Some(280.0), Some(280.0), None));
    assert_eq!((jump.min, jump.max, jump.step), (Some(100.0), Some(500.0), Some(20.0)));
    let line = jump.line.expect("the file writes it") as usize;
    assert!(String::from_utf8_lossy(&written).lines().nth(line - 1).unwrap().starts_with("jump = "));
    let gravity = of("gravity");
    assert_eq!((gravity.value, gravity.file, gravity.min, gravity.set_at), (900.0, Some(900.0), None, None));

    // Set while it runs: the script reads the new number at its next step, and no file is written.
    session.step(5).unwrap();
    assert_eq!(json(session.read("script.state", "{}").unwrap())["states"]["reads.luau"]["jump"], 280.0);
    let set = session.tuning_set("jump", 320.0).unwrap();
    assert_eq!((set.name.as_str(), set.value, set.step), ("jump", 320.0, 5));
    assert!(!set.applies.is_empty());
    session.step(1).unwrap();
    assert_eq!(json(session.read("script.state", "{}").unwrap())["states"]["reads.luau"]["jump"], 320.0);
    let jump = of("jump");
    assert_eq!((jump.value, jump.file, jump.default, jump.set_at), (320.0, Some(280.0), Some(280.0), Some(5)));
    assert_eq!(std::fs::read(&project).unwrap(), written);

    // Outside what the file allows, or a name the game has not: refused in the engine's words.
    let refused = session.tuning_set("jump", 9999.0).unwrap_err();
    assert!(refused.message.starts_with("E0435"), "{}", refused.message);
    let refused = session.tuning_set("nope", 1.0).unwrap_err();
    assert!(refused.message.starts_with("E0415"), "{}", refused.message);
    assert_eq!(of("jump").value, 320.0);

    // Going back in the run does not bring the old number back, by way of a moment kept from
    // before it was set either (a snapshot holds the numbers): it stays set until it is set again.
    session.step(700).unwrap();
    let set = session.tuning_set("gravity", 950.5).unwrap();
    assert_eq!(of("gravity").set_at, Some(set.step));
    session.step(40).unwrap();
    assert_eq!(session.scrub(set.step + 14).unwrap().step, set.step + 14);
    assert_eq!((of("jump").value, of("gravity").value), (320.0, 950.5));
    assert_eq!(session.seek(3).unwrap().step, 3);
    assert_eq!((of("jump").value, of("gravity").value), (320.0, 950.5));
    // Loaded again with the numbers in place: the engine's history has them set from the start.
    session.reset().unwrap();
    assert_eq!((of("jump").value, of("gravity").value, of("gravity").set_at), (320.0, 950.5, Some(0)));
    assert_eq!(std::fs::read(&project).unwrap(), written);
}
