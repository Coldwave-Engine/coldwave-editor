//! The things of a scene against the real engine: made and taken out, written to the scene
//! file, who wrote a value, where each is drawn and what a press picks. Skipped when the
//! engine's tool is not at hand.

use ide_engine::{EngineValue, Session};

mod common;
use common::{frost, made, started};

#[test]
fn the_real_engine_makes_a_things_like_and_takes_it_out_again() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "ballast", dir.path());
    let session = started(&frost, &project).unwrap();
    let info = session.info().unwrap();
    if info.background.is_none() {
        common::skip("this engine has no world.spawn (it does not say its background either)");
        return;
    }
    assert_eq!(info.filter.as_deref(), Some("nearest"));
    let before = session.entities().unwrap();
    // A thing of several physics parts: body, collider, sprite.
    let crate_ = before.iter().find(|e| e.name.as_deref().is_some_and(|n| n.contains("crate"))).unwrap();
    let mut parts = session.components_of(&crate_.id).unwrap();
    parts["Transform"]["x"] = 200.0.into();
    let made = session.spawn(Some("crate_like"), &parts).unwrap();
    let now = session.entities().unwrap();
    assert_eq!(now.len(), before.len() + 1);
    assert_eq!(now.iter().find(|e| e.id == made).unwrap().name.as_deref(), Some("crate_like"));
    assert_eq!(session.components_of(&made).unwrap()["Transform"]["x"], 200.0);
    // A name taken, or a part the game does not have, is refused and nothing is made.
    assert!(session.spawn(Some("crate_like"), &parts).is_err());
    assert!(session.spawn(None, &serde_json::json!({ "Nothing": {} })).is_err());
    assert_eq!(session.entities().unwrap().len(), before.len() + 1);
    session.despawn(&made).unwrap();
    assert_eq!(session.entities().unwrap().len(), before.len());
    // Taken out and put back by what it was made of: the same thing by name.
    session.despawn(&crate_.id).unwrap();
    let back = session.spawn(crate_.name.as_deref(), &parts).unwrap();
    assert_eq!(session.entities().unwrap().iter().find(|e| e.id == back).unwrap().name, crate_.name);
    // The files were never touched: a restart is the scene as written.
    session.reset().unwrap();
    assert_eq!(session.entities().unwrap().len(), before.len());
}

#[cfg(unix)]
#[test]
fn a_scene_file_that_cannot_be_written_takes_the_shown_edit_back() {
    use std::os::unix::fs::PermissionsExt;
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "ballast", dir.path());
    let session = started(&frost, &project).unwrap();
    if session.info().unwrap().background.is_none() {
        common::skip("this engine has no world.spawn");
        return;
    }
    let scene = project.with_file_name("room1.toml");
    let written = std::fs::read_to_string(&scene).unwrap();
    std::fs::set_permissions(&scene, std::fs::Permissions::from_mode(0o444)).unwrap();
    let names = || {
        let mut names: Vec<_> = session.entities().unwrap().into_iter().filter_map(|e| e.name).collect();
        names.sort();
        names
    };
    let before = names();
    let id = |name: &str| session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some(name)).unwrap().id;

    // A copy: the game shows it, the file refuses, the copy is gone again.
    let shown = session.show_thing_edit(&id("crate"), "crate", "crate_2", true, Some((200.0, 40.0))).unwrap();
    assert!(names().contains(&"crate_2".to_owned()));
    assert!(ide_engine::write_shown(&scene, "never written", Some((&session, &shown))).is_err());
    assert_eq!(names(), before);

    // A removal: the thing is gone, the file refuses, it is back under its name with its parts.
    let parts = session.components_of(&id("crate")).unwrap();
    let shown = session.show_thing_edit(&id("crate"), "crate", "", false, None).unwrap();
    assert!(!names().contains(&"crate".to_owned()));
    assert!(ide_engine::write_shown(&scene, "never written", Some((&session, &shown))).is_err());
    assert_eq!(names(), before);
    assert_eq!(session.components_of(&id("crate")).unwrap(), parts);
    assert_eq!(std::fs::read_to_string(&scene).unwrap(), written);

    // Written, the step is moved in the running game by its number: undone and done again.
    std::fs::set_permissions(&scene, std::fs::Permissions::from_mode(0o644)).unwrap();
    let shown = session.show_thing_edit(&id("crate"), "crate", "crate_2", true, None).unwrap();
    ide_engine::write_shown(&scene, &written, Some((&session, &shown))).unwrap();
    session.remember_thing(7, shown);
    assert!(session.move_thing_step(7, true));
    assert_eq!(names(), before);
    assert!(session.move_thing_step(7, false));
    assert!(names().contains(&"crate_2".to_owned()));
    // A step this game was never shown is not its to move.
    assert!(!session.move_thing_step(8, true));
}

