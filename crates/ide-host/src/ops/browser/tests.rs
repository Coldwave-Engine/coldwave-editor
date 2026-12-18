use super::*;
use crate::HostConfig;
use ide_core::{NullSink, error::ErrorKind};
use std::path::PathBuf;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

#[derive(Default)]
struct TestEngine {
    clear_gate: Mutex<Option<(oneshot::Sender<()>, oneshot::Receiver<()>)>>,
    action_gate: Mutex<Option<(oneshot::Sender<()>, oneshot::Receiver<()>)>>,
    action_finished: Arc<tokio::sync::Notify>,
    action_effects: Arc<std::sync::atomic::AtomicUsize>,
}
fn unsupported<T: Send + 'static>() -> EngineFuture<T> {
    Box::pin(async { Err(IdeError::unavailable("not needed by host ownership fixture")) })
}
impl BrowserEngine for TestEngine {
    fn capabilities(&self) -> BrowserCapabilities {
        BrowserCapabilities {
            available: true,
            engine: "ownership-fixture".into(),
            platform: "test".into(),
            local_only: true,
            capture: false,
            inspect: true,
            annotation: false,
            persistent_profiles: true,
            reason: None,
        }
    }
    fn open(&self, request: EngineOpen, events: Arc<dyn BrowserEvents>) -> EngineFuture<()> {
        Box::pin(async move {
            let generation = events.navigation_started(&request.target_id, &request.url)?;
            events.navigation_finished(&request.target_id, generation, request.url, "Fixture".into(), false, false);
            Ok(())
        })
    }
    fn navigate(&self, _: String, _: BrowserNavigation) -> EngineFuture<()> {
        unsupported()
    }
    fn set_bounds(&self, _: String, _: BrowserBounds) -> EngineFuture<()> {
        unsupported()
    }
    fn focus(&self, _: String) -> EngineFuture<()> {
        unsupported()
    }
    fn set_zoom(&self, _: String, _: f64) -> EngineFuture<()> {
        unsupported()
    }
    fn inspect(&self, _: String) -> EngineFuture<EngineInspection> {
        Box::pin(async {
            Ok(EngineInspection {
                url: "http://localhost:3000/".into(),
                title: "Fixture".into(),
                viewport: BrowserViewport {
                    width: 800,
                    height: 600,
                    device_scale_factor: 1.0,
                    scroll_x: 0.0,
                    scroll_y: 0.0,
                },
                nodes: vec![BrowserNode {
                    element_ref: "node-1".into(),
                    tag: "button".into(),
                    role: "button".into(),
                    name: "Run".into(),
                    text: "Run".into(),
                    bounds: None,
                }],
                console: vec![],
            })
        })
    }
    fn interact(&self, _: String, _: String, _: BrowserInteraction, guard: EngineInteractionGuard) -> EngineFuture<()> {
        let gate = self.action_gate.lock().unwrap().take();
        let effects = self.action_effects.clone();
        let finished = self.action_finished.clone();
        Box::pin(async move {
            guard()?;
            if let Some((started, release)) = gate {
                started.send(()).unwrap();
                release.await.unwrap();
            }
            let allowed = guard();
            if allowed.is_ok() {
                effects.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            }
            finished.notify_one();
            allowed
        })
    }
    fn capture(&self, _: String) -> EngineFuture<EngineCapture> {
        unsupported()
    }
    fn annotate(&self, _: String, _: String) -> EngineFuture<()> {
        unsupported()
    }
    fn close(&self, _: &str) {}
    fn close_profile(&self, _: String) -> EngineFuture<()> {
        Box::pin(async { Ok(()) })
    }
    fn clear_data(&self, _: String) -> EngineFuture<()> {
        let gate = self.clear_gate.lock().unwrap().take();
        Box::pin(async move {
            if let Some((started, release)) = gate {
                started.send(()).unwrap();
                release.await.unwrap();
            }
            Ok(())
        })
    }
}
struct Fixture {
    host: Host,
    root: PathBuf,
    other: PathBuf,
    engine: Arc<TestEngine>,
    _temp: tempfile::TempDir,
}
impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let base = dunce::canonicalize(temp.path()).unwrap();
        let root = base.join("project");
        let other = base.join("other");
        std::fs::create_dir(&root).unwrap();
        std::fs::create_dir(&other).unwrap();
        let host = Host::new(HostConfig {
            config_dir: base.join("config"),
            data_dir: base.join("data"),
            local_data_dir: base.join("local"),
            languages: Arc::new(ide_language::LanguageRegistry::load(None).unwrap()),
            syntax: Arc::default(),
            sink_for: Box::new(|_| Arc::new(NullSink)),
            owner: |window| window,
            runtime: tokio::runtime::Handle::current(),
            project_environment: false,
        });
        host.trust.decide(&root, true, false).unwrap();
        host.trust.decide(&other, true, false).unwrap();
        host.open_project("main", &root).unwrap();
        let engine = Arc::new(TestEngine::default());
        host.browser.service.install_engine(engine.clone()).unwrap();
        Self { host, root, other, engine, _temp: temp }
    }
    async fn target(&self, window: &str) -> BrowserTarget {
        self.target_at(window, "http://localhost:3000/".into()).await
    }
    async fn target_at(&self, window: &str, url: String) -> BrowserTarget {
        open(&self.host, window, url, BrowserBounds { x: 0.0, y: 0.0, width: 800, height: 600, visible: true })
            .await
            .unwrap()
    }
    fn record(&self, window: &str, config: &str) -> (BrowserRunReservation, RunId) {
        let reservation = prepare_run(&self.host, window, config.into()).unwrap();
        let run_id = RunId::next();
        self.host.browser.record_started(&self.host, window, &reservation.reservation_id, &info(run_id, config));
        (reservation, run_id)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        for window in ["main", "second", "other", "replacement"] {
            self.host.close_project(window);
        }
    }
}
fn info(id: RunId, config: &str) -> ide_run::RunInfo {
    ide_run::RunInfo {
        id,
        config_id: config.into(),
        name: "Fixture server".into(),
        pid: None,
        running: false,
        pty: false,
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn readiness_promotes_attached_preview_after_http_success() {
    let fixture = Fixture::new();
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let mut socket = readiness_request(&listener).await;
        socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
    });
    let target = fixture.target_at("main", url).await;
    assert_eq!(target.state, BrowserTargetState::Ready);
    assert_eq!(target.preview.as_ref().unwrap().state, BrowserPreviewState::Starting);
    let ready = readiness(&fixture.host, "main", target.handle, CancellationToken::new()).await.unwrap();
    assert_eq!(ready.preview.as_ref().unwrap().state, BrowserPreviewState::Ready);
    assert_eq!(ready.preview.as_ref().unwrap().ownership, BrowserOwnership::Attached);
    tokio::time::timeout(Duration::from_secs(5), server).await.unwrap().unwrap();
}

