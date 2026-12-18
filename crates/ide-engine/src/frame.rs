//! One picture of the game, as the page is handed it.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::types::{EngineView, EngineWound};

/// One picture of the game.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFrame {
    pub step: u32,
    pub width: u32,
    pub height: u32,
    /// The PNG file as base64 text, as the engine sent it (`data:image/png;base64,` plus
    /// this is the picture's URL).
    pub png: String,
    /// Time the engine took to step (when it stepped) and draw this frame, as seen from here.
    pub ms: f64,
    /// When the frame was handed on, in milliseconds since 1970: what `Date.now()` counts,
    /// so the page can tell how old a picture is when it shows it.
    pub sent_at: f64,
    /// The part of the world the picture shows, as the game's camera looked when it was
    /// drawn; none from an engine that does not say.
    pub view: Option<EngineView>,
    /// A 3D game's camera as the picture was drawn with it: 16 numbers, column-major, world to
    /// clip (after the divide x and y from -1 to 1 span the picture, y up). None from a 2D
    /// game, and from an engine that does not say.
    pub view_projection: Option<Vec<f64>>,
    /// How the game was put at this moment when it was gone back to: none for any other picture.
    pub wound: Option<EngineWound>,
    /// The end of the run kept past this moment (gone back to, or played along again): none
    /// when nothing is kept after it.
    pub kept_to: Option<u32>,
    /// The steps of the moments the editor keeps of this game, with a picture of a moment gone
    /// back to or played along a kept run; none with any other.
    pub keyframes: Option<Vec<u32>>,
    /// Where the engine's side of this picture's time went; none for a picture not timed so.
    pub took: Option<crate::capture::EngineFrameTook>,
    /// A playing game's picture that is the one shown already, pixel for pixel: `png` is empty
    /// and the page keeps what it shows (the engine sent no PNG, `frame.capture`'s `unless`).
    #[serde(default)]
    pub same: Option<bool>,
    /// A playing game's picture read from the engine's shared picture (`frame.show`): its
    /// pixels as they are, 8-bit RGBA rows from the top, with `png` empty. Sent to the window
    /// as bytes (ide-host's `pictures::sent`), never as text.
    #[serde(skip)]
    #[specta(skip)]
    pub rgba: Option<Vec<u8>>,
}
