//! The names a game gives its drawing layers, against the real engine: `game.info` lists
//! them, each drawn part's `layer` field says them, and a layer is read and written as its
//! number all the same (the Inspector offers the layer as a choice of names).
//!
//! `[layers]` is the engine's (r417 is the first this ran against;
//! r414 and the engines before it refuse the table, E0404, and say no layers: `fields.rs`
//! holds what the door reads of those). Skipped when the engine's tool is not at hand.

use ide_engine::{EngineLayer, EngineValue, Session};

mod common;
use common::{frost, rectangle_game};

fn layer(name: &str, number: i32) -> EngineLayer {
    EngineLayer { name: name.to_owned(), number }
}

/// The player's `Rect.layer`, as the door reads it.
fn players_layer(session: &Session) -> EngineValue {
    let parts = session.entity("player").unwrap();
    let rect = parts.iter().find(|part| part.component == "Rect").expect("the player has a Rect");
    rect.fields.iter().find(|field| field.name == "layer").expect("a Rect has a layer").value.clone()
}

#[test]
fn a_game_that_names_its_layers_lists_them_and_a_layer_is_still_read_and_set_as_its_number() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    // The scene writes the player on layer 2 and the notes on 1; the ground writes none (0).
    let game = std::fs::read_to_string(&project).unwrap();
    let layers = "\n[layers]\nactors = 2\nbackdrop = 0\npickups = 1\n";
    std::fs::write(&project, game.replacen("\n[components]", &format!("{layers}\n[components]"), 1)).unwrap();
    let session = Session::start(&frost, &project).unwrap();
    let info = session.info().unwrap();
    let parts = session.components().unwrap();
    let names_of = |part: &str, field: &str| {
        let part = parts.iter().find(|one| one.name == part).unwrap_or_else(|| panic!("no part {part}"));
        part.fields.iter().find(|one| one.name == field).unwrap_or_else(|| panic!("no {field}")).names.clone()
    };
    // Lowest number first, as they are drawn.
    let layers = vec![layer("backdrop", 0), layer("pickups", 1), layer("actors", 2)];
    assert_eq!(info.layers.as_deref(), Some(layers.as_slice()));
    // Each part that draws says them on its `layer`, and no other field says any.
    for part in ["Rect", "Sprite", "Text"] {
        assert_eq!(names_of(part, "layer"), layers, "{part}.layer");
    }
    assert!(names_of("Rect", "w").is_empty());
    assert!(names_of("Transform", "x").is_empty());
    // With its names, the world holds the number: that is what is read, and what a
    // write takes (the Inspector's choice of a name sends its number).
    assert_eq!(players_layer(&session), EngineValue::Int(2));
    session.set("player", "Rect", "layer", &EngineValue::Int(1)).unwrap();
    assert_eq!(players_layer(&session), EngineValue::Int(1));
    // A number no layer is named for is a layer all the same.
    session.set("player", "Rect", "layer", &EngineValue::Int(7)).unwrap();
    assert_eq!(players_layer(&session), EngineValue::Int(7));
}

/// A game with no `[layers]` lists none there, which is not the same answer as an engine
/// that does not say.
#[test]
fn a_game_that_names_no_layer_lists_none() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let session = Session::start(&frost, &project).unwrap();
    assert_eq!(session.info().unwrap().layers, Some(Vec::new()));
    let parts = session.components().unwrap();
    assert!(parts.iter().all(|part| part.fields.iter().all(|field| field.names.is_empty())));
}
