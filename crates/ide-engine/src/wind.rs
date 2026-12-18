//! Going back along a game that was played.
//!
//! The engine keeps the input of every step (the tape), so any earlier moment can be reached by
//! playing the game again from its start. That is slow in a long game, so while a game is
//! played a keyframe is taken every [`KEY_EVERY`] steps (`game.snapshot`), and going back is
//! putting the nearest one at or before the moment back and stepping on with the tape's input.
//!
//! A keyframe does not hold everything: not what a script keeps in a `local`, and not a
//! change made to the running game by hand after it. So:
//!
//! - a change by hand (`world.set`, a thing made or taken out) drops every keyframe and takes
//!   a new one right after it: nothing is ever stepped across such a change;
//! - a script loaded again keeps the keyframes: going back then plays with today's code;
//! - every time a keyframe is put back, the game stepped on from it must come to the checksum
//!   it had the first time. Those are kept as the game is played (the trail), a few steps
//!   apart, so the check is made on the way to the moment and costs nothing. Every time, not
//!   once a keyframe: whether one gives the same game depends on where the game stands when it
//!   is put back (what its scripts hold in their locals by then). If the game does not come to
//!   the same, the keyframes are dropped and the game is played again from its start, as
//!   before; that costs what going back cost without keyframes, and no more.

use crate::connection::Connection;
use crate::edit_marks::{self, EngineEditMark};
use crate::replay::Held;
use crate::session::{Session, capture};
use crate::types::{EngineFrame, EngineWound, EngineWoundFrom};
use ide_core::{IdeError, IdeResult};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

/// A keyframe is taken each time the game passes a multiple of this many steps: ten seconds.
pub(crate) const KEY_EVERY: u64 = 600;

/// The commands that change the running game by hand. A number of `[tuning]` set is one: a
/// snapshot holds those numbers, so one from before would put the old value back.
pub(crate) const EDITS: [&str; 6] =
    ["world.set", "world.spawn", "world.despawn", "world.insert", "world.remove", "tuning.set"];

/// The engine has no command of that name: an engine from before snapshots.
const NO_COMMAND: &str = "E0412";
/// The engine keeps no more snapshots.
const FULL: &str = "E0434";

/// The game as it stood at a step, kept by the engine.
struct Key {
    id: u64,
    step: u64,
    /// From before a script was loaded again: what it comes to now is not what it came to
    /// then, so there is nothing to hold it to.
    unchecked: bool,
}

/// The input of a game from its start to `end`, and how far along it the game now stands.
pub(crate) struct Tape {
    held: Vec<Held>,
    stop_at_end: bool,
    seed: Value,
    end: u64,
    /// The step the game stands at with this tape's input played to there; `None` before any of it was.
    at: Option<u64>,
    /// The keys the tape holds down at `at`.
    pub(crate) down: Vec<(u32, String)>,
    /// Whether the game got to `at` by a way known to be the first one: from its start, or
    /// from a keyframe and past a checksum of the trail. Only then are its steps written to the trail.
    sure: bool,
    /// Where the last going back started playing from, and how many steps the engine played for it.
    started: (u64, EngineWoundFrom),
    played: u64,
    /// The keys `down` holds were let go of in the engine (a seek ended there): playing on
    /// along the tape presses them again first.
    released: bool,
    /// A script was loaded again since the run was played: going on along the tape plays the
    /// same keys with the new code, which is not the run that was seen.
    changed: bool,
}

impl Tape {
    /// A tape of `held` from the start to `end`, played with `seed`, none of it played yet.
    pub(crate) fn new(held: Vec<Held>, seed: Value, end: u32) -> Self {
        Tape {
            held,
            stop_at_end: false,
            seed,
            end: u64::from(end),
            at: None,
            down: Vec::new(),
            sure: false,
            started: (0, EngineWoundFrom::Start),
            played: 0,
            released: false,
            changed: false,
        }
    }
}

#[derive(Default)]
pub(crate) struct Wind {
    /// What was played, kept while the rail is dragged.
    pub(crate) tape: Option<Tape>,
    /// In the order of their steps.
    keys: Vec<Key>,
    /// The world's checksum at steps the game stood at, as it was the first time.
    trail: BTreeMap<u64, u64>,
    /// No keyframes: the engine has none to give.
    off: bool,
    /// This game did not come back the same from a keyframe.
    unsure: bool,
    /// Who wrote what is kept, but not from the game's start (`blame.on` said `whole: false`).
    pub(crate) unwatched: bool,
    /// Who writes what is being kept (`blame.on` answered on), since this game last started.
    pub(crate) blaming: bool,
    /// How the last going back went, for the picture it ends at.
    wound: Option<EngineWound>,
    /// The keyframe the game was last put back from, and the steps at which the person's edits
    /// made after it were made (`game.restore`'s `edits_after`): what a moment gone back to
    /// does not hold, and what bringing them forward makes again in it.
    restored: Option<Restored>,
    /// The person's edits by hand sent through the session, in order, with the step each was
    /// made at: the engine forgets them once a keyframe from before is put back (it names them
    /// then, as `edits_after`), so bringing them forward sends them again from here.
    made: Vec<Made>,
    /// The steps of the edits the engine named as not held when a keyframe was put back: it
    /// names each once (putting a keyframe back forgets them), so they are kept here.
    named: Vec<u64>,
}

