//! The engine door's commands for the game's files, each one command of the engine with its
//! answer as the engine gives it: where a file is named (`project.refs`), a file removed
//! (`project.remove`), a file renamed wherever it is named (`project.rename`), and that
//! rename taken back and made again (`project.undo`, `project.redo`). What the person does to
//! their files by hand is theirs: the kept copy takes it, and it is never a change on trial.
//!
//! A rename is also one step of the editor's undo stack (kind `renamed`), which holds no file:
//! the engine takes the rename back and makes it again, by its own number for the change. The
//! two stacks can come apart (the engine's command used by an agent, a game started again):
//! the step then moves and changes nothing, and says why.

use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;

use ide_command::command;
use ide_core::IdeResult;
use ide_engine::steps::{self, CHANGE, RENAMED};
use ide_engine::{
    EngineProjectChange, EngineProjectMoved, EngineProjectRefs, EngineProjectRemoved, EngineProjectRenamed,
    EngineStepDone, Session,
};

use super::files::steps_of;
use super::{kept_copy, with};
use crate::Host;

/// The files that differ from the kept copy now: what is on trial before the person's own change.
fn on_trial(root: &Path, kept: &Path) -> HashSet<String> {
    ide_engine::trial_changes(root, kept).into_iter().map(|change| change.path).collect()
}

/// The engine wrote, moved or deleted `touched` for the person: the kept copy takes each as it
/// is on disk now, except a file that was already on trial (an agent's change), which stays there.
fn keep_theirs(root: &Path, kept: &Path, before: &HashSet<String>, touched: Vec<String>) -> IdeResult<()> {
    if !kept.is_dir() {
        return Ok(());
    }
    let paths: Vec<String> = touched.into_iter().filter(|path| !before.contains(path)).collect();
    ide_engine::trial_keep(root, kept, Some(&paths))
}

/// Every place in the game that names `file` (by its path from the project file's folder):
/// what to ask before a file is renamed or removed. Changes nothing.
#[command(trust = always)]
pub async fn engine_project_refs(host: &Host, window: &str, file: String) -> IdeResult<EngineProjectRefs> {
    with(host, window, move |session| session.project_refs(&file)).await
}

/// Removes `file` from the game: it leaves every list of the project file that names it and
/// is deleted. Refused by the engine, with nothing changed, while anything else names it.
/// The running game is not changed until it is loaded again.
#[command(trust = trusted)]
pub async fn engine_project_remove(host: &Host, window: &str, file: String) -> IdeResult<EngineProjectRemoved> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    with(host, window, move |session| {
        super::unwritable::check_folder(&root)
            .and_then(|()| super::unwritable::check(&root, std::slice::from_ref(&file)))?;
        let before = on_trial(&root, &kept);
        let removed = session.project_remove(&file)?;
        let touched = std::iter::once(removed.file.clone()).chain(removed.wrote.iter().map(|one| one.path.clone()));
        keep_theirs(&root, &kept, &before, touched.collect())?;
        Ok(removed)
    })
    .await
}

/// Renames or moves the file `from` to `to` and writes its new name over the old wherever the
/// game names it; the engine then loads the game again from its files. `dry` answers what
/// would be done and changes nothing; `force` renames although some places cannot be written
/// over, and answers them as `left`. One change, which `engine_project_undo` takes back, and
/// one step of the undo stack (`step` in the answer), which `engine_trial_undo` takes back.
#[command(trust = trusted)]
pub async fn engine_project_rename(
    host: &Host,
    window: &str,
    from: String,
    to: String,
    dry: bool,
    force: bool,
) -> IdeResult<EngineProjectRenamed> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    with(host, window, move |session| {
        if !dry {
            super::unwritable::check_folder(&root)?;
        }
        let before = on_trial(&root, &kept);
        let mut renamed = session.project_rename(&from, &to, dry, force)?;
        if !renamed.dry {
            let moved = renamed.moved.iter().flat_map(|one| [one.from.clone(), one.to.clone()]);
            let mut touched: Vec<String> = Vec::new();
            for path in moved.chain(renamed.rewrote.iter().map(|one| one.file.clone())) {
                if !touched.contains(&path) {
                    touched.push(path);
                }
            }
            if let Some(change) = renamed.change {
                // The step holds no file: it keeps the rename's place in the stack.
                let stack = steps_of(&kept);
                let step = steps::record(&root, &kept, &stack, RENAMED, &touched)?;
                steps::note(&stack, step, CHANGE, &format!("{} {change}", session.run_name()))?;
                renamed.step = Some(step);
            }
            keep_theirs(&root, &kept, &before, touched)?;
        }
        Ok(renamed)
    })
    .await
}

