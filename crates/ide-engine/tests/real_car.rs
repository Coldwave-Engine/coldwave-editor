//! A 3D game's car and joints, as the editor reads them from the real engine: the car's
//! wheels typed, with what they are made of; one joint of each kind a 3D game has; the
//! camera's matrix in the picture; and the engine's own words when a thing cannot be a car.
//! Skipped when no `frost` is at hand (`FROST_BIN`, a `frost` on `PATH`, or the engine's checkout
//! built beside this one).
//!
//! With `RECORD_CAR_EYE=FILE` beside it, the recording also has step 20 as an eye of the
//! editor's own sees it (`eye20`); FILE may hold a list of eyes, the rest recorded in `more20`.
//! With `RECORD_CAR=FILE` it also writes what the engine answered through the editor's door
//! (its parts, its things and their values, the cars, joints and shapes, what it says is drawn,
//! and the picture with its matrix, at step 20 and at step 120, and its refusals) to FILE: the browser
//! tests' stub answers from that recording, `e2e/fixtures/studio/car-3d.json` (r198). Made again by
//! `RECORD_CAR=$PWD/e2e/fixtures/studio/car-3d.json FROST_BIN=… cargo test -p ide-engine --test real_car`.

mod common;

use ide_engine::{EngineEntity, EngineValue, Session};
use serde_json::{Value, json};

fn id_of(entities: &[EngineEntity], name: &str) -> String {
    entities.iter().find(|e| e.name.as_deref() == Some(name)).unwrap().id.clone()
}

/// The game as the editor's commands give it now: its things and every named one's values, its
/// cars and joints, the engine's own answer about its shapes (`physics.read`, as the editor
/// reads it for a 2D game's too), what it says is drawn in the whole picture and at the
/// picture's middle, and its picture. And what a press picks (`picks`) at the middle of each
/// thing's box, at the picture's middle, on the ground below it and in the sky above: the
/// editor's own answer (`drawn`) beside the engine's (`at`, `frame.at` as it answers it).
fn turn(session: &Session) -> Value {
    let entities = session.entities().unwrap();
    let values: serde_json::Map<String, Value> = entities
        .iter()
        .filter_map(|thing| Some((thing.name.clone()?, json!(session.entity(&thing.id).unwrap()))))
        .collect();
    let frame = session.capture().unwrap();
    let read: Value = serde_json::from_str(&session.read("physics.read", "{}").unwrap()).unwrap();
    let boxes = session.boxes(0, 0, frame.width, frame.height).unwrap();
    let (w, h) = (frame.width, frame.height);
    let mut pixels = vec![(w / 2, h / 2), (w / 2, h - 20), (w / 2, 10)];
    for thing in boxes.iter().flatten() {
        // The middle of what of its box is in the picture.
        let middle = |from: f64, size: f64, most: u32| {
            let (low, high) = (from.max(0.0), (from + size).min(f64::from(most)));
            (high > low).then_some(((low + high) / 2.0).round() as u32)
        };
        if let (Some(x), Some(y)) = (middle(thing.x, thing.w, w), middle(thing.y, thing.h, h)) {
            pixels.push((x.min(w - 1), y.min(h - 1)));
        }
    }
    pixels.dedup();
    let picks: Vec<Value> = pixels
        .into_iter()
        .map(|(x, y)| {
            let at = session.read("frame.at", &json!({ "x": x, "y": y }).to_string()).unwrap();
            let at: Value = serde_json::from_str(&at).unwrap();
            json!({ "x": x, "y": y, "drawn": session.pick(x, y, w, h).unwrap(), "at": at })
        })
        .collect();
    json!({
        "values": values,
        "entities": entities,
        "physics": session.physics().unwrap(),
        "read": read,
        "boxes": boxes,
        "pick": session.pick(w / 2, h / 2, w, h).unwrap(),
        "picks": picks,
        "frame": frame,
    })
}

