use super::*;
use openidea_plugin::{HttpResponse, mock::MockHost};
fn setup() -> MockHost {
    let m = MockHost::install().with_capabilities(&[
        "project.read",
        "storage",
        "secrets",
        "ide.commands",
        "net:brief.example.test",
    ]);
    m.set_project_root(Some("/qa"));
    m.set_setting("server", "\"https://brief.example.test\"");
    m.declare_secret("access-token");
    m
}
fn response(value: Value) -> std::result::Result<HttpResponse, Error> {
    Ok(HttpResponse { status: 200, headers: vec![], body: value.to_string().into_bytes() })
}
fn draft() -> Value {
    json!({"kind":"draft","projectKey":"TEST","issueType":{"id":"10001","name":"Task"},"draft":{"title":"Prepared title","description":"Prepared description","priority":"Medium"}})
}
fn start(m: &MockHost) -> String {
    let result = conversation::start(
        &json!({"root":"/qa","id":"brief","text":"@Brief preserve this idea","requestId":"one"}),
        &m.invocation(),
    )
    .unwrap();
    assert_eq!(result["accepted"], true);
    assert_eq!(result["conversation"]["providerId"], "coldwave.brief.draft");
    result["conversation"]["id"].as_str().unwrap().into()
}
fn load(m: &MockHost, id: &str) -> Value {
    conversation::command(&json!({"root":"/qa","conversationId":id,"operation":"open"}), &m.invocation()).unwrap()
}
fn mutate(m: &MockHost, id: &str, operation: &str, values: Value) -> Result<Value> {
    let s = load(m, id);
    let mut p = json!({"root":"/qa","conversationId":id,"operation":operation,"baseRevision":s["revision"],"requestId":format!("req-{}",s["revision"])});
    p.as_object_mut().unwrap().extend(values.as_object().unwrap().clone());
    conversation::command(&p, &m.invocation())
}
fn send(m: &MockHost, id: &str, text: &str) -> Value {
    mutate(m, id, "send", json!({"text":text})).unwrap()
}
fn review(m: &MockHost, id: &str, action: Option<&str>, values: Value) -> Result<Value> {
    let s = load(m, id);
    let mut p = json!({"review":{"cardId":s["review"]["id"],"revision":s["revision"],"action":action,"values":values}});
    if action.is_some() {
        p["confirmed"] = json!(true);
    }
    mutate(m, id, "review", p)
}
fn to_draft(m: &MockHost) -> String {
    m.on_fetch(|r| {
        if r.url.ends_with("/projects") {
            response(json!({"projects":[{"key":"TEST","name":"Test"}]}))
        } else {
            response(draft())
        }
    });
    let id = start(m);
    let s = send(m, &id, "TEST");
    assert_eq!(s["review"]["id"], "draft");
    id
}
fn verified_draft(m: &MockHost) -> String {
    let id = to_draft(m);
    m.on_fetch(|r| {
        assert!(r.url.ends_with("/api/auth/me"));
        response(json!({"name":"QA User","email":"qa@example.test","jiraUsername":"qa"}))
    });
    let checked = review(m, &id, Some("connect"), json!({})).unwrap();
    assert!(checked.get("error").is_none());
    id
}

