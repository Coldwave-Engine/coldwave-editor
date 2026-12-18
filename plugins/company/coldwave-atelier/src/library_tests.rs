use super::*;
use crate::{Atelier, HOME};
use openidea_plugin::{
    mock::MockHost,
    views::{ViewEvent, Views},
};

fn item(id: &str) -> Value {
    json!({"id":id,"status":"unpublished","created":42,"elements":[
        {"id":"shape","type":"rectangle","x":1,"y":2,"width":30,"height":40,
         "strokeColor":"#1234","backgroundColor":"transparent","roughness":2,"opacity":75,
         "groupIds":["group"],"customData":{"metadata":{"label":"retained"}}}
    ]})
}
fn put(revision: u64, items: Value) -> Result<Value, Error> {
    call("library.put", &json!({"expectedRevision":revision,"libraryItems":items}))
}
fn get() -> Value {
    call("library.get", &json!({})).unwrap()
}
fn view(actor: &mut Atelier, mock: &MockHost, target: &str, method: &str, params: Value) -> Value {
    actor
        .handle(
            target,
            ViewEvent::Message(json!({"id":"r","clientId":"c","method":method,"params":params}).to_string()),
            &mock.invocation(),
        )
        .unwrap();
    let (view, raw) = mock.view_messages().last().unwrap().clone();
    assert_eq!(view, target);
    serde_json::from_str(&raw).unwrap()
}
fn unchanged_on_error(mock: &MockHost, params: Value) {
    let before = mock.storage();
    let messages = mock.view_messages();
    assert!(call("library.put", &params).is_err());
    assert_eq!(mock.storage(), before);
    assert_eq!(mock.view_messages(), messages);
}

#[test]
fn absent_library_is_empty_without_creating_storage_or_requiring_a_document() {
    let mock = MockHost::install().with_capabilities(&["storage"]);
    mock.set_project_root(None);
    assert_eq!(get(), json!({"schemaVersion":1,"revision":0,"libraryItems":[]}));
    assert!(mock.storage().is_empty());
    assert!(mock.view_messages().is_empty());
}

#[test]
fn personal_library_survives_actor_recreation_and_project_changes() {
    let mock = MockHost::install();
    let saved =
        view(&mut Atelier, &mock, DRAWING, "library.put", json!({"expectedRevision":0,"libraryItems":[item("first")]}));
    mock.set_project_root(Some("/another-project"));
    let mut restarted_actor = Atelier;
    let read = view(&mut restarted_actor, &mock, DRAWING, "library.get", json!({}));
    assert_eq!(read["result"], saved["result"]);
    assert_eq!(mock.storage().len(), 1);
    assert!(mock.storage().contains_key(KEY));
    mock.set_project_root(None);
    assert_eq!(get(), saved["result"]);
}

#[test]
fn explicit_styles_and_internal_vector_bindings_round_trip_exactly() {
    let mock = MockHost::install();
    let mut value = item("bound");
    value["name"] = json!("Reusable group");
    value["elements"][0]["frameId"] = json!("frame");
    value["elements"][0]["boundElements"] = json!([{"id":"text","type":"text"},{"id":"arrow","type":"arrow"}]);
    value["elements"].as_array_mut().unwrap().extend([
        json!({"id":"frame","type":"frame","x":0,"y":0,"width":200,"height":200,"name":"Frame","roundness":null}),
        json!({"id":"text","type":"text","x":2,"y":3,"width":20,"height":10,"text":"Style kept",
            "originalText":"Style kept","fontFamily":5,"fontSize":18,"lineHeight":1.25,
            "containerId":"shape","frameId":"frame","autoResize":true,"link":"https://example.test"}),
        json!({"id":"arrow","type":"arrow","x":0,"y":0,"width":30,"height":30,"points":[[0,0],[30,30]],
            "startBinding":{"elementId":"shape","focus":0,"gap":0,"fixedPoint":[0.5,0]},
            "endBinding":null,"startArrowhead":null,"endArrowhead":"arrow","elbowed":true,
            "fixedSegments":[{"start":[0,0],"end":[30,30],"index":1}],
            "startIsSpecial":null,"endIsSpecial":false,"lastCommittedPoint":null}),
        json!({"id":"free","type":"freedraw","x":0,"y":0,"width":10,"height":10,"points":[[0,0],[10,10]],
            "pressures":[0.5,0.75],"simulatePressure":false}),
    ]);
    let expected = json!([value]);
    assert_eq!(put(0, expected.clone()).unwrap()["libraryItems"], expected);
    assert_eq!(get()["libraryItems"], expected);
    assert_eq!(mock.storage().len(), 1);
}

