//! The game's interface read through the door (`ui.tree`) and its focus given to a node
//! (`ui.focus`), against the real engine.

use ide_engine::Session;
use serde_json::Value;

mod common;
use common::{frost, rectangle_game};

const MENU: &str = "\n[menu]\nScreen = {}\nNode = { w = 200, h = 120 }\nStack = { gap = 4 }\n\n[start]\nScreen = {}\nNode = { parent = \"menu\", w = 100, h = 30, order = 1 }\nButton = { event = \"start\" }\nText = { text = \"Start\" }\n\n[quit]\nScreen = {}\nNode = { parent = \"menu\", w = 100, h = 30, order = 2 }\nButton = { event = \"quit\" }\nText = { text = \"Quit\" }\n";

fn add(dir: &std::path::Path, name: &str, more: &str) {
    let file = dir.join(name);
    std::fs::write(&file, std::fs::read_to_string(&file).unwrap() + more).unwrap();
}

fn json(text: String) -> Value {
    serde_json::from_str(&text).unwrap()
}

#[test]
fn the_interface_is_read_and_its_focus_is_given_to_a_node_that_can_have_it() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    add(dir.path(), "demo.toml", MENU);
    let session = Session::start(&frost, &project).unwrap();
    session.step(1).unwrap();
    let tree = json(session.read("ui.tree", "{}").unwrap());
    let nodes = tree["nodes"].as_array().unwrap();
    let node = |name: &str| nodes.iter().find(|node| node["name"] == name).unwrap_or_else(|| panic!("{name}: {tree}"));
    assert_eq!(nodes.len(), 3, "{tree}");
    assert_eq!((node("menu")["kind"].as_str(), node("start")["kind"].as_str()), (Some("box"), Some("button")));
    assert_eq!(node("quit")["text"], "Quit");
    assert_eq!(node("quit")["parent"], node("menu")["entity"]);
    assert_eq!((node("start")["w"].as_f64(), node("start")["h"].as_f64()), (Some(100.0), Some(30.0)));
    assert_eq!((tree["focus"].as_str(), tree["step"].as_u64()), (Some("start"), Some(1)));

    let focus = session.ui_focus("quit").unwrap();
    assert_eq!((focus.focus.as_deref(), focus.step), (Some("quit"), 1));
    assert_eq!(json(session.read("ui.tree", "{}").unwrap())["focus"], "quit");
    // A box is not something a person uses: the focus stays where it is, and the answer says so.
    assert_eq!(session.ui_focus("menu").unwrap().focus.as_deref(), Some("quit"));
    let refused = session.ui_focus("nobody").unwrap_err();
    assert!(refused.message.starts_with("E0414"), "{}", refused.message);
}
