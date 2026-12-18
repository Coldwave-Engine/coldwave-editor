//! The sun's time of day through the editor's door, against the real engine: a preview is the
//! running game's alone (the engine draws it; no file is touched), Keep writes the sun's
//! Transform and Light lines, and Undo takes the change back to the byte.

use super::listed::engine_entities;
use super::tests::{open, set_frost};
use super::trial_files::tests::{folder, frost};
use super::{
    engine_capture, engine_entity, engine_keep_value, engine_set, engine_start, engine_steps, engine_trial_undo,
};
use ide_engine::EngineValue::{Int, Number};
use std::path::Path;

/// The sun at 17:51 as `src/features/studio/timeOfDay.ts` gives it (2.2° up, 267.75° round),
/// each value as the editor sends it: the four numbers of its turn, its colour and its strength.
const DUSK: [(&str, &str, ide_engine::EngineValue); 6] = [
    ("Transform", "qx", Number(-0.013_059_3)),
    ("Transform", "qy", Number(-0.720_725_6)),
    ("Transform", "qz", Number(-0.013_582_5)),
    ("Transform", "qw", Number(0.692_964_3)),
    ("Light", "color", Int(0xffa064)),
    ("Light", "energy", Number(1.79)),
];

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_suns_hour_is_drawn_unwritten_then_kept_as_its_lines_and_undone_to_the_byte() {
    let Some(frost) = frost() else { return };
    let tmp = tempfile::tempdir().unwrap();
    let (host, root, _) = open(tmp.path());
    let game = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/car-3d");
    for name in ["game.toml", "road.toml", "drive.luau", "box.glb", "wheel.glb"] {
        std::fs::copy(game.join(name), root.join(name)).unwrap();
    }
    let frost = frost.to_string_lossy().into_owned();
    set_frost(&host, &frost);
    engine_start(&host, "main", Some(frost)).await.unwrap();
    let sun = engine_entities(&host, "main").await.unwrap().into_iter().find(|e| e.name.as_deref() == Some("sun"));
    let sun = sun.expect("the car game has a sun").id;
    let untouched = folder(&root);
    let road = std::fs::read(root.join("road.toml")).unwrap();
    let before = engine_capture(&host, "main", None).await.unwrap().png;

    // The preview: every value set in the running game, and drawn so; no file is touched.
    for (component, field, value) in DUSK {
        engine_set(&host, "main", sun.clone(), component.into(), field.into(), value).await.unwrap();
    }
    let held = engine_entity(&host, "main", sun.clone()).await.unwrap();
    let of = |component: &str, field: &str| {
        held.iter()
            .find(|c| c.component == component)
            .and_then(|c| c.fields.iter().find(|f| f.name == field))
            .map(|f| f.value.clone())
            .unwrap()
    };
    assert_eq!(of("Light", "color"), Int(0xffa064));
    let Number(qy) = of("Transform", "qy") else { panic!("a number") };
    assert!((qy - -0.720_725_6).abs() < 1e-6, "{qy}");
    let drawn = engine_capture(&host, "main", None).await.unwrap().png;
    assert_ne!(drawn, before, "the engine draws the sun at its hour");
    assert_eq!(folder(&root), untouched, "a preview writes nothing");
    assert_eq!(engine_steps(&host, "main").await.unwrap().undo, 0);

    // Keep: each value where the sun is written, the turn with its whole, kept in degrees.
    let whole = [-0.013_059_3, -0.720_725_6, -0.013_582_5, 0.692_964_3];
    let mut steps = Vec::new();
    for (component, field, value) in DUSK {
        let turn = (component == "Transform").then_some(whole);
        let step = engine_keep_value(
            &host,
            "main",
            "road.toml".into(),
            "sun".into(),
            component.into(),
            field.into(),
            value,
            turn,
        )
        .await
        .unwrap();
        assert!(step > 0, "{component}.{field} is written");
        if !steps.contains(&step) {
            steps.push(step);
        }
    }
    // The turn's four are one step; the colour and the strength are one each.
    assert_eq!(steps.len(), 3, "{steps:?}");
    let kept = std::fs::read_to_string(root.join("road.toml")).unwrap();
    let lines: Vec<&str> = kept.lines().skip_while(|line| *line != "[sun]").take(3).collect();
    assert!(lines[1].starts_with("Transform = { x = 0, y = 10, z = 0, turn = { x = -2.1"), "{lines:?}");
    assert!(lines[1].contains("y = -92.25"), "{lines:?}");
    assert!(lines[2].contains("energy = 1.79") && lines[2].contains("color = "), "{lines:?}");
    for (name, bytes) in folder(&root) {
        if name != "road.toml" {
            assert_eq!(Some(&bytes), untouched.get(&name), "{name} is not touched");
        }
    }

    // Undo, a step at a time as the editor takes the gesture back: the scene to the byte.
    for _ in &steps {
        assert_eq!(engine_trial_undo(&host, "main").await.unwrap().kind.as_deref(), Some("value"));
    }
    assert_eq!(std::fs::read(root.join("road.toml")).unwrap(), road, "byte for byte");
    assert_eq!(folder(&root), untouched);
    host.close_project("main");
}
