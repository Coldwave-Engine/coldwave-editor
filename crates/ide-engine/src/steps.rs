//! One stack of undoable steps for a game: a value set by hand and written to its scene, a
//! change kept, a change put back. A step holds the files it touched as they were on the
//! other side of it, on disk and in the kept copy; undoing or redoing a step exchanges
//! them with what is there now. So every kind of step is undone the same way, any number
//! of them. Keep only moved the kept copy, so undoing it only moves the kept copy back:
//! what is on disk, which may have been edited since, is never touched by it. A scene or
//! script added to the game holds no files: the engine takes it back (`project.remove`) and
//! adds it again, and the step only keeps its place in the stack. So does a file renamed: the
//! engine takes the rename back (`project.undo`) and makes it again, by the change's number
//! noted with the step. A path noted with a slash at its end ("`.frost/accepted/game/`") is a
//! whole folder: it is held, and exchanged, with every file in it, and a folder that was not
//! there is taken away whole, so a step can take back files whose names were not known before
//! it (an Accept's copies of the game, which the engine names).

use std::path::{Path, PathBuf};

use ide_core::IdeResult;

use serde::{Deserialize, Serialize};
use specta::Type;

/// What undoing or redoing a step did, and how many steps remain each way.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineStepDone {
    /// `value`, `thing`, `kept` or `putBack`; nothing when there was no step to undo or redo.
    pub kind: Option<String>,
    /// The step's number: what `engine_keep_value` returned for a value step.
    pub step: u32,
    /// The files it touched, relative to the game's folder.
    pub files: Vec<String>,
    pub undo: u32,
    pub redo: u32,
    /// A thing step, or written numbers of `[tuning]`, the running game took as it runs: it need
    /// not be loaded from its files.
    pub live: bool,
    /// Why the step moved and changed nothing (a rename the engine no longer holds), to say.
    #[serde(default)]
    pub problem: Option<String>,
    /// For a rename taken back or made again: each file moved, from its name before this
    /// move to its name now. Empty for any other step, and for a rename that changed nothing.
    #[serde(default)]
    pub moved: Vec<crate::EngineProjectMoved>,
    /// What a step of files was for, when whoever noted it said (`removed`, `accepted`).
    #[serde(default)]
    pub what: Option<String>,
}

/// Steps kept; older ones are dropped.
const MOST_STEPS: u32 = 200;
const CURSOR: &str = "cursor";
/// The highest number given to a step: the next is one more, though that step is gone.
const LAST: &str = "last";
/// The kind of step that moves the kept copy alone.
pub const KEPT: &str = "kept";
/// The kind of step that is a file renamed by the engine: it holds no files, and its note
/// `CHANGE` is the engine's number for the rename.
pub const RENAMED: &str = "renamed";
pub const CHANGE: &str = "change";
/// The note that says what a step of files was for.
const WHAT: &str = "what";

/// One step of the stack, for a list of them all.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineStepNoted {
    pub step: u32,
    pub kind: String,
    /// The files it touched, relative to the game's folder.
    pub files: Vec<String>,
    /// What a step of files was for, when whoever noted it said (`removed`, `accepted`).
    pub what: Option<String>,
    /// False: Undo can reach it. True: it was undone, and Redo can reach it.
    pub undone: bool,
    /// How many steps Undo takes before this one (0: it is the next); for an undone step, how
    /// many Redo makes again before it.
    pub from_top: u32,
}

/// The trees a step of this kind holds files of.
fn sides(kind: &str) -> &'static [&'static str] {
    if kind == KEPT {
        &["kept"]
    } else if kind == RENAMED || crate::Adding::of_step(kind).is_some() {
        &[]
    } else {
        &["disk", "kept"]
    }
}

fn cursor(steps: &Path) -> u32 {
    std::fs::read_to_string(steps.join(CURSOR)).ok().and_then(|text| text.trim().parse().ok()).unwrap_or(0)
}

fn set_cursor(steps: &Path, to: u32) -> IdeResult<()> {
    std::fs::create_dir_all(steps)?;
    Ok(std::fs::write(steps.join(CURSOR), to.to_string())?)
}

fn folder(steps: &Path, number: u32) -> PathBuf {
    steps.join(format!("{number:06}"))
}

