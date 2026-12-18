use super::*;
use ide_web::crew_chat::CrewChatResponse;
use serde_json::json;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

struct Fixture {
    replies: VecDeque<Result<Reply, String>>,
    calls: Arc<Mutex<Vec<Command>>>,
    store: PathBuf,
}
impl Transport for Fixture {
    fn request(&mut self, command: Command) -> transport::Pending<'_, Result<Reply, String>> {
        Box::pin(async move {
            if let Command::Chat { scope, operation } = &command
                && let Operation::Send { member_id, text, client_id } = operation.as_ref()
            {
                let data: Store = serde_json::from_slice(&std::fs::read(&self.store).unwrap()).unwrap();
                let saved = data.records.last().unwrap();
                assert_eq!(&saved.client_id, client_id);
                assert_eq!(&saved.text, text);
                assert_eq!(&saved.account, &scope.account);
                assert_eq!(&saved.member_id, member_id);
                assert!(saved.uncertain, "durable uncertainty must precede the write");
            }
            self.calls.lock().unwrap().push(command);
            self.replies.pop_front().expect("unexpected connector operation")
        })
    }
    fn shutdown(&mut self) -> transport::Pending<'_, ()> {
        Box::pin(async {})
    }
}
fn status(account: &str) -> Result<Reply, String> {
    Ok(Reply::Status { status: CrewStatus { state: CrewState::Ready, account: Some(account.into()) } })
}
fn chat(body: Value) -> Result<Reply, String> {
    Ok(Reply::Chat { response: CrewChatResponse { status: 200, body } })
}
fn recipient() -> Value {
    json!({"id":"member-1","name":"First member","can_message":true,"archived":false})
}
fn fixture(dir: &tempfile::TempDir, replies: Vec<Result<Reply, String>>) -> (CrewService, Arc<Mutex<Vec<Command>>>) {
    let state = dir.path().join("state");
    std::fs::create_dir_all(&state).unwrap();
    let mut service = CrewService::new(dir.path().into(), state).unwrap();
    let calls = Arc::new(Mutex::new(Vec::new()));
    service.transport =
        Box::new(Fixture { replies: replies.into(), calls: calls.clone(), store: service.file.clone() });
    service.status = CrewStatus { state: CrewState::Ready, account: Some("alice".into()) };
    service.selected = Some(member(&recipient()).unwrap());
    (service, calls)
}

#[tokio::test]
async fn explicit_send_saves_exact_message_and_stable_id_before_acceptance() {
    let dir = tempfile::tempdir().unwrap();
    let (mut service, calls) =
        fixture(&dir, vec![status("alice"), chat(recipient()), chat(json!({"ok":true,"item_id":7,"duplicate":false}))]);
    let view = service.submit("alice", "member-1", "hello exactly").await.unwrap();
    assert_eq!(view.records.len(), 1);
    assert_eq!(view.records[0].receipt, Some(7));
    assert_eq!(view.records[0].status, "accepted");
    assert!(!view.records[0].uncertain);
    assert!(view.notice.contains("does not mean"));
    let calls = calls.lock().unwrap();
    assert_eq!(
        calls
            .iter()
            .filter(|call| {
                matches!(call, Command::Chat { operation, .. } if matches!(operation.as_ref(), Operation::Send { .. }))
            })
            .count(),
        1
    );
    let Command::Chat { scope, operation } = calls.last().unwrap() else { panic!("chat expected") };
    let Operation::Send { text, client_id, member_id } = operation.as_ref() else { panic!("send expected") };
    assert_eq!(text, "hello exactly");
    assert_eq!(member_id, "member-1");
    assert_eq!(scope.account, "alice");
    assert_eq!(client_id, &view.records[0].client_id);
    let recovered = CrewService::new(dir.path().into(), dir.path().join("state")).unwrap();
    assert_eq!(recovered.records[0].client_id, *client_id);
    assert_eq!(recovered.records[0].receipt, Some(7));
    assert!(recovered.snapshot().records.is_empty(), "verify account before exposing saved receipts");
}

