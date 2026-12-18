//! A game of ninety thousand things against the real engine: what the door costs when the
//! world is large, and that the editor's reads beside a playing game leave it its rate.
//!
//! The game is written here (a field its script fills: 60,000 lamps and 28,000 people with no
//! name, 2,000 cars with one), never copied from a showpiece. The city it stands for opened to
//! an empty Game view on 3 Dec 2026: the editor asked the engine once for every nameless thing
//! (69,794 `world.get`, each with the 38 KB list of parts asked again), and the picture and
//! Play waited behind them at the engine's one door.
//!
//! Held here: the first picture comes within a stated time of the game's start; the count of
//! things is an answer of a line; a thing's values are read without the parts being listed
//! again; and a game played while the editor reads beside it as it does now (the count twice
//! a second, a picked thing's values ten times) keeps four fifths of the pictures it makes
//! alone. A run is tried three times and one good run passes: a busy machine slows both.
//!
//! With an engine that makes a playing game's picture behind its step (`frame.capture` with
//! `behind`, `game.step` without the checksum): the game shows at least
//! [`PLAYED_AT_LEAST`] pictures a second while the editor reads beside it as it does then (the
//! world's revision twice a second, a picked thing's values ten times), and the whole list of
//! things is never read while nothing is made or named.

use ide_engine::{EngineEvent, EngineValue};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

mod common;
use common::{frost, skip, started};

const LAMPS: usize = 60_000;
const WALKERS: usize = 28_000;
const CARS: usize = 2_000;
/// The scene's ground, and what the script makes.
const THINGS: usize = 1 + LAMPS + WALKERS + CARS;

/// The first picture of the large game, from the start of its engine: generous for a busy
/// machine, and a hundredth of what the editor's own questions used to add.
const FIRST_PICTURE: Duration = Duration::from_secs(15);
/// Of the pictures a second the game makes alone, what it keeps while the editor reads.
const SHARE: f64 = 0.8;
/// Pictures a second a large game shows while the editor reads beside it, from an engine that
/// makes them behind the step: the editor asks for sixty, and a person sees thirty as smooth.
const PLAYED_AT_LEAST: f64 = 30.0;
/// How a claim the machine could not reach in a run says so; the gate shows these lines.
const NOT_JUDGED: &str = "NOT JUDGED";

/// Writes the large game into `dir`; its project file.
fn large_game(dir: &Path) -> PathBuf {
    let write = |name: &str, text: String| std::fs::write(dir.join(name), text).unwrap();
    write(
        "game.toml",
        "title = \"Large field\"\nscene = \"field.toml\"\nscripts = [\"field.luau\"]\nseed = 7\n\n\
         [window]\nsize = [480, 270]\nbackground = 0x05060c\n\n\
         [components]\nLamp = { glow = 0.0 }\nCar = { lane = 0, speed = 0.0 }\nWalker = { turn = 0.0 }\n"
            .to_owned(),
    );
    write(
        "field.toml",
        "[ground]\nTransform = { x = 240, y = 8 }\nRect = { w = 480, h = 16, color = 0x20242c }\n".to_owned(),
    );
    write(
        "field.luau",
        format!(
            r#"-- Lamps that stand, people that stand, and cars with names that drive.
local LAMPS, WALKERS, CARS = {LAMPS}, {WALKERS}, {CARS}

function on_scene(name)
    for i = 1, LAMPS do
        spawn({{ Transform = {{ x = (i * 37) % 480, y = 20 + (i * 91) % 240 }}, Rect = {{ w = 1, h = 1, color = 0xffb020 }}, Lamp = {{ glow = (i % 7) / 7 }} }})
    end
    for i = 1, WALKERS do
        spawn({{ Transform = {{ x = (i * 53) % 480, y = 20 + (i * 29) % 240 }}, Rect = {{ w = 1, h = 2, color = 0x8a8f96 }}, Walker = {{ turn = i % 4 }} }})
    end
    for i = 1, CARS do
        spawn({{ name = "car_" .. i, Transform = {{ x = (i * 11) % 480, y = 20 + (i % 120) * 2 }}, Rect = {{ w = 3, h = 2, color = 0xff3a5c }}, Car = {{ lane = i % 120, speed = 20 + i % 40 }} }})
    end
end

function step(dt)
    for i = 1, CARS do
        local car = find("car_" .. i)
        if car then
            set(car, "Transform", "x", (get(car, "Transform", "x") + get(car, "Car", "speed") * dt) % 480)
        end
    end
end
"#
        ),
    );
    dir.join("game.toml")
}

