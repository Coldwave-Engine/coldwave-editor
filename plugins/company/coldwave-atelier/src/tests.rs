use super::*;
use openidea_plugin::mock::MockHost;
use std::{cell::RefCell, rc::Rc};

fn drawing(id: &str) -> String {
    json!({"format":"atelier","schemaVersion":1,"documentId":id,"revision":0,
        "scene":{"elements":[],"assets":[]},"provenance":[]})
    .to_string()
}
fn fixture() -> MockHost {
    let mock = MockHost::install();
    mock.add_file("a.atelier.json", &drawing("scene-a"));
    mock.open_editor("/project/a.atelier.json", "json", &drawing("scene-a"), &[]);
    mock
}
fn view(plugin: &mut Atelier, mock: &MockHost, view: &str, method: &str, params: Value) -> Value {
    plugin
        .handle(
            view,
            ViewEvent::Message(
                json!({"id":"request-1","clientId":"frame-1","method":method,"params":params}).to_string(),
            ),
            &mock.invocation(),
        )
        .unwrap();
    let (to, raw) = mock.view_messages().last().unwrap().clone();
    assert_eq!(to, view);
    let reply: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(reply["id"], "request-1");
    assert_eq!(reply["clientId"], "frame-1");
    reply
}
fn checkpoint(mock: &MockHost, expected: Option<u64>, draft: &str) -> Result<Value, Error> {
    recovery::call(
        "recovery.checkpoint",
        &json!({"documentId":"scene-a","baseHash":recovery::digest(drawing("scene-a").as_bytes()),"draftText":draft,"expectedRevision":expected,"generation":"generation-a","version":4,"frameId":"frame-a","pending":false}),
        &mock.invocation(),
    )
}
fn proposal() -> Value {
    json!({"documentId":"target-a","base":{"generation":"generation-a","version":4},"scope":{"kind":"selection","ids":["shape-a"]},
        "operations":[{"op":"update","id":"shape-a","changes":{"x":24,"strokeColor":"#abcdef"}}]})
}

#[test]
fn create_uses_host_new_file_flow_and_fresh_identity_without_writing_files() {
    let mock = fixture();
    let calls = Rc::new(RefCell::new(Vec::<Value>::new()));
    let recorded = calls.clone();
    mock.on_command("templates.newFromTemplate", move |arg| {
        recorded.borrow_mut().push(serde_json::from_str(arg.unwrap()).unwrap());
        Ok(None)
    });
    let mut plugin = Atelier;
    plugin.run_command("create", &mock.invocation(), None).unwrap();
    plugin.run_command("create", &mock.invocation(), Some("{}")).unwrap();
    let calls = calls.borrow();
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0]["directory"], "/project");
    assert_eq!(calls[0]["template"]["extension"], "atelier.json");
    let first: Value = serde_json::from_str(calls[0]["template"]["kinds"][0]["body"].as_str().unwrap()).unwrap();
    let second: Value = serde_json::from_str(calls[1]["template"]["kinds"][0]["body"].as_str().unwrap()).unwrap();
    assert_ne!(first["documentId"], second["documentId"]);
    assert_eq!(first["scene"], json!({"elements":[],"assets":[]}));
    assert_eq!(mock.editor_text(), drawing("scene-a"));
    assert_eq!(mock.invocation().project().unwrap().read_file("a.atelier.json").unwrap(), drawing("scene-a"));
}

