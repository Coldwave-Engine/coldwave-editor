use super::{
    artifacts::Artifacts,
    profiles::{Profiles, workspace_key},
    *,
};
use ide_core::error::ErrorKind;
use ide_core::{CancellationToken, IdeError, IdeResult};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, Weak},
};

pub fn local_url(raw: &str) -> IdeResult<String> {
    if raw.len() > 8192 {
        return Err(IdeError::invalid("browser URL is too long"));
    }
    let url = url::Url::parse(raw).map_err(|_| IdeError::invalid("invalid browser URL"))?;
    let local = matches!(url.host(), Some(url::Host::Ipv4(ip)) if ip == std::net::Ipv4Addr::LOCALHOST)
        || matches!(url.host(), Some(url::Host::Ipv6(ip)) if ip == std::net::Ipv6Addr::LOCALHOST)
        || url.host_str() == Some("localhost");
    if !local || !matches!(url.scheme(), "http" | "https") || !url.username().is_empty() || url.password().is_some() {
        return Err(IdeError::invalid("Preview supports only HTTP(S) URLs on localhost, 127.0.0.1 or [::1]"));
    }
    Ok(url.into())
}

fn bounds_valid(bounds: &BrowserBounds) -> IdeResult<()> {
    if !bounds.x.is_finite()
        || !bounds.y.is_finite()
        || bounds.x.abs() > 100_000.0
        || bounds.y.abs() > 100_000.0
        || bounds.width == 0
        || bounds.height == 0
        || bounds.width > 4096
        || bounds.height > 4096
    {
        return Err(IdeError::invalid("invalid browser bounds"));
    }
    Ok(())
}

pub(super) fn bounded(value: &mut String, max: usize) -> bool {
    if value.len() <= max {
        return false;
    }
    let mut end = max;
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    value.truncate(end);
    true
}

struct Data {
    target: BrowserTarget,
    snapshot: Option<BrowserSnapshot>,
    layout_revision: u32,
    cancel: CancellationToken,
    control_cancel: CancellationToken,
    history_generation: Option<u32>,
}
struct Entry {
    data: Mutex<Data>,
    lane: Arc<tokio::sync::Mutex<()>>,
}
struct OpenReceipt {
    service: Arc<BrowserService>,
    target: Option<BrowserTarget>,
}
impl OpenReceipt {
    fn claim(mut self) -> BrowserTarget {
        self.target.take().unwrap()
    }
}
impl Drop for OpenReceipt {
    fn drop(&mut self) {
        if let Some(target) = self.target.take() {
            let _ = self.service.close(&target.handle.project_session_id, &target.handle.target_id);
        }
    }
}

#[derive(Default)]
pub struct BrowserService {
    engine: Mutex<Option<Arc<dyn BrowserEngine>>>,
    targets: Mutex<HashMap<String, Arc<Entry>>>,
    revoked_sessions: Mutex<HashSet<String>>,
    artifacts: Arc<Artifacts>,
    profiles: Arc<Profiles>,
    workspace_sessions: Mutex<HashMap<String, String>>,
}

