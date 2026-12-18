//! A change on trial as text: for one file that differs from the kept copy, the kept text
//! and the text on disk, and how many lines differ, counted as a line diff counts them (the
//! fewest lines to take out and put in). A picture or a sound has no text and no counts.

use std::collections::HashMap;
use std::path::Path;

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::types::{EngineTrialChange, EngineTrialKind};

/// A file changed on trial, as text: the kept one (`before`) and the one on disk (`after`),
/// and how many lines differ. A side is none when the file is not there on it (added,
/// removed), and both are when a side is not text or is too long to show.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTrialText {
    /// Relative to the game's folder, with `/` between folders.
    pub path: String,
    pub kind: EngineTrialKind,
    /// False for a picture, a sound, or a text too long: no text and no counts then.
    pub text: bool,
    pub before: Option<String>,
    pub after: Option<String>,
    /// Lines the file on disk has that the kept one has not, and the other way round.
    pub added: Option<u32>,
    pub removed: Option<u32>,
}

/// How many lines one file on trial differs by; none for a file that is not text.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTrialCount {
    pub path: String,
    pub kind: EngineTrialKind,
    pub added: Option<u32>,
    pub removed: Option<u32>,
}

/// A longer file is not shown as text.
const LONGEST_TEXT: u64 = 2 * 1024 * 1024;
/// Texts that differ by more lines than this are not counted: the count would take too long.
const MOST_DIFFERING: usize = 20_000;

/// The file as text, when it is there, is text and is not too long.
fn text_of(file: &Path) -> Option<String> {
    if std::fs::metadata(file).ok()?.len() > LONGEST_TEXT {
        return None;
    }
    String::from_utf8(std::fs::read(file).ok()?).ok()
}

/// How many lines `after` has that `before` has not, and the other way round: the fewest
/// lines put in and taken out that turn one into the other. `None` past [`MOST_DIFFERING`].
pub fn line_counts(before: &str, after: &str) -> Option<(u32, u32)> {
    // Lines as numbers: the same line is the same number, so comparing is cheap.
    fn ids<'a>(text: &'a str, known: &mut HashMap<&'a str, u32>) -> Vec<u32> {
        text.lines()
            .map(|line| {
                let next = known.len() as u32;
                *known.entry(line).or_insert(next)
            })
            .collect()
    }
    let mut known = HashMap::new();
    let (a, b) = (ids(before, &mut known), ids(after, &mut known));
    let head = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let (a, b) = (&a[head..], &b[head..]);
    let tail = a.iter().rev().zip(b.iter().rev()).take_while(|(x, y)| x == y).count();
    let (a, b) = (&a[..a.len() - tail], &b[..b.len() - tail]);
    let differing = differing(a, b)?;
    // Every differing line is one put in or one taken out, and the lengths say how many of
    // each: the edit is never shorter than the difference in length.
    let added = (differing + b.len()).saturating_sub(a.len()) / 2;
    Some((u32::try_from(added).ok()?, u32::try_from(differing - added).ok()?))
}

/// The length of the shortest edit between `a` and `b` (Myers): lines put in plus lines taken out.
fn differing(a: &[u32], b: &[u32]) -> Option<usize> {
    let (n, m) = (a.len() as isize, b.len() as isize);
    let most = (n + m) as usize;
    if most == 0 {
        return Some(0);
    }
    let reach = most.min(MOST_DIFFERING) as isize;
    let mut furthest = vec![0isize; 2 * reach as usize + 3];
    let at = |k: isize| (k + reach + 1) as usize;
    for d in 0..=reach {
        let mut k = -d;
        while k <= d {
            let mut x = if k == -d || (k != d && furthest[at(k - 1)] < furthest[at(k + 1)]) {
                furthest[at(k + 1)]
            } else {
                furthest[at(k - 1)] + 1
            };
            let mut y = x - k;
            while x < n && y < m && a[x as usize] == b[y as usize] {
                x += 1;
                y += 1;
            }
            furthest[at(k)] = x;
            if x >= n && y >= m {
                return Some(d as usize);
            }
            k += 2;
        }
    }
    None
}

fn counted(root: &Path, kept: &Path, change: &EngineTrialChange) -> EngineTrialText {
    let side = |tree: &Path, there: bool| there.then(|| text_of(&tree.join(&change.path)));
    let before = side(kept, change.kind != EngineTrialKind::Added);
    let after = side(root, change.kind != EngineTrialKind::Removed);
    // A side that is there and is not text: nothing of the file is shown as text.
    let text = before != Some(None) && after != Some(None);
    let (before, after) = if text { (before.flatten(), after.flatten()) } else { (None, None) };
    let counts = text.then(|| line_counts(before.as_deref().unwrap_or(""), after.as_deref().unwrap_or(""))).flatten();
    EngineTrialText {
        path: change.path.clone(),
        kind: change.kind,
        text,
        before,
        after,
        added: counts.map(|(added, _)| added),
        removed: counts.map(|(_, removed)| removed),
    }
}

