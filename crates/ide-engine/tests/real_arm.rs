//! Things under other things in a 3D game, as the editor reads them from the real engine: a
//! child's own place is counted from its parent's, and the engine says where each child is in
//! the world (`world.entities`: its place, its turn and its scale there). Skipped when no
//! `frost` is at hand (`FROST_BIN`, a `frost` on `PATH`, or the engine's checkout built beside this one).
//!
//! With `RECORD_ARM=FILE` it writes what the engine answered through the editor's door to FILE,
//! in the shape the car game's recording has (`real_car.rs`), the same moment under both of its
//! names: the browser tests' stub answers from it, and the editor's own maths of a parent's
//! frame is tested against its numbers (`e2e/fixtures/studio/arm-3d-r556.json`, r289). Made again by
//! `RECORD_ARM=$PWD/e2e/fixtures/studio/arm-3d-r556.json FROST_BIN=… cargo test -p ide-engine --test real_arm`.

mod common;

use ide_engine::{EngineValue, Session};
use serde_json::{Value, json};

/// The game as the editor's commands give it now.
fn turn(session: &Session) -> Value {
    let entities = session.entities().unwrap();
    let values: serde_json::Map<String, Value> = entities
        .iter()
        .filter_map(|thing| Some((thing.name.clone()?, json!(session.entity(&thing.id).unwrap()))))
        .collect();
    let frame = session.capture().unwrap();
    let read: Value = serde_json::from_str(&session.read("physics.read", "{}").unwrap()).unwrap();
    json!({
        "values": values,
        "entities": entities,
        "physics": session.physics().unwrap(),
        "read": read,
        "boxes": session.boxes(0, 0, frame.width, frame.height).unwrap(),
        "pick": [],
        "picks": [],
        "frame": frame,
    })
}

#[test]
fn a_child_of_a_3d_game_is_placed_from_its_parent_and_the_engine_says_where_in_the_world() {
    let Some(frost) = common::frost() else {
        return common::skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(&frost, &common::arm_game(dir.path())).unwrap();
    session.step(1).unwrap();
    let entities = session.entities().unwrap();
    let named = |name: &str| entities.iter().find(|e| e.name.as_deref() == Some(name)).unwrap().clone();
    // A thing under another names it; one under none does not, and has no place apart from its own.
    assert_eq!(named("hand").parent.as_deref(), Some("arm"));
    assert_eq!(named("tip").parent.as_deref(), Some("hand"));
    assert_eq!(named("arm").parent, None);
    // An engine that says where a child is in the world (r185 does) gives three numbers of place.
    let Some(placed) = named("hand").placed else {
        return common::skip("this engine does not say where a child is in the world");
    };
    assert_eq!(named("arm").placed, None);
    assert_eq!((placed.at.len(), placed.turn.len(), placed.scale.len()), (3, 4, 3));
    // The child's own numbers are local: not where it is in the world.
    assert!((placed.at[0] - 0.8).abs() > 0.5, "{:?}", placed.at);
    let before = turn(&session);

    // Its own place set, the engine says at once where that is in the world, and where what is under it is.
    let hand = named("hand").id;
    for (field, value) in [("x", 1.0), ("y", 0.3), ("z", 0.1)] {
        session.set(&hand, "Transform", field, &EngineValue::Number(value)).unwrap();
    }
    let after = session.entities().unwrap();
    let moved = after.iter().find(|e| e.id == hand).unwrap().placed.clone().unwrap();
    assert!((moved.at[0] - placed.at[0]).abs() > 0.05, "{:?} {:?}", moved.at, placed.at);
    assert_eq!(moved.turn, placed.turn);

    if let Ok(path) = std::env::var("RECORD_ARM") {
        let version = std::process::Command::new(&frost).arg("--version").output().unwrap();
        let said = json!({
            "engine": String::from_utf8_lossy(&version.stdout).trim(),
            "components": session.components().unwrap(),
            "step20": before,
            "step120": before,
            // The hand's own place set to these three numbers, and every thing as the engine then lists it.
            "moved": { "thing": "hand", "to": [1.0, 0.3, 0.1], "entities": after },
        });
        std::fs::write(&path, serde_json::to_string_pretty(&said).unwrap() + "\n").unwrap();
        eprintln!("recorded {path}");
    }
}
