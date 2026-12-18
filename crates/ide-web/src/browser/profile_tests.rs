use super::*;
use std::path::{Path, PathBuf};
use std::time::Duration;

fn stored(directory: &Path) -> (Arc<BrowserService>, Arc<FakeEngine>) {
    let service = Arc::new(BrowserService::with_profile_store(directory.into()));
    let engine = Arc::new(FakeEngine::default());
    service.install_engine(engine.clone()).unwrap();
    (service, engine)
}
async fn workspace(service: &Arc<BrowserService>, session: &str, root: &Path, url: &str) -> BrowserTarget {
    service.open_workspace(session.into(), session.into(), root.into(), url.into(), bounds()).await.unwrap()
}
fn root(temp: &tempfile::TempDir, name: &str) -> PathBuf {
    temp.path().join(name)
}

#[tokio::test]
async fn workspace_uuid_and_redacted_history_survive_reopen_without_private_history() {
    let temp = tempfile::tempdir().unwrap();
    let directory = temp.path().join("app-data/browser");
    let workspace_root = root(&temp, "project");
    let (service, engine) = stored(&directory);
    let first = workspace(&service, "one", &workspace_root, "http://localhost:3000/path?token=secret#password").await;
    let second = workspace(&service, "two", &workspace_root, "http://localhost:3000/other").await;
    assert_eq!(first.profile_mode, BrowserProfileMode::Workspace);
    assert_eq!(first.profile_id, second.profile_id);
    assert_eq!(engine.profiles.lock().unwrap()[&first.handle.target_id], Some(first.profile_id.clone()));
    let other = workspace(&service, "different", &root(&temp, "other"), "http://localhost:3000/path").await;
    assert_ne!(first.profile_id, other.profile_id);
    let private = service
        .open("one".into(), "one".into(), "http://localhost:3000/private?privateSecret=x".into(), bounds())
        .await
        .unwrap();
    assert_eq!(private.profile_mode, BrowserProfileMode::Private);
    assert_eq!(engine.profiles.lock().unwrap()[&private.handle.target_id], None);
    let history = service.history("one", &workspace_root, "", 200).await.unwrap();
    assert_eq!(history.len(), 2);
    assert!(history.iter().any(|e| e.url == "http://localhost:3000/path"));
    let disk = std::fs::read_to_string(directory.join("profiles.json")).unwrap();
    for secret in ["token", "secret", "password", "privateSecret", "/private"] {
        assert!(!disk.contains(secret));
    }
    service.close_session("one");
    service.close_session("two");
    assert!(service.history("one", &workspace_root, "", 20).await.is_err());
    let (reopened, _) = stored(&directory);
    let target = workspace(&reopened, "fresh", &workspace_root, "http://localhost:3000/path").await;
    assert_eq!(target.profile_id, first.profile_id);
    let history = reopened.history("fresh", &workspace_root, "path", 20).await.unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0].visit_count, 2);
    assert!(reopened.history("fresh", &root(&temp, "other"), "", 20).await.is_err());
}

#[tokio::test]
async fn repeated_ready_callbacks_do_not_restore_deleted_history() {
    let temp = tempfile::tempdir().unwrap();
    let workspace_root = root(&temp, "project");
    let (service, engine) = stored(&temp.path().join("browser"));
    let target = workspace(&service, "one", &workspace_root, "http://localhost/path?token=redacted").await;
    let event = engine.events.lock().unwrap()[&target.handle.target_id].clone();
    let notify = || {
        event.navigation_finished(
            &target.handle.target_id,
            target.handle.generation,
            target.url.clone(),
            "Repeated".into(),
            false,
            false,
        )
    };
    notify();
    let entries = service.history("one", &workspace_root, "", 20).await.unwrap();
    assert_eq!(entries[0].visit_count, 1);
    service.delete_history("one", &workspace_root, &entries[0].id).await.unwrap();
    notify();
    assert!(service.history("one", &workspace_root, "", 20).await.unwrap().is_empty());
    let generation = event.navigation_started(&target.handle.target_id, &target.url).unwrap();
    event.navigation_finished(
        &target.handle.target_id,
        generation,
        target.url.clone(),
        "New visit".into(),
        false,
        false,
    );
    assert_eq!(service.history("one", &workspace_root, "", 20).await.unwrap()[0].visit_count, 1);
    service.clear_history("one", &workspace_root).await.unwrap();
    assert!(service.history("one", &workspace_root, "", 20).await.unwrap().is_empty());
}

