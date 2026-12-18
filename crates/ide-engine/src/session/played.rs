//! A playing game's steps and pictures, asked the way an engine that lists them answers
//! fastest: each step without the world's checksum but a few a second,
//! and the picture the engine made on another thread while the game stepped (`behind`), with
//! no PNG at all when it is the one shown already (`unless`). Measured in Night City on a
//! shared Mac: 12.6 to 13.3 pictures a second asked plainly, 51.9 to 55.4 asked so.
//!
//! The picture shows an earlier step than the game stands at: the answer says which, and that
//! is the step the picture is handed on with. A picture asked plainly when play stops (the
//! page's own capture after Pause) shows the game as it stands.

use super::{Connection, EngineFrame, stepped_capture, took, view_of};
use ide_core::error::ErrorKind;
use ide_core::{IdeError, IdeResult};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// How long a picture sent waits to be taken before the next is sent anyway: a window that
/// went away (reloaded, closed) takes nothing, and the game is not left without pictures.
const TAKEN_WITHIN: Duration = Duration::from_secs(1);

/// A playing game's pictures on their way to the window, one at a time once the window says it
/// takes them ([`Handed::taken`]): a picture is sent only when the one before it was taken, and
/// the game steps on meanwhile. Sent every picture, a window slower than the game was handed
/// each in turn, so it showed the steps of its own pace (14 of 60 steps a second, as the game
/// ran away behind it) with every picture still to come held in memory. A sink that never says
/// it took one (the engine's tests) is sent every picture, as before.
#[derive(Debug, Default)]
pub(crate) struct Handed(Mutex<HandedState>);

#[derive(Debug, Default)]
struct HandedState {
    /// The window has said it takes pictures.
    paced: bool,
    sent: u64,
    taken: u64,
    last_sent: Option<Instant>,
}

impl Handed {
    /// A new play: nothing sent, and nothing held back until the window says it took a picture.
    pub(crate) fn start(&self) {
        *self.0.lock() = HandedState::default();
    }

    pub(crate) fn sent(&self) {
        let mut state = self.0.lock();
        state.sent += 1;
        state.last_sent = Some(Instant::now());
    }

    pub(crate) fn taken(&self) {
        let mut state = self.0.lock();
        state.paced = true;
        state.taken = (state.taken + 1).min(state.sent);
    }

    /// Whether a picture may be sent now: every one sent before it has been taken (those sent
    /// before the window first said so too), or the last waited longer than [`TAKEN_WITHIN`].
    pub(crate) fn free(&self) -> bool {
        let mut state = self.0.lock();
        if !state.paced || state.taken >= state.sent {
            return true;
        }
        let late = state.last_sent.is_none_or(|at| at.elapsed() >= TAKEN_WITHIN);
        if late {
            state.taken = state.sent;
        }
        late
    }
}

/// The world's checksum is still asked of a playing game once in this many steps (a second):
/// going back to a moment checks the game against these on its way (`wind.rs`'s trail).
const SUM_EVERY: u64 = 60;

/// Whether the steps from `from` to `to` pass a step whose checksum is kept.
pub(crate) fn summed(from: u64, to: u64) -> bool {
    from / SUM_EVERY != to / SUM_EVERY
}

/// Steps a playing game: without the checksum when the engine can leave it out and `sum` is false.
pub(crate) fn step(conn: &mut Connection, steps: u32, sum: bool) -> IdeResult<Value> {
    let mut params = json!({ "steps": steps });
    if conn.asks.checksum && !sum {
        params["checksum"] = json!(false);
    }
    conn.call("game.step", params)
}