#[test]
fn the_real_engine_says_who_wrote_a_value_and_says_the_same_after_going_back_to_that_write() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "pong", dir.path());
    let session = started(&frost, &project).unwrap();
    // A game that has not kept who writes what from its start (the editor keeps it from there).
    session.blame(false).unwrap();
    session.step(90).unwrap();
    let ball = session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some("ball")).unwrap().id;
    let Ok(first) = session.blame(true) else {
        common::skip("this engine has no blame.on");
        return;
    };
    // Asked for the first time in a game that was stepped by hand: only what comes after is
    // known, and the value's writer is not.
    assert!(first.on && !first.whole);
    assert_eq!(first.since, Some(90));
    assert_eq!(session.blame_value(&ball, "Transform", "x", 4).unwrap().writer.kind, "unknown");

    // Played again to the same step, everything since the start is known.
    let again = session.seek(90).unwrap();
    assert_eq!(again.step, 90);
    assert!(session.blame(true).unwrap().whole);
    let why = session.blame_value(&ball, "Transform", "x", 4).unwrap();
    let writer = why.writer.clone();
    assert_eq!(writer.kind, "script");
    assert_eq!(writer.file.as_deref(), Some("pong.luau"));
    assert!(writer.line.is_some_and(|line| line > 0) && writer.function.is_some());
    assert!(!writer.callers.is_empty(), "the function that wrote was called by the script's step");
    let begun = writer.first.unwrap();
    assert!(begun > 0 && writer.last == Some(90) && writer.writes.is_some_and(|n| n > 1));
    assert_eq!(why.value, writer.new);
    // Before that run the scene file had put it there: the run that wrote last is not repeated.
    assert_eq!(why.history.len(), 1);
    assert_eq!((why.history[0].kind.as_str(), why.history[0].file.as_deref()), ("scene", Some("court.toml")));
    assert_eq!(writer.old, why.history[0].new);

    // Back at the step that run began: the same line of the same function answers, for that step.
    assert_eq!(session.seek(begun).unwrap().step, begun);
    let then = session.blame_value(&ball, "Transform", "x", 4).unwrap();
    assert_eq!(then.step, begun);
    assert_eq!(
        (&then.writer.kind, &then.writer.file, then.writer.line, &then.writer.function, &then.writer.callers),
        (&writer.kind, &writer.file, writer.line, &writer.function, &writer.callers)
    );
    assert_eq!((then.writer.first, then.writer.last, then.writer.writes), (Some(begun), Some(begun), Some(1)));
    assert_eq!(then.writer.old, writer.old);
    // One step earlier nobody but the scene had written it.
    session.seek(begun - 1).unwrap();
    assert_eq!(session.blame_value(&ball, "Transform", "x", 4).unwrap().writer.kind, "scene");

    // Who made the ball, and what is drawn where it is.
    let made = session.blame_entity(&ball).unwrap();
    assert_eq!(made.name.as_deref(), Some("ball"));
    let maker = made.made.unwrap();
    assert_eq!((maker.kind.as_str(), maker.file.as_deref(), maker.first), ("scene", Some("court.toml"), Some(0)));
    let (x, y) = (y_of_field(&session, &ball, "x"), y_of_field(&session, &ball, "y"));
    let frame = session.capture().unwrap();
    let pixel = session.blame_pixel(x.round() as u32, frame.height - y.round() as u32).unwrap();
    let hit = pixel.hits.iter().find(|hit| hit.entity == ball).expect("the ball is drawn where it stands");
    assert_eq!(hit.made.as_ref().unwrap().file.as_deref(), Some("court.toml"));
    assert!(hit.placed.iter().any(|placed| placed.component == "Transform" && placed.field == "x"));
}

