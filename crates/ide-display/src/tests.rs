use super::*;
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

struct Fake {
    target: Mutex<Target>,
    effects: AtomicUsize,
    before_list: Mutex<Option<Box<dyn Fn() + Send>>>,
    before_input: Mutex<Option<Box<dyn Fn() + Send>>>,
    before_capture: Mutex<Option<Box<dyn Fn() + Send>>>,
}
impl Fake {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            target: Mutex::new(Target {
                window: DisplayWindow {
                    id: 7,
                    app: "Synthetic".into(),
                    title: "Counter".into(),
                    width: 300,
                    height: 200,
                },
                pid: 42,
                process_started: 1.0,
                bounds: [10.0, 20.0, 300.0, 200.0],
                simulator: None,
                orientation: None,
            }),
            effects: AtomicUsize::new(0),
            before_list: Mutex::new(None),
            before_input: Mutex::new(None),
            before_capture: Mutex::new(None),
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
        if let Some(f) = self.before_list.lock().take() {
            f();
        }
        Ok(vec![self.target.lock().clone()])
    }
    fn capture(&self, _: &Target, guard: &Authority) -> IdeResult<Captured> {
        if let Some(f) = self.before_capture.lock().take() {
            f();
        }
        guard()?;
        Ok(Captured { target: self.target.lock().clone(), width: 300, height: 200, jpeg: vec![1, 2, 3] })
    }
    fn open_simulator(&self, _: &str, guard: &Authority) -> IdeResult<Target> {
        guard()?;
        self.windows()?.into_iter().next().ok_or_else(IdeError::cancelled)
    }
    fn rotate(&self, target: &Target, guard: &Authority) -> IdeResult<()> {
        self.input(target, &click(), guard)
    }
    fn input(&self, _: &Target, _: &DisplayInput, guard: &Authority) -> IdeResult<()> {
        if let Some(f) = self.before_input.lock().take() {
            f();
        }
        guard()?;
        self.effects.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}