/// One edit by hand: the step it was made at, and the command that made it.
#[derive(Clone)]
struct Made {
    step: u64,
    method: String,
    params: Value,
}

/// A keyframe put back, and the edits made after it that it does not hold.
#[derive(Clone)]
struct Restored {
    id: u64,
    key: u64,
    /// The moment the game was then taken to.
    target: u64,
    /// What the engine names of the edits made after the keyframe (`edits_after`), in order.
    edits: Vec<u64>,
    /// They were brought forward into the moment: it holds them.
    brought: bool,
}

impl Wind {
    /// The person's edits by hand, marked for the moment `target`: those the engine named when
    /// the keyframe it was reached from was put back are not held, unless brought forward.
    fn marks(&self, target: u64) -> Vec<EngineEditMark> {
        let not_held =
            self.restored.as_ref().filter(|r| r.key <= target && !r.brought).map_or(&[][..], |r| &r.edits[..]);
        edit_marks::marks(self.made.iter().map(|m| (m.step, m.method.as_str(), &m.params)), &self.named, not_held)
    }

    /// The game starts again: the engine forgot every snapshot by itself.
    pub(crate) fn start_again(&mut self) {
        self.tape = None;
        self.restored = None;
        self.made.clear();
        self.named.clear();
        self.blaming = false;
        self.keys.clear();
        self.trail.clear();
    }

    /// A script was loaded again: what the game came to before is not what it comes to now.
    pub(crate) fn reloaded(&mut self) {
        self.keys.iter_mut().for_each(|key| key.unchecked = true);
        self.trail.clear();
    }

    fn due(&self, step: u64) -> bool {
        !self.off && step >= KEY_EVERY && !self.keys.iter().any(|key| key.step / KEY_EVERY == step / KEY_EVERY)
    }

    fn mark(&mut self, said: &Value) {
        if let (false, Some(step), Some(checksum)) = (self.off, said["step"].as_u64(), sum(&said["checksum"])) {
            self.trail.insert(step, checksum);
        }
    }
}

/// The game was stepped, by a person or by playing, and `said` is the engine's answer: its
/// checksum goes on the trail, and a keyframe is taken when these ten seconds have none.
pub(crate) fn moved_on(conn: &mut Connection, wind: &Mutex<Wind>, said: &Value) {
    // A script held part way through a step is not a moment of the game.
    if !said["stopped"].is_null() {
        return;
    }
    wind.lock().mark(said);
    if let Some(step) = said["step"].as_u64() {
        key_if_due(conn, wind, step);
    }
}

fn key_if_due(conn: &mut Connection, wind: &Mutex<Wind>, step: u64) {
    if wind.lock().due(step) {
        take_key(conn, wind);
    }
}

fn take_key(conn: &mut Connection, wind: &Mutex<Wind>) {
    match conn.ask("game.snapshot", json!({})) {
        Ok(said) => {
            let (Some(id), Some(step)) = (said["id"].as_u64(), said["step"].as_u64()) else { return };
            let gone = {
                let mut wind = wind.lock();
                wind.keys.retain(|old| old.step != step);
                wind.keys.push(Key { id, step, unchecked: false });
                wind.keys.sort_by_key(|key| key.step);
                // No more than the editor keeps (wind_keep.rs): the engine's memory stays bounded.
                crate::wind_keep::over(&mut wind.keys, |key| key.step)
            };
            for key in gone {
                drop(conn.ask("game.forget", json!({ "id": key.id })));
            }
        }
        Err(code) if code.as_deref() == Some(NO_COMMAND) => {
            let mut wind = wind.lock();
            wind.off = true;
            wind.trail.clear();
        }
        Err(code) if code.as_deref() == Some(FULL) => {
            // A very long game: every other keyframe is let go, and going back steps a little further.
            let gone = crate::wind_keep::thin(&mut wind.lock().keys);
            for key in gone {
                drop(conn.ask("game.forget", json!({ "id": key.id })));
            }
        }
        // Not now (a script is held part way through a step): the next ten seconds bring another.
        Err(_) => {}
    }
}

/// Lets every keyframe go, and the tape of a drag with them.
pub(crate) fn forget(conn: &mut Connection, wind: &Mutex<Wind>) {
    let had = {
        let mut wind = wind.lock();
        wind.tape = None;
        wind.trail.clear();
        !std::mem::take(&mut wind.keys).is_empty()
    };
    if had {
        drop(conn.ask("game.forget", json!({})));
    }
}

