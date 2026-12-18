//! The game's copies through the editor's door, against the real engine (r195 on): two copies
//! made, a file changed in each, one tested alone and the other on top of it, one landed and
//! the other behind by it, rebased and landed, the landing taken back byte for byte, and both
//! dropped. A landing on top of another that says the same part is held with the step and both
//! values; lines changed on both sides are refused naming them. A copy made for a conversation
//! is joined by a file of its own, which never holds the session's token, whose path is in no
//! answer, and which is never the person's game: its agent's steps move the copy alone.

mod common;

use common::{frost, rectangle_game, skip};
use ide_engine::{Session, hand_join, joinable};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The small rectangle game with its run recorded (`replay`, as `frost test --write` writes it):
/// a change is tested on the recorded input.
fn recorded_game(frost: &Path, dir: &Path) -> PathBuf {
    let project = rectangle_game(dir);
    let text = std::fs::read_to_string(&project).unwrap().replacen(
        "scripts = [\"demo.luau\"]\n",
        "scripts = [\"demo.luau\"]\nreplay = { steps = 360, checksum = \"0000000000000000\" }\n",
        1,
    );
    std::fs::write(&project, text).unwrap();
    let wrote = Command::new(frost).arg("test").arg("--write").arg(&project).stderr(Stdio::null()).output().unwrap();
    assert!(wrote.status.success(), "{}", String::from_utf8_lossy(&wrote.stdout));
    project
}

/// None, said why, with no engine at hand or one that makes no copies.
fn started(dir: &Path) -> Option<(PathBuf, PathBuf, Session)> {
    let Some(frost) = frost() else {
        skip("no `frost` tool found (set FROST_BIN)");
        return None;
    };
    let project = recorded_game(&frost, dir);
    let session = Session::start(&frost, &project).unwrap();
    if !session.has_copies() {
        skip("this engine makes no copies (no `copy.make`, r195 on)");
        return None;
    }
    // The engine has written its join files: a copy's hand is given one beside them.
    let files = joinable(&project).and_then(|join| join.files).expect("the session's join files");
    let until = Instant::now() + Duration::from_secs(10);
    while !files.plans.exists() {
        assert!(Instant::now() < until, "the engine never wrote its join files");
        std::thread::sleep(Duration::from_millis(20));
    }
    Some((frost, project, session))
}

/// Every file of the game's folder but the engine's own place (`.frost`), with its bytes.
fn files_of(folder: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut all = BTreeMap::new();
    for entry in std::fs::read_dir(folder).unwrap().flatten() {
        let path = entry.path();
        if path.file_name().is_some_and(|name| name.to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.is_dir() {
            all.extend(files_of(&path));
        } else {
            all.insert(path.clone(), std::fs::read(&path).unwrap());
        }
    }
    all
}

fn edit(file: &Path, from: &str, to: &str) {
    let text = std::fs::read_to_string(file).unwrap();
    assert!(text.contains(from), "{} has no {from:?}", file.display());
    std::fs::write(file, text.replacen(from, to, 1)).unwrap();
}

/// The last note's line in the scene: its size and colour.
const LAST_NOTE: &str = "Transform = { x = 880, y = 118 }\nRect = { w = 14, h = 14, color = 0xd9b98a";

fn says(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_owned()).collect()
}