#[tokio::test]
async fn uncertain_send_never_retries_and_recovery_requires_acknowledgement() {
    let dir = tempfile::tempdir().unwrap();
    let (mut service, calls) = fixture(&dir, vec![status("alice"), chat(recipient()), Err("connector closed".into())]);
    assert!(service.submit("alice", "member-1", "original").await.is_err());
    assert!(service.records[0].uncertain);
    assert_eq!(
        calls
            .lock()
            .unwrap()
            .iter()
            .filter(|call| {
                matches!(call, Command::Chat { operation, .. } if matches!(operation.as_ref(), Operation::Send { .. }))
            })
            .count(),
        1
    );
    let mut recovered = CrewService::new(dir.path().into(), dir.path().join("state")).unwrap();
    recovered.status = CrewStatus { state: CrewState::Ready, account: Some("alice".into()) };
    recovered.selected = Some(member(&recipient()).unwrap());
    assert!(recovered.prepare_message("alice", "member-1", "original").is_err());
    let original = recovered.records[0].client_id.clone();
    recovered.acknowledge(&original).unwrap();
    assert!(recovered.records[0].uncertain);
    let new = recovered.prepare_message("alice", "member-1", "separate explicit prompt").unwrap();
    assert_ne!(recovered.records[new].client_id, original);
}

#[tokio::test]
async fn account_or_member_change_prevents_dispatch() {
    let dir = tempfile::tempdir().unwrap();
    let (mut service, calls) = fixture(&dir, vec![status("bob")]);
    assert!(service.submit("alice", "member-1", "must not send").await.is_err());
    assert!(service.selected.is_none());
    assert_eq!(calls.lock().unwrap().len(), 1);
    let (mut service, calls) = fixture(&dir, vec![status("alice"), chat(json!({"id":"member-1","can_message":false}))]);
    assert!(service.submit("alice", "member-1", "must not send").await.is_err());
    assert_eq!(calls.lock().unwrap().len(), 2);
    assert!(service.records.is_empty());
}

#[test]
fn interrupted_marker_is_preserved_and_project_scoped() {
    let dir = tempfile::tempdir().unwrap();
    let (mut service, _) = fixture(&dir, vec![]);
    service.prepare_message("alice", "member-1", "uncertain").unwrap();
    let recovered = CrewService::new(dir.path().into(), dir.path().join("state")).unwrap();
    assert_eq!(recovered.records[0].status, "uncertain");
    assert!(recovered.records[0].uncertain);
    assert!(read_records(&service.file, Path::new("/other-project")).is_err());
    assert!(service.prepare_message("bob", "member-1", "wrong account").is_err());
    assert!(service.prepare_message("alice", "member-2", "wrong recipient").is_err());
}

#[tokio::test]
async fn loading_and_connect_are_read_only_and_never_select_a_recipient() {
    let dir = tempfile::tempdir().unwrap();
    let (mut service, calls) =
        fixture(&dir, vec![Ok(Reply::Status { status: CrewStatus { state: CrewState::SigningIn, account: None } })]);
    let view = service.connect().await.unwrap();
    assert_eq!(view.status.state, CrewState::SigningIn);
    assert!(view.selected.is_none());
    assert!(view.records.is_empty());
    assert!(matches!(calls.lock().unwrap().as_slice(), [Command::Connect]));
}

fn stream(service: &mut CrewService) {
    service.stream = Some(Stream {
        task: "task-1".into(),
        subscription: "sub-1".into(),
        generation: "gen-1".into(),
        ack: None,
        cursor: 0,
        complete: false,
        connection_events: 0,
        final_ids: HashMap::new(),
        events: Vec::new(),
        transient: Vec::new(),
    });
}
fn batch(number: u32, events: Value) -> Value {
    json!({"generation":"gen-1","batch":number,"taskId":"task-1","subscriptionId":"sub-1","events":events})
}
#[test]
fn stream_batches_are_scoped_deduplicated_and_transactional() {
    let dir = tempfile::tempdir().unwrap();
    let (mut service, _) = fixture(&dir, vec![]);
    stream(&mut service);
    let final_event = json!({"type":"event","id":1,"event":{"kind":"text","part_id":"part","text":"final"}});
    service.apply_events(batch(1, json!([final_event]))).unwrap();
    service
        .apply_events(batch(
            1,
            json!([{"type":"event","id":0,"event":{"kind":"text","part_id":"part","text":" duplicate", "delta":true}}]),
        ))
        .unwrap();
    assert_eq!(service.messages[0].text, "final");
    service
        .apply_events(batch(
            2,
            json!([{"type":"event","id":0,"event":{"kind":"text","part_id":"part","text":" stale", "delta":true}}]),
        ))
        .unwrap();
    assert_eq!(service.messages[0].text, "final");
    let invalid = batch(
        3,
        json!([
            {"type":"event","id":2,"event":{"kind":"text","part_id":"new","text":"would apply"}},
            {"type":"event","id":"invalid","event":{"kind":"text","text":"bad"}}
        ]),
    );
    assert!(service.apply_events(invalid).is_err());
    assert_eq!(service.messages.len(), 1);
    assert_eq!(service.stream.as_ref().unwrap().ack.as_ref().unwrap().batch, 2);
    let mut wrong = batch(3, json!([]));
    wrong["taskId"] = json!("other");
    assert!(service.apply_events(wrong).is_err());
}