impl BrowserService {
    pub fn with_profile_store(directory: PathBuf) -> Self {
        Self { profiles: Arc::new(Profiles::new(directory)), ..Self::default() }
    }
    fn workspace(&self, session: &str, root: &Path) -> IdeResult<String> {
        let revoked = self.revoked_sessions.lock().unwrap();
        if revoked.contains(session) {
            return Err(IdeError::cancelled());
        }
        let key = workspace_key(root)?;
        let mut sessions = self.workspace_sessions.lock().unwrap();
        if sessions.get(session).is_some_and(|existing| existing != &key) {
            return Err(IdeError::invalid("browser session belongs to another workspace"));
        }
        sessions.insert(session.into(), key.clone());
        Ok(key)
    }
    pub async fn open_workspace(
        self: &Arc<Self>,
        session: String,
        owner_window: String,
        workspace_root: PathBuf,
        url: String,
        bounds: BrowserBounds,
    ) -> IdeResult<BrowserTarget> {
        if !self.capabilities().persistent_profiles {
            return Err(IdeError::unavailable("remembered browser profiles are unavailable on this host"));
        }
        let key = self.workspace(&session, &workspace_root)?;
        let profile = self.profiles.profile(&key).await?;
        let service = self.clone();
        let (reply, receipt) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let _lane = service.profiles.lane(&profile).lock_owned().await;
            if reply.is_closed() {
                return;
            }
            let result = async {
                service.workspace(&session, &workspace_root)?;
                service.profiles.require_available(&profile)?;
                let target = service.open_target(session.clone(), owner_window, url, bounds, Some(profile)).await?;
                if let Err(error) = service.profiles.flush().await {
                    let _ = service.close(&session, &target.handle.target_id);
                    return Err(error);
                }
                Ok(target)
            }
            .await;
            let _ = reply.send(result.map(|target| OpenReceipt { service: service.clone(), target: Some(target) }));
        });
        receipt.await.map_err(|_| IdeError::cancelled())?.map(OpenReceipt::claim)
    }
    pub async fn history(
        &self,
        session: &str,
        workspace_root: &Path,
        query: &str,
        limit: u32,
    ) -> IdeResult<Vec<BrowserHistoryEntry>> {
        let key = self.workspace(session, workspace_root)?;
        let entries = self.profiles.history(&key, query, limit).await?;
        self.workspace(session, workspace_root)?;
        Ok(entries)
    }
    pub async fn delete_history(&self, session: &str, workspace_root: &Path, id: &str) -> IdeResult<()> {
        let key = self.workspace(session, workspace_root)?;
        self.profiles.delete_history(&key, Some(id)).await
    }
    pub async fn clear_history(&self, session: &str, workspace_root: &Path) -> IdeResult<()> {
        let key = self.workspace(session, workspace_root)?;
        self.profiles.delete_history(&key, None).await
    }
    pub async fn clear_workspace_data(
        self: &Arc<Self>,
        session: String,
        workspace_root: PathBuf,
    ) -> IdeResult<BrowserClearResult> {
        if !self.capabilities().persistent_profiles {
            return Err(IdeError::unavailable("remembered browser profiles are unavailable on this host"));
        }
        let key = self.workspace(&session, &workspace_root)?;
        let profile = self.profiles.profile(&key).await?;
        let service = self.clone();
        let task = tokio::spawn(async move {
            let _lane = service.profiles.lane(&profile).lock_owned().await;
            service.workspace(&session, &workspace_root)?;
            service.profiles.reset_pending(&profile, true).await?;
            let targets: Vec<_> = service
                .targets
                .lock()
                .unwrap()
                .values()
                .filter_map(|entry| {
                    let data = entry.data.lock().unwrap();
                    (data.target.profile_id == profile).then(|| data.target.clone())
                })
                .collect();
            let mut closed_target_ids = Vec::new();
            for target in targets {
                let _ = service.close(&target.handle.project_session_id, &target.handle.target_id);
                closed_target_ids.push(target.handle.target_id);
            }
            let engine = service.engine()?;
            engine.close_profile(profile.clone()).await?;
            engine.clear_data(profile.clone()).await?;
            service.profiles.reset_pending(&profile, false).await?;
            Ok(BrowserClearResult { profile_id: profile, closed_target_ids })
        });
        task.await.map_err(|e| IdeError::internal(e.to_string()))?
    }
    pub fn install_engine(&self, engine: Arc<dyn BrowserEngine>) -> IdeResult<()> {
        let mut current = self.engine.lock().unwrap();
        if current.is_some() || !self.targets.lock().unwrap().is_empty() {
            return Err(IdeError::invalid("browser engine cannot change in an active session"));
        }
        *current = Some(engine);
        Ok(())
    }
    pub fn capabilities(&self) -> BrowserCapabilities {
        let mut capabilities =
            self.engine.lock().unwrap().as_ref().map(|e| e.capabilities()).unwrap_or_else(|| BrowserCapabilities {
                available: false,
                engine: "unavailable".into(),
                platform: std::env::consts::OS.into(),
                local_only: true,
                capture: false,
                inspect: false,
                annotation: false,
                persistent_profiles: false,
                reason: Some("Native browser preview is available only in the qualified macOS desktop host".into()),
            });
        capabilities.persistent_profiles &= self.profiles.configured();
        capabilities
    }
    fn engine(&self) -> IdeResult<Arc<dyn BrowserEngine>> {
        self.engine
            .lock()
            .unwrap()
            .clone()
            .filter(|e| e.capabilities().available)
            .ok_or_else(|| IdeError::unavailable("native browser preview is unavailable on this host"))
    }
    fn entry(&self, session: &str, target: &str) -> IdeResult<Arc<Entry>> {
        let entry = self
            .targets
            .lock()
            .unwrap()
            .get(target)
            .cloned()
            .ok_or_else(|| IdeError::not_found("browser target is closed"))?;
        if entry.data.lock().unwrap().target.handle.project_session_id != session {
            return Err(IdeError::invalid("browser target belongs to another project session"));
        }
        Ok(entry)
    }
    fn validate(data: &Data, handle: &BrowserHandle, ready: bool) -> IdeResult<()> {
        if data.target.state == BrowserTargetState::Closed {
            return Err(IdeError::not_found("browser target is closed"));
        }
        if data.target.handle != *handle {
            return Err(IdeError::new(ErrorKind::OutOfSync, "browser document or control changed; refresh the target"));
        }
        if ready && data.target.state != BrowserTargetState::Ready {
            return Err(IdeError::unavailable("browser document is not ready"));
        }
        Ok(())
    }
    fn invalidate(data: &mut Data) {
        data.cancel.cancel();
        data.cancel = CancellationToken::new();
        data.snapshot = None;
    }
    pub fn list(&self, session: &str) -> Vec<BrowserTarget> {
        self.targets
            .lock()
            .unwrap()
            .values()
            .filter_map(|entry| {
                let data = entry.data.lock().unwrap();
                (data.target.handle.project_session_id == session).then(|| data.target.clone())
            })
            .collect()
    }
    pub fn status(&self, session: &str, target: &str) -> IdeResult<BrowserTarget> {
        Ok(self.entry(session, target)?.data.lock().unwrap().target.clone())
    }
    pub async fn open(
        self: &Arc<Self>,
        session: String,
        owner_window: String,
        url: String,
        bounds: BrowserBounds,
    ) -> IdeResult<BrowserTarget> {
        let service = self.clone();
        let (reply, receipt) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            if reply.is_closed() {
                return;
            }
            let result = service.open_target(session.clone(), owner_window, url, bounds, None).await;
            let _ = reply.send(result.map(|target| OpenReceipt { service: service.clone(), target: Some(target) }));
        });
        receipt.await.map_err(|_| IdeError::cancelled())?.map(OpenReceipt::claim)
    }
    async fn open_target(
        self: &Arc<Self>,
        session: String,
        owner_window: String,
        url: String,
        bounds: BrowserBounds,
        profile_id: Option<String>,
    ) -> IdeResult<BrowserTarget> {
        let engine = self.engine()?;
        let url = local_url(&url)?;
        bounds_valid(&bounds)?;
        let target_id = uuid::Uuid::new_v4().to_string();
        let target = BrowserTarget {
            handle: BrowserHandle {
                target_id: target_id.clone(),
                project_session_id: session.clone(),
                generation: 1,
                control_epoch: 1,
            },
            owner_window: owner_window.clone(),
            url: url.clone(),
            title: String::new(),
            state: BrowserTargetState::Opening,
            engine: engine.capabilities().engine,
            profile_id: profile_id.clone().unwrap_or_else(|| format!("ephemeral:{target_id}")),
            profile_mode: if profile_id.is_some() {
                BrowserProfileMode::Workspace
            } else {
                BrowserProfileMode::Private
            },
            can_go_back: false,
            can_go_forward: false,
            control: BrowserControl::Human,
            bounds: bounds.clone(),
            zoom: 1.0,
            error: None,
            preview: Some(BrowserPreview {
                ownership: BrowserOwnership::Attached,
                run_config_id: None,
                run_id: None,
                state: BrowserPreviewState::Starting,
            }),
        };
        {
            let revoked = self.revoked_sessions.lock().unwrap();
            if revoked.contains(&session) {
                return Err(IdeError::cancelled());
            }
            let mut targets = self.targets.lock().unwrap();
            if targets.len() >= 32
                || targets
                    .values()
                    .filter(|e| e.data.lock().unwrap().target.handle.project_session_id == session)
                    .count()
                    >= 8
            {
                return Err(IdeError::unavailable("browser target limit reached"));
            }
            targets.insert(
                target_id.clone(),
                Arc::new(Entry {
                    data: Mutex::new(Data {
                        target,
                        snapshot: None,
                        layout_revision: 0,
                        cancel: CancellationToken::new(),
                        control_cancel: CancellationToken::new(),
                        history_generation: None,
                    }),
                    lane: Arc::new(tokio::sync::Mutex::new(())),
                }),
            );
        }
        let events = Arc::new(Events(Arc::downgrade(self)));
        let result = engine
            .open(EngineOpen { target_id: target_id.clone(), owner_window, url, bounds, profile_id }, events)
            .await;
        if let Err(error) = result {
            self.targets.lock().unwrap().remove(&target_id);
            engine.close(&target_id);
            return Err(error);
        }
        match self.status(&session, &target_id) {
            Ok(target) => Ok(target),
            Err(error) => {
                engine.close(&target_id);
                Err(error)
            }
        }
    }
    pub fn takeover(&self, session: &str, target: &str) -> IdeResult<BrowserTarget> {
        let entry = self.entry(session, target)?;
        let mut data = entry.data.lock().unwrap();
        Self::invalidate(&mut data);
        data.control_cancel.cancel();
        data.control_cancel = CancellationToken::new();
        data.target.handle.control_epoch += 1;
        data.target.control = BrowserControl::Human;
        Ok(data.target.clone())
    }
    pub fn resume(&self, session: &str, target: &str) -> IdeResult<BrowserTarget> {
        let entry = self.entry(session, target)?;
        let mut data = entry.data.lock().unwrap();
        Self::invalidate(&mut data);
        data.control_cancel.cancel();
        data.control_cancel = CancellationToken::new();
        data.target.handle.control_epoch += 1;
        data.target.control = BrowserControl::Agent;
        Ok(data.target.clone())
    }
    pub async fn navigate(
        self: &Arc<Self>,
        handle: BrowserHandle,
        navigation: BrowserNavigation,
        agent: bool,
        cancel: CancellationToken,
    ) -> IdeResult<BrowserTarget> {
        self.navigate_inner(handle, navigation, agent, None, cancel).await
    }
    pub async fn navigate_snapshot(
        self: &Arc<Self>,
        handle: BrowserHandle,
        navigation: BrowserNavigation,
        snapshot_id: String,
        cancel: CancellationToken,
    ) -> IdeResult<BrowserTarget> {
        self.navigate_inner(handle, navigation, true, Some(snapshot_id), cancel).await
    }
    async fn navigate_inner(
        self: &Arc<Self>,
        handle: BrowserHandle,
        navigation: BrowserNavigation,
        agent: bool,
        snapshot_id: Option<String>,
        cancel: CancellationToken,
    ) -> IdeResult<BrowserTarget> {
        if let BrowserNavigation::Url { url } = &navigation {
            local_url(url)?;
        }
        let engine = self.engine()?;
        let entry = self.entry(&handle.project_session_id, &handle.target_id)?;
        let control_changed = entry.data.lock().unwrap().control_cancel.clone();
        let service = self.clone();
        let waiting = cancel.clone();
        let task = tokio::spawn(async move {
            let _lane = entry.lane.clone().lock_owned().await;
            if waiting.is_cancelled() {
                return Err(IdeError::cancelled());
            }
            let dispatch_generation = {
                let mut data = entry.data.lock().unwrap();
                Self::validate(&data, &handle, false)?;
                if agent && data.target.control != BrowserControl::Agent {
                    return Err(IdeError::unavailable("browser is under human control"));
                }
                if snapshot_id.as_ref().is_some_and(|id| !data.snapshot.as_ref().is_some_and(|s| &s.snapshot_id == id))
                {
                    return Err(IdeError::new(ErrorKind::OutOfSync, "browser snapshot changed before navigation"));
                }
                Self::invalidate(&mut data);
                data.target.handle.generation += 1;
                data.target.state = BrowserTargetState::Loading;
                data.target.handle.generation
            };
            let outcome = engine.navigate(handle.target_id.clone(), navigation).await;
            let mut data = entry.data.lock().unwrap();
            if data.target.state == BrowserTargetState::Closed
                || data.target.handle.control_epoch != handle.control_epoch
            {
                return Err(IdeError::unavailable(
                    "browser navigation outcome unknown after human takeover or closure",
                ));
            }
            if let Err(error) = outcome {
                if data.target.handle.generation == dispatch_generation {
                    Self::invalidate(&mut data);
                    data.target.state = BrowserTargetState::Failed;
                    data.target.error = Some(error.message);
                }
                return Err(IdeError::unavailable("browser navigation outcome unknown; refresh before retrying"));
            }
            drop(data);
            service.status(&handle.project_session_id, &handle.target_id)
        });
        tokio::select! {
            _ = control_changed.cancelled() => Err(IdeError::unavailable("browser navigation outcome unknown after human takeover")),
            _ = cancel.cancelled() => Err(IdeError::unavailable("browser navigation cancelled; outcome may be unknown")),
            value = task => value.map_err(|e| IdeError::internal(e.to_string()))?,
        }
    }
    pub async fn set_bounds(&self, session: &str, target: &str, bounds: BrowserBounds) -> IdeResult<BrowserTarget> {
        bounds_valid(&bounds)?;
        let entry = self.entry(session, target)?;
        let engine = self.engine()?;
        let target = target.to_owned();
        tokio::spawn(async move {
            let _lane = entry.lane.clone().lock_owned().await;
            {
                let mut data = entry.data.lock().unwrap();
                if data.target.state == BrowserTargetState::Closed {
                    return Err(IdeError::cancelled());
                }
                if data.target.bounds == bounds {
                    return Ok(data.target.clone());
                }
                Self::invalidate(&mut data);
                data.layout_revision += 1;
            }
            engine.set_bounds(target, bounds.clone()).await?;
            let mut data = entry.data.lock().unwrap();
            if data.target.state == BrowserTargetState::Closed {
                return Err(IdeError::cancelled());
            }
            data.target.bounds = bounds;
            Ok(data.target.clone())
        })
        .await
        .map_err(|e| IdeError::internal(e.to_string()))?
    }
    pub async fn focus(&self, session: &str, target: &str) -> IdeResult<()> {
        self.entry(session, target)?;
        self.engine()?.focus(target.into()).await
    }
    pub async fn set_zoom(&self, handle: BrowserHandle, scale: f64) -> IdeResult<BrowserTarget> {
        if !scale.is_finite() || !(0.5..=2.0).contains(&scale) {
            return Err(IdeError::invalid("browser zoom must be between 0.5 and 2"));
        }
        let entry = self.entry(&handle.project_session_id, &handle.target_id)?;
        let engine = self.engine()?;
        tokio::spawn(async move {
            let _lane = entry.lane.clone().lock_owned().await;
            {
                let mut data = entry.data.lock().unwrap();
                Self::validate(&data, &handle, false)?;
                Self::invalidate(&mut data);
                data.layout_revision += 1;
            }
            engine.set_zoom(handle.target_id, scale).await?;
            let mut data = entry.data.lock().unwrap();
            if data.target.state == BrowserTargetState::Closed {
                return Err(IdeError::cancelled());
            }
            data.target.zoom = scale;
            Ok(data.target.clone())
        })
        .await
        .map_err(|e| IdeError::internal(e.to_string()))?
    }
    pub async fn inspect(&self, handle: BrowserHandle, cancel: CancellationToken) -> IdeResult<BrowserSnapshot> {
        let engine = self.engine()?;
        if !engine.capabilities().inspect {
            return Err(IdeError::unavailable("browser inspect is unavailable"));
        }
        let entry = self.entry(&handle.project_session_id, &handle.target_id)?;
        let interrupted = entry.data.lock().unwrap().cancel.clone();
        let worker_cancel = cancel.clone();
        let worker_changed = interrupted.clone();
        let task = tokio::spawn(async move {
            let _lane = entry.lane.clone().lock_owned().await;
            if worker_cancel.is_cancelled() || worker_changed.is_cancelled() {
                return Err(IdeError::cancelled());
            }
            let (revision, changed) = {
                let data = entry.data.lock().unwrap();
                Self::validate(&data, &handle, true)?;
                (data.layout_revision, data.cancel.clone())
            };
            let mut inspection = engine.inspect(handle.target_id.clone()).await?;
            inspection.url = local_url(&inspection.url)?;
            if inspection.viewport.width == 0
                || inspection.viewport.height == 0
                || inspection.viewport.width > 4096
                || inspection.viewport.height > 4096
                || !inspection.viewport.device_scale_factor.is_finite()
                || !(0.5..=4.0).contains(&inspection.viewport.device_scale_factor)
                || !inspection.viewport.scroll_x.is_finite()
                || !inspection.viewport.scroll_y.is_finite()
            {
                return Err(IdeError::invalid("invalid browser viewport"));
            }
            let mut truncated = inspection.nodes.len() > 200 || inspection.console.len() > 64;
            inspection.nodes.truncate(200);
            inspection.console.truncate(64);
            let mut refs = HashSet::new();
            for node in &mut inspection.nodes {
                if node.element_ref.is_empty() || node.element_ref.len() > 256 || !refs.insert(node.element_ref.clone())
                {
                    return Err(IdeError::invalid("invalid browser element reference"));
                }
                truncated |= bounded(&mut node.tag, 64)
                    | bounded(&mut node.role, 64)
                    | bounded(&mut node.name, 512)
                    | bounded(&mut node.text, 1024);
                if let Some(rect) = &node.bounds
                    && (!rect.x.is_finite()
                        || !rect.y.is_finite()
                        || !rect.width.is_finite()
                        || !rect.height.is_finite()
                        || rect.width < 0.0
                        || rect.height < 0.0)
                {
                    node.bounds = None;
                }
            }
            for line in &mut inspection.console {
                truncated |= bounded(&mut line.level, 32) | bounded(&mut line.text, 1024);
            }
            truncated |= bounded(&mut inspection.title, 512);
            let snapshot = BrowserSnapshot {
                handle: handle.clone(),
                snapshot_id: uuid::Uuid::new_v4().to_string(),
                frame_id: "main".into(),
                url: inspection.url,
                title: inspection.title,
                viewport: inspection.viewport,
                nodes: inspection.nodes,
                console: inspection.console,
                truncated,
            };
            let mut data = entry.data.lock().unwrap();
            Self::validate(&data, &handle, true)?;
            if data.target.url != snapshot.url {
                return Err(IdeError::new(ErrorKind::OutOfSync, "browser URL changed during inspection"));
            }
            if data.layout_revision != revision || worker_cancel.is_cancelled() || changed.is_cancelled() {
                return Err(IdeError::cancelled());
            }
            data.snapshot = Some(snapshot.clone());
            Ok(snapshot)
        });
        tokio::select! {
            _ = cancel.cancelled() => Err(IdeError::cancelled()),
            _ = interrupted.cancelled() => Err(IdeError::cancelled()),
            result = task => result.map_err(|e| IdeError::internal(e.to_string()))?,
        }
    }
    pub fn validate_snapshot(&self, handle: &BrowserHandle, snapshot_id: &str) -> IdeResult<()> {
        let entry = self.entry(&handle.project_session_id, &handle.target_id)?;
        let data = entry.data.lock().unwrap();
        Self::validate(&data, handle, true)?;
        if !data.snapshot.as_ref().is_some_and(|s| s.snapshot_id == snapshot_id) {
            return Err(IdeError::new(ErrorKind::OutOfSync, "browser snapshot changed"));
        }
        Ok(())
    }
    pub async fn capture(
        &self,
        handle: BrowserHandle,
        snapshot_id: &str,
        cancel: CancellationToken,
    ) -> IdeResult<BrowserArtifact> {
        let engine = self.engine()?;
        if !engine.capabilities().capture {
            return Err(IdeError::unavailable("browser capture is unavailable"));
        }
        let entry = self.entry(&handle.project_session_id, &handle.target_id)?;
        let interrupted = entry.data.lock().unwrap().cancel.clone();
        let worker_cancel = cancel.clone();
        let worker_changed = interrupted.clone();
        let artifacts = self.artifacts.clone();
        let snapshot_id = snapshot_id.to_owned();
        let task = tokio::spawn(async move {
            let _lane = entry.lane.clone().lock_owned().await;
            if worker_cancel.is_cancelled() || worker_changed.is_cancelled() {
                return Err(IdeError::cancelled());
            }
            let (snapshot, revision, changed) = {
                let data = entry.data.lock().unwrap();
                Self::validate(&data, &handle, true)?;
                let snapshot = data
                    .snapshot
                    .as_ref()
                    .filter(|s| s.snapshot_id == snapshot_id)
                    .ok_or_else(|| IdeError::new(ErrorKind::OutOfSync, "browser snapshot changed"))?;
                (snapshot.clone(), data.layout_revision, data.cancel.clone())
            };
            let capture = engine.capture(handle.target_id.clone()).await?;
            let data = entry.data.lock().unwrap();
            Self::validate(&data, &handle, true)?;
            if data.layout_revision != revision
                || worker_cancel.is_cancelled()
                || changed.is_cancelled()
                || !data.snapshot.as_ref().is_some_and(|s| s.snapshot_id == snapshot_id)
            {
                return Err(IdeError::cancelled());
            }
            let scale = snapshot.viewport.device_scale_factor;
            // Integer CSS viewport dimensions can lose up to one CSS pixel at page zoom.
            if (capture.width as f64 - snapshot.viewport.width as f64 * scale).abs() > scale
                || (capture.height as f64 - snapshot.viewport.height as f64 * scale).abs() > scale
            {
                return Err(IdeError::new(ErrorKind::OutOfSync, "browser capture dimensions changed"));
            }
            artifacts.put(handle, snapshot_id, capture)
        });
        tokio::select! {
            _ = cancel.cancelled() => Err(IdeError::cancelled()),
            _ = interrupted.cancelled() => Err(IdeError::cancelled()),
            result = task => result.map_err(|e| IdeError::internal(e.to_string()))?,
        }
    }
    pub fn artifact(&self, session: &str, target: &str, artifact: &str) -> IdeResult<(BrowserArtifact, Vec<u8>)> {
        self.entry(session, target)?;
        self.artifacts.read(session, target, artifact)
    }
    pub async fn annotate(
        &self,
        handle: BrowserHandle,
        snapshot_id: &str,
        element_ref: &str,
        note: String,
    ) -> IdeResult<BrowserAnnotation> {
        if note.len() > 4096 {
            return Err(IdeError::invalid("browser annotation is too long"));
        }
        let engine = self.engine()?;
        if !engine.capabilities().annotation {
            return Err(IdeError::unavailable("browser annotation is unavailable"));
        }
        let entry = self.entry(&handle.project_session_id, &handle.target_id)?;
        let _lane = entry.lane.lock().await;
        {
            let data = entry.data.lock().unwrap();
            Self::validate(&data, &handle, true)?;
            if !data
                .snapshot
                .as_ref()
                .is_some_and(|s| s.snapshot_id == snapshot_id && s.nodes.iter().any(|n| n.element_ref == element_ref))
            {
                return Err(IdeError::new(ErrorKind::OutOfSync, "browser element reference changed"));
            }
        }
        engine.annotate(handle.target_id.clone(), element_ref.into()).await?;
        let data = entry.data.lock().unwrap();
        Self::validate(&data, &handle, true)?;
        if !data.snapshot.as_ref().is_some_and(|s| s.snapshot_id == snapshot_id) {
            return Err(IdeError::new(ErrorKind::OutOfSync, "browser snapshot changed during annotation"));
        }
        Ok(BrowserAnnotation {
            annotation_id: uuid::Uuid::new_v4().to_string(),
            handle,
            snapshot_id: snapshot_id.into(),
            element_ref: element_ref.into(),
            note,
        })
    }
    pub fn preview(&self, session: &str, target: &str, preview: BrowserPreview) -> IdeResult<BrowserTarget> {
        let entry = self.entry(session, target)?;
        let mut data = entry.data.lock().unwrap();
        data.target.preview = Some(preview);
        Ok(data.target.clone())
    }
    pub fn preview_ready(
        &self,
        handle: &BrowserHandle,
        url: &str,
        expected: &BrowserPreview,
    ) -> IdeResult<BrowserTarget> {
        let entry = self.entry(&handle.project_session_id, &handle.target_id)?;
        let mut data = entry.data.lock().unwrap();
        let changed = || IdeError::unavailable("preview changed during readiness check");
        if data.target.handle != *handle
            || data.target.state != BrowserTargetState::Ready
            || data.target.url != url
            || expected.state == BrowserPreviewState::Stopped
        {
            return Err(changed());
        }
        let preview = data.target.preview.as_mut().ok_or_else(changed)?;
        if preview.ownership != expected.ownership
            || preview.run_config_id != expected.run_config_id
            || preview.run_id != expected.run_id
            || preview.state == BrowserPreviewState::Stopped
        {
            return Err(changed());
        }
        preview.state = BrowserPreviewState::Ready;
        Ok(data.target.clone())
    }
    pub fn preview_stopped(&self, session: &str, target: &str, expected: &BrowserPreview) -> IdeResult<BrowserTarget> {
        let entry = self.entry(session, target)?;
        let mut data = entry.data.lock().unwrap();
        if let Some(preview) = data.target.preview.as_mut()
            && expected.ownership == BrowserOwnership::OwnedRun
            && expected.run_id.is_some()
            && preview.ownership == expected.ownership
            && preview.run_config_id == expected.run_config_id
            && preview.run_id == expected.run_id
        {
            preview.state = BrowserPreviewState::Stopped;
        }
        Ok(data.target.clone())
    }
    pub fn close(&self, session: &str, target: &str) -> IdeResult<()> {
        let entry = self.entry(session, target)?;
        {
            let mut data = entry.data.lock().unwrap();
            Self::invalidate(&mut data);
            data.target.state = BrowserTargetState::Closed;
            data.control_cancel.cancel();
            data.control_cancel = CancellationToken::new();
            data.target.handle.control_epoch += 1;
        }
        self.targets.lock().unwrap().remove(target);
        self.artifacts.revoke_target(session, target);
        if let Some(engine) = self.engine.lock().unwrap().as_ref() {
            engine.close(target);
        }
        Ok(())
    }
    pub fn close_session(&self, session: &str) {
        self.revoked_sessions.lock().unwrap().insert(session.into());
        self.workspace_sessions.lock().unwrap().remove(session);
        for target in self.list(session) {
            let _ = self.close(session, &target.handle.target_id);
        }
        self.artifacts.revoke_session(session);
    }
}

