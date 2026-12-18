//! The kept moment against the real engine, when its tool is at hand (as `real_engine.rs`:
//! `FROST_BIN`, a `frost` on `PATH`, or a checkout of the engine built beside this repository).

use ide_engine::{EngineValue, Session, create_project, find_frost};
use std::path::{Path, PathBuf};

fn frost() -> Option<PathBuf> {
    let beside = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../coldwave/target/release/frost");
    std::env::var("FROST_BIN")
        .ok()
        .map(PathBuf::from)
        .or_else(|| find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file))
        .or_else(|| beside.is_file().then_some(beside))
}

/// A game the engine made from `template` in `dir`; its project file.
fn made(frost: &Path, template: &str, dir: &Path) -> PathBuf {
    let game = create_project(frost, template, dir).unwrap_or_else(|e| panic!("{template}: {}", e.message));
    Path::new(&game.folder).join("game.toml")
}

/// What was played is kept with the moment it came to, and a new start of the game comes
/// back to that same moment by playing it again; a game whose files changed since cannot,
/// and stands at its start.
#[test]
fn a_kept_moment_is_come_back_to_and_a_changed_game_says_it_cannot() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "pong", dir.path());
    let first = Session::start(&frost, &project).unwrap();
    first.set_input(0, "move", 1.0).unwrap();
    first.set_input(1, "move", -1.0).unwrap();
    first.step(40).unwrap();
    first.set_input(0, "move", 0.0).unwrap();
    first.step(77).unwrap();
    let kept = first.moment(1, Default::default()).unwrap();
    let left = first.info().unwrap();
    assert_eq!((kept.step, kept.checksum.as_str()), (117, left.checksum.as_str()));
    drop(first);
    let file = dir.path().join("kept").join("moment.json");
    kept.write(&file).unwrap();
    let kept = ide_engine::KeptMoment::read(&file).expect("it reads back");
    assert_eq!(kept.shown().step, 117);

    // The tape drawn with no window comes to the same world, and its pictures are the session's.
    let tape = dir.path().join("kept").join("tape.toml");
    std::fs::write(&tape, &kept.recording).unwrap();
    let (pictures, came_to) =
        ide_engine::draw_run(&frost, &project, &dir.path().join("strip"), kept.step, Some(&tape)).unwrap();
    assert_eq!(came_to.as_deref(), Some(left.checksum.as_str()));
    assert!(pictures.len() >= 20 && pictures.last().unwrap().0 <= 117, "{}", pictures.len());

    let again = Session::start(&frost, &project).unwrap();
    let frame = again.come_back(&kept, None, false).unwrap().expect("the same game comes back to the same moment");
    assert_eq!(frame.step, 117);
    assert_eq!(again.info().unwrap().checksum, left.checksum);
    drop(again);

    // The ball starts elsewhere now: the tape cannot come to that world.
    let court = project.parent().unwrap().join("court.toml");
    let text = std::fs::read_to_string(&court).unwrap();
    let moved = ide_engine::write_value(&text, "ball", "Transform", "y", &EngineValue::Number(40.0)).unwrap();
    std::fs::write(&court, moved).unwrap();
    let (_, came_to) =
        ide_engine::draw_run(&frost, &project, &dir.path().join("strip2"), kept.step, Some(&tape)).unwrap();
    assert_ne!(came_to.as_deref(), Some(left.checksum.as_str()), "the tape no longer comes to that world");
    let changed = Session::start(&frost, &project).unwrap();
    assert_eq!(changed.come_back(&kept, None, false).unwrap(), None);
    assert_eq!(changed.info().unwrap().step, 0, "it stands at its start");
}