#[test]
fn two_copies_land_one_after_the_other_and_a_landing_is_taken_back_byte_for_byte() {
    let dir = tempfile::tempdir().unwrap();
    let Some((_, project, session)) = started(dir.path()) else { return };
    let folder = project.parent().unwrap();
    let lip = session.copy_make(Some("lip"), Some("Paint the platform"), None, None).unwrap();
    let thud = session.copy_make(Some("thud"), Some("Paint the last note"), None, None).unwrap();
    assert_eq!(Path::new(&lip.folder), folder.join(".frost/copies/lip"));
    assert_eq!((lip.base.landing, lip.base.step), (0, Some(0)));
    edit(&Path::new(&lip.folder).join("demo.toml"), "color = 0x5d616b", "color = 0x7d816b");
    edit(&Path::new(&thud.folder).join("demo.toml"), LAST_NOTE, &LAST_NOTE.replace("0xd9b98a", "0xe9b98a"));

    let listed = session.copy_list().unwrap();
    let names: Vec<&str> = listed.copies.iter().map(|copy| copy.copy.as_str()).collect();
    assert_eq!(names, ["lip", "thud"]);
    let changed = |name: &str| {
        let copy = listed.copies.iter().find(|copy| copy.copy == name).unwrap();
        copy.files
            .iter()
            .flatten()
            .map(|file| (file.path.clone(), file.line, file.added, file.removed))
            .collect::<Vec<_>>()
    };
    assert_eq!(changed("lip"), [("demo.toml".to_owned(), Some(15), Some(1), Some(1))]);
    assert_eq!(changed("thud"), [("demo.toml".to_owned(), Some(45), Some(1), Some(1))]);
    assert_eq!(listed.copies[0].about.as_deref(), Some("Paint the platform"));
    assert_eq!((listed.copies[0].hand, listed.copies[0].mode.as_deref()), (None, None), "made for no one: no hand");

    // Alone, and the second on top of the first: each differs only where it said.
    let alone = session.copy_test("lip", &says(&["Rect"]), &[]).unwrap();
    assert_eq!(alone.passes, Some(true), "{}", alone.line);
    assert_eq!(alone.said[0].first_differs, Some(0));
    let together = session.copy_test("thud", &says(&["Rect"]), &["lip".to_owned()]).unwrap();
    assert_eq!(together.passes, Some(true), "{}", together.line);
    assert_eq!(together.on.with, ["lip"]);
    let hands: Vec<&str> = together.hands.iter().map(|hand| hand.copy.as_str()).collect();
    assert_eq!(hands, ["lip", "thud"]);
    // A test changes nothing of the person's game.
    let before = files_of(folder);
    assert_eq!(session.info().unwrap().step, 0);

    let landed = session.copy_land("lip", &says(&["Rect"])).unwrap();
    assert!(landed.landed, "{}", landed.line);
    assert_eq!((landed.landing, landed.change), (Some(1), Some(1)));
    let wrote: Vec<&str> = landed.wrote.iter().map(|one| one.path.as_str()).collect();
    assert_eq!(wrote, ["demo.toml", "game.toml"], "the scene and the run it now comes to");
    let after_lip = files_of(folder);
    assert_ne!(before, after_lip);
    assert!(String::from_utf8_lossy(&after_lip[&folder.join("demo.toml")]).contains("color = 0x7d816b"));

    let behind = session.copy_list().unwrap();
    assert_eq!(behind.landing, 1);
    let thud_now = behind.copies.iter().find(|copy| copy.copy == "thud").unwrap();
    assert_eq!(thud_now.behind, Some(1), "a copy plays a landing only at its own rebase");
    let rebased = session.copy_rebase("thud").unwrap();
    assert_eq!(rebased.base.landing, 1);
    assert!(rebased.merged.contains(&"demo.toml".to_owned()), "{rebased:?}");
    let thud_now = session.copy_list().unwrap().copies.into_iter().find(|copy| copy.copy == "thud").unwrap();
    assert_eq!(thud_now.behind, Some(0));

    let second = session.copy_land("thud", &says(&["Rect"])).unwrap();
    assert!(second.landed, "{}", second.line);
    assert_eq!(second.landing, Some(2));
    let landed_both = files_of(folder);
    let scene = String::from_utf8_lossy(&landed_both[&folder.join("demo.toml")]).into_owned();
    assert!(scene.contains("color = 0x7d816b") && scene.contains("color = 0xe9b98a"), "{scene}");

    // One undo takes the second landing back: every file as the first left it, byte for byte.
    let undone = session.project_undo(second.change).unwrap();
    assert_eq!(Some(undone.change), second.change);
    assert_eq!(files_of(folder), after_lip);
    let log = session.copy_landed(None).unwrap();
    let entries: Vec<(&str, &str, bool)> = log
        .entries
        .iter()
        .map(|entry| (entry.copy.as_str(), entry.verdict.as_str(), entry.undone == Some(true)))
        .collect();
    assert_eq!(entries, [("lip", "landed", false), ("thud", "landed", true)]);
    assert_eq!(log.entries[0].by.as_deref(), Some("the person"));

    for (name, left) in [("thud", 1), ("lip", 0)] {
        let dropped = session.copy_drop(name).unwrap();
        assert_eq!((dropped.dropped.as_str(), dropped.copies), (name, left));
    }
    assert!(session.copy_list().unwrap().copies.is_empty());
    assert!(!folder.join(".frost/copies/lip").exists() && !folder.join(".frost/copies/thud").exists());
    let refused = session.copy_drop("lip").unwrap_err();
    assert!(refused.message.contains("E0473"), "{}", refused.message);
}