fn setup() -> (Arc<DisplayService>, Arc<Fake>) {
    let fake = Fake::new();
    let service = Arc::new(DisplayService::with_platform(fake.clone()));
    (service, fake)
}
fn open(service: &DisplayService) -> DisplaySession {
    service.open("main".into(), 7, Arc::new(|| Ok(()))).unwrap()
}
fn click() -> DisplayInput {
    DisplayInput::Click { x: 0.5, y: 0.5 }
}
#[test]
fn view_only_and_wrong_owner_have_zero_effects() {
    let (s, f) = setup();
    let session = open(&s);
    let frame = s.frame("main", &session.id).unwrap();
    assert!(s.input("main", &session.id, 0, frame.geometry_revision, click()).is_err());
    assert!(s.mode("other", &session.id, true, 1).is_err());
    assert!(s.frame("other", &session.id).is_err());
    assert_eq!(f.effects.load(Ordering::SeqCst), 0);
}
#[test]
fn exact_mode_and_geometry_required_and_view_only_revokes_old_epoch() {
    let (s, f) = setup();
    let session = open(&s);
    let frame = s.frame("main", &session.id).unwrap();
    let active = s.mode("main", &session.id, true, 1).unwrap();
    s.input("main", &session.id, active.control_epoch, frame.geometry_revision, click()).unwrap();
    f.target.lock().bounds[2] = 350.0;
    let newer = s.frame("main", &session.id).unwrap();
    assert!(s.input("main", &session.id, active.control_epoch, frame.geometry_revision, click()).is_err());
    s.mode("main", &session.id, false, 2).unwrap();
    s.mode("main", &session.id, true, 3).unwrap();
    assert!(s.input("main", &session.id, active.control_epoch, newer.geometry_revision, click()).is_err());
    assert_eq!(f.effects.load(Ordering::SeqCst), 1);
}
#[test]
fn close_during_native_prepare_prevents_dispatch() {
    let (s, f) = setup();
    let session = open(&s);
    let frame = s.frame("main", &session.id).unwrap();
    let active = s.mode("main", &session.id, true, 1).unwrap();
    let close = s.clone();
    *f.before_input.lock() = Some(Box::new(move || close.close_owner("main")));
    assert!(s.input("main", &session.id, active.control_epoch, frame.geometry_revision, click()).is_err());
    assert_eq!(f.effects.load(Ordering::SeqCst), 0);
}
#[test]
fn mode_revocation_during_native_prepare_prevents_dispatch() {
    let (s, f) = setup();
    let session = open(&s);
    let frame = s.frame("main", &session.id).unwrap();
    let active = s.mode("main", &session.id, true, 1).unwrap();
    let revoke = s.clone();
    let id = session.id.clone();
    *f.before_input.lock() = Some(Box::new(move || {
        revoke.mode("main", &id, false, 2).unwrap();
    }));
    assert!(s.input("main", &session.id, active.control_epoch, frame.geometry_revision, click()).is_err());
    assert_eq!(f.effects.load(Ordering::SeqCst), 0);
}
#[test]
fn close_during_open_cannot_resurrect_owner() {
    let (s, f) = setup();
    let close = s.clone();
    *f.before_list.lock() = Some(Box::new(move || close.close_owner("main")));
    assert!(s.open("main".into(), 7, Arc::new(|| Ok(()))).is_err());
    assert_eq!(s.count(), 0);
}
#[test]
fn trust_revoke_and_restore_does_not_restore_interactive_session() {
    let (s, _) = setup();
    let session = open(&s);
    s.mode("main", &session.id, true, 1).unwrap();
    s.close_all();
    assert!(s.frame("main", &session.id).is_err());
    let fresh = open(&s);
    assert!(!fresh.interactive);
}
#[test]
fn authority_revoked_before_dispatch_blocks_and_reused_process_is_rejected() {
    let (s, f) = setup();
    let allowed = Arc::new(AtomicBool::new(true));
    let check = allowed.clone();
    let session = s
        .open(
            "main".into(),
            7,
            Arc::new(move || if check.load(Ordering::SeqCst) { Ok(()) } else { Err(IdeError::cancelled()) }),
        )
        .unwrap();
    let frame = s.frame("main", &session.id).unwrap();
    let active = s.mode("main", &session.id, true, 1).unwrap();
    *f.before_input.lock() = Some(Box::new(move || allowed.store(false, Ordering::SeqCst)));
    assert!(s.input("main", &session.id, active.control_epoch, frame.geometry_revision, click()).is_err());
    assert_eq!(f.effects.load(Ordering::SeqCst), 0);
    let fresh = open(&s);
    f.target.lock().process_started = 2.0;
    assert!(s.frame("main", &fresh.id).is_err());
}
#[test]
fn streams_do_not_duplicate_and_close_is_owner_scoped() {
    let (s, _) = setup();
    let session = open(&s);
    s.begin_stream("main", &session.id).unwrap();
    assert!(s.begin_stream("main", &session.id).is_err());
    s.close("other", &session.id);
    assert!(s.frame("main", &session.id).is_ok());
    s.close("main", &session.id);
    assert!(s.frame("main", &session.id).is_err());
}
#[test]
fn invalid_coordinates_and_system_shortcuts_never_dispatch() {
    let (s, f) = setup();
    let session = open(&s);
    let frame = s.frame("main", &session.id).unwrap();
    let active = s.mode("main", &session.id, true, 1).unwrap();
    for input in [
        DisplayInput::Click { x: f64::NAN, y: 0.0 },
        DisplayInput::Click { x: 1.1, y: 0.0 },
        DisplayInput::Key { key: "Meta".into() },
        DisplayInput::Text { text: "x\n".into() },
    ] {
        assert!(s.input("main", &session.id, active.control_epoch, frame.geometry_revision, input).is_err());
    }
    assert_eq!(f.effects.load(Ordering::SeqCst), 0);
}