#[tokio::test]
async fn connector_loss_or_wrong_reply_hides_previously_verified_authority() {
    for failure in [Err("connector closed".into()), Ok(Reply::Done)] {
        let dir = tempfile::tempdir().unwrap();
        let (mut service, calls) = fixture(&dir, vec![status("alice"), failure]);
        service.members.push(member(&recipient()).unwrap());
        service.prepare_message("alice", "member-1", "saved intent").unwrap();
        service.messages.push(CrewMessage {
            id: "old".into(),
            role: "assistant".into(),
            text: "private history".into(),
            task_id: "task-1".into(),
        });
        assert!(service.discover().await.is_err());
        let view = service.snapshot();
        assert_eq!(view.status.state, CrewState::Error);
        assert!(view.status.account.is_none());
        assert!(view.selected.is_none());
        assert!(view.members.is_empty());
        assert!(view.messages.is_empty());
        assert!(view.records.is_empty());
        assert_eq!(calls.lock().unwrap().len(), 2);
        assert_eq!(
            read_records(&service.file, &service.root).unwrap().len(),
            1,
            "durable intent survives loss of verified authority"
        );
    }
}

#[tokio::test]
async fn oversized_encoded_prompt_is_rejected_before_intent_or_dispatch() {
    let dir = tempfile::tempdir().unwrap();
    let (mut service, calls) = fixture(&dir, vec![status("alice"), chat(recipient())]);
    let text = "\0".repeat(16_000);
    let error = service.submit("alice", "member-1", &text).await.unwrap_err();
    assert!(error.contains("size limit"));
    assert!(service.records.is_empty());
    assert!(!service.file.exists());
    assert_eq!(calls.lock().unwrap().len(), 2);
    assert!(service.snapshot().selected.is_some(), "local validation does not revoke verified authority");
}

#[test]
fn structured_stream_projects_tools_thoughts_boundaries_and_open_asks() {
    let dir = tempfile::tempdir().unwrap();
    let (mut service, _) = fixture(&dir, vec![]);
    stream(&mut service);
    service
        .apply_events(batch(
            1,
            json!([
                {"type":"event","id":1,"event":{"kind":"system","status":"wake","text":"[Crew wake wIKFtZq]","at":"2026-11-20T12:20:17Z"}},
                {"type":"event","id":2,"event":{"kind":"user","text":"Say hello to Ahmet Can Guven","meta":{"by":"alice"}}},
                {"type":"event","id":3,"event":{"kind":"reasoning","part_id":"r1","text":"Checking team reach..."}},
                {"type":"event","id":4,"event":{"kind":"tool","tool":{"call_id":"c1","name":"search","title":"Lookup @ahmetcan.guven","status":"completed","output":"outside team"}}},
                {"type":"event","id":5,"event":{"kind":"text","part_id":"m1","text":"I sent you a capability request (`crw_49VDjCsuyfaU`) to message him on Slack!"}}
            ]),
        ))
        .unwrap();
    service.asks = parse_asks(
        &[json!({
            "id": "crw_49VDjCsuyfaU",
            "kind": "capability",
            "state": "open",
            "text": "To message Ahmet Can Güfrost (@ahmetcan.guven)",
            "options": ["Give it", "Not now"],
            "member_id": "member-1",
            "can_answer": true,
            "can_dismiss": true
        })],
        "member-1",
        &HashMap::new(),
    )
    .unwrap();
    let view = service.snapshot();
    assert_eq!(view.entries.len(), 6);
    assert_eq!(view.presentation.get(&0), Some(&CrewPresentation::Boundary));
    assert!(matches!(&view.entries[1], AgentEntry::User { text, .. } if text == "Say hello to Ahmet Can Guven"));
    assert!(matches!(&view.entries[2], AgentEntry::Thought { text, .. } if text == "Checking team reach..."));
    assert!(
        matches!(&view.entries[3], AgentEntry::Tool { title, status: AgentToolStatus::Completed, .. } if title == "Lookup @ahmetcan.guven")
    );
    assert_eq!(view.presentation.get(&4), Some(&CrewPresentation::Response));
    assert!(matches!(&view.entries[5], AgentEntry::Question { id, chosen: None, .. } if id == "crw_49VDjCsuyfaU"));
}

