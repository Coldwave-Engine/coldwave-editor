//! The card at a pixel (depth frame 4) is read from `frame.at` and `render.passes`: what is at
//! a pixel, the pass that drew it and the order the passes run in. Against the real engine when
//! its tool is at hand. Skipped otherwise.

mod common;
use common::{car_game, frost, made, started};
use serde_json::{Value, json};

fn at(session: &ide_engine::Session, x: u32, y: u32) -> Value {
    serde_json::from_str(&session.read("frame.at", &json!({ "x": x, "y": y }).to_string()).unwrap()).unwrap()
}

/// In 2D the hits are what was drawn there, the one in front first: each with the name the card
/// heads with, the pass that drew it, its layer and what it lets through; the passes run in the
/// order render.passes lists them.
#[test]
fn a_2d_pixel_says_what_is_drawn_there_and_by_which_pass() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &made(&frost, "ballast", dir.path())).unwrap();
    session.step(30).unwrap();
    let said = at(&session, 480, 270);
    let hits = said["hits"].as_array().unwrap();
    assert!(!hits.is_empty(), "{said}");
    // The template draws in one pass on r336 and in several, named its own way, on r375.
    let passes: Value = serde_json::from_str(&session.read("render.passes", "{}").unwrap()).unwrap();
    let names: Vec<&str> = passes["passes"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
    for hit in hits {
        assert!(hit["entity"].as_str().is_some(), "{hit}");
        assert!(hit["name"].as_str().is_some(), "{hit}");
        assert!(names.contains(&hit["pass"].as_str().unwrap_or_default()), "a pass of {names:?}: {hit}");
        assert!(hit["alpha"].as_u64().is_some_and(|a| a <= 255), "{hit}");
        assert!(hit["layer"].as_i64().is_some(), "{hit}");
    }
    // The one in front first: no hit behind stands on a higher layer than the one before it.
    let layers: Vec<i64> = hits.iter().map(|h| h["layer"].as_i64().unwrap()).collect();
    assert!(layers.windows(2).all(|w| w[0] >= w[1]), "{layers:?}");
}

/// A 3D game: a wall with a collider, and in front of it a veil that is only a mesh. The ray of
/// frame.at meets a mesh by its triangles and a body by its collider, the nearest first, each
/// with its kind: the card says "This pixel is" of a mesh's hit, "Nearest body here" of a
/// collider's, and nothing of a pixel the ray does not meet.
#[test]
fn a_3d_pixel_names_the_nearest_thing_the_ray_meets_with_what_it_met() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = car_game(dir.path());
    // Looking down -z at a wall 8 away; a veil 4 away covers the middle of the picture.
    std::fs::write(
        dir.path().join("road.toml"),
        r#"[eye]
Transform = { x = 0, y = 0, z = 0 }
Camera = { fov = 60 }

[sun]
Transform = { x = 0, y = 10, z = 0, turn = { x = -60, y = 30, z = 0 } }
Light = { kind = "sun", energy = 2 }

[wall]
Transform = { x = 0, y = 0, z = -8, sx = 20, sy = 20, sz = 1 }
Mesh = { file = "box.glb", tint = 0x8f939d }
Collider = { shape = "box", w = 1, h = 1, d = 1 }
Body = { kind = "static" }

[veil]
Transform = { x = 0, y = 0, z = -4, sx = 2, sy = 2, sz = 0.1 }
Mesh = { file = "box.glb", tint = 0xd9b98a }
"#,
    )
    .unwrap();
    std::fs::write(dir.path().join("drive.luau"), "function step(dt) end\n").unwrap();
    let session = started(&frost, &project).unwrap();
    let frame = session.capture().unwrap();
    let (w, h) = (frame.width, frame.height);
    let said = at(&session, w / 2, h / 2);
    let hits = said["hits"].as_array().unwrap();
    eprintln!("NOTE: frame.at at the middle: {said}");
    let names: Vec<&str> = hits.iter().filter_map(|h| h["name"].as_str()).collect();
    assert!(names.contains(&"wall"), "the ray meets the wall's collider: {said}");
    let wall = hits.iter().find(|h| h["name"] == "wall").unwrap();
    assert_eq!(wall["kind"], "Collider", "{wall}");
    assert!(wall["distance"].as_f64().is_some(), "{wall}");
    // The veil, which has no collider, is met first, by its mesh: the engine names the model part
    // the ray met. So a hit by a mesh is what the picture shows there, and the card says "This
    // pixel is veil"; the wall behind is met by its collider, said as a body, and comes after.
    let first = &hits[0];
    assert_eq!(first["name"], "veil", "{said}");
    assert_eq!(first["kind"], "Mesh", "{first}");
    assert!(first["part"]["mesh"].as_str().is_some(), "{first}");
    assert_eq!(first["pass"], "meshes", "{first}");
    assert!(first["distance"].as_f64().unwrap() < wall["distance"].as_f64().unwrap(), "{said}");
    // Off to the side, past the wall's edge, nothing is met: the card says nothing is there.
    let wide = at(&session, 0, 0);
    let corner: Vec<&str> = wide["hits"].as_array().unwrap().iter().filter_map(|h| h["name"].as_str()).collect();
    assert!(!corner.contains(&"veil"), "{wide}");
}
