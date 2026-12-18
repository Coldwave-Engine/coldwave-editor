//! Only the host owns the socket and bearer; the view receives bounded task events.
use super::{SECRET, failure, field, identifier, invalid, metadata, origin, selected_team};
use openidea_plugin::{Error, Event, EventKind, HttpRequest, Invocation, host};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

const MAX_FRAME: usize = 1 << 20;
const MAX_CURSOR: u64 = (1 << 53) - 1;
const MAX_STREAMS: usize = 4;

pub(super) fn supported(base: &str) -> Result<bool, Error> {
    let response = host::fetch(
        &HttpRequest {
            method: "GET".into(),
            url: format!("{base}/api/native/v1/capabilities"),
            headers: vec![("Accept".into(), "application/json".into())],
            body: None,
            timeout_ms: Some(2_000),
        }
        .no_redirects(),
    )
    .map_err(|_| failure("transport", 0, false))?;
    if response.status != 200 || response.body.len() > 128 * 1024 {
        return Err(failure("invalid_capabilities", response.status, false));
    }
    let value: Value =
        serde_json::from_slice(&response.body).map_err(|_| failure("invalid_capabilities", response.status, false))?;
    if value["version"] != 1 {
        return Err(failure("invalid_capabilities", response.status, false));
    }
    match value["streams"].as_bool() {
        Some(false) => Ok(false),
        Some(true) if value["stream_transport"] == "websocket-binary-v1" => Ok(true),
        _ => Err(failure("invalid_capabilities", response.status, false)),
    }
}

fn authority() -> Result<(String, String), Error> {
    let base = origin()?;
    let meta = metadata()?;
    if meta["origin"] != base || !host::secret_is_set(SECRET) {
        return Err(failure("not_connected", 401, false));
    }
    if !meta["grant"]["scopes"].as_array().is_some_and(|s| s.iter().any(|v| v == "crew:read")) {
        return Err(failure("authorization_changed", 403, false));
    }
    Ok((base, json!({"metadata":meta,"team":selected_team()?}).to_string()))
}

struct Active {
    task_id: String,
    authority: String,
    socket: host::WebSocket,
    cursor: u64,
}

#[derive(Default)]
pub(super) struct Streams {
    active: BTreeMap<String, Active>,
}

impl Streams {
    pub(super) fn start(&mut self, params: &Value, ctx: &Invocation) -> Result<Value, Error> {
        if !params.as_object().is_some_and(|v| v.len() == 3) {
            return Err(invalid("expected taskId, after and subscriptionId"));
        }
        let task_id = identifier(field(params, "taskId")?)?;
        let subscription = identifier(field(params, "subscriptionId")?)?;
        let after = cursor(&params["after"])?;
        if self.active.contains_key(subscription) || self.active.len() >= MAX_STREAMS {
            return Err(invalid("Crew stream subscription already exists or limit reached"));
        }
        let (base, authority) = authority()?;
        let project = ctx.project().ok_or_else(|| invalid("open a Coldwave project before streaming Crew activity"))?;
        if !supported(&base)? {
            return Err(failure("unsupported", 0, false));
        }
        host::subscribe(EventKind::WebsocketReady)?;
        let scheme = if base.starts_with("https://") { "wss" } else { "ws" };
        let host_part = base.split_once("://").ok_or_else(|| invalid("invalid Crew origin"))?.1;
        let socket = host::WebSocket::connect(
            &project,
            &host::WebSocketRequest {
                url: format!("{scheme}://{host_part}/api/native/v1/tasks/{task_id}/events?after={after}"),
                headers: vec![("Authorization".into(), "Bearer {{secret:access-token}}".into())],
                subprotocol: String::new(),
            },
        )
        .map_err(|_| failure("stream_connect", 0, false))?;
        self.active.insert(subscription.into(), Active { task_id: task_id.into(), authority, socket, cursor: after });
        Ok(json!({"subscriptionId":subscription,"taskId":task_id}))
    }

    pub(super) fn stop(&mut self, params: &Value) -> Result<Value, Error> {
        if !params.as_object().is_some_and(|v| v.len() == 1) {
            return Err(invalid("expected subscriptionId"));
        }
        let id = identifier(field(params, "subscriptionId")?)?;
        self.finish(id, "closed");
        Ok(json!({}))
    }

