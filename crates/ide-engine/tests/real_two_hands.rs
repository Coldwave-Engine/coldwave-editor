//! Two hands on one thing (agents frame 8) against the real engine (r251 on): two copies whose
//! changes share no line, each passing alone, fail together, and the engine says where: the
//! step, the thing's part and field, its value together and what it was, and who wrote it. Ana's
//! copy gives the project's tuning a ledge it does not use; Bo's script reads that ledge where
//! it moves the player. Alone, neither moves anything; together, the player falls faster. (Each
//! changes its own file: `with` lays a copy's files over the game's whole, a file at a time.)
//!
//! The editor's browser specs stub these answers from that recording,
//! `e2e/fixtures/studio/two-hands-r251.json` (older answers) and `two-hands-r556.json`. Made again by
//! `RECORD_TWO_HANDS=$PWD/e2e/fixtures/studio/two-hands-r556.json FROST_BIN=… cargo test -p ide-engine --test real_two_hands`.

mod common;

use common::{frost, rectangle_game, skip};
use ide_engine::Session;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// The rectangle game with its run recorded, served; none, said why, with no engine for copies.
fn served(dir: &Path) -> Option<(PathBuf, PathBuf, Session)> {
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
    let text = text.replace("[input]\n", "[tuning]\nledge = 0\n\n[input]\n");
    std::fs::write(&project, text).unwrap();
    let wrote = Command::new(&frost).arg("test").arg("--write").arg(&project).stderr(Stdio::null()).output().unwrap();
    assert!(wrote.status.success(), "{}", String::from_utf8_lossy(&wrote.stdout));
    let session = Session::start(&frost, &project).unwrap();
    if !session.has_copies() {
        skip("this engine makes no copies (no `copy.make`, r195 on)");
        return None;
    }
    Some((frost, project, session))
}

fn edit(file: &Path, from: &str, to: &str) {
    let text = std::fs::read_to_string(file).unwrap();
    assert!(text.contains(from), "{} has no {from:?}", file.display());
    std::fs::write(file, text.replacen(from, to, 1)).unwrap();
}

/// Ana's, in the project file: a ledge in the game's tuning, read by nothing of hers.
const LEDGE: (&str, &str) = ("ledge = 0", "ledge = 4");
/// Bo's, in the script: the fall reads the ledge where there is one; with zero, nothing moves.
const THUD: (&str, &str) = (
    "    vy -= TUNING.gravity * dt\n",
    "    vy -= TUNING.gravity * dt\n    if tuning.ledge then vy -= tuning.ledge * 60 * dt end\n",
);

#[test]
fn two_changes_that_share_no_line_pass_alone_and_fail_together_and_the_engine_says_where() {
    let dir = tempfile::tempdir().unwrap();
    let Some((frost, _, session)) = served(dir.path()) else { return };
    let lip = session.copy_make(Some("lip"), Some("A lip on the ledge, 4 px"), None, None).unwrap();
    edit(&Path::new(&lip.folder).join("game.toml"), LEDGE.0, LEDGE.1);
    let thud = session.copy_make(Some("thud"), Some("The hero falls faster by the ledge"), None, None).unwrap();
    edit(&Path::new(&thud.folder).join("demo.luau"), THUD.0, THUD.1);
    let listed = session.copy_list().unwrap();

    // Alone, each passes: Ana's moves nothing, Bo's reads a ledge set to zero.
    let lip_alone = session.copy_test("lip", &[], &[]).unwrap();
    assert_eq!(lip_alone.passes, Some(true), "{}", lip_alone.line);
    let thud_alone = session.copy_test("thud", &[], &[]).unwrap();
    assert_eq!(thud_alone.passes, Some(true), "{}", thud_alone.line);

    // Together, Bo's on top of Ana's: held where the run first goes another way, the thing's
    // part and field, its value together and what it was, and who wrote it.
    let together = session.copy_test("thud", &[], &["lip".to_owned()]).unwrap();
    assert_eq!(together.passes, Some(false), "{}", together.line);
    assert_eq!(together.on.with, ["lip"]);
    let differs = together.differs.clone().expect("where together goes another way");
    assert!(differs.step.is_some(), "{differs:?}");
    assert_eq!(differs.entity.as_deref(), Some("player"), "{differs:?}");
    assert!(differs.component.is_some() && differs.field.is_some(), "{differs:?}");
    assert!(differs.value.is_some() && differs.was.is_some() && differs.value != differs.was, "{differs:?}");
    assert!(differs.writer.is_some(), "{differs:?}");
    // The two hands, each with the lines it changed: they share none.
    let hands: Vec<(&str, Vec<(&str, u32)>)> = together
        .hands
        .iter()
        .map(|hand| (hand.copy.as_str(), hand.lines.iter().map(|lines| (lines.path.as_str(), lines.from)).collect()))
        .collect();
    assert_eq!(hands.iter().map(|(copy, _)| *copy).collect::<Vec<_>>(), ["lip", "thud"]);
    assert!(hands[0].1.iter().all(|line| !hands[1].1.contains(line)), "{hands:?}");
    // The stages: it loads, and stops where the run goes another way.
    let failed: Vec<&str> =
        together.stages.iter().filter(|stage| stage.passes == Some(false)).map(|stage| stage.name.as_str()).collect();
    assert_eq!(failed.len(), 1, "{:?}", together.stages);

    if let Ok(path) = std::env::var("RECORD_TWO_HANDS") {
        let version = Command::new(&frost).arg("--version").output().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        let said = json!({
            "engine": String::from_utf8_lossy(&version.stdout).trim(),
            "list": listed,
            "alone": { "lip": lip_alone, "thud": thud_alone },
            "together": together,
        });
        let text = serde_json::to_string_pretty(&said).unwrap().replace(&root, "{root}");
        std::fs::write(path, text + "\n").unwrap();
    }
}
