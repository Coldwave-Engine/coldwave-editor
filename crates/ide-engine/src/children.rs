//! What the engine tool is given and how it is cleaned up after: the environment a child
//! may see, and a record on disk of the children started, so one that outlives a crash of
//! this app is ended at the next launch.
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::process::Command;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};

/// Variables a game server needs: where programs and the home folder are, the language,
/// temporary folders, the display and the graphics drivers' own switches.
const ALLOWED: &[&str] = &[
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "LANGUAGE",
    "TZ",
    "TERM",
    "TMPDIR",
    "TEMP",
    "TMP",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "DBUS_SESSION_BUS_ADDRESS",
    "RUST_BACKTRACE",
    "NO_COLOR",
    // Windows
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "USERPROFILE",
    "USERNAME",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "NUMBER_OF_PROCESSORS",
];
const ALLOWED_PREFIXES: &[&str] = &["LC_", "XDG_", "FROST_", "WGPU_", "VK_", "MESA_", "LIBGL_", "DYLD_", "LD_"];
/// Never passed on, whatever else the name says: a secret has no business in a game.
const SECRET_PARTS: &[&str] = &["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "API_KEY", "APIKEY"];
const SECRET_ENDS: &[&str] = &["_KEY", "_KEYS", "_PAT"];
const SECRET_PREFIXES: &[&str] = &["AWS_", "ANTHROPIC_", "OPENAI_", "GITHUB_", "GH_", "AZURE_", "GOOGLE_", "NPM_"];

/// Whether a child of ours may see the variable `name`.
pub fn env_allowed(name: &str) -> bool {
    let name = name.to_ascii_uppercase();
    let secret = SECRET_PARTS.iter().any(|part| name.contains(part))
        || SECRET_ENDS.iter().any(|end| name.ends_with(end))
        || SECRET_PREFIXES.iter().any(|prefix| name.starts_with(prefix));
    !secret && (ALLOWED.contains(&name.as_str()) || ALLOWED_PREFIXES.iter().any(|prefix| name.starts_with(prefix)))
}

/// The part of `vars` a child may see.
pub fn child_env(vars: impl IntoIterator<Item = (OsString, OsString)>) -> Vec<(OsString, OsString)> {
    vars.into_iter().filter(|(name, _)| name.to_str().is_some_and(env_allowed)).collect()
}

/// Gives `command` this process's environment, less everything a game has no use for.
pub fn limit_env(command: &mut Command) -> &mut Command {
    command.env_clear().envs(child_env(std::env::vars_os()))
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Started {
    pid: u32,
    /// The command line the system reported for the child when it started.
    command: String,
}

/// The children started and not yet ended, kept in a file under the app's data folder.
pub struct Children {
    file: PathBuf,
    lock: Mutex<()>,
}

impl Children {
    pub fn new(file: PathBuf) -> Self {
        Self { file, lock: Mutex::new(()) }
    }

    fn read(&self) -> Vec<Started> {
        std::fs::read(&self.file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    }

    fn write(&self, started: &[Started]) {
        if started.is_empty() {
            let _ = std::fs::remove_file(&self.file);
            return;
        }
        if let Some(folder) = self.file.parent() {
            let _ = std::fs::create_dir_all(folder);
        }
        if let Ok(bytes) = serde_json::to_vec(started) {
            let _ = std::fs::write(&self.file, bytes);
        }
    }

    /// Writes down a child that just started. One whose command line cannot be read is not
    /// recorded: nothing could later tell it from another process with its number.
    pub fn record(&self, pid: u32) {
        let Some(command) = command_line(pid) else { return };
        let _held = self.lock.lock();
        let mut started = self.read();
        started.retain(|s| s.pid != pid);
        started.push(Started { pid, command });
        self.write(&started);
    }

    /// The child ended in the ordinary way.
    pub fn forget(&self, pid: u32) {
        let _held = self.lock.lock();
        let mut started = self.read();
        started.retain(|s| s.pid != pid);
        self.write(&started);
    }

    /// Ends what an earlier run of the app left behind: every recorded child that is still
    /// there under the same number with the same command line. Returns the numbers ended.
    pub fn reap_orphans(&self) -> Vec<u32> {
        let _held = self.lock.lock();
        let ended: Vec<u32> = self
            .read()
            .into_iter()
            .filter(|s| command_line(s.pid).as_deref() == Some(s.command.as_str()))
            .map(|s| s.pid)
            .collect();
        for pid in &ended {
            tracing::info!(pid, "ending a game server left by an earlier run");
            ide_core::process::kill_tree_of(*pid);
            end_one(*pid);
        }
        self.write(&[]);
        ended
    }

    pub fn file(&self) -> &Path {
        &self.file
    }
}

/// How much lower than the editor a run of the tool that nobody watches is set: the game's own
/// test beside the game on screen. On a busy computer the playing game and the editor come first;
/// on an idle one the test takes all the processor has left, as before.
pub(crate) const BEHIND: i32 = 10;

/// Sets `child` (a run of the tool that nobody watches) lower than this process, by [`BEHIND`].
/// Said in the log when it could not be done; the run goes on either way.
pub(crate) fn behind_the_game(child: &std::process::Child) {
    #[cfg(unix)]
    {
        use rustix::process::{Pid, getpriority_process, setpriority_process};
        let Some(pid) = i32::try_from(child.id()).ok().and_then(Pid::from_raw) else { return };
        let own = getpriority_process(None).unwrap_or(0);
        if let Err(why) = setpriority_process(Some(pid), (own + BEHIND).min(20)) {
            tracing::debug!(pid = child.id(), %why, "the run's priority was left as it was");
        }
    }
    #[cfg(not(unix))]
    let _ = child;
}

/// The process itself, for a child that leads no group of its own.
fn end_one(pid: u32) {
    #[cfg(unix)]
    let _ = Command::new("kill").arg("-9").arg(pid.to_string()).output();
    #[cfg(not(unix))]
    let _ = pid;
}

/// The command line of a living process, as the system reports it; `None` when there is no
/// such process or it cannot be read.
pub fn command_line(pid: u32) -> Option<String> {
    let output = if cfg!(windows) {
        let ask = format!("(Get-CimInstance Win32_Process -Filter 'ProcessId={pid}').CommandLine");
        Command::new("powershell").args(["-NoProfile", "-Command", &ask]).output().ok()?
    } else {
        Command::new("ps")
            .args([OsStr::new("-o"), OsStr::new("command="), OsStr::new("-p")])
            .arg(pid.to_string())
            .output()
            .ok()?
    };
    let line = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    (output.status.success() && !line.is_empty()).then_some(line)
}

#[cfg(test)]
mod tests {

    use super::*;

    #[test]
    fn a_child_sees_what_a_game_needs_and_no_planted_secret() {
        let planted = [
            ("PATH", "/usr/bin"),
            ("HOME", "/home/me"),
            ("LC_ALL", "en_US.UTF-8"),
            ("XDG_RUNTIME_DIR", "/run/user/1"),
            ("FROST_LOG", "debug"),
            ("WGPU_BACKEND", "metal"),
            ("GITHUB_TOKEN", "sentinel-1"),
            ("ANTHROPIC_API_KEY", "sentinel-2"),
            ("AWS_SECRET_ACCESS_KEY", "sentinel-3"),
            ("AWS_REGION", "sentinel-4"),
            ("MY_SIGNING_KEY", "sentinel-5"),
            ("FROST_TOKEN", "sentinel-6"),
            ("XDG_PASSWORD_STORE", "sentinel-7"),
            ("SOMETHING_ELSE", "sentinel-8"),
            ("npm_config_token", "sentinel-9"),
        ];
        let kept = child_env(planted.iter().map(|(k, v)| (OsString::from(k), OsString::from(v))));
        let names: Vec<&str> = kept.iter().map(|(k, _)| k.to_str().unwrap()).collect();
        assert_eq!(names, ["PATH", "HOME", "LC_ALL", "XDG_RUNTIME_DIR", "FROST_LOG", "WGPU_BACKEND"]);
        assert!(kept.iter().all(|(_, v)| !v.to_str().unwrap().starts_with("sentinel")));
    }

    #[cfg(unix)]
    #[test]
    fn a_recorded_child_left_behind_is_ended_and_another_process_with_its_number_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let children = Children::new(dir.path().join("engine-children.json"));
        let mut left = ide_core::process::own_group(Command::new("sleep").arg("600")).spawn().unwrap();
        let mut other = Command::new("sleep").arg("601").spawn().unwrap();
        children.record(left.id());
        // A stale line: the number now belongs to a process with another command line.
        let mut lines = children.read();
        lines.push(Started { pid: other.id(), command: "sleep 600".into() });
        children.write(&lines);

        // The next launch reads the same file.
        let next = Children::new(children.file().to_path_buf());
        assert_eq!(next.reap_orphans(), [left.id()]);
        assert!(left.wait().is_ok());
        assert_eq!(other.try_wait().unwrap(), None, "a process that only shares the number lives");
        assert!(!children.file().exists(), "nothing is left recorded");
        other.kill().unwrap();
        other.wait().unwrap();
    }

    #[test]
    fn a_child_that_ended_is_forgotten() {
        let dir = tempfile::tempdir().unwrap();
        let children = Children::new(dir.path().join("engine-children.json"));
        children.record(std::process::id());
        assert_eq!(children.read().len(), 1);
        children.forget(std::process::id());
        assert!(!children.file().exists());
    }
}
