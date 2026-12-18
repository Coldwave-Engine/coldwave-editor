use super::*;
use ide_core::error::ErrorKind;
use ide_core::{CancellationToken, IdeError};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};
use tokio::sync::Notify;

#[derive(Default)]
struct FakeEngine {
    action_gate: Mutex<Option<Arc<Notify>>>,
    action_started: Arc<Notify>,
    action_finished: Arc<Notify>,
    action_effects: Arc<AtomicUsize>,
    events: Arc<Mutex<HashMap<String, Arc<dyn BrowserEvents>>>>,
    profiles: Arc<Mutex<HashMap<String, Option<String>>>>,
    open_gate: Mutex<Option<Arc<Notify>>>,
    open_started: Arc<Notify>,
    clear_gate: Mutex<Option<Arc<Notify>>>,
    clear_started: Arc<Notify>,
    fail_clear: Mutex<bool>,
    cleared: Arc<Mutex<Vec<String>>>,
    navigation_gate: Mutex<Option<Arc<Notify>>>,
    inspection_gate: Mutex<Option<Arc<Notify>>>,
    bounds_gate: Mutex<Option<Arc<Notify>>>,
    inspection_started: Arc<Notify>,
    bounds_started: Arc<Notify>,
    inspections: Arc<AtomicUsize>,
    applied_bounds: Arc<Mutex<Vec<u32>>>,
    fail_bounds: Mutex<bool>,
    capture_gate: Mutex<Option<Arc<Notify>>>,
    viewport: Mutex<Option<BrowserViewport>>,
    capture_dimensions: Mutex<Option<(u32, u32)>>,
    started: Arc<Notify>,
    effects: Arc<AtomicUsize>,
    fail_navigation: Mutex<bool>,
}
fn ready<T: Send + 'static>(value: T) -> EngineFuture<T> {
    Box::pin(async move { Ok(value) })
}
impl BrowserEngine for FakeEngine {
    fn capabilities(&self) -> BrowserCapabilities {
        BrowserCapabilities {
            available: true,
            engine: "test".into(),
            platform: "test".into(),
            local_only: true,
            capture: true,
            inspect: true,
            annotation: true,
            persistent_profiles: true,
            reason: None,
        }
    }
    fn open(&self, request: EngineOpen, events: Arc<dyn BrowserEvents>) -> EngineFuture<()> {
        let gate = self.open_gate.lock().unwrap().take();
        let started = self.open_started.clone();
        let profiles = self.profiles.clone();
        let registry = self.events.clone();
        Box::pin(async move {
            started.notify_one();
            if let Some(gate) = gate {
                gate.notified().await;
            }
            let generation = events.navigation_started(&request.target_id, &request.url)?;
            events.navigation_finished(&request.target_id, generation, request.url, "Fixture".into(), false, false);
            profiles.lock().unwrap().insert(request.target_id.clone(), request.profile_id);
            registry.lock().unwrap().insert(request.target_id, events);
            Ok(())
        })
    }
    fn navigate(&self, target: String, nav: BrowserNavigation) -> EngineFuture<()> {
        if *self.fail_navigation.lock().unwrap() {
            return Box::pin(async { Err(IdeError::unavailable("navigation rejected")) });
        }
        let events = self.events.lock().unwrap()[&target].clone();
        let gate = self.navigation_gate.lock().unwrap().take();
        let started = self.started.clone();
        let effects = self.effects.clone();
        Box::pin(async move {
            let url = match nav {
                BrowserNavigation::Url { url } => url,
                _ => "http://localhost/".into(),
            };
            let generation = events.navigation_started(&target, &url)?;
            effects.fetch_add(1, Ordering::SeqCst);
            started.notify_one();
            if let Some(gate) = gate {
                gate.notified().await;
            }
            events.navigation_finished(&target, generation, url, "Loaded".into(), true, false);
            Ok(())
        })
    }
    fn set_bounds(&self, _: String, bounds: BrowserBounds) -> EngineFuture<()> {
        if *self.fail_bounds.lock().unwrap() {
            return Box::pin(async { Err(IdeError::unavailable("bounds rejected")) });
        }
        let gate = self.bounds_gate.lock().unwrap().take();
        let started = self.bounds_started.clone();
        let applied = self.applied_bounds.clone();
        Box::pin(async move {
            started.notify_one();
            if let Some(gate) = gate {
                gate.notified().await;
            }
            applied.lock().unwrap().push(bounds.width);
            Ok(())
        })
    }
    fn focus(&self, _: String) -> EngineFuture<()> {
        ready(())
    }
    fn set_zoom(&self, _: String, _: f64) -> EngineFuture<()> {
        ready(())
    }
    fn inspect(&self, _: String) -> EngineFuture<EngineInspection> {
        let gate = self.inspection_gate.lock().unwrap().take();
        let started = self.inspection_started.clone();
        let count = self.inspections.clone();
        let inspection = EngineInspection {
            url: "http://localhost/".into(),
            title: "Fixture".into(),
            viewport: self.viewport.lock().unwrap().clone().unwrap_or(BrowserViewport {
                width: 800,
                height: 600,
                device_scale_factor: 1.0,
                scroll_x: 0.0,
                scroll_y: 0.0,
            }),
            nodes: vec![BrowserNode {
                element_ref: "node-1".into(),
                tag: "button".into(),
                role: "button".into(),
                name: "Run".into(),
                text: "Run".into(),
                bounds: None,
            }],
            console: vec![],
        };
        Box::pin(async move {
            count.fetch_add(1, Ordering::SeqCst);
            started.notify_one();
            if let Some(gate) = gate {
                gate.notified().await;
            }
            Ok(inspection)
        })
    }
    fn capture(&self, _: String) -> EngineFuture<EngineCapture> {
        let (width, height) = self.capture_dimensions.lock().unwrap().unwrap_or((800, 600));
        let gate = self.capture_gate.lock().unwrap().take();
        let started = self.started.clone();
        Box::pin(async move {
            started.notify_one();
            if let Some(gate) = gate {
                gate.notified().await;
            }
            let mut png = vec![0; 33];
            png[..8].copy_from_slice(b"\x89PNG\r\n\x1a\n");
            png[8..12].copy_from_slice(&13u32.to_be_bytes());
            png[12..16].copy_from_slice(b"IHDR");
            png[16..20].copy_from_slice(&width.to_be_bytes());
            png[20..24].copy_from_slice(&height.to_be_bytes());
            Ok(EngineCapture { png, width, height })
        })
    }
    fn annotate(&self, _: String, _: String) -> EngineFuture<()> {
        ready(())
    }
    fn interact(&self, _: String, _: String, _: BrowserInteraction, guard: EngineInteractionGuard) -> EngineFuture<()> {
        let gate = self.action_gate.lock().unwrap().take();
        let started = self.action_started.clone();
        let finished = self.action_finished.clone();
        let effects = self.action_effects.clone();
        Box::pin(async move {
            guard()?;
            started.notify_one();
            if let Some(gate) = gate {
                gate.notified().await;
            }
            let allowed = guard();
            if allowed.is_ok() {
                effects.fetch_add(1, Ordering::SeqCst);
            }
            finished.notify_one();
            allowed
        })
    }
    fn close(&self, target: &str) {
        self.events.lock().unwrap().remove(target);
        self.profiles.lock().unwrap().remove(target);
    }
    fn close_profile(&self, profile: String) -> EngineFuture<()> {
        assert!(!self.profiles.lock().unwrap().values().any(|id| id.as_ref() == Some(&profile)));
        ready(())
    }
    fn clear_data(&self, profile: String) -> EngineFuture<()> {
        let gate = self.clear_gate.lock().unwrap().take();
        let started = self.clear_started.clone();
        let cleared = self.cleared.clone();
        let failed = *self.fail_clear.lock().unwrap();
        Box::pin(async move {
            started.notify_one();
            if let Some(gate) = gate {
                gate.notified().await;
            }
            if failed {
                return Err(IdeError::unavailable("fixture clear failed"));
            }
            cleared.lock().unwrap().push(profile);
            Ok(())
        })
    }
}
fn bounds() -> BrowserBounds {
    BrowserBounds { x: 0.0, y: 0.0, width: 800, height: 600, visible: true }
}
async fn setup() -> (Arc<BrowserService>, Arc<FakeEngine>, BrowserTarget) {
    let service = Arc::new(BrowserService::default());
    let engine = Arc::new(FakeEngine::default());
    service.install_engine(engine.clone()).unwrap();
    let target = service.open("session".into(), "main".into(), "http://localhost/".into(), bounds()).await.unwrap();
    (service, engine, target)
}

