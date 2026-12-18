//! A change on trial. The IDE keeps a copy of the game's files as they were when the
//! person last kept them; whatever differs on disk since is on trial. The copy can be
//! served by a second engine ("before") beside the game on disk ("after"), and the trial
//! ends by keeping the files on disk or by putting the kept ones back.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use ide_core::{IdeError, IdeResult};

use crate::types::{EngineTrialChange, EngineTrialKind};

/// Files of the change on trial decided one by one (kept, or put back): which they were and
/// how each differed, and the undoable step that takes the decision back.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTrialDecided {
    /// The step's number on the undo stack; 0 when none of the files was on trial.
    pub step: u32,
    pub files: Vec<EngineTrialChange>,
}

/// Larger files are not part of a game's kept copy (a build product, a recording).
const LARGEST_FILE: u64 = 16 * 1024 * 1024;
/// Folders that are never a game's own files. `export` holds the engine's exports of the
/// game: copies of it, which a change on trial neither is nor may take away.
const NOT_THE_GAME: &[&str] = &["target", "node_modules", "build", "dist", crate::EXPORTS];

/// The game's files under `root`, by their path with `/` between folders.
fn files(root: &Path) -> BTreeMap<String, PathBuf> {
    fn walk(dir: &Path, prefix: &str, found: &mut BTreeMap<String, PathBuf>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { continue };
            if name.starts_with('.') || kind.is_symlink() {
                continue;
            }
            let path = format!("{prefix}{name}");
            if kind.is_dir() {
                if !NOT_THE_GAME.contains(&name.as_str()) {
                    walk(&entry.path(), &format!("{path}/"), found);
                }
            } else if entry.metadata().is_ok_and(|m| m.len() <= LARGEST_FILE) {
                found.insert(path, entry.path());
            }
        }
    }
    let mut found = BTreeMap::new();
    walk(root, "", &mut found);
    found
}

fn copy(from: &Path, to: &Path) -> IdeResult<()> {
    if let Some(folder) = to.parent() {
        std::fs::create_dir_all(folder)?;
    }
    std::fs::copy(from, to)?;
    Ok(())
}

fn same(a: &Path, b: &Path) -> bool {
    let size = |p: &Path| std::fs::metadata(p).map(|m| m.len()).ok();
    size(a) == size(b) && std::fs::read(a).ok() == std::fs::read(b).ok()
}

/// Copies the game in `root` to `kept`, which becomes exactly that game.
pub fn copy_game(root: &Path, kept: &Path) -> IdeResult<()> {
    if kept.exists() {
        std::fs::remove_dir_all(kept)?;
    }
    std::fs::create_dir_all(kept)?;
    for (path, file) in files(root) {
        copy(&file, &kept.join(&path))?;
    }
    // A `.git` that names a store which cannot exist: git stops here with "not a git
    // repository" and never walks up into a repository that holds the app's data folder.
    // The game's own `.git`, folder or file, is never copied, written back or removed.
    std::fs::write(kept.join(".git"), "gitdir: /nonexistent/coldwave-kept-copy\n")?;
    Ok(())
}

/// What differs in `root` from the copy in `kept`, in path order.
pub fn changes(root: &Path, kept: &Path) -> Vec<EngineTrialChange> {
    let (now, before) = (files(root), files(kept));
    let mut found: Vec<EngineTrialChange> = now
        .iter()
        .filter_map(|(path, file)| {
            let kind = match before.get(path) {
                None => EngineTrialKind::Added,
                Some(old) if !same(file, old) => EngineTrialKind::Changed,
                Some(_) => return None,
            };
            Some(EngineTrialChange { path: path.clone(), kind })
        })
        .collect();
    found.extend(
        before
            .keys()
            .filter(|path| !now.contains_key(*path))
            .map(|path| EngineTrialChange { path: path.clone(), kind: EngineTrialKind::Removed }),
    );
    found.sort_by(|a, b| a.path.cmp(&b.path));
    found
}

