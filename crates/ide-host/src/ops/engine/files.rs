//! The engine door's commands that write the game's files through the engine: a scene or
//! script added (`project.add`), which is one step of the undo stack that the engine takes
//! back (`project.remove`) and adds again; and a save set or emptied (`save.set`). And the
//! step the editor notes before it writes files of the game itself (a sheet brought in, its
//! clips in the project file, its source note), which undo and redo exchange byte for byte.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::steps::{CHANGE, EngineStepNoted};
use ide_engine::{Adding, EngineAdded, EngineStepDone, START, Session, Start};

use super::{kept_copy, with};
use crate::Host;

/// Where a game's undoable steps are held, beside its kept copy.
pub(super) fn steps_of(kept: &Path) -> PathBuf {
    kept.with_extension("steps")
}

/// Adds a new scene or script to the game by the engine's `project.add`: its file beside the
/// game's others of its kind and its name in game.toml's list. The game takes it when loaded
/// again. It starts as the engine's stub; from an engine that takes them (`engine_info`'s
/// `starts`), a scene `from` one of the game's is a copy of it, and an `empty` script has
/// nothing in it. One step: undo has the engine take it back, by its own undo of the add when
/// it numbers one (a copy too), else by its `project.remove` while the file is still as the
/// engine wrote it.
#[command(trust = trusted)]
pub async fn engine_add(
    host: &Host,
    window: &str,
    adding: Adding,
    name: String,
    from: Option<String>,
    empty: Option<bool>,
) -> IdeResult<EngineAdded> {
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    with(host, window, move |session| {
        super::unwritable::check_folder(&root)?;
        let start = Start::asked(from, empty.unwrap_or(false))?;
        let mine = theirs_before(&root, &kept, &session.project);
        let added = session.add(adding, &name, &start)?;
        // The step holds no file: it keeps the added one's place in the stack, with how it
        // started and the engine's number for it.
        let stack = steps_of(&kept);
        let step = ide_engine::steps::record(&root, &kept, &stack, &adding.step(), std::slice::from_ref(&added.file))?;
        if start != Start::Stub {
            ide_engine::steps::note(&stack, step, START, &start.note())?;
        }
        note_change(&stack, step, &session, added.change)?;
        keep_theirs(&root, &kept, &added.file, mine)?;
        Ok(added)
    })
    .await
}

/// Keeps the engine's number for an add with its step, and which run of the engine gave it:
/// another run numbers its own changes from 1 again.
fn note_change(stack: &Path, step: u32, session: &Session, change: Option<u32>) -> IdeResult<()> {
    match change {
        Some(change) => ide_engine::steps::note(stack, step, CHANGE, &format!("{} {change}", session.run_name())),
        None => Ok(()),
    }
}

/// The project file's path in the game's folder, when nothing else of it is on trial: a
/// person's add may then keep it whole. `None` when it already holds a change on trial (an
/// agent's), which must stay there.
fn theirs_before(root: &Path, kept: &Path, project: &Path) -> Option<String> {
    let project = project.strip_prefix(root).unwrap_or(project).to_string_lossy().replace('\\', "/");
    let on_trial = ide_engine::trial_changes(root, kept).into_iter().any(|change| change.path == project);
    (!on_trial).then_some(project)
}

/// A scene or script the person added (or took back, or added again by undo and redo) is
/// theirs, not a change on trial: the kept copy takes the file as it is on disk, and the
/// project file's list too when nothing else of it was on trial.
fn keep_theirs(root: &Path, kept: &Path, file: &str, project: Option<String>) -> IdeResult<()> {
    if !kept.is_dir() {
        return Ok(());
    }
    let paths: Vec<String> = std::iter::once(file.to_owned()).chain(project).collect();
    ide_engine::trial_keep(root, kept, Some(&paths))
}

/// The kind of step that holds files the editor wrote itself.
pub const FILES: &str = "files";