    pub(super) fn clear(&mut self) {
        for (id, stream) in std::mem::take(&mut self.active) {
            closed(&id, &stream.task_id, "authorization_changed");
        }
    }

    fn finish(&mut self, id: &str, code: &str) {
        if let Some(stream) = self.active.remove(id) {
            closed(id, &stream.task_id, code);
        }
    }

    pub(super) fn events(&mut self, events: &[Event]) {
        for event in events {
            let Event::WebSocketReady(ready) = event else { continue };
            if ready.plugin_id != "coldwave.crew" {
                continue;
            }
            let Some(id) =
                self.active.iter().find(|(_, s)| s.socket.id() == ready.connection).map(|(id, _)| id.clone())
            else {
                continue;
            };
            let stream = self.active.get_mut(&id).unwrap();
            if !authority().is_ok_and(|(_, current)| current == stream.authority) {
                self.finish(&id, "authorization_changed");
                continue;
            }
            if let Some(code) = drain(stream, &id) {
                self.finish(&id, code);
            }
        }
    }
}

fn drain(stream: &mut Active, id: &str) -> Option<&'static str> {
    // `closed` can accompany a partial final batch. The host accepts at most
    // 256 buffered messages; one extra drain handles an exactly full last batch.
    for _ in 0..=8 {
        let Ok(batch) = stream.socket.drain(32) else { return Some("closed") };
        let count = batch.messages.len();
        for bytes in batch.messages {
            match frame(&bytes, &stream.task_id, &mut stream.cursor) {
                Ok(Some(value)) => {
                    let resync = value["type"] == "resync_required";
                    let message = json!({"version":1,"type":"crew.stream","subscriptionId":id,"taskId":stream.task_id,"event":value});
                    if host::post_view_message("crew", &message.to_string()).is_err() {
                        return Some("closed");
                    }
                    if resync {
                        return Some("resync_required");
                    }
                }
                Ok(None) => {}
                Err(_) => return Some("invalid_frame"),
            }
        }
        if !batch.closed {
            return None;
        }
        if count < 32 {
            return Some("closed");
        }
    }
    Some("closed")
}

fn closed(subscription: &str, task: &str, code: &str) {
    let _ = host::post_view_message(
        "crew",
        &json!({"version":1,"type":"crew.stream.closed","subscriptionId":subscription,"taskId":task,"code":code})
            .to_string(),
    );
}

fn cursor(value: &Value) -> Result<u64, Error> {
    value.as_u64().filter(|n| *n <= MAX_CURSOR).ok_or_else(|| invalid("invalid Crew stream cursor"))
}

fn strings(source: &Value, keys: &[&str]) -> Result<Value, Error> {
    let source = source.as_object().ok_or_else(|| invalid("invalid Crew event"))?;
    let mut out = Map::new();
    for key in keys {
        if let Some(value) = source.get(*key) {
            if !value.is_string() {
                return Err(invalid("invalid Crew event text"));
            }
            out.insert((*key).into(), value.clone());
        }
    }
    Ok(Value::Object(out))
}

fn array(value: &Value, limit: usize) -> Result<&[Value], Error> {
    value
        .as_array()
        .filter(|values| values.len() <= limit)
        .map(Vec::as_slice)
        .ok_or_else(|| invalid("invalid Crew ask choices"))
}

fn ask_payload(value: &Value) -> Result<Value, Error> {
    let mut out = strings(value, &["id", "type", "title"])?;
    field(&out, "id")?;
    if let Some(options) = value.get("options") {
        let options = array(options, 64)?;
        if options.iter().any(|option| !option.is_string()) {
            return Err(invalid("invalid Crew permission choice"));
        }
        out["options"] = json!(options);
    }
    if let Some(questions) = value.get("questions") {
        let mut projected = Vec::new();
        for question in array(questions, 32)? {
            let mut item = strings(question, &["question", "header"])?;
            field(&item, "question")?;
            if let Some(options) = question.get("options") {
                let mut choices = Vec::new();
                for option in array(options, 64)? {
                    let choice = strings(option, &["label", "description"])?;
                    field(&choice, "label")?;
                    choices.push(choice);
                }
                item["options"] = json!(choices);
            }
            for key in ["multiple", "custom"] {
                if let Some(flag) = question.get(key) {
                    if !flag.is_boolean() {
                        return Err(invalid("invalid Crew question flag"));
                    }
                    item[key] = flag.clone();
                }
            }
            projected.push(item);
        }
        out["questions"] = json!(projected);
    }
    Ok(out)
}