/// Takes back the latest rename this session of the game made (or the one numbered `change`,
/// when it is the latest): every file byte for byte as it was. Refused by the engine when a
/// file is no longer as the rename left it.
#[command(trust = trusted)]
pub async fn engine_project_undo(host: &Host, window: &str, change: Option<u32>) -> IdeResult<EngineProjectChange> {
    project_change(host, window, change, true).await
}

/// Makes again the rename `engine_project_undo` took back last.
#[command(trust = trusted)]
pub async fn engine_project_redo(host: &Host, window: &str, change: Option<u32>) -> IdeResult<EngineProjectChange> {
    project_change(host, window, change, false).await
}

async fn project_change(host: &Host, window: &str, change: Option<u32>, undo: bool) -> IdeResult<EngineProjectChange> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    with(host, window, move |session| {
        super::unwritable::check_folder(&root)?;
        let before = on_trial(&root, &kept);
        let changed = if undo { session.project_undo(change)? } else { session.project_redo(change)? };
        let moved = changed.moved.iter().flat_map(|one| [one.from.clone(), one.to.clone()]);
        keep_theirs(&root, &kept, &before, changed.wrote.iter().cloned().chain(moved).collect())?;
        // The undo stack's step for this rename, when it is the next there, moves with it.
        let stack = steps_of(&kept);
        let next = if undo { steps::next_undo(&stack) } else { steps::next_redo(&stack) };
        if next.kind.as_deref() == Some(RENAMED) && change_of(&stack, next.step, &session) == Some(changed.change) {
            if undo {
                steps::undo(&root, &kept, &stack)?
            } else {
                steps::redo(&root, &kept, &stack)?
            };
        }
        Ok(changed)
    })
    .await
}

/// The engine's number for the rename the step `step` holds, when this run of the engine made
/// it: another run numbers its own renames from 1 again.
pub(super) fn change_of(stack: &Path, step: u32, session: &Session) -> Option<u32> {
    let noted = steps::noted(stack, step, CHANGE)?;
    let (run, change) = noted.trim().split_once(' ')?;
    (run == session.run_name()).then(|| change.parse().ok())?
}

