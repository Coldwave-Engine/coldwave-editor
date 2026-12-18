//! The session against the real engine, when its tool is at hand: `FROST_BIN`, a `frost` on
//! `PATH`, or a checkout of the engine built beside this repository. Skipped otherwise.
//!
//! This file: a game is served, started, checked and stopped, and what the engine says of
//! itself (its templates, its read-only commands, its reference, its keys and sounds). The
//! run and going back along it are in `real_run.rs`, where a game stops in `real_stops.rs`,
//! the things of a scene and where they are drawn in `real_scene.rs`.

use ide_engine::{EngineValue, READ_COMMANDS, Session, create_project, templates};
use std::process::Command;

mod common;
use common::{frost, made, rectangle_game, started};

#[test]
fn serves_steps_edits_draws_and_reloads_a_real_game() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = started(&frost, &project).unwrap();

    let info = session.info().unwrap();
    assert_eq!((info.step, info.scripts.as_slice()), (0, &["demo.luau".to_owned()][..]));
    assert_eq!(session.step(60).unwrap().step, 60);

    let entities = session.entities().unwrap();
    assert!(entities.iter().any(|e| e.name.as_deref() == Some("player")));
    let player = session.entity("player").unwrap();
    let names: Vec<&str> = player.iter().map(|c| c.component.as_str()).collect();
    assert_eq!(names, ["Transform", "Rect", "Player"]);

    session.set("player", "Transform", "x", &EngineValue::Number(300.0)).unwrap();
    session.set("player", "Rect", "layer", &EngineValue::Int(3)).unwrap();
    let moved = session.entity("player").unwrap();
    assert_eq!(moved[0].fields[0].value, EngineValue::Number(300.0));
    let refused = session.set("player", "Rect", "layer", &EngineValue::Number(1.5)).unwrap_err();
    assert!(refused.message.starts_with("E0416"), "{}", refused.message);

    match session.capture() {
        Ok(frame) => {
            assert_eq!((frame.width, frame.height, frame.step), (960, 540, 60));
            assert!(frame.png.starts_with("iVBORw0KGgo"), "a PNG, still as base64 text");
            let (frames, got) = std::sync::mpsc::channel();
            session.play(30, 1.0, move |event| drop(frames.send(event)));
            let started = std::time::Instant::now();
            let mut costs = Vec::new();
            while started.elapsed() < std::time::Duration::from_secs(2) {
                if let Ok(ide_engine::EngineEvent::Frame(frame)) = got.recv_timeout(std::time::Duration::from_secs(2)) {
                    costs.push(frame.ms);
                }
            }
            session.pause();
            costs.sort_by(f64::total_cmp);
            eprintln!(
                "frame stream at 960x540: {} frames in 2 s, step+draw median {:.2} ms, worst {:.2} ms",
                costs.len(),
                costs[costs.len() / 2],
                costs[costs.len() - 1]
            );
            assert!(costs.len() >= 40, "about 30 pictures a second: {}", costs.len());
        }
        // A machine with no graphics adapter cannot draw; everything else still works.
        Err(e) if e.message.starts_with("E0201") => common::skip(format!("drawing: {}", e.message)),
        Err(e) => panic!("{}", e.message),
    }

    let source = std::fs::read_to_string(dir.path().join("demo.luau")).unwrap();
    session.reload("demo.luau", &source).unwrap();
    let broken = session.reload("demo.luau", "function step(dt)\n  local x = = 1\nend").unwrap_err();
    assert!(broken.message.starts_with("E0301 demo.luau line 2"), "{}", broken.message);
    let reloads = session.reloads().unwrap();
    assert_eq!(reloads.iter().map(|r| r.ok).collect::<Vec<_>>(), [true, false]);
    assert_eq!(session.reset().unwrap().step, 0);
}

#[test]
fn a_project_that_does_not_load_says_why() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("game.toml"), "scene = \"missing.toml\"\n").unwrap();
    let error = started(&frost, &dir.path().join("game.toml")).err().unwrap();
    assert!(error.message.contains("E0"), "{}", error.message);
}

