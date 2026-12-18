//! The run of a game and going back along it, against the real engine: seeking, a drag along
//! the rail, the moments kept, what a step cost, a run kept as a test. Skipped when the
//! engine's tool is not at hand.

use ide_engine::{EngineValue, Session};
use std::process::Command;

mod common;
use common::{frost, made, rectangle_game, started};

#[test]
fn seeking_back_gives_the_same_game_as_the_first_time() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &rectangle_game(dir.path())).unwrap();
    let action = session.info().unwrap().actions.first().cloned().expect("the game has an input action");
    session.step(20).unwrap();
    session.set_input(0, &action, 1.0).unwrap();
    session.step(25).unwrap();
    session.set_input(0, &action, 0.0).unwrap();
    let then = session.step(15).unwrap();
    assert_eq!(then.step, 60);
    session.set_input(0, &action, 1.0).unwrap();
    session.step(120).unwrap();

    let frame = session.seek(60).unwrap();
    assert_eq!(frame.step, 60);
    let again = session.info().unwrap();
    assert_eq!((again.step, again.checksum.as_str()), (60, then.checksum.as_str()));
    // The tape is played over from here: going on with nothing held is a game of its own.
    assert_eq!(session.step(1).unwrap().step, 61);
}

/// A drag goes back and forth along all that was played: every moment is the game it was
/// the first time, and the seek that ends the drag cuts the tape there.
#[test]
fn a_drag_along_the_rail_keeps_what_was_played_until_it_ends() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &rectangle_game(dir.path())).unwrap();
    let action = session.info().unwrap().actions.first().cloned().expect("the game has an input action");
    session.step(20).unwrap();
    session.set_input(0, &action, 1.0).unwrap();
    let at_45 = session.step(25).unwrap().checksum;
    session.set_input(0, &action, 0.0).unwrap();
    let at_60 = session.step(15).unwrap().checksum;
    session.set_input(0, &action, 1.0).unwrap();
    let at_180 = session.step(120).unwrap().checksum;
    let now = || {
        let info = session.info().unwrap();
        (info.step, info.checksum)
    };

    // Back, then forward past where it went back to (while the key is held), then to the end.
    assert_eq!(session.scrub(60).unwrap().step, 60);
    assert_eq!(now(), (60, at_60.clone()));
    assert_eq!(session.scrub(45).unwrap().step, 45);
    assert_eq!(now(), (45, at_45));
    assert_eq!(session.scrub(180).unwrap().step, 180);
    assert_eq!(now(), (180, at_180));
    // Past the end is the end: nothing was played there.
    assert_eq!(session.scrub(999).unwrap().step, 180);

    // The drag ends: the game stands there, and what came after is kept until it moves on.
    assert_eq!(session.seek(60).unwrap().step, 60);
    assert_eq!(now(), (60, at_60.clone()));
    assert_eq!(session.history().unwrap().step, 60);
    assert_eq!(session.scrub(180).unwrap().step, 180);
    // A key pressed at 60 is new input: a new run from there.
    session.seek(60).unwrap();
    session.set_input(0, &action, 0.0).unwrap();
    assert_eq!(session.scrub(180).unwrap().step, 60);
}

/// A drag ended while who wrote what is asked for but not known from the start: the game is
/// played from its start, and still to the step the pointer let go at, not to where the drag
/// last stood.
#[test]
fn a_drag_ended_while_writes_are_half_known_still_ends_where_it_was_let_go() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &rectangle_game(dir.path())).unwrap();
    // A game that has not kept who writes what from its start (the editor keeps it from there).
    session.blame(false).unwrap();
    session.step(100).unwrap();
    let at_150 = session.step(50).unwrap().checksum;
    session.step(50).unwrap();
    let Ok(blame) = session.blame(true) else {
        common::skip("this engine does not say who wrote a value");
        return;
    };
    assert!(!blame.whole);
    assert_eq!(session.scrub(40).unwrap().step, 40);
    assert_eq!(session.seek(150).unwrap().step, 150);
    assert_eq!(stands(&session), (150, at_150));
    assert!(session.blame(true).unwrap().whole);
}

