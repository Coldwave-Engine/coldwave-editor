//! The engine door's decisions on a change on trial one file at a time: files put back from
//! the kept copy ("Not this one") and files kept, while the rest stay on trial. Each is one
//! step of the undo stack, of the kinds a whole trial's decisions have (`putBack`, `kept`), so
//! undo puts the files on trial again as they were, byte for byte, and redo decides again.
//!
//! These are the person's decisions. A file the person saves in the editor is kept by
//! `engine_trial_keep` with its path, which is no step: saving is not a decision to undo.

use std::path::Path;

use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::{EngineTrialChange, EngineTrialDecided, EngineTrialPlace};

use super::files::steps_of;
use super::kept_copy;
use crate::Host;

/// The files of `paths` (absolute, or relative to the game's folder) that are on trial now.
fn on_trial(root: &Path, kept: &Path, paths: &[String]) -> Vec<EngineTrialChange> {
    if !kept.is_dir() {
        return Vec::new();
    }
    let inside: Vec<String> = paths
        .iter()
        .map(|path| Path::new(path).strip_prefix(root).unwrap_or(Path::new(path)).to_string_lossy().replace('\\', "/"))
        .collect();
    ide_engine::trial_changes(root, kept).into_iter().filter(|change| inside.contains(&change.path)).collect()
}

/// Notes `files` in a step of `kind`, then decides them with `act`; a decision that fails
/// leaves no step behind.
fn decided(
    root: &Path,
    kept: &Path,
    kind: &str,
    files: Vec<EngineTrialChange>,
    act: impl FnOnce(&[String]) -> IdeResult<()>,
) -> IdeResult<EngineTrialDecided> {
    if files.is_empty() {
        return Ok(EngineTrialDecided { step: 0, files });
    }
    let paths: Vec<String> = files.iter().map(|change| change.path.clone()).collect();
    // Keeping moves the kept copy alone; anything else writes the game's folder.
    if kind == ide_engine::steps::KEPT {
        super::unwritable::check_kept(kept, &paths)?;
    } else {
        super::unwritable::check(root, &paths)?;
    }
    let steps = steps_of(kept);
    let step = ide_engine::steps::record(root, kept, &steps, kind, &paths)?;
    if let Err(e) = act(&paths) {
        let _ = ide_engine::steps::forget(&steps, step);
        return Err(e);
    }
    Ok(EngineTrialDecided { step, files })
}

/// Puts back only the files of `paths` from the kept game: a changed file gets its kept
/// bytes, an added one is removed, a removed one comes back. What else is on trial stays on
/// trial, and a comparison being shown goes on. One undoable step (`putBack`): undone, those
/// files are on disk and on trial again as they were. A path that is not on trial is left
/// alone; with none on trial nothing is done and the step is 0. The running game takes the
/// files as it takes any save.
#[command(trust = trusted)]
pub async fn engine_trial_discard_files(
    host: &Host,
    window: &str,
    paths: Vec<String>,
) -> IdeResult<EngineTrialDecided> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || {
        let files = on_trial(&root, &kept, &paths);
        decided(&root, &kept, "putBack", files, |paths| ide_engine::trial_put_back_files(&root, &kept, paths).map(drop))
    })
    .await
}

/// Keeps only the files of `paths` as the game: the kept copy takes each as it is on disk,
/// and the rest stay on trial. One undoable step (`kept`): undone, the kept copy is as it was
/// and those files are on trial again; what is on disk is never touched by it.
#[command(trust = trusted)]
pub async fn engine_trial_keep_files(host: &Host, window: &str, paths: Vec<String>) -> IdeResult<EngineTrialDecided> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || {
        let files = on_trial(&root, &kept, &paths);
        decided(&root, &kept, ide_engine::steps::KEPT, files, |paths| ide_engine::trial_keep(&root, &kept, Some(paths)))
    })
    .await
}

/// The note a step of one change decided keeps of where the change stood: `at added was removed`.
const PLACE: &str = "place";

