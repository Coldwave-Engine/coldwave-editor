//! The one connection to a game's engine, taken in turn: each hold is timed, the wait for it
//! apart from the hold itself, and a slow one is said in the log with the commands it ran. A
//! paged list that waits seconds for its page says there which command held the line meanwhile.

use crate::Connection;
use parking_lot::{Mutex, MutexGuard};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

/// The holds of a game's opening (its first ones, counted) said from this long, waited or held.
const OPENING_SAID: Duration = Duration::from_millis(20);
/// How many holds an opening is.
const OPENING: u32 = 1000;
/// Past the opening, a hold is said from this long.
const LATER_SAID: Duration = Duration::from_millis(250);
/// How many command names one hold keeps for its line in the log.
const NAMED: usize = 6;

/// The engine's connection, held by one asker at a time.
pub struct Line {
    conn: Mutex<Connection>,
    holds: AtomicU32,
}

impl Line {
    pub fn new(conn: Connection) -> Self {
        Self { conn: Mutex::new(conn), holds: AtomicU32::new(0) }
    }

    /// Waits for the connection, and holds it until the guard goes.
    pub fn lock(&self) -> Held<'_> {
        let asked = Instant::now();
        let mut conn = self.conn.lock();
        let at = Instant::now();
        conn.ran.clear();
        conn.ran_count = 0;
        let hold = self.holds.fetch_add(1, Ordering::Relaxed);
        Held { conn, waited: at - asked, at, hold }
    }
}

/// The connection while it is held.
pub struct Held<'a> {
    conn: MutexGuard<'a, Connection>,
    waited: Duration,
    at: Instant,
    hold: u32,
}

impl std::ops::Deref for Held<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        &self.conn
    }
}

impl std::ops::DerefMut for Held<'_> {
    fn deref_mut(&mut self) -> &mut Connection {
        &mut self.conn
    }
}

impl Drop for Held<'_> {
    fn drop(&mut self) {
        let held = self.at.elapsed();
        let said = if self.hold < OPENING { OPENING_SAID } else { LATER_SAID };
        if self.conn.ran_count == 0 || (self.waited < said && held < said) {
            return;
        }
        let ms = |d: Duration| d.as_secs_f64() * 1000.0;
        tracing::info!(
            hold = self.hold,
            calls = self.conn.ran_count,
            ran = %self.conn.ran.join(","),
            waited_ms = ms(self.waited),
            held_ms = ms(held),
            "the engine's connection, held"
        );
    }
}

/// Notes a command run while the connection is held, for the hold's line.
pub(crate) fn ran(conn: &mut Connection, method: &str) {
    conn.ran_count += 1;
    if conn.ran.len() < NAMED {
        conn.ran.push(method.to_owned());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn quiet() -> Connection {
        Connection::new(std::io::Cursor::new(Vec::new()), std::io::sink())
    }

    /// Each hold is counted, and names only the commands run in it.
    #[test]
    fn a_hold_names_the_commands_run_in_it_alone() {
        let line = Line::new(quiet());
        {
            let mut conn = line.lock();
            let _ = conn.call("world.entities", serde_json::json!({}));
            let _ = conn.call("game.info", serde_json::json!({}));
            assert_eq!(
                (conn.ran.clone(), conn.ran_count),
                (vec!["world.entities".to_owned(), "game.info".to_owned()], 2)
            );
        }
        let conn = line.lock();
        assert_eq!((conn.ran.len(), conn.ran_count), (0, 0));
        assert_eq!(line.holds.load(Ordering::Relaxed), 2);
    }
}