/// A path of the game inside `tree`, or nothing for one that would leave it: by `..` or a
/// root, or through a link on the way (a folder or the file itself that is a link out).
fn inside(tree: &Path, path: &str) -> Option<PathBuf> {
    let relative = Path::new(path);
    let plain = relative.components().all(|part| matches!(part, std::path::Component::Normal(_)));
    if !plain || path.is_empty() {
        return None;
    }
    let file = tree.join(relative);
    if std::fs::symlink_metadata(&file).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return None;
    }
    // The nearest folder on the way that exists must be inside the tree, links resolved. A tree
    // not made yet has no link in it.
    let Ok(base) = std::fs::canonicalize(tree) else { return Some(file) };
    let there =
        file.ancestors().skip(1).take_while(|folder| folder.starts_with(tree)).find(|folder| folder.exists())?;
    std::fs::canonicalize(there).ok()?.starts_with(&base).then_some(file)
}

fn put(file: &Path, content: Option<Vec<u8>>) -> IdeResult<()> {
    match content {
        Some(bytes) => {
            if let Some(parent) = file.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(file, bytes)?;
        }
        None => match std::fs::remove_file(file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        },
    }
    Ok(())
}

/// Every file under `dir` with its bytes, by its path inside it; none when `dir` is not there.
fn tree(dir: &Path) -> Option<std::collections::BTreeMap<PathBuf, Vec<u8>>> {
    fn walk(dir: &Path, under: &Path, found: &mut std::collections::BTreeMap<PathBuf, Vec<u8>>) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let (path, name) = (entry.path(), under.join(entry.file_name()));
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                walk(&path, &name, found);
            } else if let Ok(bytes) = std::fs::read(&path) {
                found.insert(name, bytes);
            }
        }
    }
    if !dir.is_dir() {
        return None;
    }
    let mut found = std::collections::BTreeMap::new();
    walk(dir, Path::new(""), &mut found);
    Some(found)
}

/// Makes `dir` hold exactly `files`, or takes it away when there are none to hold.
fn put_tree(dir: &Path, files: Option<std::collections::BTreeMap<PathBuf, Vec<u8>>>) -> IdeResult<()> {
    match std::fs::remove_dir_all(dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
        _ => {}
    }
    let Some(files) = files else { return Ok(()) };
    std::fs::create_dir_all(dir)?;
    for (name, bytes) in files {
        put(&dir.join(name), Some(bytes))?;
    }
    Ok(())
}

/// A path noted as a whole folder.
fn whole(path: &str) -> bool {
    path.ends_with('/')
}

fn paths_of(step: &Path) -> Vec<String> {
    std::fs::read_to_string(step.join("paths"))
        .map(|text| text.lines().filter(|line| !line.is_empty()).map(str::to_owned).collect())
        .unwrap_or_default()
}

/// The numbers of the steps held, lowest first. A number is given once in a stack's life
/// (until it is cleared): a step made after an undo does not take the number of the one it
/// put out of reach, so the numbers held need not follow on from each other.
fn numbers(steps: &Path) -> Vec<u32> {
    let mut held: Vec<u32> = std::fs::read_dir(steps)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| entry.file_name().to_str().and_then(|name| name.parse().ok()))
        .filter(|n| *n > 0)
        .collect();
    held.sort_unstable();
    held
}

/// The steps Undo reaches, the next first, and the ones Redo reaches, the next first.
fn sides_of_cursor(steps: &Path) -> (Vec<u32>, Vec<u32>) {
    let at = cursor(steps);
    let (mut undo, redo): (Vec<u32>, Vec<u32>) = numbers(steps).into_iter().partition(|n| *n <= at);
    undo.reverse();
    (undo, redo)
}

/// The highest number given so far.
fn last_given(steps: &Path) -> u32 {
    let noted = std::fs::read_to_string(steps.join(LAST)).ok().and_then(|text| text.trim().parse().ok());
    noted.unwrap_or(0).max(numbers(steps).last().copied().unwrap_or(0)).max(cursor(steps))
}

/// How many steps can be undone and redone.
pub fn counts(steps: &Path) -> (u32, u32) {
    let (undo, redo) = sides_of_cursor(steps);
    (u32::try_from(undo.len()).unwrap_or(u32::MAX), u32::try_from(redo.len()).unwrap_or(u32::MAX))
}

/// The number of the step Undo would take now; 0 when there is none.
pub fn top(steps: &Path) -> u32 {
    sides_of_cursor(steps).0.first().copied().unwrap_or(0)
}

