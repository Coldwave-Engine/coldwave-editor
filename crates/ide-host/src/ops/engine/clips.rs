//! The engine door's command for a game's animation clips (`[clips]` of its project file): one
//! clip written over its own line, or added as a line, which is one step of the undo stack.
//! What the engine would refuse of the clip is its refusal in its words, with nothing written.

use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::EngineClipWritten;

use super::files::{FILES, steps_of};
use super::{kept_copy, with};
use crate::Host;

/// Writes the clip `name` into the project file's `[clips]` table as `value`, a table on one
/// line (`{ frame = [12, 17], at = [0, 17], count = 6, fps = 10 }`): over the one written
/// there, or as a line after the table's last. Only that line's value changes: every comment
/// and line stays. The engine then checks the file (`game.check`): what it refuses of the
/// clip's line is said in its words and the file is put back as it was. The kept copy gets
/// the same edit, so the person's own clip is never on trial. One undoable step, of the kind
/// that holds files (undo puts the file back byte for byte); its number is 0, with nothing
/// written, when the file already writes the clip so.
#[command(trust = trusted)]
pub async fn engine_clip_write(host: &Host, window: &str, name: String, value: String) -> IdeResult<EngineClipWritten> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    with(host, window, move |session| {
        let project = &session.project;
        let file = project.strip_prefix(&root).unwrap_or(project).to_string_lossy().replace('\\', "/");
        let text = std::fs::read_to_string(project)?;
        let new = ide_engine::write_clip(&text, &name, &value).ok_or_else(|| {
            IdeError::invalid(format!(
                "{file} writes the clip {name} in a way that cannot be written over: change it there"
            ))
        })?;
        let line = ide_engine::clip_line(&new, &name);
        if new == text {
            return Ok(EngineClipWritten { step: 0, file, line });
        }
        let steps = steps_of(&kept);
        super::unwritable::check(&root, std::slice::from_ref(&file))?;
        let step = ide_engine::steps::record(&root, &kept, &steps, FILES, std::slice::from_ref(&file))?;
        // So undo and redo name it: a clip changed, not files written for nobody says what.
        ide_engine::steps::name(&steps, step, "clip")?;
        let back = |why: IdeError| {
            let _ = std::fs::write(project, &text);
            let _ = ide_engine::steps::forget(&steps, step);
            why
        };
        std::fs::write(project, &new).map_err(|e| back(e.into()))?;
        // What the engine would not load of this line is not left in the file.
        let refused = session.check().map_err(back)?.problems.into_iter().find(|problem| {
            problem.error
                && problem.file.as_deref().is_some_and(|at| std::path::Path::new(at) == project.as_path())
                && problem.line.map(|at| at + 1) == line
        });
        if let Some(problem) = refused {
            return Err(back(IdeError::invalid(problem.message)));
        }
        // Best effort: a kept copy that cannot take the edit shows it as a change on trial.
        let in_kept = kept.join(&file);
        if let Some(new) =
            std::fs::read_to_string(&in_kept).ok().and_then(|text| ide_engine::write_clip(&text, &name, &value))
        {
            let _ = std::fs::write(in_kept, new);
        }
        Ok(EngineClipWritten { step, file, line })
    })
    .await
}

ide_command::domain!(engine_clips: engine_clip_write);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::super::{engine_start, engine_steps, engine_trial_changes, engine_trial_redo, engine_trial_undo};
    use super::*;

    const GAME: &str = "# A game with clips.\nscene = \"demo.toml\"\n\n# The hero's clips.\n[clips]\nidle = { frame = [12, 17], at = [0, 0], count = 2, fps = 4 }\nrun = { frame = [12, 17], at = [0, 17], count = 6 }   # the run\n\n[window]\nsize = [320, 180]\n";

    /// Against the real engine (`FROST_BIN`, or a `frost` where the editor looks): a clip is
    /// written over its own line as one step that undo takes back byte for byte and redo makes
    /// again, never a change on trial; what the engine refuses of it leaves the file as it was.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_clip_is_written_as_one_step_that_undo_takes_back_and_a_refused_one_writes_nothing() {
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
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        let on_disk = || std::fs::read_to_string(root.join("game.toml")).unwrap();
        let write = |name: &str, value: &str| engine_clip_write(&host, "main", name.into(), value.into());

        // As it is written: nothing to write, and no step.
        let same = write("idle", "{ frame = [12, 17], at = [0, 0], count = 2, fps = 4 }").await.unwrap();
        assert_eq!((same.step, same.file.as_str(), same.line), (0, "game.toml", Some(6)));
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 0);

        // The run at 12 a second, with an event on a frame: its own line, the comment kept.
        let value =
            "{ frame = [12, 17], at = [0, 17], count = 6, fps = 12, events = [{ frame = 2, name = \"footstep\" }] }";
        let written = write("run", value).await.unwrap();
        assert!(written.step > 0);
        assert_eq!(written.line, Some(7));
        let faster = GAME.replace("{ frame = [12, 17], at = [0, 17], count = 6 }", value);
        assert_eq!(on_disk(), faster);
        assert!(faster.contains("}   # the run\n"));
        let next = engine_steps(&host, "main").await.unwrap();
        assert_eq!((next.kind.as_deref(), next.step, next.undo), (Some("files"), written.step, 1));
        assert_eq!(next.files, ["game.toml"]);
        // The person's own clip is not a change on trial.
        assert!(engine_trial_changes(&host, "main").await.unwrap().is_empty());

        // What the engine refuses is said in its words, and the file is as it was: no step.
        let refused = write("run", "{ frame = [12, 17], at = [0, 17], count = 0 }").await.unwrap_err();
        assert!(
            refused.message.contains("E0408") && refused.message.contains("clips.run.count"),
            "{}",
            refused.message
        );
        assert_eq!(on_disk(), faster);
        let ended = write("run", "{ frame = [12, 17], count = 6, end = \"done\" }").await.unwrap_err();
        assert!(ended.message.contains("this clip loops"), "{}", ended.message);
        assert_eq!(on_disk(), faster);
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 1);
        // Not a table on one line: refused before anything is written.
        assert!(write("run", "6").await.is_err());
        assert_eq!(on_disk(), faster);

        // Undo: byte for byte as it was, nothing on trial. Redo: written again.
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.step), (Some("files"), written.step));
        assert_eq!(std::fs::read(root.join("game.toml")).unwrap(), GAME.as_bytes());
        assert!(engine_trial_changes(&host, "main").await.unwrap().is_empty());
        engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!(on_disk(), faster);

        // A new clip is a line after the table's last, and the engine loads the file.
        let added = write("land", "{ frame = [12, 17], at = [0, 51], count = 2, loop = false, end = \"landed\" }")
            .await
            .unwrap();
        assert_eq!(added.line, Some(8));
        assert!(on_disk().contains("# the run\nland = { frame = [12, 17], at = [0, 51], count = 2, loop = false, end = \"landed\" }\n\n[window]"));
        assert!(engine_trial_changes(&host, "main").await.unwrap().is_empty());
        let check = super::super::engine_check(&host, "main", None).await.unwrap();
        assert_eq!(check.errors, 0, "{:?}", check.problems);
        super::super::engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }
}