#[path = "profile_tests.rs"]
mod profile_tests;

#[test]
fn loopback_policy_rejects_other_origins_and_credentials() {
    for url in ["http://localhost:3000", "http://127.0.0.1:3000/", "https://[::1]/"] {
        assert!(local_url(url).is_ok(), "{url}");
    }
    for url in [
        "http://localhost.evil/",
        "http://evil.localhost/",
        "https://example.com/",
        "file:///tmp/a",
        "http://user@localhost/",
        "http://127.0.0.2/",
    ] {
        assert!(local_url(url).is_err(), "{url}");
    }
}
#[tokio::test]
async fn unavailable_engine_fails_without_creating_a_target() {
    let service = Arc::new(BrowserService::default());
    assert!(service.open("s".into(), "w".into(), "http://localhost/".into(), bounds()).await.is_err());
    assert!(service.list("s").is_empty());
}
#[tokio::test]
async fn target_identity_and_engine_are_not_replaced() {
    let (service, engine, target) = setup().await;
    assert!(service.install_engine(engine).is_err());
    assert!(service.status("other-session", &target.handle.target_id).is_err());
    let next = service.open("session".into(), "main".into(), "http://localhost/".into(), bounds()).await.unwrap();
    assert_ne!(target.profile_id, next.profile_id);
    assert_ne!(target.handle.target_id, next.handle.target_id);
}
#[tokio::test]
async fn navigation_rejects_old_generations_and_snapshots() {
    let (service, _, target) = setup().await;
    let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
    let after = service
        .navigate(target.handle.clone(), BrowserNavigation::Reload, false, CancellationToken::new())
        .await
        .unwrap();
    assert!(after.handle.generation > target.handle.generation);
    assert!(service.validate_snapshot(&target.handle, &snapshot.snapshot_id).is_err());
    assert!(service.inspect(target.handle, CancellationToken::new()).await.is_err());
}
#[tokio::test]
async fn takeover_invalidates_snapshots_and_requires_fresh_control() {
    let (service, _, target) = setup().await;
    let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
    let human = service.takeover("session", &target.handle.target_id).unwrap();
    assert_eq!(human.control, BrowserControl::Human);
    assert!(service.validate_snapshot(&human.handle, &snapshot.snapshot_id).is_err());
    assert!(service.navigate(human.handle, BrowserNavigation::Reload, true, CancellationToken::new()).await.is_err());
    let resumed = service.resume("session", &target.handle.target_id).unwrap();
    assert!(resumed.handle.control_epoch > target.handle.control_epoch);
}
#[tokio::test]
async fn late_capture_after_takeover_cannot_register_an_artifact() {
    let (service, engine, target) = setup().await;
    let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
    let gate = Arc::new(Notify::new());
    *engine.capture_gate.lock().unwrap() = Some(gate.clone());
    let capture_service = service.clone();
    let handle = target.handle.clone();
    let work =
        tokio::spawn(
            async move { capture_service.capture(handle, &snapshot.snapshot_id, CancellationToken::new()).await },
        );
    engine.started.notified().await;
    service.takeover("session", &target.handle.target_id).unwrap();
    assert!(work.await.unwrap().is_err());
    gate.notify_one();
}
#[tokio::test]
async fn cancelled_navigation_keeps_its_lane_until_native_dispatch_settles() {
    let (service, engine, target) = setup().await;
    let gate = Arc::new(Notify::new());
    *engine.navigation_gate.lock().unwrap() = Some(gate.clone());
    let cancel = CancellationToken::new();
    let first_service = service.clone();
    let first_cancel = cancel.clone();
    let first_handle = target.handle.clone();
    let first = tokio::spawn(async move {
        first_service.navigate(first_handle, BrowserNavigation::Reload, false, first_cancel).await
    });
    engine.started.notified().await;
    cancel.cancel();
    assert!(first.await.unwrap().is_err());
    service.takeover("session", &target.handle.target_id).unwrap();
    let current = service.resume("session", &target.handle.target_id).unwrap();
    let next_service = service.clone();
    let next = tokio::spawn(async move {
        next_service.navigate(current.handle, BrowserNavigation::Reload, true, CancellationToken::new()).await
    });
    tokio::task::yield_now().await;
    assert_eq!(engine.effects.load(Ordering::SeqCst), 1);
    gate.notify_one();
    next.await.unwrap().unwrap();
    assert_eq!(engine.effects.load(Ordering::SeqCst), 2);
}
#[tokio::test]
async fn takeover_during_navigation_reports_unknown_outcome() {
    let (service, engine, target) = setup().await;
    let gate = Arc::new(Notify::new());
    *engine.navigation_gate.lock().unwrap() = Some(gate.clone());
    let nav_service = service.clone();
    let handle = target.handle.clone();
    let task = tokio::spawn(async move {
        nav_service.navigate(handle, BrowserNavigation::Reload, false, CancellationToken::new()).await
    });
    engine.started.notified().await;
    service.takeover("session", &target.handle.target_id).unwrap();
    gate.notify_one();
    assert!(task.await.unwrap().unwrap_err().message.contains("outcome unknown"));
}
#[tokio::test]
async fn rejected_navigation_is_observably_failed() {
    let (service, engine, target) = setup().await;
    *engine.fail_navigation.lock().unwrap() = true;
    assert!(
        service
            .navigate(target.handle.clone(), BrowserNavigation::Back, false, CancellationToken::new())
            .await
            .is_err()
    );
    assert_eq!(service.status("session", &target.handle.target_id).unwrap().state, BrowserTargetState::Failed);
}
#[tokio::test]
async fn closed_queued_target_cannot_dispatch() {
    let (service, engine, target) = setup().await;
    service.close("session", &target.handle.target_id).unwrap();
    assert!(service.navigate(target.handle, BrowserNavigation::Reload, false, CancellationToken::new()).await.is_err());
    assert_eq!(engine.effects.load(Ordering::SeqCst), 0);
}
#[tokio::test]
async fn captures_are_scoped_and_historical_until_session_closes() {
    let (service, _, target) = setup().await;
    let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
    let artifact =
        service.capture(target.handle.clone(), &snapshot.snapshot_id, CancellationToken::new()).await.unwrap();
    assert!(service.artifact("other", &target.handle.target_id, &artifact.artifact_id).is_err());
    service.navigate(target.handle.clone(), BrowserNavigation::Reload, false, CancellationToken::new()).await.unwrap();
    assert!(service.artifact("session", &target.handle.target_id, &artifact.artifact_id).is_ok());
    service.close_session("session");
    assert!(service.artifact("session", &target.handle.target_id, &artifact.artifact_id).is_err());
}
#[tokio::test]
async fn resize_invalidates_capture_and_annotation_references() {
    let (service, _, target) = setup().await;
    let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
    let mut changed = bounds();
    changed.width = 801;
    service.set_bounds("session", &target.handle.target_id, changed).await.unwrap();
    let error =
        service.capture(target.handle.clone(), &snapshot.snapshot_id, CancellationToken::new()).await.unwrap_err();
    assert_eq!(error.kind, ErrorKind::OutOfSync);
    assert!(service.annotate(target.handle, &snapshot.snapshot_id, "node-1", "note".into()).await.is_err());
}

