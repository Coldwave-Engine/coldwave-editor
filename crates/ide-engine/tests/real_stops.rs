//! Where a game stops, against the real engine: a failing test, a breakpoint, a script that
//! fails in a step, and what a stopped script holds. Skipped when the engine's tool is not at
//! hand.

use ide_engine::Session;

mod common;
use common::{frost, made, rectangle_game, started};

/// A game whose script was changed since it was committed fails its test, and the failure
/// is one row at the line that wrote the first value that differs, with the step to go to;
/// going there puts the game at that step of the recorded run.
#[test]
fn a_failing_test_names_the_line_and_the_game_goes_to_its_step() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "platformer", &dir.path().join("runs"));
    let folder = project.parent().unwrap();
    // A second recording of the same game is a run of its test too.
    std::fs::copy(&project, folder.join("game-pad.toml")).unwrap();
    let passed = ide_engine::test_files(&frost, &project, false).unwrap();
    assert!(passed.passed && passed.problem.is_none(), "{}", passed.said);
    assert_eq!((passed.runs, passed.failed, passed.own), (2, 0, true), "{passed:?}");
    // Every run, each in its steps.
    assert_eq!(passed.each.len(), 2, "{passed:?}");
    assert!(passed.each.iter().all(|r| r.passed && r.line.ends_with(" steps")), "{:?}", passed.each);

    let git = |args: &[&str]| {
        let done = std::process::Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@t.t", "-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(folder)
            .output();
        done.is_ok_and(|done| done.status.success())
    };
    if !(git(&["init", "-q"]) && git(&["add", "-A"]) && git(&["commit", "-q", "-m", "as it was"])) {
        common::skip("no git to commit the game with");
        return;
    }
    let script = folder.join("main.luau");
    let text = std::fs::read_to_string(&script).unwrap();
    assert!(text.contains("FRICTION = 110,"));
    std::fs::write(&script, text.replace("FRICTION = 110,", "FRICTION = 90,")).unwrap();

    let failed = ide_engine::test_files(&frost, &project, false).unwrap();
    assert!(!failed.passed);
    // Both runs differ; the one told of is the one the editor plays.
    assert_eq!((failed.runs, failed.failed, failed.own, failed.run.as_str()), (2, 2, true, "game.toml"));
    assert!(failed.each.iter().all(|r| !r.passed && !r.line.is_empty()), "{:?}", failed.each);
    // An engine that writes its test as JSON says the run's length too.
    match failed.steps {
        Some(steps) => assert!(steps > 0, "{failed:?}"),
        None => eprintln!("NOTE: this engine does not write its test as JSON"),
    }
    let Some(step) = failed.step else {
        common::skip(format!("this engine does not say where a failing test first differs: {}", failed.said));
        return;
    };
    let row = failed.problem.unwrap();
    assert!(row.file.as_deref().is_some_and(|file| file.ends_with("main.luau")), "{row:?}");
    assert!(row.line.is_some() && row.message.contains(&format!("at step {step}: ")), "{row:?}");

    let session = started(&frost, &project).unwrap();
    session.step(5).unwrap();
    assert_eq!(session.seek_recorded(step).unwrap().step, step);
    assert_eq!(session.history().unwrap().step, u64::from(step));
    drop(session);

    // Accepted, one run at a time as each card's Accept does: the project file holds the game
    // to what it comes to now, and the other run fails until it is accepted too.
    let before = std::fs::read_to_string(&project).unwrap();
    let accepted = ide_engine::test_files(&frost, &project, true).unwrap();
    assert_eq!((accepted.runs, accepted.failed, accepted.run.as_str()), (2, 1, "game-pad.toml"), "{}", accepted.said);
    let accepted = ide_engine::accept_files(&frost, &project, "game-pad.toml", true).unwrap().tested;
    assert!(accepted.passed && accepted.failed == 0, "{}", accepted.said);
    assert_ne!(std::fs::read_to_string(&project).unwrap(), before);
    assert!(ide_engine::test_files(&frost, &project, false).unwrap().passed);

    // Changed again after the Accept: the value that differs is read over the run as the game
    // is now and as it was accepted, both through the door, and the two differ.
    std::fs::write(&script, text.replace("FRICTION = 110,", "FRICTION = 70,")).unwrap();
    let failed = ide_engine::test_files(&frost, &project, false).unwrap();
    let Some(found) = failed.line.split_once(" is ").map(|(name, _)| name.to_owned()) else {
        panic!("no value named: {}", failed.said);
    };
    let parts: Vec<&str> = found.rsplitn(3, '.').collect();
    let (field, component, entity) = (parts[0], parts[1], parts[2]);
    let session = started(&frost, &project).unwrap();
    let read = |against: Option<&str>| {
        // The run up to well past the step the two part at, as the lane asks for the rail's length.
        let to = failed.step.unwrap_or(0) + 600;
        let mut params = serde_json::json!({ "entity": entity, "component": component, "field": field, "from": 0, "to": to, "buckets": 40 });
        if let Some(against) = against {
            params["against"] = serde_json::json!(against);
        }
        session.read("world.series", &params.to_string())
    };
    match read(Some("accepted")) {
        Ok(accepted) => {
            let now = read(None).unwrap();
            let lasts = |said: &str| -> Vec<serde_json::Value> {
                let said: serde_json::Value = serde_json::from_str(said).unwrap();
                said["buckets"].as_array().unwrap().iter().map(|b| b["last"].clone()).collect()
            };
            assert_ne!(lasts(&now), lasts(&accepted), "the accepted run is another run");
            // And the accepted game's events, played aside, for the Recorded row.
            match session.read(
                "events.since",
                &serde_json::json!({ "against": "accepted", "to": failed.step.unwrap_or(0) + 600 }).to_string(),
            ) {
                Ok(said) => {
                    let said: serde_json::Value = serde_json::from_str(&said).unwrap();
                    assert_eq!(said["against"], "accepted", "{said}");
                    assert!(said["events"].is_array(), "{said}");
                }
                Err(e) => eprintln!("NOTE: this engine does not read the accepted run's events: {}", e.message),
            }
        }
        Err(e) => common::skip(format!("this engine does not read the accepted run: {}", e.message)),
    }
}

