//! Each conversation joins the game by a token of its own hand, never the session's: put into
//! Plans only, the engine refuses its writes on every connection that came by that token, also
//! one opened afterwards with the token as it was read before the switch (E0447), while another
//! conversation still writes; lifted, it writes again; and after the game starts again each has
//! a working file at the path it had, a planning one still read-only. Against the real engine,
//! one that gives each hand a token (`session.token`, r182 on). The session's own join file is
//! not left on the disk: once the game has started no file holds the session's token.

mod common;

use common::{frost, rectangle_game, skip};
use ide_engine::{Session, joinable};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::{Duration, Instant};

/// One agent's server and its streams.
struct Agent {
    child: Child,
    to: ChildStdin,
    from: BufReader<ChildStdout>,
    next: u64,
}

impl Agent {
    /// Starts `frost mcp --join-file FILE` under `tag`, saying `mode`, and says hello as `who`.
    fn joined(frost: &Path, file: &Path, tag: &str, mode: &str, who: &str) -> Self {
        let mut child = Command::new(frost)
            .args(["mcp", "--join-file"])
            .arg(file)
            .args(["--mode", mode, "--tag", tag])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let (to, from) = (child.stdin.take().unwrap(), BufReader::new(child.stdout.take().unwrap()));
        let mut agent = Self { child, to, from, next: 1 };
        let hello = json!({"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": who, "version": "test"}});
        assert!(agent.call("initialize", hello)["result"].is_object(), "the agent's server did not join");
        writeln!(agent.to, "{}", json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).unwrap();
        agent
    }

    fn call(&mut self, method: &str, params: Value) -> Value {
        let id = self.next;
        self.next += 1;
        writeln!(self.to, "{}", json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).unwrap();
        loop {
            let mut line = String::new();
            assert!(self.from.read_line(&mut line).unwrap() > 0, "the agent's server ended");
            let answer: Value = serde_json::from_str(&line).unwrap();
            if answer["id"] == id {
                return answer;
            }
        }
    }

    /// Moves the platform to `x`: what the engine said, and whether it refused.
    fn set_x(&mut self, x: f64) -> (String, bool) {
        let set = json!({"entity": "platform", "component": "Transform", "field": "x", "value": x});
        let answer = self.call("tools/call", json!({"name": "world_set", "arguments": set}));
        let text = answer["result"]["content"][0]["text"].as_str().unwrap_or_default().to_owned();
        (text, answer["result"]["isError"] == true)
    }

    fn reads(&mut self) -> bool {
        let answer = self.call("tools/call", json!({"name": "game_info", "arguments": {}}));
        answer["result"]["isError"] != true
    }

    fn end(mut self) {
        drop(self.to);
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Where the platform is, as the editor reads it on the game's own streams.
fn platform_x(session: &Session) -> Value {
    let asked = json!({"entity": "platform", "component": "Transform"}).to_string();
    let got: Value = serde_json::from_str(&session.read("world.get", &asked).unwrap()).unwrap();
    got["components"]["Transform"]["x"].clone()
}

fn token_of(file: &Path) -> String {
    let said: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap())
        .unwrap_or_else(|e| panic!("{} is not a join file: {e}", file.display()));
    said["token"].as_str().expect("a join file's token").to_owned()
}

/// Where the session's own join file was, once the engine has written its files. The editor
/// deleted it as the game started.
fn session_file(project: &Path) -> PathBuf {
    let files = joinable(project).and_then(|join| join.files).expect("the session's join files");
    let until = Instant::now() + Duration::from_secs(10);
    while !files.plans.exists() {
        assert!(Instant::now() < until, "the engine never wrote its join files");
        std::thread::sleep(Duration::from_millis(20));
    }
    files.session
}

/// The session's own token, which the door read for these tests before it deleted the file.
fn session_token(project: &Path) -> String {
    ide_engine::session_token_for_tests(project).expect("the session's token, read before its file went")
}

