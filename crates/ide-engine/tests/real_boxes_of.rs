//! Where a few things are drawn, asked of the real engine for those things alone: a pick's
//! outline and handles. The whole picture's answer is as long as the world is large (100,001
//! things held the engine 5.6 to 5.9 s in the app, round eleven); `frame.in`'s `entities` answers
//! the things named at their own cost, with the same records the whole picture gives of them.

use ide_engine::EngineBox;

mod common;
use common::{frost, made, started};

/// Ballast's room: each thing's box asked alone is the whole frame's record of it, two asked
/// together come in the whole frame's order, and a thing that is not there has none.
#[test]
fn a_picked_things_box_is_asked_for_it_alone_and_is_the_whole_frames_record_of_it() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "ballast", &dir.path().join("game"));
    let session = started(&frost, &project).unwrap();
    session.step(30).unwrap();
    let frame = session.capture().unwrap();
    let (w, h) = (frame.width, frame.height);
    let all = session.boxes(0, 0, w, h).unwrap().expect("this engine says where things are drawn");
    assert!(all.len() > 3, "{all:?}");
    let ask = |ids: &[&str]| -> Option<Vec<EngineBox>> {
        let ids: Vec<String> = ids.iter().map(|id| (*id).to_owned()).collect();
        session.boxes_from(0, 0, w, h, None, Some(&ids)).unwrap()
    };
    let first = &all[0].entity;
    // None is the answer of an engine that cannot be asked for named things: the ask was not sent.
    let Some(alone) = ask(&[first]) else {
        common::skip("this engine's frame.in takes no `entities`");
        return;
    };
    assert_eq!(alone, vec![all[0].clone()]);
    for one in &all {
        assert_eq!(ask(&[&one.entity]), Some(vec![one.clone()]), "{}", one.entity);
    }
    // Two named, last first: the whole frame's order, the one in front first.
    let (a, b) = (&all[1], &all[all.len() - 1]);
    assert_eq!(ask(&[&b.entity, &a.entity]), Some(vec![a.clone(), b.clone()]));
    // A thing no living thing is draws nothing; none named, nothing asked.
    assert_eq!(ask(&["e9999.0"]), Some(Vec::new()));
    assert_eq!(ask(&[]), Some(Vec::new()));
}
