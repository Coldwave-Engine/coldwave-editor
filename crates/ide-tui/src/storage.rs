use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};

// Unknown fields and destinations are ignored so composer files written by earlier versions still load.
#[derive(Default, Deserialize, Serialize, PartialEq, Debug)]
pub struct ComposerState {
    #[serde(default, deserialize_with = "known_route")]
    pub route: crate::routes::Route,
    #[serde(default, deserialize_with = "known_route_drafts")]
    pub route_drafts: std::collections::BTreeMap<crate::routes::Route, String>,
    #[serde(default)]
    pub crew_drafts: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub crew_draft_scope: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crew_selected_member: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selected_local_session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,
    pub draft: String,
    pub provider: String,
}

fn route_named(name: &str) -> Option<crate::routes::Route> {
    serde_json::from_value(serde_json::Value::String(name.to_owned())).ok()
}
fn known_route<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<crate::routes::Route, D::Error> {
    Ok(route_named(&String::deserialize(deserializer)?).unwrap_or_default())
}
fn known_route_drafts<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<std::collections::BTreeMap<crate::routes::Route, String>, D::Error> {
    let drafts = std::collections::BTreeMap::<String, String>::deserialize(deserializer)?;
    Ok(drafts.into_iter().filter_map(|(route, draft)| Some((route_named(&route)?, draft))).collect())
}

pub const MAX_TERMINAL_SLOTS: usize = 16;

pub struct Storage {
    pub dir: PathBuf,
    pub primary_dir: PathBuf,
    pub slot: usize,
    _lock: File,
}

impl Drop for Storage {
    fn drop(&mut self) {
        let _ = self._lock.unlock();
    }
}

fn slot_dir_key(project: &Path, slot: usize) -> String {
    if slot == 0 {
        blake3::hash(project.as_os_str().as_encoded_bytes()).to_hex().to_string()
    } else {
        let mut hasher = blake3::Hasher::new();
        hasher.update(project.as_os_str().as_encoded_bytes());
        hasher.update(format!("::slot::{slot}").as_bytes());
        hasher.finalize().to_hex().to_string()
    }
}

impl Storage {
    pub fn project_dir(project: &Path, root: Option<PathBuf>) -> Result<PathBuf> {
        let project = dunce::canonicalize(project).context("Cannot open project")?;
        let root = root
            .or_else(|| dirs::data_local_dir().map(|p| p.join("coldwave/terminal")))
            .context("No local data directory; supply --data-dir")?;
        reject_symlink(&root)?;
        let key = slot_dir_key(&project, 0);
        let dir = root.join(key);
        reject_symlink(&dir)?;
        Ok(dir)
    }

    fn try_open_slot(root: &Path, primary_dir: PathBuf, project: &Path, slot: usize) -> Result<Option<Self>> {
        let dir = root.join(slot_dir_key(project, slot));
        private_dir(&dir)?;
        let lock_path = dir.join("owner.lock");
        reject_symlink(&lock_path)?;
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let lock = options.open(&lock_path).context("Cannot open session lock")?;
        if lock.try_lock().is_err() {
            return Ok(None);
        }
        for name in ["tasks", "worktrees"] {
            private_dir(&dir.join(name))?;
        }
        // Detect a read-only/full store before starting any provider process.
        let probe = tempfile::NamedTempFile::new_in(&dir).context("Session storage is not writable")?;
        probe.as_file().sync_all()?;
        Ok(Some(Self { dir, primary_dir, slot, _lock: lock }))
    }

    pub fn open(project: &Path, root: Option<PathBuf>) -> Result<Self> {
        let project = dunce::canonicalize(project).context("Cannot open project")?;
        let root = root
            .or_else(|| dirs::data_local_dir().map(|p| p.join("coldwave/terminal")))
            .context("No local data directory; supply --data-dir")?;
        // A supplied base may be an existing user directory; do not change its mode.
        reject_symlink(&root)?;
        if !root.exists() {
            private_dir(&root)?;
        }
        let primary_dir = root.join(slot_dir_key(&project, 0));
        Self::try_open_slot(&root, primary_dir, &project, 0)?
            .context("Another terminal owns this project's sessions; close it first")
    }

