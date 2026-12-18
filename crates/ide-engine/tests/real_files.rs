//! The engine door's calls that write a game's files, against the real engine: a scene or
//! script added and taken back (`project.add`, `project.remove`), and the saves (`save.set`).
//! A scene started as a copy and a script started empty are the engine's since
//! r417 (the first this ran against): it makes them and takes them back
//! by its own undo. What the door says to an engine whose add takes neither (r414 and before)
//! is held without one, in `src/session/files_tests.rs`.

use ide_engine::{Adding, EngineStarts, EngineStepDone, Session, Start};

mod common;
use common::{frost, rectangle_game};

#[test]
fn a_new_scene_and_a_new_script_are_the_games_once_it_is_loaded_again() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = Session::start(&frost, &project).unwrap();
    let scene = session.add(Adding::Scene, "level_2", &Start::Stub).unwrap();
    assert_eq!(scene.file, "level_2.toml");
    // The engine takes the project file it wrote in by itself: the running game has the scene
    // before it is loaded again, and after.
    assert!(session.info().unwrap().scenes.contains(&"level_2.toml".to_owned()));
    assert_eq!(session.load_scene("level_2.toml").unwrap().step, 0);
    session.reset().unwrap();
    assert!(session.info().unwrap().scenes.contains(&"level_2.toml".to_owned()));
    assert_eq!(session.load_scene("level_2.toml").unwrap().step, 0);
    assert!(session.entities().unwrap().is_empty(), "a new scene has no things");

    let script = session.add(Adding::Script, "enemy", &Start::Stub).unwrap();
    assert_eq!(script.file, "enemy.luau");
    session.reset().unwrap();
    assert_eq!(session.info().unwrap().scripts, ["demo.luau", "enemy.luau"]);
    assert_eq!(session.step(10).unwrap().step, 10);
    // The engine finds nothing wrong with the files as they are written.
    if let Ok(check) = session.check() {
        assert_eq!((check.errors, check.problems.len()), (0, 0), "{:?}", check.problems);
    }
    // A name the game has is refused, and nothing is written.
    let before = std::fs::read_to_string(&project).unwrap();
    assert!(session.add(Adding::Scene, "level_2", &Start::Stub).is_err());
    assert!(session.add(Adding::Scene, "Level 3", &Start::Stub).is_err(), "a name the rule does not take");
    assert!(session.add(Adding::Script, "demo", &Start::Stub).is_err());
    assert_eq!(std::fs::read_to_string(&project).unwrap(), before);

    // The engine takes back what it added, the folder byte for byte as it was: an undo. The
    // scene worked in, taken back, is the game's own again when it is loaded.
    let boss = session.add(Adding::Scene, "boss", &Start::Stub).unwrap();
    session.reset().unwrap();
    session.load_scene("boss.toml").unwrap();
    assert!(std::path::Path::new(&boss.path).is_file());
    assert_ne!(std::fs::read_to_string(&project).unwrap(), before);
    assert_eq!(session.remove(Adding::Scene, &boss.file).unwrap().file, "boss.toml");
    assert!(!std::path::Path::new(&boss.path).exists());
    assert_eq!(std::fs::read_to_string(&project).unwrap(), before);
    assert_eq!(session.scene(), None);
    assert_eq!(session.reset().unwrap().step, 0);
    // Not once a person has written in it: nothing they wrote is lost, and nothing changes.
    let script = session.add(Adding::Script, "ai", &Start::Stub).unwrap();
    std::fs::write(&script.path, "function step(dt)\n  print(1)\nend\n").unwrap();
    let written = std::fs::read_to_string(&project).unwrap();
    assert!(session.remove(Adding::Script, &script.file).is_err());
    assert!(std::path::Path::new(&script.path).is_file());
    assert_eq!(std::fs::read_to_string(&project).unwrap(), written);
}

/// The step of the editor's undo stack that added `file`, as the host hands it to the door.
fn added_step(adding: Adding, file: &str) -> EngineStepDone {
    EngineStepDone {
        kind: Some(adding.step()),
        step: 1,
        files: vec![file.to_owned()],
        undo: 1,
        redo: 0,
        live: false,
        problem: None,
        moved: Vec::new(),
        what: None,
    }
}