#[test]
fn a_landing_on_top_of_one_that_said_the_same_part_is_held_and_lines_changed_twice_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let Some((_, project, session)) = started(dir.path()) else { return };
    let folder = project.parent().unwrap();
    let wide = session.copy_make(Some("wide"), Some("A wider last note"), None, None).unwrap();
    let paint = session.copy_make(Some("paint"), Some("Paint the platform"), None, None).unwrap();
    let wider = session.copy_make(Some("wider"), Some("An even wider last note"), None, None).unwrap();
    edit(&Path::new(&wide.folder).join("demo.toml"), LAST_NOTE, &LAST_NOTE.replace("w = 14", "w = 16"));
    edit(&Path::new(&paint.folder).join("demo.toml"), "color = 0x5d616b", "color = 0x7d816b");
    edit(&Path::new(&wider.folder).join("demo.toml"), LAST_NOTE, &LAST_NOTE.replace("w = 14", "w = 18"));
    assert!(session.copy_land("wide", &says(&["Rect"])).unwrap().landed);
    let landed = files_of(folder);

    // Both said Rect: together the last note is not what the second made it alone.
    let held = session.copy_land("paint", &says(&["Rect"])).unwrap();
    assert!(!held.landed && held.change.is_none() && held.wrote.is_empty(), "{held:?}");
    let test = held.test.expect("the test it was held to");
    let differs = test.differs.expect("where it differs");
    let at = (differs.step, differs.entity.as_deref(), differs.component.as_deref(), differs.field.as_deref());
    assert_eq!(at, (Some(0), Some("note_5"), Some("Rect"), Some("w")));
    assert_eq!((differs.value.as_deref(), differs.was.as_deref()), (Some("16.0"), Some("14.0")));
    assert_eq!(test.on.landing, 1);
    assert!(held.line.starts_with("Not landed: on top of landing 1"), "{}", held.line);
    assert_eq!(files_of(folder), landed, "a held landing writes nothing");

    // The same field changed two ways: refused with both values, the base and how to go on.
    let refused = session.copy_land("wider", &says(&["Rect"])).unwrap_err();
    assert!(refused.message.starts_with("E0477"), "{}", refused.message);
    assert_eq!(
        refused.message,
        "E0477: copy.land wrote nothing: demo.toml: note_5.Rect.w is 18 (line 45) in this copy and 16 (line 45) in the game as it is now, 14 at the copy's base, by landing 1 (the copy \"wide\"). To go on, put note_5.Rect.w in this copy back to the game's 16 and copy.rebase; to have 18 after all, change it again on top and land, saying note_5.Rect.w."
    );
    assert_eq!(files_of(folder), landed);
    let log = session.copy_landed(None).unwrap();
    let verdicts: Vec<&str> = log.entries.iter().map(|entry| entry.verdict.as_str()).collect();
    assert_eq!(verdicts, ["landed", "held"]);
}

/// A copy that changed a file that is not text is listed like any other: the engine counts no
/// lines of a picture (it answers null for them), and the editor reads the list all the same,
/// the picture with no counts and the text beside it with its own.
#[test]
fn a_copy_that_changed_a_picture_is_listed_with_no_line_counts() {
    let dir = tempfile::tempdir().unwrap();
    let Some((_, _, session)) = started(dir.path()) else { return };
    let made = session.copy_make(Some("art"), Some("A picture for the last note"), None, None).unwrap();
    let folder = Path::new(&made.folder);
    std::fs::write(folder.join("note.png"), [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]).unwrap();
    edit(&folder.join("demo.toml"), LAST_NOTE, &LAST_NOTE.replace("w = 14", "w = 16"));
    let listed = session.copy_list().unwrap();
    let files = listed.copies[0].files.as_ref().expect("the copy's files");
    let counts = |name: &str| {
        let file = files.iter().find(|file| file.path == name).unwrap_or_else(|| panic!("{name} in {files:?}"));
        (file.line.is_some(), file.added, file.removed)
    };
    assert_eq!(counts("note.png"), (false, None, None));
    assert_eq!(counts("demo.toml"), (true, Some(1), Some(1)));
    session.copy_drop("art").unwrap();
}

/// An agent's server joined by `file`, as `frost mcp --join-file` joins.
fn step_as_agent(frost: &Path, file: &Path, steps: u32) -> Value {
    call_as_agent(frost, file, "game_step", json!({"steps": steps}))
}

