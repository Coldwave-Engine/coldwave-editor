//! The session against a stand-in for the engine: a socket that answers protocol lines.

use ide_engine::{Connection, EngineEvent, EngineValue, Session};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::sync::mpsc;
use std::time::Duration;

/// A 1x1 PNG, as the engine would send it.
const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/// Serves one client; every request is also sent to the returned receiver.
fn fake_engine() -> (Session, mpsc::Receiver<Value>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (seen, requests) = mpsc::channel();
    std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let mut out = stream.try_clone().unwrap();
        let mut step = 0u64;
        for line in BufReader::new(stream).lines().map_while(Result::ok) {
            let request: Value = serde_json::from_str(&line).unwrap();
            let _ = seen.send(request.clone());
            let params = &request["params"];
            let reply = match request["method"].as_str().unwrap() {
                "game.info" => {
                    Ok(json!({ "project": "game.toml", "step": step, "checksum": "00", "scripts": ["demo.luau"],
                    "actions": ["jump"], "players": 4 }))
                }
                "game.step" if step >= 6 => Err((
                    "E0302 demo.luau line 3: the script failed",
                    json!({ "code": "E0302", "file": "demo.luau", "line": 3 }),
                )),
                "game.step" => {
                    step += params["steps"].as_u64().unwrap_or(1);
                    Ok(json!({ "step": step, "checksum": "01" }))
                }
                "input.history" => Ok(json!({ "step": step, "seed": 7, "recording":
                    "recording = [\n    { steps = 2 },\n    { steps = 2, jump = 1 },\n    { steps = 1 },\n]\n" })),
                "game.reset" => {
                    step = 0;
                    Ok(json!({ "step": 0, "checksum": "00" }))
                }
                "world.entities" => Ok(json!({ "entities": [{ "id": "e0.0", "name": "player" }, { "id": "e1.0" }] })),
                "world.components" => Ok(json!({ "components": [
                    { "name": "Transform", "fields": [{ "name": "x", "type": "f32", "default": 0.0 }] },
                    { "name": "Rect", "fields": [{ "name": "layer", "type": "i32", "default": 0, "role": null },
                        { "name": "color", "type": "i32", "default": 16777215, "role": "color" }] },
                    { "name": "Glow", "fields": [{ "name": "tint", "type": "i32", "default": 16746496, "role": "color" }] },
                    { "name": "Solid", "fields": [] },
                ] })),
                "world.get" if params["entity"] == "ghost" => {
                    Err(("E0414: no living entity has the id or scene name \"ghost\".", json!({ "code": "E0414" })))
                }
                "world.get" => Ok(json!({ "entity": "e0.0", "components": {
                    "Transform": { "x": 120.0 }, "Rect": { "layer": 2 } } })),
                "world.set" | "input.set" => Ok(params.clone()),
                "script.reload" if params["source"] == "broken" => Err((
                    "E0301 demo.luau line 2: the script is not valid Luau",
                    json!({ "code": "E0301", "file": "demo.luau", "line": 2 }),
                )),
                "script.reload" => Ok(json!({ "name": params["name"], "step": step })),
                "script.reloads" => {
                    Ok(json!({ "reloads": [{ "number": 1, "script": "demo.luau", "step": 0, "ok": false,
                    "error": "E0301 demo.luau line 2", "source": "command", "ms_from_save": null, "ms_to_screen": null }] }))
                }
                "profile.frame" => Ok(json!({ "frame": 3, "total_ms": 0.5, "counters": [],
                    "spans": [{ "name": "step", "count": 1, "total_ms": 0.2, "max_ms": 0.2 }] })),
                "game.check" => Ok(json!({ "errors": 1, "warnings": 1, "problems": [
                    { "code": "E0301", "file": "demo.luau", "line": 137, "severity": "error",
                      "message": "E0301 demo.luau line 137: the script is not valid Luau" },
                    { "code": "W0001", "severity": "warning", "message": "W0001: nothing draws" },
                ] })),
                "input.keys" => Ok(json!({
                    "keys": [
                        { "action": "move", "player": 1, "key": null, "negative": "Down", "positive": "Up" },
                        { "action": "jump", "player": 0, "key": "Space", "negative": null, "positive": null },
                    ],
                    "names": [{ "name": "Up", "code": "ArrowUp" }, { "name": "Space", "code": "Space" }],
                })),
                "audio.requests" => Ok(json!({ "step": step, "sounds": ["hit.wav"], "requests": [
                    { "step": 4, "request": "play", "name": "hit.wav", "volume": 1.0, "pitch": 1.0 },
                    { "step": 9, "request": "stop" },
                ] })),
                "frame.capture" => Ok(json!({ "png": PNG, "width": 1, "height": 1 })),
                _ => Err(("E0412: no command has that name", json!({ "code": "E0412" }))),
            };
            let reply = match reply {
                Ok(result) => json!({ "jsonrpc": "2.0", "id": request["id"], "result": result }),
                Err((message, data)) => {
                    json!({ "jsonrpc": "2.0", "id": request["id"], "error": { "code": 1, "message": message, "data": data } })
                }
            };
            writeln!(out, "{reply}").unwrap();
        }
    });
    let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let reader = BufReader::new(stream.try_clone().unwrap());
    (Session::over(Connection::new(reader, stream), Path::new("game.toml")), requests)
}

