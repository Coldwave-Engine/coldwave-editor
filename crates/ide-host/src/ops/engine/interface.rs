//! The engine door's write to the game's interface: its focus given to a node (`ui.focus`).
//! The interface itself is read through `engine_read` (`ui.tree`).

use ide_command::command;
use ide_core::IdeResult;
use ide_engine::EngineUiFocus;

use super::with;
use crate::Host;

/// Gives the node `entity` (its name or its id) the interface's focus in the running game, at
/// once and with no step, as a script's ui.focus does. The answer says where the focus is
/// now: a node that cannot have it (hidden, off, a box, shut out by a modal node) is not given
/// it. A name no living thing has is the engine's refusal.
#[command(trust = trusted)]
pub async fn engine_ui_focus(host: &Host, window: &str, entity: String) -> IdeResult<EngineUiFocus> {
    with(host, window, move |session| session.ui_focus(&entity)).await
}

ide_command::domain!(engine_interface: engine_ui_focus);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::super::{engine_read, engine_start, engine_stop};
    use super::*;

    const MENU: &str = "[menu]\nScreen = {}\nNode = { w = 200, h = 120 }\nStack = { gap = 4 }\n\n[start]\nScreen = {}\nNode = { parent = \"menu\", w = 100, h = 30, order = 1 }\nButton = { event = \"start\" }\nText = { text = \"Start\" }\n\n[quit]\nScreen = {}\nNode = { parent = \"menu\", w = 100, h = 30, order = 2 }\nButton = { event = \"quit\" }\nText = { text = \"Quit\" }\n";

    /// Against the real engine: the interface is read through the door's reads, and its focus
    /// goes to the node asked for when that node can have it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_interface_is_read_and_its_focus_is_set_through_the_door() {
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
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
        std::fs::write(root.join("demo.toml"), MENU).unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        super::super::engine_step(&host, "main", 1).await.unwrap();
        let tree = |host: std::sync::Arc<Host>| async move {
            let said = engine_read(&host, "main", "ui.tree".into(), "{}".into()).await.unwrap();
            serde_json::from_str::<serde_json::Value>(&said).unwrap()
        };
        let read = tree(host.clone()).await;
        let names: Vec<&str> = read["nodes"].as_array().unwrap().iter().filter_map(|n| n["name"].as_str()).collect();
        assert_eq!(names, ["menu", "quit", "start"]);
        assert_eq!(read["focus"], "start");
        let focus = engine_ui_focus(&host, "main", "quit".into()).await.unwrap();
        assert_eq!((focus.focus.as_deref(), focus.step), (Some("quit"), 1));
        assert_eq!(tree(host.clone()).await["focus"], "quit");
        // A box takes no focus, and the answer says where it stayed; nobody is the engine's refusal.
        assert_eq!(engine_ui_focus(&host, "main", "menu".into()).await.unwrap().focus.as_deref(), Some("quit"));
        let refused = engine_ui_focus(&host, "main", "nobody".into()).await.unwrap_err();
        assert!(refused.message.starts_with("E0414"), "{}", refused.message);
        engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
    }
}