/// Plays for `seconds`, the first half second left out, and gives the pictures of its best
/// second: the most that arrived in any one second of it. Another program on the machine only
/// takes pictures away, now and then; what the editor's reads cost the game they cost in every
/// second, so the best second still holds them (as the engine's own timing tests take a pass's
/// least time over many frames, not one sample or the mean).
fn pictures_a_second(session: &ide_engine::Session, seconds: f64) -> f64 {
    let (sent, got) = mpsc::channel();
    session.play(60, 1.0, move |event| {
        if let EngineEvent::Frame(frame) = event {
            let _ = sent.send(frame.step);
        }
    });
    let warm = Instant::now() + Duration::from_millis(500);
    while Instant::now() < warm {
        let _ = got.recv_timeout(Duration::from_millis(100));
    }
    let (began, mut arrived) = (Instant::now(), Vec::new());
    while began.elapsed().as_secs_f64() < seconds {
        if got.recv_timeout(Duration::from_millis(500)).is_ok() {
            arrived.push(began.elapsed().as_secs_f64());
        }
    }
    session.pause();
    best_second(&arrived)
}

/// The most of `arrived` (seconds from the start, in order) that fall in any one second.
fn best_second(arrived: &[f64]) -> f64 {
    let mut best = 0;
    let mut first = 0;
    for (last, at) in arrived.iter().enumerate() {
        while at - arrived[first] >= 1.0 {
            first += 1;
        }
        best = best.max(last + 1 - first);
    }
    f64::from(u32::try_from(best).unwrap_or(u32::MAX))
}

#[test]
fn the_best_second_counts_the_pictures_of_its_busiest_second() {
    assert_eq!(best_second(&[]), 0.0);
    // Thirty a second, with a second in the middle where another program took twenty away.
    let mut arrived: Vec<f64> = (0..30).map(|i| f64::from(i) * 0.033).collect();
    arrived.extend((0..10).map(|i| 1.05 + f64::from(i) * 0.1));
    arrived.extend((0..30).map(|i| 2.1 + f64::from(i) * 0.033));
    assert_eq!(best_second(&arrived), 30.0);
    // A game slowed in every second is slow in its best one: a picture each 51 ms.
    let slow: Vec<f64> = (0..60).map(|i| f64::from(i) * 0.051).collect();
    assert_eq!(best_second(&slow), 20.0);
}

