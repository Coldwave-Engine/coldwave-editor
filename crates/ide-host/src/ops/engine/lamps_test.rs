//! Against the pinned engine (`FROST_BIN`): what the time of day's preview sets reaches the
//! picture. A lamp by a wall under a sun (`ide-engine/tests/fixtures/lamp-3d`), set as the
//! preview sets it at noon (the sun as written, the lamp's strength 0) and at nine at night (the
//! sun's strength 0, the lamp's own 3), drawn each time by the engine: the two pictures differ,
//! and with `COLDWAVE_LAMP_OUT` they are kept for the browser's pixel check
//! (e2e/fixtures/studio/lamp/{noon,night}.png.b64, sunHour3d.spec).

use super::tests::{open, set_frost};
use super::*;
use ide_engine::EngineValue;
use std::path::{Path, PathBuf};

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_lamps_and_the_sun_set_by_the_hour_reach_the_picture() {
    let found = std::env::var("FROST_BIN")
        .ok()
        .map(PathBuf::from)
        .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
    let Some(frost) = found else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let (host, root, _) = open(tmp.path());
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/lamp-3d");
    for name in ["game.toml", "night.toml", "box.glb"] {
        std::fs::copy(fixture.join(name), root.join(name)).unwrap();
    }
    let frost = frost.to_string_lossy().into_owned();
    set_frost(&host, &frost);
    engine_start(&host, "main", Some(frost)).await.unwrap();
    let id = |name: &str| {
        let session = host.engine.require("main").unwrap();
        session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some(name)).unwrap().id
    };
    let (sun, lamp) = (id("sun"), id("lamp"));
    let energy = |entity: &str, value: f64| {
        let (host, entity) = (host.clone(), entity.to_owned());
        async move {
            engine_set(&host, "main", entity, "Light".into(), "energy".into(), EngineValue::Number(value))
                .await
                .unwrap();
        }
    };
    let draw = || async { engine_capture(&host, "main", None).await.unwrap() };

    // Noon: the sun as the scene writes it, the lamp out.
    energy(&lamp, 0.0).await;
    let noon = draw().await;
    // Nine at night: the sun out, the lamp at its own strength.
    energy(&sun, 0.0).await;
    energy(&lamp, 3.0).await;
    let night = draw().await;
    assert_ne!(noon.png, night.png, "the hour's preview reaches the picture");
    if let Some(out) = std::env::var_os("COLDWAVE_LAMP_OUT") {
        let out = Path::new(&out);
        std::fs::write(out.join("noon.png.b64"), &noon.png).unwrap();
        std::fs::write(out.join("night.png.b64"), &night.png).unwrap();
    }
    host.close_project("main");
}
