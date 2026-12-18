//! The project file's `[clips]` table as text: where a clip is written, and the file with one
//! clip written over or added. A clip is one line, `run = { frame = [12, 17], count = 6 }`;
//! only that line's value changes, and a clip the table does not write is a line after its
//! last: every comment and every other line stays as the person wrote it.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::tweak::{in_long_text, line_value};

/// One clip written into the project file: one step of the undo stack.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineClipWritten {
    /// The undoable step's number; 0 when the file already wrote the clip so.
    pub step: u32,
    /// The project file, from the game's folder.
    pub file: String,
    /// The clip's line in the file as written, from 1.
    pub line: Option<u32>,
}

const HEAD: &str = "[clips]";

/// The lines under `[clips]`, to the next table's head: the first, and the one after the last.
fn table(lines: &[&str], text: &[bool]) -> Option<(usize, usize)> {
    let is_head = |at: usize| !text[at] && lines[at].trim_start().starts_with('[');
    let named = |at: usize| lines[at].split('#').next().unwrap_or("").trim() == HEAD;
    let first = (0..lines.len()).find(|at| is_head(*at) && named(*at))? + 1;
    let after = (first..lines.len()).find(|at| is_head(*at)).unwrap_or(lines.len());
    Some((first, after))
}

/// The line of `first..after` that writes the clip `name`.
fn key(lines: &[&str], text: &[bool], (first, after): (usize, usize), name: &str) -> Option<usize> {
    (first..after).find(|at| {
        !text[*at]
            && !lines[*at].trim_start().starts_with('#')
            && lines[*at]
                .split_once('=')
                .is_some_and(|(key, _)| key.trim().trim_matches(|c| c == '"' || c == '\'') == name)
    })
}

/// The clip `name` as the file reads, as TOML; none for a file that is not TOML or has none.
fn parsed(project: &str, name: &str) -> Option<toml::Value> {
    let table: toml::Table = project.parse().ok()?;
    table.get("clips")?.as_table()?.get(name).cloned()
}

/// The line that writes the clip `name` under `[clips]`, from 1.
pub fn clip_line(project: &str, name: &str) -> Option<u32> {
    let lines: Vec<&str> = project.split('\n').collect();
    let text = in_long_text(&lines);
    let at = key(&lines, &text, table(&lines, &text)?, name)?;
    u32::try_from(at + 1).ok()
}

/// `project` with the clip `name` written as `value`, a table on one line
/// (`{ frame = [12, 17], at = [0, 17], count = 6 }`): over the one written there, or as a line
/// `name = value` after the table's last when the table does not write it (and the table
/// itself at the file's end when there is none). `None` when the name is not a plain one, the
/// value is not a table on one line, the clip is written in a way this cannot write over (a
/// table of its own, `[clips.run]`, or a value over several lines), or the file would not
/// then read as that clip: nothing is to be written then.
pub fn write_clip(project: &str, name: &str, value: &str) -> Option<String> {
    let plain = !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    let value = value.trim();
    if !plain || value.contains('\n') || !value.starts_with('{') || !value.ends_with('}') {
        return None;
    }
    let wanted = format!("clip = {value}").parse::<toml::Table>().ok()?.remove("clip")?;
    wanted.as_table()?;
    let lines: Vec<&str> = project.split('\n').collect();
    let text = in_long_text(&lines);
    let new = match table(&lines, &text) {
        Some(under) => match key(&lines, &text, under, name) {
            Some(at) => {
                let line = lines[at];
                let (from, to) = line_value(line)?;
                if !line[from..to].starts_with('{') || !line[from..to].ends_with('}') {
                    return None;
                }
                let over = format!("{}{value}{}", &line[..from], &line[to..]);
                let mut out = lines.clone();
                out[at] = &over;
                out.join("\n")
            }
            None => {
                // A clip written elsewhere (a table of its own) is not written a second time.
                if parsed(project, name).is_some() {
                    return None;
                }
                // After the table's last line that writes anything; blank lines after it stay.
                let (first, after) = under;
                let last = (first..after).rev().find(|at| !lines[*at].trim().is_empty()).unwrap_or(first - 1);
                let added = format!("{name} = {value}");
                let mut out = lines.clone();
                out.insert(last + 1, &added);
                out.join("\n")
            }
        },
        None => {
            if parsed(project, name).is_some() {
                return None;
            }
            let gap = if project.is_empty() || project.ends_with("\n\n") {
                ""
            } else if project.ends_with('\n') {
                "\n"
            } else {
                "\n\n"
            };
            format!("{project}{gap}{HEAD}\n{name} = {value}\n")
        }
    };
    (parsed(&new, name)? == wanted).then_some(new)
}

#[cfg(test)]
mod tests {
    use super::*;

    const GAME: &str = "scene = \"room.toml\"\n\n# The hero's clips.\n[clips]\nidle = { frame = [12, 17], count = 2, fps = 4 }\nrun = { image = \"art/hero.png\", frame = [12, 17], at = [0, 17], count = 6 }   # the run\n\n[window]\nsize = [320, 180]\n";

    #[test]
    fn a_clip_is_written_over_its_own_line_and_every_comment_stays() {
        let value = "{ image = \"art/hero.png\", frame = [12, 17], at = [0, 17], count = 6, fps = 12 }";
        let new = write_clip(GAME, "run", value).unwrap();
        assert_eq!(
            new,
            GAME.replace("count = 6 }   # the run", "count = 6, fps = 12 }   # the run"),
            "only the value of the clip's own line changes"
        );
        assert_eq!(clip_line(&new, "run"), Some(6));
        // As it is written already: the same text.
        assert_eq!(write_clip(&new, "run", value).unwrap(), new);
    }

    #[test]
    fn a_clip_the_table_does_not_write_is_a_line_after_its_last() {
        let new = write_clip(GAME, "land", "{ frame = [12, 17], count = 2, loop = false }").unwrap();
        assert_eq!(
            new,
            GAME.replace("# the run\n", "# the run\nland = { frame = [12, 17], count = 2, loop = false }\n")
        );
        assert_eq!(clip_line(&new, "land"), Some(7));
        // With no table, the table goes at the file's end.
        let bare = "scene = \"room.toml\"\n";
        assert_eq!(
            write_clip(bare, "idle", "{ frame = [8, 8], count = 2 }").unwrap(),
            "scene = \"room.toml\"\n\n[clips]\nidle = { frame = [8, 8], count = 2 }\n"
        );
    }

    #[test]
    fn what_cannot_be_written_over_is_refused_whole() {
        // Not a table on one line, not a plain name, not TOML.
        assert_eq!(write_clip(GAME, "run", "6"), None);
        assert_eq!(write_clip(GAME, "run", "{ count = 6\n}"), None);
        assert_eq!(write_clip(GAME, "a clip", "{ count = 6 }"), None);
        assert_eq!(write_clip(GAME, "run", "{ count = }"), None);
        // A clip written as a table of its own is left to the person.
        let own = "[clips.run]\nframe = [12, 17]\ncount = 6\n";
        assert_eq!(write_clip(own, "run", "{ frame = [12, 17], count = 4 }"), None);
        assert_eq!(clip_line(own, "run"), None);
        // A line of a long text that reads like the table's head is no table.
        let long = "note = \"\"\"\n[clips]\nrun = { count = 1 }\n\"\"\"\n";
        let new = write_clip(long, "run", "{ count = 2 }").unwrap();
        assert!(new.ends_with("\"\"\"\n\n[clips]\nrun = { count = 2 }\n"), "{new}");
    }
}
