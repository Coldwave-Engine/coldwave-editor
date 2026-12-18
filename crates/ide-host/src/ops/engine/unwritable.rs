//! A game in a folder that cannot be written (a copy made read-only, a disk that is): it opens
//! and plays like any game, and every command that would write one of its files says so in
//! words before it notes a step or asks the engine, so nothing is half done and nothing is
//! silently dropped. The words begin "Not written:", which the window knows them by.

use std::path::Path;

use ide_command::command;
use ide_core::error::ErrorKind;
use ide_core::{IdeError, IdeResult};

use crate::Host;

/// How every refusal of a write begins.
pub const NOT_WRITTEN: &str = "Not written:";

/// Whether the system lets this process write `path` (a file's bytes, or a folder's list of files).
fn writes(path: &Path) -> bool {
    #[cfg(unix)]
    {
        rustix::fs::access(path, rustix::fs::Access::WRITE_OK).is_ok()
    }
    #[cfg(not(unix))]
    {
        std::fs::metadata(path).is_ok_and(|meta| !meta.permissions().readonly())
    }
}

/// The folder of the game itself: whether files can be made, renamed and removed in it.
pub(super) fn folder_writes(root: &Path) -> bool {
    writes(root)
}

/// The refusal: of the folder, or of one file in a folder that could otherwise be written.
fn refused(file: Option<&str>) -> IdeError {
    let what = file.unwrap_or("the folder");
    IdeError::new(ErrorKind::PermissionDenied, format!("{NOT_WRITTEN} {what} cannot be written."))
}

/// Refuses in words when one of `files` (relative to the game's folder) cannot be written: a
/// file that is there must let itself be written, one that is not must be in a folder that
/// lets files be made. With no files, the game's folder itself is asked.
pub(super) fn check<S: AsRef<str>>(root: &Path, files: &[S]) -> IdeResult<()> {
    if files.is_empty() && !folder_writes(root) {
        return Err(refused(None));
    }
    for file in files {
        let path = root.join(file.as_ref());
        if path.exists() {
            if !writes(&path) {
                return Err(refused(folder_writes(root).then_some(file.as_ref())));
            }
        } else if let Some(folder) = path.ancestors().skip(1).find(|folder| folder.exists())
            && !writes(folder)
        {
            return Err(refused(None));
        }
    }
    Ok(())
}

/// A Keep (and taking one back) writes the editor's kept copy alone. A game copied from a
/// folder that cannot be written has read-only files in that copy too: refused in words.
pub(super) fn check_kept<S: AsRef<str>>(kept: &Path, files: &[S]) -> IdeResult<()> {
    let locked = files.iter().any(|file| {
        let path = kept.join(file.as_ref());
        path.exists() && !writes(&path)
    });
    if locked {
        let why = "the kept copy cannot be written, as the folder it was made from could not be.";
        return Err(IdeError::new(ErrorKind::PermissionDenied, format!("{NOT_WRITTEN} {why}")));
    }
    Ok(())
}

/// For a command the engine carries out in the game's folder (a file added, renamed, removed,
/// a run accepted): the folder and the project file must let themselves be written.
pub(super) fn check_folder(root: &Path) -> IdeResult<()> {
    check::<&str>(root, &[])?;
    let project = ide_engine::project_file(root);
    let name = project.as_deref().and_then(Path::file_name).map(|name| name.to_string_lossy().into_owned());
    check(root, name.as_slice())
}

/// Whether the game's folder can be written: said once when a game opens, so that nobody
/// finds out by a change that did not stay.
#[command(trust = always)]
pub async fn engine_folder_writes(host: &Host, window: &str) -> IdeResult<bool> {
    let root = host.project(window)?.root.clone();
    host.blocking(move || Ok(check_folder(&root).is_ok())).await
}

ide_command::domain!(engine_unwritable: engine_folder_writes);

#[cfg(all(test, unix))]
pub(super) mod tests {
    use super::super::clips::engine_clip_write;
    use super::super::files::{engine_add, engine_files_step, steps_of};
    use super::super::project_files::{engine_project_remove, engine_project_rename};
    use super::super::tests::{open, set_frost};
    use super::super::trial_files::tests::frost;
    use super::super::trial_files::{
        engine_trial_discard_change, engine_trial_discard_files, engine_trial_keep_change, engine_trial_keep_files,
    };
    use super::super::tuning::{engine_tuning_set, engine_tuning_write};
    use super::super::{
        engine_keep_value, engine_start, engine_steps, engine_stop, engine_test, engine_trial_changes,
        engine_trial_discard, engine_trial_undo, kept_copy,
    };
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// Takes the right to write from a folder and every file in it (`chmod -R a-w`), or gives it back.
    pub(in super::super) fn lock(root: &Path, locked: bool) {
        let set =
            |path: &Path, mode: u32| std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
        if !locked {
            set(root, 0o755);
        }
        for entry in std::fs::read_dir(root).unwrap().flatten() {
            if entry.path().is_dir() {
                lock(&entry.path(), locked);
            } else {
                set(&entry.path(), if locked { 0o444 } else { 0o644 });
            }
        }
        if locked {
            set(root, 0o555);
        }
    }

