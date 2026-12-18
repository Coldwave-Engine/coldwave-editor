//! A picture of a recorded step, only when the engine lists that input to frame.capture.
use super::{Session, view_of};
use crate::EngineFrame;
use ide_core::{IdeError, IdeResult, error::ErrorKind};
use serde_json::{Value, json};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

impl Session {
    /// None when this engine cannot capture a step; never seek or advance the live game.
    pub fn capture_at(&self, step: u32) -> IdeResult<Option<EngineFrame>> {
        if !crate::blame::has_param(self.protocol(), "frame.capture", "step") {
            return Ok(None);
        }
        let started = Instant::now();
        let asks = self.conn.lock().asks;
        let mut drawn = self.call("frame.capture", crate::capture::plain(asks, "step", json!(step)))?;
        let png = match drawn["png"].take() {
            Value::String(png) => png,
            _ => return Err(IdeError::new(ErrorKind::Protocol, "The engine drew no picture")),
        };
        // A successful capture with an explicit step is that step's picture. A newer
        // answer may also name its step: preserve it so the caller can reject a mismatch.
        let at = match drawn.get("step") {
            None => step,
            Some(at) => at
                .as_u64()
                .and_then(|at| u32::try_from(at).ok())
                .ok_or_else(|| IdeError::new(ErrorKind::Protocol, "The engine named an invalid picture step"))?,
        };
        Ok(Some(EngineFrame {
            step: at,
            png,
            width: drawn["width"].as_u64().unwrap_or_default() as u32,
            height: drawn["height"].as_u64().unwrap_or_default() as u32,
            ms: started.elapsed().as_secs_f64() * 1000.0,
            sent_at: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or_default(),
            view: view_of(&drawn["view"]),
            view_projection: crate::capture::matrix_of(&drawn["view_projection"]),
            wound: None,
            kept_to: None,
            keyframes: None,
            took: None,
            same: None,
            rgba: None,
        }))
    }
}

#[cfg(test)]
#[path = "capture_at_tests.rs"]
mod tests;
