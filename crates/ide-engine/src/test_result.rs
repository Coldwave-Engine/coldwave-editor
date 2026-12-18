//! What the game's own test said, as the editor shows it: of every recorded run, where the
//! one told of first goes another way.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::types::EngineProblem;

/// What the game's own test said (`frost test` on the game's folder): of every recorded run,
/// and in words of one of them, the first that failed or else the editor's own.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTest {
    /// Every run passed.
    pub passed: bool,
    /// How many recorded runs were played: for game.toml, it and every other project file of the folder with a `replay`; for another project file, that file alone.
    pub runs: u32,
    /// How many of them failed.
    pub failed: u32,
    /// How many of them played nothing, their project file having no recorded run (`frost test`'s
    /// `no_replay`): neither passed nor failed, whatever `passed` says of them.
    #[serde(default)]
    pub no_replay: u32,
    /// The project file of the run told of, relative to the game's folder.
    pub run: String,
    /// The run told of is the one the editor plays: its step can be gone to.
    pub own: bool,
    /// The one line to show: what a passing test replayed, or what differs in a failing one.
    pub line: String,
    /// All the engine said of that run after "ok" or "FAILED".
    pub said: String,
    /// The first step of the recorded run that differs from the game as committed, when the engine found it.
    pub step: Option<u32>,
    /// A failure as one row: at the line of the script that last wrote the value that differs, when known.
    pub problem: Option<EngineProblem>,
    /// Every run played, in the order the engine played them, each in one line of its words.
    #[serde(default)]
    pub each: Vec<EngineTestRun>,
    /// The told run's length in steps, when the engine says it (`frost test --json`).
    #[serde(default)]
    pub steps: Option<u32>,
    /// The last step of the recording at which the run still differs from what it was told
    /// against; none when it differs to the recording's end, or the engine does not say.
    #[serde(default)]
    pub until: Option<u32>,
    /// What the run was told against: "accepted" (the game as `frost test --write` kept it),
    /// "git" or "checkpoints"; none when it passed or the engine does not say.
    #[serde(default)]
    pub against: Option<String>,
    /// Where the run first goes another way when the engine can name no step: the stretch
    /// between two checkpoints it lies in.
    #[serde(default)]
    pub stretch: Option<EngineTestStretch>,
    /// Why the engine could name no step, in its words, when it says.
    #[serde(default)]
    pub reason: Option<String>,
    /// The person's Accept this answer follows: the run it made the test, and how many of its
    /// pictures were rewritten.
    #[serde(default)]
    pub accepted: Option<EngineTestAccepted>,
    /// How long the engine took to play the runs, in milliseconds, as it timed itself
    /// (`took_ms`); none from an engine that does not say.
    #[serde(default)]
    pub took_ms: Option<u32>,
}

/// What an Accept just did.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTestAccepted {
    /// The run's project file, relative to the game's folder.
    pub run: String,
    pub shots: u32,
    /// The run's kept pictures that changed and were left as they are, for the person to look at
    /// and take (r375 on); an engine from before writes them with the run.
    #[serde(default)]
    pub held: Vec<String>,
}

/// A stretch of a recorded run, from one step to another.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTestStretch {
    pub from: u32,
    pub to: u32,
}

/// One recorded run of the game's test: what a card and the lanes need of it when it is the
/// test on screen.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTestRun {
    /// Its project file, relative to the game's folder.
    pub run: String,
    pub passed: bool,
    /// Its project file has no recorded run, so nothing was played (the engine's state
    /// `no_replay`): it neither passed nor failed, whatever `passed` says.
    #[serde(default)]
    pub no_replay: bool,
    /// What it replayed when it passed; when it failed, the first step that differs and what differs there.
    pub line: String,
    /// The first step it differs at, when the engine names one.
    #[serde(default)]
    pub step: Option<u32>,
    /// The stretch it differs somewhere in, when the engine names no step.
    #[serde(default)]
    pub stretch: Option<EngineTestStretch>,
    /// Its length in steps, when the engine says it.
    #[serde(default)]
    pub steps: Option<u32>,
    /// The last step it still differs at; none when to its end, or the engine does not say.
    #[serde(default)]
    pub until: Option<u32>,
    /// What it was told against ("accepted", "git", "checkpoints").
    #[serde(default)]
    pub against: Option<String>,
    /// Why the engine could name no step, when it says.
    #[serde(default)]
    pub reason: Option<String>,
    /// Its failure as one row: at the line of the script that wrote the value that differs.
    #[serde(default)]
    pub problem: Option<EngineProblem>,
}