/// Every file under `folder`, however deep, that holds `token`.
fn holding(folder: &Path, token: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    // Other tests' games come and go in the same folder: a file gone meanwhile holds nothing.
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            found.extend(holding(&path, token));
        } else if std::fs::read(&path).is_ok_and(|said| String::from_utf8_lossy(&said).contains(token)) {
            found.push(path);
        }
    }
    found
}

/// Nothing of the session's token is on the disk: its file is gone, no file under the folder of
/// this run's join files holds it, and no hand's file is left beside where it was.
fn nothing_holds_the_sessions_token(project: &Path, sessions: &Path, when: &str) {
    assert!(!sessions.exists(), "{when}: the session's own join file is on the disk: {}", sessions.display());
    let token = session_token(project);
    let folder = sessions.parent().unwrap().parent().unwrap();
    assert!(folder.file_name().unwrap().to_string_lossy().starts_with("coldwave-join-"), "{}", folder.display());
    let found = holding(folder, &token);
    assert!(found.is_empty(), "{when}: the session's token is on the disk in {found:?}");
    let name = sessions.file_name().unwrap().to_string_lossy().into_owned();
    let left: Vec<PathBuf> = std::fs::read_dir(sessions.parent().unwrap())
        .unwrap()
        .filter_map(|entry| Some(entry.ok()?.path()))
        .filter(|path| path.file_name().is_some_and(|file| file.to_string_lossy().starts_with(&name)))
        .collect();
    assert!(left.is_empty(), "{when}: the engine's own files of the hands were left: {left:?}");
}

/// The conversation's own join file, as its agent's server is given it (ops/engine/hands.rs).
fn own_file(project: &Path, tag: &str) -> PathBuf {
    ide_engine::hand_join(project, tag).join_file.expect("the conversation's own join file")
}

/// The studio's own word to the engine for a hand it sees (studio/handModes.ts), by its tag.
fn studio_says(session: &Session, tag: &str, mode: &str) {
    let until = Instant::now() + Duration::from_secs(5);
    let hand = loop {
        let said: Value = serde_json::from_str(&session.read("session.hands", "").unwrap()).unwrap();
        if let Some(hand) = said["hands"].as_array().unwrap().iter().find(|h| h["tag"] == tag) {
            break hand["hand"].clone();
        }
        assert!(Instant::now() < until, "the engine never listed the hand of {tag}: {said}");
        std::thread::sleep(Duration::from_millis(50));
    };
    session.read("session.mode", &json!({"hand": hand, "mode": mode}).to_string()).unwrap();
}

/// Whether this engine gives each hand a token of its own, as its help says.
fn gives_tokens(frost: &Path) -> bool {
    // The whole help: `frost help --all` where `frost help` is short, `frost help` before.
    let help = |args: &[&str]| Command::new(frost).args(args).stderr(Stdio::null()).output().unwrap();
    let all = help(&["help", "--all"]);
    let said = if all.status.success() { all } else { help(&["help"]) };
    String::from_utf8_lossy(&said.stdout).contains("session.token")
}

/// A game on screen and two conversations that ask, each given its own join file: the game's
/// folder, the session, the session's own file, and the conversations' files.
struct Joined {
    _dir: tempfile::TempDir,
    frost: PathBuf,
    project: PathBuf,
    session: Session,
    sessions: PathBuf,
    plans_file: PathBuf,
    other_file: PathBuf,
}

const PLANS: &str = "tokens-plans";
const OTHER: &str = "tokens-other";

/// None, said why, with no engine at hand or one that gives no token per hand.
fn joined(plans: &str, other: &str) -> Option<Joined> {
    let Some(frost) = frost() else {
        skip("no `frost` tool found (set FROST_BIN)");
        return None;
    };
    if !gives_tokens(&frost) {
        skip("this engine gives no token per hand (no `session.token`)");
        return None;
    }
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    ide_engine::keep_session_tokens_for_tests();
    let session = Session::start(&frost, &project).unwrap();
    let sessions = session_file(&project);
    assert!(ide_engine::set_hand_mode(plans, "ask") && ide_engine::set_hand_mode(other, "ask"));
    let (plans_file, other_file) = (own_file(&project, plans), own_file(&project, other));
    Some(Joined { _dir: dir, frost, project, session, sessions, plans_file, other_file })
}

