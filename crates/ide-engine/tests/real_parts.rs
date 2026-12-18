//! A part put on a thing of the real game and taken off it, as the editor's command does
//! it: the running game first, then the line of its scene file. Skipped when no `frost` is at
//! hand (`FROST_BIN`, a `frost` on `PATH`, or the engine's checkout built beside this one).
//!
//! With `RECORD_PARTS=FILE` it also writes what the engine answered (its parts and what each
//! is, its things and their values at each turn, and its refusal) to FILE: the browser test's
//! stub answers from those recordings, `e2e/fixtures/studio/parts.json` (an engine with
//! world.insert, r72) and `parts-remade.json` (one without, r69). Made again by
//! `RECORD_PARTS=$PWD/e2e/fixtures/studio/parts.json FROST_BIN=… cargo test -p ide-engine --test real_parts`.

use ide_engine::{EngineEntity, Session, add_part, find_frost, remove_part};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

fn frost() -> Option<PathBuf> {
    let beside = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../coldwave/target/release/frost");
    std::env::var("FROST_BIN")
        .ok()
        .map(PathBuf::from)
        .or_else(|| find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file))
        .or_else(|| beside.is_file().then_some(beside))
}

/// The game of rectangles kept for these tests, copied into `dir`, with a physics table: a
/// Joint is then one of its parts on every engine (one that inserts lists the physics' parts
/// only for a game that has physics). Its project file.
fn rectangle_game(dir: &Path) -> PathBuf {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/first-2d");
    for name in ["game.toml", "demo.toml", "demo.luau"] {
        std::fs::copy(source.join(name), dir.join(name)).unwrap();
    }
    let project = dir.join("game.toml");
    let text = std::fs::read_to_string(&project).unwrap();
    std::fs::write(&project, text + "\n[physics]\n").unwrap();
    project
}

fn id_of(entities: &[EngineEntity], name: &str) -> String {
    entities.iter().find(|e| e.name.as_deref() == Some(name)).unwrap().id.clone()
}

fn parts_of(session: &Session, entity: &str) -> Vec<String> {
    session.entity(entity).unwrap().into_iter().map(|c| c.component).collect()
}

/// The things of the game and the player's values, as the editor's commands give them.
fn turn(session: &Session) -> Value {
    let entities = session.entities().unwrap();
    let player = session.entity(&id_of(&entities, "player")).unwrap();
    json!({ "entities": entities, "player": player })
}

#[test]
fn the_real_engine_takes_a_part_on_a_living_thing_and_gives_it_back() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = Session::start(&frost, &project).unwrap();
    let in_place = session.parts_in_place();
    let components = session.components().unwrap();
    let before = turn(&session);
    let player = id_of(&session.entities().unwrap(), "player");
    let count = session.entities().unwrap().len();

    // Put on with nothing set: every field at the engine's default, all it held kept.
    let added = session.show_part_edit("player", "Opacity", true).unwrap();
    let now = id_of(&session.entities().unwrap(), "player");
    assert_eq!(now == player, in_place, "the thing keeps its id only when the engine inserts in place");
    assert_eq!(parts_of(&session, &now), ["Transform", "Rect", "Opacity", "Player"]);
    let alpha = &session.entity(&now).unwrap()[2].fields[0];
    assert_eq!((alpha.name.as_str(), &alpha.value), ("alpha", &ide_engine::EngineValue::Number(1.0)));
    assert_eq!(session.entities().unwrap().len(), count, "its like was tried and taken out again");
    let with_opacity = turn(&session);

    // A joint with nothing to join is refused in the engine's words, and nothing changed.
    let refused = session.show_part_edit("player", "Joint", true).unwrap_err();
    assert!(refused.message.starts_with("E1111: the `Joint` of entity"), "{}", refused.message);
    assert!(components.iter().any(|c| c.name == "Joint"), "a part the game offers");
    assert_eq!(id_of(&session.entities().unwrap(), "player"), now);
    assert_eq!(session.entities().unwrap().len(), count);

    // Taken off, with what it held kept for undo; undone, it is back with those values.
    let rect = session.entity(&now).unwrap().into_iter().find(|c| c.component == "Rect").unwrap();
    let removed = session.show_part_edit("player", "Rect", false).unwrap();
    assert_eq!(removed.fields["w"], 36.0);
    let without_rect = turn(&session);
    assert_eq!(parts_of(&session, &id_of(&session.entities().unwrap(), "player")), ["Transform", "Opacity", "Player"]);
    session.move_part(&removed, true).unwrap();
    let back = id_of(&session.entities().unwrap(), "player");
    assert_eq!(session.entity(&back).unwrap().into_iter().find(|c| c.component == "Rect").unwrap(), rect);
    let undone = turn(&session);
    session.move_part(&added, false).unwrap();
    assert_eq!(parts_of(&session, &id_of(&session.entities().unwrap(), "player")), ["Transform", "Rect", "Player"]);

    if !in_place {
        // One reason a Tween is not offered: made with nothing set it stops every step.
        session.spawn(None, &json!({ "Transform": { "x": 1, "y": 1 }, "Tween": {} })).unwrap();
        let stopped = session.step(1).unwrap_err();
        assert!(stopped.message.starts_with("E1003"), "{}", stopped.message);
    }

    if let Ok(path) = std::env::var("RECORD_PARTS") {
        let version = std::process::Command::new(&frost).arg("--version").output().unwrap();
        let said = json!({
            "engine": String::from_utf8_lossy(&version.stdout).trim(),
            "partsInPlace": in_place,
            "components": components,
            "before": before,
            "added": with_opacity,
            "refused": refused.message,
            "removed": without_rect,
            "undone": undone,
        });
        std::fs::write(&path, serde_json::to_string_pretty(&said).unwrap() + "\n").unwrap();
        eprintln!("recorded {path}");
    }
}

