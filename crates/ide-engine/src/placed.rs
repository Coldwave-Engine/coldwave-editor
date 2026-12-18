//! Where a thing under a placed parent is in the world, as `world.entities` answers it.

use serde::{Deserialize, Serialize};
use specta::Type;

/// Where a thing under a placed parent is in the world, as `world.entities` answers it: its
/// place (`at`), its turn and its scale, each a list of the numbers the game's kind has.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineWorldPlace {
    #[serde(default)]
    pub at: Vec<f64>,
    #[serde(default)]
    pub turn: Vec<f64>,
    #[serde(default)]
    pub scale: Vec<f64>,
}