#[test]
fn typed_commands_send_the_protocol_and_read_its_replies() {
    let (session, requests) = fake_engine();
    assert_eq!(session.info().unwrap().scripts, ["demo.luau"]);
    assert_eq!(session.step(3).unwrap().step, 3);
    let entities = session.entities().unwrap();
    assert_eq!((entities[0].id.as_str(), entities[0].name.as_deref()), ("e0.0", Some("player")));
    assert_eq!(entities[1].name, None);

    // The inspector's read: the components the entity has, typed by how the engine wrote them.
    let values = session.entity("player").unwrap();
    assert_eq!(values.iter().map(|c| c.component.as_str()).collect::<Vec<_>>(), ["Transform", "Rect"]);
    assert_eq!(values[0].fields[0].value, EngineValue::Number(120.0));
    assert_eq!(values[1].fields[0].value, EngineValue::Int(2));

    session.set("player", "Rect", "layer", &EngineValue::Int(3)).unwrap();
    session.set("player", "Transform", "x", &EngineValue::Number(4.0)).unwrap();
    session.set_input(0, "jump", 1.0).unwrap();
    assert_eq!(session.profile().unwrap().spans[0].name, "step");
    assert!(!session.reloads().unwrap()[0].ok);
    assert_eq!(session.reset().unwrap().step, 0);

    let sent: Vec<Value> = requests.try_iter().collect();
    let set: Vec<&Value> = sent.iter().filter(|r| r["method"] == "world.set").map(|r| &r["params"]).collect();
    // A whole number goes out without a fraction and any other number with one: the engine tells them apart.
    assert_eq!((set[0]["field"].as_str(), set[0]["value"].to_string().as_str()), (Some("layer"), "3"));
    assert_eq!((set[1]["field"].as_str(), set[1]["value"].to_string().as_str()), (Some("x"), "4.0"));
    assert_eq!(sent.iter().find(|r| r["method"] == "game.step").unwrap()["params"], json!({ "steps": 3 }));
}

#[test]
fn engine_errors_keep_their_codes() {
    let (session, _requests) = fake_engine();
    let missing = session.entity("ghost").unwrap_err();
    assert!(missing.message.starts_with("E0414"), "{}", missing.message);
    let broken = session.reload("demo.luau", "broken").unwrap_err();
    assert!(broken.message.starts_with("E0301 demo.luau line 2"), "{}", broken.message);
    assert_eq!(session.reload("demo.luau", "fine").unwrap().step, 0);
}

