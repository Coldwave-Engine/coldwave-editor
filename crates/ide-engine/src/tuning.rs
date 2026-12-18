//! The project file's `[tuning]` table as text: where each number is written, and the file
//! with numbers written over. Only a number's own characters change, and a number the table
//! does not write is a line added at its end: every comment and every other line stays as the
//! person wrote it. An entry is a number (`gravity = 900`), a table with `value` on one line
//! (`jump = { value = 280, min = 100 }`), or a table of its own (`[tuning.jump]`).
//!
//! And the session's calls for those numbers: each read with what it is now, what the file
//! writes and where it was set, and one set in the running game (`tuning.set`).

use ide_core::IdeResult;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;

use crate::session::{Session, parse};
use crate::tweak::{in_long_text, line_value, value_span};

/// One number the game is tuned by (`[tuning]` of its project file): what it is in the running
/// game, what the file writes, and where it was set.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTuning {
    pub name: String,
    /// What a script reads now.
    pub value: f64,
    /// What the game was loaded with (the engine's `default`).
    pub default: Option<f64>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    /// How far apart the values worth trying are, when the project file says.
    pub step: Option<f64>,
    /// What the project file writes now; none when it does not write this number.
    pub file: Option<f64>,
    /// The line of the project file that writes it, from 1.
    pub line: Option<u32>,
    /// The step of the game at which it was last set while running (`tuning.set`), as the
    /// engine's history says; none when it is as the game was loaded.
    pub set_at: Option<u32>,
}

/// What `tuning.set` answers: the number as it is now, the step it was set at, and the
/// engine's sentence on where the new value is read from now.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTuningSet {
    pub name: String,
    pub value: f64,
    pub step: u32,
    #[serde(default)]
    pub applies: String,
}

/// One number written into the project file.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTuningWrote {
    pub name: String,
    /// What the file wrote before; none when it did not write this number.
    pub was: Option<f64>,
    pub now: f64,
    /// Its line in the file as written, from 1.
    pub line: Option<u32>,
}

/// The running game's numbers written into the project file: one step of the undo stack.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTuningWritten {
    /// The undoable step's number; 0 when the file already wrote every number as it is.
    pub step: u32,
    /// The project file, from the game's folder.
    pub file: String,
    pub wrote: Vec<EngineTuningWrote>,
}

/// A number of `[tuning]` as the project file writes it, and its line from 1.
#[derive(Clone, Debug, PartialEq)]
pub struct TuningWritten {
    pub name: String,
    pub value: f64,
    pub line: Option<u32>,
}

const TABLE: &str = "tuning";

struct Lines<'a> {
    lines: Vec<&'a str>,
    text: Vec<bool>,
}

impl<'a> Lines<'a> {
    fn of(project: &'a str) -> Self {
        let lines: Vec<&str> = project.split('\n').collect();
        let text = in_long_text(&lines);
        Lines { lines, text }
    }

    fn is_head(&self, at: usize) -> bool {
        !self.text[at] && self.lines[at].trim_start().starts_with('[')
    }

    /// The lines under the table head `head` (`[tuning]`), to the next head.
    fn under(&self, head: &str) -> Option<(usize, usize)> {
        let named = |at: usize| self.lines[at].split('#').next().unwrap_or("").trim() == head;
        let first = (0..self.lines.len()).find(|at| self.is_head(*at) && named(*at))? + 1;
        let after = (first..self.lines.len()).find(|at| self.is_head(*at)).unwrap_or(self.lines.len());
        Some((first, after))
    }

    /// The line of `first..after` that writes `key`.
    fn key(&self, (first, after): (usize, usize), key: &str) -> Option<usize> {
        (first..after).find(|at| {
            !self.text[*at]
                && !self.lines[*at].trim_start().starts_with('#')
                && self.lines[*at]
                    .split_once('=')
                    .is_some_and(|(name, _)| name.trim().trim_matches(|c| c == '"' || c == '\'') == key)
        })
    }

    /// Where the number `name` is written: its line, and its characters in that line.
    fn number(&self, name: &str) -> Option<(usize, usize, usize)> {
        let own = self.under(&format!("[{TABLE}]")).and_then(|table| self.key(table, name));
        let (at, from, to) = match own {
            Some(at) => {
                let line = self.lines[at];
                let (from, to) = line_value(line)?;
                if line[from..to].starts_with('{') {
                    // `jump = { value = 280, min = 100 }`: the value inside the braces.
                    if !line[from..to].ends_with('}') {
                        return None;
                    }
                    let (start, end) = value_span(&line[from + 1..to - 1], "value")?;
                    (at, from + 1 + start, from + 1 + end)
                } else {
                    (at, from, to)
                }
            }
            None => {
                let at = self.key(self.under(&format!("[{TABLE}.{name}]"))?, "value")?;
                let (from, to) = line_value(self.lines[at])?;
                (at, from, to)
            }
        };
        number_of(&self.lines[at][from..to]).map(|_| (at, from, to))
    }
}

