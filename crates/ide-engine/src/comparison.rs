//! Observed values from a together test. The reference is never an inferred alone run.
use serde::{Deserialize, Serialize};
use specta::Type;

/// A scalar in the engine's native JSON representation.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(untagged)]
pub enum EngineComparisonValue {
    Number(f64),
    Boolean(bool),
    Text(String),
}

/// A source frame retained with a comparison writer.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineComparisonCaller {
    pub file: String,
    pub line: u32,
    pub function: Option<String>,
    pub text: Option<String>,
}

/// The engine's structured writer, including source text and the values it wrote.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineComparisonWriter {
    pub kind: String,
    #[serde(default)]
    pub file: Option<String>,
    #[serde(default)]
    pub line: Option<u32>,
    #[serde(default)]
    pub function: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub callers: Option<Vec<EngineComparisonCaller>>,
    #[serde(default)]
    pub system: Option<String>,
    #[serde(default)]
    pub who: Option<String>,
    #[serde(default)]
    pub agent: Option<bool>,
    #[serde(default)]
    pub first: Option<u32>,
    #[serde(default)]
    pub last: Option<u32>,
    #[serde(default)]
    pub writes: Option<u32>,
    pub old: Option<EngineComparisonValue>,
    pub new: Option<EngineComparisonValue>,
    pub old_step: Option<u32>,
}

/// One observed step, including an explicitly absent field.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineComparisonSample {
    pub step: u32,
    pub present: bool,
    pub value: Option<EngineComparisonValue>,
    pub writer: Option<EngineComparisonWriter>,
}

/// An alone or combined run. Null presence is unavailable, false is absent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineComparisonRun {
    pub present: Option<bool>,
    pub value: Option<EngineComparisonValue>,
    pub writer: Option<EngineComparisonWriter>,
    pub samples: Vec<EngineComparisonSample>,
    pub error: Option<String>,
}

/// A standalone run identified by its copy or folder, independently of array order.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineComparisonAlone {
    #[serde(default)]
    pub copy: Option<String>,
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub who: Option<String>,
    #[serde(flatten)]
    pub run: EngineComparisonRun,
}

/// Up to five observed steps ending at the first differing step.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineTestComparison {
    pub window: u32,
    pub from: u32,
    pub to: u32,
    pub alone: Vec<EngineComparisonAlone>,
    pub together: EngineComparisonRun,
    pub extra_steps: u32,
}
