use crate::*;
use parking_lot::Mutex;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
struct Fake {
    target: Mutex<Target>,
    effects: AtomicUsize,
}
impl Fake {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            target: Mutex::new(Target {
                window: DisplayWindow {
                    id: 7,
                    app: "Fixture".into(),
                    title: "Fixture".into(),
                    width: 400,
                    height: 300,
                },
                pid: 42,
                process_started: 1.0,
                bounds: [0.0, 0.0, 400.0, 300.0],
                simulator: None,
                orientation: None,
            }),
            effects: AtomicUsize::new(0),
        })
    }
}
impl Platform for Fake {
    fn permissions(&self) -> DisplayPermissions {
        DisplayPermissions { supported: true, capture: true, input: true }
    }
    fn request(&self, _: DisplayPermission) -> IdeResult<DisplayPermissions> {
        Ok(self.permissions())
    }
    fn windows(&self) -> IdeResult<Vec<Target>> {
        Ok(vec![self.target.lock().clone()])
    }
    fn capture(&self, _: &Target, guard: &Authority) -> IdeResult<Captured> {
        guard()?;
        Ok(Captured { target: self.target.lock().clone(), width: 400, height: 300, jpeg: vec![1, 2, 3] })
    }
    fn input(&self, _: &Target, _: &DisplayInput, guard: &Authority) -> IdeResult<()> {
        guard()?;
        self.effects.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
    fn open_simulator(&self, _: &str, guard: &Authority) -> IdeResult<Target> {
        guard()?;
        Ok(self.target.lock().clone())
    }
}
fn setup() -> (Arc<DisplayService>, Arc<Fake>, DisplaySession) {
    let fake = Fake::new();
    let service = Arc::new(DisplayService::with_platform(fake.clone()));
    let session = service.open("main".into(), 7, Arc::new(|| Ok(()))).unwrap();
    service.frame("main", &session.id).unwrap();
    (service, fake, session)
}
fn grant(
    service: &Arc<DisplayService>,
    session: &DisplaySession,
    intent: u32,
    events: Arc<Mutex<Vec<AgentEvent>>>,
) -> DisplaySession {
    service
        .resume_agent(
            "main",
            &session.id,
            "p1".into(),
            PathBuf::from("/project"),
            3,
            intent,
            Arc::new(move |e| {
                events.lock().push(e);
                Ok(())
            }),
            Arc::new(|| Ok(())),
        )
        .unwrap()
}
fn snapshot(service: &DisplayService) -> AgentSnapshot {
    service.agent_directory().targets(std::path::Path::new("/project")).unwrap().remove(0)
}
#[test]
fn service_produces_real_receipts_under_exact_owner_and_frame() {
    let (service, fake, session) = setup();
    let events = Arc::new(Mutex::new(Vec::new()));
    let updated = grant(&service, &session, 1, events.clone());
    let observed = snapshot(&service);
    assert_eq!(observed.identity.owner, "main");
    assert_eq!(observed.identity.target_id, "7");
    assert_eq!(observed.frame.control_epoch, updated.control_epoch);
    service
        .agent_directory()
        .execute(
            std::path::Path::new("/project"),
            observed,
            AgentCommand::Click { x: 0.5, y: 0.5 },
            Arc::new(|| Ok(())),
        )
        .unwrap();
    assert_eq!(fake.effects.load(Ordering::SeqCst), 1);
    assert_eq!(
        events.lock().iter().map(|e| e.phase).collect::<Vec<_>>(),
        vec![AgentPhase::Pending, AgentPhase::Completed]
    );
}
#[test]
fn human_input_revokes_backend_lease_and_never_emits_agent_receipts() {
    let (service, fake, session) = setup();
    let events = Arc::new(Mutex::new(Vec::new()));
    let updated = grant(&service, &session, 1, events.clone());
    let observed = snapshot(&service);
    service
        .input(
            "main",
            &session.id,
            updated.control_epoch,
            observed.frame.geometry_revision,
            DisplayInput::Key { key: "Enter".into() },
        )
        .unwrap();
    assert_eq!(fake.effects.load(Ordering::SeqCst), 1);
    assert!(events.lock().is_empty());
    assert!(service.agent_directory().targets(std::path::Path::new("/project")).unwrap().is_empty());
    assert!(
        service
            .agent_directory()
            .execute(
                std::path::Path::new("/project"),
                observed,
                AgentCommand::Key { key: "Enter".into() },
                Arc::new(|| Ok(()))
            )
            .is_err()
    );
}
#[test]
fn unacknowledged_new_geometry_cannot_relabel_old_agent_coordinates() {
    let (service, fake, session) = setup();
    let events = Arc::new(Mutex::new(Vec::new()));
    grant(&service, &session, 1, events.clone());
    let observed = snapshot(&service);
    service.begin_stream("main", &session.id).unwrap();
    fake.target.lock().bounds[2] = 350.0;
    let newer = service.frame("main", &session.id).unwrap();
    assert_ne!(newer.geometry_revision, observed.frame.geometry_revision);
    // Owning view has not acknowledged the new frame; directory still exposes old observation.
    assert_eq!(snapshot(&service), observed);
    assert!(
        service
            .agent_directory()
            .execute(
                std::path::Path::new("/project"),
                observed,
                AgentCommand::Click { x: 0.5, y: 0.5 },
                Arc::new(|| Ok(()))
            )
            .is_err()
    );
    assert_eq!(fake.effects.load(Ordering::SeqCst), 0);
    assert!(events.lock().iter().all(|e| e.phase != AgentPhase::Completed));
    service.acknowledge("main", &session.id, newer.sequence).unwrap();
    assert_eq!(snapshot(&service).frame.geometry_revision, newer.geometry_revision);
}
#[test]
fn later_human_intent_prevents_delayed_grant_and_wrong_owner_cannot_revoke() {
    let (service, _, session) = setup();
    let events = Arc::new(Mutex::new(Vec::new()));
    grant(&service, &session, 1, events);
    assert!(service.revoke_agent_intent("other", &session.id, 100).is_err());
    assert_eq!(snapshot(&service).identity.owner, "main");
    service.revoke_agent_intent("main", &session.id, 3).unwrap();
    assert!(
        service
            .resume_agent(
                "main",
                &session.id,
                "p1".into(),
                PathBuf::from("/project"),
                3,
                2,
                Arc::new(|_| Ok(())),
                Arc::new(|| Ok(()))
            )
            .is_err()
    );
    assert!(service.agent_directory().targets(std::path::Path::new("/project")).unwrap().is_empty());
}
#[test]
fn android_identity_is_backend_issued() {
    let fake = Fake::new();
    let service = Arc::new(DisplayService::with_platform(fake.clone()));
    fake.target.lock().simulator = Some(simulators::Identity::Android {
        serial: "emulator-5554".into(),
        transport: "8".into(),
        boot: "private-boot".into(),
    });
    let android = service.open_simulator("main".into(), "ignored", Arc::new(|| Ok(()))).unwrap();
    service.frame("main", &android.id).unwrap();
    grant(&service, &android, 1, Arc::new(Mutex::new(Vec::new())));
    let identity = snapshot(&service).identity;
    assert_eq!(identity.provider_id, "android-emulator");
    assert_eq!(identity.target_id, "android:8:emulator-5554");
    assert!(!format!("{identity:?}").contains("private-boot"));
}
#[test]
fn closing_session_removes_registration_and_never_retargets_same_window() {
    let (service, fake, session) = setup();
    grant(&service, &session, 1, Arc::new(Mutex::new(Vec::new())));
    let old = snapshot(&service);
    service.close("main", &session.id);
    let replacement = service.open("main".into(), 7, Arc::new(|| Ok(()))).unwrap();
    assert_ne!(replacement.id, old.identity.session_id);
    assert!(
        service
            .agent_directory()
            .execute(std::path::Path::new("/project"), old, AgentCommand::Click { x: 0.5, y: 0.5 }, Arc::new(|| Ok(())))
            .is_err()
    );
    assert_eq!(fake.effects.load(Ordering::SeqCst), 0);
}
