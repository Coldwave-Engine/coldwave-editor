//! Two breaks met in use, held against the real engine through the host's own commands
//! (`FROST_BIN`, or a `frost` where the editor looks; skipped without one), gone from r198 on:
//!
//! - a 3D game with physics did not export: the players beside the engine were built without
//!   3D physics, and the engine refused for the web and for this computer alike (E0518, r195);
//! - a script renamed through the editor made the game's own tests fail: the recorded runs
//!   went another way after the rename (r195).

use super::tests::{open, set_frost};
use super::{engine_export, engine_start, engine_test};
use crate::ops::Channel;
use ide_engine::{EngineExportTarget, EngineRunEvent};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

fn frost() -> Option<PathBuf> {
    let found = std::env::var("FROST_BIN")
        .ok()
        .map(PathBuf::from)
        .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
    if found.is_none() {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
    }
    found
}

/// The car game kept for the engine door's tests: a 3D game with physics, a car and joints.
fn car_game(root: &std::path::Path) {
    let source = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/car-3d");
    for name in ["game.toml", "road.toml", "drive.luau", "box.glb", "wheel.glb"] {
        std::fs::copy(source.join(name), root.join(name)).unwrap();
    }
}

/// A 3D game with physics exports for the web and for this computer, as Export does it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_3d_game_with_physics_exports_for_the_web_and_this_computer() {
    let Some(frost) = frost() else { return };
    let tmp = tempfile::tempdir().unwrap();
    let (host, root, _) = open(tmp.path());
    car_game(&root);
    let frost = Some(frost.to_string_lossy().into_owned());
    set_frost(&host, frost.as_deref().unwrap());
    for target in [EngineExportTarget::Web, EngineExportTarget::Desktop] {
        let lines = Arc::new(Mutex::new(Vec::<String>::new()));
        let heard = lines.clone();
        let channel = Channel::new(move |event: EngineRunEvent| {
            if let EngineRunEvent::Line { text } = event {
                heard.lock().unwrap().push(text);
            }
        });
        let exported =
            engine_export(&host, "main", frost.clone(), target, None, false, false, false, channel).await.unwrap();
        let said = lines.lock().unwrap().join("\n");
        assert!(!said.contains("E0518"), "{target:?}: {said}");
        assert!(exported.exported, "{target:?}: {said}");
        assert!(!exported.groups.is_empty(), "{target:?}: {said}");
        match target {
            EngineExportTarget::Desktop => assert!(exported.player.is_some_and(|p| PathBuf::from(p).is_file())),
            EngineExportTarget::Web => assert!(PathBuf::from(&exported.folder).join("index.html").is_file()),
        }
    }
    host.close_project("main");
}

/// Ballast's main script renamed through the editor: every file that names it is rewritten,
/// and the game's own tests pass after it as before it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_script_renamed_through_the_editor_keeps_the_games_tests_green() {
    let Some(frost) = frost() else { return };
    let tmp = tempfile::tempdir().unwrap();
    let (host, root, _) = open(tmp.path());
    ide_engine::create_project(&frost, "ballast", &root).unwrap();
    let frost = Some(frost.to_string_lossy().into_owned());
    set_frost(&host, frost.as_deref().unwrap());
    let before = engine_test(&host, "main", frost.clone(), None, None).await.unwrap();
    assert!(before.passed && before.failed == 0 && before.runs > 0, "{before:?}");

    engine_start(&host, "main", frost.clone()).await.unwrap();
    let renamed = super::project_files::engine_project_rename(
        &host,
        "main",
        "main.luau".into(),
        "play.luau".into(),
        false,
        false,
    )
    .await
    .unwrap();
    assert!(renamed.problem.is_none() && renamed.left.is_empty(), "{renamed:?}");
    assert!(root.join("play.luau").is_file() && !root.join("main.luau").exists());
    assert!(std::fs::read_to_string(root.join("game.toml")).unwrap().contains("play.luau"));

    let after = engine_test(&host, "main", frost.clone(), None, None).await.unwrap();
    assert!(after.passed && after.failed == 0, "{after:?}");
    assert_eq!((after.runs, after.no_replay), (before.runs, before.no_replay), "{after:?}");
    host.close_project("main");
}