#[test]
fn a_conversations_file_is_its_hands_own_and_nothing_it_is_given_holds_the_sessions_token() {
    let Some(Joined { project, sessions, plans_file, other_file, session, .. }) =
        joined("tokens-own-a", "tokens-own-b")
    else {
        return;
    };
    // (a) A conversation's file is not the session's, and holds another token; each its own.
    let own_token = session_token(&project);
    assert_ne!(plans_file, sessions);
    assert_ne!(token_of(&plans_file), own_token, "a conversation was handed the session's own token");
    assert_ne!(token_of(&plans_file), token_of(&other_file), "two conversations share a token");
    // (e) Nothing an agent is started with names the session's file, and no file beside the
    // ones it is given holds the session's token.
    let offered = ide_engine::mcp_join_args(&joinable(&project).unwrap());
    assert!(!offered.iter().any(|arg| Path::new(arg) == sessions), "{offered:?}");
    assert_ne!(plans_file.parent(), sessions.parent(), "a conversation's file lies beside the session's");
    for given in std::fs::read_dir(plans_file.parent().unwrap()).unwrap() {
        let given = given.unwrap().path();
        if given.is_file() {
            let text = std::fs::read_to_string(&given).unwrap_or_default();
            assert!(!text.contains(&own_token), "{} holds the session's token", given.display());
        }
    }
    drop(session);
}

#[test]
fn plans_only_demotes_a_conversations_token_on_every_connection_and_across_a_restart() {
    let Some(Joined { _dir, frost, project, session, sessions, plans_file, other_file }) = joined(PLANS, OTHER) else {
        return;
    };
    let (dir, plans, other) = (&_dir, PLANS, OTHER);

    // Both write while they ask. The token is read now, as an agent could keep it.
    let mut planner = Agent::joined(&frost, &plans_file, plans, "ask", "Planner");
    let mut writer = Agent::joined(&frost, &other_file, other, "ask", "Writer");
    let (said, refused) = planner.set_x(300.0);
    assert!(!refused, "a conversation that asks could not write: {said}");
    assert_eq!(platform_x(&session), json!(300.0));
    let read_before = dir.path().join("read-before-the-switch.json");
    std::fs::copy(&plans_file, &read_before).unwrap();

    // (b) The person picks Plans only for it: the host is told, and the studio says the same of
    // the hand it sees. Its open connection is refused its next write.
    assert!(ide_engine::set_hand_mode(plans, "plan"));
    studio_says(&session, plans, "plan");
    let (said, refused) = planner.set_x(310.0);
    assert!(refused && said.starts_with("E0447"), "a planning conversation's open connection wrote: {said}");
    // A NEW connection, opened with the token as it was read before the switch, under another
    // name and saying another mode: the engine refuses it the same.
    let mut kept = Agent::joined(&frost, &read_before, "tokens-someone-else", "free", "Someone else");
    assert!(kept.reads(), "a planning hand could not read the game");
    let (said, refused) = kept.set_x(320.0);
    assert!(
        refused && said.starts_with("E0447"),
        "a token read before Plans only wrote on a connection opened after it: {said}"
    );
    assert_eq!(platform_x(&session), json!(300.0), "the platform moved under a planning conversation");
    // Another conversation still writes.
    let (said, refused) = writer.set_x(340.0);
    assert!(!refused, "another conversation was held by this one's Plans only: {said}");
    assert_eq!(platform_x(&session), json!(340.0));

    // (c) Back to asking: both of its connections write again.
    assert!(ide_engine::set_hand_mode(plans, "ask"));
    studio_says(&session, plans, "ask");
    let (said, refused) = planner.set_x(350.0);
    assert!(!refused, "a lifted conversation was still refused: {said}");
    let (said, refused) = kept.set_x(360.0);
    assert!(!refused, "a lifted conversation's other connection was still refused: {said}");
    assert_eq!(platform_x(&session), json!(360.0));

    // (d) The game starts again while one plans and the other asks: each has a working file at
    // the path it had, of the new game, and the planning one is read-only from its first call.
    // The host's word alone holds it, before the studio has seen its hand.
    assert!(ide_engine::set_hand_mode(plans, "plan"));
    let (said, refused) = planner.set_x(370.0);
    assert!(refused && said.starts_with("E0447"), "the host's Plans only did not reach the engine: {said}");
    for agent in [planner, kept, writer] {
        agent.end();
    }
    drop(session);
    assert!(!sessions.exists(), "the session's file outlived its game");
    let session = Session::start(&frost, &project).unwrap();
    let sessions = session_file(&project);
    let own_token = session_token(&project);
    nothing_holds_the_sessions_token(&project, &sessions, "the game started again");
    for (file, tag) in [(&plans_file, plans), (&other_file, other)] {
        assert!(file.exists(), "{tag} has no file in the game started again");
        assert_ne!(token_of(file), own_token, "{tag} was handed the new session's own token");
        assert_eq!(own_file(&project, tag), *file, "{tag}'s path changed across the restart");
    }
    let mut planner = Agent::joined(&frost, &plans_file, plans, "free", "Planner");
    let mut writer = Agent::joined(&frost, &other_file, other, "ask", "Writer");
    assert!(planner.reads());
    let (said, refused) = planner.set_x(400.0);
    assert!(refused && said.starts_with("E0447"), "a planning conversation wrote in the game started again: {said}");
    let (said, refused) = writer.set_x(420.0);
    assert!(!refused, "a conversation asking could not write in the game started again: {said}");
    assert_eq!(platform_x(&session), json!(420.0));
    // The token of the game before opens nothing in this one.
    let gone = Command::new(&frost)
        .args(["mcp", "--join-file"])
        .arg(&read_before)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .unwrap();
    assert!(!gone.success(), "a token of the game before joined the game started again");
    planner.end();
    writer.end();
    drop(session);
}

