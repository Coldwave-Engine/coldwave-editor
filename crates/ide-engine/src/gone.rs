//! A thing that is no longer in the game, as the engine says it went (`blame.gone`): with the
//! scene it was in when the game's script, or a client, loaded another, or despawned. The
//! editor says it when the thing a person had picked is not in the scene the game moved to.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;

use crate::session::Session;
use ide_core::IdeResult;

/// How a thing of a name went, as the engine keeps it while who writes what is kept.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineGone {
    /// A thing of that name is in the game now.
    pub alive: bool,
    /// The step the last thing of that name went in; `None` when none went since it was kept.
    pub step: Option<u32>,
    /// The scene it went with, and the one loaded in its place, as the project names them
    /// (`room1.toml`); `None` for a thing despawned, not taken by a scene.
    pub from: Option<String>,
    pub to: Option<String>,
    /// The engine's own sentence: "hero went with room1.toml at step 3, when play.luau:3 loaded room2.toml".
    pub said: Option<String>,
}

fn words(value: &Value) -> Option<String> {
    value.as_str().filter(|text| !text.is_empty()).map(str::to_owned)
}

impl Session {
    /// How the last thing named `name` went; `None` from an engine that cannot say.
    pub fn gone(&self, name: &str) -> IdeResult<Option<EngineGone>> {
        if !self.has_command("blame.gone") {
            return Ok(None);
        }
        let got = self.call("blame.gone", json!({ "name": name }))?;
        let gone = &got["gone"];
        let scenes = &gone["scenes"];
        Ok(Some(EngineGone {
            alive: got["alive"].as_bool().unwrap_or_default(),
            step: gone["step"].as_u64().and_then(|n| u32::try_from(n).ok()),
            from: words(&scenes["from"]),
            to: words(&scenes["to"]),
            said: words(&got["said"]),
        }))
    }
}
