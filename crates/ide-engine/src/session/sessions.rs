//! The games, comparisons and tool runs owned by each editor window.

use super::{Before, Session};
use crate::tool::ToolRun;
use crate::{Children, EngineExportTarget, EngineRunKind};
use ide_core::{IdeError, IdeResult};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// The served game of each window, and the record of their processes.
#[derive(Default)]
pub struct Sessions {
    games: Mutex<HashMap<String, Arc<Session>>>,
    before: Mutex<HashMap<String, Arc<Before>>>,
    /// Make's picked try, live: a copy of the game with the try in place, following the window's
    /// game as Compare's kept game does. One a window.
    seen: Mutex<HashMap<String, Arc<Before>>>,
    /// The windows' runs of the tool that are not a served game (an export), by what they are.
    runs: Mutex<HashMap<(String, EngineRunKind), Arc<ToolRun>>>,
    /// What each window's last export of each kind wrote that plays it: for this computer
    /// the player, for the web the folder.
    exported: Mutex<HashMap<(String, EngineExportTarget), PathBuf>>,
    children: std::sync::OnceLock<Arc<Children>>,
}

impl Sessions {
    /// Keeps the record of started servers in `data_dir`, and ends the ones an earlier run
    /// left behind. Only the first call does anything.
    pub fn attach(&self, data_dir: &Path) {
        self.children.get_or_init(|| {
            let children = Arc::new(Children::new(data_dir.join("engine-children.json")));
            children.reap_orphans();
            children
        });
    }

    /// The record of started processes, once [`Self::attach`] has made one.
    pub fn children(&self) -> Option<Arc<Children>> {
        self.children.get().cloned()
    }

    /// A run of the tool, of `kind`, for the window. The one it replaces is ended.
    pub fn begin_run(&self, window: &str, kind: EngineRunKind) -> Arc<ToolRun> {
        let run = Arc::new(ToolRun::default());
        let old = self.runs.lock().insert((window.to_owned(), kind), run.clone());
        if let Some(old) = old {
            old.stop();
        }
        run
    }

    /// `run` has ended: it is the window's no longer. A newer run of the kind stays.
    pub fn end_run(&self, window: &str, kind: EngineRunKind, run: &Arc<ToolRun>) {
        let mut runs = self.runs.lock();
        let key = (window.to_owned(), kind);
        if runs.get(&key).is_some_and(|current| Arc::ptr_eq(current, run)) {
            runs.remove(&key);
        }
    }

    /// Ends the window's run of `kind`. Returns whether there was one.
    pub fn stop_run(&self, window: &str, kind: EngineRunKind) -> bool {
        let run = self.runs.lock().get(&(window.to_owned(), kind)).cloned();
        if let Some(run) = &run {
            run.stop();
        }
        run.is_some()
    }

    /// What plays the window's last export for `target`, once it has one: the player for
    /// this computer, the folder for the web.
    pub fn exported(&self, window: &str, target: EngineExportTarget) -> Option<PathBuf> {
        self.exported.lock().get(&(window.to_owned(), target)).cloned()
    }

    /// Notes what plays the export for `target` the window has just made, or that it has none.
    pub fn note_exported(&self, window: &str, target: EngineExportTarget, plays: Option<PathBuf>) {
        let mut exported = self.exported.lock();
        let key = (window.to_owned(), target);
        match plays {
            Some(plays) => exported.insert(key, plays),
            None => exported.remove(&key),
        };
    }

    /// Ends every run of the tool the window has.
    fn stop_runs(&self, window: &str) {
        let runs: Vec<_> =
            self.runs.lock().iter().filter(|((of, _), _)| of == window).map(|(_, run)| run.clone()).collect();
        for run in runs {
            run.stop();
        }
    }

    pub fn get(&self, window: &str) -> Option<Arc<Session>> {
        self.games.lock().get(window).cloned()
    }