#[test]
fn no_file_holds_the_sessions_token_once_the_game_has_started() {
    let Some(frost) = frost() else {
        skip("no `frost` tool found (set FROST_BIN)");
        return;
    };
    if !gives_tokens(&frost) {
        skip("this engine gives no token per hand (no `session.token`)");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    ide_engine::keep_session_tokens_for_tests();
    let tag = "tokens-off-disk";
    assert!(ide_engine::set_hand_mode(tag, "ask"));
    let mut tokens = Vec::new();
    for round in ["the game on screen", "the game started again"] {
        // As soon as the game has started, before any conversation is let in.
        let session = Session::start(&frost, &project).unwrap();
        let sessions = joinable(&project).and_then(|join| join.files).expect("the session's join files").session;
        nothing_holds_the_sessions_token(&project, &sessions, round);
        tokens.push(session_token(&project));
        // A conversation is let in, twice over (its file is asked anew): it joins by its own
        // file and writes, and still nothing on the disk holds the session's token.
        let own = own_file(&project, tag);
        assert_eq!(own_file(&project, tag), own);
        assert_ne!(token_of(&own), session_token(&project), "{round}");
        nothing_holds_the_sessions_token(&project, &sessions, round);
        let mut agent = Agent::joined(&frost, &own, tag, "ask", "Writer");
        let (said, refused) = agent.set_x(500.0);
        assert!(!refused, "{round}: a conversation could not write with the session's file gone: {said}");
        assert_eq!(platform_x(&session), json!(500.0));
        // Plans only holds it and lifting lets it write, the session's file still gone.
        assert!(ide_engine::set_hand_mode(tag, "plan"));
        let (said, refused) = agent.set_x(510.0);
        assert!(refused && said.starts_with("E0447"), "{round}: a planning conversation wrote: {said}");
        assert!(ide_engine::set_hand_mode(tag, "ask"));
        let (said, refused) = agent.set_x(520.0);
        assert!(!refused, "{round}: a lifted conversation was still refused: {said}");
        nothing_holds_the_sessions_token(&project, &sessions, round);
        agent.end();
        drop(session);
        assert!(holding(sessions.parent().unwrap().parent().unwrap(), &tokens[tokens.len() - 1]).is_empty());
    }
    assert_ne!(tokens[0], tokens[1], "the game started again kept its session's token");
}