async fn readiness_request(listener: &TcpListener) -> TcpStream {
    tokio::time::timeout(Duration::from_secs(5), async {
        let (socket, _) = listener.accept().await.unwrap();
        let mut reader = BufReader::new(socket);
        let mut line = String::new();
        reader.read_line(&mut line).await.unwrap();
        assert_eq!(line, "GET / HTTP/1.1\r\n");
        let mut length = line.len();
        loop {
            line.clear();
            let read = reader.read_line(&mut line).await.unwrap();
            length += read;
            assert!(read > 0 && length < 8192);
            if line == "\r\n" {
                return reader.into_inner();
            }
        }
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn readiness_rejects_http_errors_and_does_not_follow_redirects() {
    let fixture = Fixture::new();
    for response_status in ["503 Service Unavailable", "302 Found"] {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let destination = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let response = format!(
            "HTTP/1.1 {response_status}\r\nLocation: http://{}/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            destination.local_addr().unwrap(),
        );
        let server = tokio::spawn(async move {
            let mut socket = readiness_request(&listener).await;
            socket.write_all(response.as_bytes()).await.unwrap();
            assert!(tokio::time::timeout(Duration::from_millis(100), destination.accept()).await.is_err());
        });
        let target = fixture.target_at("main", url).await;
        let error =
            readiness(&fixture.host, "main", target.handle.clone(), CancellationToken::new()).await.unwrap_err();
        assert_eq!(error.message, "preview readiness HTTP response was not successful");
        assert_eq!(
            status(&fixture.host, "main", &target.handle.target_id).unwrap().preview.unwrap().state,
            BrowserPreviewState::Starting,
        );
        tokio::time::timeout(Duration::from_secs(5), server).await.unwrap().unwrap();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn readiness_does_not_promote_a_cancelled_or_changed_target() {
    let fixture = Fixture::new();
    for change in ["cancel", "takeover", "navigation"] {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let target = fixture.target_at("main", url).await;
        let cancel = CancellationToken::new();
        let mut probe = Box::pin(readiness(&fixture.host, "main", target.handle.clone(), cancel.clone()));
        let mut socket = tokio::select! {
            socket = readiness_request(&listener) => socket,
            result = &mut probe => panic!("readiness completed before an HTTP response: {result:?}"),
        };
        match change {
            "cancel" => cancel.cancel(),
            "takeover" => {
                fixture
                    .host
                    .browser
                    .service
                    .takeover(&target.handle.project_session_id, &target.handle.target_id)
                    .unwrap();
            }
            "navigation" => {
                fixture
                    .host
                    .browser
                    .service
                    .navigate(target.handle.clone(), BrowserNavigation::Reload, false, CancellationToken::new())
                    .await
                    .unwrap_err();
            }
            _ => unreachable!(),
        }
        if change != "cancel" {
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
        }
        let error = tokio::time::timeout(Duration::from_secs(5), probe).await.unwrap().unwrap_err();
        if change == "cancel" {
            assert_eq!(error.kind, ErrorKind::Cancelled);
        } else {
            assert_eq!(error.message, "preview changed during readiness check");
        }
        assert_eq!(
            status(&fixture.host, "main", &target.handle.target_id).unwrap().preview.unwrap().state,
            BrowserPreviewState::Starting,
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stopped_owned_run_can_be_replaced_without_retaining_old_stop_authority() {
    let fixture = Fixture::new();
    let target = fixture.target("main").await;
    let id = &target.handle.target_id;
    let (first, first_run) = fixture.record("main", "npm:dev");
    claim_run(&fixture.host, "main", id, &first.reservation_id, first_run).unwrap();
    assert_eq!(fixture.host.browser.receipt(&target.handle.project_session_id, id).unwrap(), first_run);
    let (second, second_run) = fixture.record("main", "npm:dev");
    let current = claim_run(&fixture.host, "main", id, &second.reservation_id, second_run).unwrap();
    assert_eq!(current.preview.unwrap().run_id, Some(second_run));
    assert_eq!(fixture.host.browser.receipt(&target.handle.project_session_id, id).unwrap(), second_run);
    let stale = stop_preview(&fixture.host, "main", id, first_run).unwrap_err();
    assert_eq!(stale.kind, ErrorKind::InvalidInput);
    assert_eq!(stale.message, "preview run changed");
    close(&fixture.host, "main", id).unwrap();
    assert!(fixture.host.browser.reservations.lock().unwrap().values().all(|r| r.target_id.as_deref() != Some(id)));
    assert!(fixture.host.browser.receipt(&target.handle.project_session_id, id).is_err());
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn readiness_does_not_apply_attached_http_response_to_new_owned_run() {
    let fixture = Fixture::new();
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let target = fixture.target_at("main", format!("http://{}/", listener.local_addr().unwrap())).await;
    let mut probe = Box::pin(readiness(&fixture.host, "main", target.handle.clone(), CancellationToken::new()));
    let mut socket = tokio::select! {
        socket = readiness_request(&listener) => socket,
        result = &mut probe => panic!("readiness completed before an HTTP response: {result:?}"),
    };
    let config = ide_run::RunConfig {
        id: "browser:receipt-race".into(),
        name: "Browser receipt race".into(),
        kind: "shell".into(),
        command: "/bin/cat".into(),
        args: Vec::new(),
        cwd: None,
        env: Default::default(),
        detected: false,
        is_test: false,
        debug_adapter: None,
        allow_parallel: false,
        extras: Default::default(),
    };
    let reservation = prepare_run(&fixture.host, "main", config.id.clone()).unwrap();
    let run = fixture
        .host
        .processes
        .start(&fixture.root, &config, &ide_run::StartOptions::default(), Arc::new(NullSink), Box::new(|_| {}))
        .unwrap();
    assert!(run.running);
    fixture.host.browser.record_started(&fixture.host, "main", &reservation.reservation_id, &run);
    let claimed =
        claim_run(&fixture.host, "main", &target.handle.target_id, &reservation.reservation_id, run.id).unwrap();
    assert_eq!(claimed.preview.as_ref().unwrap().state, BrowserPreviewState::Starting);
    socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
    let result = tokio::time::timeout(Duration::from_secs(5), probe).await.unwrap();
    let after = status(&fixture.host, "main", &target.handle.target_id).unwrap();
    stop_preview(&fixture.host, "main", &target.handle.target_id, run.id).unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        while fixture.host.processes.list().iter().any(|item| item.id == run.id && item.running) {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().message, "preview changed during readiness check");
    assert_eq!(after.preview.as_ref().unwrap().state, BrowserPreviewState::Starting);
    assert_eq!(after.preview.as_ref().unwrap().run_id, Some(run.id));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn claims_require_recorded_run_config_window_project_and_unexpired_receipt() {
    let fixture = Fixture::new();
    fixture.host.open_project("other", &fixture.other).unwrap();
    let target = fixture.target("main").await;
    let foreign_target = fixture.target("other").await;
    let reservation = prepare_run(&fixture.host, "main", "npm:dev".into()).unwrap();
    let run = RunId::next();
    fixture.host.browser.record_started(&fixture.host, "main", &reservation.reservation_id, &info(run, "npm:other"));
    assert!(claim_run(&fixture.host, "main", &target.handle.target_id, &reservation.reservation_id, run).is_err());
    fixture.host.browser.record_started(&fixture.host, "other", &reservation.reservation_id, &info(run, "npm:dev"));
    assert!(claim_run(&fixture.host, "main", &target.handle.target_id, &reservation.reservation_id, run).is_err());
    fixture.host.browser.record_started(&fixture.host, "main", &reservation.reservation_id, &info(run, "npm:dev"));
    assert!(
        claim_run(&fixture.host, "main", &target.handle.target_id, &reservation.reservation_id, RunId::next()).is_err()
    );
    assert!(
        claim_run(&fixture.host, "other", &foreign_target.handle.target_id, &reservation.reservation_id, run).is_err()
    );
    let other_run = RunId::next();
    fixture.host.browser.record_started(
        &fixture.host,
        "main",
        &reservation.reservation_id,
        &info(other_run, "npm:dev"),
    );
    assert!(
        claim_run(&fixture.host, "main", &target.handle.target_id, &reservation.reservation_id, other_run).is_err()
    );
    fixture.host.browser.reservations.lock().unwrap().get_mut(&reservation.reservation_id).unwrap().expires =
        Instant::now() - Duration::from_secs(1);
    assert!(claim_run(&fixture.host, "main", &target.handle.target_id, &reservation.reservation_id, run).is_err());
    let attached = fixture.target("main").await;
    assert_eq!(
        stop_preview(&fixture.host, "main", &attached.handle.target_id, run).unwrap_err().message,
        "preview does not own a run"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn target_routing_uses_owner_project_identity_even_for_two_windows_at_same_root() {
    let fixture = Fixture::new();
    fixture.host.open_project("second", &fixture.root).unwrap();
    let first = fixture.target("main").await;
    let second = fixture.target("second").await;
    assert_ne!(first.handle.project_session_id, second.handle.project_session_id);
    assert_eq!(
        fixture.host.browser.target_owner(&fixture.host, &fixture.root, &second.handle.target_id).unwrap(),
        "second"
    );
    assert!(fixture.host.browser.target_owner(&fixture.host, &fixture.other, &second.handle.target_id).is_err());
    assert!(status(&fixture.host, "main", &second.handle.target_id).is_err());

    let reservation = prepare_run(&fixture.host, "main", "npm:dev".into()).unwrap();
    let run = RunId::next();
    fixture.host.browser.record_started(&fixture.host, "second", &reservation.reservation_id, &info(run, "npm:dev"));
    assert!(fixture.host.browser.reservations.lock().unwrap()[&reservation.reservation_id].run_id.is_none());
    fixture.host.browser.record_started(&fixture.host, "main", &reservation.reservation_id, &info(run, "npm:dev"));
    assert!(claim_run(&fixture.host, "second", &second.handle.target_id, &reservation.reservation_id, run).is_err());

    let previous = fixture.host.project("second").unwrap();
    let replacement = fixture.host.project("main").unwrap();
    assert!(!Arc::ptr_eq(&previous, &replacement));
    fixture.host.insert_project("second", replacement);
    assert!(fixture.host.browser.target_owner(&fixture.host, &fixture.root, &second.handle.target_id).is_err());
    let fresh_session = fixture.host.browser.session(&fixture.host, "second").unwrap();
    assert_ne!(fresh_session, second.handle.project_session_id);
    assert!(fixture.host.browser.service.status(&second.handle.project_session_id, &second.handle.target_id).is_err());
    assert!(fixture.host.browser.check(&fixture.host, "second", &second.handle.project_session_id).is_err());
    fixture.host.insert_project("second", previous);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn project_close_revokes_reservations_and_cannot_recreate_session_before_reopen() {
    let fixture = Fixture::new();
    let target = fixture.target("main").await;
    let (reservation, run) = fixture.record("main", "npm:dev");
    claim_run(&fixture.host, "main", &target.handle.target_id, &reservation.reservation_id, run).unwrap();
    fixture.host.close_project("main");
    assert!(fixture.host.browser.session(&fixture.host, "main").is_err());
    assert!(fixture.host.browser.reservations.lock().unwrap().is_empty());
    fixture.host.open_project("main", &fixture.root).unwrap();
    let fresh = fixture.target("main").await;
    assert_ne!(target.handle.project_session_id, fresh.handle.project_session_id);
    assert!(claim_run(&fixture.host, "main", &fresh.handle.target_id, &reservation.reservation_id, run).is_err());
}

async fn remembered(fixture: &Fixture, window: &str, path: &str) -> BrowserTarget {
    open_with_mode(
        &fixture.host,
        window,
        format!("http://localhost:3000/{path}"),
        BrowserBounds { x: 0.0, y: 0.0, width: 800, height: 600, visible: true },
        BrowserProfileMode::Workspace,
    )
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn remembered_profiles_follow_workspace_not_window_or_project_session() {
    let fixture = Fixture::new();
    fixture.host.open_project("second", &fixture.root).unwrap();
    fixture.host.open_project("other", &fixture.other).unwrap();
    let first = remembered(&fixture, "main", "first").await;
    let same = remembered(&fixture, "second", "same").await;
    let other = remembered(&fixture, "other", "other").await;
    let private = fixture.target("main").await;
    assert_eq!(first.profile_mode, BrowserProfileMode::Workspace);
    assert_eq!(first.profile_id, same.profile_id);
    assert_ne!(first.handle.project_session_id, same.handle.project_session_id);
    assert_ne!(first.profile_id, other.profile_id);
    assert_eq!(private.profile_mode, BrowserProfileMode::Private);
    assert_ne!(first.profile_id, private.profile_id);

    fixture.host.close_project("main");
    fixture.host.open_project("main", &fixture.root).unwrap();
    let reopened = remembered(&fixture, "main", "reopened").await;
    assert_eq!(first.profile_id, reopened.profile_id);
    assert_ne!(first.handle.project_session_id, reopened.handle.project_session_id);
    assert!(status(&fixture.host, "main", &first.handle.target_id).is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn clearing_workspace_data_closes_shared_profile_without_touching_private_or_other_workspace() {
    let fixture = Fixture::new();
    fixture.host.open_project("second", &fixture.root).unwrap();
    fixture.host.open_project("other", &fixture.other).unwrap();
    let first = remembered(&fixture, "main", "first").await;
    let second = remembered(&fixture, "second", "second").await;
    let other = remembered(&fixture, "other", "other").await;
    let private = fixture.target("main").await;
    let cleared = clear_site_data(&fixture.host, "main").await.unwrap();
    assert_eq!(cleared.profile_id, first.profile_id);
    let mut closed = cleared.closed_target_ids;
    closed.sort();
    let mut expected = vec![first.handle.target_id.clone(), second.handle.target_id.clone()];
    expected.sort();
    assert_eq!(closed, expected);
    assert!(status(&fixture.host, "main", &first.handle.target_id).is_err());
    assert!(status(&fixture.host, "second", &second.handle.target_id).is_err());
    assert!(status(&fixture.host, "other", &other.handle.target_id).is_ok());
    assert!(status(&fixture.host, "main", &private.handle.target_id).is_ok());
    assert_eq!(remembered(&fixture, "main", "after-clear").await.profile_id, first.profile_id);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cancelled_site_data_clear_still_prunes_closed_target_receipts() {
    let fixture = Fixture::new();
    fixture.host.open_project("second", &fixture.root).unwrap();
    fixture.host.open_project("other", &fixture.other).unwrap();
    let first = remembered(&fixture, "main", "first").await;
    let second = remembered(&fixture, "second", "second").await;
    let other = remembered(&fixture, "other", "other").await;
    let private = fixture.target("main").await;
    let mut claimed = Vec::new();
    for (window, target) in [("main", &first), ("second", &second), ("other", &other), ("main", &private)] {
        let (reservation, run) = fixture.record(window, "npm:dev");
        claim_run(&fixture.host, window, &target.handle.target_id, &reservation.reservation_id, run).unwrap();
        claimed.push((reservation.reservation_id, run));
    }
    let unclaimed = prepare_run(&fixture.host, "main", "npm:next".into()).unwrap();
    let (started, entered) = oneshot::channel();
    let (release, waiting) = oneshot::channel();
    *fixture.engine.clear_gate.lock().unwrap() = Some((started, waiting));
    let mut clear = Box::pin(clear_site_data(&fixture.host, "main"));
    tokio::time::timeout(Duration::from_secs(5), async {
        tokio::select! {
            result = entered => result.unwrap(),
            result = &mut clear => panic!("clear completed before native acknowledgement: {result:?}"),
        }
    })
    .await
    .expect("clear did not reach native acknowledgement");
    drop(clear);
    assert!(status(&fixture.host, "main", &first.handle.target_id).is_err());
    assert!(status(&fixture.host, "second", &second.handle.target_id).is_err());
    assert_eq!(fixture.host.browser.reservations.lock().unwrap().len(), 5);
    release.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let pruned = {
                let items = fixture.host.browser.reservations.lock().unwrap();
                !items.contains_key(&claimed[0].0) && !items.contains_key(&claimed[1].0)
            };
            if pruned {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("cancelled caller must not abandon host receipt cleanup");
    {
        let items = fixture.host.browser.reservations.lock().unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(items[&claimed[2].0].run_id, Some(claimed[2].1));
        assert_eq!(items[&claimed[3].0].run_id, Some(claimed[3].1));
        assert!(items.contains_key(&unclaimed.reservation_id));
    }
    assert!(status(&fixture.host, "other", &other.handle.target_id).is_ok());
    assert!(status(&fixture.host, "main", &private.handle.target_id).is_ok());
    assert_eq!(remembered(&fixture, "main", "after-clear").await.profile_id, first.profile_id);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn history_uses_current_trusted_workspace_and_never_records_private_targets() {
    let fixture = Fixture::new();
    fixture.host.open_project("other", &fixture.other).unwrap();
    remembered(&fixture, "main", "remembered?code=secret&state=secret#private").await;
    remembered(&fixture, "other", "other-workspace").await;
    fixture.target_at("main", "http://localhost:3000/private-only".into()).await;
    let entries = history(&fixture.host, "main", String::new(), 100).await.unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].url, "http://localhost:3000/remembered");
    assert_eq!(history(&fixture.host, "other", String::new(), 100).await.unwrap().len(), 1);
    clear_history(&fixture.host, "main").await.unwrap();
    assert!(history(&fixture.host, "main", String::new(), 100).await.unwrap().is_empty());
    assert_eq!(history(&fixture.host, "other", String::new(), 100).await.unwrap().len(), 1);

    fixture.host.close_project("main");
    fixture.host.open_project("main", &fixture.other).unwrap();
    let replacement = history(&fixture.host, "main", String::new(), 100).await.unwrap();
    assert_eq!(replacement.len(), 1);
    assert_eq!(replacement[0].url, "http://localhost:3000/other-workspace");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn trust_revocation_closes_all_exact_project_browser_owners_and_pending_actions() {
    let fixture = Fixture::new();
    fixture.host.open_project("second", &fixture.root).unwrap();
    fixture.host.open_project("other", &fixture.other).unwrap();
    let first = fixture.target("main").await;
    let sibling = fixture.target("second").await;
    let other = fixture.target("other").await;
    let (owned_reservation, _) = fixture.record("main", "npm:dev");
    let (unrelated_reservation, _) = fixture.record("other", "npm:dev");
    let allowed =
        fixture.host.browser.service.resume(&first.handle.project_session_id, &first.handle.target_id).unwrap();
    let snapshot =
        fixture.host.browser.service.inspect(allowed.handle.clone(), CancellationToken::new()).await.unwrap();
    let (started_tx, started_rx) = oneshot::channel();
    let (release_tx, release_rx) = oneshot::channel();
    *fixture.engine.action_gate.lock().unwrap() = Some((started_tx, release_rx));
    let mut action = Box::pin(interact(
        &fixture.host,
        "main",
        allowed.handle.clone(),
        snapshot.snapshot_id,
        "node-1".into(),
        BrowserInteraction::Click,
        CancellationToken::new(),
    ));
    tokio::select! {
        _ = started_rx => {},
        _result = &mut action => panic!("action completed before travel gate"),
    }
    let mut revocation = Box::pin(fixture.host.set_project_trust(&fixture.root, false, false));
    let first_poll =
        std::future::Future::poll(revocation.as_mut(), &mut std::task::Context::from_waker(std::task::Waker::noop()));
    // Ownership is gone by the first async yield, even if later notebook/debugger cleanup stalls.
    for target in [&first, &sibling] {
        assert!(
            fixture.host.browser.service.status(&target.handle.project_session_id, &target.handle.target_id).is_err()
        );
    }
    assert!(fixture.host.browser.service.status(&other.handle.project_session_id, &other.handle.target_id).is_ok());
    assert!(!fixture.host.browser.owners.lock().unwrap().contains_key("main"));
    assert!(!fixture.host.browser.owners.lock().unwrap().contains_key("second"));
    assert!(!fixture.host.browser.reservations.lock().unwrap().contains_key(&owned_reservation.reservation_id));
    assert!(fixture.host.browser.reservations.lock().unwrap().contains_key(&unrelated_reservation.reservation_id));
    match first_poll {
        std::task::Poll::Ready(result) => result.unwrap(),
        std::task::Poll::Pending => revocation.await.unwrap(),
    }
    release_tx.send(()).unwrap();
    assert!(tokio::time::timeout(Duration::from_secs(2), action).await.unwrap().is_err());
    tokio::time::timeout(Duration::from_secs(2), fixture.engine.action_finished.notified()).await.unwrap();
    assert_eq!(fixture.engine.action_effects.load(std::sync::atomic::Ordering::SeqCst), 0);
    fixture.host.set_project_trust(&fixture.root, true, false).await.unwrap();
    assert!(fixture.host.browser.service.resume(&first.handle.project_session_id, &first.handle.target_id).is_err());
    let reopened = fixture.target("main").await;
    assert_ne!(reopened.handle.project_session_id, first.handle.project_session_id);
    assert_eq!(reopened.control, BrowserControl::Human);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn project_trust_guard_rejects_before_handler_and_during_dispatch_before_owner_cleanup() {
    for during_travel in [false, true] {
        let fixture = Fixture::new();
        let target = fixture.target("main").await;
        let allowed =
            fixture.host.browser.service.resume(&target.handle.project_session_id, &target.handle.target_id).unwrap();
        let snapshot =
            fixture.host.browser.service.inspect(allowed.handle.clone(), CancellationToken::new()).await.unwrap();
        let project = fixture.host.project("main").unwrap();
        let (started_tx, started_rx) = oneshot::channel();
        let (release_tx, release_rx) = oneshot::channel();
        if during_travel {
            *fixture.engine.action_gate.lock().unwrap() = Some((started_tx, release_rx));
        } else {
            project.trusted.store(false, std::sync::atomic::Ordering::Release);
        }
        let mut action = Box::pin(interact(
            &fixture.host,
            "main",
            allowed.handle,
            snapshot.snapshot_id,
            "node-1".into(),
            BrowserInteraction::Click,
            CancellationToken::new(),
        ));
        if during_travel {
            tokio::select! { _ = started_rx => {}, _result = &mut action => panic!("action completed before gate") }
            // Model the atomic trust update before synchronous owner cleanup, not merely close_session.
            project.trusted.store(false, std::sync::atomic::Ordering::Release);
            release_tx.send(()).unwrap();
        }
        assert!(tokio::time::timeout(Duration::from_secs(2), action).await.unwrap().is_err());
        assert_eq!(fixture.engine.action_effects.load(std::sync::atomic::Ordering::SeqCst), 0);
    }
}

// The order crates/ide-host/src/trust.rs withdraws trust in, for two projects at once: both lose it
// before either is cleaned up. Upstream withdraws and cleans up project by project, so the second
// stays trusted while the first one's cleanup waits. Each project is told when its cleanup is over.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn trust_taken_from_two_projects_is_gone_from_both_before_either_is_cleaned_up() {
    let temp = tempfile::tempdir().unwrap();
    let base = dunce::canonicalize(temp.path()).unwrap();
    let (root, other) = (base.join("project"), base.join("other"));
    std::fs::create_dir(&root).unwrap();
    std::fs::create_dir(&other).unwrap();
    let watched: Arc<std::sync::Mutex<Vec<Arc<Project>>>> = Arc::default();
    // For each project told its trust is gone: how many of the two were still trusted then.
    let still_trusted: Arc<std::sync::Mutex<Vec<usize>>> = Arc::default();
    let (seen, told) = (watched.clone(), still_trusted.clone());
    let host = Host::new(HostConfig {
        config_dir: base.join("config"),
        data_dir: base.join("data"),
        local_data_dir: base.join("local"),
        languages: Arc::new(ide_language::LanguageRegistry::load(None).unwrap()),
        syntax: Arc::default(),
        sink_for: Box::new(move |_| {
            let (seen, told) = (seen.clone(), told.clone());
            Arc::new(move |event: ide_core::IdeEvent| {
                if let ide_core::IdeEvent::ProjectTrustChanged { trusted: false, .. } = event {
                    let trusted = seen.lock().unwrap().iter().filter(|project| project.is_trusted()).count();
                    told.lock().unwrap().push(trusted);
                }
            })
        }),
        owner: |window| window,
        runtime: tokio::runtime::Handle::current(),
        project_environment: false,
    });
    for folder in [&root, &other] {
        host.trust.decide(folder, true, false).unwrap();
    }
    host.open_project("main", &root).unwrap();
    host.open_project("other", &other).unwrap();
    *watched.lock().unwrap() = vec![host.project("main").unwrap(), host.project("other").unwrap()];
    assert!(watched.lock().unwrap().iter().all(|project| project.is_trusted()));
    // Both decisions are stored, then one refresh finds two projects changed.
    for folder in [&root, &other] {
        host.trust.decide(folder, false, false).unwrap();
    }
    host.refresh_project_trust().await.unwrap();
    assert_eq!(*still_trusted.lock().unwrap(), [0, 0], "both were restricted before the first one's cleanup ended");
    watched.lock().unwrap().clear();
    for window in ["main", "other"] {
        host.close_project(window);
    }
}
