//! A moment gone back to that was played before the person's edits by hand (time frame 4):
//! its picture says how many it does not hold (`EngineWound::edits_after`), and these bring
//! them forward into it, or take that back.

use super::with;
use crate::Host;
use ide_command::command;
use ide_core::IdeResult;
use ide_engine::EngineFrame;

/// The moment on screen with the person's edits it was played before made again in it, in
/// order; the game is stepped on to it from the keyframe it was reached from. Refused when it
/// holds every edit already. Returns its picture.
#[command(trust = trusted)]
pub async fn engine_bring_forward(host: &Host, window: &str) -> IdeResult<EngineFrame> {
    with(host, window, |session| session.bring_forward()).await
}

/// The moment on screen as it was played, gone to again: edits brought forward into it are not
/// in it any more (Undo of `engine_bring_forward`). Returns its picture.
#[command(trust = trusted)]
pub async fn engine_seek_again(host: &Host, window: &str) -> IdeResult<EngineFrame> {
    with(host, window, |session| session.seek_again()).await
}

ide_command::domain!(engine_edits_after: engine_bring_forward, engine_seek_again);