/// The running game was changed by hand: no keyframe from before holds, and one is taken of
/// the game as it now is.
pub(crate) fn edited(conn: &mut Connection, wind: &Mutex<Wind>, made: Option<(&str, &Value)>) {
    if wind.lock().off {
        return;
    }
    // A number of the tuning stays set through going back from the start (game.reset and
    // game.seek keep it) while a keyframe holds the old one: none from before it is kept.
    if made.is_some_and(|(method, _)| method == "tuning.set") {
        forget(conn, wind);
        take_key(conn, wind);
        return;
    }
    if let Some((method, params)) = made {
        // Where the game stands: the step the engine names this edit by when it is not held.
        let step = conn.call("game.info", json!({})).ok().and_then(|info| info["step"].as_u64());
        let mut wind = wind.lock();
        // An edit made back in a kept run: the edits of the run after it are of another run now.
        wind.made.retain(|m| step.is_none_or(|step| m.step <= step));
        wind.named.retain(|named| step.is_none_or(|step| *named <= step));
        if let Some(step) = step {
            wind.made.push(Made { step, method: method.to_owned(), params: params.clone() });
        }
    }
    // What was kept of the time after the moment is another run now; the keyframes from
    // before it stay: the engine names, when one is put back, the edits it does not hold
    // (`edits_after`), and can make them again in it. One is taken of the game as it now is,
    // so nothing is ever stepped across the edit.
    let at = {
        let mut wind = wind.lock();
        wind.restored = None;
        wind.tape.take().and_then(|tape| tape.at)
    };
    if let Some(at) = at {
        cut(conn, wind, at);
    }
    take_key(conn, wind);
}

/// Before the game is stepped with no keyframe at all (from its start, or after every one was
/// let go): one of where it stands, so that every moment played after it is gone back to by
/// putting one back, which names the edits it does not hold, and never by starting again.
pub(crate) fn first_key(conn: &mut Connection, wind: &Mutex<Wind>) {
    let none = {
        let wind = wind.lock();
        !wind.off && wind.keys.is_empty() && wind.tape.is_none()
    };
    if none {
        take_key(conn, wind);
    }
}

/// Lets go of what is kept of the time after `step`: the game goes another way from there.
fn cut(conn: &mut Connection, wind: &Mutex<Wind>, step: u64) {
    let gone: Vec<u64> = {
        let mut wind = wind.lock();
        wind.trail.split_off(&(step + 1));
        let gone = wind.keys.iter().filter(|key| key.step > step).map(|key| key.id).collect();
        wind.keys.retain(|key| key.step <= step);
        gone
    };
    for id in gone {
        drop(conn.ask("game.forget", json!({ "id": id })));
    }
}

/// A script was loaded again while the game stands back in a kept run: the keys after the
/// moment stay, played again with the new code, but what was kept of that time (its moments
/// and checksums) is of the run as it was, and goes.
pub(crate) fn reloaded_back(conn: &mut Connection, wind: &Mutex<Wind>) {
    let at = {
        let mut wind = wind.lock();
        let Some(tape) = wind.tape.as_mut() else { return };
        tape.changed = true;
        tape.at
    };
    if let Some(at) = at {
        cut(conn, wind, at);
    }
}

/// The input of the run kept past the moment the game was put back at, when there is one.
pub(crate) fn kept_input(wind: &Mutex<Wind>) -> Option<Vec<Held>> {
    wind.lock().tape.as_ref().map(|tape| tape.held.clone())
}

/// Plays the game `steps` steps on along the run kept past where it stands, with the keys the
/// run held, when there is one: the same keys, and the scripts as they are now. Says the step
/// it reached and the end of the kept run; none when no run is kept (the game plays on live).
/// Once the kept run is played to its end, it is the game's own again and nothing is kept;
/// unless `wrap` (Loop is on): then the game stops at the run's end with the run still kept,
/// for [`Winder::again`] to play it from its start.
pub(crate) fn play_along(
    conn: &mut Connection,
    wind: &Mutex<Wind>,
    steps: u32,
    debugging: bool,
    breaking: bool,
    wrap: bool,
) -> IdeResult<Option<(u64, u64)>> {
    // With a breakpoint set the game is played live, so that it stops there: a replay along
    // the kept keys would let it go on. The kept run ends where the game stands. (The
    // debugger itself is attached to every game the editor starts, for a script's error to
    // stop at its line: that alone does not end the run kept.)
    // A saved run stops at its end once (`run_finished`); played on from there, the game is
    // the person's again, with every key of the run let go.
    if (breaking && !wind.lock().tape.as_ref().is_some_and(|t| t.stop_at_end)) || run_finished(wind) {
        let_go(conn, wind);
        return Ok(None);
    }
    let Some(mut tape) = wind.lock().tape.take() else { return Ok(None) };
    let Some(at) = tape.at else {
        wind.lock().tape = Some(tape);
        return Ok(None);
    };
    if std::mem::take(&mut tape.released) {
        for (player, action, value) in values_at(&tape.held, at) {
            conn.call("input.set", json!({ "player": player, "action": action, "value": value }))?;
        }
    }
    let to = (at + u64::from(steps)).min(tape.end);
    let result = advance(conn, Some(wind), &mut tape, at, to, debugging);
    tape.at = Some(to);
    let end = tape.end;
    let stop = tape.stop_at_end;
    if to < end || wrap || stop {
        wind.lock().tape = Some(tape);
    }
    result?;
    if wrap || stop {
        return Ok(Some((to, end)));
    }
    // Past the kept run's end the game plays on live: what is left of these steps, and on.
    let left = at + u64::from(steps) - to;
    let mut reached = to;
    if left > 0 {
        let said = conn.call("game.step", json!({ "steps": left }))?;
        moved_on(conn, wind, &said);
        reached = said["step"].as_u64().unwrap_or(to + left);
    }
    Ok(Some((reached, end)))
}