fn y_of_field(session: &Session, entity: &str, field: &str) -> f64 {
    let parts = session.entity(entity).unwrap();
    let place = parts.iter().find(|c| c.component == "Transform").unwrap();
    match place.fields.iter().find(|f| f.name == field).unwrap().value {
        ide_engine::EngineValue::Number(n) => n,
        ide_engine::EngineValue::Int(n) => n as f64,
        _ => panic!("a place is a number"),
    }
}

/// Where a named thing stands in the frame, in pixels from the top left.
fn pixel_of(session: &Session, name: &str, frame: &ide_engine::EngineFrame, world: (f64, f64)) -> (u32, u32) {
    let id = session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some(name)).unwrap().id;
    let (x, y) = (y_of_field(session, &id, "x"), y_of_field(session, &id, "y"));
    let scale = f64::from(frame.width) / world.0;
    ((x * scale).round() as u32, frame.height - (y * scale).round() as u32)
}

/// A press picks what is seen there. Ballast's room, first under its title (a shade over the
/// whole frame, and a plate), then in play, where the shade is wholly transparent.
#[test]
fn a_press_in_ballasts_room_picks_the_thing_seen_there_and_what_fills_the_frame_comes_last() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "ballast", dir.path());
    let session = started(&frost, &project).unwrap();
    // A game that has not kept who writes what from its start (the editor keeps it from there).
    session.blame(false).unwrap();
    session.step(30).unwrap();
    let frame = session.capture().unwrap();
    let world = (480.0, 270.0);
    let names = |at: (u32, u32)| -> Vec<String> {
        let drawn =
            session.pick(at.0, at.1, frame.width, frame.height).unwrap().expect("this engine says what is drawn");
        drawn.into_iter().map(|hit| hit.name.unwrap_or(hit.entity)).collect()
    };
    let stands = |session: &Session| {
        let info = session.info().unwrap();
        (info.step, info.checksum)
    };

    // Under the title: the shade is over everything, and the crate is still the first press.
    let before = stands(&session);
    let under_title = names(pixel_of(&session, "crate", &frame, world));
    assert_eq!(under_title.first().map(String::as_str), Some("crate"), "{under_title:?}");
    let shade = under_title.iter().position(|n| n == "shade").expect("a later press reaches the shade");
    assert!(shade > 0, "{under_title:?}");
    assert_eq!(
        under_title.last().map(String::as_str),
        Some("hold"),
        "what fills the frame comes last: {under_title:?}"
    );
    // A press costs no replay, moves nothing, and leaves the game not keeping writes, as it was.
    assert_eq!(stands(&session), before);
    assert!(session.blame_pixel(1, 1).is_err(), "a press does not switch on who wrote what");

    // In play: the shade draws nothing and is never picked.
    session.set_input(0, "jump", 1.0).unwrap();
    session.step(2).unwrap();
    session.set_input(0, "jump", 0.0).unwrap();
    session.step(60).unwrap();
    for thing in ["crate", "hero", "weight"] {
        let got = names(pixel_of(&session, thing, &frame, world));
        assert_eq!(got.first().map(String::as_str), Some(thing), "one press at the centre of {thing}: {got:?}");
        assert!(!got.contains(&"shade".to_owned()), "{got:?}");
        // The backdrop is drawn everywhere: it is what the last press reaches.
        assert_eq!(got.last().map(String::as_str), Some("hold"), "{got:?}");
    }

    // With writes kept (after a "Why?"), a press leaves them kept.
    assert!(session.blame(true).unwrap().on);
    let before = stands(&session);
    assert_eq!(names(pixel_of(&session, "crate", &frame, world)).first().map(String::as_str), Some("crate"));
    assert!(session.blame_pixel(1, 1).is_ok());
    assert_eq!(stands(&session), before);
}

