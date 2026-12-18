//! What crosses to the UI. Field values are dynamic in the engine (a component's fields
//! come from the game), so they travel as [`EngineValue`].

use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

/// One field value. The kind matters when writing: the engine refuses a number with a
/// fraction for a whole-number field, and a number for a boolean.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum EngineValue {
    Bool(bool),
    /// A whole number: an `i32` field's, or a `u32` field's (from r274), up to 4294967295.
    Int(i64),
    Number(f64),
    Text(String),
}

impl EngineValue {
    pub fn to_json(&self) -> Value {
        match self {
            Self::Bool(v) => Value::Bool(*v),
            Self::Int(v) => Value::from(*v),
            Self::Number(v) => Value::from(*v),
            Self::Text(v) => Value::String(v.clone()),
        }
    }

    /// `value` as the engine sent it: it writes a whole number without a fraction (`3`)
    /// and any other number with one (`3.0`). A whole number is kept as it was sent, a
    /// `u32` field's above `i32`'s reach too (before r274 it was shown as 0); one beyond
    /// `i64` is kept as the nearest number rather than shown as one the engine did not give.
    pub(crate) fn from_json(value: &Value) -> Self {
        match value {
            Value::Bool(v) => Self::Bool(*v),
            Value::String(v) => Self::Text(v.clone()),
            Value::Number(n) if n.is_f64() => Self::Number(n.as_f64().unwrap_or_default()),
            Value::Number(n) => n.as_i64().map_or_else(|| Self::Number(n.as_f64().unwrap_or_default()), Self::Int),
            other => Self::Text(other.to_string()),
        }
    }
}

/// The project files a folder holds and the one its game opens with.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectFiles {
    pub files: Vec<crate::EngineProjectFile>,
    /// The one the game opens with; none when the folder is not a game.
    pub open: Option<String>,
    /// When the folder holds no project file: the folders right inside it that do, by name
    /// (`games_below`), the game a person meant to open one level down.
    #[serde(default)]
    pub below: Vec<crate::EngineFolderBelow>,
    /// When it holds none: a project file there that is not valid TOML, with its line.
    #[serde(default)]
    pub broken: Option<crate::EngineBrokenProject>,
}

/// Whether a project is open, where `frost` is, and whether the game is being served.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    /// The project file the open folder's game opens with (`game.toml`, or the one chosen),
    /// when the folder is a Coldwave project.
    pub project: Option<String>,
    /// The `frost` executable in use, or the one that would be.
    pub frost: Option<String>,
    /// Why `frost` cannot be used, when it cannot.
    pub frost_problem: Option<String>,
    /// Where the engine in use was found.
    #[serde(default)]
    pub frost_from: Option<crate::ColdwaveFrom>,
    /// What the engine says its version is (`0.0.1 r59 (commit …, source …)`).
    #[serde(default)]
    pub frost_version: Option<String>,
    pub running: bool,
    pub playing: bool,
    /// The engine in use lets agents join its game but gives no hand a token of its own (one
    /// from before `session.token`): every conversation then joins by a copy of the session's
    /// file, so a planning one could still reach the token that writes.
    #[serde(default)]
    pub hands_share_a_file: bool,
    /// The engine inside the app does not match what was put there (`engine.sha256`): no game
    /// runs with it, and the start screen says so with what does not match.
    #[serde(default)]
    pub damaged: Option<crate::EngineDamage>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    pub project: String,
    pub step: u32,
    pub checksum: String,
    pub scripts: Vec<String>,
    pub actions: Vec<String>,
    pub players: u32,
    /// The scenes of the game, as its project file lists them; an engine that does not
    /// say, or a game of one scene, gives none.
    #[serde(default)]
    pub scenes: Vec<String>,
    /// The scene the game is in now, as the engine says (its own script may have loaded it);
    /// from an engine that does not say, the scene chosen here to work in, when one was.
    #[serde(default)]
    pub scene: Option<String>,
    /// The colour the game clears its window to (0xRRGGBB); an older engine does not say.
    #[serde(default)]
    pub background: Option<u32>,
    /// How the game scales its pictures: "nearest" or "linear"; an older engine does not say.
    #[serde(default)]
    pub filter: Option<String>,
    /// How a new scene or script can start beside the engine's stub; the door's, read from the
    /// engine's list of commands, not part of `game.info`.
    #[serde(default)]
    pub starts: crate::EngineStarts,
    /// The names the game gives its drawing layers (`[layers]`), lowest number first: empty
    /// for a game that names none; none from an engine that does not say (r414 and before).
    #[serde(default)]
    pub layers: Option<Vec<crate::EngineLayer>>,
    /// The cap and the scale the game asks of the display (`display`); none from an engine
    /// that does not say (r422 and before).
    #[serde(default)]
    pub display: Option<crate::EngineDisplay>,
}

