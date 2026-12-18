//! The menu bar of a game engine, made from the workbench's own: File, Edit, View, then
//! Game and Things, then Window and Help. The menus of a general IDE (Navigate, Code,
//! Refactor, Build, Run, Git, Tools) are left out of the bar; every action in them still
//! runs from its shortcut, from the action search and from the menus inside the files.
//!
//! [`crate::menu::spec`] stays as the workbench wrote it; everything that shows or routes
//! the menu reads [`bar`].

use crate::menu::{Entry, Os, spec};

/// Top-level menus of the workbench that the bar does not show.
const LEFT_OUT: [&str; 7] = ["navigate", "code", "refactor", "build", "run", "git", "tools"];
/// Actions of tools Coldwave does not start (work on another machine or in a container): a row
/// for one would have nothing to run.
const NOT_STARTED: [&str; 1] = ["remote."];
/// Rows the workbench lists outside the menus left out that belong to one of them: Git's
/// "Project from Version Control" under File, New. The action stays in the action search.
const WITH_LEFT_OUT: [&str; 1] = ["vcs.cloneProject"];
/// The menu ours come after.
const AFTER: &str = "view";

fn act(id: &'static str, label: &'static str) -> Entry {
    Entry::Action { id, label, accel: None, hint: None, check: false }
}

fn game() -> Entry {
    Entry::Submenu {
        id: "game",
        label: "Game",
        children: vec![
            act("studio.game.playPause", "Play or Pause"),
            act("studio.game.step", "Step"),
            act("studio.game.stepBack", "Step Back"),
            act("studio.game.reset", "Restart"),
            act("studio.game.start", "Start the Game"),
            Entry::Separator,
            act("studio.trial.compare", "Before and After"),
            act("studio.trial.keep", "Keep the Change"),
            act("studio.trial.discard", "Not This One"),
            Entry::Separator,
            act("studio.step.undo", "Undo the Last Step"),
            act("studio.step.redo", "Redo the Step"),
            Entry::Separator,
            act("studio.showProblems", "Problems"),
            act("studio.shortcuts", "Shortcuts"),
            Entry::Separator,
            act("studio.layout.studio", "Game View"),
            act("studio.layout.code", "Code View"),
        ],
    }
}

fn things() -> Entry {
    Entry::Submenu {
        id: "things",
        label: "Things",
        children: vec![
            act("studio.things.toggle", "List of Things"),
            act("studio.clearSelection", "Let Go of the Picked Thing"),
            Entry::Separator,
            act("studio.thing.openSource", "Open Where It Is Written"),
            act("studio.context.tag", "Talk About It"),
            Entry::Separator,
            act("studio.showScene", "Scene Panel"),
            act("studio.showInspector", "Inspector Panel"),
        ],
    }
}

/// The workbench's menus `entries`, shaped into ours.
pub fn shape(entries: Vec<Entry>) -> Vec<Entry> {
    let mut bar = Vec::with_capacity(entries.len());
    for entry in entries {
        let id = match &entry {
            Entry::Submenu { id, .. } => *id,
            _ => "",
        };
        if LEFT_OUT.contains(&id) {
            continue;
        }
        bar.push(pruned(entry));
        if id == AFTER {
            bar.push(game());
            bar.push(things());
        }
    }
    bar
}

/// `entry` without the rows of tools that are not started or of menus left out, and without the
/// separators they leave doubled.
fn pruned(entry: Entry) -> Entry {
    let Entry::Submenu { id, label, children } = entry else { return entry };
    let mut kept: Vec<Entry> = Vec::with_capacity(children.len());
    for child in children {
        match &child {
            Entry::Action { id, .. } if NOT_STARTED.iter().any(|prefix| id.starts_with(prefix)) => continue,
            Entry::Action { id, .. } if WITH_LEFT_OUT.contains(id) => continue,
            Entry::Separator if matches!(kept.last(), None | Some(Entry::Separator)) => continue,
            _ => {}
        }
        kept.push(pruned(child));
    }
    if matches!(kept.last(), Some(Entry::Separator)) {
        kept.pop();
    }
    Entry::Submenu { id, label, children: kept }
}

/// The menu bar for `os`.
pub fn bar(os: Os) -> Vec<Entry> {
    shape(spec(os))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::menu::{action_ids, route};

    fn top(os: Os) -> Vec<&'static str> {
        bar(os)
            .into_iter()
            .filter_map(|entry| match entry {
                Entry::Submenu { id, .. } => Some(id),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn the_bar_is_a_game_engines() {
        assert_eq!(top(Os::Mac), ["app", "file", "edit", "view", "game", "things", "window", "help"]);
        assert_eq!(top(Os::Windows), ["file", "edit", "view", "game", "things", "window", "help"]);
        assert_eq!(top(Os::Linux), top(Os::Windows));
    }

    #[test]
    fn our_items_route_to_their_actions_and_no_action_is_listed_twice() {
        for os in [Os::Mac, Os::Windows, Os::Linux] {
            let bar = bar(os);
            let ids = action_ids(&bar);
            for id in ["studio.game.playPause", "studio.trial.keep", "studio.things.toggle", "studio.layout.code"] {
                assert_eq!(route(&bar, id).map(|r| r.action).as_deref(), Some(id));
            }
            let mut seen = std::collections::HashSet::new();
            for id in &ids {
                assert!(seen.insert(*id), "{id} is on the bar twice");
            }
            // What the bar leaves out is not routed from it.
            assert!(!ids.iter().any(|id| id.starts_with("refactor.")));
            // Nor is a tool that is not started.
            assert!(!ids.iter().any(|id| id.starts_with("remote.")), "a remote row is on the bar");
            // Nor is a row of a menu left out that the workbench lists under another menu.
            assert!(!ids.contains(&"vcs.cloneProject"), "Git's new-project row is on the bar");
            assert!(ids.contains(&"file.closeProject") && ids.contains(&"file.save"));
        }
    }
}