/// Keeps the files on disk: the copy takes every change, or only those of `paths`.
pub fn keep(root: &Path, kept: &Path, paths: Option<&[String]>) -> IdeResult<()> {
    for change in changes(root, kept) {
        if paths.is_some_and(|paths| !paths.contains(&change.path)) {
            continue;
        }
        match change.kind {
            EngineTrialKind::Removed => std::fs::remove_file(kept.join(&change.path))?,
            _ => copy(&root.join(&change.path), &kept.join(&change.path))?,
        }
    }
    Ok(())
}

/// Whether `path` (of the game's folder) is one of the files the editor writes for the test
/// `name` when the person saves a recorded run: `NAME.toml`, `tests/NAME.run`, and its pictures
/// `shots/NAME-1.png` … `shots/NAME-end.png`.
fn of_test(path: &str, name: &str) -> bool {
    path == format!("{name}.toml")
        || path == format!("tests/{name}.run")
        || path.strip_prefix("shots/").and_then(|shot| shot.strip_prefix(name)).is_some_and(|rest| {
            rest.strip_prefix('-').and_then(|rest| rest.strip_suffix(".png")).is_some_and(|n| !n.contains('/'))
        })
}

/// The test `name` was saved by the person: its files are kept as they were written, never on
/// trial (no agent asked for them, and Not this one must not take them away). What else is on
/// trial stays on trial. Returns the paths kept.
pub fn keep_test(root: &Path, kept: &Path, name: &str) -> IdeResult<Vec<String>> {
    if !kept.is_dir() {
        return Ok(Vec::new());
    }
    let paths: Vec<String> =
        changes(root, kept).into_iter().map(|change| change.path).filter(|path| of_test(path, name)).collect();
    keep(root, kept, Some(&paths))?;
    Ok(paths)
}

/// The person accepted the game as it plays now: the kept copy takes what the engine says that
/// wrote, and nothing else, so the Accept is the person's and never on trial. A picture it
/// wrote (`shots`) is taken whole. In each run's project file (`runs`) the copy takes only the
/// lines an Accept writes there, as `lines(kept, now)` picks them; every other difference in
/// that file, or in any other, stays on trial, whenever it was made. Returns the paths taken.
pub fn keep_written(
    root: &Path,
    kept: &Path,
    runs: &[Wrote],
    shots: &[Wrote],
    lines: impl Fn(&str, &str) -> Option<String>,
) -> IdeResult<Vec<String>> {
    if !kept.is_dir() {
        return Ok(Vec::new());
    }
    let mut taken = Vec::new();
    // The paths come from the engine's words: only plain ones inside the game are taken.
    for Wrote { path, .. } in shots.iter().filter(|wrote| inside(&wrote.path) && wrote.still(root)) {
        let (now, copy_of) = (root.join(path), kept.join(path));
        if now.is_file() && !same(&now, &copy_of) {
            copy(&now, &copy_of)?;
            taken.push(path.clone());
        }
    }
    for Wrote { path, .. } in runs.iter().filter(|wrote| inside(&wrote.path) && wrote.still(root)) {
        let (Ok(now), Ok(copy_text)) =
            (std::fs::read_to_string(root.join(path)), std::fs::read_to_string(kept.join(path)))
        else {
            // A run the kept copy does not have is new on trial: it stays there.
            continue;
        };
        if let Some(edited) = lines(&copy_text, &now).filter(|edited| *edited != copy_text) {
            std::fs::write(kept.join(path), edited)?;
            taken.push(path.clone());
        }
    }
    taken.sort();
    Ok(taken)
}

/// A file the engine says it wrote, by its path in the game and, from an engine that gives it
/// (r146 on), the SHA-256 of the bytes it wrote.
#[derive(Clone, Debug, PartialEq)]
pub struct Wrote {
    pub path: String,
    pub sha256: Option<String>,
}

impl Wrote {
    /// The file is still as the engine wrote it: its bytes hash to the engine's (an engine that
    /// gives no hash is taken at its word). A write that came after it, an agent's in the
    /// seconds the Accept ran, is not the person's and stays on trial.
    fn still(&self, root: &Path) -> bool {
        use sha2::{Digest, Sha256};
        let Some(hash) = &self.sha256 else { return true };
        let Ok(bytes) = std::fs::read(root.join(&self.path)) else { return false };
        Sha256::digest(&bytes).iter().map(|byte| format!("{byte:02x}")).collect::<String>() == hash.to_ascii_lowercase()
    }
}

