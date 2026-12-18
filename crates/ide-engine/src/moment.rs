//! The moment a game was left, kept so it can be come back to: what was played (the engine's
//! `input.history`, with its seed), the step it stood at and the world's checksum there.
//! Continuing plays that tape again from the game's start to the step, and the game is the
//! one that was left only when it comes to the same checksum: a game whose files changed
//! since cannot, and then it is at its start, and says so.

use crate::home_types::{EngineMoment, EngineMomentNotes};
use crate::session::{Session, capture};
use crate::types::EngineFrame;
use crate::wind::{Tape, advance, from_start};
use ide_core::IdeResult;
use serde_json::{Value, json};
use std::path::Path;
use std::sync::atomic::Ordering;

/// What is kept of a moment: what the start screen shows, and the tape to come back with.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct KeptMoment {
    pub step: u32,
    pub checksum: String,
    /// The scene the game is worked in (the editor's choice), which the tape starts from.
    pub scene: Option<String>,
    /// The scene the game stood in at the moment.
    pub at_scene: Option<String>,
    pub seed: Value,
    pub recording: String,
    pub kept_at_ms: u64,
    /// What the editor knew of the game then.
    #[serde(default)]
    pub notes: EngineMomentNotes,
}

impl KeptMoment {
    /// What the start screen shows of it.
    pub fn shown(&self) -> EngineMoment {
        EngineMoment {
            step: self.step,
            scene: self.at_scene.clone(),
            seconds: f64::from(self.step) / f64::from(crate::session::STEPS_PER_SECOND),
            kept_at_ms: self.kept_at_ms,
            notes: self.notes.clone(),
        }
    }

    /// Writes it to `file`, whole or not at all.
    pub fn write(&self, file: &Path) -> IdeResult<()> {
        if let Some(folder) = file.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let part = file.with_extension("part");
        std::fs::write(&part, serde_json::to_vec(self).map_err(std::io::Error::other)?)?;
        std::fs::rename(part, file)?;
        Ok(())
    }

    /// The moment kept in `file`; none when there is none, or it does not read.
    pub fn read(file: &Path) -> Option<KeptMoment> {
        serde_json::from_slice(&std::fs::read(file).ok()?).ok()
    }
}

impl Session {
    /// The moment the game stands at, to keep: its step and checksum, and what was played to
    /// get there. A game held part way through a step (a breakpoint) is no moment.
    pub fn moment(&self, kept_at_ms: u64, notes: EngineMomentNotes) -> IdeResult<KeptMoment> {
        let info = self.call("game.info", json!({}))?;
        let history = self.call("input.history", json!({}))?;
        Ok(KeptMoment {
            step: info["step"].as_u64().unwrap_or_default() as u32,
            checksum: info["checksum"].as_str().unwrap_or_default().to_owned(),
            scene: self.scene.lock().clone(),
            at_scene: info["scene"].as_str().map(str::to_owned),
            seed: history["seed"].clone(),
            recording: history["recording"].as_str().unwrap_or_default().to_owned(),
            kept_at_ms,
            notes,
        })
    }

    /// Plays the kept tape from the game's start to the kept step, or to `at`, a step before it
    /// (a moment of the session pressed on the landing). The picture there when the game is the
    /// one that was left: at the kept step, when it comes to the kept checksum; before it, when
    /// the whole tape was found to come to it (`sure`, as the landing's pictures of it were).
    /// Else none, and the game is put back at its start.
    pub fn come_back(&self, kept: &KeptMoment, at: Option<u32>, sure: bool) -> IdeResult<Option<EngineFrame>> {
        let to = at.map_or(kept.step, |at| at.min(kept.step));
        self.pause();
        *self.scene.lock() = kept.scene.clone();
        let debugging = self.debugging.load(Ordering::Relaxed);
        let winder = self.winder();
        let mut conn = self.conn.lock();
        let result = (|| {
            let mut tape = Tape::new(crate::replay::parse_recording(&kept.recording)?, kept.seed.clone(), kept.step);
            from_start(&winder, &mut conn, &mut tape)?;
            advance(&mut conn, Some(&self.wind), &mut tape, 0, u64::from(to), debugging)?;
            for (player, action) in tape.down.drain(..) {
                conn.call("input.set", json!({ "player": player, "action": action, "value": 0 }))?;
            }
            let came_to = conn.call("game.info", json!({}))?;
            let same =
                if to == kept.step { came_to["checksum"].as_str() == Some(kept.checksum.as_str()) } else { sure };
            if !same {
                from_start(&winder, &mut conn, &mut tape)?;
                return Ok(None);
            }
            capture(&mut conn, 0, self.overlay.load(Ordering::Relaxed)).map(Some)
        })();
        drop(conn);
        result.map_err(|e| self.explained(e))
    }
}
