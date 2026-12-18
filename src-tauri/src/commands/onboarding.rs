//! Host-level environment & SDK probe for the pre-launch Coldwave Setup installer.
//!
//! Runs before any project is opened (`trust = always`), executing bounded non-blocking
//! checks in parallel so Step 4 ("CLI & SDKs") settles immediately and never hangs on
//! "Checking…" when `xcrun` or the Android SDK are absent or unconfigured.

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const CMD_TIMEOUT: Duration = Duration::from_millis(2500);
pub const COLDWAVE_RESET_SETUP_ENV: &str = "COLDWAVE_RESET_SETUP";

static RESET_CONSUMED: AtomicBool = AtomicBool::new(false);

fn parse_reset_flag(raw: Option<&str>) -> bool {
    matches!(raw.map(str::trim).map(str::to_ascii_lowercase).as_deref(), Some("1" | "true" | "yes" | "on"))
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingEnvironmentProbe {
    pub cli_installed: bool,
    pub cli_path: Option<String>,
    pub git_ready: bool,
    pub glab_ready: bool,
    pub gh_ready: bool,
    pub agent_clis: Vec<String>,
    pub xcode_app_ready: bool,
    pub ios_simulators: u32,
    pub ios_issue: Option<String>,
    pub android_sdk_ready: bool,
    pub android_adb_ready: bool,
    pub android_avds: u32,
    pub android_issue: Option<String>,
}

fn search_dirs(home: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(h) = home {
        dirs.push(h.join(".local/bin"));
        dirs.push(h.join(".cargo/bin"));
    }
    for extra in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
        dirs.push(PathBuf::from(extra));
    }
    if let Some(path_os) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_os) {
            if !dir.as_os_str().is_empty() && !dirs.contains(&dir) {
                dirs.push(dir);
            }
        }
    }
    dirs
}

fn find_executable(name: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    for dir in dirs {
        let candidate = dir.join(name);
        if candidate.is_file() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if candidate.metadata().map(|m| m.permissions().mode() & 0o111 != 0).unwrap_or(false) {
                    return Some(candidate);
                }
            }
            #[cfg(not(unix))]
            {
                return Some(candidate);
            }
        }
    }
    None
}

fn run_bounded(program: &Path, args: &[&str]) -> Option<(bool, Vec<u8>)> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let stdout = child.stdout.take();
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        if let Some(mut pipe) = stdout {
            let _ = std::io::Read::read_to_end(&mut pipe, &mut out);
        }
        out
    });
    let deadline = Instant::now() + CMD_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let out = reader.join().unwrap_or_default();
                return Some((status.success(), out));
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = reader.join();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return None;
            }
        }
    }
}

fn probe_ios() -> (bool, u32, Option<String>) {
    if !cfg!(target_os = "macos") {
        return (false, 0, Some("iOS Simulators require macOS with Xcode.".into()));
    }
    let xcode_select = Path::new("/usr/bin/xcode-select");
    let dev_dir = run_bounded(xcode_select, &["-p"])
        .filter(|(ok, _)| *ok)
        .map(|(_, out)| String::from_utf8_lossy(&out).trim().to_owned())
        .unwrap_or_default();

    let xcode_app_exists = Path::new("/Applications/Xcode.app").exists();
    if dev_dir.is_empty() || dev_dir.contains("CommandLineTools") {
        let msg = if xcode_app_exists {
            "Active developer directory points to CommandLineTools instead of Xcode.app."
        } else {
            "Xcode.app is not installed (only Command Line Tools detected)."
        };
        return (false, 0, Some(msg.into()));
    }

    let xcrun = Path::new("/usr/bin/xcrun");
    let Some((ok, stdout)) = run_bounded(xcrun, &["simctl", "list", "devices", "available", "--json"]) else {
        return (
            true,
            0,
            Some(
                "`xcrun simctl` did not respond (accept the Xcode license with `sudo xcodebuild -license accept`)."
                    .into(),
            ),
        );
    };
    if !ok {
        return (
            true,
            0,
            Some("`xcrun simctl` failed — open Xcode once to finish installing required components.".into()),
        );
    }

    let count = serde_json::from_slice::<serde_json::Value>(&stdout)
        .ok()
        .and_then(|v| v.get("devices")?.as_object().cloned())
        .map(|groups| {
            groups
                .values()
                .filter_map(|arr| arr.as_array())
                .flatten()
                .filter(|d| d.get("isAvailable").and_then(|b| b.as_bool()) == Some(true))
                .count() as u32
        })
        .unwrap_or(0);

    if count == 0 {
        return (true, 0, Some("Xcode is installed, but 0 iOS Simulator runtimes are downloaded.".into()));
    }
    (true, count, None)
}