/// The steps of the moments kept of the game now, in order.
pub(crate) fn keyframes(wind: &Mutex<Wind>) -> Vec<u32> {
    wind.lock().keys.iter().map(|key| key.step as u32).collect()
}

/// New input is played from where the game stands (a key of it is pressed): a run kept past
/// it ends there, with every key let go.
pub(crate) fn let_go(conn: &mut Connection, wind: &Mutex<Wind>) {
    let Some(tape) = wind.lock().tape.take() else { return };
    let Some(at) = tape.at else { return };
    for (player, action) in tape.down {
        drop(conn.call("input.set", json!({ "player": player, "action": action, "value": 0 })));
    }
    cut(conn, wind, at);
}

impl Session {
    /// The game as it was at `step`: put there again with the input the engine recorded, then
    /// every input at rest. What came after `step` is kept, with the moments kept of it, and
    /// can be gone to again, until the game moves on from here (it is played, stepped, a key
    /// of it is pressed or it is changed by hand): then it is gone, as on a tape played over.
    /// A paused game only; the picture is the one at `step`.
    pub fn seek(&self, step: u32) -> IdeResult<EngineFrame> {
        self.pause();
        let mut conn = self.conn.lock();
        // While who wrote what is asked for and is not known from the game's start, going
        // back plays the game from its start: only so is all of it known. A keyframe would
        // put back a world whose earlier writes nobody watched.
        if std::mem::take(&mut self.wind.lock().unwatched) {
            // The tape of a drag stays: it is all that was played, which the engine no longer
            // has once a drag went back. It stands nowhere now, so the game starts again.
            let tape = self.wind.lock().tape.take();
            forget(&mut conn, &self.wind);
            self.wind.lock().tape = tape.map(|tape| Tape { at: None, ..tape });
        }
        let result = (|| {
            let mut tape = self.wound(&mut conn, step)?;
            // Nobody holds a key now; the tape still says who held what, for going on along it.
            for (player, action) in &tape.down {
                conn.call("input.set", json!({ "player": player, "action": action, "value": 0 }))?;
            }
            tape.released = true;
            // What was played after the moment is kept, and the moments kept of it: a drag
            // back and forth is free. It goes when the game moves on from here (`let_go`).
            self.wind.lock().tape = Some(tape);
            self.wound_frame(capture(&mut conn, 0, self.overlay.load(Ordering::Relaxed))?)
        })();
        drop(conn);
        result.map_err(|e| self.explained(e))
    }