/// The timeline's lanes read through the door every read goes through: the events a game
/// sent, each with its step, and what each step took with where the time of one went; an
/// engine that does not say what a step took refuses with E0412.
#[test]
fn the_events_and_the_cost_of_each_step_are_read_through_the_door() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "pong", &dir.path().join("pong"));
    let session = started(&frost, &project).unwrap();
    session.step(120).unwrap();
    let read = |method: &str, params: serde_json::Value| -> Result<serde_json::Value, String> {
        session
            .read(method, &params.to_string())
            .map(|said| serde_json::from_str(&said).unwrap())
            .map_err(|e| e.message)
    };
    let events = read("events.since", serde_json::json!({})).unwrap();
    let sent = events["events"].as_array().unwrap();
    assert!(sent.iter().any(|e| e["name"] == "serve" && e["step"].as_u64().is_some_and(|s| s <= 120)), "{events}");
    let made = events["made"].as_u64().unwrap();
    assert_eq!(read("events.since", serde_json::json!({ "after": made })).unwrap()["events"], serde_json::json!([]));

    match read("profile.steps", serde_json::json!({ "from": 100, "worst": 1 })) {
        Err(refused) if refused.starts_with("E0412") => eprintln!("NOTE: this engine does not say what a step took"),
        Err(refused) => panic!("{refused}"),
        Ok(costs) => {
            let steps = costs["steps"].as_array().unwrap();
            assert_eq!(steps.first().unwrap()["step"], 100, "{costs}");
            assert_eq!(steps.last().unwrap()["step"], 120, "{costs}");
            assert!(steps.iter().all(|s| s["ms"].as_f64().is_some_and(|ms| ms >= 0.0)), "{costs}");
            let worst = &costs["worst"][0];
            let spans = worst["spans"].as_array().unwrap();
            assert!(spans.iter().any(|span| span["name"] == "step"), "{costs}");
            // An engine that nests its spans: each under the one it ran inside, a script's callback at its line.
            if spans.iter().any(|span| span.get("parent").is_some()) {
                let callback = spans.iter().find(|span| span["name"] == "step()").expect("a script's step()");
                let parent = &spans[callback["parent"].as_u64().unwrap() as usize];
                assert!(parent["name"].as_str().unwrap().starts_with("script "), "{costs}");
                assert!(callback["at"].as_str().is_some_and(|at| at.contains(".luau:")), "{costs}");
                let summed =
                    read("profile.steps", serde_json::json!({ "buckets": 2, "worst": 0, "totals": true })).unwrap();
                let totals = summed["totals"]["spans"].as_array().unwrap();
                assert!(totals.iter().any(|span| span["name"].as_str().unwrap().starts_with("script ")), "{summed}");
            }
            // One stretch a column: the slowest step of each, from an engine that cuts them.
            match read("profile.steps", serde_json::json!({ "buckets": 4, "worst": 0 })) {
                Err(refused) if refused.starts_with("E0413") => eprintln!("NOTE: this engine lists steps only"),
                Err(refused) => panic!("{refused}"),
                Ok(cut) => {
                    let stretches = cut["buckets"].as_array().unwrap();
                    assert_eq!(stretches.len(), 4, "{cut}");
                    assert_eq!(stretches.last().unwrap()["to"], 120, "{cut}");
                    for stretch in stretches {
                        let (from, to, step) = (&stretch["from"], &stretch["to"], &stretch["step"]);
                        assert!(from.as_u64() <= step.as_u64() && step.as_u64() <= to.as_u64(), "{cut}");
                        assert!(stretch["ms"].as_f64().is_some_and(|ms| ms >= 0.0), "{cut}");
                    }
                }
            }
            // Gone back: the steps after where the game stands are not this game's.
            session.seek(30).unwrap();
            let back = read("profile.steps", serde_json::json!({ "worst": 0 })).unwrap();
            assert_eq!(back["steps"].as_array().unwrap().last().unwrap()["step"], 30, "{back}");
        }
    }
}