/// Call before a step changes `paths` (relative to the game): notes them as they are now,
/// on disk and in the kept copy. Steps that had been undone can no longer be redone.
/// Returns the step's number.
pub fn record(root: &Path, kept: &Path, steps: &Path, kind: &str, paths: &[String]) -> IdeResult<u32> {
    let number = last_given(steps) + 1;
    for stale in sides_of_cursor(steps).1 {
        std::fs::remove_dir_all(folder(steps, stale))?;
    }
    std::fs::create_dir_all(steps)?;
    std::fs::write(steps.join(LAST), number.to_string())?;
    let step = folder(steps, number);
    std::fs::create_dir_all(&step)?;
    std::fs::write(step.join("kind"), kind)?;
    let mut noted = String::new();
    for path in paths {
        let (Some(on_disk), Some(in_kept)) = (inside(root, path), inside(kept, path)) else { continue };
        for (side, file) in [("disk", on_disk), ("kept", in_kept)] {
            if !sides(kind).contains(&side) {
                continue;
            }
            if whole(path) {
                if let (Some(files), Some(to)) = (tree(&file), inside(&step.join(side), path)) {
                    put_tree(&to, Some(files))?;
                }
            } else if let (Ok(bytes), Some(to)) = (std::fs::read(&file), inside(&step.join(side), path)) {
                put(&to, Some(bytes))?;
            }
        }
        noted.push_str(path);
        noted.push('\n');
    }
    std::fs::write(step.join("paths"), noted)?;
    set_cursor(steps, number)?;
    let held = numbers(steps);
    for oldest in held.iter().take(held.len().saturating_sub(MOST_STEPS as usize)) {
        let _ = std::fs::remove_dir_all(folder(steps, *oldest));
    }
    Ok(number)
}

/// Takes back the note of a step that then changed nothing.
pub fn forget(steps: &Path, number: u32) -> IdeResult<()> {
    if cursor(steps) == number && folder(steps, number).is_dir() {
        std::fs::remove_dir_all(folder(steps, number))?;
        set_cursor(steps, top(steps))?;
    }
    Ok(())
}

/// Takes the step `number` off the stack when it is the top one and nothing was written under
/// it: every file it noted is still, byte for byte, as it was noted (a file that was not there
/// is still not there). For a step noted before a change that was then refused. A step that
/// holds no files (a file added or renamed by the engine) is never taken off this way. Steps
/// that could be redone before it was noted are not brought back. Whether it was taken off.
pub fn forget_untouched(root: &Path, kept: &Path, steps: &Path, number: u32) -> IdeResult<bool> {
    let step = folder(steps, number);
    if number == 0 || cursor(steps) != number || !step.is_dir() {
        return Ok(false);
    }
    let kind = std::fs::read_to_string(step.join("kind")).unwrap_or_default();
    if sides(&kind).is_empty() {
        return Ok(false);
    }
    for path in paths_of(&step) {
        for (side, tree) in [("disk", root), ("kept", kept)] {
            if !sides(&kind).contains(&side) {
                continue;
            }
            let (Some(here), Some(held)) = (inside(tree, &path), inside(&step.join(side), &path)) else {
                return Ok(false);
            };
            let same = if whole(&path) {
                self::tree(&here) == self::tree(&held)
            } else {
                std::fs::read(&here).ok() == std::fs::read(&held).ok()
            };
            if !same {
                return Ok(false);
            }
        }
    }
    forget(steps, number)?;
    Ok(true)
}

/// Writes a note `name` beside the step `number`: what its kind needs to move it.
pub fn note(steps: &Path, number: u32, name: &str, text: &str) -> IdeResult<()> {
    Ok(std::fs::write(folder(steps, number).join(name), text)?)
}

/// Says what the step `number` was for: one short word of letters (`removed`, `accepted`),
/// which undo and redo answer with the step so their words can name what was done. False for
/// a step that is not on the stack, or a word that is not one.
pub fn name(steps: &Path, number: u32, what: &str) -> IdeResult<bool> {
    let word = (1..=32).contains(&what.len()) && what.bytes().all(|b| b.is_ascii_alphabetic());
    if !word || !folder(steps, number).is_dir() {
        return Ok(false);
    }
    note(steps, number, WHAT, what)?;
    Ok(true)
}

/// The step's note `name`, when it has one.
pub fn noted(steps: &Path, number: u32, name: &str) -> Option<String> {
    std::fs::read_to_string(folder(steps, number).join(name)).ok()
}

/// The project or other file `path` as undoing or redoing the step `number` would leave it on
/// disk; none when the step holds no text of it.
pub fn held(steps: &Path, number: u32, path: &str) -> Option<String> {
    std::fs::read_to_string(inside(&folder(steps, number).join("disk"), path)?).ok()
}