/// A number as TOML writes one: digits, with `_` between them allowed.
fn number_of(written: &str) -> Option<f64> {
    let plain = written.replace('_', "");
    let digits = plain.trim_start_matches(['+', '-']);
    digits.starts_with(|c: char| c.is_ascii_digit()).then(|| plain.parse().ok()).flatten()
}

/// The number as the file writes it: whole when it is whole, unless the one it replaces was
/// written with a fraction (`9.0` stays a number with a point).
fn written(value: f64, like: Option<&str>) -> String {
    let whole = value.fract() == 0.0 && value.abs() < 1e15;
    let pointed = like.is_some_and(|old| old.contains(['.', 'e', 'E']));
    if whole && pointed { format!("{value:.1}") } else { format!("{value}") }
}

/// What the table holds, read as TOML: a name's number, or its table's `value`.
fn parsed(project: &str) -> Option<Vec<(String, f64)>> {
    let table: toml::Table = project.parse().ok()?;
    let number = |value: &toml::Value| value.as_float().or_else(|| value.as_integer().map(|whole| whole as f64));
    let Some(tuning) = table.get(TABLE).and_then(toml::Value::as_table) else { return Some(Vec::new()) };
    Some(
        tuning
            .iter()
            .filter_map(|(name, entry)| {
                let value = number(entry).or_else(|| number(entry.as_table()?.get("value")?))?;
                Some((name.clone(), value))
            })
            .collect(),
    )
}

/// Every number the project file's `[tuning]` writes, by name. Empty for a file that is not
/// TOML or has no such table.
pub fn tuning_written(project: &str) -> Vec<TuningWritten> {
    let lines = Lines::of(project);
    parsed(project)
        .unwrap_or_default()
        .into_iter()
        .map(|(name, value)| {
            let line = lines.number(&name).and_then(|(at, ..)| u32::try_from(at + 1).ok());
            TuningWritten { name, value, line }
        })
        .collect()
}

/// `project` with each number of `values` written into `[tuning]`: over the one written
/// there, or as a line `name = value` after the table's last when the table does not write
/// it (and the table itself at the file's end when there is none). `None` when a number is
/// written in a way this cannot write over (not on one line, or not as a plain number), or
/// the file would not then read as those numbers: nothing is to be written then.
pub fn write_tuning(project: &str, values: &[(String, f64)]) -> Option<String> {
    let before = parsed(project)?;
    let mut text = project.to_owned();
    for (name, value) in values {
        let lines = Lines::of(&text);
        let mut out: Vec<String> = lines.lines.iter().map(|line| (*line).to_owned()).collect();
        if let Some((at, from, to)) = lines.number(name) {
            let line = lines.lines[at];
            out[at] = format!("{}{}{}", &line[..from], written(*value, Some(&line[from..to])), &line[to..]);
        } else if before.iter().any(|(written, _)| written == name) {
            // The file writes it, in a way that is not one number on one line.
            return None;
        } else if let Some((first, after)) = lines.under(&format!("[{TABLE}]")) {
            let blank =
                |at: &usize| lines.lines[*at].trim().is_empty() || lines.lines[*at].trim_start().starts_with('#');
            let at = (first..after).rev().find(|at| lines.text[*at] || !blank(at)).map_or(first, |at| at + 1);
            out.insert(at, format!("{name} = {}", written(*value, None)));
        } else {
            // No table yet: at the file's end, after a blank line, the file still ending in a newline.
            while out.last().is_some_and(|line| line.trim().is_empty()) {
                out.pop();
            }
            if !out.is_empty() {
                out.push(String::new());
            }
            out.extend([format!("[{TABLE}]"), format!("{name} = {}", written(*value, None)), String::new()]);
        }
        text = out.join("\n");
    }
    // The file is the truth: it must read as the numbers asked for, and every other as before.
    let after = parsed(&text)?;
    let asked = |name: &str| values.iter().rev().find(|(asked, _)| asked == name).map(|(_, value)| *value);
    let holds = after.iter().all(|(name, value)| {
        let wanted = asked(name).or_else(|| before.iter().find(|(old, _)| old == name).map(|(_, old)| *old));
        wanted == Some(*value)
    });
    (holds && values.iter().all(|(name, _)| after.iter().any(|(written, _)| written == name))).then_some(text)
}