/// Notes `paths` (relative to the game's folder) as they are now, before the editor writes
/// them: one step of the game's undo stack. Undo puts each back byte for byte, and a file
/// that was not there goes; redo writes them again. A path that would leave the game's folder
/// is not noted. Returns the step's number.
#[command(trust = trusted)]
pub async fn engine_files_step(host: &Host, window: &str, paths: Vec<String>) -> IdeResult<u32> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || {
        // Files that could not be written are not noted: the editor's write would only fail after.
        super::unwritable::check(&root, &paths)?;
        ide_engine::steps::record(&root, &kept, &steps_of(&kept), FILES, &paths)
    })
    .await
}

/// Takes the step `step` off the undo stack when it is the top one and nothing was written
/// under it: every file it noted is still as it was noted, byte for byte. For a step noted
/// before a change the engine then refused (an Accept, a removal), which would otherwise be an
/// Undo that does nothing. False, with the stack as it was, for any other step: one that is
/// not the top, one written under, one the engine moves (a file added or renamed).
#[command(trust = trusted)]
pub async fn engine_step_forget(host: &Host, window: &str, step: u32) -> IdeResult<bool> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || ide_engine::steps::forget_untouched(&root, &kept, &steps_of(&kept), step)).await
}

/// Says what the step `step` (one `engine_files_step` noted) was for, in one word of letters
/// (`removed`, `accepted`): undo, redo and the list of steps answer it with the step, so the
/// window's words name what was undone and not only that files changed. False when there is
/// no such step.
#[command(trust = trusted)]
pub async fn engine_step_what(host: &Host, window: &str, step: u32, what: String) -> IdeResult<bool> {
    host.require_trust(window)?;
    let kept = kept_copy(host, &host.project(window)?.root);
    host.blocking(move || ide_engine::steps::name(&steps_of(&kept), step, &what)).await
}

/// Every step of the game's undo stack with its kind and files: the ones Undo can reach, the
/// next first (`fromTop` 0), then the undone ones Redo can reach.
#[command(trust = always)]
pub async fn engine_steps_list(host: &Host, window: &str) -> IdeResult<Vec<EngineStepNoted>> {
    let kept = kept_copy(host, &host.project(window)?.root);
    host.blocking(move || Ok(ide_engine::steps::list(&steps_of(&kept)))).await
}

/// Makes the game's save `slot` hold `data` (a JSON object as text), or empties it when
/// `data` is null; the saves as they are then, as `save.list` answers them (JSON text).
#[command(trust = trusted)]
pub async fn engine_save_set(host: &Host, window: &str, slot: String, data: Option<String>) -> IdeResult<String> {
    with(host, window, move |session| session.save_set(&slot, data.as_deref())).await
}

/// Undoes the last step of the stack; one that added a scene or script is first taken back
/// by the engine, and when it refuses the step stays where it is and the refusal is said. A
/// rename is taken back by the engine too (`project_files::move_step`).
pub(super) fn undo(session: Option<&Arc<Session>>, root: &Path, kept: &Path) -> IdeResult<EngineStepDone> {
    let next = ide_engine::steps::next_undo(&steps_of(kept));
    on_disk(root, kept, &next)?;
    let (problem, moved) = before(session, root, kept, &next, true)?;
    let (done, live) = super::tuning_step::moved(session, root, &steps_of(kept), &next, || {
        ide_engine::steps::undo(root, kept, &steps_of(kept))
    })?;
    Ok(EngineStepDone { problem, moved, live, ..done })
}

/// Does the last undone step again; one that added a scene or script is first added again.
pub(super) fn redo(session: Option<&Arc<Session>>, root: &Path, kept: &Path) -> IdeResult<EngineStepDone> {
    let next = ide_engine::steps::next_redo(&steps_of(kept));
    on_disk(root, kept, &next)?;
    let (problem, moved) = before(session, root, kept, &next, false)?;
    let (done, live) = super::tuning_step::moved(session, root, &steps_of(kept), &next, || {
        ide_engine::steps::redo(root, kept, &steps_of(kept))
    })?;
    Ok(EngineStepDone { problem, moved, live, ..done })
}

/// A step that writes the game's folder when it moves (a Keep moves the kept copy alone) is
/// refused in words while what it would write cannot be written, and stays where it is.
fn on_disk(root: &Path, kept: &Path, next: &EngineStepDone) -> IdeResult<()> {
    match next.kind.as_deref() {
        None => Ok(()),
        Some(ide_engine::steps::KEPT) => super::unwritable::check_kept(kept, &next.files),
        Some(kind) if kind == ide_engine::steps::RENAMED || Adding::of_step(kind).is_some() => {
            super::unwritable::check_folder(root)
        }
        Some(_) => super::unwritable::check(root, &next.files),
    }
}

