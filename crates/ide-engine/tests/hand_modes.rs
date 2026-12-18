//! A planning agent reads the game and changes nothing: it joins with the engine's read-only
//! file, or by its hand's own token where the engine gives one (tests/hand_tokens.rs), and is
//! refused every write (E0447), until the editor (only the editor, on the game's own streams)
//! lifts its mode with `session.mode`. Against the real engine; skipped with an engine that
//! does not write its own join files.

use ide_engine::{Session, can_join_files, find_frost, joinable};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Command, Stdio};
use std::time::{Duration, Instant};

fn frost() -> Option<PathBuf> {
    std::env::var("FROST_BIN")
        .ok()
        .map(PathBuf::from)
        .or_else(|| find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file))
}

fn rectangle_game(dir: &Path) -> PathBuf {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/first-2d");
    for name in ["game.toml", "demo.toml", "demo.luau"] {
        std::fs::copy(source.join(name), dir.join(name)).unwrap();
    }
    dir.join("game.toml")
}

/// One MCP request and its answer.
fn call(to: &mut ChildStdin, from: &mut impl BufRead, id: u64, method: &str, params: Value) -> Value {
    writeln!(to, "{}", json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).unwrap();
    loop {
        let mut line = String::new();
        assert!(from.read_line(&mut line).unwrap() > 0, "the agent's server ended");
        let answer: Value = serde_json::from_str(&line).unwrap();
        if answer["id"] == id {
            return answer;
        }
    }
}

/// What a tool call said: its text, and whether it was refused.
fn tool(to: &mut ChildStdin, from: &mut impl BufRead, id: u64, name: &str, args: Value) -> (String, bool) {
    let answer = call(to, from, id, "tools/call", json!({"name": name, "arguments": args}));
    let text = answer["result"]["content"][0]["text"].as_str().unwrap_or_default().to_owned();
    (text, answer["result"]["isError"] == true)
}

