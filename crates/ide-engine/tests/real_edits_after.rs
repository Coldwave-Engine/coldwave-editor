//! A moment gone back to that was played before the person's edits (time frame 4), against
//! the real engine: how many of them it does not hold (`game.restore`'s `edits_after`), and
//! bringing them forward into it. Skipped when the engine's tool is not at hand.

mod common;
use common::{frost, rectangle_game, started};
use ide_engine::{EngineValue, Session};

/// The number a thing's field has in the running game now.
fn number(session: &Session, entity: &str, component: &str, field: &str) -> f64 {
    let parts = session.entity(entity).unwrap();
    let part = parts.iter().find(|p| p.component == component).unwrap();
    match part.fields.iter().find(|f| f.name == field).unwrap().value {
        EngineValue::Number(n) => n,
        EngineValue::Int(n) => n as f64,
        ref other => panic!("not a number: {other:?}"),
    }
}

#[test]
fn a_moment_from_before_the_edits_says_how_many_it_does_not_hold_and_brings_them_forward() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = started(&frost, &project).unwrap();
    let note = session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some("note_1")).unwrap().id;
    let x0 = number(&session, &note, "Transform", "x");

    // Played past ten seconds (a moment is kept at 600), then two edits by hand: at 650 and 700.
    session.step(600).unwrap();
    session.step(50).unwrap();
    session.set(&note, "Transform", "x", &EngineValue::Number(x0 + 100.0)).unwrap();
    session.step(50).unwrap();
    session.set(&note, "Transform", "y", &EngineValue::Number(300.0)).unwrap();
    session.step(50).unwrap();

    // Back to step 620: the moment was played before both, and says so, and which they were:
    // each edit by hand at its step, what it set, and that the moment does not hold it.
    let back = session.seek(620).unwrap();
    assert_eq!(back.step, 620);
    assert_eq!(back.wound.as_ref().map(|w| w.edits_after), Some(2), "{back:?}");
    let marks = |frame: &ide_engine::EngineFrame| {
        frame.wound.as_ref().unwrap().edits.iter().map(|e| (e.step, e.held, e.field.clone())).collect::<Vec<_>>()
    };
    let (x, y) = (Some("x".to_owned()), Some("y".to_owned()));
    assert_eq!(marks(&back), [(650, false, x.clone()), (700, false, y.clone())], "{:?}", back.wound);
    let first = &back.wound.as_ref().unwrap().edits[0];
    assert_eq!((first.made_by.as_deref(), first.part.as_deref()), (Some("world.set"), Some("Transform")));
    assert_eq!(first.thing.as_deref(), Some("note_1"));
    assert_eq!(first.value.as_deref().map(|v| v.parse::<f64>().unwrap()), Some(x0 + 100.0));
    assert_eq!(number(&session, &note, "Transform", "x"), x0, "the moment holds neither edit");

    // Brought forward: the same moment, with both edits in it, and nothing left out.
    let brought = session.bring_forward().unwrap();
    assert_eq!(brought.step, 620);
    assert_eq!(brought.wound.as_ref().map(|w| w.edits_after), Some(0));
    assert_eq!(marks(&brought), [(650, true, x.clone()), (700, true, y.clone())]);
    assert_eq!(number(&session, &note, "Transform", "x"), x0 + 100.0);
    assert_eq!(number(&session, &note, "Transform", "y"), 300.0);

    // Undo is the moment as it was played: gone to again, it holds neither.
    let again = session.seek_again().unwrap();
    assert_eq!(again.step, 620);
    assert_eq!(again.wound.as_ref().map(|w| w.edits_after), Some(2));
    assert_eq!(number(&session, &note, "Transform", "x"), x0);

    // A moment after the first edit holds it, and is played before the second only.
    let between = session.seek(675).unwrap();
    assert_eq!(between.wound.as_ref().map(|w| w.edits_after), Some(1));
    assert_eq!(marks(&between), [(650, true, x.clone()), (700, false, y.clone())]);
    assert_eq!(number(&session, &note, "Transform", "x"), x0 + 100.0);

    // Nothing to bring at a moment after both.
    let after = session.seek(720).unwrap();
    assert_eq!(after.wound.as_ref().map(|w| w.edits_after), Some(0));
    assert_eq!(marks(&after), [(650, true, x), (700, true, y)]);
}

/// Before the first ten seconds there is the keyframe taken at the game's start: a moment from
/// before the edits made there says how many it does not hold too, and brings them forward.
#[test]
fn a_moment_in_the_first_ten_seconds_names_the_edits_after_it() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = started(&frost, &project).unwrap();
    let note = session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some("note_1")).unwrap().id;
    let x0 = number(&session, &note, "Transform", "x");
    session.step(30).unwrap();
    session.set(&note, "Transform", "x", &EngineValue::Number(x0 + 100.0)).unwrap();
    session.step(60).unwrap();
    let back = session.seek(10).unwrap();
    assert_eq!(back.wound.as_ref().map(|w| w.edits_after), Some(1), "{:?}", back.wound);
    assert_eq!(number(&session, &note, "Transform", "x"), x0);
    session.bring_forward().unwrap();
    assert_eq!(number(&session, &note, "Transform", "x"), x0 + 100.0);
}
