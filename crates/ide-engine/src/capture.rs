//! What a picture of the game is asked for with (`frame.capture`): the physics drawn over it
//! when the person shows it; `fast`, the same pixels as straight RGBA in a PNG deflated the
//! fast way, larger but quicker to make; and `times`, the engine's own time for each part of
//! the picture's making. Both are asked of every engine whose protocol lists them.
//!
//! Measured on Embers (3D, 960 by 540, an M-series Mac, engine r336, the door built release):
//! a picture made small took 77 to 84 ms to encode, against a 7 ms draw, and the game was shown
//! at 9 to 11 pictures a second; made fast it takes 2.4 ms, for a fifth more bytes (650 KB of
//! text), and the game is shown at 54 to 59 (`tests/real_preview_pace.rs`).
//! `IDE_ENGINE_FRAME_FAST=0` asks small pictures again, to measure the path both ways;
//! `IDE_ENGINE_FRAME_SHOW=0` asks fast PNGs in place of the shared picture's pixels.

use std::sync::LazyLock;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;

use crate::eye::EngineEye;
use crate::types::EngineView;

/// The environment variable that, set to `0`, asks pictures small rather than fast. Read once.
pub const FAST_FRAMES: &str = "IDE_ENGINE_FRAME_FAST";

static SMALL: LazyLock<bool> = LazyLock::new(|| std::env::var(FAST_FRAMES).is_ok_and(|on| on == "0"));

/// The environment variable that, set to `0`, sends a playing game's pictures as fast PNGs and
/// not as the shared picture's pixels (`frame.show`), to measure the two ways in one app. Read once.
pub const SHOWN_FRAMES: &str = "IDE_ENGINE_FRAME_SHOW";

static NOT_SHOWN: LazyLock<bool> = LazyLock::new(|| std::env::var(SHOWN_FRAMES).is_ok_and(|on| on == "0"));

/// What this engine's `frame.capture` is asked for besides the picture, as its protocol lists it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Asks {
    /// Made fast (`fast`) rather than small.
    pub fast: bool,
    /// With the engine's own times (`times`): `took: {draw, read, encode, text}`.
    pub times: bool,
    /// A playing game's picture is the one made while it stepped (`behind`): the capture
    /// waits for neither the graphics card nor the PNG.
    pub behind: bool,
    /// No PNG when the picture is the one the editor holds (`unless` its id; `same` says so).
    pub unless: bool,
    /// A playing game's steps are asked without the world's checksum (`game.step`'s `checksum`).
    pub checksum: bool,
    /// A playing game's picture is read from the engine's shared picture on this Mac
    /// (`frame.show`), not asked as a PNG: until the engine refuses it once.
    pub show: bool,
}

impl Asks {
    /// What an engine with this protocol listing (`frost protocol`) is asked: an engine that
    /// cannot say is asked nothing more than the picture.
    pub(crate) fn of(protocol: &str) -> Self {
        Self::measured(protocol, *SMALL, *NOT_SHOWN)
    }

    /// [`Asks::of`] with the two switches that measure the picture's path both ways
    /// ([`FAST_FRAMES`], [`SHOWN_FRAMES`]) as given.
    fn measured(protocol: &str, small: bool, not_shown: bool) -> Self {
        let has = |param| crate::blame::has_param(protocol, "frame.capture", param);
        Self {
            fast: has("fast") && !small,
            times: has("times"),
            behind: has("behind"),
            unless: has("unless"),
            checksum: crate::blame::has_param(protocol, "game.step", "checksum"),
            show: cfg!(target_os = "macos")
                && protocol.lines().any(|line| line.split_whitespace().next() == Some("frame.show"))
                && !small
                && !not_shown,
        }
    }
}

/// Where the engine's side of a picture's time went, in milliseconds: the step asked of it
/// and the capture, as timed here (from the request sent to its answer read), and the parts
/// of the capture the engine timed itself (`draw`, `read` back from the graphics card,
/// `encode` as a PNG, made into `text`), none from an engine that does not time them.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFrameTook {
    pub step: f64,
    pub capture: f64,
    pub draw: Option<f64>,
    pub read: Option<f64>,
    pub encode: Option<f64>,
    pub text: Option<f64>,
}

/// The parameters of `frame.capture`: in `wide`, a part of the world wider than the camera's,
/// when one is asked (the engine draws no physics over such a picture).
pub(crate) fn how(overlay: bool, wide: Option<&EngineView>, eye: Option<&EngineEye>, asks: Asks) -> Value {
    let mut how = asked(overlay && wide.is_none(), asks);
    if let Some(view) = wide {
        how["view"] = view_json(view);
    }
    if let Some(eye) = eye {
        crate::eye::put_eye(&mut how, eye);
    }
    how
}

/// The parameters of a plain picture (no overlay, no view, no eye) with `field` set to `value`:
/// a recorded step's, or a copy's.
pub(crate) fn plain(asks: Asks, field: &str, value: Value) -> Value {
    let mut how = asked(false, asks);
    how[field] = value;
    how
}

/// The parameters of a playing game's picture: the one made while it stepped (`behind`), and
/// none at all when it is the picture `held` names, which the editor shows already (`unless`).
/// Never with a view, an eye or the physics over it: those are asked plainly ([`how`]).
pub(crate) fn played(asks: Asks, held: Option<&str>) -> Value {
    let mut how = asked(false, asks);
    how["behind"] = json!(true);
    if asks.unless {
        how["unless"] = json!(held.unwrap_or_default());
    }
    how
}

/// The engine's own times in a picture's answer (`took`), when it gave them.
pub(crate) fn took_of(said: &Value) -> Option<[f64; 4]> {
    let part = |name: &str| said[name].as_f64();
    Some([part("draw")?, part("read")?, part("encode")?, part("text")?])
}