    /// The window's session, or the error commands answer with when the game is not running.
    pub fn require(&self, window: &str) -> IdeResult<Arc<Session>> {
        self.get(window).ok_or_else(|| IdeError::unavailable("The game is not running"))
    }

    /// Makes `session` the window's game; the one it replaces stops.
    pub fn insert(&self, window: &str, session: Session) -> Arc<Session> {
        if let (Some(children), Some(pid)) = (self.children.get(), session.pid()) {
            children.record(pid);
            *session.children.lock() = Some(children.clone());
        }
        let session = Arc::new(session);
        let old = self.games.lock().insert(window.to_owned(), session.clone());
        if let Some(old) = old {
            old.pause();
        }
        session
    }

    /// Makes `session` the window's game as it was before the change on trial.
    pub fn insert_before(&self, window: &str, session: Session) -> Arc<Before> {
        let before = self.following(session);
        self.before.lock().insert(window.to_owned(), before.clone());
        before
    }

    /// A served copy that follows the window's game, its process recorded to be ended.
    fn following(&self, session: Session) -> Arc<Before> {
        if let (Some(children), Some(pid)) = (self.children.get(), session.pid()) {
            children.record(pid);
            *session.children.lock() = Some(children.clone());
        }
        Arc::new(Before { session, followed: Mutex::default() })
    }

    /// Serves Make's picked try live for the window, in place of the one before.
    pub fn insert_seen(&self, window: &str, session: Session) -> Arc<Before> {
        let seen = self.following(session);
        self.seen.lock().insert(window.to_owned(), seen.clone());
        seen
    }

    pub fn seen(&self, window: &str) -> IdeResult<Arc<Before>> {
        let seen = self.seen.lock().get(window).cloned();
        seen.ok_or_else(|| IdeError::unavailable("No try is live in the game"))
    }

    /// Stops serving the window's live try. Returns whether there was one.
    pub fn stop_seen(&self, window: &str) -> bool {
        self.seen.lock().remove(window).is_some()
    }

    pub fn before(&self, window: &str) -> IdeResult<Arc<Before>> {
        let before = self.before.lock().get(window).cloned();
        before.ok_or_else(|| IdeError::unavailable("No change is being compared"))
    }

    /// Ends the window's comparison. Returns whether there was one.
    pub fn stop_before(&self, window: &str) -> bool {
        self.before.lock().remove(window).is_some()
    }

    /// Stops the window's served game, if it has one. A run of the tool beside it goes on.
    pub fn stop_game(&self, window: &str) -> bool {
        self.stop_before(window);
        self.stop_seen(window);
        let old = self.games.lock().remove(window);
        if let Some(old) = &old {
            old.pause();
        }
        old.is_some()
    }

    /// Stops the window's served game only when it serves `game` (its project file). A stop sent
    /// for a game the window no longer serves (the start screen's, arriving after the opened
    /// project's game started) leaves the window's game playing, and says so in the log.
    pub fn stop_game_of(&self, window: &str, game: &Path) -> bool {
        let mut games = self.games.lock();
        let Some(serving) = games.get(window) else { return false };
        if serving.project != game {
            tracing::info!(
                serving = %serving.project.display(),
                asked = %game.display(),
                "a stop for a game the window no longer serves: the window's game goes on"
            );
            return false;
        }
        let old = games.remove(window);
        drop(games);
        self.stop_before(window);
        self.stop_seen(window);
        old.inspect(|old| old.pause()).is_some()
    }

    /// The window's project closes: its game stops, and every run of the tool it started.
    pub fn stop(&self, window: &str) -> bool {
        self.stop_runs(window);
        self.exported.lock().retain(|(of, _), _| of != window);
        self.stop_game(window)
    }

    /// Stops every game (the app is exiting).
    pub fn stop_all(&self) {
        self.before.lock().clear();
        self.seen.lock().clear();
        let runs: Vec<_> = self.runs.lock().values().cloned().collect();
        for run in runs {
            run.stop();
        }
        for (_, session) in self.games.lock().drain() {
            session.pause();
        }
    }
}
