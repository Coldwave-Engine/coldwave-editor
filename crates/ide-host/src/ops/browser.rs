//! Project-session ownership for host-owned browser targets and existing Run processes.
use crate::{Host, Project};
use base64::Engine;
use ide_core::proxy_settings::{ProxyMode, ProxySettings};
use ide_core::{CancellationToken, IdeError, IdeResult, RunId};
pub use ide_web::browser::*;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, Weak},
    time::{Duration, Instant},
};

struct Owner {
    session: String,
    project: Weak<Project>,
}
struct Reservation {
    owner_window: String,
    session: String,
    config_id: String,
    run_id: Option<RunId>,
    target_id: Option<String>,
    expires: Instant,
}

#[derive(Default)]
pub struct BrowserHost {
    pub service: Arc<BrowserService>,
    owners: Mutex<HashMap<String, Owner>>,
    reservations: Mutex<HashMap<String, Reservation>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserArtifactContent {
    pub artifact: BrowserArtifact,
    pub base64: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserRunReservation {
    pub reservation_id: String,
    pub run_config_id: String,
}

impl BrowserHost {
    pub fn new(directory: std::path::PathBuf) -> Self {
        Self { service: Arc::new(BrowserService::with_profile_store(directory)), ..Default::default() }
    }
    fn session(&self, host: &Host, window: &str) -> IdeResult<String> {
        let project = host.project(window)?;
        project.require_trust()?;
        if host.mcp_reports.remote_roots().iter().any(|root| root == &project.root) {
            return Err(IdeError::unavailable("browser preview is not qualified for remote projects"));
        }
        let window = host.owner_window(window);
        let mut owners = self.owners.lock().unwrap();
        if !host.project(window).is_ok_and(|current| Arc::ptr_eq(&current, &project)) {
            return Err(IdeError::cancelled());
        }
        if let Some(owner) = owners.get(window)
            && owner.project.upgrade().is_some_and(|old| Arc::ptr_eq(&old, &project))
        {
            return Ok(owner.session.clone());
        }
        if let Some(old) = owners.remove(window) {
            self.service.close_session(&old.session);
        }
        let session = uuid::Uuid::new_v4().to_string();
        owners.insert(window.into(), Owner { session: session.clone(), project: Arc::downgrade(&project) });
        Ok(session)
    }
    fn check(&self, host: &Host, window: &str, session: &str) -> IdeResult<()> {
        if self.session(host, window)? != session {
            return Err(IdeError::cancelled());
        }
        Ok(())
    }
    pub fn close_owner(&self, window: &str) {
        let owner = self.owners.lock().unwrap().remove(window);
        if let Some(owner) = owner {
            self.service.close_session(&owner.session);
        }
        self.reservations.lock().unwrap().retain(|_, item| item.owner_window != window);
    }
    /// Revoke exact-project targets synchronously before trust refresh awaits other services.
    pub(crate) fn restrict_project(&self, project: &Arc<Project>) {
        let mut owners = self.owners.lock().unwrap();
        let sessions: std::collections::HashSet<_> = owners
            .values()
            .filter(|owner| owner.project.upgrade().is_some_and(|owned| Arc::ptr_eq(&owned, project)))
            .map(|owner| owner.session.clone())
            .collect();
        owners.retain(|_, owner| !sessions.contains(&owner.session));
        drop(owners);
        for session in &sessions {
            self.service.close_session(session);
        }
        self.reservations.lock().unwrap().retain(|_, reservation| !sessions.contains(&reservation.session));
    }
    pub fn target_owner(&self, host: &Host, root: &std::path::Path, target: &str) -> IdeResult<String> {
        let owners = self.owners.lock().unwrap();
        for (window, owner) in owners.iter() {
            let Some(project) = owner.project.upgrade() else { continue };
            if project.root != root || !host.project(window).is_ok_and(|current| Arc::ptr_eq(&current, &project)) {
                continue;
            }
            if self.service.status(&owner.session, target).is_ok() {
                project.require_trust()?;
                return Ok(window.clone());
            }
        }
        Err(IdeError::not_found("browser target does not belong to the current project"))
    }
    pub fn list_project(&self, host: &Host, root: &std::path::Path) -> IdeResult<Vec<BrowserTarget>> {
        let owners = self.owners.lock().unwrap();
        let mut targets = Vec::new();
        for (window, owner) in owners.iter() {
            let Some(project) = owner.project.upgrade() else { continue };
            if project.root == root && host.project(window).is_ok_and(|current| Arc::ptr_eq(&current, &project)) {
                project.require_trust()?;
                targets.extend(self.service.list(&owner.session));
            }
        }
        Ok(targets)
    }
    /// Called only after the ordinary Run launcher returned its new process identity.
    pub fn record_started(&self, host: &Host, window: &str, reservation: &str, info: &ide_run::RunInfo) {
        let Ok(session) = self.session(host, window) else { return };
        let mut reservations = self.reservations.lock().unwrap();
        let Some(item) = reservations.get_mut(reservation) else { return };
        if item.owner_window == host.owner_window(window)
            && item.session == session
            && item.config_id == info.config_id
            && item.run_id.is_none()
            && item.expires > Instant::now()
            && !host.remote.runs.contains(info.id)
        {
            item.run_id = Some(info.id);
        }
    }
    fn receipt(&self, session: &str, target: &str) -> IdeResult<RunId> {
        self.reservations
            .lock()
            .unwrap()
            .values()
            .find(|item| item.session == session && item.target_id.as_deref() == Some(target))
            .and_then(|item| item.run_id)
            .ok_or_else(|| IdeError::invalid("preview does not own a run"))
    }
}

pub fn capabilities(host: &Host, window: &str) -> IdeResult<BrowserCapabilities> {
    host.browser.session(host, window)?;
    Ok(host.browser.service.capabilities())
}
pub fn list(host: &Host, window: &str) -> IdeResult<Vec<BrowserTarget>> {
    let session = host.browser.session(host, window)?;
    let targets = host.browser.service.list(&session);
    targets.into_iter().map(|target| status(host, window, &target.handle.target_id)).collect()
}
pub fn status(host: &Host, window: &str, target_id: &str) -> IdeResult<BrowserTarget> {
    let session = host.browser.session(host, window)?;
    let target = host.browser.service.status(&session, target_id)?;
    if let Some(preview) = &target.preview
        && preview.ownership == BrowserOwnership::OwnedRun
        && let Some(run_id) = preview.run_id
        && !host.processes.list().iter().any(|info| info.id == run_id && info.running)
    {
        return host.browser.service.preview_stopped(&session, target_id, preview);
    }
    Ok(target)
}
pub async fn open(host: &Host, window: &str, url: String, bounds: BrowserBounds) -> IdeResult<BrowserTarget> {
    open_with_mode(host, window, url, bounds, BrowserProfileMode::Private).await
}

fn workspace(host: &Host, window: &str) -> IdeResult<(String, std::path::PathBuf)> {
    let project = host.project(window)?;
    let session = host.browser.session(host, window)?;
    if !host.project(window).is_ok_and(|current| Arc::ptr_eq(&current, &project)) {
        return Err(IdeError::cancelled());
    }
    Ok((session, project.root.clone()))
}

pub async fn open_with_mode(
    host: &Host,
    window: &str,
    url: String,
    bounds: BrowserBounds,
    mode: BrowserProfileMode,
) -> IdeResult<BrowserTarget> {
    let (session, root) = workspace(host, window)?;
    let owner = host.owner_window(window).into();
    let result = match mode {
        BrowserProfileMode::Private => host.browser.service.open(session.clone(), owner, url, bounds).await?,
        BrowserProfileMode::Workspace => {
            host.browser.service.open_workspace(session.clone(), owner, root, url, bounds).await?
        }
    };
    if let Err(error) = host.browser.check(host, window, &session) {
        let _ = host.browser.service.close(&session, &result.handle.target_id);
        return Err(error);
    }
    Ok(result)
}

pub async fn history(host: &Host, window: &str, query: String, limit: u32) -> IdeResult<Vec<BrowserHistoryEntry>> {
    let (session, root) = workspace(host, window)?;
    let entries = host.browser.service.history(&session, &root, &query, limit).await?;
    host.browser.check(host, window, &session)?;
    Ok(entries)
}

pub async fn delete_history(host: &Host, window: &str, entry_id: String) -> IdeResult<()> {
    let (session, root) = workspace(host, window)?;
    host.browser.service.delete_history(&session, &root, &entry_id).await?;
    host.browser.check(host, window, &session)
}

pub async fn clear_history(host: &Host, window: &str) -> IdeResult<()> {
    let (session, root) = workspace(host, window)?;
    host.browser.service.clear_history(&session, &root).await?;
    host.browser.check(host, window, &session)
}

pub async fn clear_site_data(host: &Host, window: &str) -> IdeResult<BrowserClearResult> {
    let (session, root) = workspace(host, window)?;
    let browser = host.browser.clone();
    let worker_session = session.clone();
    let task = tokio::spawn(async move {
        let result = browser.service.clear_workspace_data(worker_session, root).await;
        browser.reservations.lock().unwrap().retain(|_, item| {
            item.target_id.as_ref().is_none_or(|target| browser.service.status(&item.session, target).is_ok())
        });
        result
    });
    let result = task.await.map_err(|error| IdeError::internal(error.to_string()))?;
    host.browser.check(host, window, &session)?;
    result
}
fn check_handle(host: &Host, window: &str, handle: &BrowserHandle) -> IdeResult<()> {
    host.browser.check(host, window, &handle.project_session_id)?;
    host.browser.service.status(&handle.project_session_id, &handle.target_id)?;
    Ok(())
}
pub async fn navigate(
    host: &Host,
    window: &str,
    handle: BrowserHandle,
    navigation: BrowserNavigation,
    agent: bool,
    cancel: CancellationToken,
) -> IdeResult<BrowserTarget> {
    check_handle(host, window, &handle)?;
    let session = handle.project_session_id.clone();
    let target = host.browser.service.navigate(handle, navigation, agent, cancel).await?;
    host.browser.check(host, window, &session)?;
    Ok(target)
}
pub async fn navigate_snapshot(
    host: &Host,
    window: &str,
    handle: BrowserHandle,
    navigation: BrowserNavigation,
    snapshot_id: String,
    cancel: CancellationToken,
) -> IdeResult<BrowserTarget> {
    check_handle(host, window, &handle)?;
    let session = handle.project_session_id.clone();
    let result = host.browser.service.navigate_snapshot(handle, navigation, snapshot_id, cancel).await?;
    host.browser.check(host, window, &session)?;
    Ok(result)
}
pub async fn set_bounds(host: &Host, window: &str, target_id: &str, bounds: BrowserBounds) -> IdeResult<BrowserTarget> {
    let session = host.browser.session(host, window)?;
    host.browser.service.set_bounds(&session, target_id, bounds).await
}
pub async fn focus(host: &Host, window: &str, target_id: &str) -> IdeResult<()> {
    let session = host.browser.session(host, window)?;
    host.browser.service.focus(&session, target_id).await
}
pub async fn set_zoom(host: &Host, window: &str, handle: BrowserHandle, scale: f64) -> IdeResult<BrowserTarget> {
    check_handle(host, window, &handle)?;
    host.browser.service.set_zoom(handle, scale).await
}
pub async fn inspect(
    host: &Host,
    window: &str,
    handle: BrowserHandle,
    cancel: CancellationToken,
) -> IdeResult<BrowserSnapshot> {
    check_handle(host, window, &handle)?;
    let session = handle.project_session_id.clone();
    let snapshot = host.browser.service.inspect(handle, cancel).await?;
    host.browser.check(host, window, &session)?;
    Ok(snapshot)
}
pub async fn capture(
    host: &Host,
    window: &str,
    handle: BrowserHandle,
    snapshot_id: &str,
    cancel: CancellationToken,
) -> IdeResult<BrowserArtifact> {
    check_handle(host, window, &handle)?;
    let session = handle.project_session_id.clone();
    let artifact = host.browser.service.capture(handle, snapshot_id, cancel).await?;
    host.browser.check(host, window, &session)?;
    Ok(artifact)
}
pub fn artifact(host: &Host, window: &str, target_id: &str, artifact_id: &str) -> IdeResult<BrowserArtifactContent> {
    let session = host.browser.session(host, window)?;
    let (artifact, bytes) = host.browser.service.artifact(&session, target_id, artifact_id)?;
    Ok(BrowserArtifactContent { artifact, base64: base64::engine::general_purpose::STANDARD.encode(bytes) })
}
pub fn takeover(host: &Host, window: &str, target_id: &str) -> IdeResult<BrowserTarget> {
    let session = host.browser.session(host, window)?;
    host.browser.service.takeover(&session, target_id)
}
pub fn resume(host: &Host, window: &str, target_id: &str) -> IdeResult<BrowserTarget> {
    let session = host.browser.session(host, window)?;
    host.browser.service.resume(&session, target_id)
}
pub async fn annotate(
    host: &Host,
    window: &str,
    handle: BrowserHandle,
    snapshot_id: &str,
    element_ref: &str,
    note: String,
) -> IdeResult<BrowserAnnotation> {
    check_handle(host, window, &handle)?;
    host.browser.service.annotate(handle, snapshot_id, element_ref, note).await
}
pub fn close(host: &Host, window: &str, target_id: &str) -> IdeResult<()> {
    let session = host.browser.session(host, window)?;
    host.browser.service.close(&session, target_id)?;
    host.browser
        .reservations
        .lock()
        .unwrap()
        .retain(|_, item| item.session != session || item.target_id.as_deref() != Some(target_id));
    Ok(())
}

pub fn prepare_run(host: &Host, window: &str, config_id: String) -> IdeResult<BrowserRunReservation> {
    let session = host.browser.session(host, window)?;
    if config_id.is_empty() || config_id.len() > 512 {
        return Err(IdeError::invalid("invalid preview run configuration"));
    }
    let mut items = host.browser.reservations.lock().unwrap();
    items.retain(|_, item| item.target_id.is_some() || item.expires > Instant::now());
    if items.len() >= 64 {
        return Err(IdeError::unavailable("preview run reservation limit reached"));
    }
    let reservation_id = uuid::Uuid::new_v4().to_string();
    items.insert(
        reservation_id.clone(),
        Reservation {
            owner_window: host.owner_window(window).into(),
            session,
            config_id: config_id.clone(),
            run_id: None,
            target_id: None,
            expires: Instant::now() + Duration::from_secs(3600),
        },
    );
    Ok(BrowserRunReservation { reservation_id, run_config_id: config_id })
}
pub fn claim_run(
    host: &Host,
    window: &str,
    target_id: &str,
    reservation_id: &str,
    expected_run_id: RunId,
) -> IdeResult<BrowserTarget> {
    let session = host.browser.session(host, window)?;
    host.browser.service.status(&session, target_id)?;
    let mut items = host.browser.reservations.lock().unwrap();
    let running = host.processes.list();
    if items.values().any(|old| {
        old.session == session
            && old.target_id.as_deref() == Some(target_id)
            && old.run_id.is_some_and(|id| running.iter().any(|run| run.id == id && run.running))
    }) {
        return Err(IdeError::invalid("preview already owns a running process"));
    }
    let candidate = items.get(reservation_id).ok_or_else(|| IdeError::not_found("preview run reservation expired"))?;
    if candidate.session != session
        || candidate.owner_window != host.owner_window(window)
        || candidate.expires <= Instant::now()
        || candidate.run_id != Some(expected_run_id)
        || candidate.target_id.is_some()
        || host.remote.runs.contains(expected_run_id)
    {
        return Err(IdeError::invalid("preview run ownership receipt does not match"));
    }
    let target = host.browser.service.preview(
        &session,
        target_id,
        BrowserPreview {
            ownership: BrowserOwnership::OwnedRun,
            run_config_id: Some(candidate.config_id.clone()),
            run_id: Some(expected_run_id),
            state: if host.processes.list().iter().any(|info| info.id == expected_run_id && info.running) {
                BrowserPreviewState::Starting
            } else {
                BrowserPreviewState::Stopped
            },
        },
    )?;
    for old in items.values_mut() {
        if old.session == session && old.target_id.as_deref() == Some(target_id) {
            old.target_id = None;
        }
    }
    items.get_mut(reservation_id).unwrap().target_id = Some(target_id.into());
    Ok(target)
}
pub fn stop_preview(host: &Host, window: &str, target_id: &str, expected_run_id: RunId) -> IdeResult<()> {
    let session = host.browser.session(host, window)?;
    host.browser.service.status(&session, target_id)?;
    if host.browser.receipt(&session, target_id)? != expected_run_id {
        return Err(IdeError::invalid("preview run changed"));
    }
    super::run::run_stop(host, window, expected_run_id)
}
pub async fn readiness(
    host: &Host,
    window: &str,
    handle: BrowserHandle,
    cancel: CancellationToken,
) -> IdeResult<BrowserTarget> {
    check_handle(host, window, &handle)?;
    let before = host.browser.service.status(&handle.project_session_id, &handle.target_id)?;
    if before.handle != handle || before.state != BrowserTargetState::Ready {
        return Err(IdeError::unavailable("preview document is not ready"));
    }
    let expected = before.preview.ok_or_else(|| IdeError::invalid("target is not a preview"))?;
    let client = ide_http::client::build_with_redirect(
        &ProxySettings { mode: ProxyMode::None, ..Default::default() },
        reqwest::redirect::Policy::none(),
    )?;
    let response = tokio::select! {
        _ = cancel.cancelled() => return Err(IdeError::cancelled()),
        response = client.get(local_url(&before.url)?).timeout(Duration::from_secs(3)).send() => response.map_err(|e| IdeError::unavailable(e.to_string()))?,
    };
    if !response.status().is_success() {
        return Err(IdeError::unavailable("preview readiness HTTP response was not successful"));
    }
    if cancel.is_cancelled() {
        return Err(IdeError::cancelled());
    }
    host.browser.check(host, window, &handle.project_session_id)?;
    if expected.ownership == BrowserOwnership::OwnedRun
        && !expected.run_id.is_some_and(|id| host.processes.list().iter().any(|info| info.id == id && info.running))
    {
        return Err(IdeError::unavailable("preview changed during readiness check"));
    }
    host.browser.service.preview_ready(&handle, &before.url, &expected)
}

#[cfg(test)]
#[path = "browser/tests.rs"]
mod tests;

pub async fn interact(
    host: &Host,
    window: &str,
    handle: BrowserHandle,
    snapshot_id: String,
    element_ref: String,
    action: BrowserInteraction,
    cancel: CancellationToken,
) -> IdeResult<BrowserInteractionReceipt> {
    check_handle(host, window, &handle)?;
    let session = handle.project_session_id.clone();
    let project = host.project(window)?;
    let authority: EngineInteractionGuard = Arc::new(move || project.require_trust());
    let result = host.browser.service.interact(handle, snapshot_id, element_ref, action, authority, cancel).await?;
    host.browser.check(host, window, &session)?;
    Ok(result)
}