/// A world rectangle as the engine is told it.
pub(crate) fn view_json(view: &EngineView) -> Value {
    json!({ "left": view.left, "bottom": view.bottom, "right": view.right, "top": view.top })
}

/// The camera's matrix in a picture's answer (`view_projection`): its 16 numbers, or none.
pub(crate) fn matrix_of(said: &Value) -> Option<Vec<f64>> {
    let numbers: Vec<f64> = said.as_array()?.iter().filter_map(Value::as_f64).collect();
    (numbers.len() == 16).then_some(numbers)
}

fn asked(overlay: bool, asks: Asks) -> Value {
    let mut how = json!({});
    if overlay {
        how["overlay"] = json!("physics");
    }
    if asks.fast {
        how["fast"] = json!(true);
    }
    if asks.times {
        how["times"] = json!(true);
    }
    how
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_is_asked_fast_and_timed_only_of_an_engine_that_lists_both() {
        let none = Asks::default();
        assert_eq!(asked(false, none), json!({}));
        assert_eq!(asked(true, none), json!({ "overlay": "physics" }));
        let both = Asks { fast: true, times: true, ..Asks::default() };
        assert_eq!(asked(true, both), json!({ "overlay": "physics", "fast": true, "times": true }));
        let r336 = "frame.capture {width?: integer, overlay?: text, fast?: value, times?: value} -> {png: png}";
        assert_eq!(Asks::of(r336), both);
        let older = "frame.capture {width?: integer, overlay?: text} -> {png: png, took: record}";
        assert_eq!(Asks::of(older), none);
        assert_eq!(Asks::of(""), none);
    }

    #[test]
    fn a_playing_games_picture_is_read_from_the_shared_picture_only_of_an_engine_that_lists_frame_show() {
        let shows = "frame.capture {fast?: value} -> {png: png}\nframe.show {width?: integer} -> {surfaces: [number]}";
        assert_eq!(Asks::of(shows).show, cfg!(target_os = "macos"));
        assert!(!Asks::of("frame.capture {fast?: value} -> {png: png}").show);
        assert!(
            !Asks::of("frame.capture {fast?: value, show?: value} -> {png: png}").show,
            "a parameter is not the command"
        );
    }

    #[test]
    fn the_shared_picture_switched_off_asks_fast_pictures_and_small_ones_neither() {
        let shows = "frame.capture {fast?: value} -> {png: png}\nframe.show {width?: integer} -> {surfaces: [number]}";
        let png = Asks::measured(shows, false, true);
        assert_eq!((png.fast, png.show), (true, false));
        let small = Asks::measured(shows, true, false);
        assert_eq!((small.fast, small.show), (false, false));
    }

    #[test]
    fn a_playing_games_picture_is_asked_behind_and_unless_the_one_held_only_of_an_engine_that_lists_them() {
        let doorfast = "frame.capture {width?: integer, overlay?: text, fast?: value, times?: value, behind?: value, unless?: text} -> {png: png}\n\
                        game.step {steps?: integer, checksum?: value} -> {step: integer}";
        let asks = Asks::of(doorfast);
        assert_eq!(asks, Asks { fast: true, times: true, behind: true, unless: true, checksum: true, show: false });
        assert_eq!(played(asks, None), json!({ "fast": true, "times": true, "behind": true, "unless": "" }));
        assert_eq!(played(asks, Some("p1")), json!({ "fast": true, "times": true, "behind": true, "unless": "p1" }));
        let r384 = "frame.capture {width?: integer, overlay?: text, fast?: value, times?: value} -> {png: png}\n\
                    game.step {steps?: integer} -> {step: integer}";
        let asks = Asks::of(r384);
        assert!(!asks.behind && !asks.unless && !asks.checksum);
    }

    #[test]
    fn the_engines_own_times_are_read_only_when_all_four_are_there() {
        let took = json!({ "draw": 8.2, "read": 3.0, "encode": 2.9, "text": 0.4 });
        assert_eq!(took_of(&took), Some([8.2, 3.0, 2.9, 0.4]));
        assert_eq!(took_of(&json!({ "draw": 8.2 })), None);
        assert_eq!(took_of(&Value::Null), None);
    }

    #[test]
    fn a_pictures_matrix_is_sixteen_numbers_or_none() {
        let sixteen: Vec<f64> = (0..16).map(f64::from).collect();
        assert_eq!(matrix_of(&json!(sixteen)), Some(sixteen));
        assert_eq!(matrix_of(&json!([1.0, 0.0, 0.0])), None);
        assert_eq!(matrix_of(&Value::Null), None);
    }

    #[test]
    fn an_eye_is_told_with_its_place_and_turn_and_its_field_of_view_only_when_it_has_one() {
        let eye = EngineEye {
            at: [1.0, 2.0, 3.0],
            turn: [0.0, 0.0, 0.0, 1.0],
            fov: None,
            ortho: None,
            width: None,
            height: None,
        };
        assert_eq!(
            how(false, None, Some(&eye), Asks::default()),
            json!({ "eye": { "at": [1.0, 2.0, 3.0], "turn": [0.0, 0.0, 0.0, 1.0] } })
        );
        let wide = EngineEye { fov: Some(40.0), width: Some(852), height: Some(627), ..eye };
        let asked = how(false, None, Some(&wide), Asks::default());
        assert_eq!(asked["eye"]["fov"], json!(40.0));
        // The picture's size is the command's, beside the eye: drawn at exactly that size.
        assert_eq!((asked["width"].clone(), asked["height"].clone()), (json!(852), json!(627)));
        assert_eq!(how(false, None, None, Asks::default()), json!({}));
    }
}