#[tokio::test]
async fn active_stream_polls_drain_memory_buffer_without_redundant_http_roundtrips() {
    let dir = tempfile::tempdir().unwrap();
    let (mut service, calls) = fixture(
        &dir,
        vec![
            // Fast stream poll #1: only StreamPoll!
            chat(batch(
                1,
                json!([{"type":"event","id":0,"event":{"kind":"text","part_id":"p1","delta":true,"text":"Fast "}}]),
            )),
            // Fast stream poll #2: durable ask arrives -> drains to empty batch, then triggers immediate metadata refresh
            chat(batch(
                2,
                json!([
                    {"type":"event","id":1,"event":{"kind":"ask","part_id":"a1","text":"Approve Slack?"}},
                    {"type":"replayed"}
                ]),
            )),
            chat(recipient()),
            chat(json!({
                "asks": [{
                    "id": "crw_fast_ask",
                    "kind": "capability",
                    "state": "open",
                    "text": "Approve Slack?",
                    "options": ["Allow", "Deny"],
                    "member_id": "member-1",
                    "can_answer": true,
                    "can_dismiss": true
                }]
            })),
            chat(json!([])),
        ],
    );
    stream(&mut service);
    service.last_meta_poll = Some(std::time::Instant::now());
    service.force_meta_poll = false;

    let first = service.poll().await.unwrap();
    assert_eq!(calls.lock().unwrap().len(), 1, "active stream poll should only call StreamPoll");
    assert!(matches!(first.entries.last(), Some(AgentEntry::Agent { text }) if text == "Fast "));

    let second = service.poll().await.unwrap();
    assert_eq!(second.asks.len(), 1);
    assert_eq!(second.asks[0].id, "crw_fast_ask");
}

