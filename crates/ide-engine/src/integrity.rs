//! Whether the engine inside the app is as it was put there. The release build writes, beside
//! the engine it puts in the app, `engine.sha256`: the engine's version on its first line
//! (`# 0.0.1 r289 (commit …)`), then each of its files with its number, `<sha256>  <path>`.
//! At launch the app reads each file again and compares; the first that is missing or does not
//! match its number is the damage, said in one sentence on the start screen, and no game is run
//! with it. An engine with no such list (one set in Settings, a development build's, one on
//! PATH) is not checked: nothing says what it should be.
//!
//! A whole read that found the engine whole, with no file moved while it was read, is noted in
//! the person's temporary folder: the list's own number and, for each listed file, its size,
//! times of change, inode and device. A later launch that finds all of them exactly so does not
//! read the 200 MB again. What the note trusts is the file system: any write, replacement,
//! rename or new link of a file moves its change time (`ctime`), which no program short of the
//! machine's administrator can set back. Anyone else can write the note, but a note only ever
//! vouches for files nobody has written since; to make a changed engine pass with one, a
//! program must first be able to write into the engine's folder, and with that it can as well
//! write the list beside the engine, which makes the whole read pass too. So the note lets
//! nothing through that the check without it stopped. It is cleared with the temporary folder:
//! the engine is read whole at least once after each start of the machine.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use specta::Type;

/// The list of the engine's files and their numbers, beside its `frost`.
pub const ENGINE_SUMS: &str = "engine.sha256";

/// The engine inside the app does not match what was put there.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDamage {
    /// The file that does not match, from the engine's folder (`frost`, `players/web/…`).
    pub file: String,
    /// Its number as the list has it (sha256, hex).
    pub expected: String,
    /// Its number now; `None`: the file is not there.
    pub found: Option<String>,
    /// The engine's version as the list names it, when it does.
    pub version: Option<String>,
}

fn sum(file: &Path) -> Option<String> {
    let mut hasher = Sha256::new();
    let mut read = std::fs::File::open(file).ok()?;
    std::io::copy(&mut read, &mut hasher).ok()?;
    Some(hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
}

/// The damage of the engine in `folder` against its list; `None` when it matches, or has no list.
pub fn engine_damage(folder: &Path) -> Option<EngineDamage> {
    let text = std::fs::read_to_string(folder.join(ENGINE_SUMS)).ok()?;
    let mut version = None;
    for line in text.lines() {
        if let Some(said) = line.strip_prefix('#') {
            version.get_or_insert_with(|| said.trim().to_owned());
            continue;
        }
        let Some((expected, file)) = line.split_once("  ") else { continue };
        let (expected, file) = (expected.trim().to_ascii_lowercase(), file.trim());
        if expected.is_empty() || file.is_empty() || file.split('/').any(|part| part == "..") {
            continue;
        }
        let found = sum(&folder.join(file));
        if found.as_deref() != Some(expected.as_str()) {
            return Some(EngineDamage { file: file.to_owned(), expected, found, version });
        }
    }
    None
}

/// [`engine_damage`] of the engine whose tool is `frost`, read once for the files as they are (the
/// list's and the tool's size and time of change): a launch reads the engine once, not each time
/// it is asked about.
pub fn frost_damage(frost: &Path) -> Option<EngineDamage> {
    type Key = (PathBuf, Option<std::time::SystemTime>, Option<std::time::SystemTime>, u64);
    type Read = std::collections::HashMap<Key, Option<EngineDamage>>;
    static READ: std::sync::Mutex<Option<Read>> = std::sync::Mutex::new(None);
    let folder = frost.parent()?;
    let list = std::fs::metadata(folder.join(ENGINE_SUMS)).ok()?;
    let tool = std::fs::metadata(frost).ok();
    let key = (
        folder.to_owned(),
        list.modified().ok(),
        tool.as_ref().and_then(|t| t.modified().ok()),
        tool.map_or(0, |t| t.len()),
    );
    if let Some(known) = READ.lock().ok()?.get_or_insert_with(Read::new).get(&key) {
        return known.clone();
    }
    let said = damage_unless_noted(folder);
    READ.lock().ok()?.get_or_insert_with(Read::new).insert(key, said.clone());
    said
}

/// Where the last whole read of the engine in `folder` that found it whole is noted: the
/// person's own temporary folder, so it is read whole again at least once each time the
/// machine starts.
fn checked_note(folder: &Path) -> PathBuf {
    let name: String =
        Sha256::digest(folder.to_string_lossy().as_bytes()).iter().take(16).map(|b| format!("{b:02x}")).collect();
    std::env::temp_dir().join("coldwave-engine-checked").join(name)
}

/// Each listed file as the file system has it, without reading it: its size, its times of
/// change (`ctime` moves with any write or rename and cannot be set back by a program) and
/// its inode, after the list's own number. `None` where the system does not say them.
#[cfg(unix)]
fn as_it_is(folder: &Path) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    let list = std::fs::read(folder.join(ENGINE_SUMS)).ok()?;
    let mut said = format!("{}\n", Sha256::digest(&list).iter().map(|b| format!("{b:02x}")).collect::<String>());
    for line in String::from_utf8_lossy(&list).lines() {
        let Some((_, file)) = line.split_once("  ") else { continue };
        let file = file.trim();
        if line.starts_with('#') || file.is_empty() || file.split('/').any(|part| part == "..") {
            continue;
        }
        let m = std::fs::symlink_metadata(folder.join(file)).ok()?;
        said.push_str(&format!(
            "{} {}.{} {}.{} {} {} {file}\n",
            m.len(),
            m.mtime(),
            m.mtime_nsec(),
            m.ctime(),
            m.ctime_nsec(),
            m.ino(),
            m.dev()
        ));
    }
    Some(said)
}