/// Where the simulation stands after a step or a reset.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineStep {
    pub step: u32,
    pub checksum: String,
}

/// The same moment of the game twice: as it was last kept, and as the files on disk make it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTrialFrames {
    pub before: EngineFrame,
    pub after: EngineFrame,
}

/// How a file on trial differs from the kept copy of the game.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EngineTrialKind {
    Added,
    Changed,
    Removed,
}

/// What `engine_edit_thing` did.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineThingEdit {
    /// The undoable step it made; 0 when the scene writes no such thing.
    pub step: u32,
    /// The copy's name, when one was made.
    pub name: String,
    /// The running game took the change as it is (no need to load it again from its files).
    pub live: bool,
}

/// One file that differs from the kept copy of the game.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTrialChange {
    /// Relative to the game's folder, with `/` between folders.
    pub path: String,
    pub kind: EngineTrialKind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineEntity {
    /// Stable id (`e3.0`); never reused for another entity.
    pub id: String,
    /// The scene name, when the entity has one.
    pub name: Option<String>,
    /// The name of the thing it is under (its `Parent`), when it is under one.
    #[serde(default)]
    pub parent: Option<String>,
    /// The file that writes it, from the project file's folder, and its line there from 1;
    /// none for a thing a script made.
    #[serde(default)]
    pub file: Option<String>,
    #[serde(default)]
    pub line: Option<u32>,
    /// Where it is in the world when it is under a placed parent: its own place is local.
    #[serde(default)]
    pub placed: Option<crate::EngineWorldPlace>,
    /// The names of the parts it has, in the order the game declares them, from an engine
    /// that lists them with the things (`world.entities` with `parts`).
    #[serde(default)]
    pub parts: Option<Vec<String>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineField {
    pub name: String,
    /// The engine's type name: `f32`, `i32`, `bool`, `string`.
    pub ty: String,
    pub default: EngineValue,
    /// What the value means beyond its type, when the engine says: `color` (0xRRGGBB).
    pub role: Option<String>,
    /// Where the game means a number to stay, when it says. Nothing enforces it.
    pub range: Option<EngineRange>,
    /// The names the game gives this whole number's values (its drawing layers, on a `layer`
    /// field); empty for any other field, in a game that names none, and from an engine that
    /// says none (r414 and before).
    #[serde(default)]
    pub names: Vec<crate::EngineLayer>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineRange {
    pub min: f64,
    pub max: f64,
    pub step: Option<f64>,
}

/// Where the project declares a component.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDeclared {
    /// An absolute path.
    pub file: String,
    /// 0-based.
    pub line: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineComponent {
    pub name: String,
    pub fields: Vec<EngineField>,
    /// Where the project file declares it; nothing for the engine's own.
    pub declared: Option<EngineDeclared>,
    /// What it is, in a sentence of the engine's (`world.components`): an engine part's, or a
    /// part of the game's own that says. Nothing when the engine says nothing.
    #[serde(default)]
    pub about: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFieldValue {
    pub name: String,
    pub value: EngineValue,
}

/// One component of one entity; `None` fields mean the entity does not have it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineComponentValues {
    pub component: String,
    pub fields: Vec<EngineFieldValue>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineSpan {
    pub name: String,
    pub count: u32,
    pub total_ms: f64,
    pub max_ms: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProfile {
    pub frame: u32,
    pub total_ms: f64,
    pub spans: Vec<EngineSpan>,
    /// How many times the frame asked the graphics device to draw (the engine's `draw_calls`
    /// counter); none when the engine counted none.
    pub draws: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineReload {
    pub number: u32,
    pub script: String,
    pub step: u32,
    pub ok: bool,
    /// The engine's message, with its code and line, when the reload failed.
    pub error: Option<String>,
}

/// One thing `game.check` found in the game's files.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProblem {
    /// The file, as an absolute path, when the problem is in one.
    pub file: Option<String>,
    /// 0-based line in `file`.
    pub line: Option<u32>,
    /// The engine's message, with its code.
    pub message: String,
    pub code: Option<String>,
    /// An error (loading the game would refuse it); otherwise a warning.
    pub error: bool,
    /// The thing a script was running for when it failed, when the engine says.
    pub entity: Option<String>,
    /// For a script that indexed or called a value that has none: which, as the engine names it.
    #[serde(default)]
    pub nil: Option<crate::EngineNil>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineCheck {
    pub errors: u32,
    pub warnings: u32,
    pub problems: Vec<EngineProblem>,
}

/// What a script can call, as the engine's own tool writes it for this game.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineReference {
    /// `frost reference --types GAME.toml`: the script API and the game's components as Luau
    /// type definitions.
    pub types: String,
    /// `frost reference`: the reference page, whose tables say what each call and field does.
    pub text: String,
    /// Whether `types` has the game's own components. A game whose scripts do not load
    /// gets the engine's part alone.
    pub game: bool,
    /// What the project names, which a script then writes in quotes.
    pub names: EngineNames,
}

/// The names of a project that its scripts write as text, read from the project file and
/// its scenes: nothing is run for them, so a game that does not load still has them.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineNames {
    /// `[input] actions`: what `input.get` and `input.held` take.
    pub actions: Vec<String>,
    /// `sounds`: what `sound.play` and `music.play` take.
    pub sounds: Vec<String>,
    /// `libraries`: what `library` takes.
    pub libraries: Vec<String>,
    /// `scene`, then `scenes`: what `scene.load` takes, each with its entities' names.
    pub scenes: Vec<EngineSceneNames>,
}

/// One scene of the project and the names `find` finds in it, its included scenes' too.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineSceneNames {
    pub file: String,
    pub entities: Vec<String>,
}

/// One line of the game's key map, in the names the project file writes ("W", "Up").
/// A button has `key`; an axis has `negative` and `positive`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineKeyBinding {
    pub action: String,
    pub player: u32,
    pub key: Option<String>,
    pub negative: Option<String>,
    pub positive: Option<String>,
}

/// A key name a project file can write, with what a browser reports for that key in
/// `KeyboardEvent.code`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineKeyName {
    pub name: String,
    pub code: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineKeys {
    pub keys: Vec<EngineKeyBinding>,
    pub names: Vec<EngineKeyName>,
    /// The two actions told where the pointer is, when the project names them under `pointer`.
    pub pointer: Option<EnginePointer>,
}

/// The actions that hold the pointer's place: each -1 to 1 across the frame, x from the left
/// edge to the right and y from the bottom to the top, set for `player`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePointer {
    pub player: u32,
    pub x: String,
    pub y: String,
}

