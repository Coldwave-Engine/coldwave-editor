use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
fn identity() -> AgentIdentity {
    AgentIdentity {
        owner: "main".into(),
        project_session_id: "p".into(),
        session_id: "s".into(),
        provider_id: "android-emulator".into(),
        target_id: "android:1:emulator-5554".into(),
    }
}
fn frame() -> AgentFrame {
    AgentFrame { control_epoch: 1, geometry_revision: 1, frame_sequence: 1, width: 400, height: 300 }
}
fn setup() -> (Arc<AgentDirectory>, Arc<AgentGate>, AgentRegistration, Arc<AtomicUsize>) {
    let directory = Arc::new(AgentDirectory::default());
    let gate = AgentGate::new(identity(), Arc::new(|| Ok(()))).unwrap();
    gate.observe(frame()).unwrap();
    gate.human_grant(frame(), 0, Arc::new(|_| Ok(()))).unwrap();
    let effects = Arc::new(AtomicUsize::new(0));
    let e = effects.clone();
    let registration = directory
        .register(
            PathBuf::from("/project"),
            gate.clone(),
            Arc::new(move |_, _, guard| {
                guard()?;
                e.fetch_add(1, Ordering::SeqCst);
                Ok(())
            }),
        )
        .unwrap();
    (directory, gate, registration, effects)
}
#[test]
fn project_and_owner_are_not_inferred_from_focused_editor_or_client_name() {
    let (directory, gate, _registration, effects) = setup();
    assert!(directory.targets(Path::new("/other")).unwrap().is_empty());
    let snapshot = gate.snapshot().unwrap();
    assert_eq!(
        directory.execute(
            Path::new("/other"),
            snapshot.clone(),
            AgentCommand::Click { x: 0.5, y: 0.5 },
            Arc::new(|| Ok(()))
        ),
        Err(AgentError::Stale)
    );
    let mut spoofed = snapshot.clone();
    spoofed.identity.owner = "other-window".into();
    assert_eq!(
        directory.execute(Path::new("/project"), spoofed, AgentCommand::Click { x: 0.5, y: 0.5 }, Arc::new(|| Ok(()))),
        Err(AgentError::Stale)
    );
    directory
        .execute(Path::new("/project"), snapshot, AgentCommand::Click { x: 0.5, y: 0.5 }, Arc::new(|| Ok(())))
        .unwrap();
    assert_eq!(effects.load(Ordering::SeqCst), 1);
}
#[test]
fn dropped_registration_revokes_and_removes_only_its_owned_incarnation() {
    let (directory, gate, registration, _) = setup();
    let replacement =
        directory.register(PathBuf::from("/project"), gate.clone(), Arc::new(|_, _, guard| guard())).unwrap();
    drop(registration);
    assert_eq!(directory.targets(Path::new("/project")).unwrap().len(), 1);
    drop(replacement);
    assert!(directory.targets(Path::new("/project")).unwrap().is_empty());
    assert_eq!(gate.snapshot(), Err(AgentError::Revoked));
}
#[test]
fn session_cannot_be_re_registered_under_another_root() {
    let (directory, gate, _registration, _) = setup();
    assert!(directory.register(PathBuf::from("/other"), gate, Arc::new(|_, _, guard| guard())).is_err());
}
#[test]
fn commands_are_bounded_and_text_never_becomes_activity_payload() {
    assert_eq!(AgentCommand::Text { text: "private".into() }.metadata(), Ok(AgentAction::Text));
    for command in [
        AgentCommand::Text { text: "x".repeat(513) },
        AgentCommand::Text { text: "line\nbreak".into() },
        AgentCommand::Text { text: "🦀".repeat(257) },
        AgentCommand::Key { key: "cmd;sh".into() },
        AgentCommand::Scroll { x: 0.5, y: 0.5, delta_x: 601.0, delta_y: 0.0 },
        AgentCommand::Click { x: f64::NAN, y: 0.5 },
    ] {
        assert_eq!(command.metadata(), Err(AgentError::Invalid));
    }
}
#[test]
fn revoked_owner_cannot_list_or_drive_but_other_owner_cannot_revoke_it() {
    let (directory, gate, _registration, effects) = setup();
    let snapshot = gate.snapshot().unwrap();
    directory.revoke_owner("other").unwrap();
    assert!(gate.snapshot().is_ok());
    directory.revoke_owner("main").unwrap();
    assert!(directory.targets(Path::new("/project")).unwrap().is_empty());
    assert_eq!(
        directory.execute(
            Path::new("/project"),
            snapshot,
            AgentCommand::Key { key: "Enter".into() },
            Arc::new(|| Ok(()))
        ),
        Err(AgentError::Revoked)
    );
    assert_eq!(effects.load(Ordering::SeqCst), 0);
}
