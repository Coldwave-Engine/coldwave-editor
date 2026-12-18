//! A game's own `{ u32 = … }` and `{ f64 = … }` fields (from r274) through the editor's door,
//! against the real engine: a whole number above `i32`'s reach is read and written as the
//! engine holds it, never shown as 0, and a double keeps every bit.

mod common;
use common::{frost, rectangle_game, skip, started};
use ide_engine::EngineValue;

#[test]
fn a_u32_above_i32_and_an_f64_are_read_and_written_as_the_engine_holds_them() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let text = std::fs::read_to_string(&project).unwrap();
    let wide = text.replace("Note = {}\n", "Note = {}\nWide = { big = { f64 = 0.1 }, seed = { u32 = 4000000000 } }\n");
    assert_ne!(wide, text, "first-2d's components moved");
    std::fs::write(&project, wide).unwrap();
    let session = started(&frost, &project).unwrap();

    let declared = session.components().unwrap().into_iter().find(|c| c.name == "Wide");
    let Some(declared) = declared else {
        return skip("needs r274 or later (u32 and f64 fields)");
    };
    let types: Vec<(&str, &str)> = declared.fields.iter().map(|f| (f.name.as_str(), f.ty.as_str())).collect();
    assert_eq!(types, [("big", "f64"), ("seed", "u32")]);
    assert_eq!(declared.fields[1].default, EngineValue::Int(4_000_000_000));

    let thing = session.spawn(None, &serde_json::json!({ "Wide": {} })).unwrap();
    let value = |field: &str| {
        let parts = session.entity(&thing).unwrap();
        let part = parts.into_iter().find(|p| p.component == "Wide").unwrap();
        part.fields.into_iter().find(|f| f.name == field).unwrap().value
    };
    assert_eq!(value("seed"), EngineValue::Int(4_000_000_000));
    assert_eq!(value("big"), EngineValue::Number(0.1));

    session.set(&thing, "Wide", "seed", &EngineValue::Int(4_294_967_295)).unwrap();
    session.set(&thing, "Wide", "big", &EngineValue::Number(0.1 + 0.2)).unwrap();
    assert_eq!(value("seed"), EngineValue::Int(4_294_967_295));
    assert_eq!(value("big"), EngineValue::Number(0.1 + 0.2), "a double keeps every bit");
    assert!(session.set(&thing, "Wide", "seed", &EngineValue::Int(-1)).is_err(), "a u32 takes no -1");
    assert_eq!(value("seed"), EngineValue::Int(4_294_967_295));
}
