//! The app's identifier began `com.bugthesystem.` until 8 Dec 2026 and begins `com.joydle.` now
//! (release `com.joydle.coldwave`, a worktree's debug build `com.joydle.dev.coldwave.w<hash>`).
//! What the old one kept is carried over at the first start under the new one, before anything
//! reads it: each folder named by the identifier (settings, data, local data, caches, logs, and on
//! macOS the web view's storage) is moved where the new one has none, and the login keychain's
//! entries under the old services are written under the new ones and removed. A file in the new
//! configuration folder marks it done, so every later start costs one look. Nothing is lost when a
//! move fails: the old folder or entry stays, and the next start tries again.

use std::path::{Path, PathBuf};

const OLD_PREFIX: &str = "com.bugthesystem.";
const PREFIX: &str = "com.joydle.";
/// Written in the new configuration folder once the carry-over has run.
const DONE: &str = "carried-over.txt";

/// The identifier the same build had before the rename; `None` for one that is not ours.
fn old_identifier(identifier: &str) -> Option<String> {
    identifier.strip_prefix(PREFIX).map(|rest| format!("{OLD_PREFIX}{rest}"))
}

/// Every place on disk named by an identifier, in one order: as `ide_host::data_dirs` and Tauri
/// put them, and the caches the app keeps by it.
fn places(identifier: &str) -> Vec<PathBuf> {
    use ide_host::data_dirs;
    let mut places: Vec<PathBuf> = [
        data_dirs::config_dir(identifier),
        data_dirs::data_dir(identifier),
        data_dirs::startup_local_data_dir(identifier),
        data_dirs::log_dir(identifier),
    ]
    .into_iter()
    .flatten()
    .collect();
    places.extend(dirs::cache_dir().map(|dir| dir.join(identifier)));
    if cfg!(target_os = "macos") {
        // The web view's storage (local storage, IndexedDB) and its HTTP store, kept by the bundle's id.
        if let Some(library) = dirs::home_dir().map(|home| home.join("Library")) {
            places.push(library.join("WebKit").join(identifier));
            places.push(library.join("HTTPStorages").join(identifier));
        }
    }
    places
}

/// Moves each old place to its new one where the old is there and the new is not; the places
/// moved, as (old, new). Two places that are one folder (macOS keeps config and data together)
/// are moved once.
fn move_places(old: &[PathBuf], new: &[PathBuf]) -> Vec<(PathBuf, PathBuf)> {
    let mut moved = Vec::new();
    for (from, to) in old.iter().zip(new) {
        if from == to || !from.exists() || to.exists() {
            continue;
        }
        if let Some(parent) = to.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match std::fs::rename(from, to) {
            Ok(()) => moved.push((from.clone(), to.clone())),
            // Logging starts after this (its folder is one of these), so the terminal is told.
            Err(error) => eprintln!("carry-over: {} stays where it is: {error}", from.display()),
        }
    }
    moved
}

/// The login keychain as the carry-over uses it, and a stand-in in tests.
pub(crate) trait Keychain {
    /// Every entry whose service is `service` or starts with `service.`: (service, account).
    fn entries(&self, service: &str) -> Vec<(String, String)>;
    fn get(&self, service: &str, account: &str) -> Option<Vec<u8>>;
    fn set(&self, service: &str, account: &str, secret: &[u8]) -> bool;
    fn delete(&self, service: &str, account: &str);
}

/// Writes each entry under the old identifier's services under the new one's, then removes the
/// old: the count carried. An entry the new service has already is left as the new one has it.
fn move_secrets(keychain: &dyn Keychain, old: &str, new: &str) -> usize {
    let mut carried = 0;
    for (service, account) in keychain.entries(old) {
        let renamed = format!("{new}{}", &service[old.len()..]);
        if keychain.get(&renamed, &account).is_none() {
            let Some(secret) = keychain.get(&service, &account) else { continue };
            if !keychain.set(&renamed, &account, &secret) {
                continue;
            }
        }
        keychain.delete(&service, &account);
        carried += 1;
    }
    carried
}

/// Carries over what the build under `identifier` kept before the rename; once.
pub fn run(identifier: &str) {
    let Some(old) = old_identifier(identifier) else { return };
    let Ok(config) = ide_host::data_dirs::config_dir(identifier) else { return };
    if config.join(DONE).exists() {
        return;
    }
    carry(identifier, &old, &places(&old), &places(identifier), &config, keychain().as_deref());
}

fn carry(new: &str, old: &str, from: &[PathBuf], to: &[PathBuf], config: &Path, keychain: Option<&dyn Keychain>) {
    move_places(from, to);
    if let Some(keychain) = keychain {
        move_secrets(keychain, old, new);
    }
    if std::fs::create_dir_all(config).is_ok() {
        let _ = std::fs::write(config.join(DONE), format!("{old}\n"));
    }
}

/// The system's keychain where the app keeps secrets in it (macOS); elsewhere none was written.
#[cfg(target_os = "macos")]
fn keychain() -> Option<Box<dyn Keychain>> {
    Some(Box::new(macos::Login))
}

#[cfg(not(target_os = "macos"))]
fn keychain() -> Option<Box<dyn Keychain>> {
    None
}

