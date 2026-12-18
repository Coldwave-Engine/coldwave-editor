//! The game's picture wider than its camera, as the editor's zoom and pan beyond the camera ask
//! for it: the engine draws the part of the world asked for at the camera's own scale, says it
//! back, picks in it, and the camera's rectangle stays the one it always answers. Needs the
//! engine's tool (`FROST_BIN`, a `frost` on PATH, or a checkout beside this repository), else skipped.

mod common;

use ide_engine::EngineView;

#[test]
fn a_view_wider_than_the_camera_is_drawn_picked_in_and_given_back() {
    let Some(frost) = common::frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(&frost, &common::rectangle_game(dir.path())).unwrap();
    let camera = session.camera().unwrap().expect("the engine says the camera's rectangle");
    let plain = session.capture().unwrap();
    // Twice as wide and tall, about the same middle.
    let (w, h) = (camera.right - camera.left, camera.top - camera.bottom);
    let wide = EngineView {
        left: camera.left - w / 2.0,
        bottom: camera.bottom - h / 2.0,
        right: camera.right + w / 2.0,
        top: camera.top + h / 2.0,
    };
    let frame = session.set_view(Some(wide.clone())).unwrap();
    assert_eq!(frame.view.as_ref(), Some(&wide), "the view drawn is said back");
    assert_eq!((frame.width, frame.height), (2 * plain.width, 2 * plain.height), "at the camera's scale");
    // The camera's rectangle is still the camera's.
    assert_eq!(session.camera().unwrap(), Some(camera.clone()));
    // The player, at world (120, 118), is picked where the wide picture draws it.
    let scale = f64::from(plain.width) / w;
    let (x, y) = (((120.0 - wide.left) * scale) as u32, ((wide.top - 118.0) * scale) as u32);
    let hits = session.pick(x, y, frame.width, frame.height).unwrap().unwrap();
    assert_eq!(hits.first().and_then(|hit| hit.name.as_deref()), Some("player"), "{hits:?}");
    // And back to the camera's own picture.
    let back = session.set_view(None).unwrap();
    assert_eq!((back.width, back.height), (plain.width, plain.height));
}

#[test]
fn playing_shows_the_camera_s_own_view_again() {
    let Some(frost) = common::frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(&frost, &common::rectangle_game(dir.path())).unwrap();
    let camera = session.camera().unwrap().expect("the engine says the camera's rectangle");
    let plain = session.capture().unwrap();
    let w = camera.right - camera.left;
    let wide = EngineView { left: camera.left - w, right: camera.right, ..camera.clone() };
    assert_eq!(session.set_view(Some(wide)).unwrap().width, 2 * plain.width);
    // Played a moment: the pictures are the camera's, and so is the one after it stops.
    let (sent, said) = std::sync::mpsc::channel();
    session.play(60, 1.0, move |event| {
        let _ = sent.send(event);
    });
    let _ = said.recv_timeout(std::time::Duration::from_secs(5));
    session.pause();
    let after = session.capture().unwrap();
    assert_eq!((after.width, after.height), (plain.width, plain.height));
    assert_eq!(after.view.as_ref(), Some(&camera));
}

#[test]
fn a_thing_outside_the_camera_is_drawn_and_picked_in_the_wider_view() {
    let Some(frost) = common::frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = common::rectangle_game(dir.path());
    // A box set left of where the camera looks.
    let scene = dir.path().join("demo.toml");
    let mut text = std::fs::read_to_string(&scene).unwrap();
    text.push_str(
        "\n[outside]\nTransform = { x = -200, y = 200 }\nRect = { w = 40, h = 40, color = 0x35c3d6, layer = 2 }\n",
    );
    std::fs::write(&scene, text).unwrap();
    let session = common::started(&frost, &project).unwrap();
    let camera = session.camera().unwrap().expect("the engine says the camera's rectangle");
    assert!(camera.left > -180.0, "the box is outside the camera: {camera:?}");
    let plain = session.capture().unwrap();
    let scale = f64::from(plain.width) / (camera.right - camera.left);
    // Twice as wide, to the camera's left.
    let w = camera.right - camera.left;
    let wide = EngineView { left: camera.left - w, ..camera.clone() };
    let frame = session.set_view(Some(wide.clone())).unwrap();
    let (x, y) = (((-200.0 - wide.left) * scale) as u32, ((wide.top - 200.0) * scale) as u32);
    let hits = session.pick(x, y, frame.width, frame.height).unwrap().unwrap();
    assert_eq!(hits.first().and_then(|hit| hit.name.as_deref()), Some("outside"), "{hits:?}");
}
