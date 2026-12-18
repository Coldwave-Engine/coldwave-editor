//! One change of a file on trial decided by itself: a run of lines that differs between the
//! kept text and the text on disk is put back (the kept lines return in the file on disk) or
//! kept (the kept copy gains the lines on disk), and the file's other changes stay on trial.
//!
//! A change is named by where it stands in both texts when it was read: its lines on disk
//! (`at`, `added`) and the kept lines they stand for (`was`, `removed`), as a line diff of the
//! two gives them. Deciding one change moves the others of the file (the lines after it stand
//! higher or lower in one text); a place read before is followed through the decisions made
//! since ([`Decided`], in order), so a change keeps its name while the others of its file are
//! decided. A place that is no change of the file as it now is, nor after those decisions
//! (the file moved under it), is refused in words and nothing is written: taking a true change
//! away leaves exactly its lines fewer to differ, and that is what is checked, whichever line
//! diff found it. (A part of a change, such as its lines put in without its lines taken out,
//! passes the same check: it is a change too.)

use std::path::Path;

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::trial_text::{line_counts, text};

/// Where one change of a file on trial stands. Lines count from 1.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTrialPlace {
    /// The line of the text on disk it begins at: its first line put in, or, when it only
    /// takes lines out, the line they stood before.
    pub at: u32,
    /// How many lines of the text on disk, from `at`, were put in.
    pub added: u32,
    /// The line of the kept text its first line taken out is, or, when it only puts lines
    /// in, the line they would stand before.
    pub was: u32,
    /// How many lines of the kept text, from `was`, were taken out.
    pub removed: u32,
}

/// One change of a file decided by itself before: where it stood when it was decided, and
/// whether it was put back (else kept).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Decided {
    pub place: EngineTrialPlace,
    pub put_back: bool,
}

/// Where the change read at `place` stands after `since` were decided, in that order. Put
/// back, a change moves the lines after it on disk by the lines it took out less the lines it
/// put in; kept, it moves the kept lines after it the same way. None when the place is one of
/// those decided (it is decided already) or runs into one.
pub fn followed(place: EngineTrialPlace, since: &[Decided]) -> Option<EngineTrialPlace> {
    let mut now = place;
    for one in since {
        let d = one.place;
        // The side the decision wrote: the text on disk for a put back, the kept text for a keep.
        let (line, from, length, by) = if one.put_back {
            (&mut now.at, d.at, d.added, i64::from(d.removed) - i64::from(d.added))
        } else {
            (&mut now.was, d.was, d.removed, i64::from(d.added) - i64::from(d.removed))
        };
        if *line == from {
            return None;
        }
        if *line > from {
            if *line < from + length {
                return None;
            }
            *line = u32::try_from(i64::from(*line) + by).ok().filter(|line| *line > 0)?;
        }
    }
    Some(now)
}

/// `into` with its `at.1` lines from line `at.0` replaced by the `from.1` lines of `other`
/// from line `from.0`. None when a run is not inside its text.
fn spliced(into: &str, at: (u32, u32), other: &str, from: (u32, u32)) -> Option<String> {
    let run = |text: &str, (first, count): (u32, u32)| {
        let lines = text.split_inclusive('\n').count();
        let start = (first as usize).checked_sub(1)?;
        (start + count as usize <= lines).then_some(start..start + count as usize)
    };
    let (here, there) = (run(into, at)?, run(other, from)?);
    let (mine, theirs): (Vec<&str>, Vec<&str>) =
        (into.split_inclusive('\n').collect(), other.split_inclusive('\n').collect());
    let lines: Vec<&str> = mine[..here.start].iter().chain(&theirs[there]).chain(&mine[here.end..]).copied().collect();
    let mut text = String::with_capacity(into.len() + other.len());
    for (i, line) in lines.iter().enumerate() {
        text.push_str(line);
        // A text's last line may end without a line's end; in the middle it gets one.
        if i + 1 < lines.len() && !line.ends_with('\n') {
            text.push('\n');
        }
    }
    Some(text)
}