#[cfg(unix)]
#[test]
fn the_server_stops_when_its_session_is_dropped() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let listed = || {
        let out = std::process::Command::new("ps").args(["-axo", "command"]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).lines().filter(|l| l.contains(project.to_str().unwrap())).count()
    };
    let session = started(&frost, &project).unwrap();
    assert_eq!(listed(), 1);
    drop(session);
    assert_eq!(listed(), 0);
}

/// The templates the editor offers are the engine's: what it lists (`frost new --list`), or for
/// an engine from before the list, the ones its `frost new` names when asked for one it lacks.
#[test]
fn the_editors_templates_are_the_engines() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let asked = Command::new(&frost).arg("new").arg(dir.path().join("x")).args(["--template", "?"]).output().unwrap();
    let said = String::from_utf8(asked.stderr).unwrap();
    assert!(said.contains("E0515"), "{said}");
    let engines: Vec<&str> = said.lines().skip(1).filter_map(|line| line.split_whitespace().next()).collect();
    let listed = templates(&frost).unwrap();
    let mut ours: Vec<&str> = listed.iter().map(|t| t.name.as_str()).collect();
    ours.sort_unstable();
    assert_eq!(ours, engines);
    // An engine that lists them says a line about each, as its template.toml does.
    let lists = Command::new(&frost).args(["new", "--list"]).output().unwrap().status.success();
    assert_eq!(listed.iter().all(|t| t.about.is_some()), lists, "{listed:?}");
}

#[test]
fn the_real_engine_makes_and_serves_every_template_with_no_problems() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    for template in templates(&frost).unwrap().iter().map(|t| t.name.as_str()) {
        let dir = tempfile::tempdir().unwrap();
        let project = made(&frost, template, &dir.path().join("game"));
        let game = create_project(&frost, template, &dir.path().join("game")).unwrap_err();
        assert_eq!(game.kind, ide_core::error::ErrorKind::AlreadyExists, "{template}: never written over");
        // The start screen's picture of it, as the engine draws it.
        let picture = dir.path().join("picture.png");
        ide_engine::first_picture(&frost, &project, &picture).unwrap_or_else(|e| panic!("{template}: {}", e.message));
        assert_eq!(&std::fs::read(&picture).unwrap()[..8], b"\x89PNG\r\n\x1a\n", "{template}");
        let session = started(&frost, &project).unwrap_or_else(|e| panic!("{template}: {}", e.message));
        let info = session.info().unwrap();
        assert_eq!(info.step, 0, "{template}");
        assert!(!info.scripts.is_empty(), "{template}");
        assert!(!session.entities().unwrap().is_empty(), "{template}");
        assert_eq!(session.step(30).unwrap().step, 30, "{template}");
        match session.check() {
            Ok(check) => assert_eq!(check.problems, [], "{template}"),
            Err(e) if e.message.starts_with("E0412") => common::skip(format!("the check: {}", e.message)),
            Err(e) => panic!("{}", e.message),
        }
    }
}

#[test]
fn the_real_engine_checks_the_files_on_disk() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = started(&frost, &project).unwrap();
    let clean = match session.check() {
        Ok(clean) => clean,
        // An engine from before `game.check`.
        Err(e) if e.message.starts_with("E0412") => return common::skip(&e.message),
        Err(e) => panic!("{}", e.message),
    };
    assert_eq!((clean.errors, clean.problems.len()), (0, 0));
    let script = dir.path().join("demo.luau");
    let source = std::fs::read_to_string(&script).unwrap();
    let lines = source.lines().count() as u32;
    std::fs::write(&script, format!("{source}\nlocal x = = 3\n")).unwrap();
    let broken = session.check().unwrap();
    assert_eq!(broken.errors, 1);
    let problem = &broken.problems[0];
    assert_eq!(problem.file.as_deref(), script.to_str());
    assert!(problem.error && problem.message.contains("E0301"), "{}", problem.message);
    assert!(problem.line.is_some_and(|line| line >= lines), "the appended line, from zero: {:?}", problem.line);
    // The running game was not touched by the check.
    assert_eq!(session.step(1).unwrap().step, 1);
}