/// Before the undo stack moves over the rename step `next`: the engine takes the rename back
/// (`undo`) or makes it again, and the files it wrote are the person's. Answers nothing when it
/// did, or why the game did not load again after it, with the files it moved. When the rename is not this running
/// engine's to move (the game was started again since, no game runs, or the engine says the
/// change is not its next: E0470, as after its own `project.undo` by another hand), nothing is
/// changed and the words say so: the step then moves alone, and is never a wrong undo. The
/// engine says E0470 too when a file was written since the rename, so that it cannot take the
/// rename back without losing what was written: the step moves alone then as well, with the
/// engine's words, and is never stuck on top. Once the file is as the rename left it, Redo
/// (which changes nothing either, and says so) puts the step back for Undo to take.
pub(super) fn move_step(
    session: Option<&Arc<Session>>,
    root: &Path,
    kept: &Path,
    next: &EngineStepDone,
    undo: bool,
) -> IdeResult<(Option<String>, Vec<EngineProjectMoved>)> {
    let what = if undo { "taken back" } else { "made again" };
    let change = session.and_then(|session| change_of(&steps_of(kept), next.step, session));
    let (Some(session), Some(change)) = (session, change) else {
        let why = format!(
            "The rename was not {what}, and no file was changed: the game has been started again since it was made, and the engine only takes back a rename of the game as it runs now."
        );
        return Ok((Some(why), Vec::new()));
    };
    let before = on_trial(root, kept);
    let moved = if undo { session.project_undo(Some(change)) } else { session.project_redo(Some(change)) };
    match moved {
        Ok(changed) => {
            let moved = changed.moved.iter().flat_map(|one| [one.from.clone(), one.to.clone()]);
            keep_theirs(root, kept, &before, changed.wrote.iter().cloned().chain(moved).collect())?;
            Ok((changed.problem, changed.moved))
        }
        Err(refused) if refused.message.starts_with("E0470") => {
            let why = format!("The rename was not {what}, and no file was changed. {}", refused.message);
            Ok((Some(why), Vec::new()))
        }
        Err(refused) => Err(refused),
    }
}