    /// The moment the game was last put back at, with the person's edits it did not hold made
    /// again in it, in order, as one (`game.restore` with `again`): the keyframe it was reached
    /// from is put back with them and the game is stepped on to the moment with the tape's keys.
    /// What was kept after the moment (played with the edits) stays kept. Refused when the moment
    /// on screen was not reached from a keyframe, or holds every edit already.
    pub fn bring_forward(&self) -> IdeResult<EngineFrame> {
        self.pause();
        let mut conn = self.conn.lock();
        let result = (|| {
            let debugging = self.debugging.load(Ordering::Relaxed);
            let (restored, tape) = {
                let mut wind = self.wind.lock();
                (wind.restored.clone(), wind.tape.take())
            };
            let (Some(restored), Some(mut tape)) = (restored, tape) else {
                return Err(IdeError::invalid("This moment holds every edit: there is nothing to bring forward"));
            };
            if restored.brought || restored.edits.is_empty() || tape.at != Some(restored.target) {
                self.wind.lock().tape = Some(tape);
                return Err(IdeError::invalid("This moment holds every edit: there is nothing to bring forward"));
            }
            // The engine named these when the keyframe was put back, and forgot them: each is
            // sent again, in order, by the command that made it. All of them, or none.
            let made: Vec<Made> = self.wind.lock().made.iter().filter(|m| m.step > restored.key).cloned().collect();
            let named: Vec<u64> = made.iter().map(|m| m.step).collect();
            if named != restored.edits {
                self.wind.lock().tape = Some(tape);
                return Err(IdeError::invalid(
                    "Not brought forward: some of these edits were not made through this window (a part put on or taken off), and cannot be made again here",
                ));
            }
            let began = Instant::now();
            let said = conn.call("game.restore", json!({ "id": restored.id, "again": true }))?;
            let key = said["step"].as_u64().unwrap_or(restored.key);
            for m in &made {
                conn.call(&m.method, m.params.clone())?;
            }
            tape.down = down_at(&tape.held, key);
            tape.released = false;
            tape.played = 0;
            // The game from here is not the one the trail holds: nothing of it is written there.
            tape.sure = false;
            tape.started = (key, EngineWoundFrom::Keyframe);
            advance(&mut conn, None, &mut tape, key, restored.target, debugging)?;
            for (player, action) in &tape.down {
                conn.call("input.set", json!({ "player": player, "action": action, "value": 0 }))?;
            }
            tape.released = true;
            tape.at = Some(restored.target);
            {
                let mut wind = self.wind.lock();
                wind.restored = Some(Restored { brought: true, ..restored.clone() });
                let edits = wind.marks(restored.target);
                wind.wound = Some(EngineWound {
                    changed: tape.changed,
                    from: key as u32,
                    start: EngineWoundFrom::Keyframe,
                    steps: tape.played as u32,
                    ms: began.elapsed().as_secs_f64() * 1000.0,
                    keyframes: Vec::new(),
                    kept_to: 0,
                    edits_after: 0,
                    edits,
                });
                wind.tape = Some(tape);
            }
            self.wound_frame(capture(&mut conn, 0, self.overlay.load(Ordering::Relaxed))?)
        })();
        drop(conn);
        result.map_err(|e| self.explained(e))
    }

    /// The moment on screen gone to again from its keyframe as it was played: edits brought
    /// forward into it are not in it any more (Undo of [`Session::bring_forward`]).
    pub fn seek_again(&self) -> IdeResult<EngineFrame> {
        let at = {
            let mut wind = self.wind.lock();
            let at = wind.tape.as_ref().and_then(|tape| tape.at);
            if let Some(tape) = wind.tape.as_mut() {
                tape.at = None;
            }
            at
        };
        let Some(at) = at else { return Err(IdeError::invalid("The game does not stand at a moment gone back to")) };
        self.seek(at as u32)
    }

    /// Loads saved input into the same tape that scrubbing and Play use, at step zero.
    pub(crate) fn load_run_tape(
        &self,
        mut held: Vec<Held>,
        seed: Value,
        steps: u32,
        scene: Option<String>,
        saves: Option<toml::Value>,
    ) -> IdeResult<EngineFrame> {
        // Give the Input lane the whole held stretch even before its first step is played.
        for run in crate::replay::held_runs(&held).into_iter().filter(|r| r.to.is_none()) {
            held.push(Held { step: u64::from(steps), player: run.player, action: run.action, value: 0.0 });
        }
        self.pause();
        self.set_loop(false)?;
        let previous_scene = std::mem::replace(&mut *self.scene.lock(), scene);
        let mut conn = self.conn.lock();
        let result = (|| {
            let mut tape = Tape::new(held, seed, steps);
            from_start(&self.winder(), &mut conn, &mut tape)?;
            if let Some(saves) = saves {
                let history = conn.call("input.history", json!({}))?;
                let initial: toml::Table = history["recording"]
                    .as_str()
                    .unwrap_or_default()
                    .parse()
                    .map_err(|e| IdeError::invalid(format!("The engine's starting input does not read: {e}")))?;
                let empty = toml::Value::Table(toml::Table::new());
                if initial.get("saves").unwrap_or(&empty) != &saves {
                    return Err(IdeError::invalid(
                        "This run starts from different saves. The editor cannot play those starting saves yet.",
                    ));
                }
            }
            tape.at = Some(0);
            tape.stop_at_end = true;
            self.wind.lock().tape = Some(tape);
            self.wound_frame(capture(&mut conn, 0, self.overlay.load(Ordering::Relaxed))?)
        })();
        drop(conn);
        if result.is_err() {
            *self.scene.lock() = previous_scene;
        }
        result.map_err(|e| self.explained(e))
    }

    /// The game at `step` of the run the project records (its `recording`), not of what was
    /// played here: where a failing test says the run first differs. What was played here is
    /// gone; the rail then goes over the recorded run up to `step`.
    pub fn seek_recorded(&self, step: u32) -> IdeResult<EngineFrame> {
        self.pause();
        let mut conn = self.conn.lock();
        // Another game from here: nothing kept of the one played is of use, whether or not
        // the engine forgets its snapshots by itself for this.
        forget(&mut conn, &self.wind);
        let result = conn
            .call("game.seek", json!({ "step": step }))
            .and_then(|_| capture(&mut conn, 0, self.overlay.load(Ordering::Relaxed)));
        drop(conn);
        result.map_err(|e| self.explained(e))
    }