/// The watched value's row reads a field over the run the project records, through the door:
/// in stretches, or step by step, played again aside; the game it reads from is not moved.
#[test]
fn a_field_is_read_over_the_run_without_moving_the_game() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &rectangle_game(dir.path())).unwrap();
    session.step(120).unwrap();
    let before = stands(&session);
    let player = session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some("player"));
    let Some(player) = player else { panic!("the fixture has a player") };
    let asked = serde_json::json!({ "entity": "player", "component": "Transform", "field": "x", "from": 0, "to": 120, "buckets": 4 });
    let said = match session.read("world.series", &asked.to_string()) {
        Err(refused) if refused.message.starts_with("E0412") => {
            return eprintln!("NOTE: this engine does not read a field over the run");
        }
        other => other.unwrap(),
    };
    let said: serde_json::Value = serde_json::from_str(&said).unwrap();
    let stretches = said["buckets"].as_array().unwrap();
    assert_eq!(stretches.len(), 4, "{said}");
    assert_eq!(stretches.last().unwrap()["to"], 120, "{said}");
    let by_step =
        serde_json::json!({ "entity": player.id, "component": "Transform", "field": "x", "from": 118, "to": 120 });
    let said: serde_json::Value =
        serde_json::from_str(&session.read("world.series", &by_step.to_string()).unwrap()).unwrap();
    let values = said["values"].as_array().unwrap();
    assert_eq!(values.iter().map(|v| v["step"].as_u64().unwrap()).collect::<Vec<_>>(), [118, 119, 120]);
    assert_eq!(values.last().unwrap()["value"], stretches.last().unwrap()["last"], "{said}");
    assert_eq!(stands(&session), before);
    // It is the run the project records: the game put at that step of it holds the last value.
    session.seek_recorded(120).unwrap();
    let now = serde_json::json!({ "entity": player.id, "component": "Transform" });
    let now: serde_json::Value = serde_json::from_str(&session.read("world.get", &now.to_string()).unwrap()).unwrap();
    assert_eq!(values.last().unwrap()["value"], now["components"]["Transform"]["x"], "{now}");
}

/// The world's step and checksum now.
fn stands(session: &Session) -> (u32, String) {
    let info = session.info().unwrap();
    (info.step, info.checksum)
}

/// Going back in a long game puts a kept moment back and steps on from it, and the game is
/// the one it was the first time; only before the first kept moment is it played from its start.
#[test]
fn going_back_starts_from_the_nearest_kept_moment_and_is_the_same_game() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &rectangle_game(dir.path())).unwrap();
    session.step(300).unwrap();
    session.set_input(0, "move_x", 1.0).unwrap();
    session.step(500).unwrap();
    if session.keyframes() == 0 {
        common::skip("this `frost` keeps no snapshots (game.snapshot)");
        return;
    }
    session.set_input(0, "jump", 1.0).unwrap();
    let at_900 = session.step(100).unwrap().checksum;
    session.set_input(0, "jump", 0.0).unwrap();
    session.step(500).unwrap();
    let at_1500 = session.step(100).unwrap().checksum;
    // One taken at the start before the game was first stepped (so a moment of the first ten
    // seconds is put back, not played again from the start), and one for each ten seconds
    // passed: at 800 and at 1400.
    assert_eq!(session.keyframes(), 3);

    // Back: from the moment kept at 800, which a start from the beginning would have let go.
    // (Every count below is one more than without it: the keyframe at the start always stays.)
    session.scrub(900).unwrap();
    assert_eq!(stands(&session), (900, at_900.clone()));
    assert_eq!(session.keyframes(), 3);
    session.scrub(1500).unwrap();
    assert_eq!(stands(&session), (1500, at_1500.clone()));
    // Before the first ten seconds the start's keyframe is put back; a drag keeps the others.
    session.scrub(100).unwrap();
    assert_eq!(session.keyframes(), 3);
    session.scrub(1500).unwrap();
    assert_eq!(stands(&session), (1500, at_1500));
    assert_eq!(session.keyframes(), 3);
    // The drag ends: the moments kept of the time after it stay with the run kept after it.
    session.seek(900).unwrap();
    assert_eq!(stands(&session), (900, at_900));
    assert_eq!(session.keyframes(), 3);
    assert_eq!(session.history().unwrap().step, 900);
    // New input from there lets the ones after it go: the start's and 800's stay.
    session.set_input(0, "jump", 0.0).unwrap();
    assert_eq!(session.keyframes(), 2);
    assert!(session.winds_quickly());
}