#[test]
fn a_car_and_the_joints_of_a_3d_game_are_read_typed_with_the_cameras_matrix() {
    let Some(frost) = common::frost() else {
        return common::skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(&frost, &common::car_game(dir.path())).unwrap();
    let components = session.components().unwrap();
    let vehicle = components.iter().find(|c| c.name == "Vehicle").expect("a 3D game with physics lists `Vehicle`");
    let names: Vec<&str> = vehicle.fields.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(&names[..8], ["forward", "right", "brake", "handbrake", "speed", "revs", "gear", "touching"]);
    assert_eq!(names.len(), 23, "{names:?}");
    // The engine's answer gives a car's fields no reach: the editor's are the reference's.
    assert!(vehicle.fields.iter().all(|f| f.range.is_none()));

    // Twenty steps in, the car has come down on its right wheels alone.
    session.step(20).unwrap();
    let early = turn(&session);
    // The same moment looked at from an eye of the editor's own (`RECORD_CAR_EYE=FILE`, an eye
    // as JSON: the one the browser tests' drag comes to, worked out by the editor's own maths
    // from the recording), on an engine that takes one: the picture, the boxes and the picks
    // from there, for the stub to answer with.
    // The file may hold a list of eyes: the first is `eye20`, the others `more20`, in order.
    let eyes: Vec<ide_engine::EngineEye> = std::env::var("RECORD_CAR_EYE").ok().map_or_else(Vec::new, |file| {
        let said: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        let said = if said.is_array() { said } else { json!([said]) };
        serde_json::from_value(said).unwrap()
    });
    let mut seen: Vec<Value> = eyes
        .into_iter()
        .map(|eye| {
            session.set_eye(Some(eye.clone())).unwrap();
            let mut from_there = turn(&session);
            from_there["asked"] = json!(eye);
            session.set_eye(None).unwrap();
            from_there
        })
        .collect();
    let looked = (!seen.is_empty()).then(|| seen.remove(0));
    let said = session.physics().unwrap();
    assert_eq!(said.step, 20);
    let [car] = &said.vehicles[..] else { panic!("one car: {:?}", said.vehicles) };
    let entities = session.entities().unwrap();
    assert_eq!(car.entity, id_of(&entities, "car"));
    assert_eq!(car.wheels.iter().map(|w| w.touching).collect::<Vec<_>>(), [false, true, false, true]);
    assert_eq!((car.radius, car.hang, car.travel), (Some(0.3), Some(-0.2), Some(0.2)));
    assert!(car.body.is_some());
    let mut kinds: Vec<&str> = said.joints.iter().map(|joint| joint.kind.as_str()).collect();
    kinds.sort_unstable();
    assert_eq!(kinds, ["ball", "distance", "prismatic", "revolute", "weld"]);

    // The picture carries the camera's matrix: by it the door's hinge is in the picture.
    let frame = session.capture().unwrap();
    let m = frame.view_projection.clone().expect("a 3D game's picture carries the camera's matrix");
    let hinge = said.joints.iter().find(|joint| joint.kind == "revolute").unwrap();
    let clip = |row: usize| m[row] * hinge.a.x + m[4 + row] * hinge.a.y + m[8 + row] * hinge.a.z + m[12 + row];
    assert!(clip(3) > 0.0 && (clip(0) / clip(3)).abs() < 1.0 && (clip(1) / clip(3)).abs() < 1.0);

    // Driven, it reads back its speed, its gear and its wheels on the ground.
    let id = car.entity.clone();
    session.set(&id, "Vehicle", "forward", &EngineValue::Number(1.0)).unwrap();
    session.step(100).unwrap();
    let late = turn(&session);
    let values = session.entity(&id).unwrap();
    let read = |name: &str| {
        let part = values.iter().find(|c| c.component == "Vehicle").unwrap();
        part.fields.iter().find(|f| f.name == name).unwrap().value.clone()
    };
    assert!(matches!(read("speed"), EngineValue::Number(speed) if speed > 1.0), "{:?}", read("speed"));
    assert_eq!(read("gear"), EngineValue::Int(1));
    assert_eq!(read("touching"), EngineValue::Int(4));
    assert_eq!(read("drive"), EngineValue::Text("front".into()));

    // What cannot be a car is refused in the engine's own words, and is not made one.
    let fixed = session.show_part_edit("post", "Vehicle", true).unwrap_err();
    assert!(fixed.message.starts_with("E0460: entity post has a `Vehicle` on a static body"), "{}", fixed.message);
    let bare = session.show_part_edit("eye", "Vehicle", true).unwrap_err();
    assert!(bare.message.starts_with("E0461: entity eye has a `Vehicle` and no `Collider`"), "{}", bare.message);
    // A car made of what no car is stops the step, with what to write.
    session.set(&id, "Vehicle", "wheel", &EngineValue::Number(-1.0)).unwrap();
    let unmade = session.step(1).unwrap_err();
    assert!(unmade.message.starts_with("E0462: entity car has `Vehicle.wheel` -1"), "{}", unmade.message);

    if let Ok(path) = std::env::var("RECORD_CAR") {
        let version = std::process::Command::new(&frost).arg("--version").output().unwrap();
        // Who put the car where it is at step 20, of a game whose every write was kept.
        let again = tempfile::tempdir().unwrap();
        let whole = common::started(&frost, &common::car_game(again.path())).unwrap();
        let kept = whole.blame(true).unwrap();
        whole.step(20).unwrap();
        let why = json!({
            "blame": kept,
            "value": whole.blame_value(&id, "Transform", "x", 4).unwrap(),
            "made": whole.blame_entity(&id).unwrap(),
        });
        let said = json!({
            "engine": String::from_utf8_lossy(&version.stdout).trim(),
            "components": components,
            "step20": early,
            "step120": late,
            "eye20": looked,
            "more20": seen,
            "why20": why,
            "refused": { "static": fixed.message, "noCollider": bare.message, "wheel": unmade.message },
        });
        std::fs::write(&path, serde_json::to_string_pretty(&said).unwrap() + "\n").unwrap();
        eprintln!("recorded {path}");
    }
}

#[test]
fn a_2d_game_has_no_car_to_give_and_refuses_one_written_in_its_scene() {
    let Some(frost) = common::frost() else {
        return common::skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let project = common::rectangle_game(dir.path());
    let text = std::fs::read_to_string(&project).unwrap();
    std::fs::write(&project, text + "\n[physics]\n").unwrap();
    let session = common::started(&frost, &project).unwrap();
    // `Vehicle` is not among a 2D game's parts, so the editor has none to offer there.
    assert!(session.components().unwrap().iter().all(|c| c.name != "Vehicle"));
    assert!(session.show_part_edit("player", "Vehicle", true).is_err());
    // And its picture carries no matrix, with no car to draw.
    assert_eq!(session.capture().unwrap().view_projection, None);
    assert!(session.physics().unwrap().vehicles.is_empty());
    drop(session);

    // Written into its scene by hand, the game does not load, and the engine says why.
    let scene = dir.path().join("demo.toml");
    let written = std::fs::read_to_string(&scene).unwrap();
    std::fs::write(&scene, ide_engine::add_part(&written, "player", "Vehicle").unwrap()).unwrap();
    let refused = common::started(&frost, &project).map(drop).unwrap_err();
    assert!(refused.message.contains("E0459"), "{}", refused.message);
}