    /// The game as it was at `step` while the rail is dragged: like [`Session::seek`], but what
    /// came after is kept until the drag ends with a seek, so the pointer can go back and
    /// forth along all that was played.
    pub fn scrub(&self, step: u32) -> IdeResult<EngineFrame> {
        self.pause();
        let mut conn = self.conn.lock();
        let result = (|| {
            let tape = self.wound(&mut conn, step)?;
            self.wind.lock().tape = Some(tape);
            self.wound_frame(capture(&mut conn, 0, self.overlay.load(Ordering::Relaxed))?)
        })();
        drop(conn);
        result.map_err(|e| self.explained(e))
    }

    /// The picture of a moment gone back to, with how it was reached; the keyframes as they
    /// stand after the going back (a seek lets go of those after its moment).
    fn wound_frame(&self, mut frame: EngineFrame) -> IdeResult<EngineFrame> {
        let mut wind = self.wind.lock();
        let kept_to = wind.tape.as_ref().map_or(0, |tape| tape.end as u32).max(frame.step);
        frame.kept_to = Some(kept_to).filter(|kept| *kept > frame.step);
        frame.keyframes = Some(wind.keys.iter().map(|key| key.step as u32).collect());
        frame.wound = wind.wound.take().map(|wound| EngineWound {
            keyframes: wind.keys.iter().map(|key| key.step as u32).collect(),
            kept_to,
            ..wound
        });
        Ok(frame)
    }

    /// How many keyframes are kept of this game now.
    pub fn keyframes(&self) -> usize {
        self.wind.lock().keys.len()
    }

    /// False once this game did not come back the same from a keyframe: going back in it
    /// plays it again from its start whenever that happens.
    pub fn winds_quickly(&self) -> bool {
        !self.wind.lock().unsure
    }

    /// The run kept for Loop: the one kept past a moment gone back to, else all that was
    /// played, kept from where the game stands (which does not move).
    pub(crate) fn keep_played(&self) -> IdeResult<()> {
        if self.wind.lock().tape.is_some() {
            return Ok(());
        }
        let mut conn = self.conn.lock();
        let step = conn.call("game.info", json!({}))?["step"].as_u64().unwrap_or_default() as u32;
        let tape = self.wound(&mut conn, step)?;
        let mut wind = self.wind.lock();
        wind.wound = None;
        wind.tape = Some(tape);
        Ok(())
    }

    /// Where the run kept past the moment the game stands at ends; `None` when none is kept past it.
    pub(crate) fn kept_past(&self) -> IdeResult<Option<u64>> {
        let end = self.wind.lock().tape.as_ref().map(|tape| tape.end);
        let Some(end) = end else { return Ok(None) };
        let step = self.conn.lock().call("game.info", json!({}))?["step"].as_u64().unwrap_or_default();
        Ok((end > step).then_some(end))
    }

    /// What going back to a moment needs of this session, for the play loop to hold.
    pub(crate) fn winder(&self) -> Winder {
        Winder { wind: self.wind.clone(), scene: self.scene.clone(), debugging: self.debugging.clone() }
    }

    fn wound(&self, conn: &mut Connection, step: u32) -> IdeResult<Tape> {
        self.winder().wound(conn, step)
    }
}

/// What going back to a moment of the game needs: the moments kept and the tape, the scene
/// worked in, and whether the debugger is attached. The session's, shared with its play loop.
pub(crate) struct Winder {
    wind: Arc<Mutex<Wind>>,
    scene: Arc<Mutex<Option<String>>>,
    debugging: Arc<AtomicBool>,
}

impl Winder {
    /// How many of the person's edits the moment `target` does not hold: those the engine named
    /// when the keyframe it was reached from was put back, unless they were brought forward.
    fn edits_after(&self, target: u64) -> u32 {
        let wind = self.wind.lock();
        let Some(restored) = wind.restored.as_ref().filter(|r| r.key <= target && !r.brought) else { return 0 };
        restored.edits.len() as u32
    }

    /// Loop: the game at the start of the run kept, to play it along again. The run is not
    /// let go, and nothing is said of this going back (it is no seek of the person's).
    pub(crate) fn again(&self, conn: &mut Connection) -> IdeResult<()> {
        let mut tape = self.wound(conn, 0)?;
        for (player, action) in &tape.down {
            conn.call("input.set", json!({ "player": player, "action": action, "value": 0 }))?;
        }
        tape.released = true;
        let mut wind = self.wind.lock();
        wind.wound = None;
        wind.tape = Some(tape);
        Ok(())
    }

