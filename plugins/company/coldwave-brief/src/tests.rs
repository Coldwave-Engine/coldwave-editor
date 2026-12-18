use super::*;
use openidea_plugin::{HttpResponse, mock::MockHost};
const ORIGIN: &str = "https://brief.example.test";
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
    m.set_secret("access-token", "test-token");
    m
}
fn ticket() -> Value {
    json!({"confirmed":true,"ticket":{"projectKey":"TEST","title":"Test","description":"Description","issueType":{"name":"Task"}}})
}
#[test]
fn confirmation_and_paths_are_validated() {
    assert!(model::validate("create", &json!({"ticket":ticket()["ticket"]})).is_err());
    assert!(model::validate("agentRepos", &json!({"issueKey":"../secrets"})).is_err());
    assert!(
        model::validate(
            "handoff",
            &json!({"confirmed":true,"issueKey":"TEST-1","action":"Start","repositories":["file:///tmp"]})
        )
        .is_err()
    );
}
#[test]
fn no_redirects_and_secret_interpolation() {
    let m = setup();
    m.on_fetch(|r| {
        assert!(r.headers.iter().any(|(k, v)| k == "Authorization" && v == "Bearer test-token"));
        assert_eq!(r.url, format!("{}/api/tickets/preview", ORIGIN));
        assert!(r.headers.iter().any(|(k, v)| k == "X-OpenIDEA-Redirect-Policy" && v == "error"));
        Ok(HttpResponse { status: 200, headers: vec![], body: b"{\"kind\":\"draft\"}".to_vec() })
    });
    assert!(Brief.rpc("preview", &json!({"projectKey":"TEST","context":"hello"}), &m.invocation()).is_ok());
}
#[test]
fn uncertain_write_survives_plugin_restart() {
    let m = setup();
    m.on_fetch(|_| Err(Error::Failed("private transport detail".into())));
    let e = Brief.rpc("create", &ticket(), &m.invocation()).unwrap_err();
    assert!(e.uncertain);
    assert!(!e.message.contains("private"));
    m.on_fetch(|_| panic!("Must not retry ambiguous write"));
    assert_eq!(Brief.rpc("create", &ticket(), &m.invocation()).unwrap_err().code, "uncertain_write");
    assert_eq!(Brief.rpc("init", &json!({}), &m.invocation()).unwrap()["pendingWrites"].as_array().unwrap().len(), 1);
}
#[test]
fn completed_write_replays_receipt() {
    let m = setup();
    m.on_fetch(|_| {
        Ok(HttpResponse {
            status: 201,
            headers: vec![],
            body: br#"{"key":"TEST-1","url":"https://jira/TEST-1"}"#.to_vec(),
        })
    });
    let first = Brief.rpc("create", &ticket(), &m.invocation()).unwrap();
    m.on_fetch(|_| panic!("Duplicate write"));
    assert_eq!(Brief.rpc("create", &ticket(), &m.invocation()).unwrap(), first);
}
#[test]
fn state_is_root_scoped() {
    let m = setup();
    Brief.rpc("saveState", &json!({"state":{"title":"A"}}), &m.invocation()).unwrap();
    m.set_project_root(Some("/other"));
    assert!(Brief.rpc("init", &json!({}), &m.invocation()).unwrap()["state"].is_null());
}
#[test]
fn stale_view_root_cannot_write() {
    let m = setup();
    m.on_fetch(|_| panic!("Stale view must not call service"));
    Brief
        .handle(
            "brief",
            ViewEvent::Message(json!({"id":"1","root":"/other","method":"create","params":ticket()}).to_string()),
            &m.invocation(),
        )
        .unwrap();
    let reply: Value = serde_json::from_str(&m.view_messages()[0].1).unwrap();
    assert_eq!(reply["error"]["code"], "project_changed");
}
#[test]
fn handoffs_are_scoped_to_issue() {
    let m = setup();
    m.on_fetch(|r| {
        let key = if r.url.contains("TEST-1/") { "TEST-1" } else { "TEST-2" };
        Ok(HttpResponse {
            status: 200,
            headers: vec![],
            body: json!({"issueKey":key,"action":"Plan"}).to_string().into_bytes(),
        })
    });
    for key in ["TEST-1", "TEST-2"] {
        let p =
            json!({"confirmed":true,"issueKey":key,"action":"Plan","repositories":["https://gitlab.example/project"]});
        assert_eq!(Brief.rpc("handoff", &p, &m.invocation()).unwrap()["issueKey"], key);
    }
}

