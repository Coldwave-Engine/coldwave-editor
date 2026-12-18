//! A conversation started in a copy of the game: its hand is the copy's (`copy.make {for}`),
//! and joins by the file the engine wrote for that hand alone, put at the conversation's own
//! path as a hand's file is (`hand_file`). The engine's own file is deleted once copied. Such a
//! conversation is never given a token to the person's game afterwards: not when its session
//! starts again, not when the game is started again, not when its copy is dropped (its hand
//! is then refused by the engine, and its file is taken away).

use super::{Mutex, OnceLock, conversation_files, conversation_path, hands, joinable, write_conversation_file};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// The copy each conversation is in, by its game and its tag; kept after its copy is dropped.
fn copy_tags() -> &'static Mutex<HashMap<(PathBuf, String), String>> {
    static TAGS: OnceLock<Mutex<HashMap<(PathBuf, String), String>>> = OnceLock::new();
    TAGS.get_or_init(Mutex::default)
}

/// Whether the conversation `tag` was started in a copy of the game of `project`.
pub(crate) fn in_copy(project: &Path, tag: &str) -> bool {
    copy_tags().lock().contains_key(&(project.to_path_buf(), tag.to_owned()))
}

/// The conversation `tag`'s join file while it is in a copy (none once the copy is dropped).
pub(crate) fn copy_file(project: &Path, tag: &str) -> Option<PathBuf> {
    if !in_copy(project, tag) {
        return None;
    }
    let file = conversation_files().lock().get(&(project.to_path_buf(), tag.to_owned())).cloned()?;
    file.exists().then_some(file)
}

/// The engine made the copy `copy` for the conversation `tag` and wrote its hand's join file at
/// `written`: it is copied to the conversation's own path and deleted there. The path, or none
/// when the game cannot be joined by files or the copy could not be written.
pub(crate) fn copy_hand_file(
    project: &Path,
    tag: &str,
    copy: &str,
    written: &Path,
    hand: Option<i64>,
) -> Option<PathBuf> {
    let files = joinable(project).and_then(|join| join.files);
    let file = files.as_ref().and_then(|files| conversation_path(project, &files.plans, files, tag));
    let copied = file.as_ref().map(|file| write_conversation_file(file, written));
    // Only what the engine wrote beside the session's file is ours to delete; it goes whatever
    // came of the copy, so the token is on the disk only at the conversation's path.
    if files.as_ref().is_some_and(|files| written.parent() == files.session.parent())
        && let Err(why) = std::fs::remove_file(written)
    {
        tracing::warn!(file = %written.display(), %why, "a copy's join file could not be deleted once copied");
    }
    copy_tags().lock().insert((project.to_path_buf(), tag.to_owned()), copy.to_owned());
    let file = file?;
    copied?.ok()?;
    conversation_files().lock().insert((project.to_path_buf(), tag.to_owned()), file.clone());
    if let Some(hand) = hand {
        hands().lock().insert((project.to_path_buf(), tag.to_owned()), hand);
    }
    Some(file)
}

/// The copy `copy` was dropped: the join file of the conversation in it is taken away. The
/// conversation stays one that was in a copy, so it is never given the person's game instead.
pub(crate) fn copy_dropped(project: &Path, copy: &str) {
    let tags: Vec<String> = copy_tags()
        .lock()
        .iter()
        .filter(|((game, _), name)| game.as_path() == project && name.as_str() == copy)
        .map(|((_, tag), _)| tag.clone())
        .collect();
    for tag in tags {
        if let Some(file) = conversation_files().lock().remove(&(project.to_path_buf(), tag.clone())) {
            let _ = std::fs::remove_file(file);
        }
    }
}

/// The copy `copy` was given to the conversation `to`: the conversation it was in before has its
/// file taken away and stays one that was in a copy, so it joins nothing, never the person's game.
pub(crate) fn copy_given(project: &Path, copy: &str, to: &str) {
    let before: Vec<String> = copy_tags()
        .lock()
        .iter()
        .filter(|((game, tag), name)| game.as_path() == project && name.as_str() == copy && tag.as_str() != to)
        .map(|((_, tag), _)| tag.clone())
        .collect();
    for tag in before {
        if let Some(file) = conversation_files().lock().remove(&(project.to_path_buf(), tag.clone())) {
            let _ = std::fs::remove_file(file);
        }
        copy_tags().lock().insert((project.to_path_buf(), tag), String::new());
    }
}
