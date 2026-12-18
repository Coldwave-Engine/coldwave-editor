//! Explicit panel actions. A successful submission is not execution or completion.
use super::{failure, focus_activity, identifier, invalid, request};
use openidea_plugin::Error;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
enum MessageKind {
    #[default]
    Message,
    Rework,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TaskMessage {
    task_id: String,
    text: String,
    #[serde(default)]
    kind: MessageKind,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TaskAnswer {
    task_id: String,
    ask_id: String,
    answers: Vec<Vec<String>>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TaskTarget {
    task_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberMessage {
    member_id: String,
    text: String,
    client_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberAnswer {
    ask_id: String,
    #[serde(default)]
    answers: Option<Vec<Vec<String>>>,
    #[serde(default)]
    text: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MemberTarget {
    member_id: String,
}
fn decode<T: serde::de::DeserializeOwned>(params: &Value) -> Result<T, Error> {
    serde_json::from_value(params.clone()).map_err(|_| invalid("invalid Crew action parameters"))
}
fn text(value: &str) -> Result<(), Error> {
    if value.trim().is_empty() || value.len() > 16000 {
        return Err(invalid("Crew message must contain 1 to 16000 UTF-8 bytes"));
    }
    Ok(())
}
fn acknowledged(result: Value) -> Result<Value, Error> {
    if result["ok"] != true {
        return Err(failure("invalid_receipt", 200, true));
    }
    Ok(json!({"ok":true}))
}

pub(super) fn task_message(params: &Value) -> Result<Value, Error> {
    let input: TaskMessage = decode(params)?;
    let id = identifier(&input.task_id)?;
    text(&input.text)?;
    let kind = match input.kind {
        MessageKind::Message => "message",
        MessageKind::Rework => "rework",
    };
    acknowledged(request("POST", &format!("/api/tasks/{id}/message"), Some(&json!({"text":input.text,"kind":kind})))?)
}
pub(super) fn task_answer(params: &Value) -> Result<Value, Error> {
    let input: TaskAnswer = decode(params)?;
    let id = identifier(&input.task_id)?;
    if input.ask_id.is_empty() || input.ask_id.len() > 256 || input.ask_id.chars().any(char::is_control) {
        return Err(invalid("invalid Crew question identity"));
    }
    if input.ask_id.starts_with("crw_") {
        return Err(invalid("member questions require their own authorized action"));
    }
    if input.answers.len() > 32
        || input.answers.iter().any(|values| {
            values.is_empty()
                || values.len() > 64
                || values.iter().any(|value| value.trim().is_empty() || value.len() > 4096)
        })
    {
        return Err(invalid("invalid Crew question answers"));
    }
    acknowledged(request(
        "POST",
        &format!("/api/tasks/{id}/message"),
        Some(&json!({"ask_id":input.ask_id,"answers":input.answers})),
    )?)
}
pub(super) fn task_cancel(params: &Value) -> Result<Value, Error> {
    let input: TaskTarget = decode(params)?;
    let id = identifier(&input.task_id)?;
    acknowledged(request("POST", &format!("/api/tasks/{id}/cancel"), Some(&json!({"cleanup":false})))?)
}
pub(super) fn member_message(params: &Value) -> Result<Value, Error> {
    let input: MemberMessage = decode(params)?;
    let id = identifier(&input.member_id)?;
    identifier(&input.client_id)?;
    text(&input.text)?;
    let result = request(
        "POST",
        &format!("/api/crew/{id}/message"),
        Some(&json!({"text":input.text,"client_id":input.client_id})),
    )?;
    let (item, duplicate) = member_receipt(&result)?;
    let _ = focus_activity(&json!({"memberId":id}));
    Ok(json!({"ok":true,"itemId":item,"duplicate":duplicate}))
}
pub(super) fn member_receipt(result: &Value) -> Result<(u64, bool), Error> {
    let item = result["item_id"]
        .as_u64()
        .filter(|n| *n > 0 && *n < (1 << 53))
        .ok_or_else(|| failure("invalid_receipt", 200, true))?;
    if result["ok"] != true || !result["duplicate"].is_boolean() {
        return Err(failure("invalid_receipt", 200, true));
    }
    Ok((item, result["duplicate"] == true))
}

pub(super) fn member_answer(params: &Value) -> Result<Value, Error> {
    let input: MemberAnswer = decode(params)?;
    let id = identifier(&input.ask_id)?;
    let body = match (input.answers, input.text) {
        (Some(answers), None) if answers.is_empty() => json!({"answers":[]}),
        (Some(answers), None)
            if answers.len() == 1
                && answers[0].len() == 1
                && !answers[0][0].trim().is_empty()
                && answers[0][0].len() <= 3000 =>
        {
            json!({"answers":answers})
        }
        (None, Some(text)) if !text.trim().is_empty() && text.len() <= 3000 => json!({"text":text}),
        _ => return Err(invalid("choose one member answer of at most 3000 UTF-8 bytes, or explicit dismissal")),
    };
    acknowledged(request("POST", &format!("/api/crew/asks/{id}/answer"), Some(&body))?)
}
pub(super) fn member_control(params: &Value, action: &str) -> Result<Value, Error> {
    let input: MemberTarget = decode(params)?;
    let id = identifier(&input.member_id)?;
    if !["pause", "resume"].contains(&action) {
        return Err(invalid("unsupported member action"));
    }
    let result = request("POST", &format!("/api/crew/{id}/{action}"), Some(&json!({})))?;
    if result["id"] != id
        || !result["status"].is_string()
        || !result["can_pause"].is_boolean()
        || !result["can_resume"].is_boolean()
    {
        return Err(failure("invalid_receipt", 200, true));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Crew, METADATA, SECRET};
    use openidea_plugin::{HttpResponse, host, mock::MockHost};
    fn setup(scopes: &[&str]) -> MockHost {
        let m = MockHost::install().with_capabilities(&["storage", "secrets", "ide.commands", "net:127.0.0.1"]);
        m.declare_secret(SECRET);
        m.set_secret(SECRET, "fhu_fixture_only");
        m.set_setting("origin", "\"http://127.0.0.1:1234\"");
        host::storage::set(
            METADATA,
            &json!({"origin":"http://127.0.0.1:1234","grant":{"username":"dev","device_id":"d_dev","scopes":scopes}})
                .to_string(),
        )
        .unwrap();
        m.on_fetch(|_| Ok(HttpResponse { status: 200, headers: vec![], body: br#"{"ok":true}"#.to_vec() }));
        m
    }
    fn body(m: &MockHost, index: usize) -> Value {
        serde_json::from_slice(m.requests()[index].body.as_ref().unwrap()).unwrap()
    }
    #[test]
    fn explicit_task_messages_answers_dismissal_and_keep_files_cancel_map_exactly() {
        let m = setup(&["tasks:control"]);
        let mut f = Crew::default();
        assert_eq!(
            f.rpc("crew.tasks.message", &json!({"taskId":"t_a","text":"Inspect the failure"})).unwrap(),
            json!({"ok":true})
        );
        f.rpc("crew.tasks.message", &json!({"taskId":"t_a","text":"Refine the result","kind":"rework"})).unwrap();
        f.rpc(
            "crew.tasks.answer",
            &json!({"taskId":"t_a","askId":"tool:question/1","answers":[["actual option"],["custom text"]]}),
        )
        .unwrap();
        f.rpc("crew.tasks.answer", &json!({"taskId":"t_a","askId":"q_a","answers":[]})).unwrap();
        f.rpc("crew.tasks.cancel", &json!({"taskId":"t_a"})).unwrap();
        assert_eq!(body(&m, 0), json!({"text":"Inspect the failure","kind":"message"}));
        assert_eq!(body(&m, 1)["kind"], "rework");
        assert_eq!(body(&m, 2), json!({"ask_id":"tool:question/1","answers":[["actual option"],["custom text"]]}));
        assert_eq!(body(&m, 3), json!({"ask_id":"q_a","answers":[]}));
        assert_eq!(body(&m, 4), json!({"cleanup":false}));
        assert!(
            m.requests()
                .iter()
                .all(|r| r.method == "POST" && r.url.starts_with("http://127.0.0.1:1234/api/tasks/t_a/"))
        );
        assert_eq!(m.requests().len(), 5);
    }
    #[test]
    fn malformed_or_unapproved_actions_never_reach_network() {
        let m = setup(&["tasks:control"]);
        let mut f = Crew::default();
        for (method, value) in [
            ("crew.tasks.message", json!({"taskId":"../other","text":"a"})),
            ("crew.tasks.message", json!({"taskId":"t_a","text":" "})),
            ("crew.tasks.message", json!({"taskId":"t_a","text":"a","kind":"deliver"})),
            ("crew.tasks.message", json!({"taskId":"t_a","text":"a","ask_id":"q"})),
            ("crew.tasks.message", json!({"taskId":"t_a","text":"ü".repeat(8001)})),
            ("crew.tasks.answer", json!({"taskId":"t_a","askId":"crw_other","answers":[["approve"]]})),
            ("crew.tasks.answer", json!({"taskId":"t_a","askId":"q","answers":[[]]})),
            ("crew.tasks.answer", json!({"taskId":"t_a","askId":"q","answers":[["a"]],"text":"injected"})),
            ("crew.tasks.cancel", json!({"taskId":"t_a","cleanup":true})),
            ("crew.members.message", json!({"memberId":"cm_a","text":"a","clientId":"stable"})),
        ] {
            assert!(f.rpc(method, &value).is_err(), "{method}");
        }
        assert!(m.requests().is_empty());
    }
    #[test]
    fn uncertain_task_writes_are_not_retried_or_reported_successful() {
        let m = setup(&["tasks:control"]);
        let mut f = Crew::default();
        m.on_fetch(|_| Err(Error::Failed("private transport detail".into())));
        let error = f.rpc("crew.tasks.message", &json!({"taskId":"t_a","text":"one message"})).unwrap_err().to_string();
        assert!(error.contains("\"ambiguous\":true"));
        assert!(!error.contains("private transport detail"));
        assert_eq!(m.requests().len(), 1);
        m.on_fetch(|_| Ok(HttpResponse { status: 200, headers: vec![], body: br#"{"unexpected":"value"}"#.to_vec() }));
        let error = f.rpc("crew.tasks.cancel", &json!({"taskId":"t_a"})).unwrap_err().to_string();
        assert!(error.contains("invalid_receipt"));
        assert!(error.contains("\"ambiguous\":true"));
        assert_eq!(m.requests().len(), 2);
    }
    #[test]
    fn task_grant_and_server_ownership_remain_authoritative() {
        let m = setup(&["crew:read"]);
        let mut f = Crew::default();
        assert!(f.rpc("crew.tasks.answer", &json!({"taskId":"t_a","askId":"q","answers":[]})).is_err());
        assert!(m.requests().is_empty());
        host::storage::set(
            METADATA,
            &json!({"origin":"http://127.0.0.1:1234","grant":{"scopes":["tasks:control"]}}).to_string(),
        )
        .unwrap();
        m.on_fetch(|_| {
            Ok(HttpResponse { status: 403, headers: vec![], body: br#"{"error":"different owner/device"}"#.to_vec() })
        });
        let error = f.rpc("crew.tasks.message", &json!({"taskId":"t_other","text":"a"})).unwrap_err().to_string();
        assert!(error.contains("403"));
        assert!(error.contains("\"ambiguous\":false"));
        assert_eq!(m.requests().len(), 1);
    }
    #[test]
    fn malformed_member_receipts_never_focus_or_claim_acceptance() {
        let m = setup(&["members:message"]);
        let mut f = Crew::default();
        for value in [
            json!({"item_id":7}),
            json!({"ok":false,"item_id":7,"duplicate":false}),
            json!({"ok":true,"item_id":7}),
            json!({"ok":true,"item_id":7,"duplicate":"false"}),
        ] {
            m.on_fetch(move |_| {
                Ok(HttpResponse { status: 200, headers: vec![], body: value.to_string().into_bytes() })
            });
            let error = f
                .rpc("crew.members.message", &json!({"memberId":"cm_a","text":"one","clientId":"stable"}))
                .unwrap_err()
                .to_string();
            assert!(error.contains("invalid_receipt"));
            assert!(error.contains("\"ambiguous\":true"));
        }
        assert!(m.view_messages().is_empty());
        assert!(m.revealed_views().is_empty());
        assert_eq!(m.requests().len(), 4);
        assert!(
            m.requests()
                .iter()
                .all(|r| serde_json::from_slice::<Value>(r.body.as_ref().unwrap()).unwrap()["client_id"] == "stable")
        );
    }
    #[test]
    fn task_control_conflict_may_follow_an_applied_action_and_remains_uncertain() {
        let m = setup(&["tasks:control"]);
        let mut f = Crew::default();
        m.on_fetch(|_| {
            Ok(HttpResponse {
                status: 409,
                headers: vec![],
                body: br#"{"error":"state update failed after command dispatch"}"#.to_vec(),
            })
        });
        for (method, params) in [
            ("crew.tasks.cancel", json!({"taskId":"t_a"})),
            ("crew.tasks.answer", json!({"taskId":"t_a","askId":"q","answers":[]})),
            ("crew.tasks.message", json!({"taskId":"t_a","text":"one"})),
        ] {
            let error = f.rpc(method, &params).unwrap_err().to_string();
            assert!(error.contains("\"ambiguous\":true"));
        }
        assert_eq!(m.requests().len(), 3);
    }

    #[test]
    fn member_answers_and_lifecycle_require_new_scopes_and_exact_explicit_inputs() {
        let m = setup(&["members:message"]);
        let mut f = Crew::default();
        for (method, params) in [
            ("crew.members.answer", json!({"askId":"crw_a","answers":[["Go ahead"]]})),
            ("crew.members.pause", json!({"memberId":"cm_a"})),
        ] {
            assert!(f.rpc(method, &params).is_err());
        }
        assert!(m.requests().is_empty());
        host::storage::set(
            METADATA,
            &json!({"origin":"http://127.0.0.1:1234","grant":{"scopes":["members:answer","members:control"]}})
                .to_string(),
        )
        .unwrap();
        for args in [
            json!({"askId":"crw_a"}),
            json!({"askId":"crw_a","text":""}),
            json!({"askId":"crw_a","answers":[[]]}),
            json!({"askId":"crw_a","answers":[["one"],["ignored"]]}),
            json!({"askId":"crw_a","answers":[["one"]],"text":"different"}),
            json!({"askId":"crw_a","text":"ü".repeat(1501)}),
            json!({"askId":"../a","answers":[]}),
        ] {
            assert!(f.rpc("crew.members.answer", &args).is_err());
        }
        assert!(f.rpc("crew.members.pause", &json!({"memberId":"cm_a","settings":{}})).is_err());
        assert!(m.requests().is_empty());
        f.rpc("crew.members.answer", &json!({"askId":"crw_a","answers":[["Go ahead"]]})).unwrap();
        f.rpc("crew.members.answer", &json!({"askId":"crw_a","answers":[]})).unwrap();
        f.rpc("crew.members.answer", &json!({"askId":"crw_a","text":"Explicit answer"})).unwrap();
        assert_eq!(body(&m, 0), json!({"answers":[["Go ahead"]]}));
        assert_eq!(body(&m, 1), json!({"answers":[]}));
        assert_eq!(body(&m, 2), json!({"text":"Explicit answer"}));
        m.on_fetch(|r| Ok(HttpResponse {status:200,headers:vec![],body:json!({"id":"cm_a","status":if r.url.ends_with("pause") {"paused"} else {"active"},"can_pause":false,"can_resume":true}).to_string().into_bytes()}));
        assert_eq!(f.rpc("crew.members.pause", &json!({"memberId":"cm_a"})).unwrap()["status"], "paused");
        assert_eq!(f.rpc("crew.members.resume", &json!({"memberId":"cm_a"})).unwrap()["status"], "active");
        assert_eq!(body(&m, 3), json!({}));
        assert_eq!(body(&m, 4), json!({}));
        assert_eq!(m.requests().len(), 5);
    }
    #[test]
    fn stale_member_answer_is_definite_but_uncertain_lifecycle_receipt_is_not_success() {
        let m = setup(&["members:answer", "members:control"]);
        let mut f = Crew::default();
        m.on_fetch(|_| {
            Ok(HttpResponse { status: 409, headers: vec![], body: br#"{"error":"ask is no longer open"}"#.to_vec() })
        });
        let error = f.rpc("crew.members.answer", &json!({"askId":"crw_a","answers":[]})).unwrap_err().to_string();
        assert!(error.contains("\"ambiguous\":false"));
        m.on_fetch(|_| {
            Ok(HttpResponse {
                status: 200,
                headers: vec![],
                body: br#"{"id":"other","status":"paused","can_pause":false,"can_resume":true}"#.to_vec(),
            })
        });
        let error = f.rpc("crew.members.pause", &json!({"memberId":"cm_a"})).unwrap_err().to_string();
        assert!(error.contains("invalid_receipt"));
        assert!(error.contains("\"ambiguous\":true"));
        assert_eq!(m.requests().len(), 2);
    }

    #[test]
    fn member_retry_uses_callers_stable_identity_and_receipt_without_extra_get() {
        let m = setup(&["members:message"]);
        let mut f = Crew::default();
        m.on_fetch(|r| {
            assert_eq!(r.method, "POST");
            Ok(HttpResponse {
                status: 200,
                headers: vec![],
                body: br#"{"ok":true,"item_id":7,"duplicate":true}"#.to_vec(),
            })
        });
        let args = json!({"memberId":"cm_a","text":"Review the question","clientId":"stable-id"});
        for _ in 0..2 {
            assert_eq!(f.rpc("crew.members.message", &args).unwrap(), json!({"ok":true,"itemId":7,"duplicate":true}));
        }
        assert_eq!(body(&m, 0), body(&m, 1));
        assert_eq!(body(&m, 0)["client_id"], "stable-id");
        assert_eq!(m.requests().len(), 2);
        assert!(!format!("{:?}", m.view_messages()).contains("fhu_"));
    }
}
