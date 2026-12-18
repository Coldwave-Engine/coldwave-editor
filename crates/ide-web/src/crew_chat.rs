//! Typed Crew chat operations. Authentication remains in the native document.
use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

pub const SCRIPT: &str = include_str!("crew-chat.js");
pub const CONTROLS: &str = include_str!("crew-chat-controls.js");
pub const MAX_RESPONSE_BYTES: usize = 850_000;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrewChatScope {
    pub root: String,
    pub account: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum CrewChatSelection {
    Member { root: String, account: String, member_id: String, draft: Option<String> },
    Task { root: String, account: String, task_id: String, handoff_id: String },
    NewTask { root: String, account: String, draft: Box<CrewTaskDraft>, handoff_id: String },
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum CrewTaskMode {
    Work,
    Plan,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum CrewTaskEffort {
    Low,
    Medium,
    High,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum CrewTaskSource {
    Describe {},
    Gitlab { issue_iid: u64 },
    Jira { jira_key: String },
    Mr { mr_url: String },
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrewTaskDraft {
    pub team: String,
    pub prompt: String,
    pub project_ids: Vec<u64>,
    pub mode: CrewTaskMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<CrewTaskSource>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<CrewTaskEffort>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_mr: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_fix: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_branch: Option<String>,
}
fn bounded_text(value: &str, limit: usize) -> bool {
    value.len() <= limit && !value.chars().any(char::is_control)
}
impl CrewTaskDraft {
    fn valid(&self, creating: bool) -> bool {
        let source_valid = match &self.source {
            None | Some(CrewTaskSource::Describe {}) => !creating || !self.prompt.trim().is_empty(),
            Some(CrewTaskSource::Gitlab { issue_iid }) => {
                *issue_iid > 0 && *issue_iid <= MAX_SAFE_INTEGER && !self.project_ids.is_empty()
            }
            Some(CrewTaskSource::Jira { jira_key }) => {
                !self.project_ids.is_empty()
                    && jira_key.len() <= 128
                    && jira_key.split_once('-').is_some_and(|(project, issue)| {
                        !project.is_empty()
                            && project.bytes().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_')
                            && !issue.is_empty()
                            && issue.bytes().all(|c| c.is_ascii_digit())
                    })
            }
            Some(CrewTaskSource::Mr { mr_url }) => {
                !mr_url.trim().is_empty() && bounded_text(mr_url, 2048) && matches!(self.mode, CrewTaskMode::Work)
            }
        };
        bounded_text(&self.team, 256)
            && (!creating || !self.team.trim().is_empty())
            && self.prompt.len() <= 16000
            && !self.prompt.contains('\0')
            && self.project_ids.len() <= 32
            && self.project_ids.iter().all(|id| *id > 0 && *id <= MAX_SAFE_INTEGER)
            && self.project_ids.iter().collect::<std::collections::HashSet<_>>().len() == self.project_ids.len()
            && self.model.as_ref().is_none_or(|value| bounded_text(value, 256))
            && self.device_id.as_ref().is_none_or(|value| value.is_empty() || identifier(value))
            && self.target_branch.as_ref().is_none_or(|value| bounded_text(value, 256))
            && source_valid
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(deny_unknown_fields)]
pub struct CrewChatAck {
    pub generation: String,
    pub batch: u32,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum CrewTaskSendMode {
    Message,
    Rework,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum CrewChatRequest {
    Members {
        query: String,
    },
    Member {
        member_id: String,
    },
    MemberAvatar {
        member_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        avatar_url: Option<String>,
    },
    Work {
        member_id: String,
    },
    Shifts {
        member_id: String,
    },
    Task {
        task_id: String,
    },
    TaskOptions {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        team: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        project_id: Option<u64>,
    },
    TaskCreate {
        input: CrewTaskDraft,
    },
    NewTaskHandoffComplete {
        handoff_id: String,
    },
    TaskSend {
        task_id: String,
        text: String,
        mode: CrewTaskSendMode,
    },
    TaskAnswer {
        task_id: String,
        ask_id: String,
        answers: Vec<Vec<String>>,
    },
    TaskHandoffComplete {
        task_id: String,
        handoff_id: String,
    },
    Send {
        member_id: String,
        text: String,
        client_id: String,
    },
    MemberAnswer {
        member_id: String,
        ask_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        answers: Option<Vec<Vec<String>>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
    },
    StreamStart {
        task_id: String,
        after: u64,
        subscription_id: String,
    },
    StreamPoll {
        subscription_id: String,
        ack: Option<CrewChatAck>,
    },
    StreamStop {
        subscription_id: String,
    },
    Controls {
        enabled: bool,
        label: String,
    },
    HandoffComplete {
        member_id: String,
        draft: String,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct CrewChatResponse {
    pub status: u16,
    #[specta(type = specta_typescript::Unknown)]
    pub body: Value,
}
pub fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && !matches!(value, "." | "..")
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}
pub fn avatar_path(value: &str) -> bool {
    let Some(rest) = value.strip_prefix("/crew-avatars/") else { return false };
    let Some(stem) = rest.strip_suffix(".png") else { return false };
    if stem.len() <= 9 {
        return false;
    }
    let (id, hash) = stem.split_at(stem.len() - 9);
    let Some(hash) = hash.strip_prefix('-') else { return false };
    identifier(id) && hash.len() == 8 && hash.bytes().all(|b| b.is_ascii_hexdigit())
}
impl CrewChatScope {
    pub fn validate(&self) -> IdeResult<()> {
        if self.root.is_empty()
            || self.root.len() > 32768
            || self.root.contains('\0')
            || self.account.trim().is_empty()
            || self.account.len() > 256
            || self.account.chars().any(char::is_control)
        {
            return Err(IdeError::invalid("Invalid Crew chat scope"));
        }
        Ok(())
    }
}
impl CrewChatRequest {
    pub fn validate(&self) -> IdeResult<()> {
        let valid = match self {
            Self::Members { query } => query.len() <= 200,
            Self::Member { member_id } | Self::Work { member_id } | Self::Shifts { member_id } => identifier(member_id),
            Self::MemberAvatar { member_id, avatar_url } => {
                identifier(member_id) && avatar_url.as_ref().is_none_or(|url| url.is_empty() || avatar_path(url))
            }
            Self::Task { task_id } => identifier(task_id),
            Self::TaskOptions { team, project_id } => {
                team.as_ref().is_none_or(|value| bounded_text(value, 256))
                    && project_id.is_none_or(|id| id > 0 && id <= MAX_SAFE_INTEGER)
            }
            Self::TaskCreate { input } => input.valid(true),
            Self::NewTaskHandoffComplete { handoff_id } => identifier(handoff_id),
            Self::TaskSend { task_id, text, .. } => {
                identifier(task_id) && !text.trim().is_empty() && text.len() <= 16000
            }
            Self::TaskAnswer { task_id, ask_id, answers } => {
                identifier(task_id)
                    && identifier(ask_id)
                    && !ask_id.starts_with("crw_")
                    && answers.len() <= 32
                    && answers.iter().all(|row| row.len() <= 32 && row.iter().all(|answer| answer.len() <= 4000))
                    && answers.iter().flatten().map(String::len).sum::<usize>() <= 16000
            }
            Self::TaskHandoffComplete { task_id, handoff_id } => identifier(task_id) && identifier(handoff_id),
            Self::Send { member_id, text, client_id } => {
                identifier(member_id) && identifier(client_id) && !text.trim().is_empty() && text.len() <= 16000
            }
            Self::MemberAnswer { member_id, ask_id, answers, text } => {
                identifier(member_id)
                    && identifier(ask_id)
                    && match (answers, text) {
                        (Some(rows), None) => {
                            rows.is_empty()
                                || (rows.len() == 1
                                    && rows[0].len() == 1
                                    && !rows[0][0].trim().is_empty()
                                    && rows[0][0].len() <= 3000)
                        }
                        (None, Some(value)) => !value.trim().is_empty() && value.len() <= 3000,
                        _ => false,
                    }
            }
            Self::StreamStart { task_id, after, subscription_id } => {
                identifier(task_id) && identifier(subscription_id) && *after <= MAX_SAFE_INTEGER
            }
            Self::StreamPoll { subscription_id, ack } => {
                identifier(subscription_id) && ack.as_ref().is_none_or(|a| identifier(&a.generation) && a.batch > 0)
            }
            Self::StreamStop { subscription_id } => identifier(subscription_id),
            Self::HandoffComplete { member_id, draft } => identifier(member_id) && draft.len() <= 16000,
            Self::Controls { label, .. } => {
                !label.trim().is_empty() && label.len() <= 256 && !label.chars().any(char::is_control)
            }
        };
        if valid { Ok(()) } else { Err(IdeError::invalid("Invalid Crew chat operation")) }
    }
}
pub fn response(raw: &str, request: &CrewChatRequest) -> IdeResult<CrewChatResponse> {
    if raw.len() > MAX_RESPONSE_BYTES {
        return Err(IdeError::invalid("Crew chat response is too large"));
    }
    let response: CrewChatResponse =
        serde_json::from_str(raw).map_err(|_| IdeError::invalid("Invalid Crew chat response"))?;
    if response.status > 599 {
        return Err(IdeError::invalid("Invalid Crew chat status"));
    }
    if matches!(request, CrewChatRequest::Send { .. }) && response.status == 200 {
        let body = &response.body;
        if body["ok"] != true
            || !body["item_id"].as_u64().is_some_and(|id| id > 0 && id <= MAX_SAFE_INTEGER)
            || !body["duplicate"].is_boolean()
        {
            return Err(IdeError::invalid("Crew did not confirm message acceptance"));
        }
    }
    if matches!(
        request,
        CrewChatRequest::TaskSend { .. } | CrewChatRequest::TaskAnswer { .. } | CrewChatRequest::MemberAnswer { .. }
    ) && response.status == 200
        && response.body["ok"] != true
    {
        return Err(IdeError::invalid("Crew did not confirm message acceptance"));
    }
    if matches!(request, CrewChatRequest::TaskCreate { .. })
        && response.status == 200
        && !response.body["id"].as_str().is_some_and(identifier)
    {
        return Err(IdeError::invalid("Crew did not confirm task creation"));
    }
    if matches!(request, CrewChatRequest::MemberAvatar { .. }) && response.status == 200 {
        let valid = match response.body.get("avatarDataUrl") {
            Some(Value::Null) | None => true,
            Some(Value::String(data_url)) => {
                data_url.starts_with("data:image/png;base64,") && data_url.len() <= 350_000
            }
            _ => false,
        };
        if !valid {
            return Err(IdeError::invalid("Invalid Crew avatar payload"));
        }
    }
    Ok(response)
}

pub fn selection(raw: &str, scope: &CrewChatScope) -> IdeResult<Option<CrewChatSelection>> {
    scope.validate()?;
    let invalid = || IdeError::invalid("Invalid Crew chat selection");
    if raw.len() > MAX_RESPONSE_BYTES {
        return Err(invalid());
    }
    let response: CrewChatResponse = serde_json::from_str(raw).map_err(|_| invalid())?;
    if response.status != 200 {
        return Err(invalid());
    }
    let body = response.body;
    if body.is_null() {
        return Ok(None);
    }
    if body["account"].as_str() != Some(scope.account.as_str()) {
        return Err(invalid());
    }
    let root = scope.root.clone();
    let account = scope.account.clone();
    match body["kind"].as_str() {
        Some("task") => {
            let task_id = body["taskId"].as_str().filter(|id| identifier(id)).ok_or_else(invalid)?.to_owned();
            let handoff_id = body["handoffId"].as_str().filter(|id| identifier(id)).ok_or_else(invalid)?.to_owned();
            Ok(Some(CrewChatSelection::Task { root, account, task_id, handoff_id }))
        }
        Some("newTask") => {
            let handoff_id = body["handoffId"].as_str().filter(|id| identifier(id)).ok_or_else(invalid)?.to_owned();
            let draft: CrewTaskDraft = serde_json::from_value(body["draft"].clone()).map_err(|_| invalid())?;
            if !draft.valid(false) {
                return Err(invalid());
            }
            Ok(Some(CrewChatSelection::NewTask { root, account, draft: Box::new(draft), handoff_id }))
        }
        Some("member") | None => {
            let member_id = body["memberId"].as_str().filter(|id| identifier(id)).ok_or_else(invalid)?.to_owned();
            let draft = match body.get("draft") {
                None => None,
                Some(value) => Some(value.as_str().filter(|s| s.len() <= 16000).ok_or_else(invalid)?.to_owned()),
            };
            Ok(Some(CrewChatSelection::Member { root, account, member_id, draft }))
        }
        _ => Err(invalid()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn operations_reject_arbitrary_paths_and_unsafe_payloads() {
        for id in ["", "..", "../logout", "a/b", "a%2Fb", "a?x"] {
            assert!(!identifier(id));
        }
        assert!(identifier("member-1"));
        assert!(
            serde_json::from_value::<CrewChatRequest>(serde_json::json!({"kind":"request","path":"/api/logout"}))
                .is_err()
        );
        assert!(
            serde_json::from_value::<CrewChatRequest>(
                serde_json::json!({"kind":"member","memberId":"a","url":"https://example.com"})
            )
            .is_err()
        );
        let mut request =
            CrewChatRequest::Send { member_id: "m".into(), text: "文".repeat(5333), client_id: "stable".into() };
        assert!(request.validate().is_ok());
        if let CrewChatRequest::Send { text, .. } = &mut request {
            text.push('文');
        }
        assert!(request.validate().is_err());
    }
    #[test]
    fn acceptance_requires_a_complete_safe_receipt() {
        let request = CrewChatRequest::Send { member_id: "m".into(), text: "hello".into(), client_id: "same".into() };
        for body in [
            serde_json::json!({"ok":true,"item_id":0,"duplicate":false}),
            serde_json::json!({"ok":true,"item_id":1}),
            serde_json::json!({"ok":true,"item_id":9007199254740992u64,"duplicate":false}),
        ] {
            assert!(response(&serde_json::json!({"status":200,"body":body}).to_string(), &request).is_err());
        }
        assert!(response(r#"{"status":200,"body":{"ok":true,"item_id":7,"duplicate":true}}"#, &request).is_ok());
        assert!(response(r#"{"status":401,"body":{"code":"authorization_changed"}}"#, &request).is_ok());
    }
    #[test]
    fn handoff_completion_is_typed_and_bounds_utf8_drafts() {
        let request = CrewChatRequest::HandoffComplete { member_id: "m".into(), draft: "文".repeat(5333) };
        assert!(request.validate().is_ok());
        assert_eq!(serde_json::to_value(&request).unwrap()["kind"], "handoffComplete");
        assert!(
            CrewChatRequest::HandoffComplete { member_id: "m".into(), draft: "文".repeat(5334) }.validate().is_err()
        );
        assert!(
            CrewChatRequest::HandoffComplete { member_id: "../m".into(), draft: String::new() }.validate().is_err()
        );
        assert!(CrewChatRequest::HandoffComplete { member_id: "m".into(), draft: String::new() }.validate().is_ok());
    }
    #[test]
    fn member_search_bounds_utf8_query_without_allowing_other_routes() {
        assert!(CrewChatRequest::Members { query: String::new() }.validate().is_ok());
        assert!(CrewChatRequest::Members { query: "文".repeat(66) }.validate().is_ok());
        assert!(CrewChatRequest::Members { query: "文".repeat(67) }.validate().is_err());
        assert!(
            serde_json::from_value::<CrewChatRequest>(
                serde_json::json!({"kind":"members","query":"a","path":"/api/logout"})
            )
            .is_err()
        );
    }
    #[test]
    fn request_wire_format_is_camel_case() {
        let request =
            CrewChatRequest::StreamStart { task_id: "task".into(), after: 12, subscription_id: "stream".into() };
        assert_eq!(
            serde_json::to_value(request).unwrap(),
            serde_json::json!({"kind":"streamStart","taskId":"task","after":12,"subscriptionId":"stream"})
        );
    }
    #[test]
    fn task_writes_have_explicit_modes_and_bounded_answers() {
        for payload in [
            serde_json::json!({"kind":"taskSend","taskId":"t","text":"hello","mode":"message"}),
            serde_json::json!({"kind":"taskSend","taskId":"t","text":"hello","mode":"rework"}),
            serde_json::json!({"kind":"taskAnswer","taskId":"t","askId":"a","answers":[["Yes"],["Details"]]}),
            serde_json::json!({"kind":"taskAnswer","taskId":"t","askId":"a","answers":[]}),
        ] {
            let request: CrewChatRequest = serde_json::from_value(payload.clone()).unwrap();
            assert!(request.validate().is_ok());
            assert_eq!(serde_json::to_value(request).unwrap(), payload);
        }
        for payload in [
            serde_json::json!({"kind":"taskSend","taskId":"t","text":"hello"}),
            serde_json::json!({"kind":"taskSend","taskId":"t","text":"hello","mode":"approve"}),
            serde_json::json!({"kind":"taskAnswer","taskId":"t","askId":"a","answers":[1]}),
        ] {
            assert!(serde_json::from_value::<CrewChatRequest>(payload).is_err());
        }
        for (ask_id, answers) in [
            ("../a", vec![]),
            ("crw_approval", vec![]),
            ("a", vec![vec!["x".into()]; 33]),
            ("a", vec![vec!["x".into(); 33]]),
            ("a", vec![vec!["文".repeat(1334)]]),
            ("a", vec![vec!["x".repeat(4000); 5]]),
        ] {
            assert!(
                CrewChatRequest::TaskAnswer { task_id: "t".into(), ask_id: ask_id.into(), answers }.validate().is_err()
            );
        }
        assert!(
            CrewChatRequest::TaskSend {
                task_id: "t".into(), text: "文".repeat(5334), mode: CrewTaskSendMode::Message
            }
            .validate()
            .is_err()
        );
    }
    #[test]
    fn task_acceptance_requires_explicit_confirmation_without_member_receipt_fields() {
        for request in [
            CrewChatRequest::TaskSend { task_id: "t".into(), text: "hello".into(), mode: CrewTaskSendMode::Message },
            CrewChatRequest::TaskAnswer { task_id: "t".into(), ask_id: "a".into(), answers: vec![] },
        ] {
            assert!(response(r#"{"status":200,"body":{"ok":true}}"#, &request).is_ok());
            for raw in [r#"{"status":200,"body":{}}"#, r#"{"status":200,"body":{"ok":"true"}}"#] {
                assert!(response(raw, &request).is_err());
            }
            assert!(response(r#"{"status":0,"body":{"code":"acceptance_unconfirmed"}}"#, &request).is_ok());
        }
    }
    #[test]
    fn task_selection_uses_trusted_scope_and_requires_exact_account_and_handoff_token() {
        let scope = CrewChatScope { root: "/trusted".into(), account: "alice".into() };
        let payload =
            serde_json::json!({"kind":"task","taskId":"t","handoffId":"token","account":"alice","root":"/untrusted"});
        let parse = |body: Value| selection(&serde_json::json!({"status":200,"body":body}).to_string(), &scope);
        let selected = parse(payload.clone()).unwrap().unwrap();
        assert_eq!(
            serde_json::to_value(selected).unwrap(),
            serde_json::json!({"kind":"task","taskId":"t","handoffId":"token","account":"alice","root":"/trusted"})
        );
        for (key, value) in [("account", "bob"), ("taskId", "../t"), ("handoffId", ""), ("kind", "request")] {
            let mut invalid = payload.clone();
            invalid[key] = value.into();
            assert!(parse(invalid).is_err());
        }
        let mut missing = payload;
        missing.as_object_mut().unwrap().remove("handoffId");
        assert!(parse(missing).is_err());
        assert!(parse(Value::Null).unwrap().is_none());
        assert!(selection(r#"{"status":403,"body":null}"#, &scope).is_err());
    }
    #[test]
    fn member_selection_compatibility_and_task_ack_are_bounded() {
        let scope = CrewChatScope { root: "/trusted".into(), account: "alice".into() };
        let selected =
            selection(r#"{"status":200,"body":{"memberId":"m","account":"alice","draft":"unsent"}}"#, &scope)
                .unwrap()
                .unwrap();
        assert!(matches!(selected, CrewChatSelection::Member { draft: Some(value), .. } if value == "unsent"));
        let request = CrewChatRequest::TaskHandoffComplete { task_id: "t".into(), handoff_id: "token".into() };
        assert!(request.validate().is_ok());
        assert_eq!(
            serde_json::to_value(request).unwrap(),
            serde_json::json!({"kind":"taskHandoffComplete","taskId":"t","handoffId":"token"})
        );
        assert!(
            CrewChatRequest::TaskHandoffComplete { task_id: "t".into(), handoff_id: "../token".into() }
                .validate()
                .is_err()
        );
    }
    fn draft_value() -> Value {
        serde_json::json!({"team":"team","prompt":"Implement it","projectIds":[42],"mode":"work"})
    }
    #[test]
    fn task_creation_wire_format_and_source_constraints_are_enforced() {
        for source in [
            serde_json::json!({"kind":"describe"}),
            serde_json::json!({"kind":"gitlab","issueIid":7}),
            serde_json::json!({"kind":"jira","jiraKey":"DEV-1"}),
            serde_json::json!({"kind":"mr","mrUrl":"https://gitlab.example.test/team/repo!1"}),
        ] {
            let mut input = draft_value();
            input["source"] = source;
            let payload = serde_json::json!({"kind":"taskCreate","input":input});
            let request: CrewChatRequest = serde_json::from_value(payload.clone()).unwrap();
            assert!(request.validate().is_ok());
            assert_eq!(serde_json::to_value(request).unwrap(), payload);
        }
        for (key, value) in [
            ("team", serde_json::json!("")),
            ("prompt", serde_json::json!(" ")),
            ("projectIds", serde_json::json!([0])),
            ("projectIds", serde_json::json!([42, 42])),
            ("projectIds", serde_json::json!([9007199254740992u64])),
            ("prompt", serde_json::json!("文".repeat(5334))),
            ("source", serde_json::json!({"kind":"gitlab","issueIid":0})),
            ("source", serde_json::json!({"kind":"jira","jiraKey":"../DEV-1"})),
            ("targetBranch", serde_json::json!("main\nother")),
        ] {
            let mut input = draft_value();
            input[key] = value;
            let request: CrewChatRequest =
                serde_json::from_value(serde_json::json!({"kind":"taskCreate","input":input})).unwrap();
            assert!(request.validate().is_err(), "{key}");
        }
        for extra in [
            serde_json::json!({"owner":"bob"}),
            serde_json::json!({"source":{"kind":"describe","url":"https://example.com"}}),
        ] {
            let mut input = draft_value();
            input.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            assert!(
                serde_json::from_value::<CrewChatRequest>(serde_json::json!({"kind":"taskCreate","input":input}))
                    .is_err()
            );
        }
        let request: CrewChatRequest =
            serde_json::from_value(serde_json::json!({"kind":"taskCreate","input":draft_value()})).unwrap();
        assert!(response(r#"{"status":200,"body":{"id":"task-1"}}"#, &request).is_ok());
        assert!(response(r#"{"status":200,"body":{"id":"../task"}}"#, &request).is_err());
        assert!(response(r#"{"status":200,"body":{}}"#, &request).is_err());
    }
    #[test]
    fn new_task_selection_preserves_unsent_draft_with_trusted_scope_and_exact_ack() {
        let scope = CrewChatScope { root: "/trusted".into(), account: "alice".into() };
        let draft = serde_json::json!({"team":"","prompt":"","projectIds":[],"mode":"work"});
        let body =
            serde_json::json!({"kind":"newTask","draft":draft,"handoffId":"token","account":"alice","root":"/other"});
        let parse = |body: Value| selection(&serde_json::json!({"status":200,"body":body}).to_string(), &scope);
        let value = serde_json::to_value(parse(body.clone()).unwrap().unwrap()).unwrap();
        assert_eq!(value["root"], "/trusted");
        assert_eq!(value["draft"], draft);
        for (key, value) in [
            ("account", serde_json::json!("bob")),
            ("handoffId", serde_json::json!("../token")),
            ("draft", serde_json::json!({"team":"","prompt":"","projectIds":[],"mode":"work","owner":"bob"})),
        ] {
            let mut invalid = body.clone();
            invalid[key] = value;
            assert!(parse(invalid).is_err());
        }
        let request = CrewChatRequest::NewTaskHandoffComplete { handoff_id: "token".into() };
        assert!(request.validate().is_ok());
        assert_eq!(
            serde_json::to_value(request).unwrap(),
            serde_json::json!({"kind":"newTaskHandoffComplete","handoffId":"token"})
        );
        let options: CrewChatRequest = serde_json::from_value(serde_json::json!({"kind":"taskOptions"})).unwrap();
        assert!(options.validate().is_ok());
        assert_eq!(serde_json::to_value(options).unwrap(), serde_json::json!({"kind":"taskOptions"}));
        assert!(CrewChatRequest::TaskOptions { team: Some("a\nb".into()), project_id: None }.validate().is_err());
        assert!(CrewChatRequest::TaskOptions { team: None, project_id: Some(0) }.validate().is_err());
    }
    #[test]
    fn member_answer_enforces_single_choice_or_explicit_text_or_dismissal() {
        for payload in [
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1","answers":[["Give it"]]}),
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1","answers":[]}),
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1","text":"Go ahead"}),
        ] {
            let request: CrewChatRequest = serde_json::from_value(payload.clone()).unwrap();
            assert!(request.validate().is_ok());
            assert_eq!(serde_json::to_value(&request).unwrap(), payload);
            assert!(response(r#"{"status":200,"body":{"ok":true}}"#, &request).is_ok());
            assert!(response(r#"{"status":200,"body":{}}"#, &request).is_err());
        }
        for invalid in [
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1"}),
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1","text":"   "}),
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1","answers":[[]]}),
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1","answers":[["a","b"]]}),
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1","answers":[["a"],["b"]]}),
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1","answers":[["a"]],"text":"b"}),
            serde_json::json!({"kind":"memberAnswer","memberId":"../m","askId":"crw_1","answers":[]}),
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"../crw","answers":[]}),
            serde_json::json!({"kind":"memberAnswer","memberId":"m","askId":"crw_1","text":"文".repeat(1001)}),
        ] {
            let request: CrewChatRequest = serde_json::from_value(invalid).unwrap();
            assert!(request.validate().is_err());
        }
    }
}
