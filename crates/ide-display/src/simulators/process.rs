use crate::{Authority, IdeError, IdeResult};
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

const LIMIT: usize = 4 * 1024 * 1024;
pub(super) fn run(executable: &Path, args: &[String], guard: &Authority) -> IdeResult<Vec<u8>> {
    guard()?;
    let mut command = Command::new(executable);
    command.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    ide_core::process::prepare(&mut command);
    ide_core::process::own_group(&mut command);
    let mut child = command.spawn().map_err(|_| IdeError::unavailable("The simulator tool could not start."))?;
    let stdout = child.stdout.take().ok_or_else(|| IdeError::internal("Missing simulator output pipe"))?;
    let stderr = child.stderr.take().ok_or_else(|| IdeError::internal("Missing simulator error pipe"))?;
    let overflow = Arc::new(AtomicBool::new(false));
    let exceeded = overflow.clone();
    let out_done = Arc::new(AtomicBool::new(false));
    let err_done = Arc::new(AtomicBool::new(false));
    let output_done = out_done.clone();
    let error_done = err_done.clone();
    let out = thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout.take((LIMIT + 1) as u64).read_to_end(&mut bytes);
        if bytes.len() > LIMIT {
            exceeded.store(true, Ordering::SeqCst);
        }
        output_done.store(true, Ordering::SeqCst);
        result.map(|_| bytes)
    });
    let err = thread::spawn(move || {
        // Drain errors without retaining typed text or tool command lines.
        let mut sink = std::io::sink();
        let result = std::io::copy(&mut stderr.take(16 * 1024), &mut sink);
        error_done.store(true, Ordering::SeqCst);
        result
    });
    let deadline = Instant::now() + Duration::from_secs(5);
    let status = loop {
        if let Err(error) = guard() {
            break Err(error);
        }
        if overflow.load(Ordering::SeqCst) {
            break Err(IdeError::unavailable("The simulator frame exceeded the capture limit."));
        }
        if Instant::now() >= deadline {
            break Err(IdeError::unavailable("The simulator tool timed out. Reconnect the selected device."));
        }
        // Do not reap the leader while a descendant can still hold its output pipe.
        if !out_done.load(Ordering::SeqCst) || !err_done.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_millis(10));
            continue;
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                break if status.success() {
                    Ok(())
                } else {
                    Err(IdeError::unavailable(
                        "The selected simulator command failed. Check that it is still running and authorized.",
                    ))
                };
            }
            Ok(None) => thread::sleep(Duration::from_millis(10)),
            Err(_) => break Err(IdeError::unavailable("The simulator process could not be observed.")),
        }
    };
    if status.is_err() {
        ide_core::process::kill_tree(&mut child);
    }
    let bytes = out
        .join()
        .map_err(|_| IdeError::internal("Simulator output reader stopped"))?
        .map_err(|_| IdeError::unavailable("Could not read the simulator frame."))?;
    let _ = err.join();
    status?;
    guard()?;
    if bytes.len() > LIMIT {
        return Err(IdeError::unavailable("The simulator frame exceeded the capture limit."));
    }
    Ok(bytes)
}
pub(super) fn text(executable: &Path, args: &[String], guard: &Authority) -> IdeResult<String> {
    String::from_utf8(run(executable, args, guard)?)
        .map_err(|_| IdeError::unavailable("The simulator returned invalid text."))
}
pub(super) fn args(values: &[&str]) -> Vec<String> {
    values.iter().map(|v| (*v).to_owned()).collect()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[test]
    fn cancellation_kills_and_reaps_the_owned_child() {
        let start = Instant::now();
        let guard: Authority =
            Arc::new(
                move || if start.elapsed() > Duration::from_millis(80) { Err(IdeError::cancelled()) } else { Ok(()) },
            );
        let result = run(Path::new("/bin/sh"), &args(&["-c", "sleep 20"]), &guard);
        assert!(result.is_err());
        assert!(start.elapsed() < Duration::from_secs(2));
    }
    #[test]
    fn bounded_output_failure_does_not_hang() {
        let start = Instant::now();
        let guard: Authority = Arc::new(|| Ok(()));
        assert!(run(Path::new("/bin/sh"), &args(&["-c", "yes x"]), &guard).is_err());
        assert!(start.elapsed() < Duration::from_secs(2));
    }
    #[test]
    fn completed_output_and_nonzero_status_are_distinct() {
        let guard: Authority = Arc::new(|| Ok(()));
        assert_eq!(run(Path::new("/bin/sh"), &args(&["-c", "printf synthetic"]), &guard).unwrap(), b"synthetic");
        assert!(
            run(Path::new("/bin/sh"), &args(&["-c", "printf secret >&2; exit 7"]), &guard)
                .unwrap_err()
                .to_string()
                .contains("command failed")
        );
    }
}