/// The changes of `path` decided by themselves, in the order decided, since the file was last
/// changed in any other way the undo stack knows: the decisions a place read before them is
/// followed through. A step undone is not among them; one of the file that is no such
/// decision (the file decided whole, written by the editor) ends them.
fn decided_since(steps: &Path, path: &str) -> Vec<ide_engine::TrialDecided> {
    let mut since = Vec::new();
    let mut done: Vec<_> = ide_engine::steps::list(steps).into_iter().filter(|one| !one.undone).collect();
    done.sort_by_key(|one| one.from_top);
    for one in done {
        if !one.files.iter().any(|file| file == path) {
            continue;
        }
        let place = ide_engine::steps::noted(steps, one.step, PLACE).and_then(|noted| {
            let n: Vec<u32> = noted.split(' ').filter_map(|n| n.parse().ok()).collect();
            let [at, added, was, removed] = n[..] else { return None };
            Some(EngineTrialPlace { at, added, was, removed })
        });
        let put_back = match one.kind.as_str() {
            "putBack" => true,
            ide_engine::steps::KEPT => false,
            _ => break,
        };
        let Some(place) = place.filter(|_| one.files.len() == 1) else { break };
        since.push(ide_engine::TrialDecided { place, put_back });
    }
    since.reverse();
    since
}

/// One change of a text file on trial decided by itself (`change`: where it stood in the text
/// on disk and in the kept text when it was read, as a line diff of the two gives it), as one
/// step of `kind`. The file's other changes stay on trial and keep their names: a place read
/// before other changes of the file were decided is followed to where it stands now, and the
/// step notes where that was. Refused in words, with nothing written and no step, when the
/// place is not a change of the file as it now is, nor after those decisions.
async fn change_decided(
    host: &Host,
    window: &str,
    path: String,
    change: EngineTrialPlace,
    kind: &'static str,
) -> IdeResult<EngineTrialDecided> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || {
        let files = on_trial(&root, &kept, std::slice::from_ref(&path));
        let Some(file) = files.first().map(|file| file.path.clone()) else {
            return Err(IdeError::not_found(format!("{path} is not changed on trial")));
        };
        let steps = steps_of(&kept);
        let since = decided_since(&steps, &file);
        let mut now = change;
        let done = decided(&root, &kept, kind, files, |_| {
            now = if kind == ide_engine::steps::KEPT {
                ide_engine::trial_keep_change(&root, &kept, &file, change, &since)?
            } else {
                ide_engine::trial_put_back_change(&root, &kept, &file, change, &since)?
            };
            Ok(())
        })?;
        let EngineTrialPlace { at, added, was, removed } = now;
        // Best said: a step without it is still undone; a place read before it is then read again.
        let _ = ide_engine::steps::note(&steps, done.step, PLACE, &format!("{at} {added} {was} {removed}"));
        Ok(done)
    })
    .await
}

/// "Not this one" for one change of a file: the kept lines return in the file on disk, which
/// the running game takes as it takes any save. The last change of a file put back leaves it
/// as the kept one to the byte (an added file is removed). One undoable step (`putBack`):
/// undone, the file on disk is as it was.
#[command(trust = trusted)]
pub async fn engine_trial_discard_change(
    host: &Host,
    window: &str,
    path: String,
    change: EngineTrialPlace,
) -> IdeResult<EngineTrialDecided> {
    change_decided(host, window, path, change, "putBack").await
}

/// Keep for one change of a file: the kept copy gains the lines on disk, and nothing on disk
/// moves. One undoable step (`kept`): undone, the kept copy is as it was and the change is on
/// trial again.
#[command(trust = trusted)]
pub async fn engine_trial_keep_change(
    host: &Host,
    window: &str,
    path: String,
    change: EngineTrialPlace,
) -> IdeResult<EngineTrialDecided> {
    change_decided(host, window, path, change, ide_engine::steps::KEPT).await
}

ide_command::domain!(
    engine_trial_files: engine_trial_discard_files,
    engine_trial_keep_files,
    engine_trial_discard_change,
    engine_trial_keep_change
);

#[cfg(test)]
pub(super) mod tests {
    use super::super::listed::engine_entities;
    use super::super::tests::{open, set_frost};
    use super::super::trial_text::{engine_trial_counts, engine_trial_text};
    use super::super::{
        engine_entity, engine_reload, engine_reset, engine_start, engine_step, engine_steps, engine_stop,
        engine_trial_changes, engine_trial_discard, engine_trial_keep, engine_trial_redo, engine_trial_undo,
    };
    use super::*;
    use ide_engine::EngineTrialKind::{Added, Changed, Removed};
    use std::collections::BTreeMap;
    use std::path::PathBuf;
    use std::sync::Arc;