/// A stop is part way through a step: the game refuses to move and says so at once
/// (`E0441`), everything that only reads answers, and Continue lets it go on.
#[test]
fn a_breakpoint_stops_the_game_which_still_answers_and_goes_on_from_continue() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let script = dir.path().join("demo.luau");
    let source = std::fs::read_to_string(&script).unwrap();
    let line = source.lines().position(|l| l.trim_start().starts_with("function step")).unwrap() as u32 + 2;
    let session = started(&frost, &project).unwrap();
    let attached = session.debug_attach().unwrap();
    assert!(attached.attached && attached.named && !attached.paused, "{attached:?}");

    let placed = session.debug_breakpoints(&script, &[line]).unwrap();
    assert_eq!((placed.len(), placed[0].asked), (1, line));
    let at = placed[0].line.expect("a line with code");

    // The step ends early, and the game is where the script stopped.
    assert_eq!(session.step(10).unwrap().step, 1);
    let state = session.debug_state().unwrap();
    assert!(state.paused, "{state:?}");
    assert_eq!(
        (state.reason.as_deref(), state.name.as_deref(), state.line),
        (Some("breakpoint"), Some("demo.luau"), Some(at))
    );
    assert_eq!(state.file.as_deref(), Some(script.to_string_lossy().as_ref()));

    let stack = session.debug_stack().unwrap();
    assert_eq!(
        (stack[0].function.as_str(), stack[0].line, stack[0].file.as_str()),
        ("step", at, state.file.as_deref().unwrap())
    );
    let scope = session.debug_scope(0).unwrap();
    assert!(scope.locals.iter().any(|v| v.name == "dt" && v.kind == "number"), "{scope:?}");
    // A watch: Luau run where the script stands, seeing its locals; one that fails says why.
    match session.debug_evaluate("dt * 2", 0) {
        Err(refused) if refused.message.starts_with("E0412") => eprintln!("NOTE: this engine does not evaluate"),
        Err(refused) => panic!("{}", refused.message),
        Ok(said) => {
            let dt: f64 = scope.locals.iter().find(|v| v.name == "dt").unwrap().value.parse().unwrap();
            assert_eq!((said.value.name.as_str(), said.value.kind.as_str()), ("dt * 2", "number"));
            assert!((said.value.value.parse::<f64>().unwrap() - dt * 2.0).abs() < 1e-6, "{said:?}");
            let player = session.debug_evaluate("return find(\"player\")", 0).unwrap();
            assert_eq!(player.thing.as_deref(), Some("player"), "{player:?}");
            let wrong = session.debug_evaluate("nil + 1", 0).unwrap_err();
            assert!(wrong.message.starts_with('E'), "{}", wrong.message);
        }
    }

    // Whatever would move the game is refused at once, in the engine's words.
    let started = std::time::Instant::now();
    let error = session.step(1).unwrap_err();
    assert!(error.message.starts_with("E0441"), "{}", error.message);
    let (events, got) = std::sync::mpsc::channel();
    session.play(30, 1.0, move |event| drop(events.send(event)));
    let event = got.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
    assert_eq!(event, ide_engine::EngineEvent::Paused, "a held script is not a failed step");
    assert!(!session.is_playing());
    // Everything the Studio reads still answers.
    session.info().unwrap();
    session.entities().unwrap();
    session.components().unwrap();
    session.reloads().unwrap();
    session.audio(None).unwrap();
    session.profile().unwrap();
    session.capture().unwrap();
    assert!(started.elapsed() < std::time::Duration::from_secs(5), "nothing waits for the stop to end");

    // A step to the next line, then on: the breakpoint is met again in the next step of the game.
    let next = session.debug_step("over").unwrap();
    assert!(next.paused && next.reason.as_deref() == Some("step") && next.line > Some(at), "{next:?}");
    assert!(!session.debug_continue().unwrap().paused);
    assert_eq!(session.step(10).unwrap().step, 2);
    assert!(session.debug_state().unwrap().paused);

    // Breakpoints stay through a script loaded again and a game started over.
    assert!(!session.debug_continue().unwrap().paused);
    session.reload("demo.luau", &source).unwrap();
    session.reset().unwrap();
    assert!(!session.debug_state().unwrap().paused, "a game started over holds nothing");
    assert_eq!(session.step(10).unwrap().step, 1);
    assert!(session.debug_state().unwrap().paused);

    // Going back plays the game again from its start, and that is not debugged again: it
    // arrives, with nothing held.
    assert!(!session.debug_continue().unwrap().paused);
    assert_eq!(session.step(10).unwrap().step, 2);
    assert!(!session.debug_continue().unwrap().paused);
    assert_eq!(session.step(10).unwrap().step, 3);
    assert_eq!(session.seek(2).unwrap().step, 2);
    assert!(!session.debug_state().unwrap().paused);
    assert_eq!(session.step(10).unwrap().step, 3);

    // What a script prints is read with its place. The fixture prints nothing: a line is added.
    let printing = source.replacen("function step", "print(\"loaded\", 1)\nfunction step", 1);
    assert!(!session.debug_continue().unwrap().paused);
    session.reload("demo.luau", &printing).unwrap();
    let said = session.said(0).unwrap();
    let line = said.lines.iter().find(|l| l.text == "loaded\t1").expect("the printed line");
    assert_eq!((line.name.as_deref(), line.warning), (Some("demo.luau"), false));
    assert_eq!(line.file.as_deref(), Some(script.to_string_lossy().as_ref()));
    assert!(line.line.is_some() && said.made >= line.number);
    assert!(session.said(said.made).unwrap().lines.is_empty(), "each line once");
    session.reload("demo.luau", &source).unwrap();

    // With none left the game runs.
    session.debug_breakpoints(&script, &[]).unwrap();
    assert_eq!(session.step(10).unwrap().step, 13);
}