#[test]
fn a_scene_with_a_part_written_by_the_editor_loads_with_it() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let scene = dir.path().join("demo.toml");
    let written = std::fs::read_to_string(&scene).unwrap();
    let edited = remove_part(&add_part(&written, "player", "Opacity").unwrap(), "player", "Rect").unwrap();
    std::fs::write(&scene, &edited).unwrap();
    let session = Session::start(&frost, &project).unwrap();
    let player = id_of(&session.entities().unwrap(), "player");
    assert_eq!(parts_of(&session, &player), ["Transform", "Opacity", "Player"]);
    let alpha = &session.entity(&player).unwrap()[1].fields[0];
    assert_eq!(alpha.value, ide_engine::EngineValue::Number(1.0));
}

#[test]
fn a_new_thing_is_shown_at_once_and_its_scene_line_loads_the_same() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let scene = dir.path().join("demo.toml");
    let written = std::fs::read_to_string(&scene).unwrap();
    let session = Session::start(&frost, &project).unwrap();
    let count = session.entities().unwrap().len();

    // Shown in the running game under a free name, where it was asked for.
    let name = ide_engine::free_name(&written, "player");
    assert_eq!(name, "player_2");
    let parts = json!({ "Transform": { "x": 300.0, "y": 200.0 } });
    let step = session.show_new_thing(&name, &parts).unwrap();
    let made = id_of(&session.entities().unwrap(), &name);
    assert_eq!(session.components_of(&made).unwrap()["Transform"]["x"], 300.0);
    // Undone and done again, by its name.
    session.remember_thing(3, step);
    assert!(session.move_thing_step(3, true));
    assert_eq!(session.entities().unwrap().len(), count);
    assert!(session.move_thing_step(3, false));
    assert_eq!(session.entities().unwrap().len(), count + 1);

    // Its scene lines load as the same thing in a game started from the file.
    let place = vec![("x", ide_engine::EngineValue::Number(300.0)), ("y", ide_engine::EngineValue::Number(200.0))];
    let new = ide_engine::add_thing(&written, &name, &[("Transform", place)]).unwrap();
    std::fs::write(&scene, new).unwrap();
    let again = Session::start(&frost, &project).unwrap();
    let id = id_of(&again.entities().unwrap(), &name);
    assert_eq!(parts_of(&again, &id), ["Transform"]);
    assert_eq!(again.components_of(&id).unwrap()["Transform"]["y"], 200.0);
}
