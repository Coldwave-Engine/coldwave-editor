//! A window slower than the game, against the real engine: it is shown the game's own steps.
//!
//! The door sent a playing game every picture, and the window is handed each one in turn. A
//! window that takes 50 ms over a picture then showed twenty steps a second of a game making
//! sixty, the game running further away behind it, and every picture still to come waited in
//! memory: the "14 of 60 steps a second" a person saw in the Game view. A window that says it
//! took each picture (`Session::taken`) is sent the next only then: it shows fewer pictures,
//! each of the game as it stands, and nothing waits.

use ide_engine::EngineEvent;
use std::path::PathBuf;
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

mod common;
use common::{car_game, frost, skip, started};

/// How long the slow window takes over each picture.
const SLOW: Duration = Duration::from_millis(50);

/// What the slow window saw: the steps a second its pictures show, and how many pictures were
/// still waiting for it when the game stopped.
struct Seen {
    steps: f64,
    waiting: usize,
}

fn watched(session: &Arc<ide_engine::Session>, says_taken: bool, seconds: f64) -> Seen {
    let (sent, got) = mpsc::channel();
    session.play(60, 1.0, move |event| {
        if let EngineEvent::Frame(frame) = event {
            let _ = sent.send(frame.step);
        }
    });
    let mut shown = Vec::new();
    let began = Instant::now();
    while began.elapsed().as_secs_f64() < seconds {
        let Ok(step) = got.recv_timeout(Duration::from_millis(500)) else { continue };
        std::thread::sleep(SLOW);
        if says_taken {
            session.taken();
        }
        shown.push((Instant::now(), step));
    }
    session.pause();
    std::thread::sleep(Duration::from_millis(200));
    let waiting = got.try_iter().count();
    // The first second is the game starting to play: not counted.
    let counted: Vec<_> = shown.iter().filter(|(at, _)| at.duration_since(began).as_secs_f64() >= 1.0).collect();
    let steps = match (counted.first(), counted.last()) {
        (Some((from, a)), Some((to, b))) if to > from => f64::from(b - a) / to.duration_since(*from).as_secs_f64(),
        _ => 0.0,
    };
    Seen { steps, waiting }
}

#[test]
fn a_window_slower_than_the_game_is_shown_the_games_own_steps() {
    let Some(frost) = frost() else {
        return skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let project = std::env::var("PREVIEW_GAME").map(PathBuf::from).unwrap_or_else(|_| car_game(dir.path()));
    let session = Arc::new(started(&frost, &project).unwrap());
    if session.capture().is_err() {
        return skip("this machine draws no pictures");
    }
    // As before: a window that never says it took a picture is handed every one.
    let handed = watched(&session, false, 4.0);
    eprintln!(
        "a slow window handed every picture: {:.1} steps a second, {} pictures waiting",
        handed.steps, handed.waiting
    );
    let mut last = String::new();
    for run in 1..=3 {
        let taken = watched(&session, true, 4.0);
        eprintln!(
            "run {run}, a slow window that takes each picture: {:.1} steps a second, {} waiting",
            taken.steps, taken.waiting
        );
        // The game's sixty, less a fifth for a busy machine; never more than the one picture sent.
        if taken.steps >= 48.0 && taken.waiting <= 1 {
            return;
        }
        last = format!("{:.1} steps a second, {} pictures waiting", taken.steps, taken.waiting);
    }
    panic!("three runs in a row, a slow window that takes each picture saw {last}");
}