#[test]
fn a_script_that_fails_in_a_step_holds_the_game_there_with_its_picture_and_goes_on_after_a_fix() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let script = dir.path().join("demo.luau");
    let good = std::fs::read_to_string(&script).unwrap();
    // From its 51st step the script multiplies a value it never set.
    let failing = good.replacen(
        "function step(dt)\n",
        "function step(dt)\n    state.n = (state.n or 0) + 1\n    if state.n > 50 then local v = state.speed * 2 end\n",
        1,
    );
    let line = 1 + failing.lines().position(|l| l.contains("state.speed * 2")).unwrap() as u32;
    std::fs::write(&script, &failing).unwrap();
    // On purpose not attached: an engine with no debugger, where a failing step is refused (with
    // the debugger attached, as the editor runs a game, the same error is a stop at its line).
    let session = Session::start(&frost, &project).unwrap();

    let refused = session.step(100).unwrap_err();
    assert!(refused.message.starts_with("E0302"), "{}", refused.message);
    // The editor names the place from the engine's fields: the file, and the line from zero.
    let problem = session.refusal().expect("the engine names where the script stopped");
    assert_eq!(problem.code.as_deref(), Some("E0302"));
    assert!(problem.file.as_deref().is_some_and(|f| f.ends_with("demo.luau")), "{problem:?}");
    assert_eq!(problem.line, Some(line - 1));
    // The game is held at the step that failed, as game.info says it: the step the editor shows.
    let held = session.info().unwrap().step;
    assert_eq!(held, 51);
    // Its picture is still there to show, at that step, without stepping it.
    let frame = session.capture().unwrap();
    assert_eq!(frame.step, held);
    assert_eq!(session.info().unwrap().step, held);
    // Saved without the mistake, the game goes on from where it is held.
    session.reload("demo.luau", &good).unwrap();
    assert_eq!(session.step(10).unwrap().step, held + 10);
}