#[test]
fn stale_put_never_merges_overwrites_or_broadcasts() {
    let mock = MockHost::install();
    put(0, json!([item("first")])).unwrap();
    let before = mock.storage();
    let events = mock.view_messages();
    assert_eq!(put(0, json!([item("other")])), Err(Error::Stale));
    assert_eq!(mock.storage(), before);
    assert_eq!(mock.view_messages(), events);
}

#[test]
fn explicit_empty_clear_keeps_the_revision_and_prevents_aba_recreation() {
    let mock = MockHost::install();
    put(0, json!([item("first")])).unwrap();
    assert_eq!(put(1, json!([])).unwrap(), json!({"schemaVersion":1,"revision":2,"libraryItems":[]}));
    assert_eq!(get()["revision"], 2);
    assert_eq!(put(0, json!([item("old")])), Err(Error::Stale));
    assert_eq!(put(1, json!([item("old")])), Err(Error::Stale));
    assert_eq!(put(2, json!([item("new")])).unwrap()["revision"], 3);
    assert!(mock.storage().contains_key(KEY));
}

#[test]
fn corrupt_or_oversized_stored_records_are_preserved_on_get_and_put() {
    let mock = MockHost::install();
    let mut malformed_item = item("bad");
    malformed_item["elements"][0]["width"] = json!(-1);
    for raw in [
        "{broken".to_owned(),
        "x".repeat(MAX_BYTES + 1),
        json!({"schemaVersion":2,"revision":1,"libraryItems":[]}).to_string(),
        json!({"schemaVersion":1,"revision":0,"libraryItems":[]}).to_string(),
        json!({"schemaVersion":1,"revision":MAX_REVISION+1,"libraryItems":[]}).to_string(),
        json!({"schemaVersion":1,"revision":1,"libraryItems":[malformed_item]}).to_string(),
        json!({"schemaVersion":1,"revision":1,"libraryItems":[],"extra":true}).to_string(),
    ] {
        host::storage::set(KEY, &raw).unwrap();
        assert!(call("library.get", &json!({})).is_err());
        assert!(put(0, json!([])).is_err());
        assert_eq!(mock.storage()[KEY], raw);
        assert!(mock.view_messages().is_empty());
    }
}

#[test]
fn failed_storage_write_preserves_the_previous_record_and_sends_no_event() {
    let mock = MockHost::install();
    put(0, json!([item("first")])).unwrap();
    let before = mock.storage();
    let messages = mock.view_messages();
    let error = put_with(
        &json!({"expectedRevision":1,"libraryItems":[item("new")]}),
        |raw| {
            assert_eq!(serde_json::from_str::<Value>(raw).unwrap()["revision"], 2);
            Err(Error::Failed("injected storage failure".into()))
        },
        |_| panic!("Failed storage must not broadcast"),
    );
    assert_eq!(error, Err(Error::Failed("injected storage failure".into())));
    assert_eq!(mock.storage(), before);
    assert_eq!(mock.view_messages(), messages);
}