#[tokio::test]
async fn long_shift_replay_pages_across_resync_and_coerces_structured_event_metadata() {
    struct StatefulPagedTransport {
        calls: Arc<Mutex<Vec<Command>>>,
        current_after: Arc<Mutex<u64>>,
    }
    impl Transport for StatefulPagedTransport {
        fn request(&mut self, command: Command) -> transport::Pending<'_, Result<Reply, String>> {
            self.calls.lock().unwrap().push(command.clone());
            let current_after = self.current_after.clone();
            Box::pin(async move {
                match command {
                    Command::Status => status("alice"),
                    Command::Chat { operation, .. } => match *operation {
                        Operation::Member { .. } => chat(json!({
                            "id": "hal",
                            "name": "HAL",
                            "state": "idle",
                            "status": {"emoji": "robot", "text": "parked"},
                            "can_message": true,
                            "archived": false,
                            "shift_task_id": "shift-hal-1"
                        })),
                        Operation::Work { .. } => chat(json!({
                            "asks": [{
                                "id": "crw_49VDjCsuyfaU",
                                "kind": "capability",
                                "state": "answered",
                                "text": "To message Ahmet Can Güfrost (@ahmetcan.guven)",
                                "options": ["Give it", "Not now"],
                                "answer": [["Give it"]],
                                "member_id": "hal",
                                "can_answer": false,
                                "can_dismiss": false
                            }]
                        })),
                        Operation::Shifts { .. } => chat(json!([
                            {"id": "shift-hal-1", "title": "HAL — shift", "state": "AWAITING_USER", "member_id": "hal"}
                        ])),
                        Operation::Task { .. } => chat(json!({
                            "task": {"id": "shift-hal-1", "title": "HAL — shift", "state": "AWAITING_USER", "member_id": "hal"}
                        })),
                        Operation::StreamStart { task_id, after, subscription_id } => {
                            *current_after.lock().unwrap() = after;
                            let generation = if after == 0 { "gen-1" } else { "gen-2" };
                            chat(json!({
                                "generation": generation,
                                "taskId": task_id,
                                "subscriptionId": subscription_id
                            }))
                        }
                        Operation::StreamPoll { subscription_id, ack } => {
                            let after = *current_after.lock().unwrap();
                            if after == 0 {
                                if ack.is_none() {
                                    chat(json!({
                                        "generation": "gen-1",
                                        "batch": 1,
                                        "taskId": "shift-hal-1",
                                        "subscriptionId": subscription_id,
                                        "events": [
                                            {
                                                "type": "event",
                                                "id": 200,
                                                "event": {
                                                    "kind": "system",
                                                    "status": "wake",
                                                    "text": "[Crew wake wqyhe39lkN · Fri 13:00 · 1 item]",
                                                    "at": "2026-11-20T11:00:01Z",
                                                    "meta": {"by": "", "from": {"channel": "schedule", "items": 1}}
                                                }
                                            },
                                            {
                                                "type": "event",
                                                "id": 201,
                                                "event": {
                                                    "kind": "tool",
                                                    "tool": {
                                                        "call_id": "c-patrol",
                                                        "name": "bash",
                                                        "title": "Health patrol check",
                                                        "status": "completed",
                                                        "output": {"ok": true, "services": 12}
                                                    }
                                                }
                                            }
                                        ]
                                    }))
                                } else {
                                    Ok(Reply::Chat {
                                        response: CrewChatResponse {
                                            status: 409,
                                            body: json!({"code": "resync_required", "message": "Replay after cursor"}),
                                        },
                                    })
                                }
                            } else {
                                chat(json!({
                                    "generation": "gen-2",
                                    "batch": 1,
                                    "taskId": "shift-hal-1",
                                    "subscriptionId": subscription_id,
                                    "events": [
                                        {
                                            "type": "event",
                                            "id": 202,
                                            "event": {
                                                "kind": "user",
                                                "text": "Say hello to Ahmet Can Guven from coldwave CLI",
                                                "meta": {"by": "alice", "from": {"receipt": 2882}}
                                            }
                                        },
                                        {
                                            "type": "event",
                                            "id": 203,
                                            "event": {
                                                "kind": "text",
                                                "part_id": "reply-hello",
                                                "text": "Sent a hello message to Ahmet Can Güfrost (@ahmetcan.guven) on Slack from the Coldwave CLI!"
                                            }
                                        },
                                        {"type": "replayed"}
                                    ]
                                }))
                            }
                        }
                        Operation::StreamStop { .. } => chat(json!({"closed": true})),
                        other => panic!("unexpected operation: {other:?}"),
                    },
                    other => panic!("unexpected command: {other:?}"),
                }
            })
        }
        fn shutdown(&mut self) -> transport::Pending<'_, ()> {
            Box::pin(async {})
        }
    }

    let dir = tempfile::tempdir().unwrap();
    let state = dir.path().join("state");
    std::fs::create_dir_all(&state).unwrap();
    let mut service = CrewService::new(dir.path().into(), state).unwrap();
    let calls = Arc::new(Mutex::new(Vec::new()));
    service.transport =
        Box::new(StatefulPagedTransport { calls: calls.clone(), current_after: Arc::new(Mutex::new(0)) });
    service.status = CrewStatus { state: CrewState::Ready, account: Some("alice".into()) };
    service.selected = Some(CrewMember {
        id: "hal".into(),
        name: "HAL".into(),
        handle: Some("hal".into()),
        can_message: true,
        status: Some("idle".into()),
        shift_task_id: Some("shift-hal-1".into()),
        ..CrewMember::default()
    });
    service.answered_asks.insert("crw_49VDjCsuyfaU".into(), "Give it".into());

    // Single poll() must seamlessly page across 409 resync_required (after=0 -> after=201) and deliver the full conversation!
    let view = service.poll().await.unwrap();
    assert_eq!(view.stream_stats.cursor, 203);
    assert!(
        view.entries.iter().any(
            |e| matches!(e, AgentEntry::User { text, .. } if text == "Say hello to Ahmet Can Guven from coldwave CLI")
        ),
        "expected user prompt from page 2, got: {:?}",
        view.entries
    );
    assert!(
        view.entries.iter().any(
            |e| matches!(e, AgentEntry::Agent { text } if text.contains("Sent a hello message to Ahmet Can Güfrost"))
        ),
        "expected HAL final reply from page 2, got: {:?}",
        view.entries
    );
    assert!(
        view.entries.iter().any(|e| matches!(e, AgentEntry::Question { id, chosen: Some(ans), .. } if id == "crw_49VDjCsuyfaU" && ans == "Give it")),
        "expected answered capability ask with array answer coerced cleanly, got: {:?}",
        view.entries
    );
}