/// The file `path` (relative to the game's folder, `/` between folders) of the change on
/// trial, as text before and after. An error for a file that does not differ from the kept one.
pub fn text(root: &Path, kept: &Path, path: &str) -> IdeResult<EngineTrialText> {
    let change = crate::trial::changes(root, kept)
        .into_iter()
        .find(|change| change.path == path)
        .ok_or_else(|| IdeError::not_found(format!("{path} is not changed on trial")))?;
    Ok(counted(root, kept, &change))
}

/// Every file of the change on trial with how many lines it differs by, in path order.
pub fn counts(root: &Path, kept: &Path) -> Vec<EngineTrialCount> {
    crate::trial::changes(root, kept)
        .iter()
        .map(|change| {
            let said = counted(root, kept, change);
            EngineTrialCount { path: said.path, kind: said.kind, added: said.added, removed: said.removed }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_counted_as_a_line_diff_counts_them() {
        assert_eq!(line_counts("", ""), Some((0, 0)));
        assert_eq!(line_counts("a\nb\nc\n", "a\nb\nc\n"), Some((0, 0)));
        assert_eq!(line_counts("", "a\nb\n"), Some((2, 0)));
        assert_eq!(line_counts("a\nb\n", ""), Some((0, 2)));
        // One line changed is one out and one in; a line put in the middle is one in.
        assert_eq!(line_counts("a\nb\nc\n", "a\nB\nc\n"), Some((1, 1)));
        assert_eq!(line_counts("a\nc\n", "a\nb\nc\n"), Some((1, 0)));
        assert_eq!(line_counts("a\nb\nc\nd\n", "b\nd\ne\nf\n"), Some((2, 2)));
        // Lines moved are taken out and put in; the same lines twice are still themselves.
        assert_eq!(line_counts("x\ny\nx\ny\n", "y\nx\ny\nx\n"), Some((1, 1)));
        assert_eq!(line_counts("a\r\nb\r\n", "a\nb\n"), Some((0, 0)));
        // Too different to count in time: no number, never a wrong one.
        let (long, other) = ("a\n".repeat(MOST_DIFFERING), "b\n".repeat(MOST_DIFFERING));
        assert_eq!(line_counts(&long, &other), None);
        assert_eq!(line_counts(&long, &format!("{long}b\n")), Some((1, 0)));
    }

    #[test]
    fn a_file_on_trial_is_read_before_and_after_with_its_counts() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, kept) = (tmp.path().join("game"), tmp.path().join("kept"));
        std::fs::create_dir_all(root.join("art")).unwrap();
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
        std::fs::write(root.join("demo.luau"), "local speed = 1\nfunction step()\nend\n").unwrap();
        std::fs::write(root.join("old.luau"), "print(1)\nprint(2)\n").unwrap();
        std::fs::write(root.join("art/hero.png"), [0x89, b'P', b'N', b'G', 0xff, 0xfe]).unwrap();
        crate::copy_game(&root, &kept).unwrap();
        assert!(text(&root, &kept, "demo.luau").is_err(), "nothing differs yet");
        assert!(counts(&root, &kept).is_empty());

        std::fs::write(root.join("demo.luau"), "local speed = 2\nfunction step()\n  move()\nend\n").unwrap();
        std::fs::write(root.join("new.luau"), "a\nb\nc").unwrap();
        std::fs::remove_file(root.join("old.luau")).unwrap();
        std::fs::write(root.join("art/hero.png"), [0x89, b'P', b'N', b'G', 0xff, 0x00]).unwrap();

        let changed = text(&root, &kept, "demo.luau").unwrap();
        assert_eq!(changed.kind, EngineTrialKind::Changed);
        assert_eq!(changed.before.as_deref(), Some("local speed = 1\nfunction step()\nend\n"));
        assert_eq!(changed.after.as_deref(), Some("local speed = 2\nfunction step()\n  move()\nend\n"));
        assert_eq!((changed.text, changed.added, changed.removed), (true, Some(2), Some(1)));
        let added = text(&root, &kept, "new.luau").unwrap();
        assert_eq!((added.kind, added.before, added.after.as_deref()), (EngineTrialKind::Added, None, Some("a\nb\nc")));
        assert_eq!((added.added, added.removed), (Some(3), Some(0)));
        let removed = text(&root, &kept, "old.luau").unwrap();
        assert_eq!(
            (removed.kind, removed.after, removed.added, removed.removed),
            (EngineTrialKind::Removed, None, Some(0), Some(2))
        );
        assert_eq!(removed.before.as_deref(), Some("print(1)\nprint(2)\n"));
        // A picture is no text: neither side is shown, and nothing is counted.
        let picture = text(&root, &kept, "art/hero.png").unwrap();
        assert_eq!((picture.text, picture.before, picture.after, picture.added), (false, None, None, None));
        // A path that leaves the folder is no file of the change.
        assert!(text(&root, &kept, "../kept/demo.luau").is_err());

        let all = counts(&root, &kept);
        let said: Vec<_> = all.iter().map(|one| (one.path.as_str(), one.added, one.removed)).collect();
        assert_eq!(
            said,
            [
                ("art/hero.png", None, None),
                ("demo.luau", Some(2), Some(1)),
                ("new.luau", Some(3), Some(0)),
                ("old.luau", Some(0), Some(2))
            ]
        );
    }
}