#[test]
fn storage_capability_denial_has_no_side_effects() {
    let mock = MockHost::install();
    put(0, json!([item("first")])).unwrap();
    let before = mock.storage();
    let events = mock.view_messages();
    let mock = mock.with_capabilities(&["editor.read", "editor.write"]);
    assert!(matches!(call("library.get", &json!({})), Err(Error::Denied(_))));
    assert!(matches!(put(1, json!([])), Err(Error::Denied(_))));
    assert_eq!(mock.storage(), before);
    assert_eq!(mock.view_messages(), events);
}

#[test]
fn only_drawing_routes_can_get_or_put_and_replies_preserve_correlation() {
    let mock = MockHost::install();
    for method in ["library.get", "library.put"] {
        assert_eq!(view(&mut Atelier, &mock, HOME, method, json!({}))["error"]["code"], "invalid");
    }
    assert!(mock.storage().is_empty());
    let response = view(&mut Atelier, &mock, DRAWING, "library.get", json!({}));
    assert_eq!(response["id"], "r");
    assert_eq!(response["clientId"], "c");
    assert_eq!(response["result"]["revision"], 0);
}

#[test]
fn store_precedes_broadcast_and_own_broadcast_precedes_reply_without_document_effects() {
    let mock = MockHost::install();
    mock.open_editor("/project/drawing.atelier.json", "json", "unchanged drawing", &[]);
    let version = mock.editor_version();
    put_with(
        &json!({"expectedRevision":0,"libraryItems":[item("first")]}),
        |raw| {
            assert!(mock.view_messages().is_empty());
            host::storage::set(KEY, raw)
        },
        |event| {
            assert_eq!(get()["revision"], 1, "The commit must be readable before its invalidation");
            host::post_view_message(DRAWING, event)
        },
    )
    .unwrap();
    assert_eq!(get()["revision"], 1);
    assert_eq!(
        mock.view_messages(),
        vec![(DRAWING.into(), json!({"event":"library.changed","revision":1}).to_string())]
    );
    let reply = view(&mut Atelier, &mock, DRAWING, "library.put", json!({"expectedRevision":1,"libraryItems":[]}));
    let messages = mock.view_messages();
    assert_eq!(serde_json::from_str::<Value>(&messages[1].1).unwrap(), json!({"event":"library.changed","revision":2}));
    assert_eq!(serde_json::from_str::<Value>(&messages[2].1).unwrap(), reply);
    assert_eq!(reply["result"]["revision"], 2);
    assert_eq!(mock.editor_text(), "unchanged drawing");
    assert_eq!(mock.editor_version(), version);
    assert!(mock.opened_locations().is_empty());
    assert!(mock.document_requests().is_empty());
    assert_eq!(mock.storage().len(), 1);
}

#[test]
fn malformed_geometry_styles_and_metadata_are_rejected_without_mutation() {
    let mock = MockHost::install();
    let invalid = [
        ("x", json!(1_000_001)),
        ("y", json!(-1_000_001)),
        ("width", json!(-1)),
        ("height", json!("10")),
        ("angle", Value::Null),
        ("opacity", json!(101)),
        ("fontSize", json!(0)),
        ("fontFamily", json!(999)),
        ("strokeColor", json!("url(https://bad)")),
        ("backgroundColor", json!("#12345")),
        ("fillStyle", json!("script")),
        ("seed", json!(-1)),
        ("isDeleted", json!(true)),
        ("locked", json!("yes")),
        ("link", json!("javascript:alert(1)")),
        ("customData", json!([])),
        ("onClick", json!("script")),
        ("roundness", json!({"type":1,"value":-1})),
    ];
    for (key, value) in invalid {
        let mut candidate = item("bad");
        candidate["elements"][0][key] = value;
        unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":[candidate]}));
    }
}