    /// Opens the primary project slot (`0`) when free, or seamlessly allocates a parallel
    /// sibling slot (`1..=MAX_TERMINAL_SLOTS`) so multiple terminals can work on the same
    /// repository simultaneously without `owner.lock` blocking, while keeping the 64-hex
    /// directory naming convention that shares the user-wide Crew session.
    pub fn open_multi_terminal(project: &Path, root: Option<PathBuf>) -> Result<Self> {
        let project = dunce::canonicalize(project).context("Cannot open project")?;
        let root = root
            .or_else(|| dirs::data_local_dir().map(|p| p.join("coldwave/terminal")))
            .context("No local data directory; supply --data-dir")?;
        reject_symlink(&root)?;
        if !root.exists() {
            private_dir(&root)?;
        }
        let primary_dir = root.join(slot_dir_key(&project, 0));
        for slot in 0..=MAX_TERMINAL_SLOTS {
            if let Some(store) = Self::try_open_slot(&root, primary_dir.clone(), &project, slot)? {
                return Ok(store);
            }
        }
        bail!(
            "All {} concurrent terminal slots for {} are busy; close an unused terminal or attach with `coldwave agent --attach`.",
            MAX_TERMINAL_SLOTS + 1,
            project.display()
        )
    }

    pub fn open_log(&self) -> Result<File> {
        let path = self.dir.join("terminal.log");
        reject_symlink(&path)?;
        let mut options = OpenOptions::new();
        options.write(true).append(true).create(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let file = options.open(path)?;
        if file.metadata()?.len() > 5 * 1024 * 1024 {
            file.set_len(0)?;
        }
        Ok(file)
    }

    pub fn load_composer(&self) -> Result<ComposerState> {
        let path = self.dir.join("composer.json");
        reject_symlink(&path)?;
        let file = match File::open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if self.slot > 0 {
                    return Ok(self.seed_composer_from_primary());
                }
                return Ok(ComposerState::default());
            }
            Err(e) => return Err(e).context("Cannot read saved composer"),
        };
        if file.metadata()?.len() > 1024 * 1024 {
            bail!("Saved composer is too large: {}", path.display());
        }
        serde_json::from_reader(file)
            .with_context(|| format!("Saved composer is damaged; preserved at {}", path.display()))
    }

    fn seed_composer_from_primary(&self) -> ComposerState {
        let primary_composer = self.primary_dir.join("composer.json");
        if reject_symlink(&primary_composer).is_err() {
            return ComposerState::default();
        }
        let Ok(file) = File::open(&primary_composer) else {
            return ComposerState::default();
        };
        if file.metadata().map_or(true, |m| m.len() > 1024 * 1024) {
            return ComposerState::default();
        }
        let Ok(primary) = serde_json::from_reader::<_, ComposerState>(file) else {
            return ComposerState::default();
        };
        ComposerState {
            route: primary.route,
            provider: primary.provider,
            theme: primary.theme,
            crew_selected_member: primary.crew_selected_member,
            ..ComposerState::default()
        }
    }

    pub fn save_composer(&self, state: &ComposerState) -> Result<()> {
        let path = self.dir.join("composer.json");
        reject_symlink(&path)?;
        let encoded = serde_json::to_vec(state)?;
        if encoded.len() >= 1024 * 1024 {
            bail!("Composer exceeds the 1 MiB storage limit");
        }
        let mut file = tempfile::NamedTempFile::new_in(&self.dir)?;
        file.write_all(&encoded)?;
        file.write_all(b"\n")?;
        file.as_file().sync_all()?;
        file.persist(path).context("Cannot save composer")?;
        #[cfg(unix)]
        File::open(&self.dir)?.sync_all()?;
        Ok(())
    }

    pub fn list_sessions(
        project: &Path,
        root: Option<PathBuf>,
        provider_filter: Option<&str>,
    ) -> Result<Vec<SessionSummary>> {
        let canon_project = dunce::canonicalize(project).context("Cannot open project")?;
        let root_dir = root
            .or_else(|| dirs::data_local_dir().map(|p| p.join("coldwave/terminal")))
            .context("No local data directory; supply --data-dir")?;
        reject_symlink(&root_dir)?;
        let mut seen_ids = std::collections::HashSet::new();
        let mut sessions = Vec::new();
        for slot in 0..=MAX_TERMINAL_SLOTS {
            let dir = root_dir.join(slot_dir_key(&canon_project, slot));
            if reject_symlink(&dir).is_err() {
                continue;
            }
            let tasks_dir = dir.join("tasks");
            if !tasks_dir.exists() {
                continue;
            }
            reject_symlink(&tasks_dir)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if let Ok(meta) = fs::metadata(&tasks_dir)
                    && meta.uid() != unsafe { libc::geteuid() }
                {
                    bail!("Session directory belongs to another user: {}", tasks_dir.display());
                }
            }
            for entry in fs::read_dir(&tasks_dir).context("Cannot read tasks directory")? {
                let Ok(entry) = entry else { continue };
                let path = entry.path();
                if path.extension().is_none_or(|ext| ext != "json") {
                    continue;
                }
                if reject_symlink(&path).is_err() {
                    continue;
                }
                let Ok(bytes) = fs::read(&path) else { continue };
                let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) else { continue };
                let Some(task) = val.get("task") else { continue };
                let Some(id) = task.get("id").and_then(|v| v.as_str()).map(str::to_owned) else { continue };
                if !seen_ids.insert(id.clone()) {
                    continue;
                }
                let provider = task.get("provider").and_then(|v| v.as_str()).unwrap_or("unknown").to_owned();
                if provider_filter.is_some_and(|wanted| wanted != provider) {
                    continue;
                }
                let title = task.get("title").and_then(|v| v.as_str()).unwrap_or("Untitled").to_owned();
                let status = task.get("status").and_then(|v| v.as_str()).unwrap_or("ready").to_owned();
                let updated_ms = task.get("updatedMs").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let entries_count = val.get("entries").and_then(|v| v.as_array()).map_or(0, Vec::len);
                let model = task.get("config").and_then(|v| v.as_array()).and_then(|arr| {
                    arr.iter().find_map(|opt| {
                        (opt.get("category").and_then(|c| c.as_str()) == Some("model"))
                            .then(|| opt.get("value").and_then(|val| val.as_str()).map(str::to_owned))
                            .flatten()
                    })
                });
                sessions.push(SessionSummary {
                    id,
                    provider,
                    title,
                    status,
                    model,
                    entries: entries_count,
                    updated_ms,
                });
            }
        }
        sessions.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
        Ok(sessions)
    }

    pub fn load_global_preferences(root: Option<PathBuf>) -> crate::onboard::GlobalPreferences {
        let Some(root_dir) = root.or_else(|| dirs::data_local_dir().map(|p| p.join("coldwave/terminal"))) else {
            return crate::onboard::GlobalPreferences::default();
        };
        if reject_symlink(&root_dir).is_err() {
            return crate::onboard::GlobalPreferences::default();
        }
        let path = root_dir.join("preferences.json");
        if reject_symlink(&path).is_err() {
            return crate::onboard::GlobalPreferences::default();
        }
        let Ok(file) = File::open(&path) else {
            return crate::onboard::GlobalPreferences::default();
        };
        if file.metadata().map_or(true, |m| m.len() > 64 * 1024) {
            return crate::onboard::GlobalPreferences::default();
        }
        serde_json::from_reader(file).unwrap_or_default()
    }

    pub fn save_global_preferences(root: Option<PathBuf>, prefs: &crate::onboard::GlobalPreferences) -> Result<()> {
        let root_dir = root
            .or_else(|| dirs::data_local_dir().map(|p| p.join("coldwave/terminal")))
            .context("No local data directory; supply --data-dir")?;
        reject_symlink(&root_dir)?;
        if !root_dir.exists() {
            private_dir(&root_dir)?;
        }
        let path = root_dir.join("preferences.json");
        reject_symlink(&path)?;
        let encoded = serde_json::to_vec_pretty(prefs)?;
        let mut tmp = tempfile::NamedTempFile::new_in(&root_dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(tmp.path(), fs::Permissions::from_mode(0o600))?;
        }
        tmp.write_all(&encoded)?;
        tmp.write_all(b"\n")?;
        tmp.as_file().sync_all()?;
        tmp.persist(&path).context("Cannot save global preferences")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub provider: String,
    pub title: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub entries: usize,
    pub updated_ms: f64,
}

