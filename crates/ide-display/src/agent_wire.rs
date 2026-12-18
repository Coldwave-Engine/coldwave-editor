//! Bounded wire format shared by the desktop MCP adapter and owning-view channel.
use crate::{agent::*, agent_directory::AgentCommand};
use serde_json::{Value, json};

fn object(value: &Value, keys: &[&str]) -> AgentResult<()> {
    let obj = value.as_object().ok_or(AgentError::Invalid)?;
    if obj.len() != keys.len() || keys.iter().any(|key| !obj.contains_key(*key)) {
        return Err(AgentError::Invalid);
    }
    Ok(())
}
fn string(value: &Value, key: &str) -> AgentResult<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 512)
        .map(str::to_owned)
        .ok_or(AgentError::Invalid)
}
fn number(value: &Value, key: &str) -> AgentResult<u32> {
    value.get(key).and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).ok_or(AgentError::Invalid)
}
fn real(value: &Value, key: &str) -> AgentResult<f64> {
    value.get(key).and_then(Value::as_f64).filter(|n| n.is_finite()).ok_or(AgentError::Invalid)
}
pub fn snapshot_json(snapshot: &AgentSnapshot) -> Value {
    json!({
        "owner":snapshot.identity.owner,"projectSessionId":snapshot.identity.project_session_id,
        "sessionId":snapshot.identity.session_id,"providerId":snapshot.identity.provider_id,"targetId":snapshot.identity.target_id,
        "leaseId":snapshot.lease_id.to_string(),"scopeEpoch":snapshot.scope_epoch,
        "controlEpoch":snapshot.frame.control_epoch,"geometryRevision":snapshot.frame.geometry_revision,
        "frameSequence":snapshot.frame.frame_sequence,"width":snapshot.frame.width,"height":snapshot.frame.height,
    })
}
pub fn parse_request(arguments: &str) -> AgentResult<(AgentSnapshot, AgentCommand)> {
    if arguments.len() > 8192 {
        return Err(AgentError::Invalid);
    }
    let request: Value = serde_json::from_str(arguments).map_err(|_| AgentError::Invalid)?;
    object(&request, &["snapshot", "input"])?;
    let snapshot = &request["snapshot"];
    object(
        snapshot,
        &[
            "owner",
            "projectSessionId",
            "sessionId",
            "providerId",
            "targetId",
            "leaseId",
            "scopeEpoch",
            "controlEpoch",
            "geometryRevision",
            "frameSequence",
            "width",
            "height",
        ],
    )?;
    let lease = string(snapshot, "leaseId")?;
    if lease.starts_with('0') || !lease.bytes().all(|b| b.is_ascii_digit()) {
        return Err(AgentError::Invalid);
    }
    let snapshot = AgentSnapshot {
        identity: AgentIdentity {
            owner: string(snapshot, "owner")?,
            project_session_id: string(snapshot, "projectSessionId")?,
            session_id: string(snapshot, "sessionId")?,
            provider_id: string(snapshot, "providerId")?,
            target_id: string(snapshot, "targetId")?,
        },
        lease_id: lease.parse().map_err(|_| AgentError::Invalid)?,
        scope_epoch: number(snapshot, "scopeEpoch")?,
        frame: AgentFrame {
            control_epoch: number(snapshot, "controlEpoch")?,
            geometry_revision: number(snapshot, "geometryRevision")?,
            frame_sequence: number(snapshot, "frameSequence")?,
            width: number(snapshot, "width")?,
            height: number(snapshot, "height")?,
        },
    };
    let input = &request["input"];
    let command = match input["type"].as_str() {
        Some("click") => {
            object(input, &["type", "x", "y"])?;
            AgentCommand::Click { x: real(input, "x")?, y: real(input, "y")? }
        }
        Some("scroll") => {
            object(input, &["type", "x", "y", "deltaX", "deltaY"])?;
            AgentCommand::Scroll {
                x: real(input, "x")?,
                y: real(input, "y")?,
                delta_x: real(input, "deltaX")?,
                delta_y: real(input, "deltaY")?,
            }
        }
        Some("text") => {
            object(input, &["type", "text"])?;
            AgentCommand::Text { text: input["text"].as_str().ok_or(AgentError::Invalid)?.into() }
        }
        Some("key") => {
            object(input, &["type", "key"])?;
            AgentCommand::Key { key: string(input, "key")? }
        }
        _ => return Err(AgentError::Invalid),
    };
    command.metadata()?;
    Ok((snapshot, command))
}
pub fn event_json(event: &AgentEvent) -> Value {
    let mut value = snapshot_json(&event.snapshot);
    let object = value.as_object_mut().expect("snapshot object");
    object.remove("owner");
    object.remove("leaseId");
    object.insert("origin".into(), json!("agent"));
    object.insert("eventSequence".into(), json!(event.event_sequence));
    object.insert("actionId".into(), json!(event.action_id));
    object.insert(
        "phase".into(),
        json!(match event.phase {
            AgentPhase::Pending => "pending",
            AgentPhase::Completed => "completed",
            AgentPhase::Failed => "failed",
        }),
    );
    let (action, point) = match event.action {
        AgentAction::Click { x, y } => ("click", Some(json!({"x":x,"y":y}))),
        AgentAction::Scroll { x, y } => ("scroll", Some(json!({"x":x,"y":y}))),
        AgentAction::Text => ("text", None),
        AgentAction::Key => ("key", None),
    };
    object.insert("action".into(), json!(action));
    if let Some(point) = point {
        object.insert("point".into(), point);
    }
    value
}
pub fn receipt_json(receipt: &AgentReceipt) -> Value {
    json!({"snapshot":snapshot_json(&receipt.snapshot),"actionId":receipt.action_id,"status":
        match receipt.phase{AgentPhase::Pending=>"pending",AgentPhase::Completed=>"completed",AgentPhase::Failed=>"failed"},
        "meaning":"Native input returned; the app's visual result has not been verified."})
}
#[cfg(test)]
mod tests {
    use super::*;
    fn snapshot() -> AgentSnapshot {
        AgentSnapshot {
            identity: AgentIdentity {
                owner: "main".into(),
                project_session_id: "p".into(),
                session_id: "s".into(),
                provider_id: "ios-simulator".into(),
                target_id: "ios:12345678-1234-1234-1234-123456789ABC".into(),
            },
            lease_id: u64::MAX,
            scope_epoch: 0,
            frame: AgentFrame { control_epoch: 2, geometry_revision: 1, frame_sequence: 3, width: 400, height: 300 },
        }
    }
    fn request(input: Value) -> Value {
        json!({"snapshot":snapshot_json(&snapshot()),"input":input})
    }
    #[test]
    fn snapshot_roundtrip_preserves_full_lease_precision_and_exact_backend_identity() {
        let (observed, input) = parse_request(&request(json!({"type":"click","x":0.25,"y":0.5})).to_string()).unwrap();
        assert_eq!(observed, snapshot());
        assert_eq!(input, AgentCommand::Click { x: 0.25, y: 0.5 });
    }
    #[test]
    fn request_cannot_assert_origin_grant_or_client_identity() {
        let mut request = request(json!({"type":"click","x":0.5,"y":0.5}));
        for key in ["origin", "client", "grant", "authorized"] {
            request[key] = json!("agent");
            assert_eq!(parse_request(&request.to_string()), Err(AgentError::Invalid));
            request.as_object_mut().unwrap().remove(key);
        }
    }
    #[test]
    fn bad_numbers_extra_keys_and_large_payloads_are_rejected() {
        for input in [
            json!({"type":"click","x":null,"y":0.5}),
            json!({"type":"click","x":-1,"y":0.5}),
            json!({"type":"click","x":0.5,"y":0.5,"script":"bad"}),
            json!({"type":"text","text":"x".repeat(513)}),
            json!({"type":"text","text":"\n"}),
            json!({"type":"rotate"}),
        ] {
            assert_eq!(parse_request(&request(input).to_string()), Err(AgentError::Invalid));
        }
        assert_eq!(parse_request(&" ".repeat(8193)), Err(AgentError::Invalid));
        let mut r = request(json!({"type":"key","key":"Enter"}));
        r["snapshot"]["leaseId"] = json!(1);
        assert_eq!(parse_request(&r.to_string()), Err(AgentError::Invalid));
    }
    #[test]
    fn events_are_flattened_bounded_metadata_without_text_or_owner() {
        let event = event_json(&AgentEvent {
            snapshot: snapshot(),
            event_sequence: 1,
            action_id: "a".into(),
            action: AgentAction::Text,
            phase: AgentPhase::Pending,
        });
        assert_eq!(event["origin"], "agent");
        assert_eq!(event["phase"], "pending");
        assert_eq!(event["frameSequence"], 3);
        for key in ["text", "owner", "leaseId", "point", "snapshot"] {
            assert!(event.get(key).is_none());
        }
        assert!(event.to_string().len() < 2048);
    }
}
