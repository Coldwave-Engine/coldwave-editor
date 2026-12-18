use super::*;

async fn prepared(service: &BrowserService, target: &BrowserTarget) -> (BrowserHandle, String) {
    let target = service.resume("session", &target.handle.target_id).unwrap();
    let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
    (target.handle, snapshot.snapshot_id)
}
fn click(
    service: Arc<BrowserService>,
    handle: BrowserHandle,
    snapshot: String,
    cancel: CancellationToken,
) -> tokio::task::JoinHandle<ide_core::IdeResult<BrowserInteractionReceipt>> {
    tokio::spawn(async move {
        service
            .interact(handle, snapshot, "node-1".into(), BrowserInteraction::Click, Arc::new(|| Ok(())), cancel)
            .await
    })
}
#[tokio::test]
async fn action_requires_control_current_snapshot_and_explicit_session() {
    let (service, engine, target) = setup().await;
    let snapshot = service.inspect(target.handle.clone(), CancellationToken::new()).await.unwrap();
    assert!(
        service
            .interact(
                target.handle.clone(),
                snapshot.snapshot_id,
                "node-1".into(),
                BrowserInteraction::Click,
                Arc::new(|| Ok(())),
                CancellationToken::new()
            )
            .await
            .is_err()
    );
    let (handle, snapshot) = prepared(&service, &target).await;
    let mut wrong = handle.clone();
    wrong.project_session_id = "different".into();
    assert!(
        service
            .interact(
                wrong,
                snapshot.clone(),
                "node-1".into(),
                BrowserInteraction::Click,
                Arc::new(|| Ok(())),
                CancellationToken::new()
            )
            .await
            .is_err()
    );
    assert!(
        service
            .interact(
                handle.clone(),
                "stale".into(),
                "node-1".into(),
                BrowserInteraction::Click,
                Arc::new(|| Ok(())),
                CancellationToken::new()
            )
            .await
            .is_err()
    );
    assert!(
        service
            .interact(
                handle.clone(),
                snapshot.clone(),
                "not-in-snapshot".into(),
                BrowserInteraction::Click,
                Arc::new(|| Ok(())),
                CancellationToken::new()
            )
            .await
            .is_err()
    );
    assert_eq!(engine.action_effects.load(Ordering::SeqCst), 0);
    let result = service
        .interact(
            handle.clone(),
            snapshot.clone(),
            "node-1".into(),
            BrowserInteraction::Click,
            Arc::new(|| Ok(())),
            CancellationToken::new(),
        )
        .await
        .unwrap();
    assert!(result.dispatched && result.requires_snapshot);
    assert_eq!(result.action, "click");
    assert_eq!(engine.action_effects.load(Ordering::SeqCst), 1);
    assert!(
        service
            .interact(
                handle,
                snapshot,
                "node-1".into(),
                BrowserInteraction::Click,
                Arc::new(|| Ok(())),
                CancellationToken::new()
            )
            .await
            .is_err()
    );
}
#[tokio::test]
async fn takeover_during_pointer_travel_prevents_action_and_releases_lane() {
    let (service, engine, target) = setup().await;
    let (handle, snapshot) = prepared(&service, &target).await;
    let gate = Arc::new(Notify::new());
    *engine.action_gate.lock().unwrap() = Some(gate.clone());
    let work = click(service.clone(), handle, snapshot, CancellationToken::new());
    engine.action_started.notified().await;
    let human = service.takeover("session", &target.handle.target_id).unwrap();
    assert!(work.await.unwrap().is_err());
    gate.notify_one();
    let snapshot = service.inspect(human.handle, CancellationToken::new()).await.unwrap();
    assert_eq!(snapshot.nodes.len(), 1);
    assert_eq!(engine.action_effects.load(Ordering::SeqCst), 0);
}
#[tokio::test]
async fn queued_second_action_cannot_reuse_a_consumed_snapshot() {
    let (service, engine, target) = setup().await;
    let (handle, snapshot) = prepared(&service, &target).await;
    let gate = Arc::new(Notify::new());
    *engine.action_gate.lock().unwrap() = Some(gate.clone());
    let first = click(service.clone(), handle.clone(), snapshot.clone(), CancellationToken::new());
    engine.action_started.notified().await;
    let second = click(service.clone(), handle, snapshot, CancellationToken::new());
    gate.notify_one();
    assert!(first.await.unwrap().is_ok());
    assert!(second.await.unwrap().is_err());
    assert_eq!(engine.action_effects.load(Ordering::SeqCst), 1);
}
#[tokio::test]
async fn cancellation_and_dropped_call_prevent_deferred_dispatch() {
    for abort in [false, true] {
        let (service, engine, target) = setup().await;
        let (handle, snapshot) = prepared(&service, &target).await;
        let gate = Arc::new(Notify::new());
        *engine.action_gate.lock().unwrap() = Some(gate.clone());
        let cancel = CancellationToken::new();
        let work = click(service.clone(), handle.clone(), snapshot, cancel.clone());
        engine.action_started.notified().await;
        if abort {
            work.abort();
            assert!(work.await.is_err());
        } else {
            cancel.cancel();
            assert!(work.await.unwrap().is_err());
        }
        gate.notify_one();
        service.inspect(handle, CancellationToken::new()).await.unwrap();
        assert_eq!(engine.action_effects.load(Ordering::SeqCst), 0);
    }
}
#[tokio::test]
async fn session_close_and_navigation_revoke_pending_actions() {
    for close in [false, true] {
        let (service, engine, target) = setup().await;
        let (handle, snapshot) = prepared(&service, &target).await;
        let gate = Arc::new(Notify::new());
        *engine.action_gate.lock().unwrap() = Some(gate.clone());
        let work = click(service.clone(), handle, snapshot, CancellationToken::new());
        engine.action_started.notified().await;
        if close {
            service.close_session("session");
        } else {
            engine.events.lock().unwrap()[&target.handle.target_id]
                .navigation_started(&target.handle.target_id, "http://localhost/next")
                .unwrap();
        }
        assert!(work.await.unwrap().is_err());
        gate.notify_one();
        tokio::time::timeout(std::time::Duration::from_secs(1), engine.action_finished.notified()).await.unwrap();
        assert_eq!(engine.action_effects.load(Ordering::SeqCst), 0);
    }
}
#[tokio::test]
async fn hidden_targets_and_oversize_text_do_not_dispatch_or_echo_text() {
    let (service, engine, target) = setup().await;
    let (handle, snapshot) = prepared(&service, &target).await;
    let value = "private".repeat(3000);
    let error = service
        .interact(
            handle.clone(),
            snapshot,
            "node-1".into(),
            BrowserInteraction::Type { text: value.clone() },
            Arc::new(|| Ok(())),
            CancellationToken::new(),
        )
        .await
        .err()
        .unwrap();
    assert!(!error.message.contains("private"));
    let mut hidden = bounds();
    hidden.visible = false;
    service.set_bounds("session", &target.handle.target_id, hidden).await.unwrap();
    let snapshot = service.inspect(handle.clone(), CancellationToken::new()).await.unwrap();
    assert!(
        service
            .interact(
                handle,
                snapshot.snapshot_id,
                "node-1".into(),
                BrowserInteraction::Click,
                Arc::new(|| Ok(())),
                CancellationToken::new()
            )
            .await
            .is_err()
    );
    assert_eq!(engine.action_effects.load(Ordering::SeqCst), 0);
}
#[tokio::test]
async fn typing_receipt_does_not_include_request_text() {
    let (service, engine, target) = setup().await;
    let (handle, snapshot) = prepared(&service, &target).await;
    let receipt = service
        .interact(
            handle,
            snapshot,
            "node-1".into(),
            BrowserInteraction::Type { text: "private text".into() },
            Arc::new(|| Ok(())),
            CancellationToken::new(),
        )
        .await
        .unwrap();
    let json = serde_json::to_string(&receipt).unwrap();
    assert!(!json.contains("private"));
    assert_eq!(receipt.action, "type");
    assert_eq!(engine.action_effects.load(Ordering::SeqCst), 1);
}