/// The numbers that differ from `from` to `to`, two texts of a project file, as `to` writes
/// them. `None` when anything but numbers of `[tuning]` both write differs, or nothing does.
pub fn tuning_moved(from: &str, to: &str) -> Option<Vec<(String, f64)>> {
    let without = |text: &str| -> Option<toml::Table> {
        let mut table: toml::Table = text.parse().ok()?;
        for (_, entry) in table.get_mut(TABLE)?.as_table_mut()? {
            let number = match entry {
                toml::Value::Table(own) => own.get_mut("value")?,
                number => number,
            };
            *number = toml::Value::Float(0.0);
        }
        Some(table)
    };
    if without(from)? != without(to)? {
        return None;
    }
    let before = parsed(from)?;
    let moved: Vec<_> = parsed(to)?.into_iter().filter(|one| !before.contains(one)).collect();
    (!moved.is_empty()).then_some(moved)
}

impl Session {
    /// Every number the game is tuned by: what it is now and what it was loaded with
    /// (`game.info`), the step it was last set at while running (`input.history`), and what
    /// the project file writes for it now and on which line.
    pub fn tuning(&self) -> IdeResult<Vec<EngineTuning>> {
        let info = self.call("game.info", json!({}))?;
        let history = self.call("input.history", json!({}))?;
        let written = std::fs::read_to_string(&self.project).map(|text| tuning_written(&text));
        let written = written.unwrap_or_default();
        Ok(tuning_of(&info, &history, &written))
    }

    /// Sets one number of `[tuning]` in the running game by the engine's `tuning.set`: what a
    /// script reads from now on. No file is written. A value outside the number's `min` and
    /// `max`, or a name the game has not, is the engine's refusal in its words.
    pub fn tuning_set(&self, name: &str, value: f64) -> IdeResult<EngineTuningSet> {
        parse(self.call("tuning.set", json!({ "name": name, "value": value }))?)
    }
}

fn number(value: &Value) -> Option<f64> {
    value.as_f64()
}

