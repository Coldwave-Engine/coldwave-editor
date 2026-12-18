//! The run kept past a moment gone back to, against the real engine, with the debugger
//! attached as the editor runs every game. Skipped when the engine's tool is not at hand.

mod common;
use common::{frost, rectangle_game, started};
use ide_engine::Session;

/// With the debugger attached, as the editor runs every game, playing on from a moment gone
/// back to goes along the run kept past it. A breakpoint set makes the game play live, so that
/// it stops there; removed, the game goes along the run kept again. A breakpoint set while the
/// game plays along a kept run ends that run at the step the game stands at, and the game goes
/// on live from there.
#[test]
fn play_goes_along_the_kept_run_with_the_debugger_attached_and_live_only_for_a_breakpoint() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    // A line with code that nothing calls: a breakpoint there is set, and never reached.
    let script = dir.path().join("demo.luau");
    let mut source = std::fs::read_to_string(&script).unwrap();
    source.push_str("\nlocal function never()\n    return 1\nend\n");
    std::fs::write(&script, &source).unwrap();
    let never = source.lines().count() as u32 - 1;
    let session = started(&frost, &project).unwrap();
    assert!(session.debug_state().unwrap().attached);
    session.set_input(0, "move_x", 1.0).unwrap();
    session.step(60).unwrap();
    session.set_input(0, "move_x", 0.0).unwrap();
    session.step(30).unwrap();
    // How far the run kept reaches: going to step 85 gets there only while it is kept.
    let reach = |session: &Session| session.seek(85).unwrap().step;

    // No breakpoint: stepped on from step 30, the game goes along the run, which stays kept.
    session.seek(30).unwrap();
    session.step(10).unwrap();
    assert_eq!(reach(&session), 85, "the run is kept with the debugger attached");

    // A breakpoint set: the game plays live from step 30, and the run after it is gone.
    session.seek(30).unwrap();
    session.debug_breakpoints(&script, &[never]).unwrap();
    session.step(10).unwrap();
    assert_eq!(reach(&session), 40, "a breakpoint set plays the game live");

    // Removed: played on to 90 again, gone back, the game goes along the run once more.
    session.debug_breakpoints(&script, &[]).unwrap();
    session.step(50).unwrap();
    session.seek(50).unwrap();
    session.step(10).unwrap();
    assert_eq!(reach(&session), 85, "with no breakpoint the run is kept again");

    // Set while the game plays along the run: the run ends where the game stands, and it goes on live.
    session.seek(30).unwrap();
    session.play(60, 1.0, |_| {});
    std::thread::sleep(std::time::Duration::from_millis(150));
    session.debug_breakpoints(&script, &[never]).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(250));
    session.pause();
    let stood = session.info().unwrap().step;
    assert!(stood > 30, "the game played on: {stood}");
    assert!(reach(&session) < 85, "the run kept ended when the breakpoint was set");
}

/// Loop: playing goes along the run kept and starts it again from its start at its end, the
/// same run every lap (the game's checksum at its end equal each time, and equal to the one
/// recorded); a key pressed in a lap ends the run kept, and so Loop.
#[test]
fn loop_plays_the_kept_run_again_from_its_start_the_same_every_lap() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = started(&frost, &project).unwrap();
    session.set_input(0, "move_x", 1.0).unwrap();
    session.step(60).unwrap();
    session.set_input(0, "move_x", 0.0).unwrap();
    session.step(30).unwrap();
    session.set_loop(true).unwrap();
    assert!(session.looping());
    session.play(60, 8.0, |_| {});
    let started = std::time::Instant::now();
    while session.laps().len() < 4 && started.elapsed() < std::time::Duration::from_secs(20) {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    session.pause();
    let laps = session.laps();
    // The first is written down where the game stood, the run as recorded; three replays follow.
    assert!(laps.len() >= 4, "{laps:?}");
    let recorded = &laps[0];
    assert!(laps.iter().all(|lap| lap == recorded), "every lap ends where the run did: {laps:?}");
    assert!(session.looping(), "a pause keeps Loop on");

    // A key pressed in a lap: the run kept is cut there, the game plays on live, Loop is over.
    session.play(60, 1.0, |_| {});
    std::thread::sleep(std::time::Duration::from_millis(150));
    session.set_input(0, "move_x", 1.0).unwrap();
    let ended = std::time::Instant::now();
    while session.looping() && ended.elapsed() < std::time::Duration::from_secs(5) {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert!(!session.looping(), "a key ends Loop");
    let after = session.laps().len();
    std::thread::sleep(std::time::Duration::from_millis(1600));
    session.pause();
    assert_eq!(session.laps().len(), after, "no lap after Loop ended");

    // With a breakpoint set the game plays live, to stop there: no run is kept to play along, no lap.
    let script = dir.path().join("demo.luau");
    let source = std::fs::read_to_string(&script).unwrap();
    let line = source.lines().position(|l| l.trim_start().starts_with("move(player")).unwrap() as u32 + 1;
    session.seek(10).unwrap();
    session.debug_breakpoints(&script, &[line]).unwrap();
    session.set_loop(true).unwrap();
    let laps = session.laps().len();
    session.play(60, 8.0, |_| {});
    std::thread::sleep(std::time::Duration::from_millis(800));
    session.pause();
    assert!(!session.looping(), "a breakpoint set ends Loop");
    assert_eq!(session.laps().len(), laps, "no lap with a breakpoint set");
}

/// Loop as the editor's setting, on from the first picture: told to the engine only where it can
/// be true. Played from step 0 nothing is kept past the game, so nothing is turned on: the game
/// plays on and never wraps an empty run. Gone back into the run played, the engine loops it.
#[test]
fn loop_told_from_step_0_turns_nothing_on_and_loops_once_a_run_is_kept_past_the_game() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = started(&frost, &project).unwrap();
    assert_eq!(session.info().unwrap().step, 0);
    // At step 0, with nothing played: not on.
    assert!(!session.loop_when_kept().unwrap(), "nothing is kept past step 0");
    assert!(!session.looping());
    // Played on: the game moves, never wraps, and no lap is written down.
    session.play(60, 4.0, |_| {});
    std::thread::sleep(std::time::Duration::from_millis(700));
    session.pause();
    let reached = session.info().unwrap().step;
    assert!(reached > 60, "the game played on from step 0: {reached}");
    assert!(session.laps().is_empty(), "no lap of an empty run: {:?}", session.laps());
    // Standing at the end of what was played: still nothing kept past it.
    assert!(!session.loop_when_kept().unwrap(), "nothing is kept past the game's own step");
    // Gone back into the run played: kept past the moment, and the engine loops it.
    session.seek(10).unwrap();
    assert!(session.loop_when_kept().unwrap(), "a run is kept past step 10");
    assert!(session.looping());
    session.play(60, 8.0, |_| {});
    let began = std::time::Instant::now();
    while session.laps().len() < 2 && began.elapsed() < std::time::Duration::from_secs(20) {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    session.pause();
    let laps = session.laps();
    assert!(laps.len() >= 2, "{laps:?}");
    assert!(laps.iter().all(|lap| lap == &laps[0]), "every lap the same: {laps:?}");
}
