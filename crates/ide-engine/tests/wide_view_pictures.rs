//! Pictures of the wider view as the engine draws them, for judging against the frame: a game
//! paused fitted, widened once about the camera's middle, and moved past the camera's edge.
//! Not run with the others: `WIDE_GAME=<folder of a game> WIDE_SHOTS=<folder> cargo test -p
//! ide-engine --test wide_view_pictures -- --ignored`. Each picture is written as the engine's
//! base64 PNG (`<name>.b64`); what a click outside the camera picks is printed.

mod common;

use ide_engine::EngineView;
use std::path::{Path, PathBuf};

fn copied(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let (source, target) = (entry.path(), to.join(entry.file_name()));
        if source.is_dir() {
            copied(&source, &target);
        } else {
            std::fs::copy(&source, &target).unwrap();
        }
    }
}

#[test]
#[ignore = "writes pictures for a person to judge"]
fn the_wider_view_drawn_for_judging() {
    let (Some(frost), Ok(game), Ok(shots)) = (common::frost(), std::env::var("WIDE_GAME"), std::env::var("WIDE_SHOTS"))
    else {
        eprintln!("SKIPPED: needs `frost`, WIDE_GAME and WIDE_SHOTS");
        return;
    };
    let shots = PathBuf::from(shots);
    std::fs::create_dir_all(&shots).unwrap();
    let dir = tempfile::tempdir().unwrap();
    copied(Path::new(&game), dir.path());
    // With WIDE_OUTSIDE (a scene file's name), a crate set left of the camera, to be seen and picked there.
    if let Ok(scene) = std::env::var("WIDE_OUTSIDE") {
        let file = dir.path().join(scene);
        let mut text = std::fs::read_to_string(&file).unwrap();
        text.push_str(
            "\n[outside_crate]\nTransform = { x = -60, y = 40 }\nSprite = { image = \"art/things.png\", src_x = 0, src_y = 0, src_w = 16, src_h = 16, layer = 2 }\n",
        );
        std::fs::write(&file, text).unwrap();
    }
    let session = common::started(&frost, &dir.path().join("game.toml")).unwrap();
    // A moment in, as a person pauses it.
    session.step(90).unwrap();
    let camera = session.camera().unwrap().expect("the engine says the camera's rectangle");
    let plain = session.capture().unwrap();
    std::fs::write(shots.join("fitted.b64"), &plain.png).unwrap();
    let (w, h) = (camera.right - camera.left, camera.top - camera.bottom);
    let wide = EngineView {
        left: camera.left - w / 2.0,
        bottom: camera.bottom - h / 2.0,
        right: camera.right + w / 2.0,
        top: camera.top + h / 2.0,
    };
    let frame = session.set_view(Some(wide.clone())).unwrap();
    std::fs::write(shots.join("wide.b64"), &frame.png).unwrap();
    println!("camera {camera:?} {}x{}", plain.width, plain.height);
    println!("wide {wide:?} {}x{}", frame.width, frame.height);
    // A thing drawn outside the camera's part of the picture, and what a click on it picks.
    let (fw, fh) = (f64::from(frame.width), f64::from(frame.height));
    let inside = |x: f64, y: f64| x >= fw / 4.0 && x <= fw * 0.75 && y >= fh / 4.0 && y <= fh * 0.75;
    let boxes = session.boxes(0, 0, frame.width, frame.height).unwrap().unwrap_or_default();
    let outside = boxes.iter().find(|b| !b.fills && !inside(b.x + b.w / 2.0, b.y + b.h / 2.0) && b.w > 2.0);
    if let Some(b) = outside {
        let (x, y) = ((b.x + b.w / 2.0) as u32, (b.y + b.h / 2.0) as u32);
        let hits = session.pick(x, y, frame.width, frame.height).unwrap().unwrap_or_default();
        println!("outside the camera at ({x}, {y}) of the wide picture: {} picks {:?}", b.entity, hits.first());
    } else {
        println!("nothing drawn outside the camera");
    }
    // Moved past the camera's left edge by half its width, at its size.
    let moved = EngineView { left: camera.left - w / 2.0, right: camera.right - w / 2.0, ..camera.clone() };
    let frame = session.set_view(Some(moved.clone())).unwrap();
    std::fs::write(shots.join("moved.b64"), &frame.png).unwrap();
    println!("moved {moved:?} {}x{}", frame.width, frame.height);
}