    const PICTURE: [u8; 6] = [0x89, b'P', b'N', b'G', 0xff, 0x00];
    const PAINTED: [u8; 7] = [0x89, b'P', b'N', b'G', 0xfe, 0x01, 0x02];

    /// Every file of a folder with its bytes.
    pub(in super::super) fn folder(root: &Path) -> BTreeMap<String, Vec<u8>> {
        fn walk(dir: &Path, prefix: &str, found: &mut BTreeMap<String, Vec<u8>>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') {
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

    async fn on_trial_now(host: &Host) -> Vec<String> {
        engine_trial_changes(host, "main").await.unwrap().into_iter().map(|change| change.path).collect()
    }

    /// A game started on the real engine (so a copy of it is kept), then changed as an agent
    /// would: a script changed, a file added, a file removed and a picture painted over.
    async fn game_on_trial(frost: PathBuf, base: &Path) -> (Arc<Host>, PathBuf) {
        let (host, root, _) = open(base);
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nscripts = [\"count.luau\"]\n").unwrap();
        std::fs::write(root.join("demo.toml"), "[ground]\nTransform = { x = 0, y = 0 }\n").unwrap();
        std::fs::write(root.join("count.luau"), "function step(dt)\n    state.n = (state.n or 0) + 1\nend\n").unwrap();
        std::fs::write(root.join("old.txt"), "to go\n").unwrap();
        std::fs::create_dir_all(root.join("art")).unwrap();
        std::fs::write(root.join("art/hero.png"), PICTURE).unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        std::fs::write(root.join("count.luau"), "function step(dt)\n    state.n = (state.n or 0) + 2\nend\n").unwrap();
        std::fs::write(root.join("notes.txt"), "new\n").unwrap();
        std::fs::remove_file(root.join("old.txt")).unwrap();
        std::fs::write(root.join("art/hero.png"), PAINTED).unwrap();
        (host, root)
    }

    pub(in super::super) fn frost() -> Option<PathBuf> {
        let found = std::env::var("FROST_BIN")
            .ok()
            .map(PathBuf::from)
            .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
        if found.is_none() {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        }
        found
    }

    /// Against the real engine: each kind of file (changed, added, removed, a picture) is put
    /// back by itself as one step; undo has it on disk and on trial again to the byte, and redo
    /// puts it back again. The other files stay on trial throughout.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_file_is_put_back_by_itself_as_a_step_that_undo_takes_back_to_the_byte() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root) = game_on_trial(frost, tmp.path()).await;
        let all = ["art/hero.png", "count.luau", "notes.txt", "old.txt"];
        assert_eq!(on_trial_now(&host).await, all);
        let on_trial_disk = folder(&root);

        // Not on trial, or not of the game: nothing is done, and there is no step.
        let none = engine_trial_discard_files(&host, "main", vec!["game.toml".into(), "../x".into()]).await.unwrap();
        assert_eq!((none.step, none.files.len()), (0, 0));
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 0);

        for (path, kind) in
            [("count.luau", Changed), ("notes.txt", Added), ("old.txt", Removed), ("art/hero.png", Changed)]
        {
            // By its whole path, as a screen has it.
            let whole = root.join(path).to_string_lossy().into_owned();
            let back = engine_trial_discard_files(&host, "main", vec![whole]).await.unwrap();
            assert!(back.step > 0, "{path}");
            assert_eq!(back.files, [EngineTrialChange { path: path.to_owned(), kind }]);
            let rest: Vec<&str> = all.iter().copied().filter(|other| *other != path).collect();
            assert_eq!(on_trial_now(&host).await, rest, "{path}: the rest stay on trial");
            let put_back = folder(&root);
            match kind {
                Added => assert!(!root.join(path).exists()),
                Removed => assert_eq!(std::fs::read(root.join(path)).unwrap(), b"to go\n"),
                Changed => assert_ne!(put_back[path], on_trial_disk[path]),
            }
            let next = engine_steps(&host, "main").await.unwrap();
            assert_eq!(
                (next.kind.as_deref(), next.step, next.files.as_slice()),
                (Some("putBack"), back.step, &[path.to_owned()][..])
            );

            // Undo: on disk and on trial again, every byte of the folder as it was.
            let undone = engine_trial_undo(&host, "main").await.unwrap();
            assert_eq!((undone.kind.as_deref(), undone.step), (Some("putBack"), back.step));
            assert_eq!(folder(&root), on_trial_disk, "{path}");
            assert_eq!(on_trial_now(&host).await, all);
            // Redo: put back again; and undone once more for the next file.
            engine_trial_redo(&host, "main").await.unwrap();
            assert_eq!(folder(&root), put_back, "{path}");
            assert_eq!(on_trial_now(&host).await, rest);
            engine_trial_undo(&host, "main").await.unwrap();
            assert_eq!(folder(&root), on_trial_disk);
        }
        assert_eq!(std::fs::read(root.join("art/hero.png")).unwrap(), PAINTED);

        // Several at once are one step.
        let back =
            engine_trial_discard_files(&host, "main", vec!["notes.txt".into(), "art/hero.png".into()]).await.unwrap();
        assert_eq!(back.files.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["art/hero.png", "notes.txt"]);
        assert_eq!(std::fs::read(root.join("art/hero.png")).unwrap(), PICTURE);
        assert_eq!(on_trial_now(&host).await, ["count.luau", "old.txt"]);
        engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!(folder(&root), on_trial_disk);
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// Against the real engine: a file kept by itself is one step; undo has it on trial again
    /// with the kept copy as it was, and never touches what is on disk. A file the person saves
    /// (kept by `engine_trial_keep` with its path) is still no step.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_file_is_kept_by_itself_as_a_step_that_undo_puts_on_trial_again() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root) = game_on_trial(frost, tmp.path()).await;
        let kept = kept_copy(&host, &root);
        let all = ["art/hero.png", "count.luau", "notes.txt", "old.txt"];
        let (disk, kept_before) = (folder(&root), folder(&kept));

        for (path, kind) in
            [("count.luau", Changed), ("notes.txt", Added), ("old.txt", Removed), ("art/hero.png", Changed)]
        {
            let done = engine_trial_keep_files(&host, "main", vec![path.into()]).await.unwrap();
            assert!(done.step > 0, "{path}");
            assert_eq!(done.files, [EngineTrialChange { path: path.to_owned(), kind }]);
            let rest: Vec<&str> = all.iter().copied().filter(|other| *other != path).collect();
            assert_eq!(on_trial_now(&host).await, rest, "{path}");
            assert_eq!(folder(&kept).get(path), disk.get(path), "the kept copy has it as it is on disk");
            let next = engine_steps(&host, "main").await.unwrap();
            assert_eq!(
                (next.kind.as_deref(), next.step, next.files.as_slice()),
                (Some("kept"), done.step, &[path.to_owned()][..])
            );

            let undone = engine_trial_undo(&host, "main").await.unwrap();
            assert_eq!((undone.kind.as_deref(), undone.step), (Some("kept"), done.step));
            assert_eq!(folder(&kept), kept_before, "{path}: the kept copy as it was");
            assert_eq!(on_trial_now(&host).await, all);
            engine_trial_redo(&host, "main").await.unwrap();
            assert_eq!(on_trial_now(&host).await, rest);
            engine_trial_undo(&host, "main").await.unwrap();
            assert_eq!(folder(&root), disk, "{path}: nothing on disk moved");
        }

        // A file edited after it was kept by itself: undo leaves the edit on disk.
        engine_trial_keep_files(&host, "main", vec!["notes.txt".into()]).await.unwrap();
        std::fs::write(root.join("notes.txt"), "new, and edited since\n").unwrap();
        engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!(std::fs::read_to_string(root.join("notes.txt")).unwrap(), "new, and edited since\n");
        assert!(!kept.join("notes.txt").exists());

        // The person's own save, kept by its path: off the trial, and no step to undo.
        let steps = engine_steps(&host, "main").await.unwrap();
        engine_trial_keep(&host, "main", Some(vec!["count.luau".into()])).await.unwrap();
        assert_eq!(on_trial_now(&host).await, ["art/hero.png", "notes.txt", "old.txt"]);
        let after = engine_steps(&host, "main").await.unwrap();
        assert_eq!((after.undo, after.step), (steps.undo, steps.step));
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// Where the thing named `box` stands in the running game.
    async fn box_at(host: &Host) -> (f64, f64) {
        let things = engine_entities(host, "main").await.unwrap();
        let id = things.iter().find(|thing| thing.name.as_deref() == Some("box")).unwrap().id.clone();
        let parts = engine_entity(host, "main", id).await.unwrap();
        let place = parts.iter().find(|part| part.component == "Transform").unwrap();
        let of = |name: &str| match place.fields.iter().find(|field| field.name == name).map(|field| &field.value) {
            Some(ide_engine::EngineValue::Number(n)) => *n,
            Some(ide_engine::EngineValue::Int(n)) => *n as f64,
            other => panic!("{name}: {other:?}"),
        };
        (of("x"), of("y"))
    }

    /// As the window does for a file the watcher says was written (`reload.ts`): a script is
    /// sent to the running game as it is on disk, a scene loads the game again from its files.
    async fn taken_as_a_save(host: &Host, root: &Path, file: &str) {
        if file.ends_with(".luau") {
            let source = std::fs::read_to_string(root.join(file)).unwrap();
            engine_reload(host, "main", file.to_owned(), source).await.unwrap();
        } else {
            engine_reset(host, "main").await.unwrap();
        }
    }

    /// Against the real engine: a scene and a script put back by themselves while the game runs
    /// reach the running game by the way any written file does (the host itself loads nothing
    /// again, for these as for a whole change put back): the thing stands where the kept scene
    /// puts it, and moves as the kept script moves it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_scene_and_a_script_put_back_are_taken_by_the_running_game() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        let script = |by: u32| {
            format!(
                "function step(dt)\n    for _, thing in each(\"Transform\", \"Rect\") do\n        set(thing, \"Transform\", \"y\", get(thing, \"Transform\", \"y\") + {by})\n    end\nend\n"
            )
        };
        let scene = |x: u32| format!("[box]\nTransform = {{ x = {x}, y = 0 }}\nRect = {{ w = 10, h = 10 }}\n");
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nscripts = [\"move.luau\"]\n").unwrap();
        std::fs::write(root.join("demo.toml"), scene(10)).unwrap();
        std::fs::write(root.join("move.luau"), script(1)).unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        engine_step(&host, "main", 1).await.unwrap();
        assert_eq!(box_at(&host).await, (10.0, 1.0));

