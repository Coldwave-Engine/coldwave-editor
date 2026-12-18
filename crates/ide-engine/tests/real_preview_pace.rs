//! How fast a playing game's pictures leave the engine's door, against the real engine: the
//! editor's own speed, its share of the preview before the window's. Played at sixty pictures a
//! second for three seconds, every picture is timed by its parts (the step, the capture and,
//! inside it, the engine's draw, read back, encode and text) and serialized as the channel to
//! the window serializes it.
//!
//! What fails it is the door's regression, not a busy machine: the engine's encode is held
//! under its draw (a picture made small took 78 ms to encode against a 7 ms draw on Embers),
//! and the pictures a second are held to what the engine's own time for them allows, with a
//! fifth for the machine; a run is tried three times and one good run passes.
//!
//! `PREVIEW_GAME=/path/to/game.toml` plays another game (the maintainers' numbers are Embers'), and
//! `IDE_ENGINE_FRAME_FAST=0` asks small pictures, to see the cost both ways.

use ide_engine::{EngineEvent, EngineFrame};
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::{Duration, Instant};

mod common;
use common::{car_game, frost, skip, started};

/// One run's numbers: pictures a second, and each part's median in milliseconds.
#[allow(dead_code)] // the parts are read by their printing
#[derive(Debug)]
struct Pace {
    pictures: f64,
    steps: f64,
    /// The engine's time for a picture, from the step asked to the picture read: its median,
    /// and its mean, which is what the pictures a second can be held to.
    engine: f64,
    engine_mean: f64,
    /// The slowest in ten, and the slowest of all: a busy graphics card shows here first.
    engine_p90: f64,
    engine_worst: f64,
    step: f64,
    capture: f64,
    draw: Option<f64>,
    read: Option<f64>,
    encode: Option<f64>,
    text: Option<f64>,
    serialize: f64,
    kilobytes: f64,
}

fn quantile(mut values: Vec<f64>, q: f64) -> f64 {
    values.sort_by(f64::total_cmp);
    let at = ((values.len() as f64 * q) as usize).min(values.len().saturating_sub(1));
    values.get(at).copied().unwrap_or(f64::NAN)
}

fn median(values: Vec<f64>) -> f64 {
    quantile(values, 0.5)
}

fn part(frames: &[(EngineFrame, f64)], of: impl Fn(&ide_engine::EngineFrameTook) -> Option<f64>) -> Option<f64> {
    let values: Vec<f64> = frames.iter().filter_map(|(f, _)| f.took.as_ref().and_then(&of)).collect();
    (!values.is_empty()).then(|| median(values))
}

/// How hard the picture's deflate was asked to work, from the zlib header of its first `IDAT`
/// (`FLEVEL`: 0 the fastest, 3 the smallest); none when the text is not such a PNG.
fn deflate_level(png_base64: &str) -> Option<u8> {
    let sextet = |c: u8| match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    };
    let mut bytes = Vec::new();
    for four in png_base64.as_bytes().chunks(4).take(1024) {
        let n = four.iter().take_while(|c| **c != b'=').map(|c| sextet(*c)).collect::<Option<Vec<u8>>>()?;
        let word = n.iter().fold(0u32, |word, s| (word << 6) | u32::from(*s)) << (6 * (4 - n.len()));
        bytes.extend_from_slice(&word.to_be_bytes()[1..n.len()]);
    }
    let mut at = 8;
    while at + 10 <= bytes.len() {
        let length = u32::from_be_bytes(bytes[at..at + 4].try_into().ok()?) as usize;
        if &bytes[at + 4..at + 8] == b"IDAT" {
            return Some(bytes[at + 9] >> 6);
        }
        at += 12 + length;
    }
    None
}