#[test]
fn a_large_game_shows_its_first_picture_in_a_stated_time_and_is_counted_in_a_line() {
    let Some(frost) = frost() else {
        return skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let project = large_game(dir.path());
    let began = Instant::now();
    let session = started(&frost, &project).unwrap();
    let Ok(picture) = session.capture() else {
        return skip("this machine draws no pictures");
    };
    let first = began.elapsed();
    eprintln!("large world: first picture {:.2} s after the engine was started", first.as_secs_f64());
    assert_eq!((picture.width, picture.height), (480, 270));
    assert!(first < FIRST_PICTURE, "the first picture took {first:?}, over {FIRST_PICTURE:?}");

    // How many things there are, and how many have a part, is an answer of a line each.
    let total = session.read("world.query", r#"{"limit":0}"#).unwrap();
    assert!(total.len() < 200, "{total}");
    assert!(total.contains(&format!("\"total\":{THINGS}")), "{total}");
    let lamps = session.read("world.query", r#"{"with":["Lamp"],"fields":[],"limit":0}"#).unwrap();
    assert!(lamps.len() < 200 && lamps.contains(&format!("\"total\":{LAMPS}")), "{lamps}");
    // The things with a part are listed by id alone: smaller than the whole list by far.
    let cars = session.read("world.query", &format!(r#"{{"with":["Car"],"fields":[],"limit":{CARS}}}"#)).unwrap();
    let cars: serde_json::Value = serde_json::from_str(&cars).unwrap();
    assert_eq!(cars["entities"].as_array().map(Vec::len), Some(CARS));
    assert_eq!(cars["entities"][0]["components"], serde_json::json!({}));

    // The whole list is every thing, once; it is megabytes, which is why it is not read often
    // (in pages, from an engine that pages it).
    let things = session.entities().unwrap();
    assert_eq!(things.len(), THINGS);
    assert_eq!(things.iter().filter(|thing| thing.name.is_none()).count(), LAMPS + WALKERS);
    let listed = session.asked_of("world.entities");
    assert!(listed.calls >= 1);
    assert!(listed.bytes > 2_000_000, "{listed:?}");
    let counted = session.asked_of("world.query");
    assert!(
        counted.bytes < listed.bytes / 20,
        "the counts and one part's list {counted:?} against the list {listed:?}"
    );

    // A thing's values, for two hundred things: the parts are listed once at most, not once a thing.
    let before = session.asked_of("world.components").calls;
    for thing in things.iter().filter(|thing| thing.name.is_none()).step_by(400).take(200) {
        let values = session.entity(&thing.id).unwrap();
        assert_eq!(values.first().map(|part| part.component.as_str()), Some("Transform"));
    }
    assert_eq!(session.asked_of("world.get").calls, 200);
    assert!(session.asked_of("world.components").calls <= before + 1, "the parts were listed again for a thing");
    // A field set by hand, of a thing with a name and of one with none: the list is not read
    // again to name them, and each write lands on its own thing.
    let car = things.iter().find(|thing| thing.name.as_deref() == Some("car_7")).unwrap();
    let walker = things.iter().rfind(|thing| thing.name.is_none()).unwrap();
    session.set(&car.id, "Car", "speed", &EngineValue::Number(77.0)).unwrap();
    session.set(&walker.id, "Walker", "turn", &EngineValue::Number(3.5)).unwrap();
    assert_eq!(
        session.asked_of("world.entities").calls,
        listed.calls,
        "the whole list was read again for a write by hand"
    );
    let value = |id: &str, part: &str| {
        let parts = session.entity(id).unwrap();
        let part = parts.into_iter().find(|p| p.component == part).unwrap();
        format!("{:?}", part.fields.last().unwrap().value)
    };
    assert!(value(&car.id, "Car").contains("77"), "{}", value(&car.id, "Car"));
    assert!(value(&walker.id, "Walker").contains("3.5"), "{}", value(&walker.id, "Walker"));
    // In the order the game declares them, as before: the engine's parts, then the game's own.
    let lamp = things.iter().find(|thing| thing.name.is_none()).unwrap();
    let parts: Vec<String> = session.entity(&lamp.id).unwrap().into_iter().map(|part| part.component).collect();
    assert_eq!(parts, ["Transform", "Rect", "Lamp"]);
}

#[test]
fn a_large_game_keeps_its_rate_while_the_editor_reads_beside_it() {
    let Some(frost) = frost() else {
        return skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let session = Arc::new(started(&frost, &large_game(dir.path())).unwrap());
    if session.capture().is_err() {
        return skip("this machine draws no pictures");
    }
    let things = session.entities().unwrap();
    let picked = things.iter().find(|thing| thing.name.as_deref() == Some("car_7")).unwrap().id.clone();
    let mut last = String::new();
    for run in 1..=3 {
        let alone = pictures_a_second(&session, 3.0);
        // The editor beside it, as `live.ts` and `thingsRead.ts` read a playing game: how many
        // things there are twice a second, the picked thing's values ten times a second.
        let on = Arc::new(AtomicBool::new(true));
        // Counted before the reader starts, so every one of its reads is after them.
        let (lists, gets) = (session.asked_of("world.entities").calls, session.asked_of("world.get").calls);
        let reader = {
            let (session, on, picked) = (session.clone(), on.clone(), picked.clone());
            std::thread::spawn(move || {
                let mut tick = 0u32;
                while on.load(Ordering::Relaxed) {
                    let _ = session.entity(&picked);
                    if tick.is_multiple_of(5) {
                        let _ = session.read("world.query", r#"{"limit":0}"#);
                    }
                    tick += 1;
                    std::thread::sleep(Duration::from_millis(100));
                }
                tick
            })
        };
        let read = pictures_a_second(&session, 3.0);
        on.store(false, Ordering::Relaxed);
        let ticks = reader.join().unwrap();
        eprintln!(
            "large world, run {run}: {alone:.1} pictures a second alone, {read:.1} with the editor reading ({ticks} ticks)"
        );
        // The reads were made, every tick's, and none of them was the whole list. A loaded machine
        // makes fewer ticks than the thirty of three seconds: the reads are judged against the
        // ticks it made, and a few of them at least.
        assert!(ticks >= 5, "the editor's reader made {ticks} ticks in three seconds");
        let made = session.asked_of("world.get").calls - gets;
        assert!(made >= u64::from(ticks), "{made} reads of the picked thing for {ticks} ticks");
        assert_eq!(session.asked_of("world.entities").calls, lists);
        if read >= alone * SHARE {
            return;
        }
        last = format!(
            "{read:.1} pictures a second with the editor reading, under {SHARE} of the {alone:.1} it makes alone"
        );
    }
    panic!("three runs in a row: {last}");
}

#[test]
fn a_large_game_plays_at_thirty_pictures_a_second_and_its_list_is_not_read_while_nothing_is_made() {
    let Some(frost) = frost() else {
        return skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let session = Arc::new(started(&frost, &large_game(dir.path())).unwrap());
    if session.capture().is_err() {
        return skip("this machine draws no pictures");
    }
    // An engine from before the revision makes no picture behind the step either.
    let Ok(revision) = session.read("world.revision", "{}") else {
        return skip("this engine says no revision of the world");
    };
    let revision: serde_json::Value = serde_json::from_str(&revision).unwrap();
    assert_eq!(revision["count"], serde_json::json!(THINGS));
    let things = session.entities().unwrap();
    assert_eq!(things.len(), THINGS);
    // Read in pages that grow to 8,000 (named.rs), each with its things' parts: 90,001 things in
    // thirteen answers, none holding the engine long. The parts of a lamp come with the list.
    assert_eq!(session.asked_of("world.entities").calls, 13, "{:?}", session.asked_of("world.entities"));
    let lamp = things.iter().find(|thing| thing.name.is_none()).unwrap();
    assert_eq!(lamp.parts.as_deref(), Some(&["Transform".to_owned(), "Rect".to_owned(), "Lamp".to_owned()][..]));
    let picked = things.iter().find(|thing| thing.name.as_deref() == Some("car_7")).unwrap().id.clone();
    let mut last = String::new();
    for run in 1..=3 {
        // What the machine gives the game alone in this run: the thirty a second is judged only
        // when the game reaches it alone, as the engine's own gate judges no absolute speed on a
        // busy machine. That reading costs the game nothing is judged in every run.
        let alone = pictures_a_second(&session, 3.0);
        let on = Arc::new(AtomicBool::new(true));
        let reader = {
            let (session, on, picked) = (session.clone(), on.clone(), picked.clone());
            std::thread::spawn(move || {
                let (mut tick, mut moved) = (0u32, 0u32);
                let first = session.read("world.revision", "{}").unwrap();
                let first = serde_json::from_str::<serde_json::Value>(&first).unwrap()["revision"].clone();
                while on.load(Ordering::Relaxed) {
                    let _ = session.entity(&picked);
                    if tick.is_multiple_of(5) {
                        let now = session.read("world.revision", "{}").unwrap();
                        moved +=
                            u32::from(serde_json::from_str::<serde_json::Value>(&now).unwrap()["revision"] != first);
                    }
                    tick += 1;
                    std::thread::sleep(Duration::from_millis(100));
                }
                (tick, moved)
            })
        };
        let (lists, steps, captures) = (
            session.asked_of("world.entities").calls,
            session.asked_of("game.step"),
            session.asked_of("frame.capture"),
        );
        let rate = pictures_a_second(&session, 3.0);
        on.store(false, Ordering::Relaxed);
        let (ticks, moved) = reader.join().unwrap();
        // Each call's time at the door over this run, as the door log says it.
        let each = |method: &str, before: ide_engine::Asked| {
            let now = session.asked_of(method);
            (now.ms - before.ms) / (now.calls - before.calls).max(1) as f64
        };
        eprintln!(
            "large world, played behind, run {run}: {alone:.1} pictures a second alone, {rate:.1} with the editor reading \
             ({ticks} ticks); game.step {:.1} ms and frame.capture {:.1} ms a call at the door",
            each("game.step", steps),
            each("frame.capture", captures)
        );
        // Values are written as the cars drive, and nothing is made: the revision held, and the list was not read.
        assert_eq!(moved, 0, "the revision moved while nothing was made");
        assert_eq!(session.asked_of("world.entities").calls, lists, "the whole list was read while the game played");
        let judged = alone >= PLAYED_AT_LEAST;
        if rate >= alone * SHARE && (!judged || rate >= PLAYED_AT_LEAST) {
            if !judged {
                // Past the test's capture, so the gate's log says it of a run that passes too.
                let _ = writeln!(
                    std::io::stderr(),
                    "{NOT_JUDGED}: the machine gave the large game {alone:.1} pictures a second alone, under \
                     {PLAYED_AT_LEAST}: the {PLAYED_AT_LEAST} a second while the editor reads is not judged in this run \
                     (with the editor reading it kept {rate:.1}, at least {SHARE} of alone)"
                );
            }
            return;
        }
        last = if rate < alone * SHARE {
            format!(
                "{rate:.1} pictures a second with the editor reading, under {SHARE} of the {alone:.1} it makes alone"
            )
        } else {
            format!("{rate:.1} pictures a second with the editor reading, under {PLAYED_AT_LEAST}")
        };
    }
    panic!("three runs in a row: {last}");
}
