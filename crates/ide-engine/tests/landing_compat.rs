//! Stage names and lists remain extensible: five-stage answers are still readable.
use ide_engine::EngineChangeTested;
use serde_json::{Value, json};

#[test]
fn six_stages_and_an_older_five_stage_answer_keep_only_what_the_engine_said() {
    let recorded: Value = serde_json::from_str(include_str!("../../../e2e/fixtures/studio/landing-r251.json")).unwrap();
    let stages = recorded["stages"].as_array().unwrap();
    for count in [5, 6] {
        let tested: EngineChangeTested = serde_json::from_value(json!({ "stages": &stages[..count] })).unwrap();
        assert_eq!(tested.stages.len(), count);
        assert_eq!(tested.stages.last().unwrap().name, if count == 5 { "put_back" } else { "tests" });
        assert!(tested.stages.iter().all(|s| s.passes == Some(true)));
    }
}