#[cfg(all(test, unix))]
mod capture_cancellation_tests {
    use super::*;
    use crate::*;
    struct CaptureChild {
        target: Target,
        pid_file: std::path::PathBuf,
    }
    impl Platform for CaptureChild {
        fn permissions(&self) -> DisplayPermissions {
            DisplayPermissions { supported: true, capture: true, input: true }
        }
        fn request(&self, _: DisplayPermission) -> IdeResult<DisplayPermissions> {
            Ok(self.permissions())
        }
        fn windows(&self) -> IdeResult<Vec<Target>> {
            Ok(vec![self.target.clone()])
        }
        fn open_simulator(&self, _: &str, authority: &Authority) -> IdeResult<Target> {
            authority()?;
            Ok(self.target.clone())
        }
        fn capture(&self, _: &Target, authority: &Authority) -> IdeResult<Captured> {
            let file = format!("'{}'", self.pid_file.to_string_lossy().replace('\'', "'\\''"));
            let command = format!("printf '%s' $$ > {file}; exec sleep 20");
            run(Path::new("/bin/sh"), &args(&["-c", &command]), authority)?;
            Err(IdeError::internal("The cancelled capture child unexpectedly completed"))
        }
        fn input(&self, _: &Target, _: &DisplayInput, _: &Authority) -> IdeResult<()> {
            panic!("Capture tests must never send input")
        }
    }
    struct Scratch(std::path::PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn setup(mobile: bool) -> (Scratch, Arc<DisplayService>, DisplaySession, std::path::PathBuf) {
        let dir = Scratch(std::env::temp_dir().join(format!("display-capture-cancel-{}", uuid::Uuid::new_v4())));
        std::fs::create_dir(&dir.0).unwrap();
        let pid_file = dir.0.join("child.pid");
        let target = Target {
            window: DisplayWindow {
                id: 7,
                app: "Synthetic".into(),
                title: "Capture cancellation".into(),
                width: 1,
                height: 1,
            },
            pid: 42,
            process_started: 1.0,
            bounds: [0.0, 0.0, 1.0, 1.0],
            orientation: None,
            simulator: mobile.then(|| crate::simulators::Identity::Android {
                serial: "emulator-5580".into(),
                transport: "7".into(),
                boot: "synthetic".into(),
            }),
        };
        let service =
            Arc::new(DisplayService::with_platform(Arc::new(CaptureChild { target, pid_file: pid_file.clone() })));
        let session = if mobile {
            service.open_simulator("main".into(), "synthetic", Arc::new(|| Ok(()))).unwrap()
        } else {
            service.open("main".into(), 7, Arc::new(|| Ok(()))).unwrap()
        };
        service.begin_stream("main", &session.id).unwrap();
        (dir, service, session, pid_file)
    }
    fn pid(path: &Path) -> Option<u32> {
        std::fs::read_to_string(path).ok()?.parse().ok()
    }
    #[test]
    fn request_only_cancellation_reaches_native_and_simulator_capture_children() {
        for mobile in [false, true] {
            let (_dir, service, session, pid_file) = setup(mobile);
            let started = Instant::now();
            let observed = pid_file.clone();
            let authority: Authority =
                Arc::new(move || if pid(&observed).is_some() { Err(IdeError::cancelled()) } else { Ok(()) });
            let result = service.frame_with_authority("main", &session.id, authority);
            assert!(result.is_err());
            assert!(started.elapsed() < Duration::from_secs(1));
            let child = pid(&pid_file).expect("Capture child started before request cancellation");
            assert!(!ide_core::process::process_alive(child), "Owned capture child must be killed and reaped");
            assert!(
                service.validate("main", &session.id).is_ok(),
                "Request-only cancellation must not impersonate project revocation"
            );
            assert!(
                service.frame_ready("main", &session.id).unwrap(),
                "Cancelled capture must publish no pending frame"
            );
            service.close("main", &session.id);
            assert_eq!(service.count(), 0);
        }
    }
    #[test]
    fn cancelled_capture_does_not_wait_for_another_capture_lane() {
        let (_dir, service, session, pid_file) = setup(true);
        let first_cancelled = Arc::new(AtomicBool::new(false));
        let cancelled = first_cancelled.clone();
        let first_service = service.clone();
        let id = session.id.clone();
        let first = thread::spawn(move || {
            first_service.frame_with_authority(
                "main",
                &id,
                Arc::new(move || if cancelled.load(Ordering::SeqCst) { Err(IdeError::cancelled()) } else { Ok(()) }),
            )
        });
        let deadline = Instant::now() + Duration::from_secs(2);
        while pid(&pid_file).is_none() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        assert!(pid(&pid_file).is_some(), "First capture must occupy the lane");
        let started = Instant::now();
        let queued =
            service.frame_with_authority(
                "main",
                &session.id,
                Arc::new(move || {
                    if started.elapsed() >= Duration::from_millis(40) { Err(IdeError::cancelled()) } else { Ok(()) }
                }),
            );
        let elapsed = started.elapsed();
        first_cancelled.store(true, Ordering::SeqCst);
        assert!(first.join().unwrap().is_err());
        assert!(queued.is_err());
        assert!(elapsed < Duration::from_millis(500), "Cancellation should not wait behind the running provider");
        assert!(!ide_core::process::process_alive(pid(&pid_file).unwrap()));
        service.close("main", &session.id);
        assert_eq!(service.count(), 0);
    }
}