/// One tool called through an agent's server joined by `file`: the answer.
fn call_as_agent(frost: &Path, file: &Path, tool: &str, arguments: Value) -> Value {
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
    let hello = json!({"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "copy-agent", "version": "test"}});
    call(1, "initialize", hello);
    let answered = call(2, "tools/call", json!({"name": tool, "arguments": arguments}));
    let _ = child.kill();
    let _ = child.wait();
    answered
}

/// The hand of a copy asks to land its own copy: no copy is named, the engine takes the
/// hand's. In trial the landing waits for the person and nothing is written to their game; once
/// the person gives the conversation the mode that never asks, the same ask lands.
#[test]
fn a_copys_own_hand_asks_to_land_and_the_landing_follows_the_mode_the_person_gave_it() {
    let dir = tempfile::tempdir().unwrap();
    let Some((frost, project, session)) = started(dir.path()) else { return };
    let folder = project.parent().unwrap();
    let tag = "copies-lands";
    let made = session.copy_make(Some("own"), Some("A wider last note"), Some(tag), Some("trial")).unwrap();
    let file = hand_join(&project, tag).join_file.expect("the conversation's own join file");
    edit(&Path::new(&made.folder).join("demo.toml"), LAST_NOTE, &LAST_NOTE.replace("w = 14", "w = 16"));
    let before = files_of(folder);
    let text = |answer: &Value| answer["result"]["content"][0]["text"].as_str().unwrap_or_default().to_owned();

    let tested = call_as_agent(&frost, &file, "change_test", json!({"says": ["Rect"]}));
    assert_eq!(tested["result"]["isError"], false, "{tested}");
    let waits = call_as_agent(&frost, &file, "copy_land", json!({}));
    assert_eq!(waits["result"]["isError"], false, "{waits}");
    assert!(text(&waits).contains("\"landed\":false") && text(&waits).contains("waits for the person"), "{waits}");
    assert_eq!(files_of(folder), before, "a landing that waits writes nothing");
    assert!(session.copy_landed(None).unwrap().entries.iter().all(|entry| entry.verdict != "landed"));

    assert!(ide_engine::set_hand_mode(tag, "free"));
    let lands = call_as_agent(&frost, &file, "copy_land", json!({}));
    assert!(text(&lands).contains("\"landed\":true"), "{lands}");
    let scene = String::from_utf8_lossy(&files_of(folder)[&folder.join("demo.toml")]).into_owned();
    assert!(scene.contains("w = 16"), "{scene}");
    session.copy_drop("own").unwrap();
}

#[test]
fn a_copy_made_for_a_conversation_is_joined_by_its_own_file_and_never_the_persons_game() {
    let dir = tempfile::tempdir().unwrap();
    let Some((frost, project, session)) = started(dir.path()) else { return };
    let tag = "copies-conversation";
    let made = session.copy_make(Some("own"), Some("Its own copy"), Some(tag), None).unwrap();
    // The answer the editor passes on names no join file.
    let answer = serde_json::to_string(&made).unwrap();
    assert!(!answer.contains("\"file\"") && !answer.contains("coldwave-join-"), "{answer}");
    let file = hand_join(&project, tag).join_file.expect("the conversation's own join file");
    let token = serde_json::from_str::<Value>(&std::fs::read_to_string(&file).unwrap()).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(!answer.contains(&token));
    // The engine's own copy of the hand's file, beside the session's, is gone once copied. This
    // session's alone (`SESSION.handN`): the other tests' games write theirs in the same folder.
    let files = joinable(&project).and_then(|join| join.files).unwrap();
    let ours = format!("{}.hand", files.session.file_name().unwrap().to_string_lossy());
    let beside: Vec<PathBuf> = std::fs::read_dir(files.session.parent().unwrap())
        .unwrap()
        .filter_map(|entry| Some(entry.ok()?.path()))
        .filter(|path| path.file_name().is_some_and(|name| name.to_string_lossy().starts_with(&ours)))
        .collect();
    assert!(beside.is_empty(), "the engine's hand files were left: {beside:?}");
    // No file of the game's own holds the token: only the engine's place and the join folder.
    let found: Vec<PathBuf> = files_of(project.parent().unwrap())
        .into_iter()
        .filter(|(_, bytes)| String::from_utf8_lossy(bytes).contains(&token))
        .map(|(path, _)| path)
        .collect();
    assert!(found.is_empty(), "{found:?}");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
    }

    // Its agent steps the copy: the person's game stays where it is.
    let stepped = step_as_agent(&frost, &file, 30);
    assert_eq!(stepped["result"]["isError"], false, "{stepped}");
    assert_eq!(session.info().unwrap().step, 0);
    let own = session.copy_list().unwrap().copies.into_iter().find(|copy| copy.copy == "own").unwrap();
    // Its hand is named as its agent said it, and waits for the person to land its change.
    assert_eq!((own.step, own.who.as_deref(), own.mode.as_deref()), (30, Some("copy-agent"), Some("trial")));
    // Asked again (its session started again), it joins its copy by the same file.
    assert_eq!(hand_join(&project, tag).join_file, Some(file.clone()));

    // Dropped: its file goes, and it is not given the person's game instead.
    session.copy_drop("own").unwrap();
    assert!(!file.exists());
    assert_eq!(hand_join(&project, tag).join_file, None);
}