#[test]
fn late_enable_cannot_override_a_newer_view_only_intent() {
    let (s, f) = setup();
    let session = open(&s);
    let frame = s.frame("main", &session.id).unwrap();
    s.mode("main", &session.id, false, 2).unwrap();
    assert!(s.input("main", &session.id, session.control_epoch, 0, DisplayInput::Click { x: 0.5, y: 0.5 }).is_err());
    assert!(s.input("main", &session.id, 1, frame.geometry_revision, click()).is_err());
    assert_eq!(f.effects.load(Ordering::SeqCst), 0);
}

#[test]
fn stream_keeps_one_outstanding_frame_and_rejects_stale_or_other_owner_ack() {
    let (s, _) = setup();
    let session = open(&s);
    s.begin_stream("main", &session.id).unwrap();
    let first = s.frame("main", &session.id).unwrap();
    assert!(!s.frame_ready("main", &session.id).unwrap());
    assert!(s.frame("main", &session.id).is_err());
    assert!(s.acknowledge("other", &session.id, first.sequence).is_err());
    assert!(s.acknowledge("main", &session.id, first.sequence + 1).is_err());
    s.acknowledge("main", &session.id, first.sequence).unwrap();
    let second = s.frame("main", &session.id).unwrap();
    assert_ne!(first.sequence, second.sequence);
    assert!(s.acknowledge("main", &session.id, first.sequence).is_err());
    s.close_owner("main");
    assert!(s.acknowledge("main", &session.id, second.sequence).is_err());
}

#[test]
fn simulator_rotation_requires_control_and_invalidates_old_coordinates() {
    let (s, f) = setup();
    f.target.lock().simulator = Some(simulators::Identity::Android {
        serial: "emulator-5554".into(),
        transport: "7".into(),
        boot: "one".into(),
    });
    let session = s.open_simulator("main".into(), "synthetic", Arc::new(|| Ok(()))).unwrap();
    let frame = s.frame("main", &session.id).unwrap();
    assert!(frame.png.is_some());
    assert!(frame.jpeg.is_empty());
    assert!(s.rotate("main", &session.id, 0, frame.geometry_revision).is_err());
    let enabled = s.mode("main", &session.id, true, 1).unwrap();
    assert!(s.rotate("other", &session.id, enabled.control_epoch, frame.geometry_revision).is_err());
    s.rotate("main", &session.id, enabled.control_epoch, frame.geometry_revision).unwrap();
    assert!(s.input("main", &session.id, enabled.control_epoch, frame.geometry_revision, click()).is_err());
    assert_eq!(f.effects.load(Ordering::SeqCst), 1);
    let fresh = s.frame("main", &session.id).unwrap();
    assert!(fresh.geometry_revision > frame.geometry_revision);
    s.input("main", &session.id, enabled.control_epoch, fresh.geometry_revision, click()).unwrap();
}
#[test]
fn simulator_open_cannot_resurrect_closed_owner() {
    let (s, f) = setup();
    let current = s.clone();
    *f.before_list.lock() = Some(Box::new(move || current.close_owner("main")));
    assert!(s.open_simulator("main".into(), "synthetic", Arc::new(|| Ok(()))).is_err());
    assert_eq!(s.count(), 0);
}
#[test]
fn simulator_reboot_rejects_frame_and_input_mode_is_not_implied() {
    let (s, f) = setup();
    f.target.lock().simulator = Some(simulators::Identity::Android {
        serial: "emulator-5580".into(),
        transport: "17".into(),
        boot: "one".into(),
    });
    let session = s.open_simulator("main".into(), "synthetic", Arc::new(|| Ok(()))).unwrap();
    assert!(!session.interactive);
    assert!(s.input("main", &session.id, session.control_epoch, 0, DisplayInput::Click { x: 0.5, y: 0.5 }).is_err());
    f.target.lock().simulator = Some(simulators::Identity::Android {
        serial: "emulator-5580".into(),
        transport: "17".into(),
        boot: "two".into(),
    });
    assert!(s.frame("main", &session.id).is_err());
}
#[test]
fn revoked_control_during_rotation_has_no_effect() {
    let (s, f) = setup();
    let session = open(&s);
    let frame = s.frame("main", &session.id).unwrap();
    let enabled = s.mode("main", &session.id, true, 1).unwrap();
    let current = s.clone();
    let id = session.id.clone();
    *f.before_input.lock() = Some(Box::new(move || {
        current.mode("main", &id, false, 2).unwrap();
    }));
    assert!(s.rotate("main", &session.id, enabled.control_epoch, frame.geometry_revision).is_err());
    assert_eq!(f.effects.load(Ordering::SeqCst), 0);
}

