//! A running game moved to another engine, as choosing another engine in Settings does: the
//! new engine is played the input the game was given, to the step it stood at, and the two
//! worlds' checksums say whether it is the same game there. Needs the engine's tool (`FROST_BIN`,
//! else skipped); `FROST_OTHER` names a second build to move to (else the same one again).

use ide_engine::{Followed, Session, create_project};
use std::path::PathBuf;

fn frost(name: &str) -> Option<PathBuf> {
    std::env::var(name).ok().map(PathBuf::from).filter(|frost| frost.is_file())
}

#[test]
fn a_game_moved_to_another_engine_is_played_there_to_where_it_stood() {
    let Some(first) = frost("FROST_BIN") else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let other = frost("FROST_OTHER").unwrap_or_else(|| first.clone());
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("pong");
    create_project(&first, "pong", &folder).unwrap();
    let project = folder.join("game.toml");

    // The game on the first engine: played with a paddle held for a while.
    let before = Session::start(&first, &project).unwrap();
    before.step(30).unwrap();
    before.set_input(0, "move", 1.0).unwrap();
    before.step(20).unwrap();
    before.set_input(0, "move", 0.0).unwrap();
    before.step(30).unwrap();
    let was = before.info().unwrap();
    let history = before.history().unwrap();
    assert_eq!(was.step, 80);
    assert!(!history.held.is_empty(), "the input it was given is on its record");

    // The other engine is played the same input to the same step.
    let after = Session::start(&other, &project).unwrap();
    after.follow(&history, &mut Followed::default()).unwrap();
    let now = after.info().unwrap();
    assert_eq!(now.step, was.step);
    if other == first {
        assert_eq!(now.checksum, was.checksum, "the same engine comes to the same world");
    } else {
        // Two builds may or may not agree; whichever they do, the editor says it from these.
        eprintln!(
            "MOVED {} -> {}: same world at step {}: {}",
            first.display(),
            other.display(),
            was.step,
            now.checksum == was.checksum
        );
    }
    // Put back to its start, the game on the new engine is at step 0.
    after.reset().unwrap();
    assert_eq!(after.info().unwrap().step, 0);
}
