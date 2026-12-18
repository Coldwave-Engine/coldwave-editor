use ide_engine::EngineChangeTested;
use serde_json::Value;

#[test]
fn comparison_survives_the_editor_door_with_native_values_and_structured_writers() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../e2e/fixtures/studio/two-hands-r556.json")).unwrap();
    let answer: EngineChangeTested = serde_json::from_value(fixture["together"].clone()).unwrap();
    let sent = serde_json::to_value(answer).unwrap();
    assert_fields(&sent["differs"]["comparison"], &fixture["together"]["differs"]["comparison"]);
}

#[test]
fn an_older_answer_does_not_invent_comparison_values() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../e2e/fixtures/studio/two-hands-r251.json")).unwrap();
    let answer: EngineChangeTested = serde_json::from_value(fixture["together"].clone()).unwrap();
    assert!(serde_json::to_value(answer).unwrap()["differs"]["comparison"].is_null());
}

// Optional typed writer fields may be emitted as null. Every recorded field must survive.
fn assert_fields(sent: &Value, recorded: &Value) {
    match recorded {
        Value::Object(fields) => {
            assert!(sent.is_object());
            for (key, value) in fields {
                assert_fields(&sent[key], value);
            }
        }
        Value::Array(items) => {
            assert_eq!(sent.as_array().unwrap().len(), items.len());
            for (i, value) in items.iter().enumerate() {
                assert_fields(&sent[i], value);
            }
        }
        value => assert_eq!(sent, value),
    }
}