/// A plain relative path inside the game's folder: no root, drive, `..` or `.` in it.
fn inside(path: &str) -> bool {
    !path.is_empty() && Path::new(path).components().all(|part| matches!(part, std::path::Component::Normal(_)))
}

/// In a folder of rejected files: which paths the rejected change had removed.
const REMOVED_LIST: &str = ".removed";

/// Ends a trial the other way: the files on disk become the kept ones again. What is
/// thrown out goes to `rejected` first, so the person can have it back (`bring_back`).
/// Returns the paths written or removed.
pub fn put_back(root: &Path, kept: &Path, rejected: &Path) -> IdeResult<Vec<String>> {
    if !kept.is_dir() {
        return Err(IdeError::not_found("There is no kept copy of this game to go back to"));
    }
    let found = changes(root, kept);
    if rejected.exists() {
        std::fs::remove_dir_all(rejected)?;
    }
    std::fs::create_dir_all(rejected)?;
    let mut removed = String::new();
    for change in &found {
        match change.kind {
            EngineTrialKind::Removed => {
                removed.push_str(&change.path);
                removed.push('\n');
            }
            _ => copy(&root.join(&change.path), &rejected.join(&change.path))?,
        }
    }
    std::fs::write(rejected.join(REMOVED_LIST), removed)?;
    for change in &found {
        match change.kind {
            EngineTrialKind::Added => std::fs::remove_file(root.join(&change.path))?,
            _ => copy(&kept.join(&change.path), &root.join(&change.path))?,
        }
    }
    Ok(found.into_iter().map(|change| change.path).collect())
}

/// Puts back only the files of `paths` that are on trial: a changed one gets its kept bytes, an
/// added one is removed, a removed one comes back. Everything else stays on trial. Nothing is
/// set aside: the caller notes the files in a step of the undo stack first. Returns what was
/// put back, in path order.
pub fn put_back_files(root: &Path, kept: &Path, paths: &[String]) -> IdeResult<Vec<EngineTrialChange>> {
    if !kept.is_dir() {
        return Err(IdeError::not_found("There is no kept copy of this game to go back to"));
    }
    let found: Vec<EngineTrialChange> =
        changes(root, kept).into_iter().filter(|change| paths.contains(&change.path)).collect();
    for change in &found {
        match change.kind {
            EngineTrialKind::Added => std::fs::remove_file(root.join(&change.path))?,
            _ => copy(&kept.join(&change.path), &root.join(&change.path))?,
        }
    }
    Ok(found)
}