/// Something the game asked to be heard: a sound played, music started or stopped.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineSound {
    pub step: u32,
    /// What was asked: `play`, `music`, `stop`…, as the engine names it.
    pub request: String,
    /// The sound file, when the request names one.
    pub name: Option<String>,
    /// The volume asked for, 0 to 1 (`play`, `music`, `volume`, `effects`, `fade`).
    pub volume: Option<f64>,
    /// The speed a `play` is asked at, 0.25 to 4.
    pub pitch: Option<f64>,
    /// Left (-1) to right (1), for a `play` placed against the camera.
    pub pan: Option<f64>,
    /// Over how long a `stop` or a `fade` goes.
    pub seconds: Option<f64>,
}

pub use crate::frame::EngineFrame;

/// Where going back to a moment started playing from: `keyframe`, a moment the editor kept of
/// the game (`game.snapshot`) put back; `here`, where the game stood, with the moment ahead of
/// it; `start`, the game's start (`game.reset`), with no kept moment at or before it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EngineWoundFrom {
    Keyframe,
    Here,
    Start,
}

/// How the game was put at a moment it was gone back to: the step it was played on from, how
/// many steps the engine played to get there, and how long all of it took, timed here.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineWound {
    pub from: u32,
    pub start: EngineWoundFrom,
    pub steps: u32,
    pub ms: f64,
    /// The steps of the moments the editor keeps of this game now, in order.
    pub keyframes: Vec<u32>,
    /// How far the run played goes: what was played after this moment is kept, and can be
    /// gone to again, until the game moves on from here.
    pub kept_to: u32,
    /// A script was loaded again since the kept run was played: it was played again with the change.
    pub changed: bool,
    /// How many of the person's edits by hand (a value set, a thing made or taken out) were made
    /// after this moment was first played and are not in it, as the engine's `game.restore`
    /// names them (`edits_after`); they can be brought forward into it.
    pub edits_after: u32,
    /// The person's edits by hand this window knows of, in the order of their steps, each held
    /// by this moment or not: the marks on the timeline's Edits lane.
    pub edits: Vec<crate::edit_marks::EngineEditMark>,
}