#[test]
fn half_turn_invalidates_coordinates_even_when_frame_dimensions_match() {
    let (s, f) = setup();
    f.target.lock().orientation = Some(0);
    let session = open(&s);
    let first = s.frame("main", &session.id).unwrap();
    let enabled = s.mode("main", &session.id, true, 1).unwrap();
    f.target.lock().orientation = Some(2);
    let next = s.frame("main", &session.id).unwrap();
    assert_eq!((first.width, first.height), (next.width, next.height));
    assert_ne!(first.geometry_revision, next.geometry_revision);
    assert!(s.input("main", &session.id, enabled.control_epoch, first.geometry_revision, click()).is_err());
    assert_eq!(f.effects.load(Ordering::SeqCst), 0);
}

#[test]
fn simulator_target_id_is_backend_issued_and_native_identity_stays_unchanged() {
    let (service, fake) = setup();
    let native = open(&service);
    assert_eq!(native.window.id, 7);
    let json = serde_json::to_value(&native).unwrap();
    assert!(json.get("simulator").is_none());
    assert!(json.get("targetId").is_none());
    fake.target.lock().simulator = Some(simulators::Identity::Android {
        serial: "emulator-5580".into(),
        transport: "17".into(),
        boot: "private-boot-identity".into(),
    });
    let android = service.open_simulator("main".into(), "synthetic", Arc::new(|| Ok(()))).unwrap();
    assert_eq!(android.target_id.as_deref(), Some("android:17:emulator-5580"));
    let json = serde_json::to_value(&android).unwrap();
    assert_eq!(json["targetId"], "android:17:emulator-5580");
    assert_eq!(json["simulator"], "android");
    assert!(!json.to_string().contains("private-boot-identity"));
    let enabled = service.mode("main", &android.id, true, 1).unwrap();
    assert_eq!(enabled.target_id, android.target_id);
}

#[test]
fn revoked_rotation_does_not_wait_for_capture_lane() {
    use std::{sync::mpsc, thread, time::Duration};
    let (service, fake) = setup();
    let session = open(&service);
    let frame = service.frame("main", &session.id).unwrap();
    let enabled = service.mode("main", &session.id, true, 1).unwrap();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    *fake.before_capture.lock() = Some(Box::new(move || {
        entered_tx.send(()).unwrap();
        release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    }));
    let capture_service = service.clone();
    let capture_id = session.id.clone();
    let capture = thread::spawn(move || capture_service.frame("main", &capture_id));
    entered_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    let (result_tx, result_rx) = mpsc::channel();
    let rotate_service = service.clone();
    let rotate_id = session.id.clone();
    let rotation = thread::spawn(move || {
        result_tx
            .send(rotate_service.rotate("main", &rotate_id, enabled.control_epoch, frame.geometry_revision))
            .unwrap();
    });
    service.mode("main", &session.id, false, 2).unwrap();
    let result = result_rx.recv_timeout(Duration::from_millis(500));
    release_tx.send(()).unwrap();
    capture.join().unwrap().unwrap();
    rotation.join().unwrap();
    assert!(result.expect("revoked rotation must settle while capture still owns the lane").is_err());
    assert_eq!(fake.effects.load(Ordering::SeqCst), 0);
}
