//! An eye of the editor's own on a paused 3D game: the engine draws, picks and boxes from it
//! in place of the game's camera (`eye` on its frame commands, r188 on; its picture's own
//! width and height, exactly, and a flat view with no perspective, `ortho`, r191 on), and
//! nothing of the game is changed by looking. The session keeps one as it keeps a wider view
//! (`wide.rs`); each of the typed reads of the picture may name another for itself.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;

use crate::session::Session;
use crate::types::{EngineFrame, EngineView};
use ide_core::IdeResult;

/// An eye of the editor's own on a 3D game (`eye` on the engine's frame commands, r188 on):
/// where it stands in the world, the quaternion it is turned by (x, y, z, w, as a Transform's),
/// and how wide it sees, in degrees from the picture's bottom to its top; the game camera's
/// own when left out. `ortho`, in place of `fov`, is a flat view (Top, Front, Side): how many
/// world units it shows from its bottom to its top. `width` and `height` are the picture's
/// own pixels, drawn at exactly that size (r191 on); the frame's when left out. The game is
/// drawn, picked and boxed from it; nothing of the game is changed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineEye {
    pub at: [f64; 3],
    pub turn: [f64; 4],
    pub fov: Option<f64>,
    #[serde(default)]
    pub ortho: Option<f64>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

/// How big a picture is and what it shows (`frame.view`): asked from an eye, that eye's
/// picture at its size; else the game camera's. It draws nothing.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFrameView {
    pub step: u32,
    pub width: u32,
    pub height: u32,
    /// The world's rectangle the picture's flat layers show, as `frame.view` gives it (a 2D
    /// game's whole picture).
    pub view: Option<EngineView>,
    /// A 3D game's matrix from the world to clip space, column-major; none in a 2D game's.
    pub view_projection: Option<Vec<f64>>,
}

/// An eye as the engine is told it, with its picture's size beside it, in a command's
/// parameters: its field of view left out is the game camera's, its size left out the frame's.
pub(crate) fn put_eye(asked: &mut Value, eye: &EngineEye) {
    let mut told = json!({ "at": eye.at, "turn": eye.turn });
    if let Some(fov) = eye.fov {
        told["fov"] = json!(fov);
    }
    if let Some(ortho) = eye.ortho {
        told["ortho"] = json!(ortho);
    }
    asked["eye"] = told;
    if let Some(width) = eye.width {
        asked["width"] = json!(width);
    }
    if let Some(height) = eye.height {
        asked["height"] = json!(height);
    }
}

impl Session {
    /// Draws paused pictures of a 3D game, and asks its picks and boxes, from an eye of the
    /// editor's own (the game's camera when none), and returns the picture as it is now. The
    /// game's own camera is not moved and nothing of the game is changed. An eye the engine
    /// refuses (one from before r188 knows none) is not kept: the picture stays the camera's.
    pub fn set_eye(&self, eye: Option<EngineEye>) -> IdeResult<EngineFrame> {
        let before = std::mem::replace(&mut self.conn.lock().eye, eye);
        self.capture().inspect_err(|_| self.conn.lock().eye = before)
    }

    /// The eye a question of the picture is asked from: the one it names, else the one kept.
    pub(crate) fn eye_for(&self, named: Option<&EngineEye>) -> Option<EngineEye> {
        named.cloned().or_else(|| self.conn.lock().eye.clone())
    }

    /// How big the picture is and what it shows, from `eye` (else the eye kept, else the
    /// game's camera). It draws nothing and changes nothing.
    pub fn frame_view(&self, eye: Option<&EngineEye>) -> IdeResult<EngineFrameView> {
        let mut asked = json!({});
        if let Some(eye) = self.eye_for(eye) {
            put_eye(&mut asked, &eye);
        }
        let said = self.call("frame.view", asked)?;
        let side = |name: &str| said["view"][name].as_f64();
        let view = (|| {
            Some(EngineView { left: side("left")?, bottom: side("bottom")?, right: side("right")?, top: side("top")? })
        })();
        let n = |name: &str| said[name].as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or_default();
        Ok(EngineFrameView {
            step: n("step"),
            width: n("width"),
            height: n("height"),
            view,
            view_projection: crate::capture::matrix_of(&said["view_projection"]),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_eye_is_told_with_its_size_beside_it_and_only_what_it_has() {
        let eye = EngineEye {
            at: [1.0, 2.0, 3.0],
            turn: [0.0, 0.0, 0.0, 1.0],
            fov: None,
            ortho: None,
            width: None,
            height: None,
        };
        let mut asked = json!({ "x": 4 });
        put_eye(&mut asked, &eye);
        assert_eq!(asked, json!({ "x": 4, "eye": { "at": [1.0, 2.0, 3.0], "turn": [0.0, 0.0, 0.0, 1.0] } }));
        let flat = EngineEye { ortho: Some(12.0), width: Some(800), height: Some(600), ..eye };
        let mut asked = json!({});
        put_eye(&mut asked, &flat);
        assert_eq!(
            asked,
            json!({ "eye": { "at": [1.0, 2.0, 3.0], "turn": [0.0, 0.0, 0.0, 1.0], "ortho": 12.0 }, "width": 800, "height": 600 })
        );
    }

    #[test]
    fn an_eye_written_before_it_had_a_size_is_read_with_none() {
        let eye: EngineEye = serde_json::from_str(r#"{"at":[0,1,2],"turn":[0,0,0,1],"fov":60}"#).unwrap();
        assert_eq!((eye.ortho, eye.width, eye.height), (None, None, None));
    }
}