    /// Puts the game at `step` of its tape (the one a drag holds, else what the engine
    /// recorded) and gives the tape back, taken out of the session: with the keys the tape
    /// holds at that step still held.
    pub(crate) fn wound(&self, conn: &mut Connection, step: u32) -> IdeResult<Tape> {
        let debugging = self.debugging.load(Ordering::Relaxed);
        let held = self.wind.lock().tape.take();
        let mut tape = match held {
            Some(tape) => tape,
            None => {
                let history = conn.call("input.history", json!({}))?;
                // Where the game stands is a moment of the first time too.
                let now = conn.call("game.info", json!({}))?;
                self.wind.lock().mark(&now);
                Tape {
                    stop_at_end: false,
                    held: crate::replay::parse_recording(history["recording"].as_str().unwrap_or_default())?,
                    seed: history["seed"].clone(),
                    end: history["step"].as_u64().unwrap_or_default(),
                    // Nothing of it is played yet: the first move puts the game somewhere it knows.
                    at: None,
                    down: Vec::new(),
                    sure: false,
                    started: (0, EngineWoundFrom::Start),
                    played: 0,
                    released: false,
                    changed: false,
                }
            }
        };
        let target = u64::from(step).min(tape.end);
        let began = Instant::now();
        tape.played = 0;
        // On from where the game stands when that is the nearest; else from the nearest
        // keyframe at or before the moment, else from the start.
        let nearest = self.wind.lock().keys.iter().rev().find(|key| key.step <= target).map(|key| key.step);
        let at = match tape.at {
            Some(at) if at <= target && nearest.is_none_or(|key| key <= at) => {
                tape.started = (at, EngineWoundFrom::Here);
                if std::mem::take(&mut tape.released) {
                    for (player, action, value) in values_at(&tape.held, at) {
                        conn.call("input.set", json!({ "player": player, "action": action, "value": value }))?;
                    }
                }
                at
            }
            _ => self.back(conn, &mut tape, target, debugging)?,
        };
        advance(conn, Some(&self.wind), &mut tape, at, target, debugging)?;
        tape.at = Some(target);
        // The keyframes are said with the picture, once what came after the moment is let go.
        // (Read before the wind is locked to keep it: a lock is not taken twice in one statement.)
        let edits = self.wind.lock().marks(target);
        self.wind.lock().wound = Some(EngineWound {
            changed: tape.changed,
            from: tape.started.0 as u32,
            start: tape.started.1,
            steps: tape.played as u32,
            ms: began.elapsed().as_secs_f64() * 1000.0,
            keyframes: Vec::new(),
            kept_to: 0,
            edits_after: self.edits_after(target),
            edits,
        });
        Ok(tape)
    }

    /// Puts the game at the nearest keyframe at or before `target`, or at its start, steps it
    /// on to where the trail can vouch for it, and says which step it stands at: one at or
    /// before `target`.
    fn back(&self, conn: &mut Connection, tape: &mut Tape, target: u64, debugging: bool) -> IdeResult<u64> {
        loop {
            let found = {
                let wind = self.wind.lock();
                wind.keys.iter().rev().find(|key| key.step <= target).map(|key| {
                    // Where the game's checksum is known: on the way to the moment when there
                    // is such a step, else the first one after it. At the keyframe itself
                    // there is nothing to step and so nothing to check.
                    let after = (key.step + 1, target);
                    let check = (after.0 <= after.1)
                        .then(|| wind.trail.range(after.0..=after.1).next_back())
                        .flatten()
                        // Past the moment only as far again as the moment is from the keyframe: a
                        // check never costs more than the going back itself.
                        .or_else(|| {
                            wind.trail
                                .range(target + 1..)
                                .next()
                                .filter(|(step, _)| key.step < target && **step - target <= target - key.step)
                        })
                        .map(|(step, checksum)| (*step, *checksum));
                    (key.id, key.step, if key.unchecked { None } else { check })
                })
            };
            let Some((id, key, check)) = found else { return from_start(self, conn, tape) };
            let restored = self.wind.clone();
            let put = |conn: &mut Connection, tape: &mut Tape| {
                let done = conn.ask("game.restore", json!({ "id": id }));
                if let Ok(said) = &done {
                    let mut wind = restored.lock();
                    let edits = said["edits_after"].as_array().into_iter().flatten().filter_map(Value::as_u64);
                    for step in edits {
                        if !wind.named.contains(&step) {
                            wind.named.push(step);
                        }
                    }
                    wind.named.sort_unstable();
                    let edits = wind.named.iter().copied().filter(|step| *step > key).collect();
                    wind.restored = Some(Restored { id, key, target, edits, brought: false });
                }
                tape.down = down_at(&tape.held, key);
                tape.released = false;
                tape.sure = false;
                tape.started = (key, EngineWoundFrom::Keyframe);
                done
            };
            if put(conn, tape).is_err() {
                // It is gone, or not to be had now: without it.
                self.wind.lock().keys.retain(|k| k.id != id);
                continue;
            }
            // Nothing is known of the game after this keyframe: nothing can say it is not the same.
            let Some((step, checksum)) = check else { return Ok(key) };
            advance(conn, None, tape, key, step, debugging)?;
            let came_to = conn.call("game.info", json!({}))?;
            if sum(&came_to["checksum"]) == Some(checksum) {
                if step <= target {
                    tape.sure = true;
                    return Ok(step);
                }
                // Checked past the moment: back to the keyframe, which is now known to be good from here.
                if put(conn, tape).is_ok() {
                    tape.sure = true;
                    return Ok(key);
                }
            }
            // Not the game it was: something is kept where a keyframe does not reach. From the
            // start, then, which is the game itself; keyframes are taken again on the way, and
            // each use of one is checked like this one was.
            self.wind.lock().unsure = true;
            return from_start(self, conn, tape);
        }
    }
}