#[cfg(target_os = "macos")]
mod macos {
    use security_framework::item::{ItemClass, ItemSearchOptions, Limit};
    use security_framework::passwords;

    pub(super) struct Login;

    impl super::Keychain for Login {
        fn entries(&self, service: &str) -> Vec<(String, String)> {
            // Attributes only, never the data, so listing asks the person nothing.
            let found = ItemSearchOptions::new()
                .class(ItemClass::generic_password())
                .load_attributes(true)
                .limit(Limit::All)
                .search()
                .unwrap_or_default();
            let child = format!("{service}.");
            found
                .iter()
                .filter_map(|item| item.simplify_dict())
                .filter_map(|item| Some((item.get("svce")?.clone(), item.get("acct")?.clone())))
                .filter(|(name, _)| name == service || name.starts_with(&child))
                .collect()
        }
        fn get(&self, service: &str, account: &str) -> Option<Vec<u8>> {
            passwords::get_generic_password(service, account).ok()
        }
        fn set(&self, service: &str, account: &str, secret: &[u8]) -> bool {
            passwords::set_generic_password(service, account, secret).is_ok()
        }
        fn delete(&self, service: &str, account: &str) {
            let _ = passwords::delete_generic_password(service, account);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    #[derive(Default)]
    struct Fake(RefCell<BTreeMap<(String, String), Vec<u8>>>);

    impl Keychain for Fake {
        fn entries(&self, service: &str) -> Vec<(String, String)> {
            let child = format!("{service}.");
            self.0.borrow().keys().filter(|(name, _)| name == service || name.starts_with(&child)).cloned().collect()
        }
        fn get(&self, service: &str, account: &str) -> Option<Vec<u8>> {
            self.0.borrow().get(&(service.into(), account.into())).cloned()
        }
        fn set(&self, service: &str, account: &str, secret: &[u8]) -> bool {
            self.0.borrow_mut().insert((service.into(), account.into()), secret.to_vec());
            true
        }
        fn delete(&self, service: &str, account: &str) {
            self.0.borrow_mut().remove(&(service.into(), account.into()));
        }
    }

    #[test]
    fn the_old_identifier_is_the_same_build_s() {
        assert_eq!(old_identifier("com.joydle.coldwave").as_deref(), Some("com.bugthesystem.coldwave"));
        assert_eq!(
            old_identifier("com.joydle.dev.coldwave.w158e9c5954b7bf64").as_deref(),
            Some("com.bugthesystem.dev.coldwave.w158e9c5954b7bf64")
        );
        assert_eq!(old_identifier("ai.l0ng.openidea"), None);
    }

    #[test]
    fn folders_and_secrets_move_once_and_nothing_is_written_over() {
        let root = tempfile::tempdir().unwrap();
        let (old, new) = ("com.bugthesystem.coldwave", "com.joydle.coldwave");
        let at = |kind: &str, id: &str| root.path().join(kind).join(id);
        // Settings and data under the old id; caches under both (the new one's are kept).
        std::fs::create_dir_all(at("config", old)).unwrap();
        std::fs::write(at("config", old).join("settings.json"), "{\"theme\":\"dark\"}").unwrap();
        std::fs::create_dir_all(at("data", old).join("plugins")).unwrap();
        std::fs::create_dir_all(at("cache", old)).unwrap();
        std::fs::create_dir_all(at("cache", new)).unwrap();
        let from: Vec<PathBuf> = ["config", "data", "cache", "logs"].iter().map(|kind| at(kind, old)).collect();
        let to: Vec<PathBuf> = ["config", "data", "cache", "logs"].iter().map(|kind| at(kind, new)).collect();
        let keychain = Fake::default();
        keychain.set(old, "ssh-1", b"one");
        keychain.set(&format!("{old}.plugin.crew"), "token", b"two");
        keychain.set(&format!("{new}.plugin.crew"), "kept", b"new");
        keychain.set(&format!("{old}.plugin.crew"), "kept", b"old");
        keychain.set("com.bugthesystem.coldwaveother", "x", b"not ours");

        carry(new, old, &from, &to, &at("config", new), Some(&keychain));

        assert_eq!(std::fs::read_to_string(at("config", new).join("settings.json")).unwrap(), "{\"theme\":\"dark\"}");
        assert!(at("data", new).join("plugins").is_dir() && !at("data", old).exists());
        assert!(at("cache", old).exists(), "a place the new id has already is not written over");
        assert!(!at("logs", new).exists(), "nothing made where the old id had nothing");
        assert_eq!(keychain.get(new, "ssh-1").as_deref(), Some(&b"one"[..]));
        assert_eq!(keychain.get(&format!("{new}.plugin.crew"), "token").as_deref(), Some(&b"two"[..]));
        assert_eq!(keychain.get(&format!("{new}.plugin.crew"), "kept").as_deref(), Some(&b"new"[..]));
        assert!(keychain.entries(old).is_empty(), "the old entries are gone");
        assert!(keychain.get("com.bugthesystem.coldwaveother", "x").is_some(), "another service is not ours");
        assert!(at("config", new).join(DONE).is_file());

        // Again: nothing to move, nothing changed.
        carry(new, old, &from, &to, &at("config", new), Some(&keychain));
        assert!(move_places(&from, &to).is_empty());
        assert_eq!(move_secrets(&keychain, old, new), 0);
    }
}