async fn authority_revocation_prevents_dispatch(during_travel: bool) {
    let (service, engine, target) = setup().await;
    let (handle, snapshot) = prepared(&service, &target).await;
    let allowed = Arc::new(std::sync::atomic::AtomicBool::new(during_travel));
    let check = allowed.clone();
    let authority: EngineInteractionGuard = Arc::new(move || {
        if check.load(Ordering::Acquire) { Ok(()) } else { Err(IdeError::unavailable("Project is restricted")) }
    });
    let gate = Arc::new(Notify::new());
    if during_travel {
        *engine.action_gate.lock().unwrap() = Some(gate.clone());
    }
    let work_service = service.clone();
    let work = tokio::spawn(async move {
        work_service
            .interact(handle, snapshot, "node-1".into(), BrowserInteraction::Click, authority, CancellationToken::new())
            .await
    });
    if during_travel {
        engine.action_started.notified().await;
        allowed.store(false, Ordering::Release);
        gate.notify_one();
    }
    let result = tokio::time::timeout(std::time::Duration::from_secs(1), work).await.unwrap().unwrap();
    assert!(result.is_err(), "revoked authority must reject the action");
    assert_eq!(engine.action_effects.load(Ordering::SeqCst), 0);
    // A caller may later regain trust, but no already-started effect is replayed.
    allowed.store(true, Ordering::Release);
    assert_eq!(engine.action_effects.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn denied_authority_before_start_prevents_dispatch() {
    authority_revocation_prevents_dispatch(false).await;
}
#[tokio::test]
async fn revoked_authority_during_pointer_travel_prevents_dispatch() {
    authority_revocation_prevents_dispatch(true).await;
}