fn frame(bytes: &[u8], task: &str, last: &mut u64) -> Result<Option<Value>, Error> {
    if bytes.len() > MAX_FRAME {
        return Err(invalid("Crew stream frame too large"));
    }
    let value: Value = serde_json::from_slice(bytes).map_err(|_| invalid("invalid Crew stream frame"))?;
    if value["version"] != 1 || value["task_id"] != task {
        return Err(invalid("Crew stream identity changed"));
    }
    let id = cursor(&value["id"])?;
    let position = cursor(&value["cursor"])?;
    let kind = field(&value, "type")?;
    let mut out = json!({"version":1,"type":kind,"task_id":task,"id":id,"cursor":position});
    match kind {
        "event" => {
            let raw = &value["event"];
            let mut event =
                strings(raw, &["kind", "text", "status", "at", "part_id", "msg_id", "role", "agent", "parent"])?;
            if field(&event, "kind")?.len() > 128 {
                return Err(invalid("invalid Crew event kind"));
            }
            let delta = match raw.get("delta") {
                Some(v) => v.as_bool().ok_or_else(|| invalid("invalid Crew event delta"))?,
                None => false,
            };
            event["delta"] = json!(delta);
            if let Some(tool) = raw.get("tool").filter(|v| !v.is_null()) {
                event["tool"] = strings(tool, &["name", "call_id", "title", "status", "output"])?;
            }
            if let Some(ask) = raw.get("ask").filter(|v| !v.is_null()) {
                event["ask"] = ask_payload(ask)?;
            }
            if !delta {
                if id == 0 {
                    return Err(invalid("durable Crew event has no ID"));
                }
                if id <= *last {
                    return Ok(None);
                }
                *last = id;
            }
            out["event"] = event;
        }
        "replayed" | "heartbeat" if id == 0 && position == *last => {}
        "resync_required" if id == 0 => {
            let reason = field(&value, "reason")?;
            if !["replay_limit", "overflow", "event_too_large", "out_of_order"].contains(&reason) {
                return Err(invalid("unknown Crew resync reason"));
            }
            out["reason"] = json!(reason);
        }
        _ => return Err(invalid("unsupported Crew stream frame")),
    }
    Ok(Some(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Crew, METADATA, status};
    use openidea_plugin::{
        HttpResponse, Plugin, WebSocketReady,
        mock::MockHost,
        views::{ViewEvent, Views},
    };

    fn setup() -> (MockHost, Crew) {
        let m = MockHost::install().with_capabilities(&["storage", "secrets", "events", "net:127.0.0.1"]);
        m.declare_secret(SECRET);
        m.set_secret(SECRET, "fhu_host_only_fixture");
        m.set_setting("origin", "\"http://127.0.0.1:1234\"");
        host::storage::set(
            METADATA,
            &json!({"origin":"http://127.0.0.1:1234","grant":{"username":"fixture","scopes":["crew:read"]}})
                .to_string(),
        )
        .unwrap();
        m.on_fetch(|req| {
            assert_eq!(req.method, "GET");
            let value = if req.url.ends_with("/capabilities") {
                assert_eq!(req.timeout_ms, Some(2_000));
                assert!(!req.headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("authorization")));
                assert!(req.headers.iter().any(|(k, v)| k == "X-OpenIDEA-Redirect-Policy" && v == "error"));
                json!({"version":1,"streams":true,"stream_transport":"websocket-binary-v1"})
            } else {
                json!({"native_grant":{"username":"fixture"}})
            };
            Ok(HttpResponse { status: 200, headers: vec![], body: value.to_string().into_bytes() })
        });
        let mut crew = Crew::default();
        crew.activate(&m.context("coldwave.crew")).unwrap();
        (m, crew)
    }
    fn start(m: &MockHost, f: &mut Crew, id: &str, after: u64) -> u64 {
        let result =
            f.streams.start(&json!({"taskId":"t_fixture","after":after,"subscriptionId":id}), &m.invocation()).unwrap();
        assert_eq!(result, json!({"taskId":"t_fixture","subscriptionId":id}));
        m.websockets().last().unwrap().id
    }
    fn ready(m: &MockHost, f: &mut Crew, socket: u64, value: Value) {
        m.push_websocket_message(socket, value.to_string().as_bytes()).unwrap();
        f.handle_events(
            &[Event::WebSocketReady(WebSocketReady { plugin_id: "coldwave.crew".into(), connection: socket })],
            &m.invocation(),
        );
    }
    fn event(id: u64, delta: bool, text: &str) -> Value {
        json!({"version":1,"type":"event","task_id":"t_fixture","id":id,"cursor":0,"event":{"kind":"text","part_id":"part","text":text,"delta":delta}})
    }
    fn messages(m: &MockHost) -> Vec<Value> {
        m.view_messages().iter().map(|(_, s)| serde_json::from_str(s).unwrap()).collect()
    }

    #[test]
    fn bridge_connects_only_canonical_task_using_host_secret_and_no_project_read() {
        let (m, mut f) = setup();
        f.handle("crew", ViewEvent::Message(json!({"version":1,"id":"rpc1","method":"crew.stream.start","params":{"taskId":"t_fixture","after":7,"subscriptionId":"sub1"}}).to_string()), &m.invocation()).unwrap();
        let socket = &m.websockets()[0];
        assert_eq!(socket.request.url, "ws://127.0.0.1:1234/api/native/v1/tasks/t_fixture/events?after=7");
        assert_eq!(socket.request.headers, [("Authorization".into(), "Bearer fhu_host_only_fixture".into())]);
        assert!(socket.sent.is_empty());
        assert_eq!(messages(&m)[0]["result"], json!({"taskId":"t_fixture","subscriptionId":"sub1"}));
        assert!(!format!("{:?}", m.view_messages()).contains("fhu_"));
        assert!(!format!("{:?}", m.storage()).contains("fhu_"));
        assert_eq!(status().unwrap()["capabilities"]["taskStream"], true);
    }

    #[test]
    fn durable_duplicate_is_ignored_but_each_same_cursor_delta_is_forwarded() {
        let (m, mut f) = setup();
        let socket = start(&m, &mut f, "sub", 2);
        ready(&m, &mut f, socket, event(2, false, "old"));
        ready(&m, &mut f, socket, event(2, true, "hello"));
        ready(&m, &mut f, socket, event(2, true, " world"));
        ready(&m, &mut f, socket, event(3, false, "hello world"));
        ready(&m, &mut f, socket, event(3, false, "duplicate"));
        ready(&m, &mut f, socket, json!({"version":1,"type":"replayed","task_id":"t_fixture","id":0,"cursor":3}));
        let output = messages(&m);
        assert_eq!(output.len(), 4);
        assert_eq!(output[0]["event"]["event"]["text"], "hello");
        assert_eq!(output[1]["event"]["event"]["text"], " world");
        assert_eq!(f.streams.active["sub"].cursor, 3);
        assert_eq!(output[3]["event"]["type"], "replayed");
        assert!(!m.websockets()[0].closed);
    }

    #[test]
    fn event_boundary_strips_unknown_metadata_and_nested_tool_inputs() {
        let (m, mut f) = setup();
        let socket = start(&m, &mut f, "sub", 0);
        let mut value = event(1, false, "known");
        value["unknown"] = json!("server-extra");
        value["event"]["meta"] = json!({"private":"not a view contract"});
        value["event"]["tool"] =
            json!({"name":"test","call_id":"call","output":"output","input":{"token":"do-not-forward"}});
        ready(&m, &mut f, socket, value);
        let output = messages(&m)[0].to_string();
        assert!(output.contains("output"));
        for omitted in ["server-extra", "not a view contract", "do-not-forward"] {
            assert!(!output.contains(omitted));
        }
    }

    #[test]
    fn permission_and_structured_questions_preserve_only_actual_choices() {
        let (m, mut f) = setup();
        let socket = start(&m, &mut f, "sub", 0);
        let permission = json!({"id":"permission-1","type":"permission","title":"Allow the command?","options":["Allow once","Reject"]});
        let question = json!({"id":"question-1","type":"question","title":"Choose the test scope","questions":[
            {"question":"Which suites?","header":"Suites","options":[{"label":"Unit","description":"Fast tests"},{"label":"Integration"}],"multiple":true,"custom":false},
            {"question":"What should be documented?","options":[],"multiple":false,"custom":true},
            {"question":"Confirm the repository","options":[{"label":"Current checkout"}]}
        ]});
        for (id, expected) in [(1, permission), (2, question)] {
            let mut value = event(id, false, "");
            value["event"]["kind"] = json!("ask");
            value["event"]["ask"] = expected.clone();
            value["event"]["ask"]["private"] = json!("do-not-forward");
            ready(&m, &mut f, socket, value);
            assert_eq!(messages(&m)[id as usize - 1]["event"]["event"]["ask"], expected);
        }
        let output = messages(&m);
        assert!(output[1]["event"]["event"]["ask"]["questions"][2].get("custom").is_none());
        assert!(!output.iter().any(|value| value.to_string().contains("do-not-forward")));
        assert!(!m.websockets()[0].closed);
    }

    #[test]
    fn answered_and_dismissed_ask_events_preserve_id_only_closures() {
        let (m, mut f) = setup();
        let socket = start(&m, &mut f, "sub", 0);
        for (index, status) in ["answered", "dismissed"].into_iter().enumerate() {
            let mut value = event(index as u64 + 1, false, "Resolved");
            value["event"]["kind"] = json!("ask");
            value["event"]["status"] = json!(status);
            value["event"]["ask"] = json!({"id":"question-1"});
            ready(&m, &mut f, socket, value);
            let output = &messages(&m)[index]["event"]["event"];
            assert_eq!(output["status"], status);
            assert_eq!(output["ask"], json!({"id":"question-1"}));
        }
        assert!(!m.websockets()[0].closed);
    }

    #[test]
    fn structured_question_limits_accept_exact_boundaries_without_truncation() {
        let choices = vec![json!({"label":"Actual choice","description":"Actual description"}); 64];
        let questions =
            vec![json!({"question":"Actual question","options":choices,"multiple":true,"custom":false}); 32];
        let expected = json!({"id":"question-1","type":"question","title":"Scope","options":vec!["Choice";64],"questions":questions});
        let mut value = event(1, false, "");
        value["event"]["ask"] = expected.clone();
        let mut last = 0;
        let result = frame(value.to_string().as_bytes(), "t_fixture", &mut last).unwrap().unwrap();
        assert_eq!(result["event"]["ask"], expected);
        assert_eq!(last, 1);
    }

    #[test]
    fn malformed_or_oversized_asks_fail_closed_before_advancing_cursor() {
        let base = json!({"id":"question-1","type":"question","title":"Scope"});
        let invalid = [
            json!(17),
            json!({"type":"question","title":"Missing id"}),
            json!({"id":"q","type":false,"title":"Scope"}),
            json!({"options":"choice"}),
            json!({"options":[17]}),
            json!({"options":vec!["choice";65]}),
            json!({"questions":false}),
            json!({"questions":[17]}),
            json!({"questions":[{}]}),
            json!({"questions":[{"question":false}]}),
            json!({"questions":[{"question":"Scope","header":17}]}),
            json!({"questions":[{"question":"Scope","options":null}]}),
            json!({"questions":[{"question":"Scope","options":["wrong"]}]}),
            json!({"questions":[{"question":"Scope","options":[{}]}]}),
            json!({"questions":[{"question":"Scope","options":[{"label":"Unit","description":false}]}]}),
            json!({"questions":[{"question":"Scope","options":vec![json!({"label":"choice"});65]}]}),
            json!({"questions":[{"question":"Scope","multiple":"true"}]}),
            json!({"questions":[{"question":"Scope","custom":null}]}),
            json!({"questions":vec![json!({"question":"Scope"});33]}),
            json!({"questions":[{"question":"x".repeat(MAX_FRAME)}]}),
        ];
        for (index, patch) in invalid.into_iter().enumerate() {
            let mut payload = base.clone();
            if index >= 3 {
                payload.as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
            } else {
                payload = patch;
            }
            let mut value = event(1, false, "");
            value["event"]["ask"] = payload;
            let mut last = 0;
            assert!(frame(value.to_string().as_bytes(), "t_fixture", &mut last).is_err(), "case {index}");
            assert_eq!(last, 0);
            let (m, mut f) = setup();
            let socket = start(&m, &mut f, "sub", 0);
            ready(&m, &mut f, socket, value);
            assert_eq!(messages(&m).len(), 1);
            assert_eq!(messages(&m)[0]["code"], "invalid_frame");
            assert!(m.websockets()[0].closed);
        }
    }

    #[test]
    fn stop_is_idempotent_and_other_plugins_cannot_drain_this_socket() {
        let (m, mut f) = setup();
        let socket = start(&m, &mut f, "sub", 0);
        m.push_websocket_message(socket, event(1, false, "value").to_string().as_bytes()).unwrap();
        f.handle_events(
            &[Event::WebSocketReady(WebSocketReady { plugin_id: "other".into(), connection: socket })],
            &m.invocation(),
        );
        assert!(messages(&m).is_empty());
        assert_eq!(f.streams.stop(&json!({"subscriptionId":"sub"})).unwrap(), json!({}));
        f.streams.stop(&json!({"subscriptionId":"sub"})).unwrap();
        assert!(m.websockets()[0].closed);
        assert_eq!(messages(&m).len(), 1);
        f.handle_events(
            &[Event::WebSocketReady(WebSocketReady { plugin_id: "coldwave.crew".into(), connection: socket })],
            &m.invocation(),
        );
        assert_eq!(messages(&m).len(), 1);
    }

    #[test]
    fn authority_or_team_change_closes_before_delivering_queued_data() {
        let (m, mut f) = setup();
        let socket = start(&m, &mut f, "sub", 0);
        host::storage::set("selected-team", "another").unwrap();
        ready(&m, &mut f, socket, event(1, false, "must-not-arrive"));
        assert_eq!(messages(&m)[0]["code"], "authorization_changed");
        assert_eq!(messages(&m).len(), 1);
        assert!(m.websockets()[0].closed);
        let socket = start(&m, &mut f, "next", 0);
        host::secret_delete(SECRET).unwrap();
        ready(&m, &mut f, socket, event(1, false, "must-not-arrive"));
        assert_eq!(messages(&m)[1]["code"], "authorization_changed");
        assert!(m.websockets()[1].closed);
    }

    #[test]
    fn resync_reasons_reach_view_and_close_without_automatic_retry() {
        for reason in ["replay_limit", "overflow", "event_too_large", "out_of_order"] {
            let (m, mut f) = setup();
            let socket = start(&m, &mut f, "sub", 2);
            ready(
                &m,
                &mut f,
                socket,
                json!({"version":1,"type":"resync_required","task_id":"t_fixture","id":0,"cursor":2,"reason":reason}),
            );
            assert_eq!(messages(&m)[0]["event"]["reason"], reason);
            assert_eq!(messages(&m)[1]["code"], "resync_required");
            assert!(m.websockets()[0].closed);
            assert_eq!(m.websockets().len(), 1);
        }
    }

    #[test]
    fn wrong_task_malformed_event_oversize_and_invalid_cursor_fail_closed() {
        let mut wrong = event(1, false, "wrong");
        wrong["task_id"] = json!("another");
        let mut malformed = event(1, false, "wrong");
        malformed["event"]["tool"] = json!({"name":17});
        let mut invalid_cursor = event(1, false, "wrong");
        invalid_cursor["id"] = json!(MAX_CURSOR + 1);
        let oversized = event(1, false, &"a".repeat(MAX_FRAME));
        for value in [wrong, malformed, invalid_cursor, oversized] {
            let (m, mut f) = setup();
            let socket = start(&m, &mut f, "sub", 0);
            ready(&m, &mut f, socket, value);
            assert_eq!(messages(&m)[0]["code"], "invalid_frame");
            assert_eq!(messages(&m).len(), 1);
            assert!(m.websockets()[0].closed);
        }
    }

    #[test]
    fn capability_unknown_does_not_report_unsupported_or_open_socket() {
        let (m, mut f) = setup();
        m.on_fetch(|_| Err(Error::Failed("private network details".into())));
        let error = f
            .streams
            .start(&json!({"taskId":"t_fixture","subscriptionId":"sub","after":0}), &m.invocation())
            .unwrap_err()
            .to_string();
        assert!(!error.contains("private network details"));
        assert!(!error.contains("unsupported"));
        assert!(m.websockets().is_empty());
        m.on_fetch(|_| {
            Ok(HttpResponse { status: 200, headers: vec![], body: br#"{"version":1,"streams":false}"#.to_vec() })
        });
        assert_eq!(status().unwrap()["capabilities"]["taskStream"], false);
        assert!(
            f.streams
                .start(&json!({"taskId":"t_fixture","subscriptionId":"sub","after":0}), &m.invocation())
                .unwrap_err()
                .to_string()
                .contains("unsupported")
        );
        assert!(m.websockets().is_empty());
        m.on_fetch(|_| Ok(HttpResponse { status: 200, headers: vec![], body: br#"{"version":1}"#.to_vec() }));
        assert!(status().unwrap()["capabilities"].get("taskStream").is_none());
    }

    #[test]
    fn subscription_limits_and_parameters_are_checked_before_connecting() {
        let (m, mut f) = setup();
        for params in [
            json!({"taskId":"../bad","subscriptionId":"s","after":0}),
            json!({"taskId":"t","subscriptionId":"s","after":-1}),
            json!({"taskId":"t","subscriptionId":"s","after":0,"url":"wss://other"}),
        ] {
            assert!(f.streams.start(&params, &m.invocation()).is_err());
        }
        assert!(m.requests().is_empty());
        for i in 0..4 {
            start(&m, &mut f, &format!("sub{i}"), 0);
        }
        assert!(
            f.streams
                .start(&json!({"taskId":"t_fixture","subscriptionId":"fifth","after":0}), &m.invocation())
                .is_err()
        );
        assert_eq!(m.websockets().len(), 4);
        f.deactivate();
        assert!(m.websockets().iter().all(|s| s.closed));
    }

    #[test]
    fn closed_socket_drains_all_accepted_fragments_before_final_close() {
        for count in [33, 96, 256] {
            let (m, mut f) = setup();
            let socket = start(&m, &mut f, "sub", 0);
            for _ in 0..count {
                m.push_websocket_message(socket, event(0, true, "fragment").to_string().as_bytes()).unwrap();
            }
            m.close_websocket(socket).unwrap();
            f.handle_events(
                &[Event::WebSocketReady(WebSocketReady { plugin_id: "coldwave.crew".into(), connection: socket })],
                &m.invocation(),
            );
            let output = messages(&m);
            assert_eq!(output.len(), count + 1);
            assert!(output[..count].iter().all(|v| v["type"] == "crew.stream"));
            assert_eq!(output[count]["code"], "closed");
            assert!(f.streams.active.is_empty());
        }
    }

    #[test]
    fn no_workspace_never_connects_and_remote_close_is_explicit() {
        let (m, mut f) = setup();
        m.set_project_root(None);
        assert!(
            f.streams.start(&json!({"taskId":"t_fixture","subscriptionId":"sub","after":0}), &m.invocation()).is_err()
        );
        assert!(m.requests().is_empty());
        m.set_project_root(Some("/fixture"));
        let socket = start(&m, &mut f, "sub", 0);
        m.close_websocket(socket).unwrap();
        f.handle_events(
            &[Event::WebSocketReady(WebSocketReady { plugin_id: "coldwave.crew".into(), connection: socket })],
            &m.invocation(),
        );
        assert_eq!(messages(&m)[0]["code"], "closed");
        assert!(f.streams.active.is_empty());
    }
}