/// Undoes the last `put_back`: the rejected files are on disk again, on trial as before.
/// Returns the paths written or removed; an error when nothing was rejected.
pub fn bring_back(root: &Path, rejected: &Path) -> IdeResult<Vec<String>> {
    let Ok(removed) = std::fs::read_to_string(rejected.join(REMOVED_LIST)) else {
        return Err(IdeError::not_found("No rejected change is kept to bring back"));
    };
    let mut paths = Vec::new();
    for (path, file) in files(rejected) {
        copy(&file, &root.join(&path))?;
        paths.push(path);
    }
    for path in removed.lines().filter(|path| !path.is_empty()) {
        match std::fs::remove_file(root.join(path)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => paths.push(path.to_owned()),
        }
    }
    std::fs::remove_dir_all(rejected)?;
    paths.sort();
    Ok(paths)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &Path, path: &str, text: &str) {
        let file = dir.join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    fn game() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let (root, kept) = (dir.path().join("game"), dir.path().join("kept"));
        write(&root, "game.toml", "scene = \"scene.toml\"");
        write(&root, "main.luau", "local speed = 4");
        write(&root, "art/hero.png", "png");
        write(&root, ".git/HEAD", "ref");
        write(&root, "target/debug/big", "built");
        write(&root, "export/web/game/game.toml", "scene = \"scene.toml\"");
        copy_game(&root, &kept).unwrap();
        (dir, root, kept)
    }

    fn sha(text: &str) -> String {
        use sha2::{Digest, Sha256};
        Sha256::digest(text.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
    }

    fn found(root: &Path, kept: &Path) -> Vec<(String, EngineTrialKind)> {
        changes(root, kept).into_iter().map(|c| (c.path, c.kind)).collect()
    }

    #[test]
    fn a_saved_test_is_kept_as_written_and_what_else_is_on_trial_stays() {
        let (_dir, root, kept) = game();
        // An agent's change waits on trial; then the person saves the test walk_hop.
        write(&root, "main.luau", "local speed = 6");
        write(&root, "walk_hop.toml", "replay = { steps = 90 }");
        write(&root, "tests/walk_hop.run", "recording = []");
        write(&root, "shots/walk_hop-1.png", "png");
        write(&root, "shots/walk_hop-end.png", "png");
        // Not the test's: another name that begins the same, and a picture of another test.
        write(&root, "walk_hopper.toml", "scene = \"scene.toml\"");
        write(&root, "shots/walk_hopper-end.png", "png");
        let kept_paths = keep_test(&root, &kept, "walk_hop").unwrap();
        assert_eq!(
            kept_paths,
            ["shots/walk_hop-1.png", "shots/walk_hop-end.png", "tests/walk_hop.run", "walk_hop.toml"]
        );
        assert_eq!(
            found(&root, &kept),
            [
                ("main.luau".to_owned(), EngineTrialKind::Changed),
                ("shots/walk_hopper-end.png".to_owned(), EngineTrialKind::Added),
                ("walk_hopper.toml".to_owned(), EngineTrialKind::Added),
            ]
        );
        // So the change thrown out is the agent's alone: the saved test stays.
        put_back(&root, &kept, &root.parent().unwrap().join("rejected")).unwrap();
        assert!(root.join("walk_hop.toml").is_file() && root.join("tests/walk_hop.run").is_file());
        assert!(root.join("shots/walk_hop-end.png").is_file());
    }

    #[test]
    fn an_accept_keeps_what_the_engine_wrote_and_an_agents_write_stays_on_trial_whenever_it_came() {
        let (_dir, root, kept) = game();
        write(&root, "game.toml", "scene = \"scene.toml\"\nreplay = 1\n");
        write(&root, "shots/title.png", "old");
        copy_game(&root, &kept).unwrap();
        // An agent's change waits on trial; the person accepts, and while the engine writes,
        // the agent writes again: the script, another line of the project file, another picture.
        write(&root, "main.luau", "local speed = 6");
        write(&root, "game.toml", "title = \"Hop\"\nscene = \"scene.toml\"\nreplay = 2\n");
        write(&root, "shots/title.png", "new");
        write(&root, "shots/other.png", "agent");
        // The engine wrote the end picture, and the agent wrote over it a moment after: its
        // bytes are no longer the engine's, so it is not the person's.
        write(&root, "shots/end.png", "agent's");
        // The engine said it wrote game.toml's checksum and the two pictures, each with its hash.
        let wrote = |path: &str, text: &str| Wrote { path: path.to_owned(), sha256: Some(sha(text)) };
        let game = std::fs::read_to_string(root.join("game.toml")).unwrap();
        let lines = |copy: &str, now: &str| {
            let put = now.lines().find(|line| line.starts_with("replay"))?;
            Some(
                copy.lines()
                    .map(|line| if line.starts_with("replay") { put } else { line })
                    .collect::<Vec<_>>()
                    .join("\n")
                    + "\n",
            )
        };
        let shots = [wrote("shots/title.png", "new"), wrote("shots/end.png", "the engine's")];
        let taken = keep_written(&root, &kept, &[wrote("game.toml", &game)], &shots, lines).unwrap();
        assert_eq!(taken, ["game.toml", "shots/title.png"]);
        assert_eq!(std::fs::read_to_string(kept.join("game.toml")).unwrap(), "scene = \"scene.toml\"\nreplay = 2\n");
        // On trial: the agent's alone, the project file's title among them.
        assert_eq!(
            found(&root, &kept),
            [
                ("game.toml".to_owned(), EngineTrialKind::Changed),
                ("main.luau".to_owned(), EngineTrialKind::Changed),
                ("shots/end.png".to_owned(), EngineTrialKind::Added),
                ("shots/other.png".to_owned(), EngineTrialKind::Added),
            ]
        );
        // Not these: the agent's changes go, the accept stays.
        put_back(&root, &kept, &root.parent().unwrap().join("rejected")).unwrap();
        assert_eq!(std::fs::read_to_string(root.join("game.toml")).unwrap(), "scene = \"scene.toml\"\nreplay = 2\n");
        assert_eq!(std::fs::read_to_string(root.join("shots/title.png")).unwrap(), "new");
        assert!(!root.join("shots/other.png").exists());
    }

    #[test]
    fn a_path_the_engine_names_outside_the_game_is_never_written() {
        let (dir, root, kept) = game();
        write(dir.path(), "outside.png", "theirs");
        write(&root, "shots/ok.png", "new");
        let named = ["../outside.png", "/abs.png", "shots/../../outside.png", "./shots/ok.png", "shots/ok.png"]
            .map(|path| Wrote { path: path.to_owned(), sha256: None });
        let taken = keep_written(&root, &kept, &named, &named, |_, now| Some(now.to_owned())).unwrap();
        assert_eq!(taken, ["shots/ok.png"]);
        assert_eq!(std::fs::read_to_string(dir.path().join("outside.png")).unwrap(), "theirs");
        assert!(!Path::new("/abs.png").exists() && !kept.parent().unwrap().join("outside.png").is_dir());
    }

    #[test]
    fn the_kept_copy_is_the_game_without_hidden_and_built_folders() {
        let (_dir, root, kept) = game();
        assert!(kept.join("art/hero.png").is_file());
        // The game's repository is not copied; what stands there stops git from walking up.
        assert!(kept.join(".git").is_file());
        assert!(std::fs::read_to_string(kept.join(".git")).unwrap().starts_with("gitdir: /nonexistent/"));
        assert!(!kept.join("target").exists());
        assert!(!kept.join("export").exists());
        assert_eq!(found(&root, &kept), []);
        // An export written since is not a change of the game.
        write(&root, "export/desktop/game/game.toml", "scene = \"scene.toml\"");
        assert_eq!(found(&root, &kept), []);
    }

    #[test]
    fn what_differs_from_the_kept_copy_is_on_trial_by_kind() {
        let (_dir, root, kept) = game();
        write(&root, "main.luau", "local speed = 9");
        write(&root, "sounds/new.wav", "wav");
        std::fs::remove_file(root.join("art/hero.png")).unwrap();
        // A change the game does not hold is none.
        write(&root, ".git/HEAD", "other");
        assert_eq!(
            found(&root, &kept),
            [
                ("art/hero.png".to_owned(), EngineTrialKind::Removed),
                ("main.luau".to_owned(), EngineTrialKind::Changed),
                ("sounds/new.wav".to_owned(), EngineTrialKind::Added),
            ]
        );
    }

    #[test]
    fn keeping_takes_the_changes_all_or_by_path() {
        let (_dir, root, kept) = game();
        write(&root, "main.luau", "local speed = 9");
        write(&root, "game.toml", "scene = \"other.toml\"");
        keep(&root, &kept, Some(&["main.luau".to_owned()])).unwrap();
        assert_eq!(found(&root, &kept), [("game.toml".to_owned(), EngineTrialKind::Changed)]);
        std::fs::remove_file(root.join("art/hero.png")).unwrap();
        keep(&root, &kept, None).unwrap();
        assert_eq!(found(&root, &kept), []);
        assert!(!kept.join("art/hero.png").exists());
    }

    #[test]
    fn putting_back_restores_changed_and_removed_files_and_removes_added_ones() {
        let (_dir, root, kept) = game();
        write(&root, "main.luau", "local speed = 9");
        write(&root, "sounds/new.wav", "wav");
        std::fs::remove_file(root.join("art/hero.png")).unwrap();
        let rejected = root.parent().unwrap().join("rejected");
        let back = put_back(&root, &kept, &rejected).unwrap();
        assert_eq!(back, ["art/hero.png", "main.luau", "sounds/new.wav"]);
        assert_eq!(std::fs::read_to_string(root.join("main.luau")).unwrap(), "local speed = 4");
        assert!(root.join("art/hero.png").is_file());
        assert!(!root.join("sounds/new.wav").exists());
        // What the game does not hold is left as it is.
        assert!(root.join(".git/HEAD").is_file());
        assert!(put_back(&root, &root.join("nowhere"), &rejected).is_err());

        // Not this one can be taken back: the rejected change is on trial again, whole.
        let again = bring_back(&root, &rejected).unwrap();
        assert_eq!(again, ["art/hero.png", "main.luau", "sounds/new.wav"]);
        assert_eq!(std::fs::read_to_string(root.join("main.luau")).unwrap(), "local speed = 9");
        assert!(!root.join("art/hero.png").exists());
        assert!(root.join("sounds/new.wav").is_file());
        assert_eq!(found(&root, &kept).len(), 3);
        // Once only: there is nothing left to bring back.
        assert!(bring_back(&root, &rejected).is_err());
    }

    #[test]
    fn files_are_put_back_one_by_one_and_the_rest_stay_on_trial() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, kept) = (tmp.path().join("game"), tmp.path().join("kept"));
        write(&root, "game.toml", "scene = \"demo.toml\"\n");
        write(&root, "demo.luau", "one\n");
        write(&root, "old.luau", "old\n");
        std::fs::create_dir_all(root.join("art")).unwrap();
        std::fs::write(root.join("art/hero.png"), [0x89, b'P', 0xff, 0x00]).unwrap();
        copy_game(&root, &kept).unwrap();
        assert!(put_back_files(&root, &tmp.path().join("none"), &["demo.luau".to_owned()]).is_err());
        write(&root, "demo.luau", "two\n");
        write(&root, "new.luau", "new\n");
        std::fs::remove_file(root.join("old.luau")).unwrap();
        std::fs::write(root.join("art/hero.png"), [0x89, b'P', 0xfe, 0x01, 0x02]).unwrap();
        let paths = |list: &[&str]| list.iter().map(|path| (*path).to_owned()).collect::<Vec<_>>();
        let on_trial = || changes(&root, &kept).into_iter().map(|c| c.path).collect::<Vec<_>>();

        // A path that is not on trial, or leaves the folder, is no file to put back.
        assert!(put_back_files(&root, &kept, &paths(&["game.toml", "../kept/demo.luau"])).unwrap().is_empty());
        assert_eq!(on_trial(), ["art/hero.png", "demo.luau", "new.luau", "old.luau"]);

        let back = put_back_files(&root, &kept, &paths(&["new.luau", "art/hero.png"])).unwrap();
        let said: Vec<_> = back.iter().map(|c| (c.path.as_str(), c.kind)).collect();
        assert_eq!(said, [("art/hero.png", EngineTrialKind::Changed), ("new.luau", EngineTrialKind::Added)]);
        assert_eq!(std::fs::read(root.join("art/hero.png")).unwrap(), [0x89, b'P', 0xff, 0x00]);
        assert!(!root.join("new.luau").exists());
        assert_eq!(on_trial(), ["demo.luau", "old.luau"]);
        assert_eq!(std::fs::read_to_string(root.join("demo.luau")).unwrap(), "two\n", "the rest is as it was");

        let back = put_back_files(&root, &kept, &paths(&["old.luau", "demo.luau"])).unwrap();
        assert_eq!(
            back.iter().map(|c| c.kind).collect::<Vec<_>>(),
            [EngineTrialKind::Changed, EngineTrialKind::Removed]
        );
        assert_eq!(std::fs::read_to_string(root.join("old.luau")).unwrap(), "old\n");
        assert_eq!(std::fs::read_to_string(root.join("demo.luau")).unwrap(), "one\n");
        assert!(on_trial().is_empty());
    }
}