#[tokio::test]
async fn closed_session_cannot_recreate_a_target() {
    let (service, _, _) = setup().await;
    service.close_session("session");
    assert!(service.open("session".into(), "main".into(), "http://localhost/".into(), bounds()).await.is_err());
}

#[tokio::test]
async fn queued_agent_navigation_rejects_a_superseded_snapshot() {
    let (service, _, target) = setup().await;
    let current = service.resume("session", &target.handle.target_id).unwrap();
    let first = service.inspect(current.handle.clone(), CancellationToken::new()).await.unwrap();
    service.inspect(current.handle.clone(), CancellationToken::new()).await.unwrap();
    assert!(
        service
            .navigate_snapshot(current.handle, BrowserNavigation::Reload, first.snapshot_id, CancellationToken::new())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn cancelled_inspection_drains_before_another_inspection_updates_refs() {
    let (service, engine, target) = setup().await;
    let gate = Arc::new(Notify::new());
    *engine.inspection_gate.lock().unwrap() = Some(gate.clone());
    let cancel = CancellationToken::new();
    let first_service = service.clone();
    let first_handle = target.handle.clone();
    let first_cancel = cancel.clone();
    let first = tokio::spawn(async move { first_service.inspect(first_handle, first_cancel).await });
    engine.inspection_started.notified().await;
    cancel.cancel();
    assert!(first.await.unwrap().is_err());
    let second_service = service.clone();
    let second = tokio::spawn(async move { second_service.inspect(target.handle, CancellationToken::new()).await });
    tokio::task::yield_now().await;
    assert_eq!(engine.inspections.load(Ordering::SeqCst), 1);
    gate.notify_one();
    second.await.unwrap().unwrap();
    assert_eq!(engine.inspections.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn resize_operations_apply_in_order_and_only_publish_applied_bounds() {
    let (service, engine, target) = setup().await;
    let gate = Arc::new(Notify::new());
    *engine.bounds_gate.lock().unwrap() = Some(gate.clone());
    let first_service = service.clone();
    let target_id = target.handle.target_id.clone();
    let first = tokio::spawn(async move {
        let mut b = bounds();
        b.width = 400;
        first_service.set_bounds("session", &target_id, b).await
    });
    engine.bounds_started.notified().await;
    assert_eq!(service.status("session", &target.handle.target_id).unwrap().bounds.width, 800);
    let second_service = service.clone();
    let target_id = target.handle.target_id.clone();
    let second = tokio::spawn(async move {
        let mut b = bounds();
        b.width = 500;
        second_service.set_bounds("session", &target_id, b).await
    });
    tokio::task::yield_now().await;
    assert!(engine.applied_bounds.lock().unwrap().is_empty());
    gate.notify_one();
    first.await.unwrap().unwrap();
    second.await.unwrap().unwrap();
    assert_eq!(*engine.applied_bounds.lock().unwrap(), [400, 500]);
    assert_eq!(service.status("session", &target.handle.target_id).unwrap().bounds.width, 500);
}

#[tokio::test]
async fn failed_resize_keeps_last_applied_dimensions() {
    let (service, engine, target) = setup().await;
    *engine.fail_bounds.lock().unwrap() = true;
    let mut b = bounds();
    b.width = 400;
    assert!(service.set_bounds("session", &target.handle.target_id, b).await.is_err());
    assert_eq!(service.status("session", &target.handle.target_id).unwrap().bounds.width, 800);
}

#[tokio::test]
async fn capture_accepts_integer_css_viewport_rounding_at_page_zoom() {
    for (width, height, scale, pixels) in [
        (668, 312, 2.5, (1672, 780)),
        (668, 312, 2.5, (1672, 782)),
        (384, 256, 2.5, (960, 640)),
        (800, 600, 2.0, (1598, 1202)),
        (800, 600, 0.5, (400, 300)),
    ] {
        let (service, engine, target) = setup().await;
        *engine.viewport.lock().unwrap() =
            Some(BrowserViewport { width, height, device_scale_factor: scale, scroll_x: 0.0, scroll_y: 0.0 });
        *engine.capture_dimensions.lock().unwrap() = Some(pixels);
        let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
        let artifact = service.capture(target.handle, &snapshot.snapshot_id, CancellationToken::new()).await.unwrap();
        assert_eq!((artifact.width, artifact.height), pixels);
    }
}

#[tokio::test]
async fn capture_rejects_dimensions_beyond_one_css_pixel() {
    for (width, height, scale, pixels) in [
        (668, 312, 2.5, (1673, 780)),
        (668, 312, 2.5, (1672, 783)),
        (800, 600, 2.0, (1597, 1200)),
        (800, 600, 0.5, (401, 300)),
    ] {
        let (service, engine, target) = setup().await;
        *engine.viewport.lock().unwrap() =
            Some(BrowserViewport { width, height, device_scale_factor: scale, scroll_x: 0.0, scroll_y: 0.0 });
        *engine.capture_dimensions.lock().unwrap() = Some(pixels);
        let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
        let error = service.capture(target.handle, &snapshot.snapshot_id, CancellationToken::new()).await.unwrap_err();
        assert_eq!(error.kind, ErrorKind::OutOfSync);
        assert_eq!(error.message, "browser capture dimensions changed");
    }
}

#[tokio::test]
async fn zoom_invalidates_capture_even_when_pixel_dimensions_still_match() {
    let (service, _, target) = setup().await;
    let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
    let zoomed = service.set_zoom(target.handle, 1.001).await.unwrap();
    let error = service.capture(zoomed.handle, &snapshot.snapshot_id, CancellationToken::new()).await.unwrap_err();
    assert_eq!(error.kind, ErrorKind::OutOfSync);
}

#[tokio::test]
async fn readiness_cannot_promote_a_replaced_run_receipt() {
    let (service, _, target) = setup().await;
    let first = BrowserPreview {
        ownership: BrowserOwnership::OwnedRun,
        run_config_id: Some("dev-server".into()),
        run_id: Some(ide_core::RunId::next()),
        state: BrowserPreviewState::Starting,
    };
    service.preview("session", &target.handle.target_id, first.clone()).unwrap();
    let second = BrowserPreview { run_id: Some(ide_core::RunId::next()), ..first.clone() };
    service.preview("session", &target.handle.target_id, second.clone()).unwrap();
    assert!(service.preview_ready(&target.handle, &target.url, &first).is_err());
    let current = service.status("session", &target.handle.target_id).unwrap().preview.unwrap();
    assert_eq!(current.run_id, second.run_id);
    assert_eq!(current.state, BrowserPreviewState::Starting);
    let ready = service.preview_ready(&target.handle, &target.url, &second).unwrap().preview.unwrap();
    assert_eq!(ready.run_id, second.run_id);
    assert_eq!(ready.state, BrowserPreviewState::Ready);
}

#[tokio::test]
async fn readiness_cannot_revive_a_stopped_preview_or_superseded_handle() {
    let (service, _, target) = setup().await;
    let expected = target.preview.unwrap();
    let stopped = BrowserPreview { state: BrowserPreviewState::Stopped, ..expected.clone() };
    service.preview("session", &target.handle.target_id, stopped).unwrap();
    assert!(service.preview_ready(&target.handle, &target.url, &expected).is_err());
    assert_eq!(
        service.status("session", &target.handle.target_id).unwrap().preview.unwrap().state,
        BrowserPreviewState::Stopped
    );
    service.preview("session", &target.handle.target_id, expected.clone()).unwrap();
    let current = service.takeover("session", &target.handle.target_id).unwrap();
    assert!(service.preview_ready(&target.handle, &target.url, &expected).is_err());
    assert!(service.preview_ready(&current.handle, "http://localhost/another", &expected).is_err());
    assert_eq!(
        service.status("session", &target.handle.target_id).unwrap().preview.unwrap().state,
        BrowserPreviewState::Starting
    );
}

#[tokio::test]
async fn stopped_status_from_an_old_run_preserves_the_new_run_receipt() {
    let (service, _, target) = setup().await;
    let first = BrowserPreview {
        ownership: BrowserOwnership::OwnedRun,
        run_config_id: Some("dev-server".into()),
        run_id: Some(ide_core::RunId::next()),
        state: BrowserPreviewState::Ready,
    };
    service.preview("session", &target.handle.target_id, first).unwrap();
    let observed = service.status("session", &target.handle.target_id).unwrap().preview.unwrap();
    let second = BrowserPreview {
        run_id: Some(ide_core::RunId::next()),
        state: BrowserPreviewState::Starting,
        ..observed.clone()
    };
    service.preview("session", &target.handle.target_id, second.clone()).unwrap();
    let current = service.preview_stopped("session", &target.handle.target_id, &observed).unwrap().preview.unwrap();
    assert_eq!(current.run_id, second.run_id);
    assert_eq!(current.run_config_id, second.run_config_id);
    assert_eq!(current.state, BrowserPreviewState::Starting);
    let stopped = service.preview_stopped("session", &target.handle.target_id, &second).unwrap().preview.unwrap();
    assert_eq!(stopped.run_id, second.run_id);
    assert_eq!(stopped.state, BrowserPreviewState::Stopped);
}

#[path = "interaction_tests.rs"]
mod interaction_tests;
