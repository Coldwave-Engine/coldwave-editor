//! An eye of the editor's own on a 3D game, against the real engine (r188 on; its picture's
//! size and flat views, r191 on): the picture, the
//! picks and the boxes are asked from where the editor looks, the game's own camera is not
//! moved, and nothing of the game is changed by looking: its checksum and the edits it keeps
//! are what they were. Skipped when no `frost` is at hand (`FROST_BIN`, a `frost` on `PATH`, or the
//! engine's checkout built beside this one), and on an engine from before the eye.

mod common;

use ide_engine::{EngineEye, EngineValue};
use serde_json::Value;

/// An eye at `at`, turned by `turn`, seeing `fov` degrees (the game camera's when none), at the frame's size.
fn eye(at: [f64; 3], turn: [f64; 4], fov: Option<f64>) -> EngineEye {
    EngineEye { at, turn, fov, ortho: None, width: None, height: None }
}

fn number(values: &[ide_engine::EngineComponentValues], part: &str, field: &str) -> f64 {
    let part = values.iter().find(|c| c.component == part).unwrap();
    match part.fields.iter().find(|f| f.name == field).unwrap().value {
        EngineValue::Number(n) => n,
        EngineValue::Int(n) => n as f64,
        ref other => panic!("{field} is {other:?}"),
    }
}

#[test]
fn the_editor_looks_at_a_3d_game_from_an_eye_of_its_own_and_the_game_is_not_changed() {
    let Some(frost) = common::frost() else {
        return common::skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(&frost, &common::car_game(dir.path())).unwrap();
    session.step(20).unwrap();
    let read = |method: &str| -> Value { serde_json::from_str(&session.read(method, "{}").unwrap()).unwrap() };
    let entities = session.entities().unwrap();
    let camera = entities.iter().find(|e| e.name.as_deref() == Some("eye")).expect("the car game's camera");
    let own = session.entity(&camera.id).unwrap();
    let t = |field: &str| number(&own, "Transform", field);
    let game = eye([t("x"), t("y"), t("z")], [t("qx"), t("qy"), t("qz"), t("qw")], Some(number(&own, "Camera", "fov")));
    let (checksum, edits) = (read("world.checksum"), read("input.history"));
    let plain = session.capture().unwrap();
    let matrix = plain.view_projection.clone().expect("a 3D game's picture carries the camera's matrix");

    // From the game camera's own place the eye sees what the camera sees.
    let same = match session.set_eye(Some(game.clone())) {
        Ok(frame) => frame,
        Err(refused) if refused.message.starts_with("E0413") => {
            return common::skip(format!("this engine takes no eye: {}", refused.message));
        }
        Err(other) => panic!("{other:?}"),
    };
    let close = |a: &[f64], b: &[f64]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-4);
    assert!(close(same.view_projection.as_ref().unwrap(), &matrix), "{:?} {matrix:?}", same.view_projection);
    assert_eq!((same.width, same.height), (plain.width, plain.height));

    // From above the car, looking straight down: another matrix, and the car is picked in the
    // picture's middle, where that eye sees it.
    let entities = session.entities().unwrap();
    let car = entities.iter().find(|e| e.name.as_deref() == Some("car")).unwrap();
    let values = session.entity(&car.id).unwrap();
    let c = |field: &str| number(&values, "Transform", field);
    let half = std::f64::consts::FRAC_1_SQRT_2;
    let above = eye([c("x"), c("y") + 6.0, c("z")], [-half, 0.0, 0.0, half], Some(40.0));
    let frame = session.set_eye(Some(above.clone())).unwrap();
    let from_above = frame.view_projection.clone().unwrap();
    assert!(!close(&from_above, &matrix));
    let hits = session.pick(frame.width / 2, frame.height / 2, frame.width, frame.height).unwrap().unwrap();
    assert_eq!(hits.first().and_then(|hit| hit.name.as_deref()), Some("car"), "{hits:?}");
    let boxes = session.boxes(0, 0, frame.width, frame.height).unwrap().unwrap();
    assert!(boxes.iter().any(|b| b.entity == car.id), "{boxes:?}");
    // A read of the picture asked through the editor's door is asked of the picture on screen.
    let asked = format!("{{\"x\":{},\"y\":{}}}", frame.width / 2, frame.height / 2);
    let at: Value = serde_json::from_str(&session.read("frame.at", &asked).unwrap()).unwrap();
    assert_eq!(at["hits"][0]["name"], "car", "{at}");
    // A picture drawn again is still that eye's: it is the editor's until it lets go.
    assert!(close(session.capture().unwrap().view_projection.as_ref().unwrap(), &from_above));

    // The game's own camera stands where it stood, and nothing of the game was changed by
    // looking: the same checksum, the same edits kept.
    let after = session.entity(&camera.id).unwrap();
    assert_eq!(after, own);
    assert_eq!(read("world.checksum"), checksum);
    assert_eq!(read("input.history"), edits);

    // Let go, the picture is the game camera's again.
    let back = session.set_eye(None).unwrap();
    assert!(close(back.view_projection.as_ref().unwrap(), &matrix));
    assert_eq!(read("world.checksum"), checksum);

    // What is asked of an eye that is no eye is refused in the engine's words, and the picture
    // stays the game camera's.
    let bad = eye([0.0, 0.0, 0.0], [0.0, 0.0, 0.0, 1.0], Some(0.0));
    let refused = session.set_eye(Some(bad)).unwrap_err();
    assert!(refused.message.starts_with("E0413: frame.capture: \"eye.fov\" is 0"), "{}", refused.message);
    assert!(close(session.capture().unwrap().view_projection.as_ref().unwrap(), &matrix));
}