    /// On the real filesystem: a game whose folder cannot be written. It is said so when asked,
    /// and each write is refused in words, with every file as it was and no step left behind.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_folder_that_cannot_be_written_refuses_every_write_in_words() {
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
        let scene = "[banner]\nTransform = { x = 240, y = 0 }\n";
        std::fs::write(root.join("demo.toml"), scene).unwrap();
        std::fs::write(root.join("main.luau"), "-- kept\n").unwrap();
        // The game as it was started: a kept copy, and an agent's change on trial since.
        let kept = kept_copy(&host, &root);
        ide_engine::copy_game(&root, &kept).unwrap();
        std::fs::write(root.join("main.luau"), "-- on trial\n").unwrap();
        std::fs::write(root.join("new.luau"), "-- added\n").unwrap();
        assert!(engine_folder_writes(&host, "main").await.unwrap());

        lock(&root, true);
        let on_disk = || {
            ["game.toml", "demo.toml", "main.luau", "new.luau"]
                .map(|file| std::fs::read_to_string(root.join(file)).ok())
        };
        let was = on_disk();
        assert!(!engine_folder_writes(&host, "main").await.unwrap());
        let refused = |e: IdeError| {
            assert_eq!(e.message, "Not written: the folder cannot be written.");
            assert_eq!(e.kind, ErrorKind::PermissionDenied);
        };