#[test]
fn a_scene_starts_as_a_copy_and_a_script_empty_and_the_engines_own_undo_takes_each_back() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let before = std::fs::read_to_string(&project).unwrap();
    let room = std::fs::read(dir.path().join("demo.toml")).unwrap();
    let session = Session::start(&frost, &project).unwrap();
    let copy = Start::Copy("demo.toml".to_owned());
    let starts = session.starts();
    assert_eq!(session.info().unwrap().starts, starts, "the window is told what the door reads");
    assert_eq!(starts, EngineStarts { copy: true, empty: true });
    // The scene's file byte for byte under the new name, and the game has it.
    let added = session.add(Adding::Scene, "room2", &copy).unwrap();
    assert_eq!((added.file.as_str(), added.change), ("room2.toml", Some(1)));
    assert_eq!(std::fs::read(&added.path).unwrap(), room);
    assert_eq!(std::fs::read(dir.path().join("demo.toml")).unwrap(), room, "the scene copied is not changed");
    session.reset().unwrap();
    assert!(session.info().unwrap().scenes.contains(&"room2.toml".to_owned()));
    session.load_scene("room2.toml").unwrap();
    assert!(!session.entities().unwrap().is_empty(), "the copy has the scene's things");
    // One undo of the editor's takes it back by the engine's own undo, though it is no stub:
    // the folder as it was, and the scene worked in no longer the one that is gone.
    let step = added_step(Adding::Scene, &added.file);
    assert_eq!(session.file_step(&step, true, added.change, &copy).unwrap(), Some(1));
    assert!(!std::path::Path::new(&added.path).exists());
    assert_eq!(std::fs::read_to_string(&project).unwrap(), before);
    assert_eq!(session.scene(), None);
    // And redo makes it again, the copy it was.
    assert_eq!(session.file_step(&step, false, added.change, &copy).unwrap(), Some(1));
    assert_eq!(std::fs::read(&added.path).unwrap(), room);
    // Written in since, it is not taken back: nothing a person wrote is lost, and the engine says why.
    let written = format!("{}\n# mine\n", String::from_utf8_lossy(&room));
    std::fs::write(&added.path, &written).unwrap();
    let refused = session.file_step(&step, true, added.change, &copy).unwrap_err();
    assert!(refused.message.starts_with("E0470"), "{}", refused.message);
    assert_eq!(std::fs::read_to_string(&added.path).unwrap(), written);
    // A copy of what is no scene of the game is the engine's to refuse, with nothing written.
    let refused = session.add(Adding::Scene, "room3", &Start::Copy("nowhere.toml".to_owned())).unwrap_err();
    assert!(refused.message.starts_with("E0446"), "{}", refused.message);
    assert!(!dir.path().join("room3.toml").exists());
    // Only a scene is a copy, and only a script is asked for empty: said before the engine is asked.
    assert!(session.add(Adding::Script, "hud", &copy).is_err());
    assert!(session.add(Adding::Scene, "room3", &Start::Empty).is_err());

    // An empty script: a file with nothing in it, which the game runs with.
    let hud = session.add(Adding::Script, "hud", &Start::Empty).unwrap();
    assert_eq!(std::fs::read(&hud.path).unwrap(), b"");
    assert!(hud.change.is_some());
    session.reset().unwrap();
    assert_eq!(session.info().unwrap().scripts, ["demo.luau", "hud.luau"]);
    assert_eq!(session.step(5).unwrap().step, 5);
    // With no number of this run's for it (the game was started again since), it is taken back
    // as a stub is, while it is still empty; and added again, it is empty again.
    let step = added_step(Adding::Script, &hud.file);
    assert_eq!(session.file_step(&step, true, None, &Start::Empty).unwrap(), None);
    assert!(!std::path::Path::new(&hud.path).exists());
    assert!(session.file_step(&step, false, None, &Start::Empty).unwrap().is_some());
    assert_eq!(std::fs::read(&hud.path).unwrap(), b"");
}

#[test]
fn the_games_saves_are_listed_set_and_emptied_through_the_door() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = Session::start(&frost, &project).unwrap();
    let saves = |text: String| serde_json::from_str::<serde_json::Value>(&text).unwrap();
    let listed = match session.read("save.list", "{}") {
        Ok(text) => saves(text),
        Err(e) if e.message.starts_with("E0412") => return common::skip("this engine has no saves"),
        Err(e) => panic!("{}", e.message),
    };
    // A game nothing has saved: no slot, and under `frost serve` no place on disk.
    assert_eq!(listed["slots"], serde_json::json!({}));
    assert!(listed["place"].is_null());
    let set = saves(session.save_set("profile", Some(r#"{"best":12,"keys":["Space","M"]}"#)).unwrap());
    assert_eq!(set["slots"]["profile"]["best"], 12);
    assert_eq!(saves(session.read("save.list", "{}").unwrap())["slots"]["profile"]["keys"][1], "M");
    // A slot's name becomes a file's: the engine refuses one that cannot, and keeps what was.
    let refused = session.save_set("Bad Name", Some("{}")).unwrap_err();
    assert!(refused.message.starts_with("E0450"), "{}", refused.message);
    assert!(session.save_set("profile", Some("not json")).is_err());
    let emptied = saves(session.save_set("profile", None).unwrap());
    assert_eq!(emptied["slots"], serde_json::json!({}));
    // A save is not input and not the world: the game's checksum does not move.
    let before = session.step(1).unwrap().checksum;
    session.reset().unwrap();
    session.save_set("profile", Some(r#"{"best":1}"#)).unwrap();
    session.reset().unwrap();
    assert_eq!(session.step(1).unwrap().checksum, before);
}
