//! The game's picture wider than its camera: a part of the world the person zoomed out or
//! panned to, drawn by the engine in place of the camera's (`frame.capture`'s `view`), at the
//! camera's own scale. Picks and boxes are asked in the same view, so a thing outside the
//! camera is seen, picked and outlined where it is. The camera's rectangle stays the one
//! `frame.view` answers; the game is not changed.

use serde_json::{Value, json};

use crate::session::Session;
use crate::types::{EngineFrame, EngineView};
use ide_core::IdeResult;

impl Session {
    /// Draws paused pictures, and asks picks and boxes, in `view` (the camera's own when none),
    /// and returns the picture as it is now.
    pub fn set_view(&self, view: Option<EngineView>) -> IdeResult<EngineFrame> {
        self.conn.lock().wide = view;
        self.capture()
    }

    /// The camera's rectangle in the world, as the engine says it, whatever is drawn.
    pub fn camera(&self) -> IdeResult<Option<EngineView>> {
        let said = self.call("frame.view", json!({}))?;
        let side = |name: &str| said["view"][name].as_f64();
        Ok((|| {
            Some(EngineView { left: side("left")?, bottom: side("bottom")?, right: side("right")?, top: side("top")? })
        })())
    }

    /// Puts the wide view, when one is set, into a pick's or a box's parameters; and the eye
    /// of a 3D game it is asked from: `eye` when named, else the editor's own while it looks
    /// from one, with its picture's size.
    pub(crate) fn in_wide(&self, asked: &mut Value, eye: Option<&crate::eye::EngineEye>) {
        if let Some(view) = self.conn.lock().wide.as_ref() {
            asked["view"] = crate::capture::view_json(view);
        }
        if let Some(eye) = self.eye_for(eye) {
            crate::eye::put_eye(asked, &eye);
        }
    }
}
