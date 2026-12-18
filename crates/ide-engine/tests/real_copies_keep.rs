//! Keeping copies through the editor's door, against the real engine from r196 on (copy.park,
//! copy.give, copies and landings found again when the game is served again): the pinned r289.

mod common;

use common::{frost, rectangle_game};
use ide_engine::{Session, hand_join, joinable};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const R196: &str = "needs r196 or later (copy.park, copy.give): the pinned engine is r289";

fn served(frost: &Path, project: &Path) -> Session {
    let session = Session::start(frost, project).unwrap();
    assert!(session.copy_list().unwrap().keeps, "{R196}");
    let files = joinable(project).and_then(|join| join.files).expect("the session's join files");
    let until = Instant::now() + Duration::from_secs(10);
    while !files.plans.exists() {
        assert!(Instant::now() < until, "the engine never wrote its join files");
        std::thread::sleep(Duration::from_millis(20));
    }
    session
}

/// The game with its run recorded, as `frost test --write` writes it.
fn recorded_game(frost: &Path, dir: &Path) -> PathBuf {
    let project = rectangle_game(dir);
    let text = std::fs::read_to_string(&project).unwrap().replacen(
        "scripts = [\"demo.luau\"]\n",
        "scripts = [\"demo.luau\"]\nreplay = { steps = 360, checksum = \"0000000000000000\" }\n",
        1,
    );
    std::fs::write(&project, text).unwrap();
    assert!(Command::new(frost).arg("test").arg("--write").arg(&project).output().unwrap().status.success());
    project
}

fn step_as_agent(frost: &Path, file: &Path, steps: u32) -> Value {
    let mut child = Command::new(frost)
        .args(["mcp", "--join-file"])
        .arg(file)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let (mut to, mut from) = (child.stdin.take().unwrap(), BufReader::new(child.stdout.take().unwrap()));
    let mut call = |id: u64, method: &str, params: Value| {
        writeln!(to, "{}", json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).unwrap();
        loop {
            let mut line = String::new();
            assert!(from.read_line(&mut line).unwrap() > 0, "the agent's server ended");
            let answer: Value = serde_json::from_str(&line).unwrap();
            if answer["id"] == id {
                return answer;
            }
        }
    };
    let hello =
        json!({"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "stub", "version": "test"}});
    call(1, "initialize", hello);
    let stepped = call(2, "tools/call", json!({"name": "game_step", "arguments": {"steps": steps}}));
    let _ = child.kill();
    let _ = child.wait();
    stepped
}

#[test]
fn a_copy_parked_wakes_where_it_was_is_handed_over_and_is_found_again_parked_when_the_game_is_served_again() {
    let Some(frost) = frost() else {
        return common::skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let project = recorded_game(&frost, dir.path());
    let session = served(&frost, &project);
    let lip = session.copy_make(Some("lip"), Some("Paint the platform"), Some("keep-first"), Some("trial")).unwrap();
    let first = hand_join(&project, "keep-first").join_file.expect("the first conversation's file");
    assert_eq!(step_as_agent(&frost, &first, 30)["result"]["isError"], false);

    // Parked: let go, and listed so; woken: where it was.
    let parked = session.copy_park("lip").unwrap();
    assert_eq!((parked.parked, parked.step), (true, Some(30)));
    let state = |session: &Session| session.copy_list().unwrap().copies.into_iter().find(|c| c.copy == "lip").unwrap();
    assert_eq!(state(&session).state, "parked");
    assert!(session.copy_list().unwrap().keeps, "r196 keeps copies");
    assert_eq!(session.copy_wake("lip").unwrap(), 30);
    assert_eq!(state(&session).state, "live");

    // Handed to another conversation: its file joins the copy; the first one's file is gone.
    let given = session.copy_give("lip", "keep-second", Some("trial")).unwrap();
    assert_eq!(given.from, Some(lip.hand.unwrap()));
    assert!(!first.exists(), "the conversation the copy had joins nothing");
    assert_eq!(hand_join(&project, "keep-first").join_file, None);
    let second = hand_join(&project, "keep-second").join_file.expect("the second conversation's file");
    assert_eq!(step_as_agent(&frost, &second, 10)["result"]["isError"], false);
    let now = state(&session);
    assert_eq!(
        (now.step, now.who.as_deref(), now.mode.as_deref()),
        (40, Some("stub"), Some("trial")),
        "its hand, by the name its agent says"
    );
    assert_eq!(session.info().unwrap().step, 0, "the person's game did not move");

    // A landing, then the game served again: the copy is found, parked, with no hand; the
    // landing is in the log, with no change to undo (the journal was the session's).
    let scene = Path::new(&lip.folder).join("demo.toml");
    let text = std::fs::read_to_string(&scene).unwrap().replacen("color = 0x5d616b", "color = 0x7d816b", 1);
    std::fs::write(&scene, text).unwrap();
    let paint = session.copy_make(Some("paint"), None, None, None).unwrap();
    let other = Path::new(&paint.folder).join("demo.toml");
    let text = std::fs::read_to_string(&other).unwrap().replacen(
        "y = 118 }\nRect = { w = 14, h = 14, color = 0xd9b98a",
        "y = 118 }\nRect = { w = 14, h = 14, color = 0xe9b98a",
        1,
    );
    std::fs::write(&other, text).unwrap();
    assert!(session.copy_land("paint", &["Rect".to_owned()]).unwrap().landed);
    drop(session);
    let again = served(&frost, &project);
    let found = again.copy_list().unwrap();
    let lip_again = found.copies.iter().find(|c| c.copy == "lip").expect("the copy, found again");
    assert_eq!((lip_again.state.as_str(), lip_again.hand, lip_again.behind), ("parked", None, Some(1)));
    let log = again.copy_landed(None).unwrap();
    assert_eq!((log.landing, log.entries[0].change, log.entries[0].verdict.as_str()), (1, None, "landed"));
    // Handed to a conversation again, it is that conversation's.
    again.copy_give("lip", "keep-third", None).unwrap();
    let third = hand_join(&project, "keep-third").join_file.expect("the third conversation's file");
    assert_eq!(step_as_agent(&frost, &third, 5)["result"]["isError"], false);
    assert_eq!(again.info().unwrap().step, 0);
}
