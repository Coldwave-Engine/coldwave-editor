//! One game for the person and the agent, against the real engine when it can be joined
//! (`frost mcp --join`): the game on screen is served on this machine's port too, an agent's MCP
//! server joins that game, and both are hands in it. Skipped with an engine from before, never
//! with the pinned one (FROST_BIN).

use ide_engine::{Session, can_join, joinable, mcp_join_args};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

mod common;
use common::{frost, rectangle_game};

fn hands(session: &Session) -> Vec<Value> {
    let said: Value = serde_json::from_str(&session.read("session.hands", "").unwrap()).unwrap();
    said["hands"].as_array().cloned().unwrap_or_default()
}

#[test]
fn the_agent_joins_the_game_on_screen_and_both_are_named() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    if !can_join(&frost) {
        common::skip("this engine cannot be joined (no `frost mcp --join`)");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = Session::start(&frost, &project).unwrap();
    let until = Instant::now() + Duration::from_secs(5);
    let join = loop {
        if let Some(join) = joinable(&project) {
            break join;
        }
        assert!(Instant::now() < until, "the served game never said where it can be joined");
        std::thread::sleep(Duration::from_millis(20));
    };
    // Joined by the engine's own files where it writes them, else at its port with a token.
    assert!(join.files.is_some() || join.address.starts_with("127.0.0.1:"), "{join:?}");

    // An agent's MCP server, started as the editor offers it, joins that game.
    let mut agent = Command::new(&frost)
        .args(mcp_join_args(&join))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut to = agent.stdin.take().unwrap();
    let mut from = BufReader::new(agent.stdout.take().unwrap());
    let hello = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "Claude", "version": "test"}}});
    writeln!(to, "{hello}").unwrap();
    let mut line = String::new();
    from.read_line(&mut line).unwrap();
    let answer: Value = serde_json::from_str(&line).unwrap();
    assert!(answer["result"].is_object(), "{line}");
    writeln!(to, "{}", json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).unwrap();

    // The person, as the editor named them, and the agent, as its client names itself.
    let until = Instant::now() + Duration::from_secs(5);
    loop {
        let all = hands(&session);
        let who =
            |kind: &str| all.iter().find(|h| h["kind"] == kind && h["connected"] != false).map(|h| h["who"].clone());
        if who("person") == Some(json!("You")) && who("agent") == Some(json!("Claude")) {
            break;
        }
        assert!(Instant::now() < until, "hands never named the person and the agent: {all:?}");
        std::thread::sleep(Duration::from_millis(50));
    }

    // The game on screen ends: so does the agent's, and the way in (token or files) goes.
    let ways: Vec<PathBuf> = match &join.files {
        Some(files) => vec![files.session.clone(), files.plans.clone()],
        None => vec![join.token_file.clone()],
    };
    drop(session);
    let status = agent.wait().unwrap();
    assert!(!status.success(), "the agent's server outlived the game it joined");
    for way in ways {
        assert!(!way.exists(), "{} outlived the game", way.display());
    }
    assert!(joinable(&project).is_none());
}
