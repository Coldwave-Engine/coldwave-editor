//! The engine door's commands for the numbers a game is tuned by (`[tuning]` of its project
//! file): each read with what it is now, what the file writes and where it was set; one set
//! while the game runs, in the game alone (`tuning.set`); and the running game's numbers
//! written into the project file, which is one step of the undo stack.

use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::{EngineTuning, EngineTuningSet, EngineTuningWritten, EngineTuningWrote};

use super::files::{FILES, steps_of};
use super::{kept_copy, with};
use crate::Host;

/// Every number the game is tuned by: its value in the running game, the value the project
/// file writes now and its line there, and the step it was last set at while running, when
/// the engine's history says so.
#[command(trust = always)]
pub async fn engine_tuning(host: &Host, window: &str) -> IdeResult<Vec<EngineTuning>> {
    with(host, window, |session| session.tuning()).await
}

/// Sets the number `name` in the running game: what a script reads from now on. No file is
/// written. A value outside what the project file allows, or a name the game has not, is the
/// engine's refusal in its words, with nothing changed.
#[command(trust = trusted)]
pub async fn engine_tuning_set(host: &Host, window: &str, name: String, value: f64) -> IdeResult<EngineTuningSet> {
    with(host, window, move |session| session.tuning_set(&name, value)).await
}

/// Writes the running game's numbers into the project file's `[tuning]` table: every one that
/// differs from what the file writes, or only those of `names`. Only the numbers' own
/// characters change (a number the table does not write is a line at its end): every comment
/// and line stays. The kept copy gets the same edit, so the person's own numbers are never on
/// trial. One undoable step, of the kind that holds files (undo puts the file back byte for
/// byte); its number is 0, with nothing written, when the file already writes them all.
#[command(trust = trusted)]
pub async fn engine_tuning_write(
    host: &Host,
    window: &str,
    names: Option<Vec<String>>,
) -> IdeResult<EngineTuningWritten> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    with(host, window, move |session| {
        let project = &session.project;
        let file = project.strip_prefix(&root).unwrap_or(project).to_string_lossy().replace('\\', "/");
        let numbers = session.tuning()?;
        if let Some(unknown) = names.iter().flatten().find(|name| !numbers.iter().any(|one| &one.name == *name)) {
            return Err(IdeError::invalid(format!("This game has no number named {unknown} to tune")));
        }
        let asked = |one: &&EngineTuning| names.as_ref().is_none_or(|names| names.contains(&one.name));
        let wanted: Vec<&EngineTuning> =
            numbers.iter().filter(asked).filter(|one| one.file != Some(one.value)).collect();
        if wanted.is_empty() {
            return Ok(EngineTuningWritten { step: 0, file, wrote: Vec::new() });
        }
        let values: Vec<(String, f64)> = wanted.iter().map(|one| (one.name.clone(), one.value)).collect();
        let text = std::fs::read_to_string(project)?;
        let new = ide_engine::write_tuning(&text, &values).ok_or_else(|| {
            IdeError::invalid(format!(
                "{file} writes its numbers in a way that cannot be written over: change them there"
            ))
        })?;
        let steps = steps_of(&kept);
        super::unwritable::check(&root, std::slice::from_ref(&file))?;
        let step = ide_engine::steps::record(&root, &kept, &steps, FILES, std::slice::from_ref(&file))?;
        ide_engine::steps::name(&steps, step, "tuning")?;
        if let Err(e) = std::fs::write(project, &new) {
            let _ = ide_engine::steps::forget(&steps, step);
            return Err(e.into());
        }
        // Best effort: a kept copy that cannot take the edit shows it as a change on trial.
        let in_kept = kept.join(&file);
        if let Some(new) =
            std::fs::read_to_string(&in_kept).ok().and_then(|text| ide_engine::write_tuning(&text, &values))
        {
            let _ = std::fs::write(in_kept, new);
        }
        let lines = ide_engine::tuning_written(&new);
        let wrote = wanted
            .iter()
            .map(|one| EngineTuningWrote {
                name: one.name.clone(),
                was: one.file,
                now: one.value,
                line: lines.iter().find(|line| line.name == one.name).and_then(|line| line.line),
            })
            .collect();
        Ok(EngineTuningWritten { step, file, wrote })
    })
    .await
}