struct Events(Weak<BrowserService>);
impl BrowserEvents for Events {
    fn navigation_started(&self, target_id: &str, url: &str) -> IdeResult<u32> {
        let url = local_url(url)?;
        let service = self.0.upgrade().ok_or_else(IdeError::cancelled)?;
        let entry = service.targets.lock().unwrap().get(target_id).cloned().ok_or_else(IdeError::cancelled)?;
        let mut data = entry.data.lock().unwrap();
        if data.target.state == BrowserTargetState::Closed {
            return Err(IdeError::cancelled());
        }
        BrowserService::invalidate(&mut data);
        data.target.handle.generation += 1;
        data.target.url = url;
        data.target.state = BrowserTargetState::Loading;
        data.target.error = None;
        Ok(data.target.handle.generation)
    }
    fn navigation_finished(
        &self,
        target_id: &str,
        generation: u32,
        url: String,
        mut title: String,
        can_go_back: bool,
        can_go_forward: bool,
    ) {
        let Some(service) = self.0.upgrade() else { return };
        let Some(entry) = service.targets.lock().unwrap().get(target_id).cloned() else { return };
        let Ok(url) = local_url(&url) else { return };
        let mut data = entry.data.lock().unwrap();
        if data.target.handle.generation != generation || data.target.state == BrowserTargetState::Closed {
            return;
        }
        bounded(&mut title, 512);
        data.target.url = url;
        data.target.title = title;
        data.target.can_go_back = can_go_back;
        data.target.can_go_forward = can_go_forward;
        data.target.state = BrowserTargetState::Ready;
        data.target.error = None;
        if data.target.profile_mode == BrowserProfileMode::Workspace && data.history_generation != Some(generation) {
            data.history_generation = Some(generation);
            service.profiles.visit(&data.target.profile_id, &data.target.url, &data.target.title);
        }
    }
    fn failed(&self, target_id: &str, generation: u32, mut message: String) {
        let Some(service) = self.0.upgrade() else { return };
        let Some(entry) = service.targets.lock().unwrap().get(target_id).cloned() else { return };
        let mut data = entry.data.lock().unwrap();
        if data.target.handle.generation != generation {
            return;
        }
        BrowserService::invalidate(&mut data);
        bounded(&mut message, 1024);
        data.target.state = BrowserTargetState::Failed;
        data.target.error = Some(message);
    }
    fn human_input(&self, target_id: &str) {
        let Some(service) = self.0.upgrade() else { return };
        let Some(entry) = service.targets.lock().unwrap().get(target_id).cloned() else { return };
        let mut data = entry.data.lock().unwrap();
        BrowserService::invalidate(&mut data);
        data.control_cancel.cancel();
        data.control_cancel = CancellationToken::new();
        data.target.handle.control_epoch += 1;
        data.target.control = BrowserControl::Human;
    }
}

#[path = "interaction.rs"]
mod interaction;
