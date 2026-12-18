//! How a thing the game no longer has went: with its scene, when the game's script or a client
//! loaded another, or despawned. The dock says it when the picked thing is not in the new scene.

use crate::Host;
use ide_command::command;
use ide_core::IdeResult;
use ide_engine::EngineGone;

/// How the last thing named `name` went, in the engine's own words; `null` from an engine that
/// cannot say. Never changes the game.
#[command(trust = always)]
pub async fn engine_gone(host: &Host, window: &str, name: String) -> IdeResult<Option<EngineGone>> {
    let session = host.engine.require(host.owner_window(window))?;
    host.blocking(move || session.gone(&name)).await
}

ide_command::domain!(engine_gone: engine_gone);