#[test]
fn authentication_check_is_read_only_and_does_not_return_extra_fields() {
    let m = setup();
    m.on_fetch(|r| {
        assert_eq!(r.url, format!("{}/api/auth/me", ORIGIN));
        assert_eq!(r.method, "GET");
        Ok(HttpResponse {
            status: 200,
            headers: vec![],
            body: br#"{"name":"QA","email":"qa@example.test","jiraUsername":"qa","token":"never-forward"}"#.to_vec(),
        })
    });
    assert_eq!(
        Brief.rpc("authCheck", &json!({}), &m.invocation()).unwrap(),
        json!({"verified":true,"name":"QA","email":"qa@example.test","jiraLinked":true})
    );
}
#[test]
fn configured_token_is_not_proof_of_valid_authentication() {
    let m = setup();
    assert_eq!(Brief.rpc("init", &json!({}), &m.invocation()).unwrap()["authenticated"], true);
    m.on_fetch(|_| Ok(HttpResponse { status: 401, headers: vec![], body: b"private server detail".to_vec() }));
    let error = Brief.rpc("authCheck", &json!({}), &m.invocation()).unwrap_err();
    assert_eq!(error.code, "authentication");
    assert!(!error.uncertain);
    host::secret_delete("access-token").unwrap();
    m.on_fetch(|_| panic!("Missing token must not call service"));
    assert_eq!(Brief.rpc("authCheck", &json!({}), &m.invocation()).unwrap_err().code, "authentication");
}

#[test]
fn plugin_settings_action_never_reads_or_returns_credentials() {
    let m = setup();
    m.on_fetch(|_| panic!("Settings must not contact the service"));
    m.on_command("plugins.settings", |arg| {
        assert!(arg.is_none());
        Ok(None)
    });
    assert_eq!(Brief.rpc("settings", &json!({}), &m.invocation()).unwrap(), json!({"opened":true}));
}

#[test]
fn expired_token_does_not_leave_a_pending_write_or_lose_the_draft() {
    let m = setup();
    Brief.rpc("saveState", &json!({"state":{"step":"review","idea":"Keep this draft"}}), &m.invocation()).unwrap();
    m.on_fetch(|_| Ok(HttpResponse { status: 401, headers: vec![], body: vec![] }));
    assert_eq!(Brief.rpc("create", &ticket(), &m.invocation()).unwrap_err().code, "authentication");
    let restored = Brief.rpc("init", &json!({}), &m.invocation()).unwrap();
    assert_eq!(restored["pendingWrites"], json!([]));
    assert_eq!(restored["state"]["idea"], "Keep this draft");
    m.on_fetch(|_| {
        Ok(HttpResponse {
            status: 201,
            headers: vec![],
            body: br#"{"key":"TEST-2","url":"https://jira/TEST-2"}"#.to_vec(),
        })
    });
    assert_eq!(Brief.rpc("create", &ticket(), &m.invocation()).unwrap()["key"], "TEST-2");
}