fn before(
    session: Option<&Arc<Session>>,
    root: &Path,
    kept: &Path,
    next: &EngineStepDone,
    undo: bool,
) -> IdeResult<(Option<String>, Vec<ide_engine::EngineProjectMoved>)> {
    if next.kind.as_deref() == Some(ide_engine::steps::RENAMED) {
        return super::project_files::move_step(session, root, kept, next, undo);
    }
    if next.kind.as_deref().and_then(Adding::of_step).is_none() {
        return Ok((None, Vec::new()));
    }
    let session = session.ok_or_else(|| IdeError::unavailable("The game is not running"))?;
    let mine = theirs_before(root, kept, &session.project);
    let stack = steps_of(kept);
    let change = super::project_files::change_of(&stack, next.step, session);
    let start = Start::of_note(ide_engine::steps::noted(&stack, next.step, START).as_deref());
    let now = session.file_step(next, undo, change, &start)?;
    if now != change {
        note_change(&stack, next.step, session, now)?;
    }
    // Taken back or added again by the person's undo or redo: still theirs, still not on trial.
    keep_theirs(root, kept, next.files.first().map(String::as_str).unwrap_or_default(), mine)?;
    Ok((None, Vec::new()))
}

ide_command::domain!(
    engine_files: engine_add,
    engine_files_step,
    engine_save_set,
    engine_step_forget,
    engine_step_what,
    engine_steps_list
);

#[cfg(test)]
mod tests {
    use super::super::tests::set_frost;
    use super::super::tests::{make_game, open};
    use super::super::trial_files::tests::{folder, frost};
    use super::super::{
        engine_info, engine_keep_value, engine_start, engine_steps, engine_stop, engine_test, engine_trial_redo,
        engine_trial_undo,
    };
    use super::{
        engine_add, engine_files_step, engine_step_forget, engine_step_what, engine_steps_list, keep_theirs,
        theirs_before,
    };
    use ide_engine::Adding;
    use std::collections::BTreeMap;
    use std::path::Path;

    fn on_trial(root: &std::path::Path, kept: &std::path::Path) -> Vec<String> {
        ide_engine::trial_changes(root, kept).into_iter().map(|change| change.path).collect()
    }