fn y_of(session: &Session, entity: &str) -> f64 {
    let transform = session.entity(entity).unwrap().into_iter().find(|c| c.component == "Transform").unwrap();
    match transform.fields.iter().find(|f| f.name == "y").unwrap().value {
        EngineValue::Number(y) => y,
        ref other => panic!("{other:?}"),
    }
}

#[test]
fn the_real_engine_gives_pongs_keys_and_a_held_one_moves_its_paddle() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "pong", dir.path());
    let session = started(&frost, &project).unwrap();
    let keys = match session.keys() {
        Ok(keys) => keys,
        // An engine from before `input.keys`.
        Err(e) if e.message.starts_with("E0412") => return common::skip(&e.message),
        Err(e) => panic!("{}", e.message),
    };
    let axis = |player: u32| {
        let key = keys.keys.iter().find(|k| k.action == "move" && k.player == player).unwrap();
        (key.key.clone(), key.negative.clone().unwrap(), key.positive.clone().unwrap())
    };
    assert_eq!(axis(0), (None, "S".to_owned(), "W".to_owned()));
    assert_eq!(axis(1), (None, "Down".to_owned(), "Up".to_owned()));
    let code = |name: &str| keys.names.iter().find(|k| k.name == name).map(|k| k.code.as_str());
    assert_eq!(
        (code("W"), code("S"), code("Up"), code("Down")),
        (Some("KeyW"), Some("KeyS"), Some("ArrowUp"), Some("ArrowDown"))
    );

    // Both players at once: the left paddle one way, the right one the other.
    let before = (y_of(&session, "paddle_0"), y_of(&session, "paddle_1"));
    session.set_input(0, "move", 1.0).unwrap();
    session.set_input(1, "move", -1.0).unwrap();
    session.step(10).unwrap();
    let held = (y_of(&session, "paddle_0"), y_of(&session, "paddle_1"));
    assert!(held.0 != before.0 && held.1 != before.1, "{before:?} -> {held:?}");
    assert!((held.0 - before.0) * (held.1 - before.1) < 0.0, "opposite ways: {before:?} -> {held:?}");
    // Let go: the paddles rest.
    session.set_input(0, "move", 0.0).unwrap();
    session.set_input(1, "move", 0.0).unwrap();
    session.step(10).unwrap();
    assert_eq!((y_of(&session, "paddle_0"), y_of(&session, "paddle_1")), held);
    // The engine's record of what was held is the timeline's Input row: a run each, ten steps long.
    let runs: Vec<_> = session
        .input_runs()
        .unwrap()
        .into_iter()
        .map(|r| (r.player, r.action, r.to.map(|to| to - r.from), r.value))
        .collect();
    assert_eq!(runs, [(0, "move".to_owned(), Some(10), 1.0), (1, "move".to_owned(), Some(10), -1.0)]);
}

#[test]
fn the_real_engine_marks_colour_fields_also_one_the_game_defines() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let game = std::fs::read_to_string(&project).unwrap();
    assert!(game.contains("\nSolid = {}\n"));
    let game = game.replace("\nSolid = {}\n", "\nSolid = {}\nGlow = { tint = { color = 0xFF8800 }, power = 2 }\n");
    std::fs::write(&project, game).unwrap();
    let session = started(&frost, &project).unwrap();
    let components = session.components().unwrap();
    let field = |component: &str, field: &str| {
        let component = components.iter().find(|c| c.name == component).unwrap();
        component.fields.iter().find(|f| f.name == field).unwrap().clone()
    };
    if field("Rect", "color").role.is_none() {
        return common::skip("this engine gives fields no role");
    }
    assert_eq!(field("Rect", "color").role.as_deref(), Some("color"));
    assert_eq!(field("Rect", "layer").role, None);
    let tint = field("Glow", "tint");
    assert_eq!((tint.role.as_deref(), tint.default), (Some("color"), EngineValue::Int(0xFF8800)));
    assert_eq!(field("Glow", "power").role, None);
}