/// The text one side becomes when the change at `place` is decided, and whether the file then
/// differs no more. `put_back`: the text on disk gets the kept lines; else the kept text gets
/// the lines on disk.
fn decided(
    path: &str,
    before: &str,
    after: &str,
    place: EngineTrialPlace,
    put_back: bool,
) -> IdeResult<(String, bool)> {
    let moved = || {
        IdeError::invalid(format!(
            "{path} is no longer as it was when this change was read, so nothing was changed: read its changes again"
        ))
    };
    let far =
        || IdeError::invalid(format!("{path} differs in too many lines to decide one change of it: decide the file"));
    let (on_disk, kept) = ((place.at, place.added), (place.was, place.removed));
    if place.added + place.removed == 0 {
        return Err(moved());
    }
    let (added, removed) = line_counts(before, after).ok_or_else(far)?;
    let new = if put_back { spliced(after, on_disk, before, kept) } else { spliced(before, kept, after, on_disk) };
    let new = new.ok_or_else(moved)?;
    let left = if put_back { line_counts(before, &new) } else { line_counts(&new, after) }.ok_or_else(far)?;
    // A true change taken away leaves exactly its lines fewer that differ.
    if (added.checked_sub(place.added), removed.checked_sub(place.removed)) != (Some(left.0), Some(left.1)) {
        return Err(moved());
    }
    Ok((new, left == (0, 0)))
}

fn sides(root: &Path, kept: &Path, path: &str) -> IdeResult<(String, String)> {
    let file = text(root, kept, path)?;
    if !file.text {
        return Err(IdeError::invalid(format!("{path} is not text: it is kept or put back whole")));
    }
    Ok((file.before.unwrap_or_default(), file.after.unwrap_or_default()))
}

/// The text one side becomes when the change read at `place` is decided now, the place it
/// stands at now, and whether the file then differs no more: the place as it is, else as the
/// decisions of `since` moved it (the latest alone, the latest two, ... all of them).
fn found(
    root: &Path,
    kept: &Path,
    path: &str,
    place: EngineTrialPlace,
    since: &[Decided],
    put_back: bool,
) -> IdeResult<(EngineTrialPlace, String, bool)> {
    let (before, after) = sides(root, kept, path)?;
    let first = match decided(path, &before, &after, place, put_back) {
        Ok((new, whole)) => return Ok((place, new, whole)),
        Err(e) => e,
    };
    for from in (0..since.len()).rev() {
        let Some(now) = followed(place, &since[from..]) else { continue };
        if let Ok((new, whole)) = decided(path, &before, &after, now, put_back) {
            return Ok((now, new, whole));
        }
    }
    Err(first)
}

/// Puts back the one change of `path` read at `place` (`since`: the changes of the file decided
/// by themselves since it may have been read, in order): the kept lines return in the file on
/// disk. When that was the file's last change, the file is as the kept one to the byte (one
/// that was added is removed). Answers where the change stood now. Nothing is noted here: the
/// caller notes the file in a step first.
pub fn put_back(
    root: &Path,
    kept: &Path,
    path: &str,
    place: EngineTrialPlace,
    since: &[Decided],
) -> IdeResult<EngineTrialPlace> {
    let (now, new, whole) = found(root, kept, path, place, since, true)?;
    if whole {
        crate::trial::put_back_files(root, kept, &[path.to_owned()])?;
    } else {
        std::fs::write(root.join(path), new)?;
    }
    Ok(now)
}

