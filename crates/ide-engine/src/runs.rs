//! The runs played: one kept when its recording stopped, to be saved as a test, and Loop,
//! which plays the run kept past a moment again from its start each time it ends.
use crate::connection::Connection;
use crate::session::Session;
use crate::wind::Winder;
use ide_core::{IdeError, IdeResult};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};

/// A run kept when its recording stopped: its keys, its length and the scene it started in.
pub(crate) struct KeptRun {
    pub(crate) source: Option<String>,
    pub(crate) recording: String,
    pub(crate) steps: u32,
    pub(crate) scene: Option<String>,
}

/// Loop: whether it is on, and the game's checksum at the end of each lap, in order.
#[derive(Default)]
pub(crate) struct Looping {
    pub(crate) on: AtomicBool,
    pub(crate) laps: Mutex<Vec<String>>,
}

/// Loop, in the play loop: at the kept run's end its checksum is written down and the game
/// starts the run again (the next picture is its start); with no run kept (a key, a change by
/// hand, a breakpoint set) the game plays on live and Loop is over.
pub(crate) fn lap(
    conn: &mut Connection,
    along: IdeResult<Option<(u64, u64)>>,
    wrap: bool,
    looping: &Looping,
    winder: &Winder,
) -> IdeResult<Option<(u64, u64)>> {
    match along {
        Ok(Some((reached, end))) if wrap && reached >= end => {
            let said = conn.call("world.checksum", json!({}))?;
            looping.laps.lock().push(said["checksum"].as_str().unwrap_or_default().to_owned());
            winder.again(conn)?;
            Ok(Some((reached, end)))
        }
        Ok(None) if wrap => {
            looping.on.store(false, Ordering::Relaxed);
            Ok(None)
        }
        along => along,
    }
}

impl Session {
    /// Keeps the run played since the game's start, to be saved as a test ([`Self::save_test`])
    /// whatever the game does meanwhile, and says how many steps it is. A run is its keys: one
    /// with a change made by hand or a number set while it played is not, and is refused.
    pub fn keep_run(&self) -> IdeResult<u32> {
        let history = self.call("input.history", json!({}))?;
        let edits: Vec<u64> = history["edits"].as_array().into_iter().flatten().filter_map(Value::as_u64).collect();
        if let Some(first) = edits.first() {
            return Err(IdeError::invalid(format!(
                "This run has a change made by hand at step {first}, which its keys do not make again. Record it again without changes."
            )));
        }
        if history["tuning"].as_array().is_some_and(|set| !set.is_empty()) {
            return Err(IdeError::invalid(
                "A number was set while this run played, which its keys do not set again. Record it again without changes.",
            ));
        }
        let steps = history["step"].as_u64().unwrap_or_default() as u32;
        if steps == 0 {
            return Err(IdeError::invalid("Nothing was played: a test needs at least one step."));
        }
        *self.kept_run.lock() = Some(KeptRun {
            source: None,
            recording: history["recording"].as_str().unwrap_or_default().to_owned(),
            steps,
            scene: self.scene(),
        });
        Ok(steps)
    }

    /// Saves the run [`Self::keep_run`] kept as a test named `name`, with a picture at each
    /// step of `shots` and at the end ([`crate::test::save_test`]); the run is let go once saved.
    pub fn save_test(&self, name: &str, shots: &[u32]) -> IdeResult<crate::test_result::EngineTest> {
        let mut kept = self.kept_run.lock();
        let Some(run) = kept.as_ref() else {
            return Err(IdeError::invalid("No run is kept: record one first."));
        };
        let tested = crate::test::save_test_from(
            &self.frost,
            &self.project,
            &crate::test::NewTest {
                name,
                recording: &run.recording,
                steps: run.steps,
                scene: run.scene.as_deref(),
                shots,
            },
            run.source.as_deref(),
        )?;
        *kept = None;
        Ok(tested)
    }

    /// Lets go of a kept run without saving it.
    pub fn drop_run(&self) -> IdeResult<()> {
        *self.kept_run.lock() = None;
        Ok(())
    }

    /// Loop on or off. On, playing goes along the run kept (all that was played, when nothing
    /// was gone back in) and starts it again from its start each time it ends; a key pressed,
    /// a change by hand or a breakpoint set ends the run kept, and so Loop.
    pub fn set_loop(&self, on: bool) -> IdeResult<()> {
        if on {
            self.keep_played()?;
        }
        self.looping.on.store(on, Ordering::Relaxed);
        Ok(())
    }

    /// Loop on only where it can be true: a run is kept past the moment the game stands at (it
    /// was gone back to). Played on from step 0 nothing is kept past it, and Loop on would play an
    /// empty run again and again: then nothing is turned on. Says whether Loop is on.
    pub fn loop_when_kept(&self) -> IdeResult<bool> {
        if self.kept_past()?.is_none() {
            return Ok(false);
        }
        self.looping.on.store(true, Ordering::Relaxed);
        Ok(true)
    }

    /// Whether Loop is on (it goes off by itself when the run kept ends).
    pub fn looping(&self) -> bool {
        self.looping.on.load(Ordering::Relaxed)
    }

    /// The game's checksum at the end of each lap of Loop so far, in order.
    pub fn laps(&self) -> Vec<String> {
        self.looping.laps.lock().clone()
    }
}
