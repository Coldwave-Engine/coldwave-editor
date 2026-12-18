//! Runs a request against the window's game off the command thread.
use crate::Host;
use ide_core::IdeResult;
use ide_engine::Session;
use std::path::PathBuf;
use std::sync::Arc;

pub(super) fn find_frost(configured: Option<&str>) -> IdeResult<PathBuf> {
    ide_engine::find_frost(configured, &ide_engine::ColdwavePlaces::here()).map(|frost| frost.file)
}

pub(super) async fn with<T: Send + 'static>(
    host: &Host,
    window: &str,
    f: impl FnOnce(Arc<Session>) -> IdeResult<T> + Send + 'static,
) -> IdeResult<T> {
    let session = host.engine.require(host.owner_window(window))?;
    host.blocking(move || f(session)).await
}

/// The window's game when it is `project`'s. The start screen's finished game may still be
/// playing in the window as a project opens; taken for the project's running game, the project's
/// own was never started and the window said "The game stopped" once the start screen let its
/// game go (round ten, under load). Said in the log when it is set aside.
pub(super) fn of_project(session: Option<Arc<Session>>, project: Option<&std::path::Path>) -> Option<Arc<Session>> {
    let session = session?;
    if project == Some(session.project.as_path()) {
        return Some(session);
    }
    tracing::info!(
        serving = %session.project.display(),
        project = ?project.map(std::path::Path::display),
        "the window's engine serves another game than the project's: the project's is not running"
    );
    None
}

/// The project file the window `main`'s game is served from, for a test's stop to name.
#[cfg(test)]
pub(super) fn serving(host: &Host) -> String {
    let session = host.engine.get(host.owner_window("main"));
    session.map(|session| session.project.to_string_lossy().into_owned()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::super::{engine_info, engine_start, engine_status, engine_stop};

    /// Against the real engine: a game of another folder playing in the window (the start
    /// screen's) is not the project's running game; once the project's is started, it is.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn another_games_engine_in_the_window_is_not_the_projects_running_game() {
        let found = std::env::var("FROST_BIN")
            .ok()
            .map(std::path::PathBuf::from)
            .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
        let Some(frost) = found else {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        let other = tmp.path().join("start-screen");
        for folder in [&root, &other] {
            std::fs::create_dir_all(folder).unwrap();
            std::fs::write(folder.join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
            std::fs::write(folder.join("demo.toml"), "[box]\nTransform = { x = 1, y = 2 }\n").unwrap();
        }
        let frost_text = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost_text);
        let playing = ide_engine::start_game(&frost, &other.join("game.toml")).unwrap();
        host.engine.insert(host.owner_window("main"), playing);
        let status = engine_status(&host, "main", Some(frost_text.clone())).await.unwrap();
        assert!(!status.running, "the start screen's game was taken for the project's");
        engine_start(&host, "main", Some(frost_text.clone())).await.unwrap();
        assert!(engine_status(&host, "main", Some(frost_text)).await.unwrap().running);
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }

    /// Against the real engine: the start screen's stop, arriving after the project's game
    /// started, names the start screen's game and so leaves the project's serving.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_late_stop_for_the_start_screens_game_leaves_the_projects_game_serving() {
        let found = std::env::var("FROST_BIN")
            .ok()
            .map(std::path::PathBuf::from)
            .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
        let Some(frost) = found else {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        let other = tmp.path().join("start-screen");
        for folder in [&root, &other] {
            std::fs::create_dir_all(folder).unwrap();
            std::fs::write(folder.join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
            std::fs::write(folder.join("demo.toml"), "[box]\nTransform = { x = 1, y = 2 }\n").unwrap();
        }
        let frost_text = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost_text);
        let template = other.join("game.toml");
        host.engine.insert(host.owner_window("main"), ide_engine::start_game(&frost, &template).unwrap());
        engine_start(&host, "main", Some(frost_text.clone())).await.unwrap();
        let stopped = engine_stop(&host, "main", template.to_string_lossy().into_owned()).await.unwrap();
        assert!(!stopped, "the start screen's late stop stopped a game");
        assert!(engine_status(&host, "main", Some(frost_text.clone())).await.unwrap().running);
        assert!(engine_info(&host, "main").await.is_ok(), "the project's game does not serve");
        assert!(engine_stop(&host, "main", super::serving(&host)).await.unwrap());
        assert!(!engine_status(&host, "main", Some(frost_text)).await.unwrap().running);
    }
}