fn reject_symlink(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            bail!("Session storage must not be a symlink: {}", path.display())
        }
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

fn private_dir(path: &Path) -> Result<()> {
    reject_symlink(path)?;
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let metadata = fs::metadata(path)?;
        if metadata.uid() != unsafe { libc::geteuid() } {
            bail!("Session directory belongs to another user: {}", path.display());
        }
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn locks_are_exclusive_and_released_without_removing_the_lock_file() {
        let project = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let first = Storage::open(project.path(), Some(root.path().into())).unwrap();
        assert!(Storage::open(project.path(), Some(root.path().into())).is_err());
        drop(first);
        assert!(Storage::open(project.path(), Some(root.path().into())).is_ok());
    }

    #[test]
    fn drafts_survive_restart_and_corruption_is_not_overwritten() {
        let project = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let store = Storage::open(project.path(), Some(root.path().into())).unwrap();
        let state = ComposerState {
            draft: "Review 🦀\nwithout submitting".into(),
            provider: "codex".into(),
            ..Default::default()
        };
        store.save_composer(&state).unwrap();
        let dir = store.dir.clone();
        drop(store);
        let store = Storage::open(project.path(), Some(root.path().into())).unwrap();
        assert_eq!(store.load_composer().unwrap(), state);
        // A file written by an earlier version keeps what still exists; retired destinations and fields are ignored.
        fs::write(
            dir.join("composer.json"),
            br#"{"route":"elsewhere","route_drafts":{"elsewhere":"gone","localCrew":"for the crew"},"retired_selection":"r1","draft":"kept","provider":"codex"}"#,
        )
        .unwrap();
        let earlier = store.load_composer().unwrap();
        assert_eq!((earlier.draft.as_str(), earlier.provider.as_str()), ("kept", "codex"));
        assert_eq!(earlier.route, crate::routes::Route::ThisComputer);
        assert_eq!(earlier.route_drafts.len(), 1);
        assert_eq!(earlier.route_drafts[&crate::routes::Route::LocalCrew], "for the crew");
        fs::write(dir.join("composer.json"), b"{unfinished").unwrap();
        assert!(store.load_composer().is_err());
        let mut original = String::new();
        File::open(dir.join("composer.json")).unwrap().read_to_string(&mut original).unwrap();
        assert_eq!(original, "{unfinished");
    }

    #[cfg(unix)]
    #[test]
    fn private_storage_rejects_symlinks() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let project = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let store = Storage::open(project.path(), Some(root.path().into())).unwrap();
        store.save_composer(&ComposerState::default()).unwrap();
        assert_eq!(fs::metadata(&store.dir).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(store.dir.join("composer.json")).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_file(store.dir.join("composer.json")).unwrap();
        let outside = root.path().join("outside");
        fs::write(&outside, "untouched").unwrap();
        symlink(&outside, store.dir.join("composer.json")).unwrap();
        assert!(store.save_composer(&ComposerState::default()).is_err());
        assert!(store.load_composer().is_err());
        assert_eq!(fs::read_to_string(outside).unwrap(), "untouched");
    }

    #[cfg(unix)]
    #[test]
    fn global_preferences_persist_atomically_with_0600_mode() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        assert_eq!(
            Storage::load_global_preferences(Some(root.path().into())),
            crate::onboard::GlobalPreferences::default()
        );
        let prefs = crate::onboard::GlobalPreferences {
            onboarded_version: Some("0.1.0".into()),
            default_provider: Some("claude".into()),
            theme: Some("light".into()),
            default_worktree: true,
            default_sandbox: Some("workspace".into()),
            bento_studio: Some(true),
            bento_split_col: Some(48),
            bento_split_row: Some(64),
        };
        Storage::save_global_preferences(Some(root.path().into()), &prefs).unwrap();
        let path = root.path().join("preferences.json");
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(Storage::load_global_preferences(Some(root.path().into())), prefs);
    }

    #[test]
    fn multi_terminal_slots_never_block_share_auth_parent_and_seed_preferences() {
        let project = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();

        let tab1 = Storage::open_multi_terminal(project.path(), Some(root.path().into())).unwrap();
        assert_eq!(tab1.slot, 0);
        tab1.save_composer(&ComposerState {
            draft: "unsent draft in tab 1".into(),
            provider: "cursor".into(),
            theme: Some("harbor-night".into()),
            ..Default::default()
        })
        .unwrap();

        // Opening Tab 2 and Tab 3 on the exact same project succeeds without owner.lock blocking!
        let tab2 = Storage::open_multi_terminal(project.path(), Some(root.path().into())).unwrap();
        let tab3 = Storage::open_multi_terminal(project.path(), Some(root.path().into())).unwrap();
        assert_eq!(tab2.slot, 1);
        assert_eq!(tab3.slot, 2);

        // Every slot directory is a 64-hex sibling under `root` so the user-wide Crew session stays shared.
        for s in [&tab1, &tab2, &tab3] {
            let folder = s.dir.file_name().unwrap().to_str().unwrap();
            assert_eq!(folder.len(), 64);
            assert!(folder.bytes().all(|b| b.is_ascii_hexdigit()));
            assert_eq!(s.dir.parent().unwrap(), root.path());
        }

        // Tab 2 seeds provider & theme from Tab 1 without copying Tab 1's unsent draft!
        let seeded = tab2.load_composer().unwrap();
        assert_eq!(seeded.provider, "cursor");
        assert_eq!(seeded.theme.as_deref(), Some("harbor-night"));
        assert!(seeded.draft.is_empty());

        // Closing Tab 2 makes slot 1 immediately reusable for the next terminal.
        drop(tab2);
        let tab2_reopened = Storage::open_multi_terminal(project.path(), Some(root.path().into())).unwrap();
        assert_eq!(tab2_reopened.slot, 1);
    }
}