        // An agent's change, on trial, and in the running game as the window puts it there.
        std::fs::write(root.join("demo.toml"), scene(500)).unwrap();
        std::fs::write(root.join("move.luau"), script(100)).unwrap();
        for file in ["demo.toml", "move.luau"] {
            taken_as_a_save(&host, &root, file).await;
        }
        engine_step(&host, "main", 1).await.unwrap();
        assert_eq!(box_at(&host).await, (500.0, 100.0));

        // The script alone is put back: the game has the kept script, and still the scene on trial.
        let back = engine_trial_discard_files(&host, "main", vec!["move.luau".into()]).await.unwrap();
        assert_eq!(back.files.len(), 1);
        taken_as_a_save(&host, &root, "move.luau").await;
        engine_step(&host, "main", 1).await.unwrap();
        assert_eq!(box_at(&host).await, (500.0, 101.0));
        // Then the scene: the game is loaded again from the kept files.
        let back = engine_trial_discard_files(&host, "main", vec!["demo.toml".into()]).await.unwrap();
        assert_eq!(back.files.len(), 1);
        taken_as_a_save(&host, &root, "demo.toml").await;
        assert_eq!(box_at(&host).await, (10.0, 0.0));
        engine_step(&host, "main", 1).await.unwrap();
        assert_eq!(box_at(&host).await, (10.0, 1.0));
        assert!(on_trial_now(&host).await.is_empty());
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// A script that moves the box `right` and `up` each step, the two numbers three lines
    /// apart so that changing both is two changes of the file.
    fn mover(right: u32, up: u32) -> String {
        format!(
            "local RIGHT = {right}\n-- how far up each step\nlocal UP = {up}\nfunction step(dt)\n    for _, thing in each(\"Transform\", \"Rect\") do\n        set(thing, \"Transform\", \"x\", get(thing, \"Transform\", \"x\") + RIGHT)\n        set(thing, \"Transform\", \"y\", get(thing, \"Transform\", \"y\") + UP)\n    end\nend\n"
        )
    }