/// Every step of the stack: the ones Undo can reach, the next first, then the undone ones
/// Redo can reach, the next first.
pub fn list(steps: &Path) -> Vec<EngineStepNoted> {
    let one = |number: u32, undone: bool, from_top: usize| {
        let step = folder(steps, number);
        EngineStepNoted {
            step: number,
            kind: std::fs::read_to_string(step.join("kind")).unwrap_or_default(),
            files: paths_of(&step),
            what: noted(steps, number, WHAT),
            undone,
            from_top: u32::try_from(from_top).unwrap_or(u32::MAX),
        }
    };
    let (undo, redo) = sides_of_cursor(steps);
    let undo = undo.into_iter().enumerate().map(|(i, n)| one(n, false, i));
    let redo = redo.into_iter().enumerate().map(|(i, n)| one(n, true, i));
    undo.chain(redo).collect()
}

/// Exchanges the step's files with the ones in place.
fn exchange(root: &Path, kept: &Path, step: &Path) -> IdeResult<Vec<String>> {
    let paths = paths_of(step);
    let kind = std::fs::read_to_string(step.join("kind")).unwrap_or_default();
    for path in &paths {
        for (side, tree) in [("disk", root), ("kept", kept)] {
            if !sides(&kind).contains(&side) {
                continue;
            }
            let (Some(here), Some(held)) = (inside(tree, path), inside(&step.join(side), path)) else { continue };
            if whole(path) {
                let (now, other) = (self::tree(&here), self::tree(&held));
                put_tree(&here, other)?;
                put_tree(&held, now)?;
                continue;
            }
            let (now, other) = (std::fs::read(&here).ok(), std::fs::read(&held).ok());
            put(&here, other)?;
            put(&held, now)?;
        }
    }
    Ok(paths)
}

fn done(steps: &Path, number: u32, step: &Path, files: Vec<String>) -> EngineStepDone {
    let (undo, redo) = counts(steps);
    EngineStepDone {
        kind: std::fs::read_to_string(step.join("kind")).ok(),
        step: number,
        files,
        undo,
        redo,
        live: false,
        problem: None,
        moved: Vec::new(),
        what: noted(steps, number, WHAT),
    }
}

fn nothing(steps: &Path) -> EngineStepDone {
    let (undo, redo) = counts(steps);
    EngineStepDone {
        kind: None,
        step: 0,
        files: Vec::new(),
        undo,
        redo,
        live: false,
        problem: None,
        moved: Vec::new(),
        what: None,
    }
}

/// The step an undo would take now, not taken: its kind and files. `kind` is `None` when
/// there is none.
pub fn next_undo(steps: &Path) -> EngineStepDone {
    let at = top(steps);
    if at == 0 {
        return nothing(steps);
    }
    let step = folder(steps, at);
    done(steps, at, &step, paths_of(&step))
}

/// The step a redo would take now, not taken: its kind and files. `kind` is `None` when
/// there is none.
pub fn next_redo(steps: &Path) -> EngineStepDone {
    let Some(at) = sides_of_cursor(steps).1.first().copied() else { return nothing(steps) };
    let step = folder(steps, at);
    done(steps, at, &step, paths_of(&step))
}

/// Undoes the last step. `kind` is `None` when there is none.
pub fn undo(root: &Path, kept: &Path, steps: &Path) -> IdeResult<EngineStepDone> {
    let (undo, _) = sides_of_cursor(steps);
    let Some(&at) = undo.first() else { return Ok(nothing(steps)) };
    let step = folder(steps, at);
    let files = exchange(root, kept, &step)?;
    set_cursor(steps, undo.get(1).copied().unwrap_or(0))?;
    Ok(done(steps, at, &step, files))
}

/// Does the last undone step again. `kind` is `None` when there is none.
pub fn redo(root: &Path, kept: &Path, steps: &Path) -> IdeResult<EngineStepDone> {
    let Some(at) = sides_of_cursor(steps).1.first().copied() else { return Ok(nothing(steps)) };
    let step = folder(steps, at);
    let files = exchange(root, kept, &step)?;
    set_cursor(steps, at)?;
    Ok(done(steps, at, &step, files))
}