fn played(session: &ide_engine::Session, seconds: f64) -> Pace {
    let (sent, got) = mpsc::channel();
    session.play(60, 1.0, move |event| {
        // What the channel to the window does with every event, timed: it is the play thread's.
        let began = Instant::now();
        let text = serde_json::to_string(&event).expect("an event serializes");
        let serialize = began.elapsed().as_secs_f64() * 1000.0;
        if let EngineEvent::Frame(frame) = event {
            drop(sent.send((frame, serialize, text.len())));
        }
    });
    // The first half second is the game starting to play: not counted.
    let warm = Instant::now() + Duration::from_millis(500);
    while Instant::now() < warm {
        let _ = got.recv_timeout(Duration::from_millis(100));
    }
    let mut frames = Vec::new();
    let mut bytes = Vec::new();
    let began = Instant::now();
    while began.elapsed().as_secs_f64() < seconds {
        if let Ok((frame, serialize, size)) = got.recv_timeout(Duration::from_millis(500)) {
            bytes.push(size as f64);
            frames.push((frame, serialize));
        }
    }
    let span = began.elapsed().as_secs_f64();
    session.pause();
    let first = frames.first().map_or(0, |(f, _)| f.step);
    let last = frames.last().map_or(0, |(f, _)| f.step);
    Pace {
        pictures: frames.len() as f64 / span,
        steps: f64::from(last - first) / span,
        engine: median(frames.iter().map(|(f, _)| f.ms).collect()),
        engine_mean: frames.iter().map(|(f, _)| f.ms).sum::<f64>() / frames.len().max(1) as f64,
        engine_p90: quantile(frames.iter().map(|(f, _)| f.ms).collect(), 0.9),
        engine_worst: quantile(frames.iter().map(|(f, _)| f.ms).collect(), 1.0),
        step: part(&frames, |t| Some(t.step)).unwrap_or(f64::NAN),
        capture: part(&frames, |t| Some(t.capture)).unwrap_or(f64::NAN),
        draw: part(&frames, |t| t.draw),
        read: part(&frames, |t| t.read),
        encode: part(&frames, |t| t.encode),
        text: part(&frames, |t| t.text),
        serialize: median(frames.iter().map(|(_, s)| *s).collect()),
        kilobytes: median(bytes) / 1024.0,
    }
}

/// The run holds: the encode is under the draw, and the pictures a second are what the
/// engine's own time allows (at most sixty), less a fifth for the machine.
fn holds(pace: &Pace) -> Result<(), String> {
    if let (Some(encode), Some(draw)) = (pace.encode, pace.draw)
        && encode > draw.max(4.0)
    {
        return Err(format!(
            "the engine's encode ({encode:.1} ms) is over its draw ({draw:.1} ms): pictures made small"
        ));
    }
    let allowed = (1000.0 / pace.engine_mean).min(60.0) * 0.8;
    if pace.pictures < allowed {
        return Err(format!(
            "{:.1} pictures a second where the engine's {:.1} ms a picture allows {allowed:.1}",
            pace.pictures, pace.engine_mean
        ));
    }
    Ok(())
}

#[test]
fn a_playing_games_pictures_leave_the_door_at_the_rate_the_engine_makes_them() {
    let Some(frost) = frost() else {
        return skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let project = std::env::var("PREVIEW_GAME").map(PathBuf::from).unwrap_or_else(|_| car_game(dir.path()));
    let session = started(&frost, &project).unwrap();
    let Ok(picture) = session.capture() else {
        return skip("this machine draws no pictures");
    };
    // An engine that can make a picture fast is asked to, and times it: deflated the fastest way.
    // (Unless this run asked small pictures on purpose, to measure the path both ways.)
    let small = std::env::var("IDE_ENGINE_FRAME_FAST").is_ok_and(|on| on == "0");
    if !small && picture.took.as_ref().is_some_and(|took| took.encode.is_some()) {
        assert_eq!(deflate_level(&picture.png), Some(0), "a picture the engine can make fast is made fast");
    }
    let mut last = String::new();
    for run in 1..=3 {
        let pace = played(&session, 3.0);
        eprintln!("preview pace, run {run}: {pace:#?}");
        match holds(&pace) {
            Ok(()) => return,
            Err(why) => last = why,
        }
    }
    panic!("three runs in a row: {last}");
}

#[test]
fn the_deflate_level_is_read_from_the_first_picture_data() {
    // A 1×1 picture as the engine makes it fast (zlib 78 01) and small (78 9C).
    let fast = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AAAAAAAABQABZHiVOAAAAABJRU5ErkJggg==";
    let small = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";
    assert_eq!(deflate_level(fast), Some(0));
    assert_eq!(deflate_level(small), Some(2));
    assert_eq!(deflate_level("not a picture"), None);
}

#[test]
fn a_run_is_held_to_the_engines_own_time_and_the_encode_to_the_draw() {
    let pace = |pictures, engine, encode| Pace {
        pictures,
        steps: 60.0,
        engine,
        engine_mean: engine,
        engine_p90: engine,
        engine_worst: engine,
        step: 0.3,
        capture: engine,
        draw: Some(9.0),
        read: Some(3.0),
        encode: Some(encode),
        text: Some(0.4),
        serialize: 0.5,
        kilobytes: 650.0,
    };
    assert!(holds(&pace(58.0, 15.0, 3.0)).is_ok());
    // A slow engine is the engine's: 20 pictures a second from 45 ms a picture holds.
    assert!(holds(&pace(20.0, 45.0, 3.0)).is_ok());
    // Pictures made small again: the encode is over the draw.
    assert!(holds(&pace(7.0, 150.0, 142.0)).unwrap_err().contains("encode"));
    // The door itself slow: 30 pictures a second where the engine allows 60.
    assert!(holds(&pace(30.0, 15.0, 3.0)).unwrap_err().contains("allows"));
}