/// Where a thing is drawn is the engine's to say. Ballast's room: a crate, a backdrop drawn
/// at its picture's own size, a line of words, a turned plank; then a band round the crate.
#[test]
fn the_real_engine_says_where_each_thing_is_drawn_and_what_a_band_touches() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "ballast", &dir.path().join("game"));
    let session = started(&frost, &project).unwrap();
    session.step(30).unwrap();
    let frame = session.capture().unwrap();
    let before = session.info().unwrap().checksum;
    // The picture says which part of the world it shows: the rulers over it read that.
    if let Some(view) = &frame.view {
        let (wide, high) = (view.right - view.left, view.top - view.bottom);
        assert!(wide > 0.0 && high > 0.0, "{view:?}");
        let shape = f64::from(frame.width) / f64::from(frame.height);
        assert!((wide / high - shape).abs() < 0.01, "{view:?} for {}x{}", frame.width, frame.height);
    }
    let Some(all) = session.boxes(0, 0, frame.width, frame.height).unwrap() else {
        // An engine from before a hit had its box says so by giving none: nothing is outlined.
        common::skip("this `frost` gives a hit no box");
        return;
    };
    let names: std::collections::HashMap<String, String> =
        session.entities().unwrap().into_iter().filter_map(|e| Some((e.id, e.name?))).collect();
    let named = |boxes: &[ide_engine::EngineBox]| -> Vec<String> {
        boxes.iter().map(|b| names.get(&b.entity).cloned().unwrap_or_else(|| b.entity.clone())).collect()
    };
    let of = |name: &str| {
        let at = named(&all).iter().position(|n| n == name).unwrap_or_else(|| panic!("no box for {name}"));
        all[at].clone()
    };
    // Each thing once.
    let mut once = named(&all);
    once.sort();
    once.dedup();
    assert_eq!(once.len(), all.len(), "{:?}", named(&all));

    // The crate is 16 by 16 in the world and drawn twice that; its box is round where a press finds it.
    let crate_box = of("crate");
    let centre = pixel_of(&session, "crate", &frame, (480.0, 270.0));
    assert_eq!((crate_box.w, crate_box.h, crate_box.fills), (32.0, 32.0, false));
    assert!((crate_box.x + 16.0 - f64::from(centre.0)).abs() <= 1.0, "{crate_box:?} {centre:?}");
    assert!((crate_box.y + 16.0 - f64::from(centre.1)).abs() <= 1.0, "{crate_box:?} {centre:?}");
    // The backdrop's Sprite has no size of its own (w and h are 0): only the engine knows its picture's.
    let hold = of("hold");
    assert_eq!((hold.x, hold.y, hold.w, hold.h, hold.fills), (0.0, 0.0, 960.0, 540.0, true));
    // A line of words is as wide as its letters come to.
    let hint = of("hint");
    assert!(hint.w > 100.0 && hint.h > 8.0 && hint.h < 40.0, "{hint:?}");
    // A turned thing's box stands upright around it: the plank is long and thin, its box is neither.
    let plank = of("plank");
    assert!(plank.w > 150.0 && plank.h > 40.0, "{plank:?}");

    // A band round the crate touches it, and what lies over or under the whole frame.
    let band = session.boxes(centre.0 - 20, centre.1 - 20, 40, 40).unwrap().unwrap();
    let small: Vec<String> = named(&band).into_iter().zip(&band).filter(|(_, b)| !b.fills).map(|(n, _)| n).collect();
    assert_eq!(small, ["crate"], "{:?}", named(&band));
    assert!(band.iter().any(|b| b.fills), "{:?}", named(&band));
    // The same box whichever band found it.
    assert_eq!(band.iter().find(|b| b.entity == crate_box.entity), Some(&crate_box));
    // Asking changes nothing.
    assert_eq!(session.info().unwrap().checksum, before);

    // In play the shade over the title draws nothing: it has no box.
    assert!(named(&all).contains(&"shade".to_owned()));
    session.set_input(0, "jump", 1.0).unwrap();
    session.step(2).unwrap();
    session.set_input(0, "jump", 0.0).unwrap();
    session.step(60).unwrap();
    let play = session.boxes(0, 0, frame.width, frame.height).unwrap().unwrap();
    assert!(!named(&play).contains(&"shade".to_owned()), "{:?}", named(&play));
    assert!(named(&play).contains(&"hero".to_owned()));
}