fn probe_android(home: Option<&Path>, dirs: &[PathBuf]) -> (bool, bool, u32, Option<String>) {
    let sdk_root = std::env::var_os("ANDROID_HOME")
        .or_else(|| std::env::var_os("ANDROID_SDK_ROOT"))
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(|| {
            let h = home?;
            if cfg!(target_os = "macos") {
                Some(h.join("Library/Android/sdk")).filter(|p| p.is_dir())
            } else {
                Some(h.join("Android/Sdk")).filter(|p| p.is_dir())
            }
        });

    let adb_bin = sdk_root
        .as_ref()
        .map(|sdk| sdk.join("platform-tools/adb"))
        .filter(|p| p.is_file())
        .or_else(|| find_executable("adb", dirs));

    let emulator_bin = sdk_root
        .as_ref()
        .map(|sdk| sdk.join("emulator/emulator"))
        .filter(|p| p.is_file())
        .or_else(|| find_executable("emulator", dirs));

    let sdk_ready = sdk_root.is_some();
    let adb_ready = adb_bin.is_some();

    if !sdk_ready && !adb_ready {
        return (
            false,
            false,
            0,
            Some("Android SDK & `adb` not found (`~/Library/Android/sdk` or `$ANDROID_HOME`).".into()),
        );
    }

    let avds = emulator_bin
        .as_deref()
        .and_then(|emu| run_bounded(emu, &["-list-avds"]))
        .filter(|(ok, _)| *ok)
        .map(|(_, out)| {
            String::from_utf8_lossy(&out)
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty() && !line.starts_with("INFO") && !line.starts_with("WARNING"))
                .count() as u32
        })
        .unwrap_or(0);

    let issue = if !adb_ready {
        Some("Android SDK folder exists, but `platform-tools/adb` is missing.".into())
    } else if emulator_bin.is_none() {
        Some("`adb` is ready, but Android `emulator` binary is not installed.".into())
    } else if avds == 0 {
        Some("Android SDK & `adb` ready, but 0 Android Virtual Devices (AVDs) are created.".into())
    } else {
        None
    };

    (sdk_ready, adb_ready, avds, issue)
}