        // A value set in the Inspector (the banner's x, 240 to 247).
        let x = ide_engine::EngineValue::Number(247.0);
        let (file, thing) = ("demo.toml".to_owned(), "banner".to_owned());
        refused(
            engine_keep_value(&host, "main", file, thing, "Transform".into(), "x".into(), x, None).await.unwrap_err(),
        );
        // Files the editor is about to write, one file put back, the whole change put back.
        refused(engine_files_step(&host, "main", vec!["game.toml".into(), "art/new.png".into()]).await.unwrap_err());
        refused(engine_trial_discard_files(&host, "main", vec!["main.luau".into()]).await.unwrap_err());
        refused(engine_trial_discard_files(&host, "main", vec!["new.luau".into()]).await.unwrap_err());
        refused(engine_trial_discard(&host, "main").await.unwrap_err());
        assert_eq!(on_disk(), was, "no file was changed");
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 0, "no step was left behind");
        assert_eq!(engine_trial_changes(&host, "main").await.unwrap().len(), 2, "the change is still on trial");

        // A step from before the folder was locked is not undone into it either.
        lock(&root, false);
        engine_files_step(&host, "main", vec!["main.luau".into()]).await.unwrap();
        std::fs::write(root.join("main.luau"), "-- written since\n").unwrap();
        lock(&root, true);
        refused(engine_trial_undo(&host, "main").await.unwrap_err());
        assert_eq!(std::fs::read_to_string(root.join("main.luau")).unwrap(), "-- written since\n");
        assert_eq!(ide_engine::steps::counts(&steps_of(&kept)), (1, 0), "the step is still there to undo");
        // Writable again, everything works as before.
        lock(&root, false);
        assert_eq!(engine_trial_undo(&host, "main").await.unwrap().kind.as_deref(), Some("files"));
        assert_eq!(std::fs::read_to_string(root.join("main.luau")).unwrap(), "-- on trial\n");
        let x = ide_engine::EngineValue::Number(247.0);
        let step = engine_keep_value(
            &host,
            "main",
            "demo.toml".into(),
            "banner".into(),
            "Transform".into(),
            "x".into(),
            x,
            None,
        )
        .await
        .unwrap();
        assert!(step > 0);
        assert!(std::fs::read_to_string(root.join("demo.toml")).unwrap().contains("x = 247"));
    }

    const GAME: &str = "scene = \"demo.toml\"\nscripts = [\"main.luau\"]\n\n[tuning]\njump = { value = 280, min = 100, max = 500, step = 20 }\n\n[clips]\nidle = { frame = [12, 17], at = [0, 0], count = 2, fps = 4 }\n";

    /// Against the real engine: a game whose folder cannot be written starts and steps like any
    /// game, and what the engine itself would write there (tuning's Write it, a clip, a rename,
    /// a Remove, a file added, an Accept) is refused in the same words before the engine is
    /// asked, as is one change of a script put back or kept. One file that is read-only in a folder that is not is named.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_engine_runs_a_game_it_cannot_write_and_each_write_through_it_is_refused_in_words() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        std::fs::write(root.join("game.toml"), GAME).unwrap();
        std::fs::write(root.join("demo.toml"), "[banner]\nTransform = { x = 240, y = 0 }\n").unwrap();
        std::fs::write(root.join("main.luau"), "function step(dt)\nend\n").unwrap();
        lock(&root, true);
        let files = ["game.toml", "demo.toml", "main.luau"];
        let on_disk = || files.map(|file| std::fs::read_to_string(root.join(file)).unwrap());
        let was = on_disk();
        let tool = frost.to_string_lossy().into_owned();
        set_frost(&host, &tool);
        engine_start(&host, "main", Some(tool.clone())).await.unwrap();
        super::super::engine_step(&host, "main", 3).await.unwrap();
        assert!(!engine_folder_writes(&host, "main").await.unwrap());
        let refused = |e: IdeError| assert_eq!(e.message, "Not written: the folder cannot be written.");

        // The Inspector's value: live in the game, refused for the file.
        let x = ide_engine::EngineValue::Number(247.0);
        let (file, thing) = ("demo.toml".to_owned(), "banner".to_owned());
        refused(
            engine_keep_value(&host, "main", file, thing, "Transform".into(), "x".into(), x, None).await.unwrap_err(),
        );
        // Tuning's Write it, with a number set while it runs.
        engine_tuning_set(&host, "main", "jump".into(), 320.0).await.unwrap();
        refused(engine_tuning_write(&host, "main", None).await.unwrap_err());
        // A clip at another speed.
        let clip = "{ frame = [12, 17], at = [0, 0], count = 2, fps = 8 }";
        refused(engine_clip_write(&host, "main", "idle".into(), clip.into()).await.unwrap_err());
        // A rename (asking what it would do is still answered), a Remove, a file added, an Accept.
        let rename = |dry| engine_project_rename(&host, "main", "main.luau".into(), "play.luau".into(), dry, false);
        refused(rename(false).await.unwrap_err());
        match rename(true).await {
            Ok(would) => assert_eq!(would.step, None),
            Err(e) => assert!(e.message.starts_with("E0412"), "{}", e.message),
        }
        refused(engine_project_remove(&host, "main", "main.luau".into()).await.unwrap_err());
        refused(engine_add(&host, "main", ide_engine::Adding::Script, "wind".into(), None, None).await.unwrap_err());
        refused(engine_test(&host, "main", Some(tool), Some("game.toml".into()), None).await.unwrap_err());
        assert_eq!(on_disk(), was, "no file was changed");
        assert!(!root.join(".frost/accepted").exists() && !root.join("wind.luau").exists());
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 0, "no step was left behind");

        // A change on trial (written while the folder could be): one change of it is not put
        // back into a folder that cannot be written.
        lock(&root, false);
        std::fs::write(root.join("main.luau"), "function step(dt)\n    local a = 1\nend\n").unwrap();
        lock(&root, true);
        let place = ide_engine::EngineTrialPlace { at: 2, added: 1, was: 2, removed: 0 };
        refused(engine_trial_discard_change(&host, "main", "main.luau".into(), place).await.unwrap_err());
        refused(engine_trial_discard_files(&host, "main", vec!["main.luau".into()]).await.unwrap_err());
        assert_eq!(engine_trial_changes(&host, "main").await.unwrap().len(), 1);
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 0);
        // The kept copy was made from the locked folder, read-only as it: a Keep says so too.
        let kept_refused = |e: IdeError| {
            let words = "Not written: the kept copy cannot be written, as the folder it was made from could not be.";
            assert_eq!(e.message, words);
        };
        kept_refused(engine_trial_keep_change(&host, "main", "main.luau".into(), place).await.unwrap_err());
        kept_refused(engine_trial_keep_files(&host, "main", vec!["main.luau".into()]).await.unwrap_err());
        kept_refused(super::super::engine_trial_keep(&host, "main", None).await.unwrap_err());
        assert_eq!(engine_trial_changes(&host, "main").await.unwrap().len(), 1);
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 0);

        // One read-only file in a folder that can be written is named.
        lock(&root, false);
        std::fs::set_permissions(root.join("demo.toml"), std::fs::Permissions::from_mode(0o444)).unwrap();
        let x = ide_engine::EngineValue::Number(247.0);
        let (file, thing) = ("demo.toml".to_owned(), "banner".to_owned());
        let e =
            engine_keep_value(&host, "main", file, thing, "Transform".into(), "x".into(), x, None).await.unwrap_err();
        assert_eq!(e.message, "Not written: demo.toml cannot be written.");
        assert!(engine_folder_writes(&host, "main").await.unwrap());
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }
}
