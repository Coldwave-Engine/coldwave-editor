//! What the real engine says of a game's assets, through the editor's read door
//! (`Session::read`): every file the game loads (`assets.sources`), and what the cook makes of
//! one (`assets.cooked`): an atlas's page and frames, a model's parts. The Assets tab draws
//! only these answers. Skipped when no `frost` is at hand (`FROST_BIN`, a `frost` on `PATH`).
//!
//! With `RECORD_ASSETS=FILE` it also writes the answers to FILE: the browser test's stub
//! answers from that recording, `e2e/fixtures/studio/assets-cooked-r556.json`. Made again by
//! `RECORD_ASSETS=$PWD/e2e/fixtures/studio/assets-cooked-r556.json FROST_BIN=… cargo test -p ide-engine --test real_assets`.
//!
//! With `RECORD_SOURCES=FILE` the second test writes what the engine reads of a file's source note
//! (`assets.sources`, `assets.from`) for the car game with a note beside two of its files, as a
//! person and a service would leave them: the Sources view's stub answers from it,
//! `e2e/fixtures/studio/sources-r556.json`.

mod common;

use serde_json::{Value, json};

fn read(session: &ide_engine::Session, method: &str, params: Value) -> Value {
    let said = session.read(method, &params.to_string()).unwrap_or_else(|e| panic!("{method}: {}", e.message));
    serde_json::from_str(&said).unwrap()
}

