//! The engine's skills in a game it made, through the engine's own tool: both families in one
//! list with every file named from the game's folder, a port skill added and removed, an edited
//! file kept. An engine from before the list (r336 and older) refuses it, and that is an error
//! here, never an empty catalog.

mod common;

use ide_engine::{EngineSkillStatus, add_skill, create_project, remove_skill, skills};

#[test]
fn the_engines_skills_are_listed_added_and_removed_and_an_edit_is_kept() {
    let Some(frost) = common::frost() else {
        common::skip("no `frost` tool found");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let game = dir.path().join("pong");
    create_project(&frost, "pong", &game).unwrap();
    let listed = match skills(&frost, &game) {
        Ok(listed) => listed,
        Err(e) => {
            // Only the refusal of an option it does not have is an engine from before.
            assert!(e.message.contains("E0501"), "{e:?}");
            eprintln!("this engine does not list skills: {}", e.message);
            return;
        }
    };
    let of = |name: &str| skills(&frost, &game).unwrap().into_iter().find(|s| s.name == name).unwrap();
    assert!(listed.iter().all(|s| !s.files.is_empty() && s.files.iter().all(|f| f.starts_with(".claude/skills/"))));
    assert_eq!(of("frost-core").status, EngineSkillStatus::Same);
    assert_eq!(of("port-from-godot").status, EngineSkillStatus::New);

    let added = add_skill(&frost, &game, "port-from-godot").unwrap();
    assert!(!added.written.is_empty() && added.kept.is_empty());
    assert!(added.written.iter().all(|file| game.join(file).is_file()), "{added:?}");
    assert_eq!(of("port-from-godot").status, EngineSkillStatus::Same);

    assert_eq!(add_skill(&frost, &game, "port-from-godot").unwrap().written.len(), 0);
    let removed = remove_skill(&frost, &game, "port-from-godot").unwrap();
    assert_eq!(removed.written, added.written);
    assert!(removed.kept.is_empty());
    assert_eq!(of("port-from-godot").status, EngineSkillStatus::New);
    assert!(removed.written.iter().all(|file| !game.join(file).exists()));
    // Undo of an unedited removal restores the same engine files.
    let restored = add_skill(&frost, &game, "port-from-godot").unwrap();
    assert_eq!(restored.written, added.written);

    // The engine recognises its older recorded bytes as eligible for Update.
    let record = game.join(".claude/skills/.frost-port-skills.json");
    let mut previous: serde_json::Value = serde_json::from_slice(&std::fs::read(&record).unwrap()).unwrap();
    previous["files"]["port-from-godot/SKILL.md"] = "old engine text".into();
    std::fs::write(&record, serde_json::to_vec(&previous).unwrap()).unwrap();
    let mine = game.join(".claude/skills/port-from-godot/SKILL.md");
    std::fs::write(&mine, "old engine text").unwrap();
    assert_eq!(of("port-from-godot").status, EngineSkillStatus::Newer);
    assert_eq!(
        add_skill(&frost, &game, "port-from-godot").unwrap().written,
        [".claude/skills/port-from-godot/SKILL.md"]
    );
    assert_eq!(of("port-from-godot").status, EngineSkillStatus::Same);

    std::fs::write(&mine, "my own words").unwrap();
    assert_eq!(of("port-from-godot").status, EngineSkillStatus::Edited);
    let removed = remove_skill(&frost, &game, "port-from-godot").unwrap();
    assert_eq!(removed.kept, [".claude/skills/port-from-godot/SKILL.md"]);
    assert_eq!(std::fs::read_to_string(&mine).unwrap(), "my own words");

    assert!(add_skill(&frost, &game, "--here").is_err(), "only a name the catalog has reaches the tool");
}