/// A change made to the running game by hand is on no tape: one moment is kept right after it,
/// and going back to after the change starts there and still has it.
#[test]
fn a_change_by_hand_is_never_stepped_across() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &rectangle_game(dir.path())).unwrap();
    session.step(700).unwrap();
    if session.keyframes() == 0 {
        common::skip("this `frost` keeps no snapshots (game.snapshot)");
        return;
    }
    session.step(50).unwrap();
    session.set("platform", "Transform", "x", &EngineValue::Number(300.0)).unwrap();
    // The one at the start and the one at 700 stay, of the game before the change (put back, the
    // engine says the change is not in it); one is kept of the game with the change, and going
    // back after it starts there.
    assert_eq!(session.keyframes(), 3);
    session.set_input(0, "move_x", 1.0).unwrap();
    let at_1000 = session.step(250).unwrap().checksum;
    session.step(500).unwrap();
    session.scrub(1000).unwrap();
    assert_eq!(stands(&session), (1000, at_1000));
    let platform = session.entity("platform").unwrap();
    assert_eq!(platform[0].fields[0].value, EngineValue::Number(300.0));
    assert!(session.winds_quickly());
}

/// A game that keeps something in a script's `local` does not come back the same from a kept
/// moment. That is seen each time one is used: the game is then played from its start instead,
/// as before.
#[test]
fn a_game_that_keeps_state_in_a_local_is_played_from_its_start() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let script = dir.path().join("demo.luau");
    let source = std::fs::read_to_string(&script).unwrap();
    let counted = "\nlocal ticks = 0\nlocal rules = step\nfunction step(dt)\n    ticks += 1\n    rules(dt)\n    for _, player in each(\"Player\", \"Rect\") do\n        set(player, \"Rect\", \"w\", 30 + ticks % 7)\n    end\nend\n";
    std::fs::write(&script, source + counted).unwrap();
    let session = started(&frost, &project).unwrap();
    session.step(700).unwrap();
    if session.keyframes() == 0 {
        common::skip("this `frost` keeps no snapshots (game.snapshot)");
        return;
    }
    let at_1000 = session.step(300).unwrap().checksum;
    session.step(500).unwrap();
    assert!(session.winds_quickly());

    session.scrub(1000).unwrap();
    assert_eq!(stands(&session), (1000, at_1000.clone()));
    assert!(!session.winds_quickly());
    // And so it goes on: forward and back again, each kept moment tried and found wanting.
    let at_1500 = session.scrub(1500).map(|_| stands(&session)).unwrap();
    session.scrub(1000).unwrap();
    assert_eq!(stands(&session), (1000, at_1000));
    session.scrub(1500).unwrap();
    assert_eq!(stands(&session), at_1500);
}

#[test]
fn a_second_engine_following_the_record_is_the_same_game_step_for_step() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let (a, b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let after = started(&frost, &made(&frost, "pong", a.path())).unwrap();
    let before = started(&frost, &made(&frost, "pong", b.path())).unwrap();
    let action = after.info().unwrap().actions.first().cloned().expect("the game has an input action");
    let mut done = ide_engine::Followed::default();
    let same = |done: &mut ide_engine::Followed| {
        let frame = before.follow(&after.history().unwrap(), done).unwrap();
        let (theirs, ours) = (after.info().unwrap(), before.info().unwrap());
        assert_eq!((frame.step, ours.step, ours.checksum), (theirs.step, theirs.step, theirs.checksum));
    };
    after.step(30).unwrap();
    after.set_input(0, &action, 1.0).unwrap();
    after.step(40).unwrap();
    same(&mut done);
    // On from there, with a key still held and then let go.
    after.step(25).unwrap();
    after.set_input(0, &action, 0.0).unwrap();
    after.step(60).unwrap();
    same(&mut done);
    // The game on trial goes back in time; the kept one starts over and meets it.
    after.seek(50).unwrap();
    same(&mut done);

    // A kept copy that differs is a different game under the same input.
    let c = tempfile::tempdir().unwrap();
    ide_engine::copy_game(a.path(), c.path()).unwrap();
    let script = c.path().join("pong.luau");
    let text = std::fs::read_to_string(&script).unwrap();
    let changed = text.replacen("ball_speed = 420", "ball_speed = 900", 1);
    assert!(changed != text, "the template has a ball speed to change");
    std::fs::write(&script, changed).unwrap();
    assert_eq!(ide_engine::trial_changes(c.path(), a.path()).len(), 1);
    let faster = started(&frost, &c.path().join("game.toml")).unwrap();
    after.step(120).unwrap();
    faster.follow(&after.history().unwrap(), &mut ide_engine::Followed::default()).unwrap();
    assert_ne!(faster.info().unwrap().checksum, after.info().unwrap().checksum);
}

