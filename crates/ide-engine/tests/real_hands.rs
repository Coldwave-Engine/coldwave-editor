//! Whose hand wrote a value, against the real engine: the person's own write in the game the
//! editor started is theirs ("You"), with the value it replaced.

use ide_engine::{EngineValue, Session};

mod common;
use common::{frost, rectangle_game, started};

fn named(session: &Session, name: &str) -> String {
    session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some(name)).unwrap().id
}

#[test]
fn a_value_the_person_sets_while_the_game_plays_is_theirs_with_what_it_was() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = started(&frost, &project).unwrap();
    assert!(session.blame(true).unwrap().whole);
    session.step(60).unwrap();
    let platform = named(&session, "platform");
    session.set(&platform, "Transform", "x", &EngineValue::Number(700.0)).unwrap();
    session.step(30).unwrap();
    let value = session.blame_value(&platform, "Transform", "x", 4).unwrap();
    let writer = value.writer;
    assert_eq!((writer.kind.as_str(), writer.who.as_deref(), writer.agent), ("client", Some("You"), Some(false)));
    assert_eq!((writer.first, writer.last), (Some(60), Some(60)));
    // Before the hand: what the scene file gave it, not the value the hand wrote.
    assert_eq!(writer.old, Some(EngineValue::Number(640.0)));
    assert_eq!(writer.new, Some(EngineValue::Number(700.0)));
    assert_eq!(value.history.first().and_then(|run| run.file.as_deref()), Some("demo.toml"));
}

fn game(frost: &std::path::Path) -> (tempfile::TempDir, Session) {
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = started(frost, &project).unwrap();
    (dir, session)
}

/// Break 44: the first write by hand, made before Why? was ever asked, is still the person's at
/// its step, not the scene file's "at step 0" once the file agrees: the editor's door keeps who
/// writes what from the game's start.
#[test]
fn the_first_write_by_hand_is_kept_though_nothing_asked_who_writes_what() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let (dir, session) = game(&frost);
    session.step(60).unwrap();
    let platform = named(&session, "platform");
    session.set(&platform, "Transform", "x", &EngineValue::Number(700.0)).unwrap();
    // The door writes the value back to the scene file, as the editor keeps a hand's value.
    let scene = dir.path().join("demo.toml");
    std::fs::write(&scene, std::fs::read_to_string(&scene).unwrap().replace("x = 640", "x = 700")).unwrap();
    session.step(30).unwrap();
    let blame = session.blame(true).unwrap();
    let writer = session.blame_value(&platform, "Transform", "x", 4).unwrap().writer;
    assert_eq!(
        (writer.kind.as_str(), writer.who.as_deref(), writer.first, writer.old.clone()),
        ("client", Some("You"), Some(60), Some(EngineValue::Number(640.0))),
        "{blame:?}"
    );
}

/// Break 46: the person's write names the thing as its scene does ("platform"), as an agent's
/// does, not by the id it has in this run of the game ("e6.0").
#[test]
fn a_write_by_hand_names_the_thing_as_its_scene_does() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let (_dir, session) = game(&frost);
    session.step(10).unwrap();
    let platform = named(&session, "platform");
    session.set(&platform, "Transform", "x", &EngineValue::Number(700.0)).unwrap();
    let said: serde_json::Value = serde_json::from_str(&session.read("session.hands", "{}").unwrap()).unwrap();
    let you = said["hands"].as_array().unwrap().iter().find(|h| h["who"] == "You").cloned().unwrap();
    assert_eq!(you["last_write"]["entity"], "platform", "{you}");
}

/// Break 45: an edit taken back and a later edit are two writes by hand: the later one's
/// Before is the value just before it, at the step before it, never the undone edit's.
#[test]
fn a_later_edit_is_written_after_what_stood_before_it_not_after_an_undone_one() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let (_dir, session) = game(&frost);
    assert!(session.blame(true).unwrap().whole);
    session.step(60).unwrap();
    let platform = named(&session, "platform");
    let x = |v: f64| session.set(&platform, "Transform", "x", &EngineValue::Number(v)).unwrap();
    x(700.0); // the edit, at step 60
    session.step(10).unwrap();
    x(640.0); // undone at step 70: the value it replaced, written back
    session.step(10).unwrap();
    x(650.0); // the next edit, at step 80
    session.step(10).unwrap();
    let writer = session.blame_value(&platform, "Transform", "x", 4).unwrap().writer;
    assert_eq!(
        (writer.who.as_deref(), writer.first, writer.old.clone(), writer.new.clone()),
        (Some("You"), Some(80), Some(EngineValue::Number(640.0)), Some(EngineValue::Number(650.0))),
        "{writer:?}"
    );
}