fn paths(sources: &Value) -> Vec<String> {
    sources["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap().to_owned()).collect()
}

#[test]
fn the_real_engine_lists_the_assets_a_game_loads_and_what_the_cook_makes_of_each() {
    let Some(frost) = common::frost() else {
        return common::skip("no `frost` tool found (set FROST_BIN)");
    };

    // A model: each part with its mesh, material, vertices, triangles and what was left out.
    let dir = tempfile::tempdir().unwrap();
    let car = common::started(&frost, &common::car_game(dir.path())).unwrap();
    let car_sources = read(&car, "assets.sources", json!({}));
    let listed = paths(&car_sources);
    assert!(listed.contains(&"box.glb".to_owned()) && listed.contains(&"wheel.glb".to_owned()), "{listed:?}");
    let model = read(&car, "assets.cooked", json!({ "path": "box.glb" }));
    assert_eq!(model["importer"], "model");
    assert_eq!(model["frames"], Value::Null);
    assert_eq!(
        model["parts"],
        json!([{ "part": 0, "mesh": "mesh 0", "material": "material 0", "vertices": 24, "triangles": 12, "left_out": 0,
          "paint": {
            "base_color": [1.0, 1.0, 1.0, 1.0], "metallic": 0.0, "roughness": f64::from(0.8_f32),
            "emissive": [0.0, 0.0, 0.0], "alpha_mode": "opaque", "alpha_cutoff": 0.5,
            "double_sided": false, "base_color_texture": null, "metallic_roughness_texture": null,
            "normal_texture": null, "normal_scale": 1.0, "occlusion_texture": null,
            "occlusion_strength": 1.0, "emissive_texture": null,
            "uv": { "offset": [0.0, 0.0], "rotation": 0.0, "scale": [1.0, 1.0] }
          }
        }])
    );
    let wheel = read(&car, "assets.cooked", json!({ "path": "wheel.glb" }));
    // A file the game does not load is refused, in words naming those it does.
    let refused = car.read("assets.cooked", &json!({ "path": "nope.png" }).to_string()).unwrap_err();
    assert!(refused.message.contains("nope.png"), "{}", refused.message);
    drop(car);

    // An atlas cut from one sheet: its page and every frame on it, by name and rectangle.
    let dir = tempfile::tempdir().unwrap();
    let project = common::made(&frost, "ballast", dir.path());
    let folder = project.parent().unwrap();
    std::fs::write(
        folder.join("art/hero.atlas.toml"),
        "sheet = \"hero.png\"\ngrid = [16, 24]\nnames = [\"idle\", \"run_0\", \"run_1\", \"run_2\", \"run_3\", \"jump\", \"fall\", \"hurt\"]\n",
    )
    .unwrap();
    let text = std::fs::read_to_string(&project).unwrap();
    let named = text.replace("images = [\"art/things.png\"]", "images = [\"art/things.png\", \"art/hero.atlas.toml\"]");
    assert_ne!(named, text, "the template's images list moved");
    std::fs::write(&project, named).unwrap();
    let game = common::started(&frost, &project).unwrap();
    let sources = read(&game, "assets.sources", json!({}));
    let listed = paths(&sources);
    for file in ["art/hero.atlas.toml", "art/hero.png", "art/tiles.png", "sounds/jump.wav"] {
        assert!(listed.contains(&file.to_owned()), "{file} is not in {listed:?}");
    }
    let atlas = read(&game, "assets.cooked", json!({ "path": "art/hero.atlas.toml" }));
    assert_eq!(atlas["importer"], "atlas");
    assert_eq!((atlas["picture"]["width"].as_u64(), atlas["picture"]["height"].as_u64()), (Some(128), Some(24)));
    let frames = atlas["frames"].as_array().unwrap();
    assert_eq!(frames.len(), 8);
    // Each frame also says its page, pivot, turn and trim (r483); a grid's frames are whole, upright, on page 0.
    let frame = |name: &str, x: u32| {
        let trim = json!({ "x": 0, "y": 0, "w": 16, "h": 24 });
        json!({ "name": name, "x": x, "y": 0, "w": 16, "h": 24, "page": 0, "pivot": null, "rotated": false, "trim": trim })
    };
    assert_eq!(frames[0], frame("idle", 0));
    assert_eq!(frames[1], frame("run_0", 16));
    // A picture: its size alone. A sound: no cook, every field null.
    let tiles = read(&game, "assets.cooked", json!({ "path": "art/tiles.png" }));
    assert_eq!(tiles["importer"], "image");
    assert!(tiles["picture"]["width"].as_u64().is_some());
    let sound = read(&game, "assets.cooked", json!({ "path": "sounds/jump.wav" }));
    assert_eq!((sound["importer"].clone(), sound["frames"].clone()), (Value::Null, Value::Null));

    if let Ok(file) = std::env::var("RECORD_ASSETS") {
        let recorded = json!({
            "car": { "sources": car_sources, "cooked": { "box.glb": model, "wheel.glb": wheel } },
            "ballast": { "sources": sources, "cooked": {
                "art/hero.atlas.toml": atlas, "art/tiles.png": tiles, "sounds/jump.wav": sound,
            } },
        });
        std::fs::write(file, serde_json::to_string_pretty(&recorded).unwrap() + "\n").unwrap();
    }
}

#[test]
fn the_real_engine_reads_where_each_file_came_from_by_its_note() {
    let Some(frost) = common::frost() else {
        return common::skip("no `frost` tool found (set FROST_BIN)");
    };
    // The car game, with a note beside wheel.glb (brought, from where) and box.glb (made by a
    // service: which, its model, what was asked, the seed), as a person and a service leave them.
    let dir = tempfile::tempdir().unwrap();
    let project = common::car_game(dir.path());
    std::fs::write(dir.path().join("wheel.glb.from.toml"), "by = \"brought\"\nfrom = \"a model pack from a friend\"\n")
        .unwrap();
    std::fs::write(
        dir.path().join("box.glb.from.toml"),
        "by = \"service\"\nservice = \"stub\"\nmodel = \"box-maker\"\nasked = \"a box\"\nseed = 7\n",
    )
    .unwrap();
    let car = common::started(&frost, &project).unwrap();
    let sources = read(&car, "assets.sources", json!({}));
    let by =
        |path: &str| sources["files"].as_array().unwrap().iter().find(|f| f["path"] == path).map(|f| f["by"].clone());
    assert_eq!(
        (by("wheel.glb"), by("box.glb"), by("drive.luau")),
        (Some(json!("brought")), Some(json!("service")), Some(json!("hand")))
    );
    let mut from = serde_json::Map::new();
    for path in ["wheel.glb", "box.glb", "drive.luau"] {
        from.insert(path.to_owned(), read(&car, "assets.from", json!({ "path": path })));
    }
    assert_eq!(from["wheel.glb"]["note"]["from"], "a model pack from a friend");
    assert_eq!(from["box.glb"]["note"]["seed"], 7);
    assert_eq!(from["drive.luau"]["note"], Value::Null);

    if let Ok(file) = std::env::var("RECORD_SOURCES") {
        let version = std::process::Command::new(&frost).arg("--version").output().unwrap();
        let recorded = json!({
            "engine": String::from_utf8_lossy(&version.stdout).trim(),
            "made": "crates/ide-engine/tests/fixtures/car-3d over frost serve's streams, with a note beside wheel.glb (by = brought, from) and box.glb (by = service, service, model, asked, seed), as a person and a service would leave them: assets.sources and assets.from of each file (real_assets.rs, RECORD_SOURCES).",
            "sources": sources,
            "from": from,
        });
        std::fs::write(file, serde_json::to_string_pretty(&recorded).unwrap() + "\n").unwrap();
    }
}
