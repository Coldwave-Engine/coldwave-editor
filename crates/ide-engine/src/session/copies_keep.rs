//! Keeping copies (r196 on): a copy parked (`copy.park`: its game let go, its folder, base and
//! one moment kept) and woken (the next command that reaches it: here `game.info {copy}`, the
//! smallest), and a copy handed to another conversation (`copy.give`). A copy given is joined by
//! a file the engine writes for its new hand: as at `copy.make {for}`, that file is put at the
//! conversation's own join path and deleted where the engine wrote it, its path in no answer;
//! the conversation the copy had joins nothing from then on.

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;

use super::{Session, parse};

/// What `copy.park` answers: the copy, whether it is parked, what it was, where its game stood.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyParked {
    pub copy: String,
    #[serde(default)]
    pub parked: bool,
    #[serde(default)]
    pub was: Option<String>,
    #[serde(default)]
    pub step: Option<u32>,
    #[serde(default)]
    pub checksum: Option<String>,
    /// Bytes of the moment kept.
    #[serde(default)]
    pub held: Option<u64>,
}

/// What `copy.give` answers, less the join file: the copy, its new hand, the hand it had.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyGiven {
    pub copy: String,
    #[serde(default)]
    pub hand: Option<u32>,
    #[serde(default)]
    pub from: Option<u32>,
    #[serde(default)]
    pub mode: Option<String>,
}

impl Session {
    /// Parks a copy (`copy.park`).
    pub fn copy_park(&self, copy: &str) -> IdeResult<EngineCopyParked> {
        parse(self.call("copy.park", json!({ "copy": copy }))?)
    }

    /// Wakes a parked copy: the next command that reaches it does, here the smallest, `game.info`
    /// sent to it as the owner. The step its game stands at.
    pub fn copy_wake(&self, copy: &str) -> IdeResult<u32> {
        let info = self.call("game.info", json!({ "copy": copy }))?;
        Ok(info["step"].as_u64().unwrap_or_default() as u32)
    }

    /// Draws a copy's game as it stands (`frame.capture` sent to the copy as the owner, the step
    /// from `game.info` to it): what "Each one's copy" shows of it. A parked copy is woken by it.
    pub fn copy_frame(&self, copy: &str) -> IdeResult<crate::EngineFrame> {
        let started = std::time::Instant::now();
        let asks = self.conn.lock().asks;
        let mut drawn = self.call("frame.capture", crate::capture::plain(asks, "copy", json!(copy)))?;
        let step = self.call("game.info", json!({ "copy": copy }))?["step"].as_u64().unwrap_or_default();
        let png = match drawn["png"].take() {
            Value::String(png) => png,
            _ => return Err(IdeError::new(ide_core::error::ErrorKind::Protocol, "The engine drew no picture")),
        };
        Ok(crate::EngineFrame {
            step: step as u32,
            width: drawn["width"].as_u64().unwrap_or_default() as u32,
            height: drawn["height"].as_u64().unwrap_or_default() as u32,
            png,
            ms: started.elapsed().as_secs_f64() * 1000.0,
            sent_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs_f64() * 1000.0)
                .unwrap_or_default(),
            view: None,
            view_projection: None,
            wound: None,
            kept_to: None,
            keyframes: None,
            took: None,
            same: None,
            rgba: None,
        })
    }

    /// Gives a copy to the conversation `tag` (`copy.give`), in `mode`: its hand's join file is
    /// put at that conversation's own path; the conversation it had joins nothing from then on.
    pub fn copy_give(&self, copy: &str, tag: &str, mode: Option<&str>) -> IdeResult<EngineCopyGiven> {
        let mut params = json!({ "copy": copy, "to": tag });
        if let Some(mode) = mode {
            params["mode"] = json!(mode);
        }
        let mut said = self.call("copy.give", params)?;
        let file = said.as_object_mut().and_then(|said| said.remove("file"));
        let given: EngineCopyGiven = parse(said)?;
        let file =
            file.as_ref().and_then(Value::as_str).ok_or_else(|| IdeError::internal("The engine wrote no join file"))?;
        crate::join::copy_given(&self.project, copy, tag);
        let hand = given.hand.map(i64::from);
        crate::join::copy_hand_file(&self.project, tag, copy, std::path::Path::new(file), hand)
            .ok_or_else(|| IdeError::internal("The copy's new hand could not be given its join file"))?;
        Ok(given)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// r196's own answers, as captured over `frost serve`.
    #[test]
    fn a_park_and_a_give_read_as_r196_answers_them() {
        let parked: EngineCopyParked = parse(json!({
            "checksum": "2e95e9e2197ff25c", "copy": "lip", "held": 1963, "ms": 1.35, "parked": true, "step": 30, "was": "live"
        }))
        .unwrap();
        assert_eq!((parked.parked, parked.step, parked.held), (true, Some(30), Some(1963)));
        let given: EngineCopyGiven = parse(json!({ "copy": "lip", "from": null, "hand": 1, "mode": "trial" })).unwrap();
        assert_eq!((given.hand, given.from), (Some(1), None));
    }
}
