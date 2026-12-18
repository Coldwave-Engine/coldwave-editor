//! The MCP server entry agents are offered, run for real: its command and arguments start
//! the engine's server over standard streams (no window), and it lists the game's tools.
//! Needs the engine's tool: `FROST_BIN`, a `frost` on `PATH`, or a checkout of the engine built
//! beside this repository. Skipped otherwise.

use ide_engine::{Session, can_join, create_project, find_frost, joinable, mcp_server};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};

fn frost() -> Option<PathBuf> {
    let beside = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../coldwave/target/release/frost");
    std::env::var("FROST_BIN")
        .ok()
        .map(PathBuf::from)
        .or_else(|| find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file))
        .or_else(|| beside.is_file().then_some(beside))
}

#[test]
fn the_offered_server_answers_mcp_and_lists_the_game_tools() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    create_project(&frost, "pong", dir.path()).unwrap();
    // An engine that can be joined offers the game on screen, and so none without one: the
    // agent's own game would not be the person's. An engine from before starts its own.
    let mut _on_screen = None;
    if can_join(&frost) {
        assert!(mcp_server(dir.path(), frost.to_str(), &ide_engine::ColdwavePlaces::default()).is_none());
        let project = dir.path().join("game.toml");
        _on_screen = Some(Session::start(&frost, &project).unwrap());
        let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while joinable(&project).is_none() {
            assert!(std::time::Instant::now() < until, "the game on screen never said where to join it");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }
    let server = mcp_server(dir.path(), frost.to_str(), &ide_engine::ColdwavePlaces::default())
        .expect("a game with a tool gets the server");

    let mut child = Command::new(server.command.as_deref().unwrap())
        .args(&server.args)
        .current_dir(dir.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let mut ask = |request: Value| -> Value {
        writeln!(stdin, "{request}").unwrap();
        stdin.flush().unwrap();
        let mut line = String::new();
        stdout.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap_or_else(|e| panic!("not JSON ({e}): {line}"))
    };

    let hello = ask(json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": { "protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": { "name": "test", "version": "0" } },
    }));
    assert_eq!(hello["result"]["serverInfo"]["name"], "frost", "{hello}");
    let listed = ask(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} }));
    let names: Vec<&str> =
        listed["result"]["tools"].as_array().unwrap().iter().filter_map(|t| t["name"].as_str()).collect();
    for tool in ["game_info", "game_step", "frame_capture"] {
        assert!(names.contains(&tool), "{tool} missing from {names:?}");
    }
    // A newer engine lists the tools an agent starts with, and `tools_more` gives the others.
    assert!(names.contains(&"world_entities") || names.contains(&"tools_more"), "{names:?}");

    // The server reads until its input closes, so it cannot outlive whoever started it.
    drop(ask);
    drop(stdin);
    assert!(child.wait().unwrap().success());
}