/// The part of the world a picture shows: the world's x at its left and right edges and
/// its y at its bottom and top edges, in world units, y up. What is on the Screen is placed
/// in the picture's own pixels and is not in the world's.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineView {
    pub left: f64,
    pub bottom: f64,
    pub right: f64,
    pub top: f64,
}

/// What a playing game sends.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum EngineEvent {
    Frame(EngineFrame),
    /// Playing stopped by itself: the engine refused a step (a script error) or went away.
    Stopped {
        message: String,
        /// Where the engine says it stopped, when it named a place.
        problem: Option<EngineProblem>,
    },
    /// Playing stopped because the debugger holds a script at a line: `engine_debug_state`
    /// says where. The game goes on from there, nothing failed.
    Paused,
}

/// Whether the debugger holds a script, and where.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDebugState {
    pub attached: bool,
    /// Whether every loaded script was compiled with the names of its locals.
    pub named: bool,
    /// A script is stopped part way through a step.
    pub paused: bool,
    pub step: u32,
    /// `breakpoint`, `step`, `pause` or `error`.
    pub reason: Option<String>,
    /// The file it stopped in, as an absolute path and as the project names it.
    pub file: Option<String>,
    pub name: Option<String>,
    /// Counted from 1, as the engine counts.
    pub line: Option<u32>,
    /// What the script raised, when the reason is `error`.
    pub error: Option<String>,
    /// The entity the script last touched in this step, as the engine names it.
    pub entity: Option<String>,
    /// Counts up at every stop: a new stop at the same line is still a new one.
    pub stops: u32,
    /// Saved scripts whose new code waits for the stopped step to end.
    pub waiting: Vec<String>,
}

/// Where the engine put a breakpoint that was asked for.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDebugLine {
    /// The line asked for, counted from 1.
    pub asked: u32,
    /// The line it stops at: that one, or the next with code; none when no line after has any.
    pub line: Option<u32>,
}

/// One function the stopped script is in.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDebugFrame {
    pub file: String,
    pub name: String,
    /// Empty for a script's own top level.
    pub function: String,
    /// Counted from 1.
    pub line: u32,
}

/// One value the stopped script can see.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDebugValue {
    pub name: String,
    /// `number`, `string`, `boolean`, `table`, `function`, `nil`.
    pub kind: String,
    pub value: String,
    /// What a table is opened by.
    pub reference: Option<u32>,
    /// A number that is the handle of a living thing: its id, and its name in the scene.
    pub entity: Option<String>,
    pub entity_name: Option<String>,
}