#[test]
fn the_read_list_is_the_engines_read_only_commands() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let printed = std::process::Command::new(&frost).arg("protocol").output().unwrap();
    assert!(printed.status.success());
    let printed = String::from_utf8(printed.stdout).unwrap();
    let commands: Vec<(&str, bool)> = printed
        .lines()
        .filter_map(|line| Some((line.split_whitespace().next()?, line.contains("[read, read-only]"))))
        .filter(|(name, _)| name.contains('.'))
        .collect();
    let mut reads: Vec<&str> = commands.iter().filter(|(_, read)| *read).map(|(name, _)| *name).collect();
    if !reads.contains(&"input.keys") {
        return common::skip(format!("an older engine ({} commands)", commands.len()));
    }
    reads.sort_unstable();
    // What we send as a read must be one to the engine: a command it calls a write, or does
    // not have, would change a game (or fail) where we promised only to look.
    // Reads newer than some engines the editor runs with: an engine without one answers E0412,
    // which the editor says (the timeline's Step cost lane: "the engine is older").
    const NEWER: &[&str] = &[
        "profile.steps",
        "profile.summary",
        "profile.spikes",
        "profile.flame",
        "profile.ab",
        "optimize.levers",
        "optimize.try",
        "world.series",
        "session.hands",
        "session.writes",
        "session.mode",
        "script.complete",
        "graph.uses",
        "assets.picture",
    ];
    for ours in READ_COMMANDS {
        match commands.iter().find(|(name, _)| name == ours) {
            Some((_, read)) => assert!(*read, "`{ours}` is in READ_COMMANDS and the engine calls it a write"),
            None if NEWER.contains(ours) => eprintln!("NOTE: this engine is older and has no `{ours}`"),
            None => panic!("`{ours}` is in READ_COMMANDS and this engine has no such command"),
        }
    }
    // A read the engine has and we do not list is treated as a write here, which is safe:
    // it is said, not failed, so a newer engine does not stop the gate.
    for new in reads.iter().filter(|name| !READ_COMMANDS.contains(name)) {
        eprintln!("NOTE: the engine has a read command READ_COMMANDS does not list: {new}");
    }
}

/// The server is given no secret of ours, and a frame says when it was handed on.
#[test]
fn the_real_server_starts_with_the_limited_environment() {
    let Some(frost) = frost() else { return };
    // SAFETY: a sentinel only this test reads; nothing else in this process looks at it.
    unsafe { std::env::set_var("STUDIO_TEST_SECRET_TOKEN", "sentinel") };
    assert!(!ide_engine::env_allowed("STUDIO_TEST_SECRET_TOKEN"));
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &rectangle_game(dir.path())).unwrap();
    let pid = session.pid().unwrap();
    #[cfg(unix)]
    {
        let seen =
            std::process::Command::new("ps").args(["eww", "-o", "command=", "-p", &pid.to_string()]).output().unwrap();
        let seen = String::from_utf8_lossy(&seen.stdout);
        assert!(seen.contains("serve"), "{seen}");
        assert!(!seen.contains("STUDIO_TEST_SECRET_TOKEN"), "the child sees the planted secret");
    }
    let frame = session.capture().unwrap();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs_f64() * 1000.0;
    assert!((now - frame.sent_at).abs() < 5000.0);
    drop(session);
    #[cfg(unix)]
    assert!(ide_engine_command_line(pid).is_none(), "the server is gone once its session is");
}

#[cfg(unix)]
fn ide_engine_command_line(pid: u32) -> Option<String> {
    let out = std::process::Command::new("ps").args(["-o", "command=", "-p", &pid.to_string()]).output().ok()?;
    let line = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    (!line.is_empty()).then_some(line)
}