#[test]
fn commands_require_project_and_reject_hidden_arguments() {
    let mock = fixture();
    assert!(Atelier.run_command("create", &mock.invocation(), Some(r#"{"path":"/tmp/other"}"#)).is_err());
    assert!(mock.storage().is_empty());
    mock.set_project_root(None);
    assert!(Atelier.run_command("create", &mock.invocation(), None).is_err());
    assert!(Atelier.run_command("open", &mock.invocation(), None).is_err());
}

#[test]
fn open_uses_bounded_project_picker_and_respects_cancel() {
    let mock = fixture();
    mock.add_file("b.atelier.json", &drawing("scene-b"));
    mock.add_file("secret.txt", "not a drawing");
    mock.answer_next_prompt(Some(&["/project/b.atelier.json"]));
    Atelier.run_command("open", &mock.invocation(), None).unwrap();
    assert_eq!(mock.editor_text(), drawing("scene-b"));
    mock.answer_next_prompt(None);
    let result = Atelier.run_command("open", &mock.invocation(), None).unwrap().unwrap();
    assert_eq!(serde_json::from_str::<Value>(&result).unwrap()["opened"], false);
    mock.answer_next_prompt(Some(&["/project/secret.txt"]));
    assert!(Atelier.run_command("open", &mock.invocation(), None).is_err());
}

#[test]
fn recovery_survives_actor_recreation_and_detects_disk_changes() {
    let mock = fixture();
    let reply = view(&mut Atelier, &mock, DRAWING, "recovery.get", json!({}));
    assert!(reply["result"]["record"].is_null());
    let draft = drawing("scene-a").replace("\"revision\":0", "\"revision\":1");
    let saved = checkpoint(&mock, None, &draft).unwrap();
    assert_eq!(saved["revision"], 1);
    let mut new_actor = Atelier;
    let restored = view(&mut new_actor, &mock, DRAWING, "recovery.get", json!({}));
    assert_eq!(restored["result"]["record"]["draftText"], draft);
    assert_eq!(restored["result"]["baseMatches"], true);
    mock.add_file("a.atelier.json", &drawing("external-change"));
    let changed = view(&mut new_actor, &mock, DRAWING, "recovery.get", json!({}));
    assert_eq!(changed["result"]["baseMatches"], false);
    assert_eq!(changed["result"]["record"]["draftText"], draft);
    assert_eq!(mock.editor_text(), drawing("scene-a"));
}

#[test]
fn recovery_compare_and_swap_preserves_newer_split_and_avoids_delete_aba() {
    let mock = fixture();
    let draft = drawing("scene-a");
    let first = checkpoint(&mock, None, &draft).unwrap()["revision"].as_u64().unwrap();
    assert_eq!(checkpoint(&mock, None, &draft).unwrap_err(), Error::Stale);
    assert_eq!(
        recovery::call(
            "recovery.delete",
            &json!({"expectedRevision":first+1,"generation":"generation-a","version":4,"savedText":draft}),
            &mock.invocation()
        )
        .unwrap_err(),
        Error::Stale
    );
    recovery::call(
        "recovery.delete",
        &json!({"expectedRevision":first,"generation":"generation-a","version":4,"savedText":draft}),
        &mock.invocation(),
    )
    .unwrap();
    let tombstone = recovery::call("recovery.get", &json!({}), &mock.invocation()).unwrap();
    let sequence = tombstone["checkpointRevision"].as_u64().unwrap();
    assert!(tombstone["record"].is_null());
    assert_eq!(checkpoint(&mock, None, &draft).unwrap_err(), Error::Stale);
    assert_eq!(checkpoint(&mock, Some(sequence), &draft).unwrap_err(), Error::Stale);
    let next = recovery::call("recovery.checkpoint", &json!({"documentId":"scene-a","baseHash":recovery::digest(draft.as_bytes()),
        "draftText":draft,"expectedRevision":sequence,"generation":"generation-a","version":5,"frameId":"frame-a","pending":false}),
        &mock.invocation()).unwrap()["revision"].as_u64().unwrap();
    assert!(next > first);
    assert_eq!(checkpoint(&mock, Some(first), &draft).unwrap_err(), Error::Stale);
    assert_eq!(recovery::call("recovery.get", &json!({}), &mock.invocation()).unwrap()["record"]["revision"], next);
}

#[test]
fn recovery_scope_comes_from_host_project_and_document_not_payload() {
    let mock = fixture();
    checkpoint(&mock, None, &drawing("scene-a")).unwrap();
    mock.set_project_root(Some("/other"));
    mock.add_file("/other/a.atelier.json", &drawing("other"));
    mock.open_editor("/other/a.atelier.json", "json", &drawing("other"), &[]);
    assert!(recovery::call("recovery.get", &json!({}), &mock.invocation()).unwrap()["record"].is_null());
    assert!(recovery::call("recovery.get", &json!({"path":"/project/a.atelier.json"}), &mock.invocation()).is_err());
    mock.open_editor("/project/a.atelier.json", "json", &drawing("scene-a"), &[]);
    assert!(recovery::call("recovery.get", &json!({}), &mock.invocation()).is_err());
    mock.set_project_root(Some("/project"));
    assert!(recovery::call("recovery.get", &json!({}), &mock.invocation()).unwrap()["record"].is_object());
}

#[test]
fn recovery_rejects_corrupt_oversized_or_ungranted_writes_without_destroying_data() {
    let mock = fixture();
    checkpoint(&mock, None, &drawing("scene-a")).unwrap();
    let key = mock.storage().keys().find(|key| key.starts_with("atelier/recovery-v1/")).unwrap().clone();
    let before = mock.storage()[&key].clone();
    assert!(checkpoint(&mock, Some(1), &"x".repeat(recovery::MAX_DRAFT + 1)).is_err());
    assert_eq!(mock.storage()[&key], before);
    host::storage::set(&key, "{broken").unwrap();
    assert!(recovery::call("recovery.get", &json!({}), &mock.invocation()).is_err());
    assert_eq!(mock.storage()[&key], "{broken");
    drop(mock);
    let mock = fixture().with_capabilities(&["project.read", "editor.read"]);
    assert!(matches!(checkpoint(&mock, None, &drawing("scene-a")), Err(Error::Denied(_))));
    assert!(mock.storage().is_empty());
}

#[test]
fn recovery_reply_is_correlated_and_home_cannot_read_document_checkpoint() {
    let mock = fixture();
    checkpoint(&mock, None, &drawing("scene-a")).unwrap();
    let reply = view(&mut Atelier, &mock, HOME, "recovery.get", json!({}));
    assert_eq!(reply["error"]["code"], "invalid");
    assert!(reply.get("result").is_none());
    let invalid = json!({"id":"r","clientId":"c","method":"recovery.get","params":{},"path":"/other"});
    assert!(Atelier.handle(DRAWING, ViewEvent::Message(invalid.to_string()), &mock.invocation()).is_err());
}

#[test]
fn mcp_discovers_then_routes_the_exact_frame_without_changing_editor() {
    let mock = fixture();
    mock.document_reply(Ok(json!([{"target":"frame-a","documentId":"generation-a","frameId":"frame-a","name":"a.atelier.json","version":4}]).to_string()));
    Atelier.call("scene_read", "{}", &mock.invocation()).unwrap();
    let first = mock.document_requests()[0].clone();
    assert_eq!(first.0, DRAWING);
    assert_eq!(first.1, None);
    assert_eq!(serde_json::from_str::<Value>(&first.2).unwrap(), json!({"method":"scene_read"}));
    mock.document_reply(Ok(json!({"elements":[],"base":{"generation":"generation-a","version":4}}).to_string()));
    Atelier.call("scene_read", r#"{"documentId":"frame-a","scope":{"kind":"document"}}"#, &mock.invocation()).unwrap();
    let second = mock.document_requests()[1].clone();
    assert_eq!(second.1.as_deref(), Some("frame-a"));
    let forwarded: Value = serde_json::from_str(&second.2).unwrap();
    assert_eq!(forwarded["method"], "scene_read");
    assert_eq!(forwarded["documentId"], "frame-a");
    assert_eq!(mock.editor_text(), drawing("scene-a"));
}

#[test]
fn mcp_proposal_and_apply_share_host_route_without_a_rust_scene_engine() {
    let mock = fixture();
    mock.document_reply(Ok(json!({"proposalId":"proposal-1","approved":false}).to_string()));
    Atelier.call("scene_propose", &proposal().to_string(), &mock.invocation()).unwrap();
    mock.document_reply(Ok(
        json!({"error":{"code":"proposal-not-approved","message":"Review the preview first"}}).to_string()
    ));
    let args = json!({"documentId":"target-a","proposalId":"proposal-1","base":{"generation":"generation-a","version":4},"idempotencyKey":"apply-1"});
    let error = Atelier.call("scene_apply", &args.to_string(), &mock.invocation()).unwrap_err();
    assert!(matches!(error, Error::Failed(message) if message.contains("proposal-not-approved")));
    assert_eq!(mock.editor_text(), drawing("scene-a"));
    assert!(mock.storage().is_empty());
    let forwarded: Value = serde_json::from_str(&mock.document_requests()[1].2).unwrap();
    assert_eq!(forwarded["idempotencyKey"], "apply-1");
    assert_eq!(forwarded["base"], args["base"]);
}

#[test]
fn malformed_tools_fail_before_any_host_request() {
    let mock = fixture();
    let mut invalid_cases = Vec::new();
    let mut bad = proposal();
    bad["operations"][0]["changes"]["script"] = json!("alert(1)");
    invalid_cases.push(bad);
    let mut bad = proposal();
    bad["operations"][0]["changes"]["fontFamily"] = json!(2);
    invalid_cases.push(bad);
    let mut bad = proposal();
    bad["operations"][0]["changes"]["strokeColor"] = json!("#12345");
    invalid_cases.push(bad);
    let mut bad = proposal();
    bad["base"]["version"] = json!(9007199254740992_u64);
    invalid_cases.push(bad);
    let mut bad = proposal();
    bad["scope"]["ids"] = json!(["shape-a", "shape-a"]);
    invalid_cases.push(bad);
    let mut bad = proposal();
    bad["operations"] = json!(vec![json!({"op":"delete","ids":["a"]}); 101]);
    invalid_cases.push(bad);
    let mut bad = proposal();
    bad["operations"][0]["changes"]["id"] = json!("replacement");
    invalid_cases.push(bad);
    let mut bad = proposal();
    bad["path"] = json!("/project/other.json");
    invalid_cases.push(bad);
    for bad in invalid_cases {
        assert!(Atelier.call("scene_propose", &bad.to_string(), &mock.invocation()).is_err(), "{bad}");
    }
    assert!(Atelier.call("scene_read", r#"{"scope":{"kind":"document"}}"#, &mock.invocation()).is_err());
    assert!(
        Atelier.call("scene_export", r#"{"documentId":"frame-a","format":"javascript"}"#, &mock.invocation()).is_err()
    );
    assert!(Atelier.call("scene_apply", "{}", &mock.invocation()).is_err());
    assert!(Atelier.call("execute", "{}", &mock.invocation()).is_err());
    assert!(mock.document_requests().is_empty());
}

#[test]
fn tool_cancellation_missing_target_grants_and_result_bounds_fail_closed() {
    let mock = fixture();
    mock.document_reply(Err(Error::Cancelled));
    assert_eq!(Atelier.call("scene_read", "{}", &mock.invocation()).unwrap_err(), Error::Cancelled);
    assert!(matches!(
        Atelier.call("scene_read", r#"{"documentId":"closed-frame"}"#, &mock.invocation()),
        Err(Error::NotFound(_))
    ));
    assert!(tools::response("true".into()).is_err());
    assert!(tools::response(" ".repeat(tools::MAX_TOOL + 1)).is_err());
    drop(mock);
    let mock = fixture().with_capabilities(&["editor.read", "project.read"]);
    assert!(matches!(Atelier.call("scene_read", "{}", &mock.invocation()), Err(Error::Denied(_))));
    assert!(mock.document_requests().is_empty());
}

#[test]
fn all_declared_operation_variants_have_typed_dispatch() {
    let _mock = MockHost::install();
    let operations = json!([
        {"op":"create","element":{"id":"new","type":"text","x":2,"text":"Hello","fontFamily":5}},
        {"op":"update","id":"a","changes":{"opacity":50,"textAlign":"center"}},
        {"op":"delete","ids":["a"]}, {"op":"connect","id":"edge","from":"a","to":"b"},
        {"op":"group","ids":["a","b"],"groupId":"group"},
        {"op":"align","ids":["a","b"],"axis":"x","edge":"end"},
        {"op":"distribute","ids":["a","b","c"],"axis":"y"},
        {"op":"reorder","ids":["a"],"position":"front"}
    ]);
    let mut request = proposal();
    request["operations"] = operations;
    assert!(tools::request("scene_propose", &request.to_string()).is_ok());
}

#[test]
fn catalogs_cover_the_same_native_strings_and_follow_host_locale() {
    let mock = MockHost::install();
    let en: serde_json::Map<String, Value> = serde_json::from_str(include_str!("../locales/en.json")).unwrap();
    let zh: serde_json::Map<String, Value> = serde_json::from_str(include_str!("../locales/zh.json")).unwrap();
    assert_eq!(en.keys().collect::<Vec<_>>(), zh.keys().collect::<Vec<_>>());
    mock.set_locale("zh-CN");
    assert_eq!(text("Open a project first"), "请先打开项目");
    mock.set_locale("de");
    assert_eq!(text("Open a project first"), "Open a project first");
}

#[test]
fn recovery_rejects_older_generation_version_or_another_frames_pending_draft() {
    let mock = fixture();
    let draft = drawing("scene-a");
    let params = json!({"documentId":"scene-a","baseHash":recovery::digest(draft.as_bytes()),"draftText":draft,
        "expectedRevision":0,"generation":"generation-a","version":5,"frameId":"frame-a","pending":true});
    recovery::call("recovery.checkpoint", &params, &mock.invocation()).unwrap();
    let mut replacement = params.clone();
    replacement["expectedRevision"] = json!(1);
    replacement["frameId"] = json!("frame-b");
    replacement["version"] = json!(6);
    assert_eq!(recovery::call("recovery.checkpoint", &replacement, &mock.invocation()).unwrap_err(), Error::Stale);
    replacement["frameId"] = json!("frame-a");
    replacement["version"] = json!(4);
    assert_eq!(recovery::call("recovery.checkpoint", &replacement, &mock.invocation()).unwrap_err(), Error::Stale);
    replacement["version"] = json!(6);
    replacement["generation"] = json!("new-session");
    assert_eq!(recovery::call("recovery.checkpoint", &replacement, &mock.invocation()).unwrap_err(), Error::Stale);
    replacement["generation"] = json!("generation-a");
    replacement["pending"] = json!(false);
    assert_eq!(recovery::call("recovery.checkpoint", &replacement, &mock.invocation()).unwrap()["revision"], 2);
    let record = recovery::call("recovery.get", &json!({}), &mock.invocation()).unwrap();
    assert_eq!(record["record"]["version"], 6);
    assert_eq!(record["record"]["pending"], false);
}

#[test]
fn frontend_result_and_error_envelopes_are_not_reported_as_tool_success() {
    let _mock = MockHost::install();
    assert_eq!(tools::response(r#"{"result":{"applied":true}}"#.into()).unwrap(), r#"{"applied":true}"#);
    assert_eq!(tools::response(r#"{"error":{"code":"stale","message":"Changed"}}"#.into()).unwrap_err(), Error::Stale);
    assert!(tools::response(r#"{"error":{"message":"missing code"}}"#.into()).is_err());
}

#[test]
fn maximum_document_recovery_round_trip_stays_within_existing_view_message_limit() {
    let mock = fixture();
    let mut document: Value = serde_json::from_str(&drawing("scene-a")).unwrap();
    document["provenance"] = json!(["\\".repeat(1_500_000)]);
    let draft = document.to_string();
    assert!(draft.len() < recovery::MAX_DRAFT);
    checkpoint(&mock, None, &draft).unwrap();
    let reply = view(&mut Atelier, &mock, DRAWING, "recovery.get", json!({}));
    assert_eq!(reply["result"]["record"]["draftText"], draft);
    assert!(mock.view_messages().last().unwrap().1.len() < MAX_VIEW_REQUEST);
}

#[test]
fn recovery_reservation_checks_displayed_record_before_any_document_mutation() {
    let mock = fixture();
    let draft = drawing("scene-a");
    checkpoint(&mock, None, &draft).unwrap();
    let mut reserved = json!({"documentId":"scene-a","baseHash":recovery::digest(b"changed disk"),"draftText":draft,
        "expectedRevision":1,"generation":"new-session","version":1,"frameId":"new-frame","pending":true});
    let mut bad = reserved.clone();
    bad["expectedRevision"] = json!(0);
    assert_eq!(recovery::call("recovery.reserve", &bad, &mock.invocation()).unwrap_err(), Error::Stale);
    bad = reserved.clone();
    bad["documentId"] = json!("different-scene");
    bad["draftText"] = json!(drawing("different-scene"));
    assert!(recovery::call("recovery.reserve", &bad, &mock.invocation()).is_err());
    bad = reserved.clone();
    bad["pending"] = json!(false);
    assert!(recovery::call("recovery.reserve", &bad, &mock.invocation()).is_err());
    bad = reserved.clone();
    bad["draftText"] = json!(drawing("scene-a").replace("\"revision\":0", "\"revision\":1"));
    assert!(recovery::call("recovery.reserve", &bad, &mock.invocation()).is_err());
    assert_eq!(
        recovery::call("recovery.get", &json!({}), &mock.invocation()).unwrap()["record"]["generation"],
        "generation-a"
    );
    assert_eq!(recovery::call("recovery.reserve", &reserved, &mock.invocation()).unwrap()["revision"], 2);
    assert_eq!(recovery::call("recovery.reserve", &reserved, &mock.invocation()).unwrap_err(), Error::Stale);
    // A failed document commit still leaves the exact original draft and disk baseline durable.
    let record = recovery::call("recovery.get", &json!({}), &mock.invocation()).unwrap()["record"].clone();
    assert_eq!(record["draftText"], draft);
    assert_eq!(record["baseHash"], recovery::digest(draft.as_bytes()));
    assert_eq!(record["pending"], true);
    assert_eq!(mock.editor_text(), drawing("scene-a"));
    // Only the reserving frame can finalize its successful host transaction.
    reserved["expectedRevision"] = json!(2);
    reserved["version"] = json!(2);
    reserved["pending"] = json!(false);
    bad = reserved.clone();
    bad["frameId"] = json!("other-frame");
    assert_eq!(recovery::call("recovery.checkpoint", &bad, &mock.invocation()).unwrap_err(), Error::Stale);
    assert_eq!(recovery::call("recovery.checkpoint", &reserved, &mock.invocation()).unwrap()["revision"], 3);
}

#[test]
fn save_barrier_distinguishes_new_same_version_drafts_from_delayed_writes() {
    let mock = fixture();
    let draft = drawing("scene-a");
    checkpoint(&mock, None, &draft).unwrap();
    let saved = recovery::call(
        "recovery.delete",
        &json!({"expectedRevision":1,"generation":"generation-a","version":4,"savedText":draft}),
        &mock.invocation(),
    )
    .unwrap();
    let token = saved["barrierToken"].as_u64().unwrap();
    let duplicate = recovery::call(
        "recovery.delete",
        &json!({"expectedRevision":2,"generation":"generation-a","version":4,"savedText":draft}),
        &mock.invocation(),
    )
    .unwrap();
    assert_eq!(duplicate["barrierToken"], token);
    let changed = draft.replace("\"revision\":0", "\"revision\":1");
    let mut params = json!({"documentId":"scene-a","baseHash":recovery::digest(draft.as_bytes()),"draftText":changed,
        "expectedRevision":3,"generation":"generation-a","version":4,"frameId":"frame-a","pending":true});
    assert_eq!(recovery::call("recovery.checkpoint", &params, &mock.invocation()).unwrap_err(), Error::Stale);
    params["barrierToken"] = json!(token);
    assert_eq!(recovery::call("recovery.checkpoint", &params, &mock.invocation()).unwrap()["revision"], 4);
    // A late save-clear that refreshed the current revision still cannot erase a fresh draft.
    let mut clear = json!({"expectedRevision":4,"generation":"generation-a","version":4,"savedText":draft});
    assert_eq!(recovery::call("recovery.delete", &clear, &mock.invocation()).unwrap_err(), Error::Stale);
    assert_eq!(recovery::call("recovery.get", &json!({}), &mock.invocation()).unwrap()["record"]["draftText"], changed);
    clear["reviewed"] = json!(true);
    let discarded = recovery::call("recovery.delete", &clear, &mock.invocation()).unwrap();
    assert_eq!(discarded["revision"], 5);
    params["expectedRevision"] = json!(5);
    assert_eq!(recovery::call("recovery.checkpoint", &params, &mock.invocation()).unwrap_err(), Error::Stale);
    // A no-op fresh gesture can be acknowledged and cleared at the unchanged host version.
    params["barrierToken"] = discarded["barrierToken"].clone();
    params["draftText"] = json!(draft);
    recovery::call("recovery.checkpoint", &params, &mock.invocation()).unwrap();
    clear["expectedRevision"] = json!(6);
    clear["reviewed"] = json!(false);
    assert!(recovery::call("recovery.delete", &clear, &mock.invocation()).is_ok());
}