/// Forgets every step: the game starts a new history.
pub fn clear(steps: &Path) -> IdeResult<()> {
    match std::fs::remove_dir_all(steps) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::trial;

    struct Game {
        _dir: tempfile::TempDir,
        root: PathBuf,
        kept: PathBuf,
        steps: PathBuf,
    }

    fn game() -> Game {
        let dir = tempfile::tempdir().unwrap();
        let (root, kept, steps) = (dir.path().join("game"), dir.path().join("kept"), dir.path().join("steps"));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("a.luau"), "one").unwrap();
        std::fs::write(root.join("level.toml"), "[hero]\nTransform = { x = 1 }\n").unwrap();
        trial::copy_game(&root, &kept).unwrap();
        Game { _dir: dir, root, kept, steps }
    }

    fn read(file: &Path) -> Option<String> {
        std::fs::read_to_string(file).ok()
    }

    fn on_trial(g: &Game) -> Vec<String> {
        trial::changes(&g.root, &g.kept).into_iter().map(|change| change.path).collect()
    }

    /// A folder noted whole (an Accept's copies, named by the engine as it writes them): undo
    /// takes away a folder that was not there, with every file written in it, and redo brings
    /// it back as it was; one that was there is put back as it was.
    #[test]
    fn a_folder_noted_whole_is_taken_away_by_undo_and_brought_back_by_redo() {
        let g = game();
        let step = record(&g.root, &g.kept, &g.steps, "files", &[".frost/accepted/game/".to_owned()]).unwrap();
        let copies = g.root.join(".frost/accepted/game/files");
        std::fs::create_dir_all(&copies).unwrap();
        std::fs::write(copies.join("0-game.toml"), "scene").unwrap();
        std::fs::write(copies.join("5-main.luau"), "rules").unwrap();
        assert!(!forget_untouched(&g.root, &g.kept, &g.steps, step).unwrap(), "written under: it stays");
        undo(&g.root, &g.kept, &g.steps).unwrap();
        assert!(!g.root.join(".frost/accepted/game").exists());
        redo(&g.root, &g.kept, &g.steps).unwrap();
        assert_eq!(read(&copies.join("5-main.luau")).as_deref(), Some("rules"));
        assert_eq!(read(&copies.join("0-game.toml")).as_deref(), Some("scene"));
        // Noted again over the folder that is there now: undo puts back that folder, not none.
        record(&g.root, &g.kept, &g.steps, "files", &[".frost/accepted/game/".to_owned()]).unwrap();
        std::fs::write(copies.join("5-main.luau"), "rules two").unwrap();
        std::fs::write(copies.join("6-kit.luau"), "kit").unwrap();
        undo(&g.root, &g.kept, &g.steps).unwrap();
        assert_eq!(read(&copies.join("5-main.luau")).as_deref(), Some("rules"));
        assert!(!copies.join("6-kit.luau").exists());
    }

    #[test]
    fn an_added_file_keeps_its_place_and_no_file_is_put_back_for_it() {
        let g = game();
        let step = record(&g.root, &g.kept, &g.steps, &crate::Adding::Scene.step(), &["two.toml".to_owned()]).unwrap();
        // The engine wrote the file; the stack holds nothing of it, so undoing it changes no file here.
        std::fs::write(g.root.join("two.toml"), "# stub").unwrap();
        assert_eq!(next_undo(&g.steps).kind.as_deref(), Some("file:scene"));
        let undone = undo(&g.root, &g.kept, &g.steps).unwrap();
        assert_eq!((undone.step, undone.files.as_slice()), (step, ["two.toml".to_owned()].as_slice()));
        assert_eq!(read(&g.root.join("two.toml")).as_deref(), Some("# stub"));
        assert_eq!(next_redo(&g.steps).kind.as_deref(), Some("file:scene"));
        redo(&g.root, &g.kept, &g.steps).unwrap();
        assert_eq!(next_redo(&g.steps).kind, None);
        assert_eq!(read(&g.root.join("two.toml")).as_deref(), Some("# stub"));
    }

    #[test]
    fn keep_is_undone_and_done_again_the_change_is_on_trial_again_in_between() {
        let g = game();
        std::fs::write(g.root.join("a.luau"), "two").unwrap();
        std::fs::write(g.root.join("new.luau"), "new").unwrap();
        record(&g.root, &g.kept, &g.steps, "kept", &on_trial(&g)).unwrap();
        trial::keep(&g.root, &g.kept, None).unwrap();
        assert!(on_trial(&g).is_empty());

        let undone = undo(&g.root, &g.kept, &g.steps).unwrap();
        assert_eq!((undone.kind.as_deref(), undone.undo, undone.redo), (Some("kept"), 0, 1));
        // Only the kept copy moved back; the files on disk are the person's and stay.
        assert_eq!(on_trial(&g), ["a.luau", "new.luau"]);
        assert_eq!(read(&g.root.join("a.luau")).as_deref(), Some("two"));
        assert_eq!(read(&g.kept.join("new.luau")), None);
        // Edited since the Keep: undoing the Keep left that edit alone, and so does redoing it.
        std::fs::write(g.root.join("a.luau"), "edited since").unwrap();

        let again = redo(&g.root, &g.kept, &g.steps).unwrap();
        assert_eq!((again.kind.as_deref(), again.undo, again.redo), (Some("kept"), 1, 0));
        assert_eq!(read(&g.root.join("a.luau")).as_deref(), Some("edited since"));
        assert_eq!(read(&g.kept.join("a.luau")).as_deref(), Some("two"));
        assert_eq!(on_trial(&g), ["a.luau"]);
    }

    #[test]
    fn several_steps_of_every_kind_come_back_in_order_and_go_forward_again() {
        let g = game();
        let scene = "level.toml".to_owned();
        // A value set by hand, written to the scene and its kept copy.
        record(&g.root, &g.kept, &g.steps, "value", std::slice::from_ref(&scene)).unwrap();
        for tree in [&g.root, &g.kept] {
            std::fs::write(tree.join(&scene), "[hero]\nTransform = { x = 2 }\n").unwrap();
        }
        // A change put back: a new file goes, a changed one returns.
        std::fs::write(g.root.join("a.luau"), "rejected").unwrap();
        std::fs::write(g.root.join("extra.luau"), "extra").unwrap();
        record(&g.root, &g.kept, &g.steps, "putBack", &on_trial(&g)).unwrap();
        trial::put_back(&g.root, &g.kept, &g.kept.with_extension("rejected")).unwrap();
        // A change kept.
        std::fs::write(g.root.join("a.luau"), "three").unwrap();
        record(&g.root, &g.kept, &g.steps, "kept", &on_trial(&g)).unwrap();
        trial::keep(&g.root, &g.kept, None).unwrap();
        assert_eq!(counts(&g.steps), (3, 0));

        assert_eq!(undo(&g.root, &g.kept, &g.steps).unwrap().kind.as_deref(), Some("kept"));
        assert_eq!(on_trial(&g), ["a.luau"]);
        assert_eq!(undo(&g.root, &g.kept, &g.steps).unwrap().kind.as_deref(), Some("putBack"));
        assert_eq!(read(&g.root.join("a.luau")).as_deref(), Some("rejected"));
        assert_eq!(read(&g.root.join("extra.luau")).as_deref(), Some("extra"));
        assert_eq!(undo(&g.root, &g.kept, &g.steps).unwrap().kind.as_deref(), Some("value"));
        assert!(read(&g.root.join(&scene)).unwrap().contains("x = 1"));
        assert!(read(&g.kept.join(&scene)).unwrap().contains("x = 1"));
        assert_eq!(undo(&g.root, &g.kept, &g.steps).unwrap().kind, None);

        for kind in ["value", "putBack", "kept"] {
            assert_eq!(redo(&g.root, &g.kept, &g.steps).unwrap().kind.as_deref(), Some(kind));
        }
        assert_eq!(redo(&g.root, &g.kept, &g.steps).unwrap().kind, None);
        assert!(read(&g.root.join(&scene)).unwrap().contains("x = 2"));
        assert_eq!(read(&g.root.join("a.luau")).as_deref(), Some("three"));
        assert_eq!(read(&g.root.join("extra.luau")), None);
        assert!(on_trial(&g).is_empty());
    }

    #[test]
    fn a_new_step_after_an_undo_drops_what_could_have_been_redone() {
        let g = game();
        for text in ["two", "three"] {
            std::fs::write(g.root.join("a.luau"), text).unwrap();
            record(&g.root, &g.kept, &g.steps, "kept", &on_trial(&g)).unwrap();
            trial::keep(&g.root, &g.kept, None).unwrap();
        }
        undo(&g.root, &g.kept, &g.steps).unwrap();
        assert_eq!(counts(&g.steps), (1, 1));
        std::fs::write(g.root.join("a.luau"), "four").unwrap();
        record(&g.root, &g.kept, &g.steps, "kept", &on_trial(&g)).unwrap();
        trial::keep(&g.root, &g.kept, None).unwrap();
        assert_eq!(counts(&g.steps), (2, 0));
        assert_eq!(redo(&g.root, &g.kept, &g.steps).unwrap().kind, None);
    }

    /// A step's number names it for as long as the stack is kept: one made after an undo is
    /// never given the number of the step it put out of reach, so the window, which knows its
    /// steps by number (a value's thing, a gesture of several), never takes one for another.
    #[test]
    fn a_step_made_after_an_undo_has_a_number_never_given_before() {
        let g = game();
        let scene = "level.toml".to_owned();
        let one = record(&g.root, &g.kept, &g.steps, "value", std::slice::from_ref(&scene)).unwrap();
        let two = record(&g.root, &g.kept, &g.steps, "value", std::slice::from_ref(&scene)).unwrap();
        let three = record(&g.root, &g.kept, &g.steps, "value", std::slice::from_ref(&scene)).unwrap();
        assert_eq!((one, two, three), (1, 2, 3));
        undo(&g.root, &g.kept, &g.steps).unwrap();
        undo(&g.root, &g.kept, &g.steps).unwrap();
        let four = record(&g.root, &g.kept, &g.steps, "value", std::slice::from_ref(&scene)).unwrap();
        assert_eq!(four, 4, "2 and 3 were given: the next is 4");
        assert_eq!(counts(&g.steps), (2, 0));
        assert_eq!(next_undo(&g.steps).step, 4);
        let said: Vec<_> = list(&g.steps).into_iter().map(|s| (s.step, s.undone, s.from_top)).collect();
        assert_eq!(said, [(4, false, 0), (1, false, 1)]);
        // Undo goes from 4 to 1, the step under it; redo comes back to 4.
        assert_eq!(undo(&g.root, &g.kept, &g.steps).unwrap().step, 4);
        assert_eq!(next_undo(&g.steps).step, 1);
        assert_eq!(undo(&g.root, &g.kept, &g.steps).unwrap().step, 1);
        assert_eq!(counts(&g.steps), (0, 2));
        assert_eq!(redo(&g.root, &g.kept, &g.steps).unwrap().step, 1);
        assert_eq!(next_redo(&g.steps).step, 4);
        assert_eq!(redo(&g.root, &g.kept, &g.steps).unwrap().step, 4);
        // A step forgotten (it changed nothing) gives its number back to nobody either.
        let five = record(&g.root, &g.kept, &g.steps, "value", std::slice::from_ref(&scene)).unwrap();
        forget(&g.steps, five).unwrap();
        assert_eq!((next_undo(&g.steps).step, counts(&g.steps)), (4, (2, 0)));
        assert_eq!(record(&g.root, &g.kept, &g.steps, "value", std::slice::from_ref(&scene)).unwrap(), 6);
        // Cleared, the stack starts again from 1.
        clear(&g.steps).unwrap();
        assert_eq!(record(&g.root, &g.kept, &g.steps, "value", std::slice::from_ref(&scene)).unwrap(), 1);
    }

    /// Past the most steps kept, the oldest go; every one kept is still reached in order.
    #[test]
    fn the_oldest_steps_go_past_the_most_kept() {
        let g = game();
        for _ in 0..MOST_STEPS + 3 {
            record(&g.root, &g.kept, &g.steps, "kept", &[]).unwrap();
        }
        assert_eq!(counts(&g.steps), (MOST_STEPS, 0));
        assert_eq!(list(&g.steps).last().map(|s| s.step), Some(4));
        undo(&g.root, &g.kept, &g.steps).unwrap();
        record(&g.root, &g.kept, &g.steps, "kept", &[]).unwrap();
        assert_eq!(counts(&g.steps), (MOST_STEPS, 0));
        assert_eq!(next_undo(&g.steps).step, MOST_STEPS + 4);
    }

    #[test]
    fn a_step_that_changed_nothing_is_forgotten_and_a_path_outside_the_game_is_never_touched() {
        let g = game();
        let number = record(&g.root, &g.kept, &g.steps, "value", &["level.toml".into()]).unwrap();
        forget(&g.steps, number).unwrap();
        assert_eq!(counts(&g.steps), (0, 0));
        let outside = g.root.parent().unwrap().join("outside.txt");
        std::fs::write(&outside, "mine").unwrap();
        record(&g.root, &g.kept, &g.steps, "kept", &["../outside.txt".into()]).unwrap();
        std::fs::write(&outside, "changed").unwrap();
        assert!(undo(&g.root, &g.kept, &g.steps).unwrap().files.is_empty());
        assert_eq!(read(&outside).as_deref(), Some("changed"));
    }

    /// A folder of the game that became a link out after its files were noted: undo and redo
    /// write nothing through it.
    #[cfg(unix)]
    #[test]
    fn a_folder_that_became_a_link_out_is_never_written_through() {
        let g = game();
        std::fs::create_dir_all(g.root.join("art")).unwrap();
        std::fs::write(g.root.join("art/hero.png"), "drawn").unwrap();
        record(&g.root, &g.kept, &g.steps, "files", &["art/hero.png".into()]).unwrap();
        std::fs::write(g.root.join("art/hero.png"), "drawn again").unwrap();
        let away = g.root.parent().unwrap().join("away");
        std::fs::create_dir_all(&away).unwrap();
        std::fs::write(away.join("hero.png"), "not the game's").unwrap();
        std::fs::remove_dir_all(g.root.join("art")).unwrap();
        std::os::unix::fs::symlink(&away, g.root.join("art")).unwrap();
        undo(&g.root, &g.kept, &g.steps).unwrap();
        assert_eq!(read(&away.join("hero.png")).as_deref(), Some("not the game's"));
        // A file that is itself a link out is not noted either.
        std::os::unix::fs::symlink(away.join("hero.png"), g.root.join("cover.png")).unwrap();
        record(&g.root, &g.kept, &g.steps, "files", &["cover.png".into()]).unwrap();
        assert!(undo(&g.root, &g.kept, &g.steps).unwrap().files.is_empty());
        assert_eq!(read(&away.join("hero.png")).as_deref(), Some("not the game's"));
    }

    #[test]
    fn a_noted_step_is_taken_off_only_while_it_is_the_top_and_nothing_was_written_under_it() {
        let g = game();
        let first = record(&g.root, &g.kept, &g.steps, "files", &["a.luau".into(), "new.png".into()]).unwrap();
        // Not the top's number, and no step at all: nothing is taken off.
        assert!(!forget_untouched(&g.root, &g.kept, &g.steps, first + 1).unwrap());
        assert!(!forget_untouched(&g.root, &g.kept, &g.steps, 0).unwrap());
        // Written under it: it stays, whether a noted file changed or one that was not there came.
        std::fs::write(g.root.join("new.png"), [1, 2]).unwrap();
        assert!(!forget_untouched(&g.root, &g.kept, &g.steps, first).unwrap());
        std::fs::remove_file(g.root.join("new.png")).unwrap();
        std::fs::write(g.root.join("a.luau"), "two").unwrap();
        assert!(!forget_untouched(&g.root, &g.kept, &g.steps, first).unwrap());
        assert_eq!(counts(&g.steps), (1, 0));
        // As noted again, to the byte: taken off, and the stack is as before it.
        std::fs::write(g.root.join("a.luau"), "one").unwrap();
        let second = record(&g.root, &g.kept, &g.steps, "files", &["level.toml".into()]).unwrap();
        assert!(!forget_untouched(&g.root, &g.kept, &g.steps, first).unwrap(), "not the top");
        assert!(forget_untouched(&g.root, &g.kept, &g.steps, second).unwrap());
        assert!(forget_untouched(&g.root, &g.kept, &g.steps, first).unwrap());
        assert_eq!(counts(&g.steps), (0, 0));
        // A step the engine moves holds no files to compare: never taken off this way.
        let renamed = record(&g.root, &g.kept, &g.steps, RENAMED, &["a.luau".into()]).unwrap();
        assert!(!forget_untouched(&g.root, &g.kept, &g.steps, renamed).unwrap());
        // An undone step is not the top.
        undo(&g.root, &g.kept, &g.steps).unwrap();
        assert!(!forget_untouched(&g.root, &g.kept, &g.steps, renamed).unwrap());
    }

    #[test]
    fn every_step_is_listed_with_how_far_it_is_from_the_top() {
        let g = game();
        assert!(list(&g.steps).is_empty());
        for (kind, path) in [("value", "level.toml"), ("files", "a.luau"), (RENAMED, "a.luau"), ("kept", "a.luau")] {
            record(&g.root, &g.kept, &g.steps, kind, &[path.to_owned()]).unwrap();
        }
        note(&g.steps, 3, CHANGE, "7").unwrap();
        // What a step was for is said with it, by undo and redo and in the list.
        assert!(name(&g.steps, 2, "removed").unwrap());
        assert!(!name(&g.steps, 9, "removed").unwrap() && !name(&g.steps, 2, "not a word").unwrap());
        assert_eq!(noted(&g.steps, 3, CHANGE).as_deref(), Some("7"));
        assert_eq!(noted(&g.steps, 2, CHANGE), None);
        undo(&g.root, &g.kept, &g.steps).unwrap();
        undo(&g.root, &g.kept, &g.steps).unwrap();
        let said: Vec<_> = list(&g.steps).into_iter().map(|s| (s.step, s.kind, s.undone, s.from_top)).collect();
        let want = [(2, "files", false, 0), (1, "value", false, 1), (3, "renamed", true, 0), (4, "kept", true, 1)];
        assert_eq!(said, want.map(|(step, kind, undone, from_top)| (step, kind.to_owned(), undone, from_top)));
        assert_eq!(list(&g.steps)[0].files, ["a.luau"]);
        assert_eq!((list(&g.steps)[0].what.as_deref(), &list(&g.steps)[1].what), (Some("removed"), &None));
        assert_eq!(undo(&g.root, &g.kept, &g.steps).unwrap().what.as_deref(), Some("removed"));
        assert_eq!(next_redo(&g.steps).what.as_deref(), Some("removed"));
    }
}