/// Steps a playing game and has its picture. Asked plainly, as a paused picture is, from an
/// engine without `behind` and while a view or an eye of the editor's own is asked.
pub(crate) fn capture(conn: &mut Connection, steps: u32, sum: bool) -> IdeResult<(EngineFrame, Option<Value>)> {
    if !conn.asks.behind || conn.wide.is_some() || conn.eye.is_some() {
        return stepped_capture(conn, steps, false);
    }
    let started = Instant::now();
    let stepped = if steps > 0 { Some(step(conn, steps, sum)?) } else { None };
    let (step_ms, capturing) = (started.elapsed().as_secs_f64() * 1000.0, Instant::now());
    if conn.asks.show {
        match shown(conn, started, step_ms, capturing, stepped.as_ref()) {
            Some(frame) => return Ok((frame, stepped)),
            // Refused (another Mac's engine, a device that is not Metal's) or not readable here:
            // the PNG from now on.
            None => conn.asks.show = false,
        }
    }
    let held = conn.shown.take();
    let mut drawn = conn.call("frame.capture", crate::capture::played(conn.asks, held.as_deref()))?;
    let capture_ms = capturing.elapsed().as_secs_f64() * 1000.0;
    conn.shown = drawn["id"].as_str().map(str::to_owned);
    let same = drawn["same"] == true;
    let png = match drawn["png"].take() {
        Value::String(png) => png,
        Value::Null if same => String::new(),
        _ => return Err(IdeError::new(ErrorKind::Protocol, "The engine drew no picture")),
    };
    let step = match drawn["step"].as_u64() {
        Some(step) => Some(step),
        None => stepped.as_ref().and_then(|said| said["step"].as_u64()),
    };
    let frame = EngineFrame {
        step: step.unwrap_or_default() as u32,
        width: drawn["width"].as_u64().unwrap_or_default() as u32,
        height: drawn["height"].as_u64().unwrap_or_default() as u32,
        png,
        ms: started.elapsed().as_secs_f64() * 1000.0,
        sent_at: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or_default(),
        // That picture's view, as the answer says it: the camera now may be elsewhere.
        view: view_of(&drawn["view"]),
        view_projection: crate::capture::matrix_of(&drawn["view_projection"]),
        wound: None,
        kept_to: None,
        keyframes: None,
        took: Some(took(step_ms, capture_ms, &drawn["took"])),
        same: same.then_some(true),
        rgba: None,
    };
    Ok((frame, stepped))
}

/// A playing game's picture from the engine's shared picture (`frame.show`), read at once:
/// none when the engine refuses it or the picture cannot be read here.
fn shown(
    conn: &mut Connection,
    started: Instant,
    step_ms: f64,
    capturing: Instant,
    stepped: Option<&Value>,
) -> Option<EngineFrame> {
    let mut said = conn.call("frame.show", json!({})).ok()?;
    let (width, height) = (said["width"].as_u64()? as u32, said["height"].as_u64()? as u32);
    let id = said["surfaces"].get(said["shown"].as_u64()? as usize)?.as_u64()? as u32;
    let rgba = crate::surface::rgba(id, width, height)?;
    let capture_ms = capturing.elapsed().as_secs_f64() * 1000.0;
    let step = said["step"].as_u64().or_else(|| stepped.and_then(|s| s["step"].as_u64()));
    let draw = said["took"]["draw"].as_f64();
    Some(EngineFrame {
        step: step.unwrap_or_default() as u32,
        width,
        height,
        png: String::new(),
        ms: started.elapsed().as_secs_f64() * 1000.0,
        sent_at: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or_default(),
        view: view_of(&said["view"]),
        view_projection: crate::capture::matrix_of(&said["view_projection"].take()),
        wound: None,
        kept_to: None,
        keyframes: None,
        took: Some(crate::capture::EngineFrameTook {
            step: step_ms,
            capture: capture_ms,
            draw,
            read: None,
            encode: None,
            text: None,
        }),
        same: None,
        rgba: Some(rgba),
    })
}

/// The part of the world a picture shows: in the capture's answer, else asked (it draws nothing).
pub(crate) fn view(conn: &mut Connection, said: &Value) -> Option<crate::types::EngineView> {
    match view_of(said) {
        Some(view) => Some(view),
        None if conn.no_view => None,
        None => match conn.call("frame.view", json!({})) {
            Ok(said) => view_of(&said["view"]),
            Err(_) => {
                conn.no_view = true;
                None
            }
        },
    }
}

#[cfg(test)]
#[path = "played_tests.rs"]
mod tests;