#[test]
fn a_chosen_scene_stays_through_restart_and_seek() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "breaker", dir.path());
    let session = started(&frost, &project).unwrap();
    let scenes = session.info().unwrap().scenes;
    if scenes.len() < 2 {
        common::skip("this engine does not list a game's scenes");
        return;
    }
    let first = session.reset().unwrap().checksum;
    assert_eq!(session.load_scene(&scenes[1]).unwrap().step, 0);
    let second = session.reset().unwrap();
    assert_eq!(second.step, 0);
    assert_ne!(second.checksum, first, "a restart goes back to the chosen scene, not the first");
    let later = session.step(40).unwrap();
    assert_eq!(session.seek(0).unwrap().step, 0);
    assert_eq!(session.step(40).unwrap().checksum, later.checksum, "a seek replays the chosen scene");
    assert_eq!(session.history().unwrap().scene.as_deref(), Some(scenes[1].as_str()));
    // A scene the game does not have is refused and the choice stays.
    assert!(session.load_scene("nowhere.toml").is_err());
    assert_eq!(session.scene().as_deref(), Some(scenes[1].as_str()));
}

/// What "Why?" may do to a game that holds values set by hand. One written to its scene file
/// (as the editor writes every hand change) is read back by the replay and kept. One that is
/// in the game alone is gone after a replay: so the editor does not replay over it unasked.
#[test]
fn a_replay_keeps_a_hand_change_that_is_in_the_scene_file_and_loses_one_that_is_not() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "pong", dir.path());
    let session = started(&frost, &project).unwrap();
    // The editor keeps who writes what from the start; this is a game that did not (an engine
    // without it then, or kept off), so its first record comes at the person's first write.
    session.blame(false).unwrap();
    session.step(60).unwrap();
    let ball = session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some("ball")).unwrap().id;
    let rect = |field: &str| {
        let parts = session.entity(&ball).unwrap();
        let rect = parts.into_iter().find(|c| c.component == "Rect").unwrap();
        rect.fields.into_iter().find(|f| f.name == field).unwrap().value
    };
    // By hand, as the editor does it: live in the game, and into the scene file.
    session.set(&ball, "Rect", "w", &EngineValue::Number(40.0)).unwrap();
    let scene = project.parent().unwrap().join("court.toml");
    let text = std::fs::read_to_string(&scene).unwrap();
    let written = ide_engine::write_value(&text, "ball", "Rect", "w", &EngineValue::Number(40.0)).unwrap();
    assert_ne!(written, text);
    std::fs::write(&scene, written).unwrap();
    // By hand, in the game alone.
    session.set(&ball, "Rect", "h", &EngineValue::Number(40.0)).unwrap();
    assert_eq!((rect("w"), rect("h")), (EngineValue::Number(40.0), EngineValue::Number(40.0)));

    let Ok(first) = session.blame(true) else {
        common::skip("this engine has no blame.on");
        return;
    };
    assert!(!first.whole);
    // Asked without a replay, the game is as it was, and the hand is who wrote: the door has
    // kept who writes what since before the person's first write.
    assert_eq!(session.blame_value(&ball, "Rect", "h", 1).unwrap().writer.kind, "client");
    assert_eq!((rect("w"), rect("h")), (EngineValue::Number(40.0), EngineValue::Number(40.0)));

    // The replay "Why?" makes: the same step, everything known.
    assert_eq!(session.seek(60).unwrap().step, 60);
    assert!(session.blame(true).unwrap().whole);
    assert_eq!(rect("w"), EngineValue::Number(40.0), "the value in the scene file is the game's");
    let why = session.blame_value(&ball, "Rect", "w", 1).unwrap();
    assert_eq!((why.writer.kind.as_str(), why.writer.file.as_deref()), ("scene", Some("court.toml")));
    assert_eq!(rect("h"), EngineValue::Number(14.0), "the value that was in the game alone is undone");
}

