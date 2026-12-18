//! How many draws a step's picture took, as the Profiler's head and the dock line say it,
//! against the real engine when its tool is at hand. Skipped otherwise.

mod common;
use common::{frost, made, started};

fn record_draws(session: &ide_engine::Session, step: u32) -> Option<u64> {
    let params = serde_json::json!({ "from": step, "to": step, "spans": true }).to_string();
    let said: serde_json::Value = serde_json::from_str(&session.read("profile.steps", &params).unwrap()).unwrap();
    said["steps"].as_array()?.last()?["counters"]["draw_calls"].as_u64()
}

/// One picture of a step: the picture's own count (`profile.frame`, the dock line) and the
/// step's record (`profile.steps`) are one number. The same step drawn again, as a paused
/// game is, adds its draws to the step's record and not to the picture's, so the editor says
/// the picture's (F2: "20 draws" in the head, "10 draws" in the dock line, for step 127).
#[test]
fn a_steps_picture_says_its_own_draws_however_often_it_is_drawn() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "ballast", dir.path());
    let session = started(&frost, &project).unwrap();
    let at = session.step(127).unwrap().step;
    session.capture().unwrap();
    let picture = session.profile().unwrap().draws.map(u64::from);
    assert!(picture.is_some_and(|n| n > 0), "{picture:?}");
    let Some(once) = record_draws(&session, at) else {
        eprintln!("SKIPPED: this engine keeps no draws in a step's record");
        return;
    };
    assert_eq!(Some(once), picture, "one picture: one number");
    // Drawn again where it stands: the picture says the same; the step's record sums them.
    session.capture().unwrap();
    assert_eq!(session.profile().unwrap().draws.map(u64::from), picture);
    let twice = record_draws(&session, at).unwrap();
    assert!(twice >= once, "{twice} after {once}");
    if twice != once {
        eprintln!("NOTE: the engine's step record adds every picture of a step: {once} then {twice}");
    }
}
