//! A new scene or script, added to a game by the engine's own `project.add`: it writes the
//! file from its stub and names it in the project file's list (`scenes`, `scripts`), every
//! other line kept as written; `project.remove` takes that back while the file is still the
//! stub. What the editor holds to here is the name a person may give (the rule the name card
//! says) and where the file goes: beside the game's others of its kind.

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;

/// What is added to a game.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Adding {
    Scene,
    Script,
}

/// A file added to a game: as the project file names it, and where it is on disk.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineAdded {
    pub file: String,
    pub path: String,
    /// The engine's number for the add, which its `project.undo` takes back (after r414); none
    /// from an engine whose add is no change of its journal.
    #[serde(default)]
    pub change: Option<u32>,
}

/// How a new file starts: as the engine's stub (an empty scene; a script with `step` and
/// `on_scene`), or, from an engine after r414, a scene as a copy of one
/// of the game's and a script with nothing in it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum Start {
    #[default]
    Stub,
    /// The scene to copy, as the project file names it.
    Copy(String),
    Empty,
}

impl Start {
    /// What a command was asked for: `from` a scene, or `empty`; neither is the stub.
    pub fn asked(from: Option<String>, empty: bool) -> IdeResult<Start> {
        match (from.filter(|from| !from.trim().is_empty()), empty) {
            (Some(_), true) => Err(IdeError::invalid("A new file starts as a copy or empty, not both")),
            (Some(from), false) => Ok(Start::Copy(from)),
            (None, true) => Ok(Start::Empty),
            (None, false) => Ok(Start::Stub),
        }
    }

    /// The note kept with the undo stack's step, for redo to start the file the same way.
    pub fn note(&self) -> String {
        match self {
            Start::Stub => String::new(),
            Start::Copy(from) => format!("copy {from}"),
            Start::Empty => "empty".to_owned(),
        }
    }

    pub fn of_note(note: Option<&str>) -> Start {
        match note.map(str::trim) {
            Some("empty") => Start::Empty,
            Some(note) => note.strip_prefix("copy ").map_or(Start::Stub, |from| Start::Copy(from.trim().to_owned())),
            None => Start::Stub,
        }
    }
}

/// The step's note that holds a [`Start`].
pub const START: &str = "start";

/// Which starts beside its stub this engine's `project.add` takes, as its own list of commands
/// says (`frost protocol`): r414 and the engines before it take neither.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineStarts {
    /// A scene as a copy of one of the game's (`from`).
    pub copy: bool,
    /// A script with nothing in it (`empty`).
    pub empty: bool,
}

/// The undo stack's kind for a file added to the game: it is taken back by the engine
/// (`project.remove`), not by putting files back.
const STEP: &str = "file:";

impl Adding {
    /// As the engine's `project.add` names it.
    pub fn kind(self) -> &'static str {
        match self {
            Adding::Scene => "scene",
            Adding::Script => "script",
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Adding::Scene => "toml",
            Adding::Script => "luau",
        }
    }

    /// The undo stack's kind for adding one.
    pub fn step(self) -> String {
        format!("{STEP}{}", self.kind())
    }

    /// What a step of the undo stack added, when it added a file.
    pub fn of_step(kind: &str) -> Option<Adding> {
        match kind.strip_prefix(STEP)? {
            "scene" => Some(Adding::Scene),
            "script" => Some(Adding::Script),
            _ => None,
        }
    }
}

/// The name a person gave, as a file's: 1 to 64 lowercase letters, digits and `_`, with or
/// without the file's extension. None for any other.
pub fn file_stem(name: &str, extension: &str) -> Option<String> {
    let name = name.trim();
    let name = name.strip_suffix(&format!(".{extension}")).unwrap_or(name);
    let fits = (1..=64).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    fits.then(|| name.to_owned())
}

/// The file a new one named `name` is, by its path from the project file's folder: in the
/// folder of `beside` (a file of its kind the game has), else at the top.
pub fn added_file(adding: Adding, name: &str, beside: Option<&str>) -> IdeResult<String> {
    let stem = file_stem(name, adding.extension())
        .ok_or_else(|| IdeError::invalid("A name is lowercase letters, digits and _"))?;
    let folder = beside.and_then(|file| file.rfind('/').map(|at| &file[..=at])).unwrap_or("");
    Ok(format!("{folder}{stem}.{}", adding.extension()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_becomes_a_files() {
        assert_eq!(file_stem(" level_2 ", "toml").as_deref(), Some("level_2"));
        assert_eq!(file_stem("boss.toml", "toml").as_deref(), Some("boss"));
        // Nothing is made up for the person: a name the rule does not take is refused, not changed.
        assert_eq!(file_stem("Level 2", "toml"), None);
        assert_eq!(file_stem("enemy-ai", "luau"), None);
        assert_eq!(file_stem("  ", "toml"), None);
        assert_eq!(file_stem(&"a".repeat(65), "luau"), None);
    }

    #[test]
    fn a_new_file_goes_beside_its_kind() {
        assert_eq!(added_file(Adding::Scene, "two", Some("levels/one.toml")).unwrap(), "levels/two.toml");
        assert_eq!(added_file(Adding::Script, "enemy.luau", Some("code/ai/main.luau")).unwrap(), "code/ai/enemy.luau");
        assert_eq!(added_file(Adding::Scene, "two", Some("one.toml")).unwrap(), "two.toml");
        assert_eq!(added_file(Adding::Script, "enemy", None).unwrap(), "enemy.luau");
        assert!(added_file(Adding::Scene, "../two", None).is_err());
    }

    #[test]
    fn a_start_is_asked_once_and_kept_with_its_step() {
        assert_eq!(Start::asked(None, false).unwrap(), Start::Stub);
        assert_eq!(Start::asked(Some("room1.toml".into()), false).unwrap(), Start::Copy("room1.toml".into()));
        assert_eq!(Start::asked(Some("  ".into()), true).unwrap(), Start::Empty);
        assert!(Start::asked(Some("room1".into()), true).is_err());
        for start in [Start::Stub, Start::Empty, Start::Copy("levels/room 1.toml".into())] {
            assert_eq!(Start::of_note(Some(&start.note())), start);
        }
        // A step from before starts were kept has no note: the stub, as it was made.
        assert_eq!(Start::of_note(None), Start::Stub);
    }

    #[test]
    fn an_added_files_step_names_its_kind() {
        assert_eq!(Adding::of_step(&Adding::Scene.step()), Some(Adding::Scene));
        assert_eq!(Adding::of_step(&Adding::Script.step()), Some(Adding::Script));
        assert_eq!(Adding::of_step("thing"), None);
        assert_eq!(Adding::of_step("file:picture"), None);
    }
}
