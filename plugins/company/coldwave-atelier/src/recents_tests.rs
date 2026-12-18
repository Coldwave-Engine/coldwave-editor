use super::*;
use crate::{Atelier, DRAWING, HOME};
use openidea_plugin::{
    mock::MockHost,
    views::{ViewEvent, Views},
};

fn fixture() -> MockHost {
    let mock = MockHost::install();
    mock.add_file("a.atelier.json", "drawing a");
    mock.open_editor("/project/a.atelier.json", "json", "drawing a", &[]);
    mock
}
fn request(mock: &MockHost, method: &str, params: Value) -> Result<Value, Error> {
    call(method, &params, &mock.invocation())
}
fn record(mock: &MockHost, kind: &str) -> Result<Value, Error> {
    request(mock, "recents.record", json!({"kind":kind}))
}
fn items(mock: &MockHost) -> Vec<Value> {
    request(mock, "recents.list", json!({})).unwrap()["items"].as_array().unwrap().clone()
}
fn seed(root: &str, entries: Value) {
    host::storage::set(&key(root), &entries.to_string()).unwrap();
}
fn entry(path: &str) -> Value {
    json!({"path":path,"openedAt":11,"savedAt":null})
}
fn view(mock: &MockHost, view: &str, method: &str, params: Value) -> Value {
    Atelier
        .handle(
            view,
            ViewEvent::Message(json!({"id":"r","clientId":"c","method":method,"params":params}).to_string()),
            &mock.invocation(),
        )
        .unwrap();
    let (target, reply) = mock.view_messages().last().unwrap().clone();
    assert_eq!(target, view);
    serde_json::from_str(&reply).unwrap()
}

#[test]
fn recents_require_project_and_bound_editor() {
    let mock = MockHost::install();
    assert!(record(&mock, "opened").is_err());
    assert!(items(&mock).is_empty());
    mock.set_project_root(None);
    for method in ["recents.list", "recents.open", "recents.record"] {
        assert!(request(&mock, method, json!({})).is_err());
    }
    assert!(mock.storage().is_empty());
}

#[test]
fn recents_are_project_scoped_and_handles_do_not_authorize_other_projects() {
    let mock = fixture();
    record(&mock, "opened").unwrap();
    let first = items(&mock)[0].clone();
    assert_ne!(first["id"], first["path"]);
    assert_eq!(first["id"].as_str().unwrap().len(), 64);
    mock.set_project_root(Some("/other"));
    assert!(items(&mock).is_empty());
    assert!(request(&mock, "recents.open", json!({"id":first["id"]})).is_err());
    mock.add_file("/other/a.atelier.json", "other");
    mock.open_editor("/other/a.atelier.json", "json", "other", &[]);
    record(&mock, "opened").unwrap();
    assert_ne!(items(&mock)[0]["id"], first["id"]);
    mock.set_project_root(Some("/project"));
    assert_eq!(items(&mock), vec![first]);
    assert_eq!(mock.storage().len(), 2);
}

#[test]
fn open_uses_only_a_stored_opaque_handle_and_current_file_contents() {
    let mock = fixture();
    record(&mock, "opened").unwrap();
    let selected = items(&mock)[0].clone();
    mock.add_file("a.atelier.json", "changed on disk");
    mock.open_editor("/project/elsewhere.txt", "text", "unrelated", &[]);
    assert!(request(&mock, "recents.open", json!({"id":"a.atelier.json"})).is_err());
    assert_eq!(mock.editor_text(), "unrelated");
    assert_eq!(request(&mock, "recents.open", json!({"id":selected["id"]})).unwrap(), json!({"opened":true}));
    assert_eq!(mock.editor_text(), "changed on disk");
    assert_eq!(items(&mock), vec![selected]);
}

#[test]
fn missing_files_and_directories_are_disabled_and_cannot_be_opened() {
    let mock = fixture();
    seed("/project", json!([entry("missing.atelier.json"), entry("directory.atelier.json")]));
    mock.add_dir("directory.atelier.json");
    let before = mock.storage();
    for item in items(&mock) {
        assert_eq!(item["available"], false);
        assert!(request(&mock, "recents.open", json!({"id":item["id"]})).is_err());
    }
    assert_eq!(mock.editor_text(), "drawing a");
    assert_eq!(mock.storage(), before);
}

#[test]
fn record_uses_the_host_bound_editor_and_ignores_no_caller_supplied_paths() {
    let mock = fixture();
    mock.select_paths(&["/project/other.atelier.json"]);
    for path in [
        "/elsewhere/a.atelier.json",
        "/project-other/a.atelier.json",
        "/project/a.txt",
        "/project/../a.atelier.json",
        "/project//a.atelier.json",
    ] {
        mock.open_editor(path, "json", "content", &[]);
        assert!(record(&mock, "opened").is_err(), "{path}");
    }
    assert!(mock.storage().is_empty());
    mock.open_editor("/project/a.atelier.json", "json", "drawing a", &[]);
    record(&mock, "opened").unwrap();
    assert_eq!(items(&mock)[0]["path"], "a.atelier.json");
}

#[test]
fn hidden_arguments_and_unknown_record_kinds_do_not_mutate_history() {
    let mock = fixture();
    for (method, params) in [
        ("recents.list", json!({"project":"/other"})),
        ("recents.open", json!({"id":"fake","path":"a.atelier.json"})),
        ("recents.record", json!({"kind":"opened","path":"other.atelier.json"})),
        ("recents.record", json!({"kind":"saved","savedAt":1})),
        ("recents.record", json!({"kind":"imported"})),
    ] {
        assert!(request(&mock, method, params).is_err());
    }
    assert!(mock.storage().is_empty());
    assert!(mock.view_messages().is_empty());
}

