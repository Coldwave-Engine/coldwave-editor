//! The project files a game's folder holds, and the one its game opens with.

use crate::Host;
use crate::ops::Channel;
use ide_agent::{AgentEntry, AgentEvent, AgentStatus, AgentTask};
use ide_command::command;
use ide_core::IdeResult;
use ide_engine::EngineProjectFiles;
use serde::Serialize;
use specta::Type;
use std::path::{Path, PathBuf};

/// The project files of the game in the folder `path`, `game.toml` first, and the one it opens
/// with. No files: the folder is not a game, and `below` names its folders that are. The start screen asks it of any folder, the game's
/// menu of the open game.
#[command(trust = always)]
pub async fn engine_project_files(host: &Host, path: String) -> IdeResult<EngineProjectFiles> {
    let root = PathBuf::from(path);
    host.blocking(move || {
        let open = ide_engine::project_file(&root)
            .and_then(|file| file.file_name().map(|name| name.to_string_lossy().into_owned()));
        Ok(EngineProjectFiles {
            files: ide_engine::project_files(&root),
            open,
            below: ide_engine::EngineFolderBelow::of(&root),
            broken: ide_engine::broken_project(&root),
        })
    })
    .await
}

/// The window's game opens with `file` from now on (kept in the folder, so a restart and the
/// start screen open it the same way). The game running on the file before is ended; the
/// editor starts it again on this one.
#[command(trust = trusted)]
pub async fn engine_choose_project_file(host: &Host, window: &str, file: String) -> IdeResult<()> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let owner = host.owner_window(window).to_owned();
    host.blocking(move || ide_engine::choose_project_file(&root, &file)).await?;
    host.engine.stop(&owner);
    Ok(())
}

/// The start screen's games asked about at most: the games the landing keeps.
const GAMES: usize = 12;
/// The newest entries of a conversation said with it: what it was asked, what it changed, what
/// it asks now. The whole conversation is the game's window's to read.
const ENTRIES: usize = 40;

/// The agents' conversations on one of the start screen's games.
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineGameAgents {
    /// The game's folder, as it was asked for.
    pub root: String,
    /// The game is open in a window: its conversations are live, and their events come.
    pub live: bool,
    pub tasks: Vec<AgentTask>,
    pub entries: Vec<EngineTaskEntries>,
}

/// The newest entries of one conversation.
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineTaskEntries {
    pub task: String,
    pub entries: Vec<AgentEntry>,
}

/// The subscriber name of the start screen in `window`, beside the windows' own.
fn start_subscriber(window: &str) -> String {
    format!("start:{window}")
}

fn same_folder(a: &Path, b: &str) -> bool {
    let norm = |s: &str| s.replace('\\', "/").trim_end_matches('/').to_owned();
    norm(&a.to_string_lossy()) == norm(b)
}

/// The newest `ENTRIES` of `entries`.
fn newest(mut entries: Vec<AgentEntry>) -> Vec<AgentEntry> {
    let cut = entries.len().saturating_sub(ENTRIES);
    entries.drain(..cut);
    entries
}

/// The conversations kept on disk for a game no window has open, as its agents' store keeps
/// them (`<data>/agents/<project key>/<task>.json`). Their agents are not running: what was in
/// flight is over, as the store says when it opens them again. A file it cannot read is left out.
fn saved(dir: &Path) -> (Vec<AgentTask>, Vec<EngineTaskEntries>) {
    let mut tasks = Vec::new();
    let mut entries = Vec::new();
    for file in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = file.path();
        if path.extension().is_none_or(|e| e != "json") {
            continue;
        }
        let Ok(bytes) = std::fs::read(&path) else { continue };
        let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(&bytes) else { continue };
        let Ok(mut task) = serde_json::from_value::<AgentTask>(value["task"].take()) else { continue };
        if matches!(task.status, AgentStatus::Running | AgentStatus::NeedsInput | AgentStatus::Starting) {
            task.status = AgentStatus::Ready;
        }
        let said = serde_json::from_value::<Vec<AgentEntry>>(value["entries"].take()).unwrap_or_default();
        entries.push(EngineTaskEntries { task: task.id.clone(), entries: newest(said) });
        tasks.push(task);
    }
    tasks.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
    (tasks, entries)
}