/// A checksum as the engine writes it, 16 hex digits, as a number.
fn sum(checksum: &Value) -> Option<u64> {
    u64::from_str_radix(checksum.as_str()?, 16).ok()
}

/// Starts the game again with the tape's seed, in the scene being worked in.
pub(crate) fn from_start(session: &Winder, conn: &mut Connection, tape: &mut Tape) -> IdeResult<u64> {
    conn.call("game.reset", json!({ "seed": tape.seed }))?;
    if let Some(name) = &*session.scene.lock() {
        conn.call("scene.load", json!({ "name": name }))?;
    }
    tape.down.clear();
    tape.released = false;
    // What is played from the start is the game itself: its steps are the trail from here.
    tape.sure = true;
    tape.started = (0, EngineWoundFrom::Start);
    // The engine forgot every snapshot with the reset.
    session.wind.lock().start_again();
    Ok(0)
}

/// The value of each key the tape holds down when the game stands at `step`, before that step's own changes.
fn values_at(held: &[Held], step: u64) -> Vec<(u32, String, f64)> {
    let mut down: Vec<(u32, String, f64)> = Vec::new();
    for h in held.iter().filter(|h| h.step < step) {
        down.retain(|(player, action, _)| !(*player == h.player && *action == h.action));
        if h.value != 0.0 {
            down.push((h.player, h.action.clone(), h.value));
        }
    }
    down
}

/// The keys the tape holds down when the game stands at `step`, before that step's own changes.
fn down_at(held: &[Held], step: u64) -> Vec<(u32, String)> {
    let mut down: Vec<(u32, String)> = Vec::new();
    for h in held.iter().filter(|h| h.step < step) {
        down.retain(|(player, action)| !(*player == h.player && *action == h.action));
        if h.value != 0.0 {
            down.push((h.player, h.action.clone()));
        }
    }
    down
}

/// Plays the tape from step `from` to step `to`: each change of input at its step, and the
/// steps between. With `wind`, a keyframe is taken at every tenth second passed that has
/// none, and a game known to be the first one leaves its checksums on the trail.
pub(crate) fn advance(
    conn: &mut Connection,
    wind: Option<&Mutex<Wind>>,
    tape: &mut Tape,
    from: u64,
    to: u64,
    debugging: bool,
) -> IdeResult<()> {
    let mut at = from;
    let mut changes = tape.held.iter().filter(|h| h.step >= from && h.step < to).peekable();
    while at < to {
        while let Some(h) = changes.next_if(|h| h.step <= at) {
            conn.call("input.set", json!({ "player": h.player, "action": h.action, "value": h.value }))?;
            tape.down.retain(|(player, action)| !(*player == h.player && *action == h.action));
            if h.value != 0.0 {
                tape.down.push((h.player, h.action.clone()));
            }
        }
        let mut until = changes.peek().map_or(to, |h| h.step.min(to));
        if wind.is_some() {
            until = until.min((at / KEY_EVERY + 1) * KEY_EVERY);
        }
        let said = replay(conn, at, until, debugging)?;
        tape.played += until - at;
        at = until;
        if let Some(wind) = wind {
            if tape.sure {
                wind.lock().mark(&said);
            }
            if at.is_multiple_of(KEY_EVERY) {
                key_if_due(conn, wind, at);
            }
        }
    }
    Ok(())
}

/// Steps a game being played again from step `at` up to step `to`, and gives the engine's
/// last answer. What was played once is not debugged again: a script that stops at a
/// breakpoint on the way is let go on.
fn replay(conn: &mut Connection, mut at: u64, to: u64, debugging: bool) -> IdeResult<Value> {
    loop {
        let said = conn.call("game.step", json!({ "steps": to - at }))?;
        let reached = said["step"].as_u64().unwrap_or(to);
        // A step that ended early counts as taken, so the step alone does not say it.
        let held = debugging
            && conn.call("debug.state", json!({})).is_ok_and(|state| state["state"].as_str() == Some("paused"));
        if held {
            conn.call("debug.continue", json!({}))?;
            // What it said was of a step part way through.
            if reached >= to {
                return Ok(Value::Null);
            }
        } else if reached >= to {
            return Ok(said);
        }
        at = reached;
    }
}

/// A saved file stops precisely at its end; ordinary kept history still plays on live.
pub(crate) fn run_finished(wind: &Mutex<Wind>) -> bool {
    wind.lock().tape.as_ref().is_some_and(|t| t.stop_at_end && t.at == Some(t.end))
}