ide_command::domain!(engine_tuning: engine_tuning, engine_tuning_set, engine_tuning_write);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::super::{engine_start, engine_steps, engine_trial_changes, engine_trial_redo, engine_trial_undo};
    use super::*;

    const GAME: &str = "# A game to tune.\nscene = \"demo.toml\"\nscripts = [\"reads.luau\"]\n\n# The numbers the game is tuned by.\n[tuning]\njump = { value = 280, min = 100, max = 500, step = 20 } # how high\ngravity = 900   # down\n\n[window]\nsize = [320, 180]\n";

    /// Against the real engine (`FROST_BIN`, or a `frost` where the editor looks): numbers set
    /// while the game runs are in no file until "Write it", which is one step that undo takes
    /// back byte for byte and redo makes again, and which is never a change on trial.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn numbers_set_while_running_are_written_as_one_step_that_undo_takes_back_to_the_byte() {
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
        std::fs::write(root.join("game.toml"), GAME).unwrap();
        std::fs::write(root.join("demo.toml"), "[ground]\nTransform = { x = 0, y = 0 }\n").unwrap();
        std::fs::write(root.join("reads.luau"), "function step(dt)\n    state.jump = tuning.jump\nend\n").unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        let of = |list: &[EngineTuning], name: &str| list.iter().find(|one| one.name == name).unwrap().clone();

        // Nothing set: nothing to write, and no step.
        let written = engine_tuning_write(&host, "main", None).await.unwrap();
        assert_eq!((written.step, written.file.as_str(), written.wrote.len()), (0, "game.toml", 0));
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 0);

        // Set while it runs: live, and the file is as it was.
        super::super::engine_step(&host, "main", 3).await.unwrap();
        let set = engine_tuning_set(&host, "main", "jump".into(), 320.0).await.unwrap();
        assert_eq!((set.value, set.step), (320.0, 3));
        engine_tuning_set(&host, "main", "gravity".into(), 950.5).await.unwrap();
        assert!(
            engine_tuning_set(&host, "main", "jump".into(), 9999.0).await.unwrap_err().message.starts_with("E0435")
        );
        let read = engine_tuning(&host, "main").await.unwrap();
        let jump = of(&read, "jump");
        assert_eq!((jump.value, jump.file, jump.line, jump.set_at), (320.0, Some(280.0), Some(7), Some(3)));
        assert_eq!(of(&read, "gravity").line, Some(8));
        assert_eq!(std::fs::read_to_string(root.join("game.toml")).unwrap(), GAME);

        // A name the game has not is refused; one number written alone leaves the other.
        assert!(engine_tuning_write(&host, "main", Some(vec!["nope".into()])).await.is_err());
        let written = engine_tuning_write(&host, "main", Some(vec!["gravity".into()])).await.unwrap();
        assert_eq!(written.wrote.len(), 1);
        let one = GAME.replace("gravity = 900   # down", "gravity = 950.5   # down");
        assert_eq!(std::fs::read_to_string(root.join("game.toml")).unwrap(), one);
        engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!(std::fs::read_to_string(root.join("game.toml")).unwrap(), GAME);

        // Write it: both numbers, every comment and line as written, in one step.
        let written = engine_tuning_write(&host, "main", None).await.unwrap();
        assert!(written.step > 0);
        let wrote: Vec<_> = written.wrote.iter().map(|one| (one.name.as_str(), one.was, one.now, one.line)).collect();
        assert_eq!(wrote, [("gravity", Some(900.0), 950.5, Some(8)), ("jump", Some(280.0), 320.0, Some(7))]);
        let both = one.replace("value = 280,", "value = 320,");
        assert_eq!(std::fs::read_to_string(root.join("game.toml")).unwrap(), both);
        let next = engine_steps(&host, "main").await.unwrap();
        assert_eq!((next.kind.as_deref(), next.step, next.undo), (Some("files"), written.step, 1));
        assert_eq!(next.files, ["game.toml"]);
        // The person's own numbers are not a change on trial, and the file reads as the game does.
        assert!(engine_trial_changes(&host, "main").await.unwrap().is_empty());
        let read = engine_tuning(&host, "main").await.unwrap();
        assert_eq!((of(&read, "jump").file, of(&read, "gravity").file), (Some(320.0), Some(950.5)));
        // Written as it stands: nothing more to write, no second step.
        assert_eq!(engine_tuning_write(&host, "main", None).await.unwrap().step, 0);
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 1);

        // Undo: the file byte for byte as it was, nothing on trial; the running game keeps its numbers.
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.step), (Some("files"), written.step));
        // And it stands where it stood: the engine was not made to load the saved file again.
        let at = || async { super::super::engine_info(&host, "main").await.unwrap().step };
        assert_eq!((undone.live, at().await), (true, 3));
        assert_eq!(std::fs::read(root.join("game.toml")).unwrap(), GAME.as_bytes());
        assert!(engine_trial_changes(&host, "main").await.unwrap().is_empty());
        let read = engine_tuning(&host, "main").await.unwrap();
        assert_eq!((of(&read, "jump").value, of(&read, "jump").file), (320.0, Some(280.0)));
        // Redo: written again.
        let redone = engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!(std::fs::read_to_string(root.join("game.toml")).unwrap(), both);
        assert_eq!((redone.live, at().await), (true, 3));
        // A person's change beside the numbers: the whole file goes back, and the game loads it.
        std::fs::write(root.join("game.toml"), both.replace("[320, 180]", "[640, 360]")).unwrap();
        assert!(!engine_trial_undo(&host, "main").await.unwrap().live);
        assert_eq!(std::fs::read(root.join("game.toml")).unwrap(), GAME.as_bytes());
        super::super::engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }
}