#[test]
fn only_read_commands_pass_through_the_generic_call() {
    let (session, requests) = fake_engine();
    let got: Value = serde_json::from_str(&session.read("world.entities", "").unwrap()).unwrap();
    assert_eq!(got["entities"][0]["name"], "player");
    assert!(session.read("world.get", r#"{"entity":"player","component":"Transform"}"#).is_ok());
    for refused in ["game.step", "world.set", "script.reload", "game.reset", "input.set"] {
        assert!(session.read(refused, "{}").is_err(), "{refused}");
    }
    assert!(session.read("game.info", "not json").is_err());
    for read in ["game.check", "script.state", "input.history", "input.keys", "audio.requests", "frame.capture"] {
        // What the fake does not know reaches it and comes back as the engine's refusal.
        let sent = session.read(read, "{}");
        assert!(sent.is_ok() || sent.unwrap_err().message.starts_with("E0412"), "{read}");
    }
    assert!(requests.try_iter().all(|r| r["method"] != "game.step"));
}

#[test]
fn a_frame_keeps_the_engines_text_and_carries_the_step() {
    let (session, _requests) = fake_engine();
    session.step(2).unwrap();
    let frame = session.capture().unwrap();
    assert_eq!((frame.width, frame.height, frame.step), (1, 1, 2));
    assert!(frame.png.starts_with("iVBORw0KGgo"), "a PNG, still as base64 text");
}

#[test]
fn playing_steps_and_draws_until_paused_or_the_engine_refuses() {
    let (session, requests) = fake_engine();
    let (frames, got) = mpsc::channel();
    session.play(60, 1.0, move |event| drop(frames.send(event)));
    assert!(session.is_playing());
    let EngineEvent::Frame(first) = got.recv_timeout(Duration::from_secs(5)).unwrap() else { panic!("a frame") };
    assert!(first.step >= 1);
    // The fake refuses to step past 6, as a failing script would: playing stops and says why.
    let stopped = std::iter::from_fn(|| got.recv_timeout(Duration::from_secs(5)).ok())
        .find_map(|event| match event {
            EngineEvent::Stopped { message, problem } => Some((message, problem)),
            EngineEvent::Frame(_) | EngineEvent::Paused => None,
        })
        .unwrap();
    let (stopped, problem) = stopped;
    assert!(stopped.starts_with("E0302"), "{stopped}");
    // The place comes as fields, the file beside the project file and the line 0-based.
    let problem = problem.expect("the engine named the place");
    assert_eq!(problem.code.as_deref(), Some("E0302"));
    assert_eq!(problem.line, Some(2));
    assert!(problem.file.as_deref().is_some_and(|file| Path::new(file).ends_with("demo.luau")));
    assert_eq!(session.refusal(), Some(problem));
    assert!(!session.is_playing());

    session.reset().unwrap();
    requests.try_iter().for_each(drop);
    session.play(30, 1.0, |_| {});
    session.pause();
    std::thread::sleep(Duration::from_millis(120));
    let after_pause = requests.try_iter().filter(|r| r["method"] == "game.step").count();
    assert!(after_pause <= 1, "a paused game is not stepped again: {after_pause}");
}

#[test]
fn a_check_gives_absolute_files_and_lines_from_zero() {
    let (session, _requests) = fake_engine();
    let check = session.check().unwrap();
    assert_eq!((check.errors, check.warnings, check.problems.len()), (1, 1, 2));
    let first = &check.problems[0];
    assert_eq!(first.file.as_deref(), session.project.parent().unwrap().join("demo.luau").to_str());
    assert_eq!((first.line, first.code.as_deref(), first.error), (Some(136), Some("E0301"), true));
    assert!(first.message.starts_with("E0301 demo.luau line 137"));
    let second = &check.problems[1];
    assert_eq!((second.file.as_deref(), second.line, second.error), (None, None, false));
}

#[test]
fn reads_interleave_with_a_playing_game() {
    let (session, _requests) = fake_engine();
    let (frames, got) = mpsc::channel();
    session.play(60, 1.0, move |event| drop(frames.send(event)));
    // The inspector's reads share the connection with the play loop: each gets its own reply.
    for _ in 0..20 {
        let Ok(values) = session.entity("player") else { break };
        assert_eq!(values[0].component, "Transform");
        assert_eq!(session.entities().unwrap().len(), 2);
    }
    session.pause();
    assert!(got.try_iter().all(|event| match event {
        EngineEvent::Frame(frame) => frame.png.starts_with("iVBORw0KGgo"),
        EngineEvent::Stopped { message, .. } => message.starts_with("E0302"),
        EngineEvent::Paused => false,
    }));
}

#[test]
fn the_key_map_and_the_key_names_are_typed() {
    let (session, _requests) = fake_engine();
    let keys = session.keys().unwrap();
    let axis = &keys.keys[0];
    assert_eq!((axis.action.as_str(), axis.player, axis.key.as_deref()), ("move", 1, None));
    assert_eq!((axis.negative.as_deref(), axis.positive.as_deref()), (Some("Down"), Some("Up")));
    let button = &keys.keys[1];
    assert_eq!(
        (button.key.as_deref(), button.negative.as_deref(), button.positive.as_deref()),
        (Some("Space"), None, None)
    );
    assert_eq!((keys.names[0].name.as_str(), keys.names[0].code.as_str()), ("Up", "ArrowUp"));
}

#[test]
fn a_field_carries_the_role_the_engine_gives_it_also_one_the_game_defines() {
    let (session, _requests) = fake_engine();
    let components = session.components().unwrap();
    let role = |component: &str, field: &str| {
        let component = components.iter().find(|c| c.name == component).unwrap();
        component.fields.iter().find(|f| f.name == field).unwrap().role.clone()
    };
    assert_eq!(role("Transform", "x"), None, "an engine that sends no role");
    assert_eq!(role("Rect", "layer"), None);
    assert_eq!(role("Rect", "color").as_deref(), Some("color"));
    assert_eq!(role("Glow", "tint").as_deref(), Some("color"));
}

#[test]
fn sound_requests_are_asked_since_a_step() {
    let (session, requests) = fake_engine();
    let sounds = session.audio(Some(3)).unwrap();
    assert_eq!((sounds[0].step, sounds[0].request.as_str(), sounds[0].name.as_deref()), (4, "play", Some("hit.wav")));
    assert_eq!((sounds[1].step, sounds[1].request.as_str(), sounds[1].name.as_deref()), (9, "stop", None));
    session.audio(None).unwrap();
    let sent: Vec<Value> = requests.try_iter().collect();
    assert_eq!(sent[0]["params"], json!({ "since": 3 }));
    assert_eq!(sent[1]["params"], json!({}));
}

#[test]
fn a_game_nobody_looks_at_steps_without_drawing_and_draws_again_when_shown() {
    let (session, calls) = fake_engine();
    session.show(false);
    let (frames, got) = mpsc::channel();
    session.play(60, 1.0, move |event| drop(frames.send(event)));
    // It steps (the fake refuses past 6 and says so) and no picture arrives before that.
    match got.recv_timeout(Duration::from_secs(5)).unwrap() {
        EngineEvent::Stopped { .. } | EngineEvent::Paused => {}
        EngineEvent::Frame(frame) => panic!("drew step {} while hidden", frame.step),
    }
    let asked: Vec<String> =
        calls.try_iter().map(|call| call["method"].as_str().unwrap_or_default().to_owned()).collect();
    assert!(asked.iter().any(|m| m == "game.step"));
    assert!(!asked.iter().any(|m| m == "frame.capture"), "{asked:?}");
}

/// What drawing a picture asks besides: the picture, the world it shows, its step, and what it cost.
const DRAWING: [&str; 4] = ["frame.capture", "frame.view", "game.info", "profile.frame"];

#[test]
fn seeking_replays_the_recorded_input_from_the_start_and_leaves_every_input_at_rest() {
    let (session, requests) = fake_engine();
    session.step(5).unwrap();
    requests.try_iter().for_each(drop);
    let frame = session.seek(3).unwrap();
    assert_eq!(frame.step, 3);
    let sent: Vec<(String, Value)> = requests
        .try_iter()
        .filter(|r| !DRAWING.contains(&r["method"].as_str().unwrap_or_default()))
        .map(|r| (r["method"].as_str().unwrap().to_owned(), r["params"].clone()))
        .collect();
    let expected = [
        ("input.history", json!({})),
        ("game.reset", json!({ "seed": 7 })),
        ("game.step", json!({ "steps": 2 })),
        ("input.set", json!({ "player": 0, "action": "jump", "value": 1.0 })),
        ("game.step", json!({ "steps": 1 })),
        ("input.set", json!({ "player": 0, "action": "jump", "value": 0 })),
    ];
    assert_eq!(sent.len(), expected.len(), "{sent:?}");
    for ((method, params), (want, want_params)) in sent.iter().zip(expected) {
        assert_eq!((method.as_str(), params), (want, &want_params));
    }
    // What came after is kept, and a moment that has not been played is the latest one played.
    assert_eq!(session.seek(99).unwrap().step, 5);
    // Stepped on from a moment, the game goes along what came after; new input there ends it.
    session.seek(3).unwrap();
    assert_eq!(session.step(1).unwrap().step, 4);
    assert_eq!(session.seek(99).unwrap().step, 5);
    session.seek(3).unwrap();
    session.set_input(0, "jump", 0.0).unwrap();
    assert_eq!(session.seek(99).unwrap().step, 3);
}

#[test]
fn a_drag_reads_the_tape_once_steps_forward_along_it_and_starts_again_only_to_go_back() {
    let (session, requests) = fake_engine();
    session.step(5).unwrap();
    requests.try_iter().for_each(drop);
    let sent = || -> Vec<String> {
        requests
            .try_iter()
            .filter(|r| !DRAWING.contains(&r["method"].as_str().unwrap_or_default()))
            .map(|r| r["method"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(session.scrub(1).unwrap().step, 1);
    assert_eq!(sent(), ["input.history", "game.reset", "game.step"]);
    // Forward: no history asked again, no reset; the key the tape holds from step 2 goes down.
    assert_eq!(session.scrub(4).unwrap().step, 4);
    assert_eq!(sent(), ["game.step", "input.set", "game.step"]);
    // Back: from the start again, by the tape that was kept.
    assert_eq!(session.scrub(2).unwrap().step, 2);
    assert_eq!(sent(), ["game.reset", "game.step"]);
    // The seek that ends the drag uses the same tape and lets every key go, and keeps the tape.
    assert_eq!(session.seek(5).unwrap().step, 5);
    assert_eq!(sent(), ["input.set", "game.step", "input.set", "game.step"]);
    assert_eq!(session.scrub(2).unwrap().step, 2);
    assert_eq!(sent(), ["game.reset", "game.step"]);
    // New input lets go of it: the next drag reads the record again.
    session.set_input(0, "jump", 0.0).unwrap();
    sent();
    assert_eq!(session.scrub(1).unwrap().step, 1);
    assert_eq!(sent().first().map(String::as_str), Some("input.history"));
}

#[test]
fn a_game_follows_another_ones_record_on_from_where_it_was_and_from_the_start_when_it_must() {
    let (after, _) = fake_engine();
    let (before, requests) = fake_engine();
    after.step(5).unwrap();
    let history = after.history().unwrap();
    assert_eq!((history.step, history.seed.clone()), (5, json!(7)));
    let methods = |requests: &mpsc::Receiver<Value>| -> Vec<String> {
        requests.try_iter().map(|r| r["method"].as_str().unwrap().to_owned()).collect()
    };
    requests.try_iter().for_each(drop);

    let mut done = ide_engine::Followed::default();
    before.follow(&history, &mut done).unwrap();
    let first = methods(&requests);
    assert_eq!(first[0], "game.reset", "{first:?}");
    assert!(first.iter().any(|m| m == "input.set"), "{first:?}");
    // Nothing new in the record: only the picture is asked for.
    before.follow(&history, &mut done).unwrap();
    let second = methods(&requests);
    assert!(!second.iter().any(|m| m == "game.reset" || m == "game.step" || m == "input.set"), "{second:?}");
    // The record grew: on from here, with no reset.
    let mut longer = history.clone();
    longer.step += 4;
    before.follow(&longer, &mut done).unwrap();
    let third = methods(&requests);
    assert!(third.contains(&"game.step".to_owned()) && !third.contains(&"game.reset".to_owned()), "{third:?}");
    // The other game went back: this one starts over.
    let mut shorter = history.clone();
    shorter.step = 1;
    before.follow(&shorter, &mut done).unwrap();
    assert_eq!(methods(&requests)[0], "game.reset");
}