/// What names go inside a script's string, and where a name is used, read through the door:
/// the things of the scene inside `find("`, the place a part is set; an engine without
/// these reads refuses with E0412.
#[test]
fn the_names_a_script_may_write_and_where_a_name_is_used_are_read_through_the_door() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "platformer", &dir.path().join("names"));
    let session = started(&frost, &project).unwrap();
    let source = "local hero = find(\"he\")\n";
    let asked = serde_json::json!({ "file": "main.luau", "source": source, "line": 1, "column": 22 });
    let said = match session.read("script.complete", &asked.to_string()) {
        Ok(said) => said,
        Err(refused) if refused.message.starts_with("E0412") => {
            eprintln!("NOTE: this engine does not say what names go at a place");
            return;
        }
        Err(refused) => panic!("{}", refused.message),
    };
    let said: serde_json::Value = serde_json::from_str(&said).unwrap();
    assert_eq!(said["columns"], "utf16", "{said}");
    // The name starts after the quote, at column 20.
    assert_eq!(said["from"], 20, "{said}");
    let items = said["items"].as_array().unwrap();
    assert!(items.iter().any(|item| item["label"] == "hero" && item["kind"] == "thing"), "{said}");

    let uses: serde_json::Value = serde_json::from_str(
        &session.read("graph.uses", &serde_json::json!({ "kind": "part", "name": "Hero" }).to_string()).unwrap(),
    )
    .unwrap();
    let uses = uses["uses"].as_array().unwrap();
    assert!(uses.iter().any(|at| at["file"] == "main.luau" && at["how"] == "set"), "{uses:?}");
}

/// Painting a room as the editor does: a stroke of the brush two tiles across changes the
/// map's rows in the running game (`world.set` on `Tilemap.rows`, one write a stroke), the
/// scene file gets the same rows as one edit, and an engine that opens the file afresh reads
/// them back and finds nothing wrong with it.
#[test]
fn a_stroke_of_tiles_is_in_the_running_game_and_the_scene_file_reads_back_the_same() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "ballast", dir.path());
    let scene = project.with_file_name("room1.toml");
    let rows_of = |session: &Session, name: &str| -> String {
        let id = session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some(name)).unwrap().id;
        session.components_of(&id).unwrap()["Tilemap"]["rows"].as_str().unwrap().to_owned()
    };
    let session = started(&frost, &project).unwrap();
    let room = session.entities().unwrap().into_iter().find(|e| e.name.as_deref() == Some("room")).unwrap().id;
    let before = rows_of(&session, "room");
    let parts = session.components_of(&room).unwrap();
    let tile = parts["Tilemap"]["legend"].as_str().unwrap().chars().next().unwrap();
    // Two rows under the top wall, four cells in from the left: a square of two by two, the first legend tile.
    let mut lines: Vec<String> = before.lines().map(str::to_owned).collect();
    for line in &mut lines[1..3] {
        line.replace_range(4..6, &tile.to_string().repeat(2));
    }
    let after = lines.join("\n") + if before.ends_with('\n') { "\n" } else { "" };
    assert_ne!(after, before);
    session.set(&room, "Tilemap", "rows", &EngineValue::Text(after.clone())).unwrap();
    assert_eq!(rows_of(&session, "room"), after, "the running game has the stroke");

    // The file: one edit, the rows as a block of lines the engine reads.
    let text = std::fs::read_to_string(&scene).unwrap();
    let written = ide_engine::write_value(&text, "room", "Tilemap", "rows", &EngineValue::Text(after.clone())).unwrap();
    std::fs::write(&scene, &written).unwrap();
    let changed: Vec<_> = text.lines().zip(written.lines()).filter(|(a, b)| a != b).collect();
    assert_eq!(changed.len(), 2, "two rows of the file changed: {changed:?}");
    drop(session);

    let again = started(&frost, &project).unwrap();
    assert_eq!(rows_of(&again, "room"), after, "an engine opening the file reads the stroke");
    let check = ide_engine::check_files(&frost, &project).unwrap();
    assert!(check.problems.iter().all(|p| !p.error), "{:?}", check.problems);
}
