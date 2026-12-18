//! Answers recorded from the supplied tool, not a second hand-written skills protocol.
use super::*;

fn answer(name: &str) -> serde_json::Value {
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/skills").join(format!("{name}.json"));
    serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap()
}

fn listed(name: &str) -> Vec<EngineSkill> {
    read(answer(name)["stdout"].as_str().unwrap()).unwrap()
}

#[test]
fn complete_cli_lists_are_not_truncated_to_the_content_page_budget() {
    let record = answer("list-new");
    assert!(record["stdout"].as_str().unwrap().len() > 4096);
    let reference = listed("list-new");
    assert_eq!(reference.len(), 20);
    assert_eq!(reference.last().unwrap().name, "frost-words");
    assert_eq!(listed("ports-new").len(), 4);
    assert_eq!(answer("page-refused")["exit"], 2);
    // Paging belongs to skills.get, not the CLI list: it refuses --page.
    assert!(answer("page-refused")["stderr"].as_str().unwrap().contains("E0501"));
}

#[test]
fn all_four_statuses_and_both_path_forms_are_the_engines_answers() {
    for (record, status) in [
        ("list-new", EngineSkillStatus::New),
        ("list-same", EngineSkillStatus::Same),
        ("list-newer", EngineSkillStatus::Newer),
        ("list-edited", EngineSkillStatus::Edited),
    ] {
        let skill = listed(record).into_iter().find(|s| s.name == "frost-core").unwrap();
        assert_eq!(skill.status, status);
        assert_eq!(from_game(&skill.files[0]), ".claude/skills/frost-core/SKILL.md");
    }
    let skill = listed("list-here").into_iter().find(|s| s.name == "frost-core").unwrap();
    assert_eq!(skill.files[0], ".claude/skills/frost-core/SKILL.md");
    assert_eq!(from_game(&skill.files[0]), skill.files[0]);
}

#[test]
fn mutations_name_only_files_changed_or_kept_and_repeated_add_is_empty() {
    for name in ["add", "update", "port-add", "port-remove"] {
        let files: EngineSkillFiles = read(answer(name)["stdout"].as_str().unwrap()).unwrap();
        assert!(!files.written.is_empty());
        assert!(files.kept.is_empty());
    }
    let repeated: EngineSkillFiles = read(answer("add-again")["stdout"].as_str().unwrap()).unwrap();
    assert_eq!(repeated, EngineSkillFiles::default());
    let kept: EngineSkillFiles = read(answer("remove-kept")["stdout"].as_str().unwrap()).unwrap();
    assert!(kept.written.is_empty());
    assert_eq!(kept.kept, ["frost-core/SKILL.md"]);
}

#[test]
fn final_answer_reads_without_treating_hints_as_json() {
    let record = answer("add");
    let stdout = record["stdout"].as_str().unwrap();
    assert_eq!(read::<EngineSkillFiles>(stdout).unwrap(), read(&format!("progress\n{stdout}\n")).unwrap());
    assert!(!answer("search")["stdout"].as_str().unwrap().contains("next:"));
    assert!(answer("search")["stderr"].as_str().unwrap().starts_with("next:"));
    assert!(read::<Vec<EngineSkill>>("wrote 3 files").is_err());
    assert!(answer("old-refused")["stderr"].as_str().unwrap().contains("E0501"));
}