/// A game that records a run is shown by pictures of it, spread over it, as the engine draws
/// them with no window; a game that records none has no strip.
#[test]
fn a_recorded_run_is_drawn_as_a_strip_of_pictures_over_it() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let pong = made(&frost, "pong", &dir.path().join("pong"));
    let (steps, _) = ide_engine::recorded_run(&pong).expect("pong records a match");
    let strip = ide_engine::run_strip(&frost, &pong, &dir.path().join("strip")).unwrap();
    assert!(strip.len() >= ide_engine::STRIP_PICTURES as usize, "{}", strip.len());
    assert!(strip.windows(2).all(|pair| pair[0].0 < pair[1].0) && strip.last().unwrap().0 <= steps);
    assert_eq!(&std::fs::read(&strip[0].1).unwrap()[..8], b"\x89PNG\r\n\x1a\n");
    // Asked again, the pictures already there are the strip.
    assert_eq!(ide_engine::strip_in(&dir.path().join("strip")).unwrap(), strip);
    let bare = dir.path().join("bare");
    std::fs::create_dir(&bare).unwrap();
    let bare = rectangle_game(&bare);
    assert_eq!(ide_engine::recorded_run(&bare), None);
    assert!(ide_engine::run_strip(&frost, &bare, &dir.path().join("none")).unwrap().is_empty());
}

#[test]
fn going_back_says_where_it_started_how_many_steps_it_played_and_what_it_took() {
    use ide_engine::EngineWoundFrom::{Here, Keyframe};
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &rectangle_game(dir.path())).unwrap();
    session.set_input(0, "move_x", 1.0).unwrap();
    // A moment is kept each ten seconds passed, where the game stands then: at 800 and 1400.
    for steps in [800, 600, 100] {
        session.step(steps).unwrap();
    }
    if session.keyframes() == 0 {
        common::skip("this `frost` keeps no snapshots (game.snapshot)");
        return;
    }
    // A picture that was not gone back to says nothing of it.
    assert_eq!(session.capture().unwrap().wound, None);

    let wound = |frame: ide_engine::EngineFrame| frame.wound.expect("a moment gone back to says how");
    // From the nearest kept moment at or before it.
    let back = wound(session.scrub(1450).unwrap());
    // The keyframes are the one at the start and one for each ten seconds passed.
    assert_eq!((back.from, back.start, back.keyframes.clone()), (1400, Keyframe, vec![0, 800, 1400]));
    assert!(back.steps >= 50, "{back:?}");
    assert!(back.ms > 0.0);
    // On from where the drag stands when the moment is ahead of it.
    let on = wound(session.scrub(1480).unwrap());
    assert_eq!((on.from, on.start, on.steps), (1450, Here, 30));
    // The drag ends earlier: the moments kept after it stay, with the run after it.
    let end = wound(session.seek(900).unwrap());
    assert_eq!((end.from, end.start, end.keyframes.clone(), end.kept_to), (800, Keyframe, vec![0, 800, 1400], 1500));
    assert!(end.steps >= 100, "{end:?}");
    // Before the first ten seconds there is the keyframe at the start: put back, not played again.
    let start = wound(session.seek(100).unwrap());
    assert_eq!((start.from, start.start, start.steps), (0, Keyframe, 100));
}

#[test]
fn a_run_played_from_the_start_is_kept_as_a_named_test_that_runs_with_the_others() {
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

    assert!(session.save_test("run_right", &[30]).unwrap_err().message.contains("record one first"));
    assert_eq!(session.keep_run().unwrap(), 90);
    // What the game does after the run stopped is not in it.
    session.seek(10).unwrap();
    let tested = session.save_test("run_right", &[30]).unwrap();
    // It runs with the game's own test, and passes: the game comes to what the run came to.
    assert_eq!((tested.runs, tested.failed, tested.passed), (2, 0, true));
    let run = std::fs::read_to_string(dir.path().join("tests/run_right.run")).unwrap();
    assert!(run.starts_with("recording = ["), "{run}");
    let file = std::fs::read_to_string(dir.path().join("run_right.toml")).unwrap();
    assert!(file.contains("recording = \"tests/run_right.run\""), "{file}");
    assert!(file.contains("steps = 90"), "{file}");
    assert!(!file.contains("0000000000000000"), "the engine wrote what it comes to: {file}");
    // A picture where it was asked for, and at the end.
    for shot in ["run_right-1", "run_right-end"] {
        assert!(dir.path().join(format!("shots/{shot}.png")).is_file(), "{shot}");
    }
    // The engine's own test finds it.
    let printed = Command::new(&frost).args(["test", "."]).current_dir(dir.path()).output().unwrap();
    assert!(String::from_utf8_lossy(&printed.stdout).contains("run_right.toml: ok"));

    // A name taken, or one a file cannot have, is refused and writes nothing.
    session.keep_run().unwrap();
    assert!(session.save_test("run_right", &[]).unwrap_err().message.contains("already"));
    assert!(session.save_test("run right", &[]).is_err());
    // A run with a change by hand is not its keys alone.
    session.set("player", "Transform", "x", &EngineValue::Number(10.0)).unwrap();
    session.step(5).unwrap();
    let refused = session.keep_run().unwrap_err();
    assert!(refused.message.contains("by hand"), "{}", refused.message);
}