ide_command::domain!(
    engine_project_files: engine_project_refs,
    engine_project_remove,
    engine_project_rename,
    engine_project_undo,
    engine_project_redo
);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::super::trial_files::tests::{folder, frost};
    use super::super::{
        engine_keep_value, engine_start, engine_steps, engine_stop, engine_trial_changes, engine_trial_redo,
        engine_trial_undo,
    };
    use super::*;

    fn on_trial_now(root: &Path, kept: &Path) -> Vec<String> {
        let mut paths: Vec<String> = on_trial(root, kept).into_iter().collect();
        paths.sort();
        paths
    }

    /// As a rename leaves the folder (the shapes of the engine's answer after r183): the files
    /// it rewrote and moved are the person's, and an agent's change from before stays on trial.
    #[test]
    fn what_the_engine_wrote_for_the_person_is_kept_and_what_was_on_trial_stays_there() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, kept) = (tmp.path().join("game"), tmp.path().join("kept"));
        std::fs::create_dir_all(root.join("art")).unwrap();
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nimages = [\"art/hero.png\"]\n").unwrap();
        std::fs::write(root.join("demo.toml"), "[hero]\nSprite = { image = \"art/hero.png\" }\n").unwrap();
        std::fs::write(root.join("demo.luau"), "-- the game\n").unwrap();
        std::fs::write(root.join("art/hero.png"), [1, 2, 3]).unwrap();
        ide_engine::copy_game(&root, &kept).unwrap();
        // An agent's change, on trial before the person renames the picture.
        std::fs::write(root.join("demo.luau"), "-- the game, changed\nprint(\"art/hero.png\")\n").unwrap();
        let before = on_trial(&root, &kept);
        // The rename: the picture moved, its name written over in three files, one of them the agent's.
        std::fs::rename(root.join("art/hero.png"), root.join("art/knight.png")).unwrap();
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nimages = [\"art/knight.png\"]\n").unwrap();
        std::fs::write(root.join("demo.toml"), "[hero]\nSprite = { image = \"art/knight.png\" }\n").unwrap();
        std::fs::write(root.join("demo.luau"), "-- the game, changed\nprint(\"art/knight.png\")\n").unwrap();
        let touched = ["game.toml", "demo.toml", "demo.luau", "art/hero.png", "art/knight.png"];
        keep_theirs(&root, &kept, &before, touched.iter().map(|path| (*path).to_owned()).collect()).unwrap();
        assert_eq!(on_trial_now(&root, &kept), ["demo.luau"]);
        assert!(kept.join("art/knight.png").is_file() && !kept.join("art/hero.png").exists());
        // No kept copy yet (a game never started here): nothing to do, and no error.
        keep_theirs(&root, &tmp.path().join("none"), &before, vec!["game.toml".to_owned()]).unwrap();
    }

    /// A Turn in a 3D game keeps the four numbers that changed, each with the whole turn: a
    /// scene that writes the turn in degrees still does after it, as one step that Undo takes
    /// back to the byte; a thing written in the four numbers stays in them.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_turn_kept_in_a_scene_that_writes_degrees_stays_in_degrees_and_is_one_step() {
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        let scene = "[car]\nTransform = { x = 0, y = 1.2, turn = { x = 0, y = 20, z = 12 }, sx = 1.8 }\n\n[post]\nTransform = { qy = 0.5, qw = 0.8660254 }\n";
        std::fs::write(root.join("game.toml"), "scene = \"road.toml\"\n").unwrap();
        std::fs::write(root.join("road.toml"), scene).unwrap();
        // 35 degrees about the world's up with the same roll, as the engine makes the four of it.
        let whole = [0.031_432_3, 0.299_058_5, 0.099_690_6, 0.948_492_4];
        let keep = |name: &'static str, at: usize| {
            let (host, field) = (&host, ["qx", "qy", "qz", "qw"][at]);
            let value = ide_engine::EngineValue::Number(whole[at]);
            async move {
                let (scene, part) = ("road.toml".to_owned(), "Transform".to_owned());
                engine_keep_value(host, "main", scene, name.into(), part, field.into(), value, Some(whole))
                    .await
                    .unwrap()
            }
        };
        let first = keep("car", 0).await;
        assert!(first > 0);
        for at in 1..4 {
            assert_eq!(keep("car", at).await, first, "the others of the four are that same step");
        }
        let kept = std::fs::read_to_string(root.join("road.toml")).unwrap();
        assert!(kept.contains("turn = { x = 0, y = 35, z = 12 }, sx = 1.8 }") && !kept.contains("qx"), "{kept}");
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.step), (Some("value"), first));
        assert_eq!(std::fs::read_to_string(root.join("road.toml")).unwrap(), scene, "byte for byte");
        // The thing written in the four numbers takes the one number.
        assert!(keep("post", 1).await > 0);
        let kept = std::fs::read_to_string(root.join("road.toml")).unwrap();
        assert!(kept.contains("[post]\nTransform = { qy = 0.2990585, qw = 0.8660254 }"), "{kept}");
    }

    /// Against the real engine: where a file is named, a refused removal, and a removal that
    /// is the person's own and so never on trial. The pinned engine (r183) has no
    /// project.rename, project.undo or project.redo: it says so (E0412), which is noted here,
    /// and an engine that has them plays the whole round.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_games_file_is_looked_up_removed_and_renamed_through_the_door() {
        let found = std::env::var("FROST_BIN")
            .ok()
            .map(std::path::PathBuf::from)
            .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
        let Some(frost) = found else {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        let project = "# A game.\nscene = \"demo.toml\"\nscripts = [\"main.luau\", \"spare.luau\", \"other.luau\"]\n";
        std::fs::write(root.join("game.toml"), project).unwrap();
        std::fs::write(root.join("demo.toml"), "[ground]\nTransform = { x = 0, y = 0 }\n").unwrap();
        for script in ["main.luau", "spare.luau", "other.luau"] {
            std::fs::write(root.join(script), "function step(dt)\nend\n").unwrap();
        }
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();

        let refs = engine_project_refs(&host, "main", "spare.luau".into()).await.unwrap();
        assert_eq!(refs.refs.len(), 1, "{:?}", refs.refs);
        assert_eq!((refs.refs[0].path.as_str(), refs.refs[0].line, refs.refs[0].followed), ("game.toml", 3, true));
        let refused = engine_project_remove(&host, "main", "demo.toml".into()).await.unwrap_err();
        assert!(refused.message.starts_with("E0446"), "{}", refused.message);
        assert_eq!(std::fs::read_to_string(root.join("game.toml")).unwrap(), project);

        // An agent's change is on trial; the person's removal beside it is not.
        std::fs::write(root.join("main.luau"), "function step(dt)\n    print(1)\nend\n").unwrap();
        let removed = engine_project_remove(&host, "main", "spare.luau".into()).await.unwrap();
        assert_eq!((removed.file.as_str(), removed.unlisted.as_slice()), ("spare.luau", &["scripts".to_owned()][..]));
        assert_eq!(removed.wrote.iter().map(|one| one.path.as_str()).collect::<Vec<_>>(), ["game.toml"]);
        assert!(!root.join("spare.luau").exists());
        assert_eq!(std::fs::read_to_string(root.join("game.toml")).unwrap(), project.replace("\"spare.luau\", ", ""));
        let on_trial: Vec<_> = engine_trial_changes(&host, "main").await.unwrap().into_iter().map(|c| c.path).collect();
        assert_eq!(on_trial, ["main.luau"]);

        let before = std::fs::read(root.join("game.toml")).unwrap();
        let dry =
            match engine_project_rename(&host, "main", "other.luau".into(), "extra.luau".into(), true, false).await {
                Ok(dry) => dry,
                Err(refused) if refused.message.starts_with("E0412") => {
                    let undo = engine_project_undo(&host, "main", None).await.unwrap_err();
                    let redo = engine_project_redo(&host, "main", None).await.unwrap_err();
                    assert!(undo.message.starts_with("E0412") && redo.message.starts_with("E0412"));
                    eprintln!("NOTE: this engine does not rename a game's files ({})", refused.message);
                    engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
                    return;
                }
                Err(refused) => panic!("{}", refused.message),
            };
        assert_eq!((dry.dry, dry.change, dry.rewrote.len()), (true, None, 1));
        assert_eq!(std::fs::read(root.join("game.toml")).unwrap(), before);
        let renamed =
            engine_project_rename(&host, "main", "other.luau".into(), "extra.luau".into(), false, false).await.unwrap();
        assert!(renamed.reloaded && renamed.left.is_empty(), "{renamed:?}");
        assert!(root.join("extra.luau").is_file() && !root.join("other.luau").exists());
        let on_trial: Vec<_> = engine_trial_changes(&host, "main").await.unwrap().into_iter().map(|c| c.path).collect();
        assert_eq!(on_trial, ["main.luau"], "the person's rename is not on trial");
        let undone = engine_project_undo(&host, "main", renamed.change).await.unwrap();
        assert_eq!(Some(undone.change), renamed.change);
        assert_eq!(std::fs::read(root.join("game.toml")).unwrap(), before, "byte for byte");
        assert!(root.join("other.luau").is_file());
        let redone = engine_project_redo(&host, "main", None).await.unwrap();
        assert_eq!(Some(redone.change), renamed.change);
        assert!(root.join("extra.luau").is_file());
        let on_trial: Vec<_> = engine_trial_changes(&host, "main").await.unwrap().into_iter().map(|c| c.path).collect();
        assert_eq!(on_trial, ["main.luau"]);
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// Against the real engine: a rename is one step of the undo stack. With a value step made
    /// after it, undo twice and redo twice have every file right at each point. And when the
    /// engine's own stack has moved without the editor's (its `project.undo` by another hand, a
    /// game started again), the step moves alone, changes nothing, and says why.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_rename_is_a_step_undo_takes_back_and_is_never_a_wrong_undo() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nscripts = [\"main.luau\", \"other.luau\"]\n")
            .unwrap();
        std::fs::write(root.join("demo.toml"), "[ground]\nTransform = { x = 0, y = 0 }\n").unwrap();
        for script in ["main.luau", "other.luau"] {
            std::fs::write(root.join(script), "function step(dt)\nend\n").unwrap();
        }
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost.clone())).await.unwrap();
        let stack = || async {
            let next = engine_steps(&host, "main").await.unwrap();
            (next.kind, next.undo, next.redo)
        };
        let on_trial = || async { engine_trial_changes(&host, "main").await.unwrap().len() };

        let named = folder(&root);
        let renamed =
            match engine_project_rename(&host, "main", "other.luau".into(), "extra.luau".into(), false, false).await {
                Ok(renamed) => renamed,
                Err(refused) if refused.message.starts_with("E0412") => {
                    eprintln!("NOTE: this engine does not rename a game's files ({})", refused.message);
                    engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
                    return;
                }
                Err(refused) => panic!("{}", refused.message),
            };
        let step = renamed.step.expect("a rename is a step");
        let next = engine_steps(&host, "main").await.unwrap();
        assert_eq!((next.kind.as_deref(), next.step, next.undo), (Some("renamed"), step, 1));
        assert_eq!(next.files, ["other.luau", "extra.luau", "game.toml"]);
        let renamed_files = folder(&root);
        assert!(renamed_files.contains_key("extra.luau") && !renamed_files.contains_key("other.luau"));
        // An unrelated step after it: a value set by hand.
        let x = ide_engine::EngineValue::Number(5.0);
        let value = engine_keep_value(
            &host,
            "main",
            "demo.toml".into(),
            "ground".into(),
            "Transform".into(),
            "x".into(),
            x,
            None,
        )
        .await
        .unwrap();
        assert_eq!(value, step + 1);
        let valued = folder(&root);
        assert_ne!(valued, renamed_files);

        // Undo twice: the value, then the rename, every file as it was before each.
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.step), (Some("value"), value));
        assert_eq!(folder(&root), renamed_files);
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.step, &undone.problem), (Some("renamed"), step, &None));
        assert_eq!((undone.undo, undone.redo), (0, 2));
        // The files moved, from the name each had to the name it has now: what a tab follows.
        let pairs = |moved: &[EngineProjectMoved]| {
            moved.iter().map(|one| (one.from.clone(), one.to.clone())).collect::<Vec<_>>()
        };
        assert_eq!(pairs(&undone.moved), [("extra.luau".to_owned(), "other.luau".to_owned())]);
        assert_eq!(folder(&root), named, "byte for byte");
        assert_eq!(on_trial().await, 0, "the person's rename taken back is not on trial");
        // Redo twice: the rename, then the value.
        let redone = engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!((redone.kind.as_deref(), redone.step, &redone.problem), (Some("renamed"), step, &None));
        assert_eq!(pairs(&redone.moved), [("other.luau".to_owned(), "extra.luau".to_owned())]);
        assert_eq!(folder(&root), renamed_files);
        assert_eq!(on_trial().await, 0);
        let redone = engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!((redone.kind.as_deref(), redone.undo, redone.redo), (Some("value"), 2, 0));
        assert_eq!(folder(&root), valued);

        // The window's own "Take the rename back" (the engine's command through the host) moves
        // the step with it when it is the next.
        engine_trial_undo(&host, "main").await.unwrap();
        engine_project_undo(&host, "main", renamed.change).await.unwrap();
        assert_eq!(folder(&root), named);
        assert_eq!(stack().await, (None, 0, 2));
        engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!(folder(&root), renamed_files);
        assert_eq!(stack().await, (Some("renamed".to_owned()), 1, 1));

        // Another hand takes the rename back by the engine's own command: the engine's stack
        // has moved and the editor's has not. Undo then changes no file, and says so.
        let session = host.engine.require(host.owner_window("main")).unwrap();
        let theirs = session.clone();
        tokio::task::spawn_blocking(move || theirs.project_undo(None)).await.unwrap().unwrap();
        let taken_back = folder(&root);
        assert!(taken_back.contains_key("other.luau"));
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.undo, undone.redo), (Some("renamed"), 0, 2));
        let words = undone.problem.expect("it says why nothing changed");
        assert!(words.starts_with("The rename was not taken back, and no file was changed. E0470"), "{words}");
        assert!(undone.moved.is_empty());
        assert_eq!(folder(&root), taken_back);
        // Redo is then the rename made again, as the engine holds it.
        let redone = engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!((redone.kind.as_deref(), &redone.problem), (Some("renamed"), &None));
        assert_eq!(folder(&root), renamed_files);

        // The game is started again: this engine counts its renames from 1 and holds none. A
        // rename it makes itself has the old one's number, and the old step must not take it back.
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
        engine_start(&host, "main", Some(frost)).await.unwrap();
        let session = host.engine.require(host.owner_window("main")).unwrap();
        let theirs = session.clone();
        let other = tokio::task::spawn_blocking(move || theirs.project_rename("main.luau", "first.luau", false, false))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(other.change, renamed.change, "the same number, another rename");
        let both = folder(&root);
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.step), (Some("renamed"), step));
        assert!(undone.problem.is_some_and(|words| words.contains("started again")));
        assert_eq!(folder(&root), both, "nothing was taken back");
        let redone = engine_trial_redo(&host, "main").await.unwrap();
        assert!(redone.problem.is_some_and(|words| words.contains("not made again")));
        assert_eq!(folder(&root), both);
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// Against the real engine: a file is written after a rename, so the engine cannot take
    /// the rename back without losing what was written. Undo says so in the engine's words,
    /// changes no file, and is not stuck: the step moves, what is under it can be undone, and
    /// once the file is as the rename left it the rename is taken back after all.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_rename_the_engine_refuses_to_take_back_says_why_and_never_holds_undo_up() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nscripts = [\"main.luau\"]\n").unwrap();
        std::fs::write(root.join("demo.toml"), "[ground]\nTransform = { x = 0, y = 0 }\n").unwrap();
        std::fs::write(root.join("main.luau"), "function step(dt)\nend\n").unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        // A step under the rename, to see that undo reaches it.
        let x = ide_engine::EngineValue::Number(5.0);
        let value = engine_keep_value(
            &host,
            "main",
            "demo.toml".into(),
            "ground".into(),
            "Transform".into(),
            "x".into(),
            x,
            None,
        )
        .await
        .unwrap();
        let named = folder(&root);
        let renamed =
            match engine_project_rename(&host, "main", "main.luau".into(), "play.luau".into(), false, false).await {
                Ok(renamed) => renamed,
                Err(refused) if refused.message.starts_with("E0412") => {
                    eprintln!("NOTE: this engine does not rename a game's files ({})", refused.message);
                    engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
                    return;
                }
                Err(refused) => panic!("{}", refused.message),
            };
        let step = renamed.step.unwrap();
        let as_renamed = std::fs::read(root.join("game.toml")).unwrap();
        // The project file is written since (by hand, by an agent).
        std::fs::write(root.join("game.toml"), [&b"# a note\n"[..], &as_renamed].concat()).unwrap();
        let written = folder(&root);

        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.step, undone.undo, undone.redo), (Some("renamed"), step, 1, 1));
        let words = undone.problem.expect("it says why");
        assert!(words.starts_with("The rename was not taken back, and no file was changed. E0470"), "{words}");
        assert!(words.contains("game.toml has changed since"), "{words}");
        assert!(undone.moved.is_empty());
        assert_eq!(folder(&root), written, "no file was changed");
        // Not stuck: the next undo takes the step under it.
        let under = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((under.kind.as_deref(), under.step, &under.problem), (Some("value"), value, &None));
        engine_trial_redo(&host, "main").await.unwrap();
        // Redo over the rename changes nothing either (it was never taken back) and says so.
        let redone = engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!((redone.kind.as_deref(), redone.undo, redone.redo), (Some("renamed"), 2, 0));
        assert!(redone.problem.is_some_and(|words| words.starts_with("The rename was not made again")));
        assert_eq!(folder(&root), written);
        // The file as the rename left it: now undo takes the rename back, byte for byte.
        std::fs::write(root.join("game.toml"), &as_renamed).unwrap();
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), &undone.problem, undone.moved.len()), (Some("renamed"), &None, 1));
        assert_eq!(folder(&root), named);
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }
}