#[test]
fn playing_shows_the_game_camera_s_own_picture_again() {
    let Some(frost) = common::frost() else {
        return common::skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(&frost, &common::car_game(dir.path())).unwrap();
    let matrix = session.capture().unwrap().view_projection.unwrap();
    let Ok(looked) = session.set_eye(Some(eye([0.0, 9.0, 0.0], [0.0, 0.0, 0.0, 1.0], None))) else {
        return common::skip("this engine takes no eye");
    };
    let from_eye = looked.view_projection.unwrap();
    let close = |a: &[f64], b: &[f64]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-4);
    assert!(!close(&from_eye, &matrix));
    session.play(30, 1.0, |_| {});
    session.pause();
    // Played, the picture is the game camera's own: an eye is for looking about while paused.
    let now = session.capture().unwrap().view_projection.unwrap();
    assert!(!close(&now, &from_eye), "{now:?}");
}

#[test]
fn each_read_of_the_picture_may_name_an_eye_with_its_picture_s_size_and_the_game_is_not_changed() {
    let Some(frost) = common::frost() else {
        return common::skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(&frost, &common::car_game(dir.path())).unwrap();
    session.step(20).unwrap();
    let read = |method: &str| -> Value { serde_json::from_str(&session.read(method, "{}").unwrap()).unwrap() };
    let (checksum, edits) = (read("world.checksum"), read("input.history"));
    let plain = session.capture().unwrap();
    let entities = session.entities().unwrap();
    let car = entities.iter().find(|e| e.name.as_deref() == Some("car")).unwrap();
    let values = session.entity(&car.id).unwrap();
    let c = |field: &str| number(&values, "Transform", field);
    let half = std::f64::consts::FRAC_1_SQRT_2;
    // Straight down over the car, its picture 400 by 700: taller than the frame is.
    let above = EngineEye {
        width: Some(400),
        height: Some(700),
        ..eye([c("x"), c("y") + 6.0, c("z")], [-half, 0.0, 0.0, half], Some(40.0))
    };
    let drawn = match session.capture_from(Some(&above)) {
        Ok(frame) => frame,
        Err(refused) if refused.message.starts_with("E0413") => {
            return common::skip(format!("this engine takes no picture size with an eye: {}", refused.message));
        }
        Err(other) => panic!("{other:?}"),
    };
    // Drawn at exactly the size asked, never shrunk to the frame's shape.
    assert_eq!((drawn.width, drawn.height), (400, 700));
    let matrix = drawn.view_projection.clone().unwrap();
    // The picture asked alone: the next is the game camera's, as nothing is kept.
    let next = session.capture().unwrap();
    assert_eq!((next.width, next.height), (plain.width, plain.height));
    assert_eq!(next.view_projection, plain.view_projection);

    // What it shows, drawn or not: the same size and matrix.
    let view = session.frame_view(Some(&above)).unwrap();
    assert_eq!((view.width, view.height), (400, 700));
    let close = |a: &[f64], b: &[f64]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-4);
    assert!(close(view.view_projection.as_ref().unwrap(), &matrix));
    let own = session.frame_view(None).unwrap();
    assert_eq!((own.width, own.height), (plain.width, plain.height));

    // Its pixels picked and boxed: the car at its middle, in its own pixels.
    let hits = session.pick_from(200, 350, 400, 700, Some(&above)).unwrap().unwrap();
    assert_eq!(hits.first().and_then(|hit| hit.name.as_deref()), Some("car"), "{hits:?}");
    let boxes = session.boxes_from(0, 0, 400, 700, Some(&above), None).unwrap().unwrap();
    let held = boxes.iter().find(|b| b.entity == car.id).expect("the car is boxed");
    assert!(held.x < 200.0 && held.x + held.w > 200.0 && held.y < 350.0 && held.y + held.h > 350.0, "{held:?}");

    // Kept as the editor's own, its size comes with it to every question.
    let kept = session.set_eye(Some(above.clone())).unwrap();
    assert_eq!((kept.width, kept.height), (400, 700));
    let hits = session.pick(200, 350, 400, 700).unwrap().unwrap();
    assert_eq!(hits.first().and_then(|hit| hit.name.as_deref()), Some("car"));
    let at: Value = serde_json::from_str(&session.read("frame.at", r#"{"x":200,"y":350}"#).unwrap()).unwrap();
    assert_eq!(at["hits"][0]["name"], "car", "{at}");
    session.set_eye(None).unwrap();

    // Flat from above (`ortho`, r191): ten units from the picture's bottom to its top, no
    // perspective (w is 1 for every point), and the car still in its middle.
    let top = EngineEye { fov: None, ortho: Some(10.0), at: [c("x"), c("y") + 100.0, c("z")], ..above.clone() };
    let flat = session.capture_from(Some(&top)).unwrap();
    assert_eq!((flat.width, flat.height), (400, 700));
    let m = flat.view_projection.clone().unwrap();
    assert!((m[3], m[7], m[11], m[15]) == (0.0, 0.0, 0.0, 1.0), "{m:?}");
    // Ten units over 700 pixels: a unit up the world's -z is 70 pixels up the picture.
    assert!((m[9] * 350.0 + 70.0).abs() < 1e-3, "{m:?}");
    let hits = session.pick_from(200, 350, 400, 700, Some(&top)).unwrap().unwrap();
    assert_eq!(hits.first().and_then(|hit| hit.name.as_deref()), Some("car"), "{hits:?}");
    let view = session.frame_view(Some(&top)).unwrap();
    assert_eq!(view.view_projection.as_ref(), Some(&m));

    // Nothing of the game was changed by looking.
    assert_eq!(read("world.checksum"), checksum);
    assert_eq!(read("input.history"), edits);
}
