//! What the door says of a new file's start to an engine whose `project.add` takes a kind and
//! a name alone (r414 and every engine before it), held without one: a
//! person may point the editor at such an engine, and the real engine's tests run against the
//! pinned one, which takes both starts (`tests/real_files.rs`).

use super::*;
use crate::{Adding, Connection, EngineStarts};
use std::io::{Cursor, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

#[derive(Clone, Default)]
struct Requests(Arc<Mutex<Vec<u8>>>);
impl Write for Requests {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// A session whose engine lists `protocol` and answers its calls, in order, with `replies`.
fn session(protocol: &str, replies: &[Value]) -> (Session, Requests) {
    let requests = Requests::default();
    let lines: String = (1..)
        .zip(replies)
        .map(|(id, reply)| format!("{}\n", json!({"jsonrpc": "2.0", "id": id, "result": reply})))
        .collect();
    let session = Session::over(Connection::new(Cursor::new(lines), requests.clone()), Path::new("/games/g/game.toml"));
    session.listing(protocol);
    (session, requests)
}

const OLDER: &str = "project.add {kind: text, name: text} -> {file: text, project: text}\n";

#[test]
fn an_engine_whose_add_takes_neither_start_is_refused_them_in_words_and_is_not_asked() {
    let (session, requests) = session(OLDER, &[]);
    assert_eq!(session.starts(), EngineStarts::default());
    let refused = session.add(Adding::Scene, "room2", &Start::Copy("room1.toml".to_owned())).unwrap_err();
    assert_eq!(refused.message, NO_COPY);
    let refused = session.add(Adding::Script, "hud", &Start::Empty).unwrap_err();
    assert_eq!(refused.message, NO_EMPTY);
    // Never the stub in their place: the engine was asked nothing.
    assert!(requests.0.lock().unwrap().is_empty());
}

#[test]
fn its_stub_is_added_as_before_and_is_no_change_of_its_journal() {
    let info = json!({"project": "game.toml", "scenes": ["levels/room1.toml"], "scene": "levels/room1.toml"});
    let (session, requests) = session(OLDER, &[info, json!({"file": "levels/room2.toml", "project": "game.toml"})]);
    let added = session.add(Adding::Scene, "room2", &Start::Stub).unwrap();
    assert_eq!((added.file.as_str(), added.path.as_str()), ("levels/room2.toml", "/games/g/levels/room2.toml"));
    assert_eq!(added.change, None);
    let sent = String::from_utf8(requests.0.lock().unwrap().clone()).unwrap();
    let asked: Value = serde_json::from_str(sent.lines().last().unwrap()).unwrap();
    assert_eq!(asked["method"], "project.add");
    assert_eq!(asked["params"], json!({"kind": "scene", "name": "levels/room2.toml"}));
}

#[test]
fn each_start_is_read_from_the_engines_own_list_by_itself() {
    let (copies, _) = session("project.add {kind: text, name: text, from?: text} -> {file: text}\n", &[]);
    assert_eq!(copies.starts(), EngineStarts { copy: true, empty: false });
    let (both, _) = session("project.add {kind: text, name: text, from?: text, empty?: value} -> {file: text}\n", &[]);
    assert_eq!(both.starts(), EngineStarts { copy: true, empty: true });
    // A word in a result or a description is no parameter.
    let (none, _) = session("project.add {kind: text} -> {from: text} Adds a file, empty or not.\n", &[]);
    assert_eq!(none.starts(), EngineStarts::default());
}