/// What a text of Luau gave, run where the stopped script stands (`debug.evaluate`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDebugEvaluated {
    /// The value, named as the text that gave it; a table is opened by its reference.
    pub value: EngineDebugValue,
    /// The thing the value is the handle of: its scene name, else its id.
    pub thing: Option<String>,
    /// That thing's id, as the world names it.
    pub entity: Option<String>,
    /// A sentence the engine has for the person (the script was loaded before the debugger came).
    pub note: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDebugScope {
    pub locals: Vec<EngineDebugValue>,
    pub upvalues: Vec<EngineDebugValue>,
}

/// What the game said since it was asked last.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineSaid {
    /// The number of the newest line the game has said since it was loaded.
    pub made: u32,
    pub lines: Vec<EngineSaidLine>,
}

/// One line a script printed, or a warning of the game.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineSaidLine {
    /// Counted from 1 since the game was loaded.
    pub number: u32,
    pub step: u32,
    pub warning: bool,
    /// Where the `print` was called, as an absolute path and as the project names it; none for a warning.
    pub file: Option<String>,
    pub name: Option<String>,
    /// Counted from 1.
    pub line: Option<u32>,
    pub text: String,
}

/// Whether the game keeps who writes each field, and since which step.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineBlame {
    pub step: u32,
    pub on: bool,
    /// The first step whose writes are known. `None` with `whole`: every write since the game began.
    pub since: Option<u32>,
    /// Whether everything from the game's start is known.
    pub whole: bool,
}

/// A function on the way to a write: the one that wrote, or one that called it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineCaller {
    /// The script, as the project names it.
    pub file: String,
    /// 1-based, as the engine counts lines.
    pub line: u32,
    pub function: Option<String>,
}

/// Who wrote a value or made a thing, and when.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineWriter {
    /// `scene` (a line of a scene file), `script` (a line of a script), `system` (the
    /// engine's physics, interface, animation…), `client` (a tool, such as this editor),
    /// `engine`, `default` (nobody wrote it: the component's own value) or `unknown`
    /// (written before writes were kept).
    pub kind: String,
    pub file: Option<String>,
    /// 1-based.
    pub line: Option<u32>,
    pub function: Option<String>,
    /// The functions that called the one that wrote, nearest first.
    pub callers: Vec<EngineCaller>,
    /// The engine's system, when one wrote.
    pub system: Option<String>,
    /// A client's hand, as its connection named itself (`session.hello`): who it said it is
    /// ("You" for this editor's own), and whether an agent. None when another kind wrote.
    pub who: Option<String>,
    pub agent: Option<bool>,
    /// The first and the last step of this run of writes, and how many they were.
    pub first: Option<u32>,
    pub last: Option<u32>,
    pub writes: Option<u32>,
    /// The value before the run and after it.
    pub old: Option<EngineValue>,
    pub new: Option<EngineValue>,
}

/// Why a field holds its value.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineBlameValue {
    pub step: u32,
    pub value: Option<EngineValue>,
    pub since: Option<u32>,
    pub writer: EngineWriter,
    /// Earlier runs of writes, the newest first.
    pub history: Vec<EngineWriter>,
}

/// Who made a thing.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineBlameEntity {
    pub step: u32,
    pub name: Option<String>,
    pub since: Option<u32>,
    /// `first` is the step it was made in. `None` when that was before writes were kept.
    pub made: Option<EngineWriter>,
}

/// A value that puts a drawn thing where it is, and who wrote it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePlaced {
    pub component: String,
    pub field: String,
    pub value: Option<EngineValue>,
    pub writer: EngineWriter,
}

/// One picture of a game's recorded run, at the step it shows, as a `data:` URL.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineStripPicture {
    pub step: u32,
    pub url: String,
}

/// How a game made from a template looks: its first picture, and its recorded run's pictures.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTemplateLook {
    pub picture: String,
    pub strip: Vec<EngineStripPicture>,
    /// How many steps the run it records is; none when it records none.
    pub run_steps: Option<u32>,
}

/// A template the engine makes a game from: its name, and the line its `template.toml` says about it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTemplate {
    pub name: String,
    pub about: Option<String>,
}