#[test]
fn saved_requires_exact_disk_bytes_and_never_uses_the_dirty_buffer_as_disk() {
    let mock = fixture();
    record(&mock, "opened").unwrap();
    let before = mock.storage();
    let events = mock.view_messages().len();
    mock.type_in_editor(" pending");
    assert_eq!(record(&mock, "saved").unwrap_err(), Error::Stale);
    assert_eq!(mock.storage(), before);
    assert_eq!(mock.view_messages().len(), events);
    mock.add_file_bytes("a.atelier.json", "drawing a pending\r\n".as_bytes());
    assert_eq!(record(&mock, "saved").unwrap_err(), Error::Stale);
    mock.add_file_bytes("a.atelier.json", "drawing a pending".as_bytes());
    record(&mock, "saved").unwrap();
    assert!(items(&mock)[0]["savedAt"].as_u64().is_some());
    mock.open_editor("/project/unsaved.atelier.json", "json", "unsaved", &[]);
    let before = mock.storage();
    assert!(record(&mock, "saved").is_err());
    assert_eq!(mock.storage(), before);
}

#[test]
fn opening_and_saving_preserve_the_other_timestamp_and_publish_refresh() {
    let mock = fixture();
    seed("/project", json!([{"path":"a.atelier.json","openedAt":11,"savedAt":22}]));
    record(&mock, "opened").unwrap();
    let opened = items(&mock)[0].clone();
    assert_eq!(opened["savedAt"], 22);
    assert!(opened["openedAt"].as_u64().unwrap() > 11);
    record(&mock, "saved").unwrap();
    let saved = items(&mock)[0].clone();
    assert_eq!(saved["openedAt"], opened["openedAt"]);
    assert!(saved["savedAt"].as_u64().unwrap() > 22);
    assert_eq!(mock.view_messages(), vec![(HOME.into(), r#"{"event":"recents.changed"}"#.into()); 2]);
}

#[test]
fn history_is_bounded_unique_and_moves_reopened_files_to_the_front() {
    let mock = fixture();
    for index in 0..LIMIT + 3 {
        let path = format!("drawing-{index}.atelier.json");
        mock.add_file(&path, "drawing");
        mock.open_editor(&format!("/project/{path}"), "json", "drawing", &[]);
        record(&mock, "opened").unwrap();
    }
    let previous = items(&mock);
    assert_eq!(previous.len(), LIMIT);
    assert_eq!(previous[0]["path"], "drawing-26.atelier.json");
    assert_eq!(previous[LIMIT - 1]["path"], "drawing-3.atelier.json");
    mock.open_editor("/project/drawing-10.atelier.json", "json", "drawing", &[]);
    record(&mock, "opened").unwrap();
    let recent = items(&mock);
    assert_eq!(recent.len(), LIMIT);
    assert_eq!(recent[0]["path"], "drawing-10.atelier.json");
    assert_eq!(recent.iter().filter(|item| item["path"] == "drawing-10.atelier.json").count(), 1);
}

#[test]
fn corrupt_and_unbounded_storage_is_rejected_without_repairing_away_evidence() {
    let mock = fixture();
    let mut cases = vec![
        "{broken".to_owned(),
        "x".repeat(128 * 1024 + 1),
        json!(vec![entry("a.atelier.json"); LIMIT + 1]).to_string(),
    ];
    for path in [
        "/outside.atelier.json",
        "../outside.atelier.json",
        "a/../b.atelier.json",
        "a//b.atelier.json",
        "a\\b.atelier.json",
        "a.txt",
        "a\nb.atelier.json",
    ] {
        cases.push(json!([entry(path)]).to_string());
    }
    cases.push(json!([{"path":"a.atelier.json","openedAt":11,"savedAt":null,"script":"bad"}]).to_string());
    for raw in cases {
        host::storage::set(&key("/project"), &raw).unwrap();
        assert!(request(&mock, "recents.list", json!({})).is_err());
        assert!(record(&mock, "opened").is_err());
        assert_eq!(mock.storage()[&key("/project")], raw);
    }
}

#[test]
fn recents_capabilities_are_checked_before_storage_or_editor_effects() {
    for caps in [&["project.read", "editor.read"][..], &["storage", "editor.read"][..]] {
        let mock = fixture().with_capabilities(caps);
        assert!(matches!(record(&mock, "saved"), Err(Error::Denied(_))));
        assert!(mock.storage().is_empty());
        assert_eq!(mock.editor_text(), "drawing a");
    }
    let mock = fixture().with_capabilities(&["project.read", "storage"]);
    assert!(matches!(record(&mock, "saved"), Err(Error::Denied(_))));
    assert!(mock.storage().is_empty());
}

#[test]
fn only_document_views_record_and_only_home_views_list_or_open_recents() {
    let mock = fixture();
    assert_eq!(view(&mock, HOME, "recents.record", json!({"kind":"opened"}))["error"]["code"], "invalid");
    assert_eq!(view(&mock, DRAWING, "recents.record", json!({"kind":"opened"}))["result"]["recorded"], true);
    assert_eq!(view(&mock, DRAWING, "recents.list", json!({}))["error"]["code"], "invalid");
    let listed = view(&mock, HOME, "recents.list", json!({}));
    let id = listed["result"]["items"][0]["id"].clone();
    assert_eq!(view(&mock, DRAWING, "recents.open", json!({"id":id}))["error"]["code"], "invalid");
    assert_eq!(view(&mock, HOME, "recents.open", json!({"id":id}))["result"]["opened"], true);
    assert_eq!(listed["id"], "r");
    assert_eq!(listed["clientId"], "c");
}
