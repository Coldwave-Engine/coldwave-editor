//! The folder of a process's token and join files: `coldwave-join-PID` in the system temp
//! folder, made for this user alone. It goes when the process ends ([`clear_join_folder`],
//! from the app's exit), and the folders of processes that are gone without it (a crash, a
//! test run, a kill) are cleared the first time a process makes its own. Nothing else in the
//! temp folder is touched: only a folder named `coldwave-join-` and a process number.

use std::path::{Path, PathBuf};
use std::sync::Once;

const PREFIX: &str = "coldwave-join-";

/// This process's folder, made on first use, after the stale ones are cleared.
pub(super) fn token_folder() -> std::io::Result<PathBuf> {
    static SWEPT: Once = Once::new();
    let temp = std::env::temp_dir();
    SWEPT.call_once(|| clear_stale(&temp, std::process::id()));
    let dir = folder_of(&temp, std::process::id());
    std::fs::create_dir_all(&dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(dir)
}

/// The process's own join folder goes, with every file in it: called as the app exits.
pub fn clear_join_folder() {
    clear_own(&std::env::temp_dir(), std::process::id());
}

fn folder_of(temp: &Path, pid: u32) -> PathBuf {
    temp.join(format!("{PREFIX}{pid}"))
}

fn clear_own(temp: &Path, pid: u32) {
    let _ = std::fs::remove_dir_all(folder_of(temp, pid));
}

/// The process number a join folder's name gives, for a name that is exactly `coldwave-join-`
/// and digits.
fn pid_of(name: &str) -> Option<u32> {
    let digits = name.strip_prefix(PREFIX)?;
    (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())).then(|| digits.parse().ok())?
}

/// Removes the join folders in `temp` whose process is gone. A folder (not a link) named for a
/// process, other than `own`; a process number used again keeps its folder until that process
/// is gone too.
fn clear_stale(temp: &Path, own: u32) {
    let Ok(entries) = std::fs::read_dir(temp) else { return };
    for entry in entries.flatten() {
        let Some(pid) = entry.file_name().to_str().and_then(pid_of) else { continue };
        if pid != own && entry.file_type().is_ok_and(|kind| kind.is_dir()) && !ide_core::process::process_alive(pid) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The number of a process that has ended.
    #[cfg(unix)]
    fn gone_pid() -> u32 {
        let mut child = std::process::Command::new("true").spawn().expect("true runs");
        let pid = child.id();
        child.wait().expect("true ends");
        assert!(!ide_core::process::process_alive(pid), "the ended process is gone");
        pid
    }

    #[cfg(unix)]
    #[test]
    fn the_folders_of_gone_processes_are_cleared_and_nothing_else() {
        let temp = tempfile::tempdir().expect("temp");
        let (gone, own, living) = (gone_pid(), std::process::id(), std::os::unix::process::parent_id());
        for pid in [gone, own, living] {
            std::fs::create_dir_all(folder_of(temp.path(), pid).join("own")).expect("folder");
            std::fs::write(folder_of(temp.path(), pid).join("1.token"), "t").expect("token");
        }
        let others = ["coldwave-join-links", "coldwave-join-", "coldwave-join-12x", "coldwave-joined-1", "other"];
        for name in others {
            std::fs::create_dir_all(temp.path().join(name)).expect("other folder");
        }
        let file = format!("{PREFIX}{}", gone_pid());
        std::fs::write(temp.path().join(&file), "a file, not a folder").expect("file");

        clear_stale(temp.path(), own);

        assert!(!folder_of(temp.path(), gone).exists(), "the gone process's folder is cleared");
        assert!(folder_of(temp.path(), own).join("1.token").exists(), "this process's own folder stays");
        assert!(folder_of(temp.path(), living).join("1.token").exists(), "a living process's folder stays");
        for name in others {
            assert!(temp.path().join(name).is_dir(), "{name} is not touched");
        }
        assert!(temp.path().join(&file).is_file(), "a file with the name is not touched");
    }

    #[test]
    fn the_process_own_folder_goes_as_it_ends() {
        let temp = tempfile::tempdir().expect("temp");
        let own = folder_of(temp.path(), 41);
        std::fs::create_dir_all(own.join("own")).expect("folder");
        std::fs::write(own.join("own").join("1-session.json"), "{}").expect("file");
        std::fs::create_dir_all(folder_of(temp.path(), 42)).expect("another");

        clear_own(temp.path(), 41);

        assert!(!own.exists(), "the folder and its files are gone");
        assert!(folder_of(temp.path(), 42).exists(), "another process's folder stays");
    }
}
