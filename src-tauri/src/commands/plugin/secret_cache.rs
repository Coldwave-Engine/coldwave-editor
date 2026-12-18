//! Successful reads stay in process memory. Marker files contain only invalidation nonces.
//! App writes invalidate other worktrees; unmanaged Keychain edits can remain cached until the TTL.
//! A rebuilt ad-hoc-signed binary still needs macOS approval on its first uncached access.
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const MAX_ENTRIES: usize = 256;
static NEXT: AtomicU64 = AtomicU64::new(0);
fn nonce() -> String {
    format!(
        "{}-{}-{}",
        std::process::id(),
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}
struct Cached {
    value: String,
    revision: String,
    read_at: Instant,
}
type Slot = Arc<Mutex<Option<Cached>>>;
pub(super) struct SecretCache {
    entries: Mutex<HashMap<String, Slot>>,
    directory: Option<PathBuf>,
    ttl: Duration,
    markers_healthy: AtomicBool,
}
impl SecretCache {
    pub(super) fn new(directory: Option<PathBuf>, ttl: Duration) -> Self {
        Self { entries: Mutex::new(HashMap::new()), directory, ttl, markers_healthy: AtomicBool::new(true) }
    }
    fn slot(&self, key: &str) -> Option<Slot> {
        let mut entries = self.entries.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(slot) = entries.get(key) {
            return Some(slot.clone());
        }
        if entries.len() >= MAX_ENTRIES {
            return None;
        }
        let slot = Arc::new(Mutex::new(None));
        entries.insert(key.into(), slot.clone());
        Some(slot)
    }
    fn path(&self, key: &str) -> Option<PathBuf> {
        if key.is_empty() || key.len() > 128 || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return None;
        }
        self.directory.as_ref().map(|directory| directory.join(key))
    }
    fn revision(&self, key: &str) -> Option<String> {
        if !self.markers_healthy.load(Ordering::Acquire) {
            return None;
        }
        let path = self.path(key)?;
        let age = match fs::metadata(&path) {
            Err(error) if error.kind() == ErrorKind::NotFound => return Some("absent".into()),
            Ok(metadata) if metadata.len() <= 256 && metadata.is_file() => metadata.modified().ok()?.elapsed().ok()?,
            _ => return None,
        };
        let revision = fs::read_to_string(path).ok()?;
        // A terminated writer must not disable caching forever; any eventual completion changes its nonce.
        let complete = revision.starts_with("ready:") || (revision.starts_with("pending:") && age >= self.ttl);
        (complete && revision.len() > 6).then_some(revision)
    }
    fn mark(&self, key: &str, pending: bool) {
        let written = (|| {
            let path = self.path(key)?;
            let directory = path.parent()?;
            fs::create_dir_all(directory).ok()?;
            let stamp = nonce();
            let temporary = directory.join(format!(".{key}-{stamp}"));
            let result = (|| {
                let mut file = OpenOptions::new().write(true).create_new(true).open(&temporary).ok()?;
                write!(file, "{}:{stamp}", if pending { "pending" } else { "ready" }).ok()?;
                fs::rename(&temporary, path).ok()?;
                Some(())
            })();
            if result.is_none() {
                let _ = fs::remove_file(temporary);
            }
            result
        })();
        if written.is_none() {
            self.markers_healthy.store(false, Ordering::Release);
        }
    }
    pub(super) fn peek_cached(&self, key: &str) -> bool {
        let Some(slot) = self.slot(key) else { return false };
        let cached = slot.lock().unwrap_or_else(|p| p.into_inner());
        let before = self.revision(key);
        cached.as_ref().is_some_and(|value| {
            value.read_at.elapsed() < self.ttl && before.as_deref() == Some(value.revision.as_str())
        })
    }
    pub(super) fn get(&self, key: &str, read: impl FnOnce() -> Option<String>) -> Option<String> {
        let Some(slot) = self.slot(key) else { return read() };
        let mut cached = slot.lock().unwrap_or_else(|p| p.into_inner());
        let before = self.revision(key);
        if let Some(value) = cached.as_ref()
            && value.read_at.elapsed() < self.ttl
            && before.as_deref() == Some(value.revision.as_str())
        {
            return Some(value.value.clone());
        }
        *cached = None;
        let value = read()?;
        // A different process may have edited the key while this read awaited macOS approval.
        if let Some(revision) = before.filter(|before| self.revision(key).as_ref() == Some(before)) {
            *cached = Some(Cached { value: value.clone(), revision, read_at: Instant::now() });
        }
        Some(value)
    }
    pub(super) fn set<T>(&self, key: &str, write: impl FnOnce() -> T) -> T {
        let slot = self.slot(key);
        let mut cached = slot.as_ref().map(|slot| slot.lock().unwrap_or_else(|p| p.into_inner()));
        if let Some(cached) = cached.as_mut() {
            **cached = None;
        }
        self.mark(key, true);
        let result = write();
        // Even a failed OS mutation may have changed its item. The next read revalidates it.
        self.mark(key, false);
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    struct Directory(PathBuf);
    impl Directory {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("coldwave-secret-cache-{}", nonce()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn cache(&self) -> SecretCache {
            SecretCache::new(Some(self.0.clone()), Duration::from_secs(300))
        }
    }
    impl Drop for Directory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn repeated_successful_reads_use_memory_only() {
        let directory = Directory::new();
        let cache = directory.cache();
        let reads = AtomicUsize::new(0);
        for _ in 0..10 {
            assert_eq!(
                cache
                    .get("one", || {
                        reads.fetch_add(1, Ordering::Relaxed);
                        Some("value".into())
                    })
                    .as_deref(),
                Some("value")
            );
        }
        assert_eq!(reads.load(Ordering::Relaxed), 1);
        assert_eq!(fs::read_dir(&directory.0).unwrap().count(), 0);
    }
    #[test]
    fn missing_or_denied_reads_are_never_cached() {
        let directory = Directory::new();
        let cache = directory.cache();
        assert_eq!(cache.get("one", || None), None);
        assert_eq!(cache.get("one", || Some("later".into())).as_deref(), Some("later"));
    }
    #[test]
    fn concurrent_reads_share_one_authorized_os_read() {
        let directory = Directory::new();
        let cache = directory.cache();
        let reads = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    assert_eq!(
                        cache
                            .get("one", || {
                                reads.fetch_add(1, Ordering::Relaxed);
                                std::thread::sleep(Duration::from_millis(5));
                                Some("value".into())
                            })
                            .as_deref(),
                        Some("value")
                    );
                });
            }
        });
        assert_eq!(reads.load(Ordering::Relaxed), 1);
    }
    #[test]
    fn set_and_delete_invalidate_other_process_caches_without_storing_values() {
        let directory = Directory::new();
        let first = directory.cache();
        let second = directory.cache();
        let value = Mutex::new(Some("first-private-value".to_owned()));
        let reads = AtomicUsize::new(0);
        let read = || {
            reads.fetch_add(1, Ordering::Relaxed);
            value.lock().unwrap().clone()
        };
        assert!(first.get("one", read).is_some());
        assert!(second.get("one", read).is_some());
        first.set("one", || *value.lock().unwrap() = Some("second-private-value".into()));
        assert_eq!(first.get("one", read).as_deref(), Some("second-private-value"));
        assert_eq!(second.get("one", read).as_deref(), Some("second-private-value"));
        second.set("one", || *value.lock().unwrap() = None);
        assert_eq!(first.get("one", read), None);
        assert_eq!(second.get("one", read), None);
        assert_eq!(reads.load(Ordering::Relaxed), 6);
        let marker = fs::read_to_string(directory.0.join("one")).unwrap();
        assert!(marker.starts_with("ready:"));
        assert!(!marker.contains("private-value"));
    }
    #[test]
    fn failed_writes_still_invalidate_the_cached_value() {
        let directory = Directory::new();
        let cache = directory.cache();
        assert_eq!(cache.get("one", || Some("old".into())).as_deref(), Some("old"));
        assert!(cache.set("one", || Err::<(), _>("denied")).is_err());
        assert_eq!(cache.get("one", || Some("current".into())).as_deref(), Some("current"));
    }
    #[test]
    fn expiry_revalidates_unmanaged_external_edits() {
        let directory = Directory::new();
        let cache = SecretCache::new(Some(directory.0.clone()), Duration::ZERO);
        assert_eq!(cache.get("one", || Some("old".into())).as_deref(), Some("old"));
        assert_eq!(cache.get("one", || Some("new".into())).as_deref(), Some("new"));
    }
    #[test]
    fn a_read_racing_an_external_write_is_not_reused() {
        let directory = Directory::new();
        let first = directory.cache();
        let second = directory.cache();
        assert_eq!(
            first
                .get("one", || {
                    second.set("one", || ());
                    Some("old".into())
                })
                .as_deref(),
            Some("old")
        );
        assert_eq!(first.get("one", || Some("new".into())).as_deref(), Some("new"));
    }
    #[test]
    fn marker_errors_disable_reuse_and_never_block_credential_operations() {
        let directory = Directory::new();
        let path = directory.0.join("file");
        fs::write(&path, "not-directory").unwrap();
        let cache = SecretCache::new(Some(path), Duration::from_secs(300));
        let reads = AtomicUsize::new(0);
        assert_eq!(cache.set("one", || 7), 7);
        for _ in 0..2 {
            cache.get("one", || {
                reads.fetch_add(1, Ordering::Relaxed);
                Some("value".into())
            });
        }
        assert_eq!(reads.load(Ordering::Relaxed), 2);
    }
    #[test]
    fn service_account_keys_do_not_share_cached_values() {
        let directory = Directory::new();
        let cache = directory.cache();
        assert_eq!(cache.get("one", || Some("first".into())).as_deref(), Some("first"));
        assert_eq!(cache.get("two", || Some("second".into())).as_deref(), Some("second"));
    }
    #[test]
    fn pending_writes_do_not_reuse_or_seed_cache_entries() {
        let directory = Directory::new();
        let cache = directory.cache();
        assert!(cache.get("one", || Some("old".into())).is_some());
        cache.mark("one", true);
        assert_eq!(cache.get("one", || Some("during-write".into())).as_deref(), Some("during-write"));
        cache.mark("one", false);
        assert_eq!(cache.get("one", || Some("final".into())).as_deref(), Some("final"));
    }
    #[test]
    fn interrupted_writer_marker_expires_without_reusing_an_old_secret() {
        let directory = Directory::new();
        let cache = directory.cache();
        assert_eq!(cache.get("one", || Some("old".into())).as_deref(), Some("old"));
        cache.mark("one", true);
        OpenOptions::new().write(true).open(directory.0.join("one")).unwrap().set_modified(UNIX_EPOCH).unwrap();
        assert_eq!(cache.get("one", || Some("current".into())).as_deref(), Some("current"));
        assert_eq!(
            cache.get("one", || panic!("expired marker still permits a freshly authorized cache entry")).as_deref(),
            Some("current")
        );
    }
}