#[tokio::test]
async fn callback_url_echoed_in_title_cannot_persist_query_or_fragment_secrets() {
    let temp = tempfile::tempdir().unwrap();
    let workspace_root = root(&temp, "project");
    let directory = temp.path().join("browser");
    let (service, engine) = stored(&directory);
    let target = workspace(&service, "one", &workspace_root, "http://localhost/").await;
    let event = engine.events.lock().unwrap()[&target.handle.target_id].clone();
    let url = "http://localhost/callback?code=private-code#access_token=private-token";
    let generation = event.navigation_started(&target.handle.target_id, url).unwrap();
    event.navigation_finished(
        &target.handle.target_id,
        generation,
        url.into(),
        format!("Login returned to {url}"),
        false,
        false,
    );
    let history = service.history("one", &workspace_root, "callback", 20).await.unwrap();
    assert_eq!(history[0].url, "http://localhost/callback");
    assert_eq!(history[0].title, "http://localhost/callback");
    let disk = std::fs::read_to_string(directory.join("profiles.json")).unwrap();
    assert!(!disk.contains("private-code"));
    assert!(!disk.contains("private-token"));
}

#[tokio::test]
async fn all_time_data_clear_closes_only_matching_profile_and_revokes_captures() {
    let temp = tempfile::tempdir().unwrap();
    let workspace_root = root(&temp, "project");
    let (service, engine) = stored(&temp.path().join("browser"));
    let first = workspace(&service, "one", &workspace_root, "http://localhost/").await;
    let second = workspace(&service, "two", &workspace_root, "http://localhost/").await;
    let other = workspace(&service, "other", &root(&temp, "other"), "http://localhost/").await;
    let private = service.open("one".into(), "one".into(), "http://localhost/".into(), bounds()).await.unwrap();
    let snapshot = service.inspect(first.handle.clone(), CancellationToken::new()).await.unwrap();
    let artifact =
        service.capture(first.handle.clone(), &snapshot.snapshot_id, CancellationToken::new()).await.unwrap();
    let result = service.clear_workspace_data("one".into(), workspace_root.clone()).await.unwrap();
    assert_eq!(result.profile_id, first.profile_id);
    assert_eq!(result.closed_target_ids.len(), 2);
    assert!(result.closed_target_ids.contains(&first.handle.target_id));
    assert!(result.closed_target_ids.contains(&second.handle.target_id));
    assert!(service.status("one", &first.handle.target_id).is_err());
    assert!(service.artifact("one", &first.handle.target_id, &artifact.artifact_id).is_err());
    assert!(service.status("other", &other.handle.target_id).is_ok());
    assert!(service.status("one", &private.handle.target_id).is_ok());
    assert_eq!(*engine.cleared.lock().unwrap(), vec![first.profile_id.clone()]);
    assert_eq!(service.history("one", &workspace_root, "", 20).await.unwrap().len(), 1);
    assert_eq!(workspace(&service, "one", &workspace_root, "http://localhost/").await.profile_id, first.profile_id);
}