#[test]
fn unsafe_payloads_dangling_bindings_and_duplicate_ids_are_rejected() {
    let mock = MockHost::install();
    for kind in ["image", "iframe", "embeddable", "magicframe", "selection"] {
        let mut value = item("unsafe");
        value["elements"][0]["type"] = json!(kind);
        unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":[value]}));
    }
    for key in ["fileId", "src", "srcdoc", "url", "frameId", "containerId"] {
        let mut value = item("unsafe");
        value["elements"][0][key] = json!("outside");
        unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":[value]}));
    }
    let mut duplicated = item("duplicate");
    let duplicate = duplicated["elements"][0].clone();
    duplicated["elements"].as_array_mut().unwrap().push(duplicate);
    unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":[duplicated]}));
    unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":[item("same"),item("same")]}));
    let mut binding = item("binding");
    binding["elements"][0]["boundElements"] = json!([{"id":"shape","type":"text"}]);
    unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":[binding]}));
}

#[test]
fn library_limits_cover_whole_record_item_count_total_elements_and_nesting() {
    let mock = MockHost::install();
    let too_many_items = (0..=MAX_ITEMS).map(|i| item(&format!("item-{i}"))).collect::<Vec<_>>();
    unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":too_many_items}));
    let mut first = item("first");
    let mut second = item("second");
    first["elements"] = json!(
        (0..5_001)
            .map(|i| json!({"id":format!("s-{i}"),"type":"rectangle","x":0,"y":0,"width":1,"height":1}))
            .collect::<Vec<_>>()
    );
    second["elements"] = first["elements"].clone();
    unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":[first,second]}));
    let mut huge = item("huge");
    huge["elements"][0]["customData"] = json!({"value":"x".repeat(MAX_BYTES)});
    unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":[huge]}));
    let mut nested = json!(null);
    for _ in 0..41 {
        nested = json!({"next":nested});
    }
    let mut deep = item("deep");
    deep["elements"][0]["customData"] = nested;
    unchanged_on_error(&mock, json!({"expectedRevision":0,"libraryItems":[deep]}));
}

#[test]
fn unknown_arguments_and_unsafe_revision_cannot_change_storage() {
    let mock = MockHost::install();
    assert!(call("library.get", &json!({"project":"/other"})).is_err());
    for params in [
        json!({"expectedRevision":0,"libraryItems":[],"path":"other"}),
        json!({"expectedRevision":-1,"libraryItems":[]}),
        json!({"expectedRevision":MAX_REVISION+1,"libraryItems":[]}),
        json!({"expectedRevision":0,"libraryItems":null}),
        json!({"expectedRevision":0,"libraryItems":[{"id":"empty","status":"unpublished","created":0,"elements":[]}]}),
    ] {
        unchanged_on_error(&mock, params);
    }
}

#[test]
fn exhausted_revision_preserves_storage_instead_of_wrapping_or_clearing() {
    let mock = MockHost::install();
    let raw = json!({"schemaVersion":1,"revision":MAX_REVISION,"libraryItems":[]}).to_string();
    host::storage::set(KEY, &raw).unwrap();
    unchanged_on_error(&mock, json!({"expectedRevision":MAX_REVISION,"libraryItems":[]}));
    assert_eq!(mock.storage()[KEY], raw);
}

#[test]
fn failed_notification_still_acknowledges_one_durable_commit_and_stale_retries_do_not_duplicate_it() {
    let mock = MockHost::install();
    let attempts = std::cell::Cell::new(0);
    let result = put_with(
        &json!({"expectedRevision":0,"libraryItems":[item("first")]}),
        |raw| {
            attempts.set(attempts.get() + 1);
            host::storage::set(KEY, raw)
        },
        |event| {
            assert_eq!(get()["revision"], 1);
            assert_eq!(serde_json::from_str::<Value>(event).unwrap()["revision"], 1);
            Err(Error::Failed("injected notification failure".into()))
        },
    )
    .unwrap();
    assert_eq!(result, get());
    assert_eq!(result["revision"], 1);
    assert_eq!(attempts.get(), 1);
    assert!(mock.view_messages().is_empty());
    let stored = mock.storage();
    assert_eq!(put(0, json!([item("first")])), Err(Error::Stale));
    assert_eq!(mock.storage(), stored);
    assert_eq!(get()["revision"], 1);
}