    /// A game with one box at (0, 0) and the script `move.luau`, started on the real engine.
    async fn moving_game(frost: PathBuf, base: &Path, project: &str) -> (Arc<Host>, PathBuf) {
        let (host, root, _) = open(base);
        std::fs::write(root.join("game.toml"), project).unwrap();
        std::fs::write(root.join("demo.toml"), "[box]\nTransform = { x = 0, y = 0 }\nRect = { w = 10, h = 10 }\n")
            .unwrap();
        std::fs::write(root.join("move.luau"), mover(1, 1)).unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        (host, root)
    }

    /// How far the box moves in one step of the running game.
    async fn moves_by(host: &Host) -> (f64, f64) {
        let from = box_at(host).await;
        engine_step(host, "main", 1).await.unwrap();
        let to = box_at(host).await;
        (to.0 - from.0, to.1 - from.1)
    }

    /// Against the real engine: a script on trial differs in two places. One is kept and the
    /// other put back, each one step; the counts, the texts and the next undo are right after
    /// each, the running game runs what the file then says, and undo and redo move both.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn one_change_of_a_script_is_kept_and_another_put_back_each_as_a_step() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root) = moving_game(frost, tmp.path(), "scene = \"demo.toml\"\nscripts = [\"move.luau\"]\n").await;
        let kept = kept_copy(&host, &root);
        let file = "move.luau";
        let read = |tree: &Path| std::fs::read_to_string(tree.join(file)).unwrap();
        let counts = || async {
            let all = engine_trial_counts(&host, "main").await.unwrap();
            all.into_iter().map(|one| (one.path, one.added, one.removed)).collect::<Vec<_>>()
        };
        let of = |added, removed| vec![(file.to_owned(), Some(added), Some(removed))];
        assert_eq!(moves_by(&host).await, (1.0, 1.0));