#[test]
fn malformed_success_keeps_the_write_blocked_after_restart() {
    let m = setup();
    m.on_fetch(|_| Ok(HttpResponse { status: 201, headers: vec![], body: br#"{"ok":true}"#.to_vec() }));
    assert!(Brief.rpc("create", &ticket(), &m.invocation()).unwrap_err().uncertain);
    m.on_fetch(|_| panic!("Must not repeat a write with an unconfirmed response"));
    assert_eq!(Brief.rpc("create", &ticket(), &m.invocation()).unwrap_err().code, "uncertain_write");
}

#[test]
fn handoff_without_explicit_approval_never_reaches_the_service() {
    let m = setup();
    m.on_fetch(|_| panic!("Unapproved handoff must not contact the service"));
    let request = json!({"issueKey":"TEST-1","action":"Start","repositories":["https://gitlab.example/project"]});
    assert_eq!(Brief.rpc("handoff", &request, &m.invocation()).unwrap_err().code, "validation");
}

fn refinement() -> Value {
    json!({"projectKey":"TEST","summary":"Add a draft workflow","issueType":{"id":"10001","name":"Task"},"draft":{"title":"Draft workflow","description":"Preserve the user's idea."},"comment":"Add a test case","history":[]})
}
fn basic_requests() -> [(&'static str, Value); 3] {
    [
        ("projects", json!({})),
        ("preview", json!({"projectKey":"TEST","context":"Prepare a draft","language":"en","questioning":"curious"})),
        ("refine", refinement()),
    ]
}
#[test]
fn basic_drafting_without_a_token_omits_authorization_entirely() {
    let m = setup();
    host::secret_delete("access-token").unwrap();
    m.on_fetch(|request| {
        assert!(!request.headers.iter().any(|(name, _)| name.eq_ignore_ascii_case("authorization")));
        assert!(request.headers.iter().any(|(name, value)| name == "X-OpenIDEA-Redirect-Policy" && value == "error"));
        assert!(request.headers.iter().any(|(name, value)| name == "Content-Type" && value == "application/json"));
        Ok(HttpResponse { status: 200, headers: vec![], body: b"{}".to_vec() })
    });
    for (method, params) in basic_requests() {
        Brief.rpc(method, &params, &m.invocation()).unwrap();
    }
    let requests = m.requests();
    assert_eq!(requests.len(), 3);
    assert_eq!(requests[0].method, "GET");
    assert_eq!(requests[0].url, format!("{}/api/projects", ORIGIN));
    for (request, route) in requests[1..].iter().zip(["preview", "refine"]) {
        assert_eq!(request.method, "POST");
        assert_eq!(request.url, format!("{}/api/tickets/{route}", ORIGIN));
    }
    let state = Brief.rpc("init", &json!({}), &m.invocation()).unwrap();
    assert_eq!(state["authenticated"], false);
    assert_eq!(state["pendingWrites"], json!([]));
}
#[test]
fn basic_drafting_with_a_token_keeps_the_callers_identity() {
    let m = setup();
    m.on_fetch(|request| {
        let auth: Vec<_> =
            request.headers.iter().filter(|(name, _)| name.eq_ignore_ascii_case("authorization")).collect();
        assert_eq!(auth.len(), 1);
        assert_eq!(auth[0].1, "Bearer test-token");
        Ok(HttpResponse { status: 200, headers: vec![], body: b"{}".to_vec() })
    });
    for (method, params) in basic_requests() {
        Brief.rpc(method, &params, &m.invocation()).unwrap();
    }
    assert_eq!(m.requests().len(), 3);
}
#[test]
fn rejected_basic_drafting_tokens_never_retry_anonymously() {
    let m = setup();
    Brief.rpc("saveState", &json!({"state":{"idea":"Retain this draft"}}), &m.invocation()).unwrap();
    for status in [401, 403] {
        m.on_fetch(move |request| {
            assert!(
                request.headers.iter().any(|(name, value)| name == "Authorization" && value == "Bearer test-token")
            );
            Ok(HttpResponse { status, headers: vec![], body: b"private service detail".to_vec() })
        });
        for (method, params) in basic_requests() {
            let before = m.requests().len();
            let error = Brief.rpc(method, &params, &m.invocation()).unwrap_err();
            assert_eq!(error.code, "authentication");
            assert!(!error.uncertain);
            assert!(!error.message.contains("private"));
            assert_eq!(m.requests().len(), before + 1);
        }
    }
    let restored = Brief.rpc("init", &json!({}), &m.invocation()).unwrap();
    assert_eq!(restored["authenticated"], true);
    assert_eq!(restored["state"]["idea"], "Retain this draft");
    assert_eq!(restored["pendingWrites"], json!([]));
}
#[test]
fn basic_drafting_does_not_remove_authentication_from_account_or_write_operations() {
    let m = setup();
    host::secret_delete("access-token").unwrap();
    m.on_fetch(|_| panic!("Account and write operations must remain authenticated"));
    for (method, params) in [
        ("authCheck", json!({})),
        ("agentRepos", json!({"issueKey":"TEST-1"})),
        ("create", ticket()),
        (
            "handoff",
            json!({"confirmed":true,"issueKey":"TEST-1","action":"Plan","repositories":["https://gitlab.example/project"]}),
        ),
    ] {
        assert_eq!(Brief.rpc(method, &params, &m.invocation()).unwrap_err().code, "authentication");
    }
    assert!(m.requests().is_empty());
    assert_eq!(Brief.rpc("init", &json!({}), &m.invocation()).unwrap()["pendingWrites"], json!([]));
}
#[test]
fn advanced_and_unknown_drafting_options_require_a_token() {
    let m = setup();
    host::secret_delete("access-token").unwrap();
    m.on_fetch(|_| panic!("Advanced drafting must remain authenticated"));
    for method in ["preview", "refine"] {
        for (name, value) in [
            ("issueKey", json!("TEST-1")),
            ("groom", json!(true)),
            ("codebase", json!({"projects":["repository"]})),
            ("drafting", json!({"mode":"research"})),
            ("sources", json!([{"id":"source"}])),
            ("futureAccountOption", json!(true)),
        ] {
            let mut params =
                if method == "refine" { refinement() } else { json!({"projectKey":"TEST","context":"Draft"}) };
            params[name] = value;
            assert_eq!(
                Brief.rpc(method, &params, &m.invocation()).unwrap_err().code,
                "authentication",
                "{method}: {name}"
            );
        }
    }
    assert!(m.requests().is_empty());
}
#[test]
fn authenticated_advanced_preview_preserves_its_request() {
    let m = setup();
    let params = json!({"projectKey":"TEST","issueKey":"TEST-1","groom":true,"codebase":{"projects":["repository"]}});
    let expected = params.clone();
    m.on_fetch(move |request| {
        assert!(request.headers.iter().any(|(name, value)| name == "Authorization" && value == "Bearer test-token"));
        assert_eq!(serde_json::from_slice::<Value>(request.body.as_deref().unwrap()).unwrap(), expected);
        Ok(HttpResponse { status: 200, headers: vec![], body: b"{}".to_vec() })
    });
    Brief.rpc("preview", &params, &m.invocation()).unwrap();
}
#[test]
fn malformed_refinements_are_rejected_before_network_access() {
    let m = setup();
    m.on_fetch(|_| panic!("Invalid refinement must not reach the service"));
    for name in ["projectKey", "summary", "issueType", "draft", "comment"] {
        let mut params = refinement();
        params.as_object_mut().unwrap().remove(name);
        assert_eq!(Brief.rpc("refine", &params, &m.invocation()).unwrap_err().code, "validation", "{name}");
    }
    assert!(m.requests().is_empty());
}

#[test]
fn anonymous_transport_failure_reports_connectivity_without_losing_the_draft() {
    let m = setup();
    host::secret_delete("access-token").unwrap();
    Brief.rpc("saveState", &json!({"state":{"idea":"Keep the offline draft"}}), &m.invocation()).unwrap();
    m.on_fetch(|request| {
        assert!(!request.headers.iter().any(|(name, _)| name.eq_ignore_ascii_case("authorization")));
        Err(Error::Failed("private DNS resolver details".into()))
    });
    let error =
        Brief.rpc("preview", &json!({"projectKey":"TEST","context":"Prepare a draft"}), &m.invocation()).unwrap_err();
    assert_eq!(error.code, "transport");
    assert!(!error.uncertain);
    assert!(error.message.contains("network"));
    assert!(!error.message.contains("token") && !error.message.contains("private"));
    assert_eq!(m.requests().len(), 1);
    let restored = Brief.rpc("init", &json!({}), &m.invocation()).unwrap();
    assert_eq!(restored["state"]["idea"], "Keep the offline draft");
    assert_eq!(restored["pendingWrites"], json!([]));
}
#[test]
fn read_service_errors_never_warn_about_uncertain_writes() {
    let m = setup();
    for status in [400, 404, 422, 500, 503] {
        m.on_fetch(move |_| Ok(HttpResponse { status, headers: vec![], body: b"private upstream detail".to_vec() }));
        let error =
            Brief.rpc("preview", &json!({"projectKey":"TESTP","context":"Preview only"}), &m.invocation()).unwrap_err();
        assert!(!error.uncertain);
        assert!(!error.message.contains("write"));
        assert!(!error.message.contains("private"));
        if status < 500 {
            assert!(error.message.contains("Jira project"));
        } else {
            assert!(error.message.contains("preserved"));
        }
    }
}

#[test]
fn network_requests_use_a_finished_background_task() {
    let m = setup();
    m.on_fetch(|_| Ok(HttpResponse { status: 200, headers: vec![], body: br#"{"projects":[]}"#.to_vec() }));
    Brief.rpc("projects", &json!({}), &m.invocation()).unwrap();
    assert_eq!(
        m.tasks().len(),
        1,
        "HTTP must opt into the background budget rather than the five-second command limit"
    );
    assert!(m.tasks()[0].ended);
    m.on_fetch(|_| Err(Error::Cancelled));
    let failure = Brief.rpc("projects", &json!({}), &m.invocation()).unwrap_err();
    assert_eq!(failure.code, "cancelled");
    assert!(!failure.uncertain);
    assert!(m.tasks().iter().all(|task| task.ended));
}

#[test]
fn an_empty_server_setting_reports_not_connected_without_any_request_or_receipt() {
    let m = setup();
    m.set_setting("server", "\"\"");
    m.on_fetch(|_| panic!("An unconfigured Brief must not use the network"));
    let mut plugin = Brief;
    for (method, params) in
        [("projects", json!({})), ("connect", json!({})), ("authCheck", json!({})), ("create", ticket())]
    {
        let error = plugin.rpc(method, &params, &m.invocation()).unwrap_err();
        assert_eq!(error.code, "not_connected", "{method}");
        assert_eq!(error.message, "Not connected: set a server in Settings");
        assert!(!error.uncertain);
    }
    assert!(m.requests().is_empty());
    assert!(read(&format!("writes:{}", digest("/qa"))).unwrap().is_null());
    let found = plugin.run_command("mention.search", &m.invocation(), Some(r#"{"query":"@br"}"#)).unwrap().unwrap();
    assert!(found.contains("Not connected: set a server in Settings"));
}
#[test]
fn the_server_setting_accepts_only_a_plain_https_or_loopback_origin() {
    let m = setup();
    for (value, expected) in [
        ("https://brief.example.test/", Some("https://brief.example.test")),
        ("http://127.0.0.1:8080", Some("http://127.0.0.1:8080")),
        ("  ", None),
    ] {
        m.set_setting("server", &json!(value).to_string());
        assert_eq!(client::server().unwrap().as_deref(), expected);
    }
    for value in
        ["http://brief.example.test", "https://user:pw@brief.example.test", "https://brief.example.test/api", "brief"]
    {
        m.set_setting("server", &json!(value).to_string());
        assert_eq!(client::server().unwrap_err().code, "settings", "{value}");
    }
}
