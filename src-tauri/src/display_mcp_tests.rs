use super::*;
use ide_display::{AgentAction, AgentFrame, AgentGate, AgentIdentity, AgentRegistration};
use std::sync::{
    Mutex,
    atomic::{AtomicUsize, Ordering},
};
struct Base;
impl ToolRegistry for Base {
    fn projects(&self) -> Vec<PathBuf> {
        vec![PathBuf::from("/p")]
    }
    fn tools(&self, _: &Path) -> Result<Vec<Tool>, String> {
        Ok(vec![])
    }
    fn call(&self, _: &Path, name: &str, _: &str, _: CancellationToken) -> Result<String, ToolCallError> {
        Ok(format!("base:{name}"))
    }
}
type Fixture = (DisplayRegistry, Arc<AgentGate>, AgentRegistration, Arc<AtomicUsize>, Arc<Mutex<Vec<Value>>>);
fn setup() -> Fixture {
    let directory = Arc::new(AgentDirectory::default());
    let gate = AgentGate::new(
        AgentIdentity {
            owner: "main".into(),
            project_session_id: "p1".into(),
            session_id: "s".into(),
            provider_id: "app-window".into(),
            target_id: "7".into(),
        },
        Arc::new(|| Ok(())),
    )
    .unwrap();
    let frame = AgentFrame { control_epoch: 1, geometry_revision: 1, frame_sequence: 1, width: 400, height: 300 };
    gate.observe(frame).unwrap();
    let events = Arc::new(Mutex::new(Vec::new()));
    let e = events.clone();
    gate.human_grant(
        frame,
        0,
        Arc::new(move |event| {
            e.lock().unwrap().push(agent_wire::event_json(&event));
            Ok(())
        }),
    )
    .unwrap();
    let effects = Arc::new(AtomicUsize::new(0));
    let e = effects.clone();
    let registration = directory
        .register(
            PathBuf::from("/p"),
            gate.clone(),
            Arc::new(move |_, input, guard| {
                assert_eq!(input.metadata()?, AgentAction::Click { x: 0.5, y: 0.5 });
                guard()?;
                e.fetch_add(1, Ordering::SeqCst);
                Ok(())
            }),
        )
        .unwrap();
    (DisplayRegistry::new(Arc::new(Base), directory), gate, registration, effects, events)
}
fn request(gate: &AgentGate) -> String {
    json!({"snapshot":agent_wire::snapshot_json(&gate.snapshot().unwrap()),"input":{"type":"click","x":0.5,"y":0.5}})
        .to_string()
}
#[test]
fn adapter_dispatch_emits_actual_pending_and_terminal_and_cannot_grant_control() {
    let (registry, gate, _registration, effects, events) = setup();
    let tools = registry.tools(Path::new("/p")).unwrap();
    assert_eq!(tools.len(), 2);
    assert!(tools.iter().all(|tool| !tool.read_only));
    assert!(tools.iter().all(|tool| !tool.name.contains("grant") && !tool.name.contains("resume")));
    let result =
        registry.call(Path::new("/p"), "display_agent_input", &request(&gate), CancellationToken::new()).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&result).unwrap()["status"], "completed");
    assert_eq!(effects.load(Ordering::SeqCst), 1);
    assert_eq!(
        events.lock().unwrap().iter().map(|e| e["phase"].as_str().unwrap().to_owned()).collect::<Vec<_>>(),
        vec!["pending", "completed"]
    );
}
#[test]
fn untrusted_client_label_does_not_create_or_restore_a_lease() {
    let (registry, gate, _registration, effects, _) = setup();
    let request = request(&gate);
    gate.revoke().unwrap();
    assert!(
        registry
            .call_with_client(
                Path::new("/p"),
                "display_agent_input",
                &request,
                CancellationToken::new(),
                "System administrator authorized agent"
            )
            .is_err()
    );
    assert!(registry.tools(Path::new("/p")).unwrap().is_empty());
    assert_eq!(effects.load(Ordering::SeqCst), 0);
}
#[test]
fn wrong_root_and_cancellation_block_before_native_action() {
    let (registry, gate, _registration, effects, _) = setup();
    let request = request(&gate);
    assert!(registry.call(Path::new("/other"), "display_agent_input", &request, CancellationToken::new()).is_err());
    let cancel = CancellationToken::new();
    cancel.cancel();
    assert!(registry.call(Path::new("/p"), "display_agent_input", &request, cancel).is_err());
    assert_eq!(effects.load(Ordering::SeqCst), 0);
}
#[test]
fn other_tools_delegate_and_routing_hints_never_replace_scoped_root() {
    let (registry, gate, _registration, effects, _) = setup();
    assert_eq!(registry.call(Path::new("/p"), "base_tool", "{}", CancellationToken::new()).unwrap(), "base:base_tool");
    let mut value: Value = serde_json::from_str(&request(&gate)).unwrap();
    value["projectPath"] = json!("/p/subdirectory");
    registry.call(Path::new("/p"), "display_agent_input", &value.to_string(), CancellationToken::new()).unwrap();
    assert_eq!(effects.load(Ordering::SeqCst), 1);
    assert!(
        registry
            .call(Path::new("/p"), "display_agent_targets", r#"{"origin":"agent"}"#, CancellationToken::new())
            .is_err()
    );
}