fn probe_sync() -> OnboardingEnvironmentProbe {
    let home = dirs::home_dir();
    let dirs = search_dirs(home.as_deref());

    let cli_candidate = find_executable("coldwave", &dirs);
    let cli_installed = cli_candidate.is_some();
    let cli_path = cli_candidate.map(|p| p.to_string_lossy().into_owned());

    let git_ready = find_executable("git", &dirs).is_some();
    let glab_ready = find_executable("glab", &dirs).is_some();
    let gh_ready = find_executable("gh", &dirs).is_some();

    let mut agent_clis = Vec::new();
    for (label, bins, app_fallback) in [
        ("cursor", &["cursor-agent", "cursor"][..], Some("/Applications/Cursor.app/Contents/Resources/app/bin/cursor")),
        ("codex", &["codex"][..], Some("/Applications/Codex.app/Contents/Resources/codex")),
        ("opencode", &["opencode"][..], None),
        ("gemini", &["gemini"][..], None),
        ("pi", &["pi"][..], None),
    ] {
        let found = bins.iter().any(|bin| find_executable(bin, &dirs).is_some())
            || app_fallback.is_some_and(|p| Path::new(p).is_file());
        if found {
            agent_clis.push(label.to_owned());
        }
    }

    let (ios_res, android_res) = std::thread::scope(|s| {
        let ios_handle = s.spawn(probe_ios);
        let home_ref = home.as_deref();
        let dirs_ref = &dirs;
        let android_handle = s.spawn(move || probe_android(home_ref, dirs_ref));
        (
            ios_handle.join().unwrap_or((false, 0, Some("iOS Simulator check failed.".into()))),
            android_handle.join().unwrap_or((false, false, 0, Some("Android SDK check failed.".into()))),
        )
    });

    OnboardingEnvironmentProbe {
        cli_installed,
        cli_path,
        git_ready,
        glab_ready,
        gh_ready,
        agent_clis,
        xcode_app_ready: ios_res.0,
        ios_simulators: ios_res.1,
        ios_issue: ios_res.2,
        android_sdk_ready: android_res.0,
        android_adb_ready: android_res.1,
        android_avds: android_res.2,
        android_issue: android_res.3,
    }
}

#[ide_command::desktop_command(trust = always)]
#[tauri::command]
#[specta::specta]
pub async fn onboarding_probe_environment() -> IdeResult<OnboardingEnvironmentProbe> {
    tauri::async_runtime::spawn_blocking(probe_sync).await.map_err(|e| IdeError::internal(e.to_string()))
}

/// Consumes `COLDWAVE_RESET_SETUP=1` once per process so developers and release QA can
/// force-reopen the one-time pre-launch Coldwave Setup wizard (`COLDWAVE_RESET_SETUP=1 pnpm dev:app`
/// or `COLDWAVE_RESET_SETUP=1 /Applications/Coldwave.app/Contents/MacOS/Coldwave`) without
/// manually wiping WebKit storage, and without re-triggering on subsequent HMR reloads.
#[ide_command::desktop_command(trust = always)]
#[tauri::command]
#[specta::specta]
pub fn onboarding_consume_reset() -> bool {
    if !parse_reset_flag(std::env::var(COLDWAVE_RESET_SETUP_ENV).ok().as_deref()) {
        return false;
    }
    !RESET_CONSUMED.swap(true, Ordering::SeqCst)
}

ide_command::desktop_domain!(onboarding_probe_environment, onboarding_consume_reset);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_reset_flag_accepts_truthy_values_and_rejects_others() {
        assert!(parse_reset_flag(Some("1")));
        assert!(parse_reset_flag(Some("true")));
        assert!(parse_reset_flag(Some(" TRUE ")));
        assert!(parse_reset_flag(Some("yes")));
        assert!(parse_reset_flag(Some("on")));
        assert!(!parse_reset_flag(Some("0")));
        assert!(!parse_reset_flag(Some("false")));
        assert!(!parse_reset_flag(Some("")));
        assert!(!parse_reset_flag(None));
    }

    #[cfg(unix)]
    #[test]
    fn run_bounded_drains_large_stdout_above_pipe_buffer_without_deadlocking() {
        let (ok, out) =
            run_bounded(Path::new("/bin/sh"), &["-c", "dd if=/dev/zero bs=1024 count=160 2>/dev/null | tr '\\0' 'x'"])
                .expect("large stdout command should complete before deadline");
        assert!(ok);
        assert_eq!(out.len(), 160 * 1024);
    }

    #[test]
    fn probe_sync_completes_quickly_and_returns_structured_fields() {
        let started = Instant::now();
        let res = probe_sync();
        assert!(started.elapsed() < Duration::from_secs(6));
        if res.ios_simulators > 0 {
            assert!(res.xcode_app_ready);
            assert!(res.ios_issue.is_none());
        }
    }
}