        // An agent's change, in two places, and in the running game.
        std::fs::write(root.join(file), mover(10, 100)).unwrap();
        taken_as_a_save(&host, &root, file).await;
        assert_eq!(moves_by(&host).await, (10.0, 100.0));
        assert_eq!(counts().await, of(2, 2));
        let right = EngineTrialPlace { at: 1, added: 1, was: 1, removed: 1 };
        let up = EngineTrialPlace { at: 3, added: 1, was: 3, removed: 1 };

        // A place that is no change of the file is refused in words: nothing written, no step.
        let nowhere = EngineTrialPlace { at: 5, added: 1, was: 5, removed: 1 };
        let refused = engine_trial_discard_change(&host, "main", file.into(), nowhere).await.unwrap_err();
        assert!(refused.message.contains("no longer as it was when this change was read"), "{}", refused.message);
        let refused = engine_trial_keep_change(&host, "main", "demo.toml".into(), right).await.unwrap_err();
        assert!(refused.message.contains("is not changed on trial"), "{}", refused.message);
        assert_eq!((read(&root), read(&kept)), (mover(10, 100), mover(1, 1)));
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 0);

        // The first is kept: the kept copy gains its line, the file on disk is as it was.
        let kept_one = engine_trial_keep_change(&host, "main", file.into(), right).await.unwrap();
        assert_eq!(kept_one.files, [EngineTrialChange { path: file.to_owned(), kind: Changed }]);
        assert_eq!((read(&root), read(&kept)), (mover(10, 100), mover(10, 1)));
        assert_eq!(counts().await, of(1, 1));
        assert_eq!(engine_trial_text(&host, "main", file.into()).await.unwrap().before, Some(mover(10, 1)));
        let next = engine_steps(&host, "main").await.unwrap();
        assert_eq!((next.kind.as_deref(), next.step, next.undo), (Some("kept"), kept_one.step, 1));
        assert_eq!(next.files, [file]);

        // The other is put back, where it stands now: the kept line returns in the file on disk,
        // the file leaves the trial, and the running game takes it as it takes any save.
        let back = engine_trial_discard_change(&host, "main", file.into(), up).await.unwrap();
        assert_eq!(back.step, kept_one.step + 1);
        assert_eq!((read(&root), read(&kept)), (mover(10, 1), mover(10, 1)));
        assert!(counts().await.is_empty() && on_trial_now(&host).await.is_empty());
        let next = engine_steps(&host, "main").await.unwrap();
        assert_eq!((next.kind.as_deref(), next.step, next.undo), (Some("putBack"), back.step, 2));
        taken_as_a_save(&host, &root, file).await;
        assert_eq!(moves_by(&host).await, (10.0, 1.0));
        let decided = (folder(&root), folder(&kept));

        // Undo: the change put back is in the file and on trial again; then the kept one too.
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.step), (Some("putBack"), back.step));
        assert_eq!((read(&root), read(&kept)), (mover(10, 100), mover(10, 1)));
        assert_eq!(counts().await, of(1, 1));
        taken_as_a_save(&host, &root, file).await;
        assert_eq!(moves_by(&host).await, (10.0, 100.0));
        let undone = engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!((undone.kind.as_deref(), undone.step), (Some("kept"), kept_one.step));
        assert_eq!((read(&root), read(&kept)), (mover(10, 100), mover(1, 1)));
        assert_eq!(counts().await, of(2, 2));
        // Redo both: as decided, to the byte.
        engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!(counts().await, of(1, 1));
        engine_trial_redo(&host, "main").await.unwrap();
        assert_eq!((folder(&root), folder(&kept)), decided);
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// Against the real engine: a script an agent added is put back, which removes the file.
    /// What the engine needs to drop it is the game loaded again from its files (`engine_reset`,
    /// what the window does for a file of the game that is gone): with the project file put
    /// back too the game runs without the script; with the script alone gone and still listed,
    /// loading refuses in the engine's words and the game runs on as it was.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_script_put_back_by_deletion_is_dropped_when_the_game_is_loaded_again() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let project = "scene = \"demo.toml\"\nscripts = []\n";
        let (host, root) = moving_game(frost, tmp.path(), project).await;
        std::fs::remove_file(root.join("move.luau")).unwrap();
        engine_trial_keep(&host, "main", None).await.unwrap();
        assert_eq!(moves_by(&host).await, (0.0, 0.0), "no script moves the box yet");

        // An agent adds the script and lists it; the window loads the game again for the project file.
        let add = || {
            std::fs::write(root.join("move.luau"), mover(3, 4)).unwrap();
            std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\nscripts = [\"move.luau\"]\n").unwrap();
        };
        add();
        engine_reset(&host, "main").await.unwrap();
        assert_eq!(moves_by(&host).await, (3.0, 4.0));

        // The script alone is put back: the file is gone and the project file still lists it.
        let back = engine_trial_discard_files(&host, "main", vec!["move.luau".into()]).await.unwrap();
        assert_eq!(back.files, [EngineTrialChange { path: "move.luau".to_owned(), kind: Added }]);
        assert!(!root.join("move.luau").exists());
        assert_eq!(moves_by(&host).await, (3.0, 4.0), "until it is loaded again the game still runs it");
        let refused = engine_reset(&host, "main").await.unwrap_err();
        assert!(refused.message.starts_with("E0401") && refused.message.contains("move.luau"), "{}", refused.message);
        assert_eq!(moves_by(&host).await, (3.0, 4.0), "a game that does not load runs on as it was");
        // The project file put back too: loaded again, the game runs without the script.
        engine_trial_discard_files(&host, "main", vec!["game.toml".into()]).await.unwrap();
        engine_reset(&host, "main").await.unwrap();
        assert_eq!(box_at(&host).await, (0.0, 0.0));
        assert_eq!(moves_by(&host).await, (0.0, 0.0));

        // The same by the whole change put back at once.
        add();
        engine_reset(&host, "main").await.unwrap();
        assert_eq!(moves_by(&host).await, (3.0, 4.0));
        let files = engine_trial_discard(&host, "main").await.unwrap();
        assert_eq!(files, ["game.toml", "move.luau"]);
        engine_reset(&host, "main").await.unwrap();
        assert_eq!(moves_by(&host).await, (0.0, 0.0));
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// Against the real engine: a script differs in three places of different sizes, read
    /// once. Each is decided by the numbers it was read by, after the others moved it: the
    /// middle put back, the first kept, the last put back where it now stands, and the game
    /// runs what the file says after each. One decided already is refused; undo and redo move all.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_change_is_decided_by_the_name_it_was_read_by_while_the_others_are_decided() {
        let Some(frost) = frost() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root) = moving_game(frost, tmp.path(), "scene = \"demo.toml\"\nscripts = [\"move.luau\"]\n").await;
        let kept = kept_copy(&host, &root);
        let file = "move.luau";
        let read = |tree: &Path| std::fs::read_to_string(tree.join(file)).unwrap();
        // An agent's change: the first line made two, the line that moves up taken out, a note put in at the end.
        let lines: Vec<String> = mover(1, 1).lines().map(str::to_owned).collect();
        let mut trial = vec!["local RIGHT = 10".to_owned(), "-- moved by an agent".to_owned()];
        trial.extend(lines[1..6].iter().cloned());
        trial.extend(lines[7..].iter().cloned());
        trial.push("-- done".to_owned());
        std::fs::write(root.join(file), trial.join("\n") + "\n").unwrap();
        taken_as_a_save(&host, &root, file).await;
        assert_eq!(moves_by(&host).await, (10.0, 0.0));
        let first = EngineTrialPlace { at: 1, added: 2, was: 1, removed: 1 };
        let up = EngineTrialPlace { at: 8, added: 0, was: 7, removed: 1 };
        let done = EngineTrialPlace { at: 10, added: 1, was: 10, removed: 0 };
        let count =
            || async { engine_trial_counts(&host, "main").await.unwrap().first().map(|one| (one.added, one.removed)) };
        assert_eq!(count().await, Some((Some(3), Some(2))));

        // The middle is put back: the line that moves up is in the file again, a line lower on disk all after it.
        let back = engine_trial_discard_change(&host, "main", file.into(), up).await.unwrap();
        taken_as_a_save(&host, &root, file).await;
        assert_eq!(moves_by(&host).await, (10.0, 1.0));
        // The first is kept by its name: the kept copy gains its two lines, a line lower in it all after.
        let kept_one = engine_trial_keep_change(&host, "main", file.into(), first).await.unwrap();
        assert_eq!(kept_one.step, back.step + 1);
        assert_eq!(count().await, Some((Some(1), Some(0))));
        // Either one asked again is decided already: refused in words, nothing written, no step.
        let was = (folder(&root), folder(&kept));
        for place in [up, first] {
            let refused = engine_trial_discard_change(&host, "main", file.into(), place).await.unwrap_err();
            assert!(refused.message.contains("no longer as it was when this change was read"), "{}", refused.message);
        }
        assert_eq!((folder(&root), folder(&kept)), was);
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 2);
        // The last, by the numbers read before both moved it: put back, and the file leaves the trial.
        let last = engine_trial_discard_change(&host, "main", file.into(), done).await.unwrap();
        // A newer step on top of the two: a refused one gave back no number, as none is given twice.
        assert!(last.step > kept_one.step);
        assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 3);
        assert!(on_trial_now(&host).await.is_empty());
        assert_eq!(read(&root), read(&kept));
        assert!(
            read(&root).starts_with("local RIGHT = 10\n-- moved by an agent\n") && !read(&root).contains("-- done")
        );
        let decided = (folder(&root), folder(&kept));

        // Undo all three: the change is on trial as the agent left it; redo all: as decided, to the byte.
        for _ in 0..3 {
            engine_trial_undo(&host, "main").await.unwrap();
        }
        assert_eq!((read(&root), read(&kept)), (trial.join("\n") + "\n", mover(1, 1)));
        for _ in 0..3 {
            engine_trial_redo(&host, "main").await.unwrap();
        }
        assert_eq!((folder(&root), folder(&kept)), decided);
        taken_as_a_save(&host, &root, file).await;
        assert_eq!(moves_by(&host).await, (10.0, 1.0));
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }
}
