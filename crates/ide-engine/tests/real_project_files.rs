//! The door's calls for the game's files (`project.refs`, `project.remove`, `project.rename`,
//! `project.undo`, `project.redo`), against the real engine.

use ide_engine::Session;

mod common;
use common::{frost, rectangle_game};

/// The rectangle game with two more scripts, one of which nothing but the project file names.
fn game(dir: &std::path::Path) -> std::path::PathBuf {
    let project = rectangle_game(dir);
    std::fs::write(dir.join("reads.luau"), "function step(dt)\n    state.steps = (state.steps or 0) + 1\nend\n")
        .unwrap();
    std::fs::write(dir.join("spare.luau"), "function step(dt)\nend\n").unwrap();
    let text = std::fs::read_to_string(&project).unwrap();
    let listed = text.replace("scripts = [\"demo.luau\"]", "scripts = [\"demo.luau\", \"reads.luau\", \"spare.luau\"]");
    assert_ne!(listed, text);
    std::fs::write(&project, listed).unwrap();
    project
}

#[test]
fn a_file_says_where_it_is_named_and_is_removed_only_when_nothing_else_names_it() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = game(dir.path());
    let session = Session::start(&frost, &project).unwrap();
    let refs = session.project_refs("spare.luau").unwrap();
    assert_eq!((refs.file.as_str(), refs.read.as_str(), refs.columns.as_str()), ("spare.luau", "text", "utf16"));
    assert_eq!(refs.refs.len(), 1, "{:?}", refs.refs);
    let named = &refs.refs[0];
    let text = std::fs::read_to_string(&project).unwrap();
    let line = text.lines().nth(named.line as usize - 1).unwrap();
    assert_eq!((named.path.as_str(), named.followed, named.text.as_str()), ("game.toml", true, line.trim()));
    assert!(line[named.column as usize - 1..].starts_with("spare.luau"), "{named:?}");
    assert!(session.project_refs("nothing.png").unwrap_err().message.starts_with("E0413"));

    // The scene the game starts in is named by the project file's `scene`: refused, nothing changed.
    let refused = session.project_remove("demo.toml").unwrap_err();
    assert!(refused.message.starts_with("E0446"), "{}", refused.message);
    assert!(dir.path().join("demo.toml").is_file());
    assert_eq!(std::fs::read_to_string(&project).unwrap(), text);

    // A script only the project file's list names: it leaves the list and is deleted.
    let removed = session.project_remove("spare.luau").unwrap();
    assert_eq!((removed.file.as_str(), removed.unlisted.as_slice()), ("spare.luau", &["scripts".to_owned()][..]));
    assert_eq!(removed.wrote.len(), 1, "{removed:?}");
    assert_eq!(removed.wrote[0].sha256.len(), 64);
    assert!(!dir.path().join("spare.luau").exists());
    let now = std::fs::read_to_string(&project).unwrap();
    assert_eq!(now, text.replace(", \"spare.luau\"", ""), "every other line as written");
    session.reset().unwrap();
    assert_eq!(session.info().unwrap().scripts, ["demo.luau", "reads.luau"]);
}

/// project.rename, project.undo and project.redo came after the pinned engine (r183): against
/// one that has them this plays the whole round; an engine without them says E0412, noted.
#[test]
fn a_file_is_renamed_everywhere_it_is_named_and_the_rename_is_undone_and_redone() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = game(dir.path());
    let session = Session::start(&frost, &project).unwrap();
    let before = std::fs::read(&project).unwrap();
    let dry = match session.project_rename("spare.luau", "extra.luau", true, false) {
        Ok(dry) => dry,
        Err(refused) if refused.message.starts_with("E0412") => {
            assert!(session.project_undo(None).unwrap_err().message.starts_with("E0412"));
            assert!(session.project_redo(None).unwrap_err().message.starts_with("E0412"));
            eprintln!("NOTE: this engine does not rename a game's files ({})", refused.message);
            return;
        }
        Err(refused) => panic!("{}", refused.message),
    };
    assert_eq!((dry.dry, dry.change, dry.reloaded), (true, None, false));
    assert_eq!(dry.rewrote.len(), 1, "{dry:?}");
    assert_eq!(std::fs::read(&project).unwrap(), before, "a dry run changes nothing");
    assert!(dir.path().join("spare.luau").is_file());

    let renamed = session.project_rename("spare.luau", "extra.luau", false, false).unwrap();
    assert_eq!((renamed.from.as_str(), renamed.to.as_str(), renamed.dry), ("spare.luau", "extra.luau", false));
    assert_eq!((renamed.rewrote[0].file.as_str(), renamed.rewrote[0].now.as_str()), ("game.toml", "extra.luau"));
    assert!(renamed.left.is_empty() && renamed.reloaded && renamed.problem.is_none(), "{renamed:?}");
    assert!(dir.path().join("extra.luau").is_file() && !dir.path().join("spare.luau").exists());
    assert_eq!(session.info().unwrap().scripts, ["demo.luau", "reads.luau", "extra.luau"]);
    let change = renamed.change.expect("a change to undo");

    let undone = session.project_undo(Some(change)).unwrap();
    assert_eq!((undone.change, undone.wrote.as_slice()), (change, &["game.toml".to_owned()][..]));
    assert_eq!(std::fs::read(&project).unwrap(), before, "byte for byte");
    assert!(dir.path().join("spare.luau").is_file() && !dir.path().join("extra.luau").exists());
    let redone = session.project_redo(None).unwrap();
    assert_eq!((redone.change, redone.to.as_str()), (change, "extra.luau"));
    assert!(dir.path().join("extra.luau").is_file());
    assert!(session.project_undo(Some(change + 7)).unwrap_err().message.starts_with("E0470"));
    // A name that is taken is refused, with nothing changed.
    assert!(session.project_rename("extra.luau", "demo.luau", false, false).unwrap_err().message.starts_with("E0463"));
}
