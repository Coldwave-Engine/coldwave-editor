//! The game's interface through the door: its focus given to a node (`ui.focus`). The
//! interface itself is one of the reads (`ui.tree`).

use ide_core::IdeResult;
use serde::{Deserialize, Serialize};
use serde_json::json;
use specta::Type;

use crate::session::{Session, parse};

/// What `ui.focus` answers: where the interface's focus is now (a node's name, or its id when
/// it has none), which is not the node asked for when that one cannot have it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineUiFocus {
    pub step: u32,
    pub focus: Option<String>,
}

impl Session {
    /// Gives the node `entity` (a name or an id) the interface's focus by the engine's
    /// `ui.focus`, at once and with no step. The answer says where the focus is: not on a
    /// node that cannot have it now.
    pub fn ui_focus(&self, entity: &str) -> IdeResult<EngineUiFocus> {
        parse(self.call("ui.focus", json!({ "entity": entity }))?)
    }
}
