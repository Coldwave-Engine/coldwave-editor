//! Going back in time. The engine keeps the input of every step (`input.history`) and a
//! game replays exactly, so any earlier moment is the game run again from its start with
//! that input, up to the moment.

use crate::types::EngineInputRun;
use ide_core::error::ErrorKind;
use ide_core::{IdeError, IdeResult};
use std::collections::{BTreeMap, BTreeSet};

/// One value held from one step on: `input.set` to send before stepping past `step`.
#[derive(Clone, Debug, PartialEq)]
pub struct Held {
    pub step: u64,
    pub player: u32,
    pub action: String,
    pub value: f64,
}

/// How many steps a player held which values.
type Run = (u64, BTreeMap<String, f64>);

/// What `input.history` returns (`recording = [{ steps = 5 }, { player = 1, steps = 7,
/// move = -1 }]`: each player's runs in order, absent actions at rest), as the changes to
/// make while replaying, in step order. Past the end of a player's runs that player's
/// actions are at rest (the engine's rule), so a player whose runs end before the
/// longest's lets go of what it held there.
pub fn parse_recording(recording: &str) -> IdeResult<Vec<Held>> {
    let unexpected = |what: &str| {
        IdeError::new(ErrorKind::Protocol, format!("The engine's input history has an unexpected shape: {what}"))
    };
    let table: toml::Table = recording.parse().map_err(|e: toml::de::Error| unexpected(&e.to_string()))?;
    let runs = table.get("recording").and_then(toml::Value::as_array).ok_or_else(|| unexpected("no recording"))?;
    // Per player: the runs in order, and every action the player ever holds.
    let mut tracks: BTreeMap<u32, Vec<Run>> = BTreeMap::new();
    for run in runs {
        let run = run.as_table().ok_or_else(|| unexpected("a run is not a table"))?;
        let (mut player, mut steps, mut values) = (0u32, 0u64, BTreeMap::new());
        for (key, value) in run {
            let number = value.as_float().or_else(|| value.as_integer().map(|n| n as f64));
            let number = number.ok_or_else(|| unexpected(&format!("`{key}` is not a number")))?;
            match key.as_str() {
                "player" => player = number as u32,
                "steps" => steps = number as u64,
                _ => drop(values.insert(key.clone(), number)),
            }
        }
        tracks.entry(player).or_default().push((steps, values));
    }
    let longest = tracks.values().map(|runs| runs.iter().map(|(steps, _)| steps).sum::<u64>()).max().unwrap_or(0);
    let mut held = Vec::new();
    for (player, runs) in tracks {
        let actions: BTreeSet<&String> = runs.iter().flat_map(|(_, values)| values.keys()).collect();
        let mut now: BTreeMap<&String, f64> = BTreeMap::new();
        let mut step = 0u64;
        for (steps, values) in &runs {
            for action in &actions {
                let value = values.get(*action).copied().unwrap_or(0.0);
                if now.insert(action, value).unwrap_or(0.0) != value {
                    held.push(Held { step, player, action: (*action).clone(), value });
                }
            }
            step += steps;
        }
        if step < longest {
            let still = now.into_iter().filter(|(_, value)| *value != 0.0);
            held.extend(still.map(|(action, _)| Held { step, player, action: action.clone(), value: 0.0 }));
        }
    }
    held.sort_by_key(|h| h.step);
    Ok(held)
}

/// What each player held, as runs: an action held at one value from a step until the step
/// it changed (`to`), or still held (`to` is `None`). An action at rest is no run.
pub fn held_runs(held: &[Held]) -> Vec<EngineInputRun> {
    let mut open: BTreeMap<(u32, &str), (u32, f64)> = BTreeMap::new();
    let mut runs = Vec::new();
    for change in held {
        let key = (change.player, change.action.as_str());
        let step = u32::try_from(change.step).unwrap_or(u32::MAX);
        if let Some((from, value)) = open.remove(&key) {
            runs.push(EngineInputRun {
                player: change.player,
                action: change.action.clone(),
                from,
                to: Some(step),
                value,
            });
        }
        if change.value != 0.0 {
            open.insert(key, (step, change.value));
        }
    }
    let still = open.into_iter().map(|((player, action), (from, value))| EngineInputRun {
        player,
        action: action.to_owned(),
        from,
        to: None,
        value,
    });
    runs.extend(still);
    runs.sort_by(|a, b| (a.from, a.player, &a.action).cmp(&(b.from, b.player, &b.action)));
    runs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_was_held_is_runs_from_the_step_it_began_to_the_one_it_changed() {
        let held = parse_recording(
            "recording = [\n    { steps = 5 },\n    { steps = 7, move = 1 },\n    { steps = 3, move = -1 },\n    \
             { steps = 2 },\n    { player = 1, steps = 6, jump = 1 },\n    { player = 1, steps = 4, jump = 1 },\n]\n",
        )
        .unwrap();
        let runs: Vec<_> = held_runs(&held).into_iter().map(|r| (r.player, r.action, r.from, r.to, r.value)).collect();
        assert_eq!(
            runs,
            [
                // One held without a break is one run, however many runs of the record it spans;
                // its player's runs end at step 10, so it is let go there.
                (1, "jump".to_owned(), 0, Some(10), 1.0),
                (0, "move".to_owned(), 5, Some(12), 1.0),
                (0, "move".to_owned(), 12, Some(15), -1.0),
            ]
        );
        assert_eq!(held_runs(&[]), []);
    }

    #[test]
    fn reads_each_players_runs_as_changes_in_step_order() {
        let held = parse_recording(
            "recording = [\n    { steps = 5 },\n    { steps = 7, move = 1 },\n    { steps = 3 },\n    \
             { player = 1, steps = 6, move = -1, jump = 1 },\n    { player = 1, steps = 9, move = -1 },\n]\n",
        )
        .unwrap();
        let brief: Vec<_> = held.iter().map(|h| (h.step, h.player, h.action.as_str(), h.value)).collect();
        assert_eq!(
            brief,
            [(0, 1, "jump", 1.0), (0, 1, "move", -1.0), (5, 0, "move", 1.0), (6, 1, "jump", 0.0), (12, 0, "move", 0.0)]
        );
    }

    #[test]
    fn a_player_whose_runs_end_first_lets_go_there() {
        // The second player held for 10 steps of 20: the engine writes no run for its rest.
        let held = parse_recording(
            "recording = [\n    { steps = 10, move = 1 },\n    { steps = 10 },\n    { player = 1, steps = 10, move = -1 },\n]\n",
        )
        .unwrap();
        let brief: Vec<_> = held.iter().map(|h| (h.step, h.player, h.value)).collect();
        assert_eq!(brief, [(0, 0, 1.0), (0, 1, -1.0), (10, 0, 0.0), (10, 1, 0.0)]);
        // The longest runs end with the record: what is held there is still held.
        let held = parse_recording("recording = [\n    { steps = 4, jump = 1 },\n]\n").unwrap();
        assert_eq!(held_runs(&held)[0].to, None);
    }

    #[test]
    fn an_empty_history_has_nothing_to_hold_and_a_broken_one_says_so() {
        assert_eq!(parse_recording("recording = []\n").unwrap(), []);
        assert_eq!(parse_recording("nothing = 1").unwrap_err().kind, ErrorKind::Protocol);
    }
}