/// The agents' conversations on the start screen's games (the first `GAMES` of `roots`): live for
/// a game open in a window, its events coming on `on_event` until `engine_game_agents_off`; read
/// from what the agents' store kept for one that is not. The start screen has no project of its
/// own, so the windows' own subscription has nothing for it.
#[command(trust = always)]
pub async fn engine_game_agents(
    host: &Host,
    window: &str,
    roots: Vec<String>,
    on_event: Channel<AgentEvent>,
) -> IdeResult<Vec<EngineGameAgents>> {
    let projects = host.projects();
    let subscriber = start_subscriber(window);
    let mut answers = Vec::new();
    let mut closed = Vec::new();
    for root in roots.into_iter().take(GAMES) {
        if let Some(project) = projects.iter().find(|p| same_folder(&p.root, &root)) {
            let sink = on_event.clone();
            let tasks = project.agents.subscribe_as(
                &subscriber,
                std::sync::Arc::new(move |e| {
                    let _ = sink.send(e);
                }),
            );
            let entries = tasks
                .iter()
                .map(|t| EngineTaskEntries {
                    task: t.id.clone(),
                    entries: newest(project.agents.entries(&t.id, None).unwrap_or_default()),
                })
                .collect();
            answers.push(EngineGameAgents { root, live: true, tasks, entries });
        } else {
            let dir = host.data_dir.join("agents").join(crate::project::project_key(Path::new(&root)));
            closed.push((root, dir));
        }
    }
    let read = host
        .blocking(move || {
            Ok(closed
                .into_iter()
                .map(|(root, dir)| {
                    let (tasks, entries) = saved(&dir);
                    EngineGameAgents { root, live: false, tasks, entries }
                })
                .collect::<Vec<_>>())
        })
        .await?;
    answers.extend(read);
    Ok(answers)
}

/// The start screen in `window` went: its conversations' events stop.
#[command(trust = always)]
pub fn engine_game_agents_off(host: &Host, window: &str) -> IdeResult<()> {
    let subscriber = start_subscriber(window);
    for project in host.projects() {
        project.agents.unsubscribe(&subscriber);
    }
    Ok(())
}

ide_command::domain!(
    engine_projects: engine_project_files,
    engine_choose_project_file,
    engine_game_agents,
    engine_game_agents_off
);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::HostConfig;
    use serde_json::json;

    fn task_file(id: &str, root: &str, status: &str, updated: f64, entries: usize) -> serde_json::Value {
        json!({
            "task": {
                "projectRoot": root, "id": id, "title": id, "provider": "codex", "model": null,
                "status": status, "isolation": "local", "cwd": root, "branch": null, "base": null,
                "baseCommit": null, "error": null, "createdMs": 1.0, "updatedMs": updated,
                "config": [], "commands": [], "usage": null, "queue": []
            },
            "sessionId": null,
            "entries": (0..entries).map(|i| json!({ "type": "agent", "text": format!("{i}") })).collect::<Vec<_>>(),
        })
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_game_no_window_has_open_gives_what_its_agents_store_kept_with_nothing_in_flight() {
        let tmp = tempfile::tempdir().unwrap();
        let host = Host::new(HostConfig::for_test(tmp.path()));
        let game = tmp.path().join("Games").join("ballast");
        let root = game.to_string_lossy().into_owned();
        let store = host.data_dir.join("agents").join(crate::project::project_key(&game));
        std::fs::create_dir_all(&store).unwrap();
        std::fs::write(store.join("a.json"), task_file("a", &root, "needsInput", 5.0, 50).to_string()).unwrap();
        std::fs::write(store.join("b.json"), task_file("b", &root, "ready", 9.0, 2).to_string()).unwrap();
        std::fs::write(store.join("broken.json"), "{ not json").unwrap();
        std::fs::write(store.join("notes.txt"), "not a task").unwrap();
        let channel = Channel::new(|_: AgentEvent| {});
        let games = engine_game_agents(&host, "main", vec![root.clone()], channel).await.unwrap();
        assert_eq!(games.len(), 1);
        let ballast = &games[0];
        assert!(!ballast.live);
        // The newest first; a waiting one is over, as the store says when it opens it again.
        let tasks: Vec<(&str, AgentStatus)> = ballast.tasks.iter().map(|t| (t.id.as_str(), t.status)).collect();
        assert_eq!(tasks, vec![("b", AgentStatus::Ready), ("a", AgentStatus::Ready)]);
        // Each conversation's newest forty entries.
        let a = ballast.entries.iter().find(|e| e.task == "a").unwrap();
        assert_eq!(a.entries.len(), ENTRIES);
        assert!(matches!(&a.entries[0], AgentEntry::Agent { text } if text == "10"));
        engine_game_agents_off(&host, "main").unwrap();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_start_screen_asks_of_twelve_games_at_most() {
        let tmp = tempfile::tempdir().unwrap();
        let host = Host::new(HostConfig::for_test(tmp.path()));
        let roots: Vec<String> =
            (0..20).map(|i| tmp.path().join(format!("g{i}")).to_string_lossy().into_owned()).collect();
        let games = engine_game_agents(&host, "main", roots, Channel::new(|_: AgentEvent| {})).await.unwrap();
        assert_eq!(games.len(), GAMES);
        assert!(games.iter().all(|g| g.tasks.is_empty()));
    }
}