#[test]
fn anonymous_start_preserves_prompt_and_network_error_with_manual_project_and_retry() {
    let m = setup();
    m.on_fetch(|r| {
        assert!(!r.headers.iter().any(|(key, _)| key == "Authorization"));
        Err(Error::Failed("private DNS".into()))
    });
    let id = start(&m);
    let s = load(&m, &id);
    assert_eq!(s["entries"][0]["text"], "@Brief preserve this idea");
    assert_eq!(s["status"], "failed");
    assert_eq!(s["canSend"], true);
    assert!(s["error"].as_str().unwrap().contains("network"));
    assert_eq!(s["review"]["actions"].as_array().unwrap().len(), 2);
    assert_eq!(s["review"]["actions"][1]["id"], "connect");
    assert_eq!(s["review"]["actions"][0]["id"], "retry");
    assert!(m.revealed_views().is_empty());
    let before = m.requests().len();
    assert_eq!(start(&m), id);
    assert_eq!(m.requests().len(), before);
    m.on_fetch(|_| response(draft()));
    assert_eq!(send(&m, &id, "TEST")["review"]["id"], "draft");
}
#[test]
fn live_sized_554_project_catalog_is_bounded_and_manual_selection_reaches_preview() {
    let m = setup();
    m.on_fetch(|_|response(json!({"projects":(0..554).map(|i|json!({"key":format!("P{i}"),"name":format!("Project{i}")})).collect::<Vec<_>>()})));
    let id = start(&m);
    let s = load(&m, &id);
    assert_eq!(s["entries"][2]["questions"][0]["options"].as_array().unwrap().len(), 20);
    m.on_fetch(|r| {
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert_eq!(p["projectKey"], "P553");
        let mut d = draft();
        d["projectKey"] = json!("P553");
        response(d)
    });
    assert_eq!(send(&m, &id, "P553")["review"]["fields"][0]["value"], "P553");
}
#[test]
fn question_answers_are_persisted_and_only_correct_permission_can_advance() {
    let m = setup();
    m.on_fetch(|r| if r.url.ends_with("/projects") {response(json!({"projects":[]}))} else {response(json!({"kind":"questions","projectKey":"TEST","stage":"source","questions":[{"question":"Who uses it?","options":[{"label":"Team","private":"discard"}]}]}))});
    let id = start(&m);
    let s = send(&m, &id, "TEST");
    let q = s["entries"].as_array().unwrap().last().unwrap();
    let permission = q["id"].clone();
    assert!(q["questions"][0]["options"][0].get("private").is_none());
    let before = m.requests().len();
    assert_eq!(
        mutate(&m, &id, "respond", json!({"permission":999,"option":"{\"q0\":[\"Team\"]}"})).unwrap_err().code,
        "stale_review"
    );
    assert_eq!(m.requests().len(), before);
    m.on_fetch(|r| {
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert_eq!(p["clarifications"], json!([{"question":"Who uses it?","answer":"Team","stage":"source"}]));
        assert_eq!(p["askedStages"], json!(["source"]));
        response(draft())
    });
    let result = mutate(&m, &id, "respond", json!({"permission":permission,"option":"{\"q0\":[\"Team\"]}"})).unwrap();
    assert_eq!(result["review"]["id"], "draft");
    assert_eq!(
        result["entries"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| e["type"] == "permission" && e["chosen"].is_null())
            .count(),
        0
    );
}
#[test]
fn draft_edits_persist_without_network_and_refinement_is_never_creation() {
    let m = setup();
    let id = to_draft(&m);
    let before = m.requests().len();
    review(&m, &id, None, json!({"title":"Edited title","description":"Edited details","priority":"High"})).unwrap();
    assert_eq!(m.requests().len(), before);
    assert_eq!(load(&m, &id)["review"]["fields"][2]["value"], "Edited title");
    m.on_fetch(|r| {
        assert!(r.url.ends_with("/refine"));
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert_eq!(p["draft"]["title"], "Edited title");
        assert_eq!(p["comment"], "create this ticket now");
        response(draft())
    });
    let s = send(&m, &id, "create this ticket now");
    assert_eq!(s["review"]["status"], "Not created");
    assert_eq!(s["review"]["actions"][0]["disabled"], true);
}
#[test]
fn stale_duplicate_and_cross_project_mutations_cannot_repeat_calls() {
    let m = setup();
    let id = to_draft(&m);
    let s = load(&m, &id);
    let p = json!({"root":"/qa","conversationId":id,"operation":"send","baseRevision":s["revision"],"requestId":"repeat","text":"refine"});
    let a = conversation::command(&p, &m.invocation()).unwrap();
    let before = m.requests().len();
    assert_eq!(conversation::command(&p, &m.invocation()).unwrap(), a);
    let mut stale = p.clone();
    stale["requestId"] = json!("different");
    assert_eq!(conversation::command(&stale, &m.invocation()).unwrap_err().code, "stale_review");
    stale = p.clone();
    stale["text"] = json!("different");
    assert!(conversation::command(&stale, &m.invocation()).is_err());
    m.set_project_root(Some("/other"));
    assert_eq!(conversation::command(&p, &m.invocation()).unwrap_err().code, "project_changed");
    assert_eq!(m.requests().len(), before);
}
#[test]
fn create_requires_current_card_and_explicit_confirmation_and_uses_reviewed_values() {
    let m = setup();
    m.set_secret("access-token", "token");
    let id = verified_draft(&m);
    let s = load(&m, &id);
    let before = m.requests().len();
    let p = json!({"review":{"cardId":"draft","revision":s["revision"],"action":"create","values":{}}});
    assert!(mutate(&m, &id, "review", p).is_err());
    assert!(review(&m, &id, Some("create"), json!({"projectKey":"OTHER"})).is_err());
    assert_eq!(m.requests().len(), before);
    m.on_fetch(|r| {
        assert!(r.url.ends_with("/api/tickets/"));
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert_eq!(p["title"], "Final reviewed title");
        response(json!({"key":"TEST-1","url":"https://jira.example/TEST-1"}))
    });
    let s = review(&m, &id, Some("create"), json!({"title":"Final reviewed title"})).unwrap();
    assert_eq!(s["review"]["id"], "continue");
    assert_eq!(s["canSend"], false);
    assert!(review(&m, &id, Some("create"), json!({})).is_err());
}
#[test]
fn uncertain_create_blocks_edits_refinement_and_duplicate_write_after_reload() {
    let m = setup();
    m.set_secret("access-token", "token");
    let id = verified_draft(&m);
    m.on_fetch(|_| Err(Error::Failed("write timeout".into())));
    let s = review(&m, &id, Some("create"), json!({})).unwrap();
    assert_eq!(s["canSend"], false);
    assert_eq!(s["review"]["status"], "Outcome unknown — check Brief");
    assert_eq!(load(&m, &id)["review"]["status"], "Outcome unknown — check Brief");
    let localized = conversation::command(
        &json!({"root":"/qa","conversationId":id,"operation":"open","locale":"zh"}),
        &m.invocation(),
    )
    .unwrap();
    assert_eq!(localized["review"]["status"], "结果未知，请在 Brief 中确认");
    assert_eq!(s["review"]["actions"][0]["disabled"], true);
    assert!(!s["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "connect"));
    assert_eq!(review(&m, &id, Some("connect"), json!({})).unwrap_err().code, "uncertain_write");
    let before = m.requests().len();
    assert_eq!(review(&m, &id, None, json!({"title":"Changed"})).unwrap_err().code, "uncertain_write");
    assert_eq!(mutate(&m, &id, "send", json!({"text":"try again"})).unwrap_err().code, "uncertain_write");
    assert_eq!(review(&m, &id, Some("create"), json!({})).unwrap_err().code, "uncertain_write");
    assert_eq!(m.requests().len(), before);
    assert_eq!(load(&m, &id)["review"]["fields"][2]["value"], "Prepared title");
}
#[test]
fn failed_refinement_and_a_missing_token_preserve_draft_and_read_retry() {
    let m = setup();
    let id = to_draft(&m);
    m.on_fetch(|_| Err(Error::Failed("network".into())));
    let s = send(&m, &id, "Make it clearer");
    let users = s["entries"].as_array().unwrap().iter().filter(|entry| entry["type"] == "user").count();
    review(&m, &id, None, json!({"title":"Retain edit"})).unwrap();
    assert!(load(&m, &id)["error"].is_string());
    m.on_fetch(|_| panic!("A missing token must not contact Brief"));
    let sign_in = review(&m, &id, Some("connect"), json!({})).unwrap();
    assert!(sign_in["error"].as_str().unwrap().contains("Add a Brief access token in Settings"));
    assert!(m.opened_urls().is_empty());
    assert!(!host::secret_is_set("access-token"));
    assert_eq!(sign_in["review"]["fields"][2]["value"], "Retain edit");
    assert!(load(&m, &id)["error"].is_string());
    m.on_fetch(|r| {
        assert!(r.url.ends_with("/refine"));
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert_eq!(p["comment"], "Make it clearer");
        assert_eq!(p["draft"]["title"], "Retain edit");
        response(draft())
    });
    let s = review(&m, &id, Some("retry"), json!({})).unwrap();
    assert!(s.get("error").is_none());
    assert_eq!(s["entries"].as_array().unwrap().iter().filter(|entry| entry["type"] == "user").count(), users);
    assert!(!s["entries"].as_array().unwrap().iter().any(|entry| entry["type"] == "error"));
}
#[test]
fn repository_choice_and_fresh_linked_identity_precede_explicit_handoff() {
    let m = setup();
    m.set_secret("access-token", "token");
    let id = verified_draft(&m);
    m.on_fetch(|_| response(json!({"key":"TEST-1","url":"https://jira.example/TEST-1"})));
    review(&m, &id, Some("create"), json!({})).unwrap();
    m.on_fetch(|r| {
        if r.url.ends_with("/me") {
            response(json!({"name":"QA","email":"qa@example.test","jiraUsername":"qa"}))
        } else {
            response(json!({"repositories":["https://git.example/a","https://git.example/b"]}))
        }
    });
    let s = review(&m, &id, Some("repositories"), json!({})).unwrap();
    let permission = s["entries"].as_array().unwrap().last().unwrap()["id"].clone();
    assert_eq!(s["questionPolicy"][permission.to_string()]["custom"], json!([false]));
    assert!(
        mutate(
            &m,
            &id,
            "respond",
            json!({"permission":permission,"option":"{\"repositories\":[\"https://evil.example/other\"]}"})
        )
        .is_err()
    );
    mutate(
        &m,
        &id,
        "respond",
        json!({"permission":permission,"option":"{\"repositories\":[\"https://git.example/a\"]}"}),
    )
    .unwrap();
    m.on_fetch(|r| {
        if r.url.ends_with("/me") {
            response(json!({"name":"QA","email":"qa@example.test","jiraUsername":"qa"}))
        } else {
            let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
            assert_eq!(p["action"], "Plan");
            assert_eq!(p["repositories"], json!(["https://git.example/a"]));
            response(json!({"issueKey":"TEST-1","action":"Plan","url":"https://agent.example/run"}))
        }
    });
    let before = m.requests().len();
    let s = review(&m, &id, Some("plan"), json!({})).unwrap();
    assert_eq!(m.requests().len(), before + 2);
    assert_eq!(s["status"], "completed");
    assert!(s.get("review").is_none());
}
#[test]
fn opening_without_request_is_local_and_recovers_legacy_draft_without_deleting_it() {
    let m = setup();
    m.on_fetch(|_| panic!("Opening must be local"));
    let legacy = json!({"idea":"Original idea","project":"TEST","preview":draft()});
    save(&format!("state:{}", digest("/qa")), &legacy).unwrap();
    m.on_command("agents.openConversation", |arg| {
        let target: Value = serde_json::from_str(arg.unwrap()).unwrap();
        assert_eq!(target["providerId"], "coldwave.brief.draft");
        assert_eq!(target["root"], "/qa");
        Ok(None)
    });
    let result = conversation::open(&m.invocation(), &json!({})).unwrap();
    let id = result["conversation"]["id"].as_str().unwrap();
    let s = load(&m, id);
    assert_eq!(s["review"]["fields"][2]["value"], "Prepared title");
    assert_eq!(read(&format!("state:{}", digest("/qa"))).unwrap(), legacy);
    assert_eq!(conversation::open(&m.invocation(), &json!({})).unwrap(), result);
    assert!(m.revealed_views().is_empty());
}
#[test]
fn opening_empty_chat_then_sending_uses_the_native_journey() {
    let m = setup();
    m.on_fetch(|_| panic!("Opening must be local"));
    m.on_command("agents.openConversation", |_| Ok(None));
    let opened = conversation::open(&m.invocation(), &json!({})).unwrap();
    let id = opened["conversation"]["id"].as_str().unwrap();
    assert_eq!(load(&m, id)["canSend"], true);
    m.on_fetch(|_| response(json!({"projects":[]})));
    let s = send(&m, id, "Prepare a useful task");
    assert_eq!(s["title"], "Prepare a useful task");
    assert_eq!(s["entries"].as_array().unwrap().last().unwrap()["type"], "permission");
}
#[test]
fn chinese_snapshot_translates_controls_but_preserves_user_and_draft_text() {
    let m = setup();
    let id = to_draft(&m);
    let s = conversation::command(
        &json!({"root":"/qa","conversationId":id,"operation":"reload","locale":"zh-CN"}),
        &m.invocation(),
    )
    .unwrap();
    assert_eq!(s["review"]["title"], "工单草稿");
    assert_eq!(s["review"]["fields"][2]["label"], "标题");
    assert_eq!(s["review"]["fields"][2]["value"], "Prepared title");
    assert_eq!(s["entries"][0]["text"], "@Brief preserve this idea");
}
#[test]
fn oversized_wrong_project_and_unknown_draft_fields_do_not_replace_review() {
    let m = setup();
    let id = to_draft(&m);
    assert!(review(&m, &id, None, json!({"groom":true})).is_err());
    m.on_fetch(|_| {
        let mut d = draft();
        d["projectKey"] = json!("OTHER");
        response(d)
    });
    let s = send(&m, &id, "refine");
    assert_eq!(s["review"]["fields"][0]["value"], "TEST");
    assert!(s["error"].is_string());
    assert!(mutate(&m, &id, "send", json!({"text":"x".repeat(40001)})).is_err());
}
#[test]
fn interrupted_write_remains_blocked_but_interrupted_read_can_retry() {
    let m = setup();
    let id = to_draft(&m);
    let key = format!("conversation:{}:{id}", digest("/qa"));
    let mut stored = read(&key).unwrap();
    stored["pending"] = json!("create");
    save(&key, &stored).unwrap();
    assert_eq!(load(&m, &id)["canSend"], false);
    let before = m.requests().len();
    assert!(review(&m, &id, None, json!({})).is_err());
    assert_eq!(m.requests().len(), before);
    stored["pending"] = json!("refine");
    stored["retry"] = json!({"action":"refine","text":"Recovery"});
    save(&key, &stored).unwrap();
    m.on_fetch(|r| {
        assert!(r.url.ends_with("/refine"));
        response(draft())
    });
    let s = review(&m, &id, Some("retry"), json!({})).unwrap();
    assert!(s.get("error").is_none());
    assert_eq!(read(&key).unwrap()["pending"], Value::Null);
}
#[test]
fn legacy_seed_command_enters_native_conversation_and_never_reveals_the_removed_view() {
    let m = setup();
    m.on_fetch(|_| response(json!({"projects":[]})));
    m.on_command("agents.openConversation", |arg| {
        let target: Value = serde_json::from_str(arg.unwrap()).unwrap();
        assert_eq!(target["providerId"], "coldwave.brief.draft");
        Ok(None)
    });
    let payload = json!({"id":"brief","root":"/qa","text":"Preserve legacy request","requestId":"legacy"});
    let result = Brief.run_command("draft.seed", &m.invocation(), Some(&payload.to_string())).unwrap().unwrap();
    assert_eq!(serde_json::from_str::<Value>(&result).unwrap()["accepted"], true);
    assert!(m.revealed_views().is_empty());
    assert!(m.view_messages().is_empty());
    m.set_project_root(Some("/other"));
    assert!(Brief.run_command("draft.seed", &m.invocation(), Some(&payload.to_string())).is_err());
}
#[test]
fn additional_jira_fields_are_visible_and_cannot_be_silently_changed() {
    let m = setup();
    m.on_fetch(|r| {
        if r.url.ends_with("/projects") {
            response(json!({"projects":[]}))
        } else {
            let mut d = draft();
            d["draft"]["requiredFields"] = json!({"component":"Checkout"});
            response(d)
        }
    });
    let id = start(&m);
    let s = send(&m, &id, "TEST");
    let field = s["review"]["fields"].as_array().unwrap().last().unwrap();
    assert_eq!(field["id"], "requiredFields");
    assert_eq!(field["readOnly"], true);
    assert!(field["value"].as_str().unwrap().contains("Checkout"));
    assert!(review(&m, &id, None, json!({"requiredFields":"{}"})).is_err());
    review(&m, &id, None, json!({"requiredFields":field["value"]})).unwrap();
}
#[test]
fn refined_unicode_context_respects_service_byte_limit() {
    let m = setup();
    let id = to_draft(&m);
    let key = format!("conversation:{}:{id}", digest("/qa"));
    let mut state = read(&key).unwrap();
    state["context"] = json!("文".repeat(15000));
    save(&key, &state).unwrap();
    m.on_fetch(|r| {
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert!(p["summary"].as_str().unwrap().len() <= 40000);
        response(draft())
    });
    assert!(send(&m, &id, "补充验收标准").get("error").is_none());
}
#[test]
fn storage_failure_before_network_keeps_the_composer_request_unaccepted() {
    let m = MockHost::install().with_capabilities(&["project.read", "secrets"]);
    m.set_project_root(Some("/qa"));
    m.on_fetch(|_| panic!("No request without durable storage"));
    assert_eq!(
        conversation::start(
            &json!({"root":"/qa","id":"brief","text":"Keep this draft","requestId":"blocked"}),
            &m.invocation()
        )
        .unwrap_err()
        .code,
        "storage"
    );
}
#[test]
fn legacy_idea_without_preview_is_recovered_before_project_selection() {
    let m = setup();
    save(&format!("state:{}", digest("/qa")), &json!({"idea":"Keep my old idea","project":"TEST"})).unwrap();
    m.on_command("agents.openConversation", |_| Ok(None));
    m.on_fetch(|_| panic!("Open is local"));
    let result = conversation::open(&m.invocation(), &json!({})).unwrap();
    let id = result["conversation"]["id"].as_str().unwrap();
    m.on_fetch(|r| {
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert_eq!(p["context"], "Keep my old idea");
        response(draft())
    });
    assert_eq!(send(&m, id, "TEST")["review"]["id"], "draft");
}
#[test]
fn larger_catalog_is_preserved_within_storage_bound_without_rejecting_discovery() {
    let m = setup();
    m.on_fetch(|_|response(json!({"projects":(0..1200).map(|i|json!({"key":format!("PROJECT{i}"),"name":format!("{} {i}","Project name ".repeat(12))})).collect::<Vec<_>>()})));
    let id = start(&m);
    let s = load(&m, &id);
    assert!(s.get("error").is_none());
    assert_eq!(s["entries"][2]["questions"][0]["options"].as_array().unwrap().len(), 20);
    let stored = read(&format!("conversation:{}:{id}", digest("/qa"))).unwrap();
    assert!(stored["projects"].to_string().len() < 100 * 1024);
    m.on_fetch(|r| {
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert_eq!(p["projectKey"], "PROJECT1199");
        let mut d = draft();
        d["projectKey"] = json!("PROJECT1199");
        response(d)
    });
    assert!(send(&m, &id, "PROJECT1199").get("error").is_none());
}
#[test]
fn malformed_project_list_reports_project_discovery_error_not_draft_error() {
    let m = setup();
    m.on_fetch(|_| response(json!({"projects":"unexpected"})));
    let s = load(&m, &start(&m));
    let error = s["error"].as_str().unwrap();
    assert!(error.contains("project list"));
    assert!(!error.contains("incomplete draft"));
    assert_eq!(s["canSend"], true);
}

#[test]
fn failed_preview_can_change_project_without_writing_or_losing_the_request() {
    let m = setup();
    m.on_fetch(|r| {
        if r.url.ends_with("/projects") {
            response(json!({"projects":[{"key":"TEST","name":"Test"}]}))
        } else {
            Ok(HttpResponse { status: 404, headers: vec![], body: b"{}".to_vec() })
        }
    });
    let id = start(&m);
    let failed = send(&m, &id, "HEDE");
    assert!(failed["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "change_project"));
    assert!(failed["error"].as_str().unwrap().contains("available project list"));
    assert!(!failed["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "retry"));
    m.on_fetch(|r| {
        assert!(r.url.ends_with("/projects"));
        assert!(r.body.is_none());
        response(json!({"projects":[{"key":"TEST","name":"Test"}]}))
    });
    let before = m.requests().len();
    let picker = review(&m, &id, Some("change_project"), json!({})).unwrap();
    assert_eq!(m.requests().len(), before + 1);
    assert!(picker.get("error").is_none());
    assert!(!picker["entries"].as_array().unwrap().iter().any(|entry| entry["type"] == "error"));
    assert_eq!(load(&m, &id), picker, "reopening must not resurrect a superseded failure");
    let question = picker["entries"].as_array().unwrap().last().unwrap();
    assert_eq!(question["title"], "Choose a Jira project");
    let stored = read(&format!("conversation:{}:{id}", digest("/qa"))).unwrap();
    assert!(
        stored["entries"].as_array().unwrap().iter().any(|entry| entry["type"] == "error"),
        "raw history retains failure evidence"
    );
    assert_eq!(stored["context"], "preserve this idea");
    assert_eq!(stored["original"], "@Brief preserve this idea");
    m.on_fetch(|r| {
        assert!(r.url.ends_with("/preview"));
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert_eq!(p["projectKey"], "TEST");
        assert_eq!(p["context"], "preserve this idea");
        response(draft())
    });
    let result =
        mutate(&m, &id, "respond", json!({"permission":question["id"],"option":"{\"project\":[\"TEST · Test\"]}"}))
            .unwrap();
    assert_eq!(result["review"]["id"], "draft");
    assert!(result.get("error").is_none());
    assert_eq!(load(&m, &id), result);
    assert!(!m.requests().iter().any(|r| r.url.ends_with("/api/tickets/")));
}
#[test]
fn change_project_survives_catalog_failure_and_clears_old_project_clarifications() {
    let m = setup();
    m.on_fetch(|_| response(json!({"projects":[]})));
    let id = start(&m);
    m.on_fetch(|_| response(json!({"kind":"questions","projectKey":"TEST","stage":"source","questions":[{"question":"Who uses it?","options":[]}]})));
    send(&m, &id, "TEST");
    m.on_fetch(|_| Err(Error::Failed("network".into())));
    send(&m, &id, "The team");
    let changed = review(&m, &id, Some("change_project"), json!({})).unwrap();
    assert_eq!(changed["canSend"], true);
    assert_eq!(changed["entries"].as_array().unwrap().last().unwrap()["title"], "Choose a Jira project");
    m.on_fetch(|r| {
        assert!(r.url.ends_with("/preview"));
        let p: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
        assert_eq!(p["projectKey"], "OTHER");
        assert!(p.get("clarifications").is_none());
        assert!(p.get("askedStages").is_none());
        let mut value = draft();
        value["projectKey"] = json!("OTHER");
        response(value)
    });
    assert_eq!(send(&m, &id, "OTHER")["review"]["id"], "draft");
}
#[test]
fn truncated_catalog_does_not_claim_manual_project_is_unknown() {
    let m = setup();
    m.on_fetch(|_| response(json!({"projects":(0..1200).map(|i|json!({"key":format!("PROJECT{i}"),"name":format!("{} {i}","Project name ".repeat(12))})).collect::<Vec<_>>()})));
    let id = start(&m);
    m.on_fetch(|_| Ok(HttpResponse { status: 404, headers: vec![], body: b"{}".to_vec() }));
    let failed = send(&m, &id, "PROJECT1199");
    assert!(!failed["error"].as_str().unwrap().contains("available project list"));
    assert!(failed["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "retry"));
    assert!(failed["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "change_project"));
}

#[test]
fn large_repository_catalog_pages_locally_and_preserves_reviewed_selections() {
    let m = setup();
    m.set_secret("access-token", "token");
    let id = verified_draft(&m);
    m.on_fetch(|_| response(json!({"key":"TEST-1","url":"https://jira.example/TEST-1"})));
    review(&m, &id, Some("create"), json!({})).unwrap();
    m.on_fetch(|r| {
        if r.url.ends_with("/me") {
            response(json!({"name":"QA","email":"qa@example.test","jiraUsername":"qa"}))
        } else {
            response(
                json!({"repositories":(0..55).map(|i| format!("https://git.example/repo-{i}")).collect::<Vec<_>>()}),
            )
        }
    });
    let s = review(&m, &id, Some("repositories"), json!({})).unwrap();
    assert!(s.get("error").is_none(), "valid discovery must not inherit the 50-selection limit");
    let question = s["entries"].as_array().unwrap().last().unwrap();
    assert_eq!(question["questions"][0]["options"].as_array().unwrap().len(), 20);
    let permission = question["id"].clone();
    assert!(mutate(&m, &id, "respond", json!({"permission":permission,"option":json!({"repositories":["https://git.example/repo-54"]}).to_string()})).is_err());
    mutate(
        &m,
        &id,
        "respond",
        json!({"permission":permission,"option":json!({"repositories":["https://git.example/repo-0"]}).to_string()}),
    )
    .unwrap();
    let calls = m.requests().len();
    let s = review(&m, &id, Some("next_repositories"), json!({})).unwrap();
    assert!(s["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "plan" && a["disabled"] == true));
    let s = review(&m, &id, Some("next_repositories"), json!({})).unwrap();
    let question = s["entries"].as_array().unwrap().last().unwrap();
    assert_eq!(question["questions"][0]["options"].as_array().unwrap().len(), 15);
    assert_eq!(question["questions"][0]["options"][14]["label"], "https://git.example/repo-54");
    let permission = question["id"].clone();
    let s = mutate(
        &m,
        &id,
        "respond",
        json!({"permission":permission,"option":json!({"repositories":["https://git.example/repo-54"]}).to_string()}),
    )
    .unwrap();
    assert_eq!(m.requests().len(), calls, "paging and selection must never call the service");
    assert!(
        s["review"]["fields"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["id"] == "repositories"
                && f["value"] == "https://git.example/repo-0\nhttps://git.example/repo-54")
    );
    assert_eq!(load(&m, &id)["review"], s["review"]);
    let s = review(&m, &id, Some("previous_repositories"), json!({})).unwrap();
    assert!(
        s["review"]["actions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["id"] == "finish_repositories" && a["disabled"] == false)
    );
    let s = review(&m, &id, Some("finish_repositories"), json!({})).unwrap();
    assert!(s["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "plan" && a["disabled"] == false));
    m.on_fetch(|r| {
        if r.url.ends_with("/me") {
            response(json!({"name":"QA","email":"qa@example.test","jiraUsername":"qa"}))
        } else {
            let body: Value = serde_json::from_slice(r.body.as_ref().unwrap()).unwrap();
            assert_eq!(body["repositories"], json!(["https://git.example/repo-0", "https://git.example/repo-54"]));
            response(json!({"issueKey":"TEST-1","action":"Plan","url":"https://jira.example/TEST-1"}))
        }
    });
    assert_eq!(review(&m, &id, Some("plan"), json!({})).unwrap()["status"], "completed");
}

fn ticket_with_repositories(m: &MockHost, repositories: Vec<String>) -> String {
    m.set_secret("access-token", "token");
    let id = verified_draft(m);
    m.on_fetch(|_| response(json!({"key":"TEST-1","url":"https://jira.example/TEST-1"})));
    review(m, &id, Some("create"), json!({})).unwrap();
    m.on_fetch(move |r| {
        if r.url.ends_with("/me") {
            response(json!({"name":"QA","email":"qa@example.test","jiraUsername":"qa"}))
        } else {
            response(json!({"repositories":repositories}))
        }
    });
    review(m, &id, Some("repositories"), json!({})).unwrap();
    id
}
fn select_repositories(m: &MockHost, id: &str, indices: std::ops::Range<usize>) -> Result<Value> {
    let s = load(m, id);
    let permission = s["entries"].as_array().unwrap().last().unwrap()["id"].clone();
    mutate(
        m,
        id,
        "respond",
        json!({"permission":permission,"option":json!({"repositories":indices.map(|i|format!("https://git.example/repo-{i}")).collect::<Vec<_>>()}).to_string()}),
    )
}
#[test]
fn paged_repository_selection_enforces_service_limit_without_losing_saved_choices() {
    let m = setup();
    let id = ticket_with_repositories(&m, (0..55).map(|i| format!("https://git.example/repo-{i}")).collect());
    select_repositories(&m, &id, 0..20).unwrap();
    review(&m, &id, Some("next_repositories"), json!({})).unwrap();
    select_repositories(&m, &id, 20..40).unwrap();
    review(&m, &id, Some("next_repositories"), json!({})).unwrap();
    let before = load(&m, &id);
    let calls = m.requests().len();
    let error = select_repositories(&m, &id, 40..51).unwrap_err();
    assert!(error.message.contains("at most 50"));
    assert_eq!(load(&m, &id), before);
    let s = select_repositories(&m, &id, 40..50).unwrap();
    let repositories =
        s["review"]["fields"].as_array().unwrap().iter().find(|f| f["id"] == "repositories").unwrap()["value"]
            .as_str()
            .unwrap();
    assert_eq!(repositories.lines().count(), 50);
    assert_eq!(m.requests().len(), calls);
    review(&m, &id, Some("previous_repositories"), json!({})).unwrap();
    let s = select_repositories(&m, &id, 20..21).unwrap();
    let repositories =
        s["review"]["fields"].as_array().unwrap().iter().find(|f| f["id"] == "repositories").unwrap()["value"]
            .as_str()
            .unwrap();
    assert_eq!(repositories.lines().count(), 50, "reselection must not duplicate a repository");
}
#[test]
fn malformed_and_oversized_repository_catalogs_preserve_ticket_and_offer_read_only_retry() {
    for repositories in [
        vec!["http://git.example/insecure".to_owned()],
        vec!["https://git.example/".to_owned() + "a"; 2049],
        (0..100).map(|i| format!("https://git.example/{i}/{}", "a".repeat(1024))).collect(),
    ] {
        let m = setup();
        let id = ticket_with_repositories(&m, repositories);
        let s = load(&m, &id);
        assert!(s["error"].as_str().unwrap().contains("repository list"));
        assert!(
            s["review"]["fields"].as_array().unwrap().iter().any(|f| f["id"] == "issueKey" && f["value"] == "TEST-1")
        );
        assert!(
            s["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "retry" && a["disabled"] == false)
        );
        assert!(!s["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "plan"));
        assert!(!m.requests().iter().any(|r| r.url.ends_with("/agent")));
    }
}
#[test]
fn repository_pages_have_localized_controls_and_disabled_boundary_actions() {
    let m = setup();
    let id = ticket_with_repositories(&m, (0..21).map(|i| format!("https://git.example/repo-{i}")).collect());
    let s = conversation::command(
        &json!({"root":"/qa","conversationId":id,"operation":"open","locale":"zh"}),
        &m.invocation(),
    )
    .unwrap();
    assert!(
        s["review"]["actions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["id"] == "previous_repositories" && a["disabled"] == true)
    );
    assert!(
        s["review"]["actions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["id"] == "next_repositories" && a["label"] == "下一页代码仓库")
    );
    assert!(review(&m, &id, Some("previous_repositories"), json!({})).is_err());
    let s = review(&m, &id, Some("next_repositories"), json!({})).unwrap();
    assert!(
        s["review"]["actions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| a["id"] == "next_repositories" && a["disabled"] == true)
    );
    assert!(review(&m, &id, Some("next_repositories"), json!({})).is_err());
}

#[test]
fn restored_recovered_question_omits_old_errors_without_rewriting_history() {
    let m = setup();
    m.on_fetch(|_| response(json!({"projects":[{"key":"TEST","name":"Test"}]})));
    let id = start(&m);
    let key = format!("conversation:{}:{id}", digest("/qa"));
    let mut stored = read(&key).unwrap();
    let entries = stored["entries"].as_array_mut().unwrap();
    entries.insert(
        2,
        json!({"type":"error","message":"Could not reach Brief. Check your network or VPN connection and try again."}),
    );
    entries.insert(
        3,
        json!({"type":"error","message":"Brief could not complete this request. Your draft is preserved; try again."}),
    );
    save(&key, &stored).unwrap();
    m.on_fetch(|_| panic!("Read-only restored snapshot must not retry the service"));
    let restored = load(&m, &id);
    assert_eq!(restored["status"], "waiting");
    assert!(restored.get("error").is_none());
    assert!(!restored["entries"].as_array().unwrap().iter().any(|entry| entry["type"] == "error"));
    assert_eq!(restored["entries"].as_array().unwrap().last().unwrap()["chosen"], Value::Null);
    assert_eq!(read(&key).unwrap(), stored, "projection does not delete or migrate stored evidence");
}

#[test]
fn restored_pending_write_keeps_warning_and_blocks_actions_after_projection() {
    let m = setup();
    m.set_secret("access-token", "test-session");
    let id = to_draft(&m);
    let key = format!("conversation:{}:{id}", digest("/qa"));
    let mut stored = read(&key).unwrap();
    stored["pending"] = json!("create");
    stored["error"] = Value::Null;
    stored["entries"].as_array_mut().unwrap().push(json!({"type":"error","message":"A superseded read failure"}));
    save(&key, &stored).unwrap();
    m.on_fetch(|_| panic!("Restoring an ambiguous write must not repeat it"));
    let restored = load(&m, &id);
    assert_eq!(restored["status"], "failed");
    assert_eq!(restored["canSend"], false);
    assert!(restored["error"].as_str().unwrap().contains("previous write"));
    assert_eq!(restored["review"]["error"], restored["error"]);
    assert!(restored["review"]["actions"].as_array().unwrap().iter().all(|action| action["disabled"] == true));
    assert_eq!(read(&key).unwrap(), stored);
}

#[test]
fn successful_preview_does_not_regenerate_edited_draft_while_not_connected() {
    let m = setup();
    let id = to_draft(&m);
    review(&m, &id, None, json!({"title":"Reviewed local title"})).unwrap();
    m.set_setting("server", "\"\"");
    m.on_fetch(|_| panic!("An unconfigured Brief must not use the network"));
    let current = review(&m, &id, Some("connect"), json!({})).unwrap();
    assert!(!current["review"]["actions"].as_array().unwrap().iter().any(|action| action["id"] == "retry"));
    assert_eq!(current["review"]["fields"][2]["value"], "Reviewed local title");
    assert_eq!(current["status"], "waiting");
    assert_eq!(current["canSend"], true);
    assert_eq!(current["error"], "Not connected: set a server in Settings");
    assert!(
        current["review"]["actions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|action| action["id"] == "create" && action["disabled"] == true)
    );
    let key = format!("conversation:{}:{id}", digest("/qa"));
    let mut stored = read(&key).unwrap();
    stored["retry"] = json!({"action":"preview"});
    save(&key, &stored).unwrap();
    m.on_fetch(|_| panic!("A stale completed preview must not overwrite reviewed edits"));
    let restored = load(&m, &id);
    assert!(!restored["review"]["actions"].as_array().unwrap().iter().any(|action| action["id"] == "retry"));
    assert!(review(&m, &id, Some("retry"), json!({})).is_err());
    assert_eq!(load(&m, &id)["review"]["fields"][2]["value"], "Reviewed local title");
}

#[test]
fn connection_check_can_finish_after_token_storage_changes_the_visible_actions() {
    let m = setup();
    let id = to_draft(&m);
    let displayed = load(&m, &id);
    assert!(displayed["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "connect"));
    m.set_secret("access-token", "new-native-token");
    m.on_fetch(|request| {
        assert!(request.url.ends_with("/api/auth/me"));
        response(json!({"name":"QA User","email":"qa@example.test","jiraUsername":"qa"}))
    });
    let request = json!({"root":"/qa","conversationId":id,"operation":"review","baseRevision":displayed["revision"],"requestId":"native-connect","confirmed":true,"review":{"cardId":displayed["review"]["id"],"revision":displayed["revision"],"action":"connect","values":{}}});
    let verified = conversation::command(&request, &m.invocation()).unwrap();
    assert!(verified.get("error").is_none());
    assert!(
        verified["review"]["actions"].as_array().unwrap().iter().any(|a| a["id"] == "create" && a["disabled"] == false)
    );
    let account = verified["review"]["fields"].as_array().unwrap().iter().find(|f| f["id"] == "account").unwrap();
    assert_eq!(account["value"], "QA User (qa@example.test)");
    assert_eq!(account["readOnly"], true);
    assert_eq!(verified["review"]["fields"][2]["value"], "Prepared title");
    let calls = m.requests().len();
    assert_eq!(conversation::command(&request, &m.invocation()).unwrap(), verified);
    assert_eq!(m.requests().len(), calls);
    let mut stale = request.clone();
    stale["requestId"] = json!("stale-connect");
    assert_eq!(conversation::command(&stale, &m.invocation()).unwrap_err().code, "stale_review");
    assert!(review(&m, &id, None, json!({"account":"Different identity"})).is_err());
    assert!(review(&m, &id, None, json!({"account":"QA User (qa@example.test)"})).is_ok());
}

#[test]
fn assignment_opens_a_fresh_scoped_draft_with_reviewed_issue_and_repositories_only_once() {
    use std::{cell::RefCell, rc::Rc};
    let m = setup();
    m.set_secret("access-token", "token");
    let id = verified_draft(&m);
    assert!(review(&m, &id, Some("assign"), json!({})).is_err());
    m.on_fetch(|_| response(json!({"key":"TEST-1","url":"https://jira.example/TEST-1"})));
    review(&m, &id, Some("create"), json!({"title":"Reviewed title","description":"Reviewed acceptance criteria"}))
        .unwrap();
    m.on_fetch(|request| {
        if request.url.ends_with("/me") {
            response(json!({"name":"QA","email":"qa@example.test","jiraUsername":"qa"}))
        } else {
            response(json!({"repositories":["https://git.example/selected"]}))
        }
    });
    let choices = review(&m, &id, Some("repositories"), json!({})).unwrap();
    let permission = choices["entries"].as_array().unwrap().last().unwrap()["id"].clone();
    mutate(
        &m,
        &id,
        "respond",
        json!({"permission":permission,"option":"{\"repositories\":[\"https://git.example/selected\"]}"}),
    )
    .unwrap();
    let captured = Rc::new(RefCell::new(Vec::<Value>::new()));
    let output = captured.clone();
    m.on_command("agents.newTaskWithContext", move |arg| {
        output.borrow_mut().push(serde_json::from_str(arg.unwrap()).unwrap());
        Ok(None)
    });
    m.on_fetch(|_| panic!("Opening the native draft must not contact Brief or dispatch an agent"));
    let current = load(&m, &id);
    let request = json!({"root":"/qa","conversationId":id,"operation":"review","baseRevision":current["revision"],"requestId":"assign-once","confirmed":true,"review":{"cardId":"continue","revision":current["revision"],"action":"assign","values":{}}});
    let mut unconfirmed = request.clone();
    unconfirmed["confirmed"] = json!(false);
    assert!(conversation::command(&unconfirmed, &m.invocation()).is_err());
    assert!(captured.borrow().is_empty());
    let assigned = conversation::command(&request, &m.invocation()).unwrap();
    assert_eq!(captured.borrow().len(), 1);
    let payload = captured.borrow()[0].clone();
    assert_eq!(payload["freshDraft"], true);
    assert_eq!(payload["root"], "/qa");
    assert!(payload.get("appendToDraft").is_none());
    assert!(payload.get("references").is_none());
    assert!(payload.get("routeId").is_none());
    let text = payload["text"].as_str().unwrap();
    for detail in [
        "TEST-1",
        "https://jira.example/TEST-1",
        "Reviewed title",
        "Reviewed acceptance criteria",
        "https://git.example/selected",
    ] {
        assert!(text.contains(detail), "{detail}");
    }
    assert!(!text.contains("@Brief"));
    assert_eq!(assigned["status"], "waiting");
    assert_eq!(assigned["review"]["fields"][0]["value"], "TEST-1");
    assert_eq!(conversation::command(&request, &m.invocation()).unwrap(), assigned);
    assert_eq!(captured.borrow().len(), 1);
    m.set_project_root(Some("/other"));
    assert_eq!(conversation::command(&request, &m.invocation()).unwrap_err().code, "project_changed");
    assert_eq!(captured.borrow().len(), 1);
}

#[test]
fn unavailable_native_draft_preserves_created_ticket_and_can_be_retried_without_service_writes() {
    let m = setup();
    m.set_secret("access-token", "token");
    let id = verified_draft(&m);
    m.on_fetch(|_| response(json!({"key":"TEST-2","url":"https://jira.example/TEST-2"})));
    review(&m, &id, Some("create"), json!({})).unwrap();
    m.on_fetch(|_| panic!("The native assignment is local"));
    m.on_command("agents.newTaskWithContext", |_| Err(Error::Failed("No composer".into())));
    let failed = review(&m, &id, Some("assign"), json!({})).unwrap();
    assert!(failed["error"].as_str().unwrap().contains("Your ticket is preserved"));
    assert_eq!(failed["review"]["fields"][0]["value"], "TEST-2");
    m.on_command("agents.newTaskWithContext", |_| Ok(None));
    assert!(review(&m, &id, Some("assign"), json!({})).unwrap().get("error").is_none());
}

#[test]
fn oversized_assignment_preserves_full_ticket_without_silent_truncation_or_dispatch() {
    let m = setup();
    m.set_secret("access-token", "token");
    let id = verified_draft(&m);
    let description = "A".repeat(66000);
    m.on_fetch(|_| response(json!({"key":"TEST-3","url":"https://jira.example/TEST-3"})));
    review(&m, &id, Some("create"), json!({"description":description})).unwrap();
    m.on_fetch(|_| panic!("No service call from native assignment"));
    m.on_command("agents.newTaskWithContext", |_| panic!("Oversized draft must not be queued"));
    let failed = review(&m, &id, Some("assign"), json!({})).unwrap();
    assert!(failed["error"].as_str().unwrap().contains("too large"));
    let stored = read(&format!("conversation:{}:{id}", digest("/qa"))).unwrap();
    assert_eq!(stored["preview"]["draft"]["description"], description);
    assert_eq!(stored["ticket"]["key"], "TEST-3");
}

#[test]
fn saved_session_can_be_checked_then_refreshed_without_losing_review_after_reopen() {
    let m = setup();
    m.set_secret("access-token", "saved-native-token");
    let id = to_draft(&m);
    review(&m, &id, None, json!({"title":"Keep this reviewed title"})).unwrap();
    let displayed = load(&m, &id);
    let connect = displayed["review"]["actions"].as_array().unwrap().iter().find(|a| a["id"] == "connect").unwrap();
    assert_eq!(connect["label"], "Check connection");
    assert_eq!(connect["primary"], false);
    assert_eq!(connect["disabled"], false);
    assert!(!displayed["review"]["fields"].as_array().unwrap().iter().any(|f| f["id"] == "account"));
    m.on_fetch(|request| {
        assert!(request.url.ends_with("/api/auth/me"));
        response(json!({"name":"QA User","email":"qa@example.test","jiraUsername":"qa"}))
    });
    review(&m, &id, Some("connect"), json!({})).unwrap();
    let calls = m.requests().len();
    let reopened =
        conversation::command(&json!({"root":"/qa","conversationId":id,"operation":"reload"}), &m.invocation())
            .unwrap();
    assert_eq!(m.requests().len(), calls);
    assert_eq!(reopened["review"]["fields"][2]["value"], "Keep this reviewed title");
    let account = reopened["review"]["fields"].as_array().unwrap().iter().find(|f| f["id"] == "account").unwrap();
    assert_eq!(account["value"], "QA User (qa@example.test)");
    assert_eq!(account["readOnly"], true);
    let refresh = reopened["review"]["actions"].as_array().unwrap().iter().find(|a| a["id"] == "connect").unwrap();
    assert_eq!(refresh["label"], "Refresh connection");
    assert_eq!(refresh["primary"], false);
    m.on_fetch(|request| {
        assert!(request.url.ends_with("/api/auth/me"));
        response(json!({"name":"Updated QA","email":"qa@example.test","jiraUsername":"qa"}))
    });
    let refreshed = review(&m, &id, Some("connect"), json!({})).unwrap();
    assert_eq!(m.requests().len(), calls + 1);
    assert!(m.opened_urls().is_empty());
    assert_eq!(refreshed["review"]["fields"][2]["value"], "Keep this reviewed title");
    assert_eq!(
        refreshed["review"]["fields"].as_array().unwrap().iter().find(|f| f["id"] == "account").unwrap()["value"],
        "Updated QA (qa@example.test)"
    );
}

#[test]
fn cached_account_cannot_create_with_missing_or_expired_current_credentials() {
    for expired in [false, true] {
        let m = setup();
        m.set_secret("access-token", "previous-session");
        let id = verified_draft(&m);
        review(
            &m,
            &id,
            None,
            json!({"title":"Preserve my reviewed title","description":"Preserve all acceptance criteria"}),
        )
        .unwrap();
        let before = m.requests().len();
        if expired {
            m.on_fetch(|r| {
                assert!(r.url.ends_with("/api/tickets/"));
                assert_eq!(r.method, "POST");
                assert!(
                    r.headers.iter().any(|(key, value)| key == "Authorization" && value == "Bearer previous-session")
                );
                Ok(HttpResponse { status: 401, headers: vec![], body: vec![] })
            });
        } else {
            host::secret_delete("access-token").unwrap();
            m.on_fetch(|_| panic!("Missing credential must never dispatch a write"));
        }
        let failed = review(&m, &id, Some("create"), json!({})).unwrap();
        assert!(failed["error"].as_str().unwrap().contains(if expired {
            "expired"
        } else {
            "Add a Brief access token"
        }));
        assert_eq!(m.requests().len() - before, usize::from(expired));
        let stored = read(&format!("conversation:{}:{id}", digest("/qa"))).unwrap();
        assert_eq!(stored["phase"], "review");
        assert_eq!(stored["preview"]["draft"]["title"], "Preserve my reviewed title");
        assert_eq!(stored["preview"]["draft"]["description"], "Preserve all acceptance criteria");
        assert!(stored["ticket"].is_null());
        assert!(stored["pending"].is_null());
        let ledger = read(&format!("writes:{}", digest("/qa"))).unwrap();
        assert!(ledger.is_null() || ledger.as_object().unwrap().is_empty());
        assert!(!failed["review"]["fields"].as_array().unwrap().iter().any(|field| field["id"] == "account"));
        assert!(
            failed["review"]["actions"]
                .as_array()
                .unwrap()
                .iter()
                .any(|action| action["id"] == "create" && action["disabled"] == true)
        );
    }
}

#[test]
fn starting_and_opening_without_a_server_preserves_the_request_and_says_not_connected() {
    let m = setup();
    m.set_setting("server", "\"\"");
    m.on_fetch(|_| panic!("An unconfigured Brief must not use the network"));
    let id = start(&m);
    let current = load(&m, &id);
    assert_eq!(current["error"], "Not connected: set a server in Settings");
    assert!(current["entries"].as_array().unwrap().iter().any(|entry| entry["type"] == "user"));
    let stored = read(&format!("conversation:{}:{id}", digest("/qa"))).unwrap();
    assert_eq!(stored["original"], "@Brief preserve this idea");
    assert!(stored["pending"].is_null());
    assert!(m.requests().is_empty());
}
