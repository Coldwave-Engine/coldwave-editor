//! The game's picture wider than its camera, for the editor's zoom and pan beyond it: a part of
//! the world drawn in place of the camera's, and the camera's own rectangle to frame it by.

use crate::Host;
use ide_command::command;
use ide_core::IdeResult;
use ide_engine::{EngineFrame, EngineView, Session};
use std::sync::Arc;

async fn with<T: Send + 'static>(
    host: &Host,
    window: &str,
    f: impl FnOnce(Arc<Session>) -> IdeResult<T> + Send + 'static,
) -> IdeResult<T> {
    let session = host.engine.require(host.owner_window(window))?;
    host.blocking(move || f(session)).await
}

/// Draws paused pictures in `view`, a part of the world in place of the camera's (none: the
/// camera's own again); picks and boxes are asked in it too. Returns the picture as it is now.
#[command(trust = always)]
pub async fn engine_set_view(host: &Host, window: &str, view: Option<EngineView>) -> IdeResult<EngineFrame> {
    with(host, window, move |session| session.set_view(view)).await
}

/// The camera's rectangle in the world, whatever part of it the picture shows.
#[command(trust = always)]
pub async fn engine_camera(host: &Host, window: &str) -> IdeResult<Option<EngineView>> {
    with(host, window, |session| session.camera()).await
}

ide_command::domain!(engine_view: engine_set_view, engine_camera);
