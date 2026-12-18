//! What r289 adds that the editor reads through its door, against the real engine: the parts
//! `Tints` (a colour for each named material of a model) and `Mesh.far` (how far from the eye
//! a thing is drawn), and a `Tints` that names a material the model has not, which the engine
//! refuses to start with E0483 and the model's own materials, said as the engine says it.

mod common;
use common::{car_game, frost, skip, started};

#[test]
fn tints_and_a_mesh_s_far_are_parts_the_engine_declares() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = car_game(dir.path());
    let session = started(&frost, &project).unwrap();
    let parts = session.components().unwrap();
    let Some(tints) = parts.iter().find(|c| c.name == "Tints") else {
        return skip("needs r289 or later (Tints, Mesh.far)");
    };
    let fields: Vec<(&str, &str)> = tints.fields.iter().map(|f| (f.name.as_str(), f.ty.as_str())).collect();
    assert_eq!(fields, [("list", "str")]);
    let mesh = parts.iter().find(|c| c.name == "Mesh").expect("Mesh");
    let far = mesh.fields.iter().find(|f| f.name == "far").expect("Mesh.far");
    assert_eq!(far.ty, "f32");
}

#[test]
fn a_tint_of_a_material_the_model_has_not_is_refused_with_its_materials_named() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = car_game(dir.path());
    let road = dir.path().join("road.toml");
    let text = std::fs::read_to_string(&road).unwrap();
    let Some(at) = text.find("Mesh = {") else { panic!("car-3d's road has a Mesh") };
    let end = at + text[at..].find('\n').unwrap();
    let tinted = format!("{}\nTints = {{ list = \"no_such = 0xff0000\" }}{}", &text[..end], &text[end..]);
    std::fs::write(&road, tinted).unwrap();
    match started(&frost, &project) {
        Ok(session) => {
            let declares = session.components().unwrap().iter().any(|c| c.name == "Tints");
            assert!(!declares, "an engine with Tints starts a game whose tint names no material of its model");
            skip("needs r289 or later (Tints)");
        }
        Err(e) => {
            assert!(e.message.contains("E0483"), "{}", e.message);
            assert!(e.message.contains("\"no_such\""), "{}", e.message);
            assert!(e.message.contains("its materials"), "{}", e.message);
        }
    }
}
