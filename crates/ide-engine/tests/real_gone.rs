//! A thing that went with its scene when the game's own script loaded another, as the engine
//! says it went: what the editor's dock says when the picked thing is not in the new scene.
//! Needs the engine's tool (`FROST_BIN`, a `frost` on PATH, or a checkout beside this repository),
//! else skipped; an engine without `blame.gone` answers nothing, and that is all.

mod common;

use std::path::Path;

/// Two rooms; the script loads the second at its third step.
fn two_rooms(dir: &Path) -> std::path::PathBuf {
    std::fs::write(
        dir.join("game.toml"),
        "scene = \"room1.toml\"\nscenes = [\"room2.toml\"]\nscripts = [\"rooms.luau\"]\n",
    )
    .unwrap();
    std::fs::write(dir.join("room1.toml"), "[hero]\nTransform = { x = 10, y = 10 }\n").unwrap();
    std::fs::write(dir.join("room2.toml"), "[hall]\nTransform = { x = 20, y = 20 }\n").unwrap();
    std::fs::write(
        dir.join("rooms.luau"),
        "local steps = 0\nfunction step(dt)\n  steps += 1\n  if steps == 3 then scene.load(\"room2.toml\") end\nend\n",
    )
    .unwrap();
    dir.join("game.toml")
}

#[test]
fn a_thing_gone_with_its_scene_is_said_with_both_scenes_and_the_line_that_loaded_the_other() {
    let Some(frost) = common::frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let session = common::started(&frost, &two_rooms(dir.path())).unwrap();
    let Some(here) = session.gone("hero").unwrap() else {
        eprintln!("SKIPPED: this engine has no blame.gone");
        return;
    };
    assert!(here.alive && here.step.is_none(), "{here:?}");
    session.step(5).unwrap();
    let gone = session.gone("hero").unwrap().unwrap();
    assert!(!gone.alive, "{gone:?}");
    assert_eq!((gone.from.as_deref(), gone.to.as_deref()), (Some("room1.toml"), Some("room2.toml")));
    let said = gone.said.unwrap_or_default();
    assert!(said.contains("room2.toml") && said.contains("rooms.luau"), "{said}");
    println!("said: {said}");
}