/// The numbers `game.info` lists, each with the last step `input.history` says it was set at
/// and what the project file writes for it.
fn tuning_of(info: &Value, history: &Value, written: &[TuningWritten]) -> Vec<EngineTuning> {
    let sets: Vec<&Value> = history["tuning"].as_array().into_iter().flatten().collect();
    info["tuning"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let name = entry["name"].as_str()?;
            let file = written.iter().find(|one| one.name == name);
            let set_at = sets.iter().rev().find(|set| set["name"] == name).and_then(|set| set["step"].as_u64());
            Some(EngineTuning {
                name: name.to_owned(),
                value: number(&entry["value"])?,
                default: number(&entry["default"]),
                min: number(&entry["min"]),
                max: number(&entry["max"]),
                step: number(&entry["step"]),
                file: file.map(|one| one.value),
                line: file.and_then(|one| one.line),
                set_at: set_at.and_then(|step| u32::try_from(step).ok()),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const GAME: &str = "scene = \"demo.toml\"\n\n# The numbers the game is tuned by.\n[tuning]\njump = { value = 280, min = 100, max = 500, step = 20 } # how high\ngravity = 900   # down\ndrag = 0.50\n\n[input]\nactions = [\"jump\"]\n";

    fn set(values: &[(&str, f64)]) -> Vec<(String, f64)> {
        values.iter().map(|(name, value)| ((*name).to_owned(), *value)).collect()
    }

    #[test]
    fn each_number_is_read_with_the_line_that_writes_it() {
        let read = tuning_written(GAME);
        let of = |name: &str| read.iter().find(|one| one.name == name).map(|one| (one.value, one.line));
        assert_eq!(of("jump"), Some((280.0, Some(5))));
        assert_eq!(of("gravity"), Some((900.0, Some(6))));
        assert_eq!(of("drag"), Some((0.5, Some(7))));
        assert_eq!(read.len(), 3);
        // A table of its own, and a file with no numbers or that is not TOML.
        let own = "[tuning.jump]\nmin = 1\nvalue = 3.5\n\n[tuning]\nspeed = 1_000\n";
        let read = tuning_written(own);
        assert!(read.contains(&TuningWritten { name: "jump".into(), value: 3.5, line: Some(3) }), "{read:?}");
        assert!(read.contains(&TuningWritten { name: "speed".into(), value: 1000.0, line: Some(6) }), "{read:?}");
        assert!(tuning_written("scene = \"demo.toml\"\n").is_empty());
        assert!(tuning_written("[tuning\n").is_empty());
    }

    #[test]
    fn two_texts_that_differ_in_numbers_alone_say_which() {
        let new = write_tuning(GAME, &set(&[("jump", 300.0), ("drag", 1.0)])).unwrap();
        let mut moved = tuning_moved(&new, GAME).unwrap();
        moved.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(moved, set(&[("drag", 0.5), ("jump", 280.0)]));
        // A person's change beside them, a range, a number one of them does not write, or none.
        assert_eq!(tuning_moved(&new, &GAME.replace("demo.toml", "other.toml")), None);
        assert_eq!(tuning_moved(&new, &GAME.replace("max = 500", "max = 400")), None);
        assert_eq!(tuning_moved(&new, &GAME.replace("drag = 0.50\n", "")), None);
        assert_eq!(tuning_moved(GAME, GAME), None);
    }

    #[test]
    fn only_the_numbers_change_and_every_comment_and_line_stays() {
        let new = write_tuning(GAME, &set(&[("jump", 300.0), ("gravity", 950.5), ("drag", 1.0)])).unwrap();
        let expected = GAME
            .replace("value = 280,", "value = 300,")
            .replace("gravity = 900   # down", "gravity = 950.5   # down")
            .replace("drag = 0.50", "drag = 1.0");
        assert_eq!(new, expected);
        // Written as it stands: the file to the byte.
        assert_eq!(write_tuning(GAME, &set(&[("gravity", 900.0)])).unwrap(), GAME);
        assert_eq!(write_tuning(GAME, &[]).unwrap(), GAME);
        // A table of the number's own.
        let own = "[tuning.jump]\nvalue = 3.5 # up\nmin = 1\n";
        assert_eq!(write_tuning(own, &set(&[("jump", 4.0)])).unwrap(), "[tuning.jump]\nvalue = 4.0 # up\nmin = 1\n");
    }

    #[test]
    fn a_number_the_table_does_not_write_is_a_line_at_its_end() {
        let new = write_tuning(GAME, &set(&[("spin", 2.5)])).unwrap();
        assert_eq!(new, GAME.replace("drag = 0.50\n", "drag = 0.50\nspin = 2.5\n"));
        // No table: one at the file's end.
        let bare = "scene = \"demo.toml\"\n";
        assert_eq!(
            write_tuning(bare, &set(&[("spin", 2.0)])).unwrap(),
            "scene = \"demo.toml\"\n\n[tuning]\nspin = 2\n"
        );
        assert_eq!(write_tuning("", &set(&[("spin", 2.0)])).unwrap(), "[tuning]\nspin = 2\n");
    }

    #[test]
    fn what_cannot_be_written_over_is_refused_whole() {
        // Over several lines, and a file that is not TOML: nothing to write.
        let long = "[tuning]\njump = {\n  value = 280,\n}\ngravity = 900\n";
        assert_eq!(write_tuning(long, &set(&[("gravity", 1.0), ("jump", 300.0)])), None);
        assert_eq!(write_tuning("[tuning\n", &set(&[("gravity", 1.0)])), None);
        // A dotted key at the top is the table too, but no line of `[tuning]`.
        assert_eq!(write_tuning("tuning.gravity = 900\n", &set(&[("gravity", 1.0)])), None);
        // A value that is not a number is never written over as one.
        assert_eq!(write_tuning("[tuning]\nname = \"fast\"\n", &set(&[("name", 1.0)])), None);
    }

    #[test]
    fn a_number_says_what_it_is_what_the_file_writes_and_where_it_was_set() {
        // As r183 answers game.info and input.history after two tuning.set of jump.
        let info = json!({ "tuning": [
            { "default": 900.0, "max": null, "min": null, "name": "gravity", "step": null, "value": 900.0 },
            { "default": 280.0, "max": 500.0, "min": 100.0, "name": "jump", "step": 20.0, "value": 320.0 },
        ]});
        let history = json!({ "tuning": [
            { "name": "jump", "step": 0, "value": 300.0 },
            { "name": "jump", "step": 5, "value": 320.0 },
        ]});
        let written = tuning_written("[tuning]\njump = { value = 280, min = 100, max = 500, step = 20 }\n");
        let said = tuning_of(&info, &history, &written);
        assert_eq!(said.len(), 2);
        let (gravity, jump) = (&said[0], &said[1]);
        assert_eq!((gravity.value, gravity.file, gravity.line, gravity.set_at), (900.0, None, None, None));
        assert_eq!((jump.value, jump.default, jump.file, jump.line), (320.0, Some(280.0), Some(280.0), Some(2)));
        assert_eq!((jump.min, jump.max, jump.step, jump.set_at), (Some(100.0), Some(500.0), Some(20.0), Some(5)));
        // An engine that lists none, or says nothing of history.
        assert!(tuning_of(&json!({}), &json!({}), &[]).is_empty());
    }
}