#[test]
fn a_stopped_scripts_local_that_holds_a_thing_comes_with_its_name() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let script = dir.path().join("demo.luau");
    let source = std::fs::read_to_string(&script).unwrap();
    // Inside the loop over the players: `move(player, dt)`.
    let line = source.lines().position(|l| l.trim_start().starts_with("move(player")).unwrap() as u32 + 1;
    let session = started(&frost, &project).unwrap();
    session.debug_attach().unwrap();
    session.debug_breakpoints(&script, &[line]).unwrap();
    session.step(1).unwrap();
    assert!(session.debug_state().unwrap().paused);
    let scope = session.debug_scope(0).unwrap();
    let player = scope.locals.iter().find(|v| v.name == "player").expect("the loop's thing is in scope");
    assert!(player.entity.is_some(), "{player:?}");
    assert_eq!(player.entity_name.as_deref(), Some("player"));
    let dt = scope.locals.iter().find(|v| v.name == "dt").unwrap();
    assert_eq!(dt.entity, None, "a plain number is no thing");
}

#[test]
fn from_the_start_while_a_script_is_held_ends_the_stop_at_step_zero() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let script = dir.path().join("demo.luau");
    let source = std::fs::read_to_string(&script).unwrap();
    let line = source.lines().position(|l| l.trim_start().starts_with("move(player")).unwrap() as u32 + 1;
    let session = started(&frost, &project).unwrap();
    session.step(30).unwrap();
    session.debug_attach().unwrap();
    session.debug_breakpoints(&script, &[line]).unwrap();
    session.step(1).unwrap();
    assert!(session.debug_state().unwrap().paused);
    // Gone back to the start: the game is at step 0 and nothing is held.
    assert_eq!(session.seek(0).unwrap().step, 0);
    assert!(!session.debug_state().unwrap().paused);
}
