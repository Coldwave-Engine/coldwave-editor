//! The scene the game is in, as the engine says it, after the game's own script has loaded
//! another: what the editor's bar, the tree's root and the Inspector's head name. Needs the
//! engine's tool (`FROST_BIN`, a `frost` on PATH, or a checkout beside this repository), else skipped.

mod common;

use std::path::Path;

/// A game of two scenes whose script loads the second at its third step, as Ballast's rooms
/// are loaded while it plays.
fn two_rooms(dir: &Path) -> std::path::PathBuf {
    std::fs::write(
        dir.join("game.toml"),
        "scene = \"room1.toml\"\nscenes = [\"room2.toml\"]\nscripts = [\"rooms.luau\"]\n",
    )
    .unwrap();
    std::fs::write(dir.join("room1.toml"), "[door]\nTransform = { x = 10, y = 10 }\n").unwrap();
    std::fs::write(dir.join("room2.toml"), "[hall]\nTransform = { x = 20, y = 20 }\n").unwrap();
    std::fs::write(
        dir.join("rooms.luau"),
        "local steps = 0\nfunction step(dt)\n  steps += 1\n  if steps == 3 then scene.load(\"room2.toml\") end\nend\n",
    )
    .unwrap();
    dir.join("game.toml")
}

#[test]
fn the_scene_is_the_one_the_games_own_script_loaded() {
    let Some(frost) = common::frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(&frost, &two_rooms(dir.path())).unwrap();
    assert_eq!(session.info().unwrap().scene.as_deref(), Some("room1.toml"));
    // Nothing chosen here: the game moves on to its second room by itself.
    session.step(5).unwrap();
    assert_eq!(session.info().unwrap().scene.as_deref(), Some("room2.toml"));
    let names: Vec<_> = session.entities().unwrap().into_iter().filter_map(|e| e.name).collect();
    assert_eq!(names, ["hall"]);
}

/// The game's checksum after `steps` steps, the thing named `door` in room 1 read before every
/// step when `reading`, as the editor reads the picked thing while the game plays.
fn played(frost: &Path, steps: u32, reading: bool) -> (u32, String) {
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(frost, &two_rooms(dir.path())).unwrap();
    let door = session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some("door")).unwrap().id;
    let mut last = None;
    for _ in 0..steps {
        if reading {
            // Gone with room 1 after the third step: the engine says so (E0414), and that is all.
            if let Err(e) = session.entity(&door) {
                assert!(e.message.contains("E0414"), "{}", e.message);
            }
        }
        last = Some(session.step(1).unwrap());
    }
    let last = last.unwrap();
    (last.step, last.checksum)
}

#[test]
fn reading_a_thing_gone_with_its_scene_never_stops_or_changes_the_game() {
    let Some(frost) = common::frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    // The picked thing read before every step, through the room change, as with nothing picked.
    assert_eq!(played(&frost, 8, true), played(&frost, 8, false));
}