/// The game the engine just made from a template: its folder, and the scene and first
/// script its project file names.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineNewGame {
    pub folder: String,
    pub scene: Option<String>,
    pub script: Option<String>,
}

/// One thing drawn at a pixel, for a press that picks: which, and how it is drawn there.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDrawn {
    pub entity: String,
    pub name: Option<String>,
    /// The component that draws it: `Sprite`, `Rect`, `Text`, `Tilemap`…
    pub kind: String,
    pub layer: i32,
    /// 0 to 255: how much of what lies behind it hides.
    pub alpha: u32,
}

/// An action a player held at one value, from a step on: a run of the game's recorded input.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineInputRun {
    /// The player, counted from 0.
    pub player: u32,
    /// The action, as the game's key map names it (`jump`, `move`).
    pub action: String,
    /// The first step it was held in.
    pub from: u32,
    /// The step it changed in; none while it is still held.
    pub to: Option<u32>,
    /// What it was held at: 1 for a key, between -1 and 1 for an axis.
    pub value: f64,
}

/// Where a thing is drawn: the box around all it draws, in the frame's pixels. The box
/// stands upright around what is turned and is not cut at the frame's edges.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineBox {
    pub entity: String,
    /// Its left edge, from the frame's left.
    pub x: f64,
    /// Its top edge, from the frame's top.
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// It covers nearly all the frame: a backdrop or a shade.
    pub fills: bool,
    /// What draws its part in front: `Sprite`, `Rect`, `Text`, `Tilemap`…
    pub kind: String,
    /// The drawing layer of its part in front.
    pub layer: i32,
}

/// One thing drawn at a pixel.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineHit {
    pub entity: String,
    pub name: Option<String>,
    /// The component that draws it: `Sprite`, `Rect`, `Text`, `Tilemap`…
    pub kind: String,
    pub layer: i32,
    /// 0 to 255: how much of what lies behind it hides.
    pub alpha: u32,
    pub made: Option<EngineWriter>,
    pub placed: Vec<EnginePlaced>,
}

/// What is drawn at a pixel of the frame, the one in front first.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineBlamePixel {
    pub step: u32,
    pub since: Option<u32>,
    pub hits: Vec<EngineHit>,
}

/// The size a game's frame is drawn at, as the project file's `[window] size` says it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineWindowSize {
    pub width: u32,
    pub height: u32,
    /// The project file names it; else it is the engine's own, 960 by 540.
    pub written: bool,
}

/// A setting of the page a web export shows while the player downloads: a key of the
/// project file's `[web]` table.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EngineWebField {
    /// The words in place of the engine's mark, and the browser tab's name.
    Title,
    /// "default": the engine's mark over a line of real progress; "none": nothing of the engine's.
    Loader,
    /// The page's colour, around a frame that does not fill the window.
    Background,
    /// The progress line's colour.
    Accent,
}

/// The page a web export shows while the player downloads, as the project file's `[web]`
/// table writes it. A setting left out is the engine's own.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineWebPage {
    pub title: Option<String>,
    pub loader: Option<String>,
    /// 0xRRGGBB; left out, the window's background.
    pub background: Option<u32>,
    /// 0xRRGGBB; left out, the engine's red.
    pub accent: Option<u32>,
    /// The window's background, as the page's falls back to it.
    pub window_background: u32,
    /// The 1-based line of the `[web]` header, when the file has the table.
    pub line: Option<u32>,
}

/// What an export of the game is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EngineExportTarget {
    /// The folder a static web host serves.
    Web,
    /// A folder for the system the tool runs on: the player and the game's files.
    Desktop,
}

/// A run of the engine tool beside the served game, by what it is for. A window has one
/// of each at most: starting another ends the one before.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EngineRunKind {
    /// `frost export`.
    Export,
    /// `frost dev`: the game in the engine's own window.
    Window,
    /// `frost dev --web`: the game exported for the web and served to a browser.
    Browser,
    /// The player the window's last export for this computer wrote, started from its folder.
    Exported,
    /// `frost export ios|android --play`: the game played on a phone, a simulator or an emulator.
    Phone,
}