#[tokio::test]
async fn cancelled_clear_retains_profile_lane_until_native_acknowledgement() {
    let temp = tempfile::tempdir().unwrap();
    let workspace_root = root(&temp, "project");
    let (service, engine) = stored(&temp.path().join("browser"));
    let first = workspace(&service, "one", &workspace_root, "http://localhost/").await;
    let gate = Arc::new(Notify::new());
    *engine.clear_gate.lock().unwrap() = Some(gate.clone());
    let clearing = {
        let service = service.clone();
        let root = workspace_root.clone();
        tokio::spawn(async move { service.clear_workspace_data("one".into(), root).await })
    };
    engine.clear_started.notified().await;
    clearing.abort();
    assert!(clearing.await.unwrap_err().is_cancelled());
    let mut opening = {
        let service = service.clone();
        let root = workspace_root.clone();
        tokio::spawn(async move {
            service.open_workspace("two".into(), "two".into(), root, "http://localhost/".into(), bounds()).await
        })
    };
    assert!(tokio::time::timeout(Duration::from_millis(20), &mut opening).await.is_err());
    gate.notify_one();
    let target = tokio::time::timeout(Duration::from_secs(5), opening).await.unwrap().unwrap().unwrap();
    assert_eq!(target.profile_id, first.profile_id);
    assert_eq!(engine.cleared.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn failed_cleanup_remains_blocked_after_restart_until_retry_succeeds() {
    let temp = tempfile::tempdir().unwrap();
    let workspace_root = root(&temp, "project");
    let directory = temp.path().join("browser");
    let (service, engine) = stored(&directory);
    let target = workspace(&service, "one", &workspace_root, "http://localhost/").await;
    *engine.fail_clear.lock().unwrap() = true;
    assert!(service.clear_workspace_data("one".into(), workspace_root.clone()).await.is_err());
    assert!(
        service
            .open_workspace("one".into(), "one".into(), workspace_root.clone(), "http://localhost/".into(), bounds())
            .await
            .is_err()
    );
    let (reopened, _) = stored(&directory);
    assert!(
        reopened
            .open_workspace(
                "fresh".into(),
                "fresh".into(),
                workspace_root.clone(),
                "http://localhost/".into(),
                bounds()
            )
            .await
            .is_err()
    );
    let cleared = reopened.clear_workspace_data("fresh".into(), workspace_root.clone()).await.unwrap();
    assert_eq!(cleared.profile_id, target.profile_id);
    assert_eq!(workspace(&reopened, "fresh", &workspace_root, "http://localhost/").await.profile_id, target.profile_id);
}

#[tokio::test]
async fn pending_open_finishes_before_clear_can_acknowledge() {
    let temp = tempfile::tempdir().unwrap();
    let workspace_root = root(&temp, "project");
    let (service, engine) = stored(&temp.path().join("browser"));
    let gate = Arc::new(Notify::new());
    *engine.open_gate.lock().unwrap() = Some(gate.clone());
    let opening = {
        let service = service.clone();
        let root = workspace_root.clone();
        tokio::spawn(async move {
            service.open_workspace("one".into(), "one".into(), root, "http://localhost/".into(), bounds()).await
        })
    };
    engine.open_started.notified().await;
    opening.abort();
    assert!(opening.await.unwrap_err().is_cancelled());
    let mut clearing = {
        let service = service.clone();
        let root = workspace_root.clone();
        tokio::spawn(async move { service.clear_workspace_data("one".into(), root).await })
    };
    assert!(tokio::time::timeout(Duration::from_millis(20), &mut clearing).await.is_err());
    gate.notify_one();
    let result = tokio::time::timeout(Duration::from_secs(5), clearing).await.unwrap().unwrap().unwrap();
    assert!(result.closed_target_ids.is_empty());
    assert!(service.list("one").is_empty());
    assert!(engine.profiles.lock().unwrap().is_empty());
}

#[tokio::test]
async fn aborted_private_open_closes_target_after_native_completion() {
    let service = Arc::new(BrowserService::default());
    let engine = Arc::new(FakeEngine::default());
    service.install_engine(engine.clone()).unwrap();
    let gate = Arc::new(Notify::new());
    *engine.open_gate.lock().unwrap() = Some(gate.clone());
    let opening = {
        let service = service.clone();
        tokio::spawn(
            async move { service.open("one".into(), "one".into(), "http://localhost/".into(), bounds()).await },
        )
    };
    engine.open_started.notified().await;
    assert_eq!(service.list("one").len(), 1);
    opening.abort();
    assert!(opening.await.unwrap_err().is_cancelled());
    gate.notify_one();
    tokio::time::timeout(Duration::from_secs(5), async {
        while !service.list("one").is_empty() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(engine.profiles.lock().unwrap().is_empty());
}

#[tokio::test]
async fn dropping_a_queued_unclaimed_open_receipt_closes_its_target() {
    use std::future::Future;
    let service = Arc::new(BrowserService::default());
    let engine = Arc::new(FakeEngine::default());
    service.install_engine(engine.clone()).unwrap();
    let mut opening = Box::pin(service.open("one".into(), "one".into(), "http://localhost/".into(), bounds()));
    std::future::poll_fn(|context| {
        assert!(opening.as_mut().poll(context).is_pending());
        std::task::Poll::Ready(())
    })
    .await;
    engine.open_started.notified().await;
    assert_eq!(service.list("one").len(), 1);
    drop(opening);
    assert!(service.list("one").is_empty());
    assert!(engine.profiles.lock().unwrap().is_empty());
}

#[tokio::test]
async fn history_is_bounded_searchable_and_deletion_is_workspace_scoped() {
    let temp = tempfile::tempdir().unwrap();
    let workspace_root = root(&temp, "project");
    let other_root = root(&temp, "other");
    let (service, engine) = stored(&temp.path().join("browser"));
    let target = workspace(&service, "one", &workspace_root, "http://localhost/").await;
    workspace(&service, "other", &other_root, "http://localhost/other").await;
    let event = engine.events.lock().unwrap()[&target.handle.target_id].clone();
    for index in 0..230 {
        let url = format!("http://localhost/page/{index}");
        let generation = event.navigation_started(&target.handle.target_id, &url).unwrap();
        event.navigation_finished(&target.handle.target_id, generation, url, format!("Page {index}"), false, false);
    }
    let history = service.history("one", &workspace_root, "", 200).await.unwrap();
    assert_eq!(history.len(), 200);
    assert_eq!(history[0].url, "http://localhost/page/229");
    assert_eq!(service.history("one", &workspace_root, "PAGE 229", 20).await.unwrap().len(), 1);
    assert!(service.history("one", &workspace_root, "", 201).await.is_err());
    service.delete_history("other", &other_root, &history[0].id).await.unwrap();
    assert_eq!(service.history("one", &workspace_root, "PAGE 229", 20).await.unwrap().len(), 1);
    service.clear_history("other", &other_root).await.unwrap();
    assert_eq!(service.history("one", &workspace_root, "", 200).await.unwrap().len(), 200);
}

#[tokio::test]
async fn invalid_saved_mapping_fails_without_replacing_profiles_or_disabling_private_mode() {
    let temp = tempfile::tempdir().unwrap();
    let directory = temp.path().join("browser");
    std::fs::create_dir_all(&directory).unwrap();
    std::fs::write(directory.join("profiles.json"), b"not valid JSON").unwrap();
    let (service, _) = stored(&directory);
    assert!(
        service
            .open_workspace("one".into(), "one".into(), root(&temp, "project"), "http://localhost/".into(), bounds())
            .await
            .is_err()
    );
    assert_eq!(std::fs::read(directory.join("profiles.json")).unwrap(), b"not valid JSON");
    assert!(service.open("one".into(), "one".into(), "http://localhost/".into(), bounds()).await.is_ok());
}

#[tokio::test]
async fn closing_session_cancels_its_queued_workspace_open() {
    let temp = tempfile::tempdir().unwrap();
    let workspace_root = root(&temp, "project");
    let (service, engine) = stored(&temp.path().join("browser"));
    let gate = Arc::new(Notify::new());
    *engine.open_gate.lock().unwrap() = Some(gate.clone());
    let first = {
        let service = service.clone();
        let root = workspace_root.clone();
        tokio::spawn(async move { workspace(&service, "one", &root, "http://localhost/").await })
    };
    engine.open_started.notified().await;
    let second = {
        let service = service.clone();
        let root = workspace_root.clone();
        tokio::spawn(async move {
            service.open_workspace("two".into(), "two".into(), root, "http://localhost/".into(), bounds()).await
        })
    };
    service.close_session("two");
    gate.notify_one();
    first.await.unwrap();
    assert!(second.await.unwrap().is_err());
    let cleared = service.clear_workspace_data("one".into(), workspace_root).await.unwrap();
    assert_eq!(cleared.closed_target_ids.len(), 1);
    assert!(engine.profiles.lock().unwrap().is_empty());
}
