//! Where the game's things are written and what each is under, as the typed entity carries
//! them from `world.entities`, against the real engine.

use ide_engine::Session;

mod common;
use common::{frost, rectangle_game};

const ARM: &str = "\n[arm]\nTransform = { x = 10, y = 4 }\nRect = { w = 4, h = 4 }\nParent = { of = \"player\" }\n";

fn add(dir: &std::path::Path, name: &str, more: &str) {
    let file = dir.join(name);
    std::fs::write(&file, std::fs::read_to_string(&file).unwrap() + more).unwrap();
}

#[test]
fn a_thing_says_what_it_is_under_where_it_is_written_and_where_it_is_placed() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    add(dir.path(), "demo.toml", ARM);
    let session = Session::start(&frost, &project).unwrap();
    let scene = std::fs::read_to_string(dir.path().join("demo.toml")).unwrap();
    let line_of = |name: &str| scene.lines().position(|line| line == format!("[{name}]")).unwrap() as u32 + 1;
    let entities = session.entities().unwrap();
    let of = |name: &str| entities.iter().find(|e| e.name.as_deref() == Some(name)).unwrap();
    let player = of("player");
    assert_eq!(
        (player.parent.as_deref(), player.file.as_deref(), player.line),
        (None, Some("demo.toml"), Some(line_of("player")))
    );
    assert_eq!(player.placed, None, "a thing under nothing is where its own place says");
    let arm = of("arm");
    assert_eq!(
        (arm.parent.as_deref(), arm.file.as_deref(), arm.line),
        (Some("player"), Some("demo.toml"), Some(line_of("arm")))
    );
    // Under a placed parent: ten to the right of it and four up, in the world.
    let (placed, body) = (arm.placed.as_ref().expect("placed in the world"), session.entity("player").unwrap());
    let at = |field: &str| {
        let transform = body.iter().find(|part| part.component == "Transform").unwrap();
        match transform.fields.iter().find(|one| one.name == field).unwrap().value {
            ide_engine::EngineValue::Number(n) => n,
            ide_engine::EngineValue::Int(n) => n as f64,
            ref other => panic!("{other:?}"),
        }
    };
    assert!(
        (placed.at[0] - (at("x") + 10.0)).abs() < 1e-3 && (placed.at[1] - (at("y") + 4.0)).abs() < 1e-3,
        "{placed:?}"
    );
    assert!(!placed.turn.is_empty() && !placed.scale.is_empty(), "{placed:?}");
    // A thing a script makes is written in no file.
    let made = session.spawn(None, &serde_json::json!({ "Transform": { "x": 1.0, "y": 2.0 } })).unwrap();
    let entities = session.entities().unwrap();
    let made = entities.iter().find(|e| e.id == made).unwrap();
    assert_eq!((made.file.as_deref(), made.line, made.parent.as_deref()), (None, None, None));
}