/// What a run of the tool says while it runs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum EngineRunEvent {
    /// The folder an export is about to write into, and whether it held files before.
    Folder { folder: String, held: bool },
    /// One line the tool printed, as it printed it.
    Line { text: String },
    /// The address the game is served at, for a browser (`frost dev --web`).
    Serving { url: String },
}

/// How a run of the tool ended.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineRunEnd {
    /// The tool's exit status: 0 when it did what it was asked. None when it was ended
    /// before it said, or when the system ended it.
    pub code: Option<i32>,
    /// Whether it was stopped from here.
    pub stopped: bool,
    /// Why it did not do it, in its words: the first error it printed.
    pub refusal: Option<EngineToolNote>,
}

/// An error or a warning the tool printed: its code when it gave one (`E0517`, `W0452`) and
/// its sentence.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineToolNote {
    pub code: Option<String>,
    pub message: String,
}

/// How an export ended, and what the tool said it wrote.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineExported {
    pub target: EngineExportTarget,
    /// The folder the tool wrote into.
    pub folder: String,
    pub end: EngineRunEnd,
    /// Whether the tool said it exported.
    pub exported: bool,
    /// What it wrote, as it counted it: for this computer one group, the folder; for the
    /// web one for each kind of browser, with what that browser downloads.
    pub groups: Vec<EngineExportGroup>,
    /// What it warned of: a game that saves with no `id` (`W0452`), players of another engine
    /// taken as asked (`E0517`).
    pub warnings: Vec<EngineToolNote>,
    /// For this computer: the player it wrote, the program that plays the game.
    pub player: Option<String>,
}

/// One count the export printed: its heading as the tool wrote it and the files under it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineExportGroup {
    /// The heading, without its colon: `the folder is 3,999,831 bytes`, `a browser with
    /// WebGPU downloads 1,897,756 bytes, 799,128 with gzip`.
    pub said: String,
    /// Who it is about: `the folder`, `a browser with WebGPU`.
    pub who: String,
    pub bytes: u64,
    /// Compressed with gzip, as a web host may serve it.
    pub gzip: Option<u64>,
    pub files: Vec<EngineExportFile>,
}

/// A file the export wrote, by its path inside the folder.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineExportFile {
    pub path: String,
    pub bytes: u64,
    pub gzip: Option<u64>,
}

/// What a game's files cost a player who downloads them, as `frost check --costs` counts them:
/// the files `frost export` copies, as written and with gzip, by kind, the largest, and the known
/// savings (estimates; nothing is changed).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineCosts {
    pub bytes: u64,
    pub gzip: u64,
    /// By kind, the costliest with gzip first: pictures, sounds, fonts, scripts, scenes, other.
    pub kinds: Vec<EngineCostKind>,
    /// Every file, in the order the export copies them.
    pub files: Vec<EngineCostFile>,
    /// The paths of the largest files with gzip, the largest first.
    pub largest: Vec<String>,
    /// How long the engine took to check the game and count its files, in milliseconds, as it
    /// timed itself (`took_ms`); none from an engine that does not say.
    #[serde(default)]
    pub took_ms: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineCostKind {
    pub kind: String,
    pub files: u32,
    pub bytes: u64,
    pub gzip: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineCostFile {
    /// Its path inside the game's folder, as inside the exported `game/`.
    pub path: String,
    pub kind: String,
    pub bytes: u64,
    pub gzip: u64,
    /// What could make it smaller, in the engine's words.
    pub hint: Option<String>,
    /// The bytes it would take then (with gzip, for a sound).
    pub hint_bytes: Option<u64>,
}

/// The game moved to another engine: where it stands on it, and whether it is the same game.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineSwitched {
    pub info: EngineInfo,
    /// The step the game stood at on the engine before, which the new one was played to.
    pub step: u32,
    /// The new engine came to the same world there (the checksums agree): the session goes on.
    /// When not, the game was put back to its start on the new engine.
    pub same: bool,
    /// The world's checksum at that step on the engine before, and on the new one.
    pub before: String,
    pub after: String,
}