#[cfg(not(unix))]
fn as_it_is(_folder: &Path) -> Option<String> {
    None
}

/// [`engine_damage`], unless a whole read found the engine whole with every file exactly as it
/// is now; a whole read that finds it whole is noted.
fn damage_unless_noted(folder: &Path) -> Option<EngineDamage> {
    let Some(before) = as_it_is(folder) else { return engine_damage(folder) };
    if std::fs::read_to_string(checked_note(folder)).is_ok_and(|noted| noted == before) {
        return None;
    }
    let said = engine_damage(folder);
    if said.is_none() {
        note_if_unmoved(folder, &before);
    }
    said
}

/// Notes the files as they were before a whole read found them whole, only when none has moved
/// since: a file written while it was being read is read again the next time.
fn note_if_unmoved(folder: &Path, before: &str) {
    let note = checked_note(folder);
    if as_it_is(folder).as_deref() == Some(before)
        && let Some(parent) = note.parent()
        && std::fs::create_dir_all(parent).is_ok()
    {
        let _ = std::fs::write(note, before);
    }
}

/// The sentence a damaged engine is refused with, where a game would have started.
pub fn damage_words(damage: &EngineDamage) -> String {
    format!("The engine inside the app is damaged: {} does not match its number, so no game can run", damage.file)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (name, text) in files {
            let file = dir.path().join(name);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, text).unwrap();
        }
        dir
    }

    fn list(dir: &Path, names: &[&str]) {
        let mut text = String::from("# 0.0.1 r289 (commit 81e5253ccd10)\n");
        for name in names {
            text.push_str(&format!("{}  {name}\n", sum(&dir.join(name)).unwrap()));
        }
        std::fs::write(dir.join(ENGINE_SUMS), text).unwrap();
    }

    #[test]
    fn an_engine_as_it_was_put_there_has_no_damage() {
        let dir = engine(&[("frost", "the tool"), ("players/web/index.html", "a page")]);
        list(dir.path(), &["frost", "players/web/index.html"]);
        assert_eq!(engine_damage(dir.path()), None);
    }

    #[test]
    fn an_engine_with_no_list_is_not_checked() {
        let dir = engine(&[("frost", "the tool")]);
        assert_eq!(engine_damage(dir.path()), None);
    }

    #[test]
    fn a_changed_file_is_the_damage_with_both_numbers_and_the_version() {
        let dir = engine(&[("frost", "the tool"), ("players/web/index.html", "a page")]);
        list(dir.path(), &["frost", "players/web/index.html"]);
        let expected = sum(&dir.path().join("players/web/index.html")).unwrap();
        std::fs::write(dir.path().join("players/web/index.html"), "another page").unwrap();
        let damage = engine_damage(dir.path()).unwrap();
        assert_eq!(damage.file, "players/web/index.html");
        assert_eq!(damage.expected, expected);
        assert_eq!(damage.found, sum(&dir.path().join("players/web/index.html")));
        assert_eq!(damage.version.as_deref(), Some("0.0.1 r289 (commit 81e5253ccd10)"));
        assert_eq!(
            damage_words(&damage),
            "The engine inside the app is damaged: players/web/index.html does not match its number, so no game can run"
        );
    }

    #[test]
    fn a_missing_file_is_the_damage_with_no_number_found() {
        let dir = engine(&[("frost", "the tool")]);
        list(dir.path(), &["frost"]);
        std::fs::remove_file(dir.path().join("frost")).unwrap();
        let damage = engine_damage(dir.path()).unwrap();
        assert_eq!((damage.file.as_str(), damage.found), ("frost", None));
    }

    fn noted(dir: &Path) -> bool {
        std::fs::read_to_string(checked_note(dir)).is_ok_and(|noted| Some(noted) == as_it_is(dir))
    }

    #[cfg(unix)]
    #[test]
    fn a_whole_read_is_noted_and_any_change_to_a_file_reads_it_again() {
        let dir = engine(&[("frost", "the tool"), ("players/web/index.html", "a page")]);
        list(dir.path(), &["frost", "players/web/index.html"]);
        assert!(!noted(dir.path()));
        assert_eq!(damage_unless_noted(dir.path()), None);
        assert!(noted(dir.path()));
        // The same size, written again: its change time moved, so it is read whole again.
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(dir.path().join("players/web/index.html"), "a PAGE").unwrap();
        assert!(!noted(dir.path()));
        assert!(damage_unless_noted(dir.path()).is_some());
        let _ = std::fs::remove_file(checked_note(dir.path()));
    }

    #[cfg(unix)]
    #[test]
    fn a_file_written_while_the_engine_is_read_is_not_noted() {
        let dir = engine(&[("frost", "the tool")]);
        list(dir.path(), &["frost"]);
        let before = as_it_is(dir.path()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(dir.path().join("frost"), "the tool").unwrap();
        note_if_unmoved(dir.path(), &before);
        assert!(std::fs::read_to_string(checked_note(dir.path())).is_err());
        assert_eq!(damage_unless_noted(dir.path()), None);
        assert!(noted(dir.path()));
        let _ = std::fs::remove_file(checked_note(dir.path()));
    }

    #[test]
    fn a_line_that_climbs_out_of_the_folder_is_not_read() {
        let dir = engine(&[("frost", "the tool")]);
        std::fs::write(dir.path().join(ENGINE_SUMS), "00  ../secret\n").unwrap();
        assert_eq!(engine_damage(dir.path()), None);
    }

    #[test]
    fn the_engine_inside_the_app_damaged_is_refused_in_one_sentence() {
        let dir = engine(&[("frost", "the tool")]);
        list(dir.path(), &["frost"]);
        let places = crate::ColdwavePlaces { app: Some(dir.path().join("frost")), dev: None, path: None };
        assert_eq!(crate::find_frost(None, &places).unwrap().from, crate::ColdwaveFrom::App);
        std::fs::write(dir.path().join("frost"), "another tool").unwrap();
        let refused = crate::find_frost(None, &places).unwrap_err();
        assert_eq!(
            refused.message,
            "The engine inside the app is damaged: frost does not match its number, so no game can run"
        );
    }
}
