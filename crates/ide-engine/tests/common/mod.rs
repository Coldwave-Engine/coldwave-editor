//! What the tests against the real engine share: the engine's tool, the games they play, and
//! a session started as the editor starts every game.
#![allow(dead_code)]

use ide_engine::{Session, create_project, find_frost};
use std::path::{Path, PathBuf};

/// A test that cannot run against this engine says why. With no engine named that is a skip,
/// as with an engine from before; with the pinned engine named (`FROST_BIN`, as the gate and the
/// maintainers' checks run it) the test fails instead: a feature the pin lacks, or a door that no
/// longer finds it (an engine that "cannot be joined" on r132), must never pass in silence.
pub fn skip(why: impl std::fmt::Display) {
    if std::env::var_os("FROST_BIN").is_some() {
        panic!("{why}: with the pinned engine (FROST_BIN) this test runs, it does not skip");
    }
    eprintln!("SKIPPED: {why}");
}

/// The engine's tool when it is at hand: `FROST_BIN`, a `frost` on `PATH`, or a checkout of the
/// engine built beside this repository.
pub fn frost() -> Option<PathBuf> {
    let beside = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../coldwave/target/release/frost");
    std::env::var("FROST_BIN")
        .ok()
        .map(PathBuf::from)
        .or_else(|| find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file))
        .or_else(|| beside.is_file().then_some(beside))
}

/// A session as the editor starts every game: with the debugger attached, for a script's
/// error (and any breakpoint) to stop at its line. An engine without a debugger refuses, and
/// the game runs as it did.
pub fn started(frost: &Path, project: &Path) -> ide_core::IdeResult<Session> {
    let session = Session::start(frost, project)?;
    let _ = session.debug_attach();
    Ok(session)
}

/// A game the engine made from `template` in `dir`; its project file.
pub fn made(frost: &Path, template: &str, dir: &Path) -> PathBuf {
    let game = create_project(frost, template, dir).unwrap_or_else(|e| panic!("{template}: {}", e.message));
    Path::new(&game.folder).join("game.toml")
}

/// A small game of rectangles kept for these tests (`tests/fixtures/first-2d`), copied into
/// `dir`; its project file.
pub fn rectangle_game(dir: &Path) -> PathBuf {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/first-2d");
    for name in ["game.toml", "demo.toml", "demo.luau"] {
        std::fs::copy(source.join(name), dir.join(name)).unwrap();
    }
    dir.join("game.toml")
}

/// A small 3D game with a car and one joint of each kind (`tests/fixtures/car-3d`), copied
/// into `dir`; its project file.
pub fn car_game(dir: &Path) -> PathBuf {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/car-3d");
    for name in ["game.toml", "road.toml", "drive.luau", "box.glb", "wheel.glb"] {
        std::fs::copy(source.join(name), dir.join(name)).unwrap();
    }
    dir.join("game.toml")
}

/// A small 3D game of things under other things kept for these tests (`tests/fixtures/arm-3d`),
/// copied into `dir`; its project file.
#[allow(dead_code)]
pub fn arm_game(dir: &Path) -> PathBuf {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/arm-3d");
    for name in ["game.toml", "arm.toml", "box.glb"] {
        std::fs::copy(source.join(name), dir.join(name)).unwrap();
    }
    dir.join("game.toml")
}