#[test]
fn a_planning_agent_is_refused_every_write_until_the_editor_lifts_its_mode() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    if !can_join_files(&frost) {
        eprintln!("SKIPPED: this engine writes no join files (no `--read-join-file`)");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    ide_engine::keep_session_tokens_for_tests();
    let session = Session::start(&frost, &project).unwrap();
    let files = joinable(&project).and_then(|join| join.files).expect("the session's join files");
    let until = Instant::now() + Duration::from_secs(5);
    while !files.plans.exists() {
        assert!(Instant::now() < until, "the engine never wrote its read-only join file");
        std::thread::sleep(Duration::from_millis(20));
    }
    // Both files are this user's alone, and neither their tokens nor their places are in
    // anything the session keeps of what the engine says.
    let token_in = |file: &PathBuf| {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(file).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "{} is {mode:o}", file.display());
        }
        let said: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        said["token"].as_str().unwrap().to_owned()
    };
    // Where the engine gives each hand a token, the session's file is gone once the game has
    // started (tests/hand_tokens.rs); its token is what the door read for tests before that.
    let sessions = if ide_engine::can_token_hands(&frost) {
        assert!(!files.session.exists(), "the session's own join file is on the disk");
        ide_engine::session_token_for_tests(&project).expect("the session's token")
    } else {
        token_in(&files.session)
    };
    let tokens = [sessions, token_in(&files.plans)];
    std::thread::sleep(Duration::from_millis(200));
    let kept = session.kept_words();
    for secret in
        tokens.iter().map(String::as_str).chain([files.session.to_str().unwrap(), files.plans.to_str().unwrap()])
    {
        assert!(!kept.contains(secret), "the session kept {secret:?} in {kept:?}");
    }

    // A planning agent: the read-only file, and plan as its mode.
    let mut agent = Command::new(&frost)
        .arg("mcp")
        .arg("--join-file")
        .arg(&files.plans)
        .args(["--mode", "plan", "--tag", "task-1"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut to = agent.stdin.take().unwrap();
    let mut from = BufReader::new(agent.stdout.take().unwrap());
    let init = call(
        &mut to,
        &mut from,
        1,
        "initialize",
        json!({
        "protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "Claude", "version": "test"}}),
    );
    assert!(init["result"].is_object(), "{init}");
    writeln!(to, "{}", json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).unwrap();

    // It reads the game; every write is refused, in the engine's words.
    let (said, refused) = tool(&mut to, &mut from, 2, "game_info", json!({}));
    assert!(!refused, "a read was refused: {said}");
    let (said, refused) = tool(&mut to, &mut from, 3, "game_step", json!({"steps": 1}));
    assert!(refused && said.starts_with("E0447"), "a planning hand stepped the game: {said}");

    // The editor lifts its mode, on the game's own streams: the same connection now writes.
    let hand = {
        let said: Value = serde_json::from_str(&session.read("session.hands", "").unwrap()).unwrap();
        let agent = said["hands"].as_array().unwrap().iter().find(|h| h["tag"] == "task-1").cloned();
        let agent = agent.expect("the agent's hand, by its tag");
        assert_eq!(agent["mode"], "plan", "{agent}");
        agent["hand"].as_i64().unwrap()
    };
    let lifted: Value = serde_json::from_str(
        &session.read("session.mode", &json!({"hand": hand, "mode": "trial"}).to_string()).unwrap(),
    )
    .unwrap();
    assert_eq!(lifted["mode"], "trial", "{lifted}");
    let (said, refused) = tool(&mut to, &mut from, 4, "game_step", json!({"steps": 1}));
    assert!(!refused, "a lifted hand was still refused: {said}");

    // And planning again takes the right back.
    session.read("session.mode", &json!({"hand": hand, "mode": "plan"}).to_string()).unwrap();
    let (said, refused) = tool(&mut to, &mut from, 5, "game_step", json!({"steps": 1}));
    assert!(refused && said.starts_with("E0447"), "{said}");

    drop(session);
    let _ = agent.wait();
    // The session's end takes both files with it.
    assert!(!files.session.exists() && !files.plans.exists(), "a join file outlived the game");
}

/// The agent's server as the editor starts it for a conversation: joined as `hand_join` says
/// (ops/engine/hands.rs passes the same through the agent's session), tagged by its id.
fn conversation_server(frost: &Path, project: &Path, tag: &str) -> std::process::Child {
    let join = joinable(project).expect("the game on screen can be joined");
    let mut args = ide_engine::mcp_join_args(&join);
    let hand = ide_engine::hand_join(project, tag);
    if let Some(file) = hand.join_file {
        let at = args.iter().position(|a| a == "--join-file").expect("joined by file") + 1;
        args[at] = file.to_string_lossy().into_owned();
    }
    if let Some(mode) = hand.mode {
        args.extend(["--mode".into(), mode]);
    }
    args.extend(["--tag".into(), tag.into()]);
    Command::new(frost).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap()
}

#[test]
fn a_planning_conversation_changes_nothing_in_the_game_until_the_editor_lifts_its_mode() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    if !can_join_files(&frost) {
        eprintln!("SKIPPED: this engine writes no join files (no `--read-join-file`)");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    ide_engine::keep_session_tokens_for_tests();
    let session = Session::start(&frost, &project).unwrap();
    let files = joinable(&project).and_then(|join| join.files).expect("the session's join files");
    let until = Instant::now() + Duration::from_secs(5);
    while !files.plans.exists() {
        assert!(Instant::now() < until, "the engine never wrote its read-only join file");
        std::thread::sleep(Duration::from_millis(20));
    }
    // The editor said this conversation plans: its server joins by the read-only file.
    let tag = "conversation-plans";
    assert!(ide_engine::set_hand_mode(tag, "plan"));
    let own = ide_engine::hand_join(&project, tag).join_file.expect("the conversation's own join file");
    let said: Value = serde_json::from_str(&std::fs::read_to_string(&own).unwrap()).unwrap();
    if ide_engine::can_token_hands(&frost) {
        // Its hand's own token, which the engine holds to reads while it plans (tests/hand_tokens.rs).
        let sessions = ide_engine::session_token_for_tests(&project).expect("the session's token");
        assert_ne!(said["token"], json!(sessions), "a planning conversation was handed the session's token");
    } else {
        assert_eq!(said["read_only"], true, "a planning conversation's file holds the read-only token");
    }
    let mut agent = conversation_server(&frost, &project, tag);
    let mut to = agent.stdin.take().unwrap();
    let mut from = BufReader::new(agent.stdout.take().unwrap());
    let hello = json!({"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "Claude", "version": "test"}});
    assert!(call(&mut to, &mut from, 1, "initialize", hello)["result"].is_object());
    writeln!(to, "{}", json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).unwrap();

    // From its first call, the ENGINE refuses its write.
    let set = json!({"entity": "platform", "component": "Transform", "field": "x", "value": 300.0});
    let (said, refused) = tool(&mut to, &mut from, 2, "world_set", set.clone());
    assert!(refused && said.starts_with("E0447"), "a planning conversation changed the game: {said}");
    let x = |session: &Session| -> Value {
        let got: Value = serde_json::from_str(
            &session.read("world.get", &json!({"entity": "platform", "component": "Transform"}).to_string()).unwrap(),
        )
        .unwrap();
        got["components"]["Transform"]["x"].clone()
    };
    assert_eq!(x(&session), json!(640.0), "the platform moved");

    // The person leaves Plans only: the editor lifts the hand's mode, and the write goes through.
    let hand = {
        let said: Value = serde_json::from_str(&session.read("session.hands", "").unwrap()).unwrap();
        let agent = said["hands"].as_array().unwrap().iter().find(|h| h["tag"] == tag).cloned();
        agent.expect("the conversation's hand, by its tag")["hand"].as_i64().unwrap()
    };
    session.read("session.mode", &json!({"hand": hand, "mode": "ask"}).to_string()).unwrap();
    let (said, refused) = tool(&mut to, &mut from, 3, "world_set", set);
    assert!(!refused, "a lifted conversation was still refused: {said}");
    assert_eq!(x(&session), json!(300.0), "the write did not reach the game");
    drop(session);
    let _ = agent.wait();
}

/// Joins `tag`'s server with `args` and says hello; the server and its streams.
fn joined(frost: &Path, args: &[String]) -> (std::process::Child, ChildStdin, BufReader<std::process::ChildStdout>) {
    let mut agent = Command::new(frost)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut to = agent.stdin.take().unwrap();
    let mut from = BufReader::new(agent.stdout.take().unwrap());
    let hello = json!({"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "Claude", "version": "test"}});
    assert!(call(&mut to, &mut from, 1, "initialize", hello)["result"].is_object());
    writeln!(to, "{}", json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).unwrap();
    (agent, to, from)
}

#[test]
fn planning_survives_the_conversations_connection_dropping_and_joining_again() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    if !can_join_files(&frost) {
        eprintln!("SKIPPED: this engine writes no join files (no `--read-join-file`)");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = Session::start(&frost, &project).unwrap();
    let files = joinable(&project).and_then(|join| join.files).expect("the session's join files");
    let until = Instant::now() + Duration::from_secs(5);
    while !files.plans.exists() {
        assert!(Instant::now() < until, "the engine never wrote its join files");
        std::thread::sleep(Duration::from_millis(20));
    }
    // The conversation asks when its session starts: the session's writable file, in "ask". These
    // are the arguments its agent keeps for the session's life.
    let tag = "conversation-switched";
    assert!(ide_engine::set_hand_mode(tag, "ask"));
    let first: Vec<String> = {
        // As the host gives them (ops/engine/hands.rs): the conversation's own join file.
        let join = joinable(&project).unwrap();
        let mut args = ide_engine::mcp_join_args(&join);
        let hand = ide_engine::hand_join(&project, tag);
        let own = hand.join_file.expect("the conversation's own join file");
        assert_ne!(own, files.session, "a conversation joins by its own file, not the session's");
        let at = args.iter().position(|a| a == "--join-file").unwrap() + 1;
        args[at] = own.to_string_lossy().into_owned();
        args.extend(["--mode".into(), "ask".into(), "--tag".into(), tag.into()]);
        args
    };
    let (mut agent, mut to, mut from) = joined(&frost, &first);
    let set = json!({"entity": "platform", "component": "Transform", "field": "x", "value": 300.0});
    let (said, refused) = tool(&mut to, &mut from, 2, "game_info", json!({}));
    assert!(!refused, "{said}");
    // The person picks Plans only after it joined: the editor says so to the engine and the host.
    let hand = {
        let said: Value = serde_json::from_str(&session.read("session.hands", "").unwrap()).unwrap();
        let agent = said["hands"].as_array().unwrap().iter().find(|h| h["tag"] == tag).cloned();
        agent.expect("the conversation's hand")["hand"].as_i64().unwrap()
    };
    session.read("session.mode", &json!({"hand": hand, "mode": "plan"}).to_string()).unwrap();
    assert!(ide_engine::set_hand_mode(tag, "plan"));
    // Its server goes away and comes back with the arguments it started with (the agent's MCP
    // server restarting): its first write is refused all the same.
    drop(to);
    let _ = agent.kill();
    let _ = agent.wait();
    let (mut again, mut to, mut from) = joined(&frost, &first);
    let (said, refused) = tool(&mut to, &mut from, 3, "world_set", set.clone());
    assert!(refused && said.starts_with("E0447"), "a conversation in Plans only rejoined and wrote: {said}");
    drop(to);
    let _ = again.kill();
    let _ = again.wait();
    // A server started anew for it (a new session) joins as the host says now: planning.
    assert_eq!(ide_engine::hand_join(&project, tag).mode.as_deref(), Some("plan"));
    let mut anew = conversation_server(&frost, &project, tag);
    let mut to = anew.stdin.take().unwrap();
    let mut from = BufReader::new(anew.stdout.take().unwrap());
    let hello = json!({"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "Claude", "version": "test"}});
    assert!(call(&mut to, &mut from, 1, "initialize", hello)["result"].is_object());
    writeln!(to, "{}", json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).unwrap();
    let (said, refused) = tool(&mut to, &mut from, 2, "world_set", set);
    assert!(refused && said.starts_with("E0447"), "{said}");
    drop(session);
    let _ = anew.wait();
}

#[test]
fn a_conversation_joins_the_game_again_after_it_restarts_by_the_arguments_it_started_with() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    if !can_join_files(&frost) {
        eprintln!("SKIPPED: this engine writes no join files (no `--read-join-file`)");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let wait_for = |file: &Path| {
        let until = Instant::now() + Duration::from_secs(10);
        while !file.exists() {
            assert!(Instant::now() < until, "{} was never written", file.display());
            std::thread::sleep(Duration::from_millis(20));
        }
    };
    let session = Session::start(&frost, &project).unwrap();
    wait_for(&joinable(&project).and_then(|join| join.files).unwrap().plans);
    let tag = "conversation-across-restarts";
    assert!(ide_engine::set_hand_mode(tag, "ask"));
    // The arguments its agent keeps for the session's life.
    let first: Vec<String> = {
        let mut args = ide_engine::mcp_join_args(&joinable(&project).unwrap());
        let own = ide_engine::hand_join(&project, tag).join_file.expect("its own join file");
        let at = args.iter().position(|a| a == "--join-file").unwrap() + 1;
        args[at] = own.to_string_lossy().into_owned();
        args.extend(["--mode".into(), "ask".into(), "--tag".into(), tag.into()]);
        args
    };
    let (mut agent, mut to, mut from) = joined(&frost, &first);
    let (said, refused) = tool(&mut to, &mut from, 2, "game_info", json!({}));
    assert!(!refused, "{said}");
    drop(to);
    let _ = agent.kill();
    let _ = agent.wait();
    // The game ends and starts again: new engine files, and the conversation's own path written anew.
    drop(session);
    let session = Session::start(&frost, &project).unwrap();
    let own = PathBuf::from(&first[first.iter().position(|a| a == "--join-file").unwrap() + 1]);
    wait_for(&own);
    std::thread::sleep(Duration::from_millis(50));
    let (mut again, mut to, mut from) = joined(&frost, &first);
    let set = json!({"entity": "platform", "component": "Transform", "field": "x", "value": 300.0});
    let (said, refused) = tool(&mut to, &mut from, 2, "world_set", set.clone());
    assert!(!refused, "a conversation asking could not write in the restarted game: {said}");
    drop(to);
    let _ = again.kill();
    let _ = again.wait();
    // Put into planning in the new game: the same arguments join read-only.
    assert!(ide_engine::set_hand_mode(tag, "plan"));
    let (mut planning, mut to, mut from) = joined(&frost, &first);
    let (said, refused) = tool(&mut to, &mut from, 2, "world_set", set);
    assert!(refused && said.starts_with("E0447"), "{said}");
    drop(to);
    let _ = planning.kill();
    let _ = planning.wait();
    drop(session);
}