/// Keeps the one change of `path` read at `place` (`since` as for [`put_back`]): the kept
/// copy gains the lines on disk. When that was the file's last change, the kept copy has the
/// file as it is on disk, to the byte. Answers where the change stood now.
pub fn keep(
    root: &Path,
    kept: &Path,
    path: &str,
    place: EngineTrialPlace,
    since: &[Decided],
) -> IdeResult<EngineTrialPlace> {
    let (now, new, whole) = found(root, kept, path, place, since, false)?;
    if whole {
        crate::trial::keep(root, kept, Some(&[path.to_owned()]))?;
    } else {
        std::fs::write(kept.join(path), new)?;
    }
    Ok(now)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEPT: &str = "local speed = 1\nlocal jump = 5\n\nfunction step()\n    move(speed)\nend\n";
    const TRIAL: &str =
        "local speed = 2\nlocal jump = 5\n\nfunction step()\n    move(speed)\n    hop(jump)\nend\n-- done";
    const SPEED: EngineTrialPlace = EngineTrialPlace { at: 1, added: 1, was: 1, removed: 1 };
    const HOP: EngineTrialPlace = EngineTrialPlace { at: 6, added: 1, was: 6, removed: 0 };
    const DONE: EngineTrialPlace = EngineTrialPlace { at: 8, added: 1, was: 7, removed: 0 };

    fn game() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let (root, kept) = (tmp.path().join("game"), tmp.path().join("kept"));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
        std::fs::write(root.join("main.luau"), KEPT).unwrap();
        crate::copy_game(&root, &kept).unwrap();
        std::fs::write(root.join("main.luau"), TRIAL).unwrap();
        (tmp, root, kept)
    }

    fn read(file: &Path) -> String {
        std::fs::read_to_string(file).unwrap()
    }

    #[test]
    fn one_change_is_put_back_and_another_kept_and_the_rest_stays_on_trial() {
        let (_tmp, root, kept) = game();
        let file = "main.luau";
        // The middle change goes back: the kept text had no such line, so the line goes.
        put_back(&root, &kept, file, HOP, &[]).unwrap();
        assert_eq!(read(&root.join(file)), TRIAL.replace("    hop(jump)\n", ""));
        assert_eq!(read(&kept.join(file)), KEPT, "putting back never writes the kept copy");
        assert_eq!(text(&root, &kept, file).unwrap().added, Some(2));
        // The first is kept: the kept copy gains it, the file on disk is not written.
        keep(&root, &kept, file, SPEED, &[]).unwrap();
        assert_eq!(read(&kept.join(file)), KEPT.replace("speed = 1", "speed = 2"));
        assert_eq!(read(&root.join(file)), TRIAL.replace("    hop(jump)\n", ""));
        let left = text(&root, &kept, file).unwrap();
        assert_eq!((left.added, left.removed), (Some(1), Some(0)));
        // The last one, which now stands a line higher on disk: kept, and the file leaves the
        // trial with the kept copy byte for byte as the file on disk (no line's end at its end).
        let done = EngineTrialPlace { at: 7, ..DONE };
        keep(&root, &kept, file, done, &[]).unwrap();
        assert_eq!(std::fs::read(kept.join(file)).unwrap(), std::fs::read(root.join(file)).unwrap());
        assert!(text(&root, &kept, file).is_err(), "no longer on trial");
    }

    #[test]
    fn a_change_keeps_its_name_while_the_others_of_its_file_are_decided() {
        let (_tmp, root, kept) = game();
        let file = "main.luau";
        let mut since = Vec::new();
        // Read once: the three changes. The middle one is put back, which moves the last a line up on disk.
        assert_eq!(put_back(&root, &kept, file, HOP, &since).unwrap(), HOP);
        since.push(Decided { place: HOP, put_back: true });
        // The first is kept by the name it was read by: before the others, it stands where it stood.
        assert_eq!(keep(&root, &kept, file, SPEED, &since).unwrap(), SPEED);
        since.push(Decided { place: SPEED, put_back: false });
        // A change decided already is no change to decide again: refused, nothing written.
        let was = (read(&root.join(file)), read(&kept.join(file)));
        for place in [HOP, SPEED] {
            let said = put_back(&root, &kept, file, place, &since).unwrap_err();
            assert!(said.message.contains("no longer as it was"), "{}", said.message);
        }
        assert_eq!((read(&root.join(file)), read(&kept.join(file))), was);
        // The last, by the numbers read before both: followed to where it stands now and kept,
        // and the file leaves the trial with the kept copy as the file on disk, to the byte.
        assert_eq!(keep(&root, &kept, file, DONE, &since).unwrap(), EngineTrialPlace { at: 7, ..DONE });
        assert_eq!(std::fs::read(kept.join(file)).unwrap(), std::fs::read(root.join(file)).unwrap());
        assert_eq!(read(&root.join(file)), TRIAL.replace("    hop(jump)\n", ""));
    }

    #[test]
    fn a_place_is_followed_through_the_decisions_after_it_and_not_into_one() {
        let place = |at, added, was, removed| EngineTrialPlace { at, added, was, removed };
        // Put back 2 lines put in for 1 taken out at line 3: what follows on disk is a line higher.
        let back = Decided { place: place(3, 2, 3, 1), put_back: true };
        // Kept: 1 line put in at 10 for 3 taken out of the kept text at 9: the kept lines after it are 2 higher.
        let keep = Decided { place: place(10, 1, 9, 3), put_back: false };
        assert_eq!(followed(place(20, 1, 19, 0), &[back, keep]), Some(place(19, 1, 17, 0)));
        assert_eq!(followed(place(1, 1, 1, 1), &[back, keep]), Some(place(1, 1, 1, 1)), "before both: where it was");
        assert_eq!(followed(place(3, 2, 3, 1), &[back]), None, "decided already");
        assert_eq!(followed(place(4, 1, 3, 0), &[back]), None, "inside one decided");
        assert_eq!(followed(place(5, 1, 4, 0), &[back]), Some(place(4, 1, 4, 0)));
    }

    #[test]
    fn a_place_the_file_moved_under_is_refused_in_words_and_nothing_is_written() {
        let (_tmp, root, kept) = game();
        let file = "main.luau";
        let same = |root: &Path, kept: &Path| (read(&root.join(file)), read(&kept.join(file)));
        let was = same(&root, &kept);
        let refused = |place| {
            let said = [
                put_back(&root, &kept, file, place, &[]).unwrap_err(),
                keep(&root, &kept, file, place, &[]).unwrap_err(),
            ];
            assert!(
                said.iter().all(|e| e.message.contains("no longer as it was when this change was read")),
                "{said:?}"
            );
            assert_eq!(same(&root, &kept), was);
        };
        // Lines that do not differ, a run past the text's end, a line 0, a change with no lines.
        refused(EngineTrialPlace { at: 2, added: 1, was: 2, removed: 1 });
        refused(EngineTrialPlace { at: 8, added: 3, was: 7, removed: 0 });
        refused(EngineTrialPlace { at: 0, added: 1, was: 1, removed: 1 });
        refused(EngineTrialPlace { at: 1, added: 0, was: 1, removed: 0 });
        // The file is written under a place read before: a line put in above moves every change down.
        std::fs::write(root.join(file), format!("-- a note\n{TRIAL}")).unwrap();
        let said = put_back(&root, &kept, file, HOP, &[]).unwrap_err();
        assert!(said.message.starts_with("main.luau is no longer as it was"), "{}", said.message);
        // Read again, it is decided where it stands now.
        put_back(&root, &kept, file, EngineTrialPlace { at: 7, ..HOP }, &[]).unwrap();
        assert!(!read(&root.join(file)).contains("hop(jump)"));
        // A file that is not on trial, and one that is not text.
        assert!(put_back(&root, &kept, "game.toml", SPEED, &[]).is_err());
        std::fs::write(root.join("hero.png"), [0x89, b'P', 0xff, 0xfe]).unwrap();
        let said =
            keep(&root, &kept, "hero.png", EngineTrialPlace { at: 1, added: 1, was: 1, removed: 0 }, &[]).unwrap_err();
        assert!(said.message.contains("is not text"), "{}", said.message);
    }

    #[test]
    fn a_file_added_or_removed_is_one_change_and_deciding_it_decides_the_file() {
        let (_tmp, root, kept) = game();
        std::fs::write(root.join("new.luau"), "a\nb\n").unwrap();
        std::fs::remove_file(root.join("main.luau")).unwrap();
        // The added file's one change put back: the file is removed.
        put_back(&root, &kept, "new.luau", EngineTrialPlace { at: 1, added: 2, was: 1, removed: 0 }, &[]).unwrap();
        assert!(!root.join("new.luau").exists());
        // The removed file's one change put back: it is there again; kept instead, the kept copy lets it go.
        let all = EngineTrialPlace { at: 1, added: 0, was: 1, removed: 6 };
        put_back(&root, &kept, "main.luau", all, &[]).unwrap();
        assert_eq!(read(&root.join("main.luau")), KEPT);
        std::fs::remove_file(root.join("main.luau")).unwrap();
        keep(&root, &kept, "main.luau", all, &[]).unwrap();
        assert!(!kept.join("main.luau").exists());
    }
}
