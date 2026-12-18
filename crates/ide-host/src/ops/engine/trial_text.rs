//! The engine door's reads of a change on trial as text: one file's kept text and its text
//! on disk with how many lines differ, and those counts for every file on trial. The kept
//! text is the kept copy's (`kept_copy`: the game as the person last kept it).

use std::path::Path;

use ide_command::command;
use ide_core::IdeResult;
use ide_engine::{EngineTrialCount, EngineTrialText};

use super::kept_copy;
use crate::Host;

/// The file `path` (absolute, or relative to the game's folder) of the change on trial: the
/// kept text (`before`) and the text on disk (`after`), a side being none where the file is
/// not there, and how many lines were put in and taken out. A file that is not text (a
/// picture, a sound) or is too long has no text and no counts. An error for a file that does
/// not differ from the kept one.
#[command(trust = always)]
pub async fn engine_trial_text(host: &Host, window: &str, path: String) -> IdeResult<EngineTrialText> {
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || {
        let inside =
            Path::new(&path).strip_prefix(&root).unwrap_or(Path::new(&path)).to_string_lossy().replace('\\', "/");
        ide_engine::trial_text(&root, &kept, &inside)
    })
    .await
}

/// Every file of the change on trial with how many lines it differs by ("+N −M"), in path
/// order; none for a file that is not text. Empty when nothing is on trial.
#[command(trust = always)]
pub async fn engine_trial_counts(host: &Host, window: &str) -> IdeResult<Vec<EngineTrialCount>> {
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || Ok(if kept.is_dir() { ide_engine::trial_counts(&root, &kept) } else { Vec::new() })).await
}

ide_command::domain!(engine_trial_text: engine_trial_text, engine_trial_counts);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::super::{engine_start, engine_stop, engine_trial_changes, engine_trial_keep};
    use super::*;
    use ide_engine::EngineTrialKind;

    /// Against the real engine: starting the game keeps a copy of it, and a script changed
    /// since is read before and after from that copy, until the change is kept.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_file_changed_on_trial_is_read_as_its_kept_text_and_its_text_now() {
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
        // Before the game ever started here there is no kept copy: nothing is on trial.
        assert!(engine_trial_counts(&host, "main").await.unwrap().is_empty());
        let script = "function step(dt)\n    state.n = (state.n or 0) + 1\nend\n";
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nscripts = [\"count.luau\"]\n").unwrap();
        std::fs::write(root.join("demo.toml"), "[ground]\nTransform = { x = 0, y = 0 }\n").unwrap();
        std::fs::write(root.join("count.luau"), script).unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        assert!(engine_trial_counts(&host, "main").await.unwrap().is_empty());
        assert!(engine_trial_text(&host, "main", "count.luau".into()).await.is_err());

        // An agent's edit: two lines in for one out, and a new file.
        let edited = "function step(dt)\n    local by = 2\n    state.n = (state.n or 0) + by\nend\n";
        std::fs::write(root.join("count.luau"), edited).unwrap();
        std::fs::write(root.join("notes.txt"), "one\ntwo\n").unwrap();
        let on_trial: Vec<_> = engine_trial_changes(&host, "main").await.unwrap().into_iter().map(|c| c.path).collect();
        assert_eq!(on_trial, ["count.luau", "notes.txt"]);
        // By its path in the game's folder, or its whole path.
        let whole = root.join("count.luau").to_string_lossy().into_owned();
        for path in ["count.luau".to_owned(), whole] {
            let text = engine_trial_text(&host, "main", path).await.unwrap();
            assert_eq!((text.path.as_str(), text.kind, text.text), ("count.luau", EngineTrialKind::Changed, true));
            assert_eq!((text.before.as_deref(), text.after.as_deref()), (Some(script), Some(edited)));
            assert_eq!((text.added, text.removed), (Some(2), Some(1)));
        }
        let new = engine_trial_text(&host, "main", "notes.txt".into()).await.unwrap();
        assert_eq!((new.kind, new.before, new.added, new.removed), (EngineTrialKind::Added, None, Some(2), Some(0)));
        let counts = engine_trial_counts(&host, "main").await.unwrap();
        let said: Vec<_> = counts.iter().map(|one| (one.path.as_str(), one.added, one.removed)).collect();
        assert_eq!(said, [("count.luau", Some(2), Some(1)), ("notes.txt", Some(2), Some(0))]);

        // Kept: the kept text is the text now, and the file is no longer on trial.
        engine_trial_keep(&host, "main", Some(vec!["count.luau".into()])).await.unwrap();
        assert!(engine_trial_text(&host, "main", "count.luau".into()).await.is_err());
        assert_eq!(engine_trial_counts(&host, "main").await.unwrap().len(), 1);
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }
}