#[test]
fn letting_go_of_a_drag_back_keeps_the_rest_of_the_run_until_the_game_moves_on() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &rectangle_game(dir.path())).unwrap();
    // Two thousand steps of play with keys pressed and let go along the way.
    let mut at_1800 = String::new();
    for (until, right, jump) in
        [(300, 1.0, 0.0), (900, 0.0, 1.0), (1400, -1.0, 0.0), (1800, 1.0, 1.0), (2000, 0.0, 0.0)]
    {
        session.set_input(0, "move_x", right).unwrap();
        session.set_input(0, "jump", jump).unwrap();
        let now = session.info().unwrap().step;
        let stepped = session.step(until - now).unwrap();
        if until == 1800 {
            at_1800 = stepped.checksum;
        }
    }
    let input_before = session.input_runs().unwrap();

    // Dragged back to 600 and let go there: the game stands at 600, and the run after it is kept.
    session.scrub(1200).unwrap();
    let back = session.seek(600).unwrap();
    assert_eq!(back.step, 600);
    assert_eq!(back.wound.as_ref().map(|w| w.kept_to), Some(2000));
    assert_eq!(session.input_runs().unwrap(), input_before, "the run's input is still all of it");
    // Dragged forward to 1,800: the same game as the first time, bit for bit.
    let forward = session.scrub(1800).unwrap();
    assert_eq!(stands(&session), (1800, at_1800.clone()));
    assert_eq!(forward.wound.map(|w| w.kept_to), Some(2000));
    // A press on the rail there keeps it too, and back and forth again is the same.
    session.seek(1000).unwrap();
    session.seek(1800).unwrap();
    assert_eq!(stands(&session), (1800, at_1800));
    assert_eq!(session.seek(2000).unwrap().step, 2000);

    // A script loaded again while back at 600: the keys after it stay and are played again with
    // the change, but the moments kept of that time were of the run as it was, and go.
    let back = session.seek(600).unwrap().wound.unwrap();
    assert!(!back.changed);
    let source = std::fs::read_to_string(dir.path().join("demo.luau")).unwrap();
    session.reload("demo.luau", &source).unwrap();
    let again = session.scrub(1800).unwrap().wound.unwrap();
    assert!(again.changed, "{again:?}");
    assert_eq!(again.kept_to, 2000);
    assert!(again.from <= 600, "{again:?}");

    // Played on from the save, the game goes along the kept keys with the change: a new run, and
    // the rest of the kept run is still there to go to.
    session.seek(600).unwrap();
    assert_eq!(session.step(300).unwrap().step, 900);
    let on = session.seek(2000).unwrap();
    assert_eq!((on.step, on.keyframes.is_some()), (2000, true));
    assert!(on.wound.unwrap().changed);

    // Stepped or played on from a moment, the game goes along the kept run, the same keys.
    session.seek(600).unwrap();
    assert_eq!(session.step(1).unwrap().step, 601);
    assert_eq!(session.seek(1800).unwrap().step, 1800);
    // New input from a moment (a key pressed) is a new run from there.
    session.seek(600).unwrap();
    session.set_input(0, "jump", 1.0).unwrap();
    let new_run = session.seek(1800).unwrap();
    assert_eq!(new_run.step, 600);
    assert!(!new_run.wound.unwrap().changed);
}
