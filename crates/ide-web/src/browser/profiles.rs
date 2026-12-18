use super::{BrowserHistoryEntry, local_url};
use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::sync::Mutex as AsyncMutex;

const MAX_PROFILES: usize = 1024;
const MAX_HISTORY: usize = 200;
const MAX_TOTAL_HISTORY: usize = 4096;
const MAX_FILE: u64 = 16 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedProfile {
    id: String,
    #[serde(default)]
    reset_pending: bool,
    #[serde(default)]
    history: Vec<BrowserHistoryEntry>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Disk {
    version: u8,
    workspaces: HashMap<String, SavedProfile>,
}
impl Default for Disk {
    fn default() -> Self {
        Self { version: 1, workspaces: HashMap::new() }
    }
}
#[derive(Default)]
struct State {
    disk: Disk,
    loaded: bool,
    revision: u64,
    saved_revision: u64,
    runtime: Option<tokio::runtime::Handle>,
}
#[derive(Default)]
pub(super) struct Profiles {
    directory: Option<PathBuf>,
    state: Mutex<State>,
    loading: AsyncMutex<()>,
    writing: AsyncMutex<()>,
    lanes: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
    background: AtomicBool,
}
pub(super) fn workspace_key(root: &Path) -> IdeResult<String> {
    if !root.is_absolute() || root.as_os_str().as_encoded_bytes().len() > 16_384 {
        return Err(IdeError::invalid("browser workspace must have a canonical absolute path"));
    }
    let mut hash = blake3::Hasher::new();
    hash.update(b"browser-workspace-v1\0");
    hash.update(root.as_os_str().as_encoded_bytes());
    Ok(hash.finalize().to_hex().to_string())
}
fn history_url(raw: &str) -> Option<String> {
    let mut url = url::Url::parse(raw).ok()?;
    url.set_username("").ok()?;
    url.set_password(None).ok()?;
    url.set_query(None);
    url.set_fragment(None);
    let url = local_url(url.as_str()).ok()?;
    (url.len() <= 2048).then_some(url)
}
fn uuid_valid(value: &str) -> bool {
    uuid::Uuid::parse_str(value).is_ok_and(|id| !id.is_nil() && id.to_string() == value)
}
fn storage_error(error: impl std::fmt::Display) -> IdeError {
    IdeError::unavailable(format!("browser profile storage: {error}"))
}
fn load(directory: &Path) -> IdeResult<Disk> {
    let path = directory.join("profiles.json");
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Disk::default()),
        Err(error) => return Err(storage_error(error)),
    };
    let mut bytes = Vec::new();
    file.take(MAX_FILE + 1).read_to_end(&mut bytes).map_err(storage_error)?;
    if bytes.len() as u64 > MAX_FILE {
        return Err(storage_error("profile file is too large"));
    }
    let disk: Disk = serde_json::from_slice(&bytes).map_err(storage_error)?;
    let mut ids = HashSet::new();
    let mut history_ids = HashSet::new();
    if disk.version != 1
        || disk.workspaces.len() > MAX_PROFILES
        || disk.workspaces.values().map(|p| p.history.len()).sum::<usize>() > MAX_TOTAL_HISTORY
        || disk.workspaces.iter().any(|(key, profile)| {
            key.len() != 64
                || !key.bytes().all(|c| c.is_ascii_hexdigit())
                || !uuid_valid(&profile.id)
                || !ids.insert(profile.id.clone())
                || profile.history.len() > MAX_HISTORY
                || profile.history.iter().any(|entry| {
                    !uuid_valid(&entry.id)
                        || !history_ids.insert(entry.id.clone())
                        || history_url(&entry.url).as_ref() != Some(&entry.url)
                        || entry.title.len() > 256
                        || entry.visit_count == 0
                })
        })
    {
        return Err(storage_error("invalid profile data"));
    }
    Ok(disk)
}
fn save(directory: &Path, disk: &Disk) -> IdeResult<()> {
    let bytes = serde_json::to_vec(disk).map_err(storage_error)?;
    if bytes.len() as u64 > MAX_FILE {
        return Err(storage_error("profile file is too large"));
    }
    std::fs::create_dir_all(directory).map_err(storage_error)?;
    let temporary = directory.join(format!(".profiles-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary).map_err(storage_error)?;
        file.write_all(&bytes).map_err(storage_error)?;
        file.sync_all().map_err(storage_error)?;
        std::fs::rename(&temporary, directory.join("profiles.json")).map_err(storage_error)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(temporary);
    }
    result
}
impl Profiles {
    pub fn new(directory: PathBuf) -> Self {
        Self { directory: Some(directory), ..Self::default() }
    }
    pub fn configured(&self) -> bool {
        self.directory.is_some()
    }
    async fn initialize(&self) -> IdeResult<()> {
        let _loading = self.loading.lock().await;
        if self.state.lock().unwrap().loaded {
            return Ok(());
        }
        let directory = self.directory.clone().ok_or_else(|| storage_error("not configured"))?;
        let disk = tokio::task::spawn_blocking(move || load(&directory)).await.map_err(storage_error)??;
        let mut state = self.state.lock().unwrap();
        state.disk = disk;
        state.loaded = true;
        state.runtime = Some(tokio::runtime::Handle::current());
        Ok(())
    }
    pub async fn profile(self: &Arc<Self>, key: &str) -> IdeResult<String> {
        self.initialize().await?;
        let id = {
            let mut state = self.state.lock().unwrap();
            if let Some(profile) = state.disk.workspaces.get(key) {
                profile.id.clone()
            } else {
                if state.disk.workspaces.len() >= MAX_PROFILES {
                    return Err(storage_error("workspace profile limit reached"));
                }
                let id = uuid::Uuid::new_v4().to_string();
                state
                    .disk
                    .workspaces
                    .insert(key.into(), SavedProfile { id: id.clone(), reset_pending: false, history: Vec::new() });
                state.revision += 1;
                id
            }
        };
        self.flush().await?;
        Ok(id)
    }
    pub fn lane(&self, profile: &str) -> Arc<AsyncMutex<()>> {
        self.lanes.lock().unwrap().entry(profile.into()).or_default().clone()
    }
    pub fn require_available(&self, profile: &str) -> IdeResult<()> {
        let state = self.state.lock().unwrap();
        if state.disk.workspaces.values().any(|p| p.id == profile && !p.reset_pending) {
            Ok(())
        } else {
            Err(IdeError::unavailable("browser profile cleanup must complete before reopening"))
        }
    }
    pub async fn reset_pending(self: &Arc<Self>, profile: &str, pending: bool) -> IdeResult<()> {
        {
            let mut state = self.state.lock().unwrap();
            let saved = state
                .disk
                .workspaces
                .values_mut()
                .find(|p| p.id == profile)
                .ok_or_else(|| storage_error("profile missing"))?;
            saved.reset_pending = pending;
            state.revision += 1;
        }
        if let Err(error) = self.flush().await {
            if !pending {
                let mut state = self.state.lock().unwrap();
                if let Some(saved) = state.disk.workspaces.values_mut().find(|p| p.id == profile) {
                    saved.reset_pending = true;
                    state.revision += 1;
                }
            }
            return Err(error);
        }
        Ok(())
    }
    pub fn visit(self: &Arc<Self>, profile: &str, raw_url: &str, title: &str) {
        let Some(url) = history_url(raw_url) else { return };
        let sensitive_url = url::Url::parse(raw_url).is_ok_and(|url| {
            url.query().is_some() || url.fragment().is_some() || !url.username().is_empty() || url.password().is_some()
        });
        let mut title = if sensitive_url { url.clone() } else { title.to_owned() };
        super::service::bounded(&mut title, 256);
        let runtime = {
            let mut state = self.state.lock().unwrap();
            let Some(saved) = state.disk.workspaces.values_mut().find(|p| p.id == profile && !p.reset_pending) else {
                return;
            };
            let previous = saved.history.iter().position(|entry| entry.url == url).map(|i| saved.history.remove(i));
            let entry = BrowserHistoryEntry {
                id: previous.as_ref().map(|e| e.id.clone()).unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
                url,
                title,
                visited_at: SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis()
                    .min(u64::MAX as u128) as u64,
                visit_count: previous.map_or(1, |e| e.visit_count.saturating_add(1)),
            };
            saved.history.insert(0, entry);
            saved.history.truncate(MAX_HISTORY);
            while state.disk.workspaces.values().map(|p| p.history.len()).sum::<usize>() > MAX_TOTAL_HISTORY {
                let oldest = state
                    .disk
                    .workspaces
                    .iter()
                    .filter_map(|(key, p)| p.history.last().map(|e| (key.clone(), e.visited_at)))
                    .min_by_key(|(_, time)| *time);
                if let Some((key, _)) = oldest {
                    state.disk.workspaces.get_mut(&key).unwrap().history.pop();
                }
            }
            state.revision += 1;
            state.runtime.clone()
        };
        if let Some(runtime) = runtime
            && !self.background.swap(true, Ordering::AcqRel)
        {
            let profiles = self.clone();
            runtime.spawn(async move {
                loop {
                    if let Err(error) = profiles.flush().await {
                        profiles.background.store(false, Ordering::Release);
                        tracing::warn!(message = %error.message, "could not save browser history");
                        return;
                    }
                    let state = profiles.state.lock().unwrap();
                    if state.revision == state.saved_revision {
                        profiles.background.store(false, Ordering::Release);
                        return;
                    }
                }
            });
        }
    }
    pub async fn history(self: &Arc<Self>, key: &str, query: &str, limit: u32) -> IdeResult<Vec<BrowserHistoryEntry>> {
        if query.len() > 256 || limit == 0 || limit > MAX_HISTORY as u32 {
            return Err(IdeError::invalid("invalid browser history query or limit"));
        }
        self.initialize().await?;
        self.flush().await?;
        let query = query.to_lowercase();
        Ok(self
            .state
            .lock()
            .unwrap()
            .disk
            .workspaces
            .get(key)
            .map(|p| {
                p.history
                    .iter()
                    .filter(|e| e.url.to_lowercase().contains(&query) || e.title.to_lowercase().contains(&query))
                    .take(limit as usize)
                    .cloned()
                    .collect()
            })
            .unwrap_or_default())
    }
    pub async fn delete_history(self: &Arc<Self>, key: &str, id: Option<&str>) -> IdeResult<()> {
        self.initialize().await?;
        if id.is_some_and(|id| !uuid_valid(id)) {
            return Err(IdeError::invalid("invalid browser history identifier"));
        }
        {
            let mut state = self.state.lock().unwrap();
            if let Some(profile) = state.disk.workspaces.get_mut(key) {
                profile.history.retain(|entry| id.is_some_and(|id| entry.id != id));
                state.revision += 1;
            }
        }
        self.flush().await
    }
    pub async fn flush(self: &Arc<Self>) -> IdeResult<()> {
        let profiles = self.clone();
        let task = tokio::spawn(async move {
            let _writing = profiles.writing.lock().await;
            let (disk, revision) = {
                let state = profiles.state.lock().unwrap();
                if !state.loaded || state.revision == state.saved_revision {
                    return Ok(());
                }
                (state.disk.clone(), state.revision)
            };
            let directory = profiles.directory.clone().ok_or_else(|| storage_error("not configured"))?;
            tokio::task::spawn_blocking(move || save(&directory, &disk)).await.map_err(storage_error)??;
            profiles.state.lock().unwrap().saved_revision = revision;
            Ok(())
        });
        task.await.map_err(storage_error)?
    }
}
