//! The Landing panel against r289: loads, plays, said, pictures, put back and saved tests,
//! in that order. A landing passes every stage and keeps them in its log. A held change
//! stops at the failed stage; stages after it did not run, never passed.

mod common;

use common::{frost, rectangle_game, skip};
use ide_engine::Session;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const STAGES: [&str; 6] = ["loads", "plays", "said", "pictures", "put_back", "tests"];

/// The rectangle game with its run recorded, served; none, said why, with no engine for copies.
fn served(dir: &Path) -> Option<(PathBuf, Session)> {
    let Some(frost) = frost() else {
        skip("no `frost` tool found (set FROST_BIN)");
        return None;
    };
    let project = rectangle_game(dir);
    let text = std::fs::read_to_string(&project).unwrap().replacen(
        "scripts = [\"demo.luau\"]\n",
        "scripts = [\"demo.luau\"]\nreplay = { steps = 360, checksum = \"0000000000000000\" }\n",
        1,
    );
    std::fs::write(&project, text).unwrap();
    let wrote = Command::new(&frost).arg("test").arg("--write").arg(&project).stderr(Stdio::null()).output().unwrap();
    assert!(wrote.status.success(), "{}", String::from_utf8_lossy(&wrote.stdout));
    let session = Session::start(&frost, &project).unwrap();
    if !session.has_copies() {
        skip("this engine makes no copies (no `copy.make`, r195 on)");
        return None;
    }
    Some((project, session))
}

fn edit(file: &Path, from: &str, to: &str) {
    let text = std::fs::read_to_string(file).unwrap();
    assert!(text.contains(from), "{} has no {from:?}", file.display());
    std::fs::write(file, text.replacen(from, to, 1)).unwrap();
}

fn says(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_owned()).collect()
}

#[test]
fn every_landing_passed_all_six_stages_and_a_held_one_stops_at_the_stage_that_failed() {
    let dir = tempfile::tempdir().unwrap();
    let Some((_, session)) = served(dir.path()) else { return };
    // Three changes of three kinds: a scene's value said, a script's tuning said, and a comment
    // that changes nothing of the run and says nothing.
    let scene = session.copy_make(Some("scene"), Some("Paint the platform"), None, None).unwrap();
    edit(&Path::new(&scene.folder).join("demo.toml"), "color = 0x5d616b", "color = 0x7d816b");
    let script = session.copy_make(Some("script"), Some("Land with more slack"), None, None).unwrap();
    edit(&Path::new(&script.folder).join("demo.luau"), "landing_slack = 0.01", "landing_slack = 0.02");
    let quiet = session.copy_make(Some("quiet"), Some("A word for the next reader"), None, None).unwrap();
    edit(&Path::new(&quiet.folder).join("demo.luau"), "-- Change these", "-- Tune these");

    for (name, said) in [("scene", vec!["Rect"]), ("script", vec!["Transform", "Player"]), ("quiet", vec![])] {
        let landed = session.copy_land(name, &says(&said)).unwrap();
        assert!(landed.landed, "{name}: {}", landed.line);
        let test = landed.test.expect("a landing answers the test it was held to");
        let stages: Vec<(&str, Option<bool>)> = test.stages.iter().map(|s| (s.name.as_str(), s.passes)).collect();
        assert_eq!(
            stages,
            STAGES.iter().map(|name| (*name, Some(true))).collect::<Vec<_>>(),
            "{name}: a landing passed every stage, in the panel's order"
        );
    }
    let log = session.copy_landed(None).unwrap();
    let verdicts: Vec<&str> = log.entries.iter().map(|entry| entry.verdict.as_str()).collect();
    assert_eq!(verdicts, ["landed", "landed", "landed"]);
    for entry in &log.entries {
        let stages = entry.stages.as_ref().expect("r289 keeps the landing's stages");
        assert_eq!(stages.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), STAGES);
        assert!(stages.iter().all(|s| s.passes == Some(true)));
    }

    // A change that differs where it did not say is held where it failed; the rest did not run.
    let unsaid = session.copy_make(Some("unsaid"), Some("Run faster still"), None, None).unwrap();
    edit(&Path::new(&unsaid.folder).join("demo.luau"), "run_speed = 240", "run_speed = 300");
    let held = session.copy_land("unsaid", &says(&["Rect"])).unwrap();
    assert!(!held.landed, "{}", held.line);
    let test = held.test.expect("a held landing answers its test");
    let names: Vec<&str> = test.stages.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, STAGES, "the same six, in the same order");
    let failed = test.stages.iter().position(|s| s.passes == Some(false)).expect("one stage failed");
    assert!(test.stages[..failed].iter().all(|s| s.passes == Some(true)), "{:?}", test.stages);
    assert!(test.stages[failed + 1..].iter().all(|s| s.passes.is_none()), "{:?}", test.stages);
    let log = session.copy_landed(None).unwrap();
    assert_eq!(log.entries.last().map(|entry| entry.verdict.as_str()), Some("held"));
}

/// The pinned engine answers both the copy's changed lines and the landing's kept lines.
#[test]
fn the_pinned_engine_answers_a_copy_and_its_landings_hunks() {
    let dir = tempfile::tempdir().unwrap();
    let Some((_, session)) = served(dir.path()) else { return };
    let scene = session.copy_make(Some("scene"), Some("Paint the platform"), None, None).unwrap();
    edit(&Path::new(&scene.folder).join("demo.toml"), "color = 0x5d616b", "color = 0x7d816b");
    let diff = session.copy_diff(Some("scene"), None).unwrap().expect("r289 answers copy.diff");
    let file = diff.files.iter().find(|file| file.path == "demo.toml").expect("the file it changed");
    assert_eq!((file.added, file.removed), (Some(1), Some(1)));
    let lines: Vec<(&str, bool)> = file
        .hunks
        .iter()
        .flat_map(|hunk| &hunk.lines)
        .map(|line| (line.op.as_str(), line.text.contains("0x7d816b")))
        .collect();
    assert!(lines.contains(&("+", true)), "{lines:?}");
    let landed = session.copy_land("scene", &says(&["Rect"])).unwrap();
    assert!(landed.landed, "{}", landed.line);
    let landing = session.copy_diff(None, landed.landing).unwrap().expect("a landing's lines");
    assert_eq!(landing.files[0].hunks, diff.files[0].hunks);
}