#[test]
fn a_game_nobody_opened_gets_its_first_picture_without_a_window() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let out = dir.path().join("first.png");
    ide_engine::first_picture(&frost, &project, &out).unwrap();
    assert!(std::fs::read(&out).unwrap().starts_with(b"\x89PNG"));
    // A game that cannot load says so and leaves no picture behind.
    std::fs::write(dir.path().join("demo.luau"), "this is not a script").unwrap();
    let broken = dir.path().join("broken.png");
    assert!(ide_engine::first_picture(&frost, &project, &broken).is_err());
    assert!(!broken.exists());
}

#[test]
fn the_reference_has_the_api_and_the_games_own_components_without_a_running_game() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let reference = ide_engine::reference(&frost, &project).unwrap();
    assert!(reference.types.contains("declare function find(name: string): Entity?"));
    assert!(reference.game && reference.types.contains("| \"Player\""));
    assert!(reference.text.contains("| `find(\"name\")` |"));
    // A game whose script does not load still has the engine's part. Whether it has the
    // game's components too is the engine's to say: a newer one writes them all the same.
    std::fs::write(dir.path().join("demo.luau"), "this is not a script").unwrap();
    let broken = ide_engine::reference(&frost, &project).unwrap();
    assert!(broken.types.contains("declare function find(name: string): Entity?"));
    assert_eq!(broken.game, broken.types.contains("| \"Player\""));
}

#[test]
fn a_pictures_draw_count_stays_until_another_picture_is_drawn() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = Session::start(&frost, &project).unwrap();
    session.capture().unwrap();
    // Another client of the game (an agent that joined it) steps it before the editor asks
    // what the picture cost: the engine tells the frame that drew the picture all the same.
    session.step(1).unwrap();
    let profile = session.profile().unwrap();
    assert!(profile.draws.is_some_and(|n| n > 0), "{profile:?}");
    // Asked again with no new picture, it is the same frame: reads and steps draw nothing.
    let again = session.profile().unwrap();
    assert_eq!(again, profile);
}

/// What the game asks to hear comes with how (its volume and speed), and a sound the game
/// lists can be read to be heard; no other file can.
#[test]
fn a_played_sound_comes_with_its_volume_and_its_file_can_be_read() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "pong", dir.path());
    let session = started(&frost, &project).unwrap();
    session.step(900).unwrap();
    let heard = session.audio(None).unwrap();
    let play = heard.iter().find(|sound| sound.request == "play").expect("a rally plays a sound");
    let name = play.name.clone().unwrap();
    assert!(play.volume.is_some_and(|v| v > 0.0) && play.pitch.is_some_and(|p| p > 0.0), "{play:?}");
    let bytes = session.sound_file(&name).unwrap();
    assert_eq!(&bytes[..4], b"RIFF", "{name} is a WAV file");
    assert!(session.sound_file("game.toml").is_err(), "a file the game does not list as a sound");
    assert!(session.sound_file("../game.toml").is_err());
}

/// A game played with the pointer says which two actions hold its place, and its button is a
/// key of the map; a game without one says none.
#[test]
fn the_key_map_names_the_pointers_actions_and_its_button() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = started(&frost, &made(&frost, "shooter", &dir.path().join("shooter"))).unwrap();
    let keys = session.keys().unwrap();
    let pointer = keys.pointer.expect("the shooter is aimed with the pointer");
    assert_eq!((pointer.player, pointer.x.as_str(), pointer.y.as_str()), (0, "aim_x", "aim_y"));
    assert!(keys.keys.iter().any(|k| k.key.as_deref() == Some("MouseLeft")), "its button is a key");
    // The pointer's place is input like any other: set, the game reads it.
    session.set_input(pointer.player, &pointer.x, 0.5).unwrap();
    let pong = started(&frost, &made(&frost, "pong", &dir.path().join("pong"))).unwrap();
    assert_eq!(pong.keys().unwrap().pointer, None);
}
