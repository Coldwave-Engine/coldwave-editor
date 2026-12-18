//! What the start screen is told of the person's games: the moment each was left and what the
//! editor knew of it then, what its folder holds, and the pictures of the session Continue
//! replays.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::EngineTest;
use crate::types::{EngineInfo, EngineStripPicture};

/// The moment a game was left, as the start screen shows it: the step, the scene it stood in,
/// the time that is (the engine's fixed steps a second), and when it was kept.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineMoment {
    pub step: u32,
    pub scene: Option<String>,
    pub seconds: f64,
    #[specta(type = f64)]
    pub kept_at_ms: u64,
    /// What the editor knew of the game then, besides the engine's world.
    #[serde(default)]
    pub notes: EngineMomentNotes,
}

/// What the editor knew of a game when it kept the moment: the last test of its recorded runs,
/// and the changes on trial.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineMomentNotes {
    pub test: Option<EngineKeptTest>,
    /// How many files are changed on trial.
    pub trial: u32,
    /// The first of them, relative to the game's folder.
    pub trial_file: Option<String>,
}

/// The last test of a game's recorded runs, as it was when the moment was kept.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineKeptTest {
    pub passed: bool,
    pub runs: u32,
    pub failed: u32,
    /// How many of the runs played nothing, their file having no recorded run: neither passed
    /// nor failed.
    #[serde(default)]
    pub no_replay: u32,
    /// The first step that differs, in a failing one.
    pub step: Option<u32>,
    /// The engine's one line: what differs, in a failing one.
    #[serde(default)]
    pub line: String,
    /// The run told of is the one the game records and the editor plays: its test is its run.
    #[serde(default)]
    pub own: bool,
}

/// What the start screen shows of one of the person's games besides its picture.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineShelfGame {
    /// The moment it was left, when one is kept.
    pub moment: Option<EngineMoment>,
    /// How many steps the run its project file records is; none when it records none.
    pub run_steps: Option<u32>,
    /// Its project files by name (the engine's `project_files`), the one it opens with first:
    /// more than one when the folder holds several games (`game.toml` and `game3d.toml`).
    #[serde(default)]
    pub projects: Vec<String>,
}

/// A finished game played on the landing before anything is made: what the engine says of
/// it, how many pictures its folder holds, and how long its recorded run is.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePlayTemplate {
    pub info: EngineInfo,
    pub pictures: u32,
    pub run_steps: Option<u32>,
    /// How long the engine took to copy it, in milliseconds.
    pub made_ms: f64,
    /// The project file the window's engine serves this copy from: a stop names it
    /// (`engine_stop`), so a late stop never ends a game opened after it.
    pub game: String,
}

/// A game just made from a template, checked as Make it checks it: the errors `frost check`
/// found, the test of its recorded run when it records one, and how long the two took.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineMadeCheck {
    pub errors: u32,
    pub test: Option<EngineTest>,
    pub ms: f64,
}

/// What Continue would replay of a game, as pictures; or, when its files changed since it was
/// left so that it cannot come back the same, none, with the newest file written since.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineRunStrip {
    pub pictures: Vec<EngineStripPicture>,
    pub changed: bool,
    pub changed_file: Option<String>,
    #[specta(type = Option<f64>)]
    pub changed_at_ms: Option<u64>,
}
