//! Undo and redo of numbers written into the project file (`engine_tuning_write`), without the
//! running game loaded again for them. An engine that takes in a saved project file by itself
//! (r375 and later) loads the game again for a number it was not told of, so the game is told
//! the file's number, the file is written, and the game gets back the number it was played with.

use std::path::Path;
use std::sync::Arc;

use ide_core::IdeResult;
use ide_engine::{EngineStepDone, Session};

/// Moves the step `next` by `exchange`. Answers what it did and whether the running game stands
/// where it stood, with its own numbers: only for a step of numbers, when the file differs in
/// nothing else. Any other step is moved as it is.
pub(super) fn moved(
    session: Option<&Arc<Session>>,
    root: &Path,
    steps: &Path,
    next: &EngineStepDone,
    exchange: impl FnOnce() -> IdeResult<EngineStepDone>,
) -> IdeResult<(EngineStepDone, bool)> {
    let Some((session, numbers)) = session.and_then(|session| Some((session, numbers(root, steps, next)?))) else {
        return Ok((exchange()?, false));
    };
    let Some((step, played)) = tell(session, &numbers) else { return Ok((exchange()?, false)) };
    let done = exchange();
    // Asked before the numbers go back: the engine takes the saved file in before it answers.
    // A game loaded again is at step 0; a playing one has gone on past where it was told.
    let stands = done.is_ok() && session.info().is_ok_and(|info| info.step >= step);
    let back = give_back(session, &played);
    Ok((done?, stands && back))
}

/// The numbers the project file would write after the step, when they are all it changes.
fn numbers(root: &Path, steps: &Path, next: &EngineStepDone) -> Option<Vec<(String, f64)>> {
    let [file] = next.files.as_slice() else { return None };
    if next.what.as_deref() != Some("tuning") {
        return None;
    }
    let now = std::fs::read_to_string(root.join(file)).ok()?;
    ide_engine::tuning_moved(&now, &ide_engine::steps::held(steps, next.step, file)?)
}

/// Sets `numbers` in the running game. Answers its step and the numbers it had; `None`, with
/// those back in place, when the engine refuses one.
fn tell(session: &Session, numbers: &[(String, f64)]) -> Option<(u32, Vec<(String, f64)>)> {
    let step = session.info().ok()?.step;
    let has = session.tuning().ok()?;
    let mut played = Vec::new();
    for (name, value) in numbers {
        let was = has.iter().find(|one| &one.name == name).map(|one| one.value);
        match was {
            Some(was) if session.tuning_set(name, *value).is_ok() => played.push((name.clone(), was)),
            _ => {
                give_back(session, &played);
                return None;
            }
        }
    }
    Some((step, played))
}

fn give_back(session: &Session, played: &[(String, f64)]) -> bool {
    played.iter().fold(true, |all, (name, value)| session.tuning_set(name, *value).is_ok() && all)
}
