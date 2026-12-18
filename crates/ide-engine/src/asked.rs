//! What the editor asked the engine: every command through the door counted by its name, with
//! the size of its answers and the time they took. The door is one at a time, so a picture
//! waits behind whatever is asked before it: this is where an editor that asks too much shows.
//!
//! `IDE_ENGINE_DOOR_LOG=/path/to/file` also writes every command to a file, for measuring a
//! real session: `> seconds method params` as it is asked (the seconds since the game
//! started) and `ms method bytes` as it is answered.

use std::collections::BTreeMap;
use std::io::Write;
use std::time::{Duration, Instant};

/// The env variable naming a file every command is written to as it is answered.
pub const DOOR_LOG: &str = "IDE_ENGINE_DOOR_LOG";

/// One command's count: how many times it was asked, the bytes of its answers and their time.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Asked {
    pub calls: u64,
    pub bytes: u64,
    pub ms: f64,
    /// The slowest answer.
    pub worst_ms: f64,
}

/// The count of every command asked over one connection, by the command's name.
pub struct Tally {
    by: BTreeMap<String, Asked>,
    log: Option<std::fs::File>,
    /// When the connection opened: the log says how far into it each command was asked.
    opened: Instant,
}

impl Default for Tally {
    fn default() -> Self {
        Self { by: BTreeMap::new(), log: None, opened: Instant::now() }
    }
}

impl Tally {
    pub(crate) fn new() -> Self {
        let log = std::env::var_os(DOOR_LOG)
            .filter(|file| !file.is_empty())
            .and_then(|file| std::fs::OpenOptions::new().create(true).append(true).open(file).ok());
        Self { log, ..Self::default() }
    }

    /// A command goes in: in the log an ask with no answer after it is the one the door waits on.
    pub(crate) fn asking(&mut self, method: &str, params: &serde_json::Value) {
        if let Some(log) = &mut self.log {
            let params = params.to_string();
            let at = self.opened.elapsed().as_secs_f64();
            let _ = writeln!(log, "> {at:.3} {method} {}", params.get(..160).unwrap_or(&params));
        }
    }

    pub(crate) fn answered(&mut self, method: &str, bytes: usize, took: Duration) {
        let ms = took.as_secs_f64() * 1000.0;
        // Most commands are asked again and again: the name is only copied the first time.
        if !self.by.contains_key(method) {
            self.by.insert(method.to_owned(), Asked::default());
        }
        if let Some(asked) = self.by.get_mut(method) {
            asked.calls += 1;
            asked.bytes += bytes as u64;
            asked.ms += ms;
            asked.worst_ms = asked.worst_ms.max(ms);
        }
        if let Some(log) = &mut self.log {
            let _ = writeln!(log, "{ms:.2} {method} {bytes}");
        }
    }

    /// Every command asked so far, by name.
    pub fn all(&self) -> Vec<(String, Asked)> {
        self.by.iter().map(|(name, asked)| (name.clone(), *asked)).collect()
    }

    /// One command's count; all zero for one never asked.
    pub fn of(&self, method: &str) -> Asked {
        self.by.get(method).copied().unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_is_counted_with_its_bytes_and_its_slowest_answer() {
        let mut tally = Tally::default();
        tally.answered("world.get", 100, Duration::from_millis(2));
        tally.answered("world.get", 300, Duration::from_millis(5));
        tally.answered("game.step", 10, Duration::from_millis(1));
        let get = tally.of("world.get");
        assert_eq!((get.calls, get.bytes), (2, 400));
        assert!((get.ms - 7.0).abs() < 1e-6 && (get.worst_ms - 5.0).abs() < 1e-6);
        assert_eq!(tally.of("frame.capture"), Asked::default());
        assert_eq!(tally.all().iter().map(|(name, _)| name.as_str()).collect::<Vec<_>>(), ["game.step", "world.get"]);
    }
}