    #[test]
    fn a_scene_the_person_adds_or_takes_back_is_theirs_and_never_on_trial() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, kept) = (tmp.path().join("game"), tmp.path().join("kept"));
        std::fs::create_dir_all(&root).unwrap();
        let project = root.join("game.toml");
        std::fs::write(&project, "scene = \"demo.toml\"\n").unwrap();
        std::fs::write(root.join("demo.toml"), "[ground]\n").unwrap();
        ide_engine::copy_game(&root, &kept).unwrap();
        // As project.add writes them: the scene's file, and its name in the project's list.
        let mine = theirs_before(&root, &kept, &project);
        std::fs::write(root.join("level_2.toml"), "").unwrap();
        std::fs::write(&project, "scene = \"demo.toml\"\nscenes = [\"level_2.toml\"]\n").unwrap();
        keep_theirs(&root, &kept, "level_2.toml", mine).unwrap();
        assert!(on_trial(&root, &kept).is_empty(), "{:?}", on_trial(&root, &kept));
        // Taken back by the person's undo: still nothing on trial.
        let mine = theirs_before(&root, &kept, &project);
        std::fs::remove_file(root.join("level_2.toml")).unwrap();
        std::fs::write(&project, "scene = \"demo.toml\"\n").unwrap();
        keep_theirs(&root, &kept, "level_2.toml", mine).unwrap();
        assert!(on_trial(&root, &kept).is_empty(), "{:?}", on_trial(&root, &kept));
        // An agent's change to the project file stays on trial, the person's scene does not.
        std::fs::write(&project, "scene = \"demo.toml\"\nname = \"Ballast\"\n").unwrap();
        let mine = theirs_before(&root, &kept, &project);
        assert_eq!(mine, None);
        std::fs::write(root.join("level_2.toml"), "").unwrap();
        keep_theirs(&root, &kept, "level_2.toml", mine).unwrap();
        assert_eq!(on_trial(&root, &kept), ["game.toml"]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn files_the_editor_writes_are_one_step_put_back_byte_for_byte() {
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        make_game(&root);
        let project = std::fs::read(root.join("game.toml")).unwrap();
        // Outside the game's folder: by .., by a root, and by a folder that is a link out.
        let away = tmp.path().join("away");
        std::fs::create_dir_all(&away).unwrap();
        std::fs::write(away.join("kept.txt"), "not the game's").unwrap();
        std::fs::write(tmp.path().join("outside.txt"), "not the game's").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&away, root.join("out")).unwrap();
        let absolute = tmp.path().join("outside.txt").to_string_lossy().into_owned();
        let paths = vec![
            "art/spitter.png".to_owned(),
            "game.toml".to_owned(),
            "../outside.txt".to_owned(),
            absolute,
            "out/kept.txt".to_owned(),
        ];
        let step = engine_files_step(&host, "main", paths).await.unwrap();
        assert!(step > 0);
        std::fs::create_dir_all(root.join("art")).unwrap();
        std::fs::write(root.join("art/spitter.png"), [0x89, b'P', b'N', b'G', 0, 1, 2]).unwrap();
        std::fs::write(
            root.join("game.toml"),
            "scene = \"demo.toml\"\n\n[clips]\nwalk = { image = \"art/spitter.png\" }\n",
        )
        .unwrap();
        let written = std::fs::read(root.join("game.toml")).unwrap();
        let next = engine_steps(&host, "main").await.unwrap();
        assert_eq!((next.kind.as_deref(), next.step), (Some("files"), step));
        assert_eq!(next.files, ["art/spitter.png", "game.toml"], "no path leaving the folder is noted");

        // Undone: the new file goes, the project file is as it was, to the byte.
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!(undone.kind.as_deref(), Some("files"));
        assert!(!root.join("art/spitter.png").exists());
        assert_eq!(std::fs::read(root.join("game.toml")).unwrap(), project);
        // Nothing outside was written back, or taken away.
        assert_eq!(std::fs::read_to_string(tmp.path().join("outside.txt")).unwrap(), "not the game's");
        assert_eq!(std::fs::read_to_string(away.join("kept.txt")).unwrap(), "not the game's");
        // Done again: both as they were written.
        engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!(std::fs::read(root.join("art/spitter.png")).unwrap(), [0x89, b'P', b'N', b'G', 0, 1, 2]);
        assert_eq!(std::fs::read(root.join("game.toml")).unwrap(), written);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_step_nothing_was_written_under_is_taken_off_the_top_and_the_stack_is_listed() {
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        make_game(&root);
        let paths = || vec!["game.toml".to_owned(), "art/new.png".to_owned()];
        let first = engine_files_step(&host, "main", paths()).await.unwrap();
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nname = \"Ballast\"\n").unwrap();
        // Written under: it stays. A second one, refused before it wrote, goes; the first is the top again.
        assert!(!engine_step_forget(&host, "main", first).await.unwrap());
        let second = engine_files_step(&host, "main", paths()).await.unwrap();
        assert!(!engine_step_forget(&host, "main", first).await.unwrap(), "not the top");
        let listed = engine_steps_list(&host, "main").await.unwrap();
        let said: Vec<_> = listed.iter().map(|s| (s.step, s.kind.as_str(), s.undone, s.from_top)).collect();
        assert_eq!(said, [(second, "files", false, 0), (first, "files", false, 1)]);
        assert_eq!(listed[0].files, ["game.toml", "art/new.png"]);
        assert!(engine_step_forget(&host, "main", second).await.unwrap());
        let next = engine_steps(&host, "main").await.unwrap();
        assert_eq!((next.step, next.undo, next.redo), (first, 1, 0));
        // What it was for is said with it: by the next undo, by undo itself and by the list.
        assert!(engine_step_what(&host, "main", first, "removed".into()).await.unwrap());
        assert!(!engine_step_what(&host, "main", first + 5, "removed".into()).await.unwrap());
        assert_eq!(engine_steps(&host, "main").await.unwrap().what.as_deref(), Some("removed"));
        // Undone, it is listed as one Redo reaches, and is no top to take off.
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.what.as_deref()), (Some("files"), Some("removed")));
        let listed = engine_steps_list(&host, "main").await.unwrap();
        assert_eq!((listed.len(), listed[0].undone, listed[0].from_top), (1, true, 0));
        assert_eq!(listed[0].what.as_deref(), Some("removed"));
        assert!(!engine_step_forget(&host, "main", first).await.unwrap());
        assert_eq!(std::fs::read_to_string(root.join("game.toml")).unwrap(), "scene = \"demo.toml\"\n");
    }

    /// Every file under a folder with its bytes, the engine's own `.frost` among them. Not `.git`:
    /// a new game has one from r375 on, and only asking its status writes its index again.
    fn all_files(root: &Path) -> BTreeMap<String, Vec<u8>> {
        fn walk(dir: &Path, prefix: &str, found: &mut BTreeMap<String, Vec<u8>>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name == ".git" {
                    continue;
                }
                if entry.path().is_dir() {
                    walk(&entry.path(), &format!("{prefix}{name}/"), found);
                } else {
                    found.insert(format!("{prefix}{name}"), std::fs::read(entry.path()).unwrap());
                }
            }
        }
        let mut found = BTreeMap::new();
        walk(root, "", &mut found);
        found
    }

    /// What `frost test --json` says of the game, without how long it took.
    fn tested(frost: &Path, root: &Path) -> serde_json::Value {
        let out = std::process::Command::new(frost).args(["test", "--json", "."]).current_dir(root).output().unwrap();
        let mut said: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        said.as_object_mut().unwrap().remove("took_ms");
        said
    }

    /// The files an Accept of the run `game.toml` writes over, as the window notes them
    /// (`acceptedFiles` in acceptStep.ts): the run's file, its pictures, and
    /// the game as accepted (its list, and each file kept beside it now). An Accept over a game
    /// already kept as accepted also sets that one aside as `game.before`, under the same names:
    /// noted too, though not there yet, so undo takes them away again.
    fn accept_writes(root: &Path) -> Vec<String> {
        let under = |folder: &str| {
            let found = if root.join(folder).is_dir() { all_files(&root.join(folder)) } else { BTreeMap::new() };
            found.into_keys().map(|name| format!("{folder}/{name}")).collect::<Vec<_>>()
        };
        // Each picture, and what the engine writes beside one that changed, there yet or not.
        let mut shots = under("shots");
        for picture in shots.clone().iter().filter(|path| !path.ends_with(".diff.png") && !path.ends_with(".new.png")) {
            shots.extend(["diff.png", "new.png"].map(|end| format!("{}{end}", picture.trim_end_matches("png"))));
        }
        // A first Accept: the highest folder not there yet, noted whole, as acceptStep.ts notes it.
        if let Some(missing) =
            [".frost", ".frost/accepted", ".frost/accepted/game"].iter().find(|at| !root.join(at).is_dir())
        {
            return vec!["game.toml".to_owned(), format!("{missing}/")].into_iter().chain(shots).collect();
        }
        let accepted = under(".frost/accepted/game");
        let aside = accepted.iter().map(|path| path.replacen("/game/", "/game.before/", 1)).collect();
        let list = vec!["game.toml".to_owned(), ".frost/accepted/game/manifest.json".to_owned()];
        let mut paths = [list, shots, accepted, aside, under(".frost/accepted/game.before")].concat();
        paths.sort();
        paths.dedup();
        paths
    }

    /// Against the real engine: the person's Accept, noted first as one step of files, is taken
    /// back by undo. `frost test --json` then says what it said before the Accept, and the run's
    /// file and its pictures are as they were, byte for byte.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_accept_noted_as_a_step_is_taken_back_by_undo_and_the_test_says_what_it_said() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        ide_engine::create_project(&frost, "platformer", &root).unwrap();
        let tool = frost.to_string_lossy().into_owned();
        set_frost(&host, &tool);
        engine_start(&host, "main", Some(tool.clone())).await.unwrap();
        let script = std::fs::read_to_string(root.join("main.luau")).unwrap();
        assert!(script.contains("FRICTION = 110,"));
        let accept = |friction: &'static str| {
            let (host, root, tool, script, frost) =
                (host.clone(), root.clone(), tool.clone(), script.clone(), frost.clone());
            async move {
                // The game changes (an agent's script), and its test fails.
                std::fs::write(root.join("main.luau"), script.replace("FRICTION = 110,", friction)).unwrap();
                let (before, said) = (all_files(&root), tested(&frost, &root));
                assert_eq!(said["failed"], 1, "{said}");
                let step = engine_files_step(&host, "main", accept_writes(&root)).await.unwrap();
                let accepted =
                    engine_test(&host, "main", Some(tool), Some("game.toml".into()), Some(true)).await.unwrap();
                assert!(accepted.passed && accepted.accepted.is_some(), "{}", accepted.said);
                assert_ne!(all_files(&root)["game.toml"], before["game.toml"]);
                let after = all_files(&root);
                let undone = engine_trial_undo(&host, "main").await.unwrap();
                assert_eq!((undone.kind.as_deref(), undone.step), (Some("files"), step));
                (before, said, after)
            }
        };

        // A first Accept: nothing was kept as accepted before it.
        let (before, said, after) = accept("FRICTION = 90,").await;
        assert_eq!(tested(&frost, &root), said, "the test says what it said before the Accept");
        // The whole folder as it was: the copies the Accept made, named by the engine, are gone too.
        assert_eq!(all_files(&root), before);
        assert!(!root.join(".frost/accepted").exists(), "no folder of the Accept is left");
        // Redo is the Accept again, to the byte.
        engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!(all_files(&root), after);
        assert!(tested(&frost, &root)["failed"] == 0);

        // A second Accept, over a game kept as accepted: undo leaves the whole folder as it was,
        // the copy the engine set aside (`game.before`) taken away again.
        let (before, said, after) = accept("FRICTION = 80,").await;
        assert_eq!(all_files(&root), before);
        assert_eq!(tested(&frost, &root), said);
        engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!(all_files(&root), after);
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// Against the real engine: each value set by hand is its own step. Three in a row (the same
    /// field twice, then another): one undo takes back the last alone, the list marks it alone
    /// undone, and one redo does it alone again. A value set after an undo gets a number never
    /// given before, so the window cannot take it for the step it put out of reach.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn each_value_set_by_hand_is_one_step_and_a_new_one_has_a_new_number() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nscripts = [\"main.luau\"]\n").unwrap();
        std::fs::write(root.join("demo.toml"), "[hero]\nTransform = { x = 120, y = 40 }\n").unwrap();
        std::fs::write(root.join("main.luau"), "function step(dt)\nend\n").unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        let set = |field: &str, to: f64| {
            let (host, field) = (&host, field.to_owned());
            async move {
                let value = ide_engine::EngineValue::Number(to);
                engine_keep_value(
                    host,
                    "main",
                    "demo.toml".into(),
                    "hero".into(),
                    "Transform".into(),
                    field,
                    value,
                    None,
                )
                .await
                .unwrap()
            }
        };
        let scene = || std::fs::read_to_string(root.join("demo.toml")).unwrap();
        let undone = || async {
            let list = engine_steps_list(&host, "main").await.unwrap();
            list.into_iter().filter(|one| one.undone).map(|one| one.step).collect::<Vec<_>>()
        };
        let one = set("x", 90.0).await;
        let at_90 = scene();
        let two = set("x", 60.0).await;
        let three = set("y", 10.0).await;
        assert_eq!((one, two, three), (1, 2, 3));
        assert!(scene().contains("x = 60") && scene().contains("y = 10"), "{}", scene());

        let back = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((back.kind.as_deref(), back.step, back.undo, back.redo), (Some("value"), 3, 2, 1));
        assert!(scene().contains("x = 60") && scene().contains("y = 40"), "only y went back: {}", scene());
        assert_eq!(undone().await, [3]);
        let back = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((back.step, back.undo, back.redo), (2, 1, 2));
        assert_eq!(scene(), at_90, "only the second x went back");
        assert_eq!(undone().await, [2, 3]);
        let again = engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!((again.step, again.undo, again.redo), (2, 2, 1));
        assert!(scene().contains("x = 60") && scene().contains("y = 40"), "{}", scene());

        // A value set now puts step 3 out of reach and is numbered 4, not 3 again.
        let four = set("x", 30.0).await;
        assert_eq!(four, 4);
        let next = engine_steps(&host, "main").await.unwrap();
        assert_eq!((next.step, next.undo, next.redo), (4, 3, 0));
        // A value set as it already stands is no step: it answers the one on top and leaves the stack.
        assert_eq!(set("x", 30.0).await, 4);
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 3);
        let back = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((back.step, back.undo), (4, 2));
        assert!(scene().contains("x = 60"), "{}", scene());
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// Against the real engine (r417 is the first this ran against): it
    /// starts a scene as a copy and a script empty, and each is one step the editor's undo takes
    /// back by the engine's own undo and redo makes again.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_scene_added_as_a_copy_and_a_script_added_empty_are_each_one_step_of_the_editors_undo() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        std::fs::write(root.join("game.toml"), "scene = \"room1.toml\"\nscripts = [\"main.luau\"]\n").unwrap();
        let room = "# The first room.\n[lamp]\nTransform = { x = 10, y = 10 } # by the door\n";
        std::fs::write(root.join("room1.toml"), room).unwrap();
        std::fs::write(root.join("main.luau"), "function step(dt)\nend\n").unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        let before = folder(&root);
        let stack = || async {
            let next = engine_steps(&host, "main").await.unwrap();
            (next.kind, next.undo, next.redo)
        };
        let add = |adding, name: &str, from: Option<&str>, empty| {
            engine_add(&host, "main", adding, name.to_owned(), from.map(str::to_owned), empty)
        };
        let starts = engine_info(&host, "main").await.unwrap().starts;
        assert!(starts.copy && starts.empty, "the window is told the engine makes both");
        // A copy: the scene's file byte for byte, comments and all, and one step.
        let added = add(Adding::Scene, "room4", Some("room1.toml"), None).await.unwrap();
        assert_eq!(added.file, "room4.toml");
        assert_eq!(std::fs::read_to_string(root.join("room4.toml")).unwrap(), room);
        assert_eq!(std::fs::read_to_string(root.join("room1.toml")).unwrap(), room);
        assert_eq!(stack().await, (Some("file:scene".to_owned()), 1, 0));
        assert!(
            super::super::engine_trial_changes(&host, "main").await.unwrap().is_empty(),
            "it is theirs, not on trial"
        );
        // An empty script on top of it: another step.
        add(Adding::Script, "hud", None, Some(true)).await.unwrap();
        assert_eq!(std::fs::read(root.join("hud.luau")).unwrap(), b"");
        assert_eq!(stack().await, (Some("file:script".to_owned()), 2, 0));
        // Undo, once each, the latest first: the folder as it was before both.
        let back = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((back.kind.as_deref(), back.files.as_slice()), (Some("file:script"), &["hud.luau".to_owned()][..]));
        assert!(!root.join("hud.luau").exists() && root.join("room4.toml").is_file());
        let back = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((back.kind.as_deref(), back.undo, back.redo), (Some("file:scene"), 0, 2));
        assert_eq!(folder(&root), before, "one undo took the copy and the project file's line back");
        // Redo makes each again as it started: the copy a copy, the empty script empty.
        engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!(std::fs::read_to_string(root.join("room4.toml")).unwrap(), room);
        engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!(std::fs::read(root.join("hud.luau")).unwrap(), b"");
        assert_eq!(stack().await, (Some("file:script".to_owned()), 2, 0));
        // A copy made by an engine since started again is not that engine's change to undo, and
        // is no stub for it to remove: the step stays, nothing is lost, and the engine says why.
        engine_trial_undo(&host, "main").await.unwrap();
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
        engine_start(&host, "main", None).await.unwrap();
        let refused = engine_trial_undo(&host, "main").await.unwrap_err();
        assert!(refused.message.starts_with("E04"), "{}", refused.message);
        assert_eq!(std::fs::read_to_string(root.join("room4.toml")).unwrap(), room);
        assert_eq!(stack().await, (Some("file:scene".to_owned()), 1, 1));
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }
}
