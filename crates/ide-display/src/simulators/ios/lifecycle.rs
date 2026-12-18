use crate::{Authority, IdeError, IdeResult};
use parking_lot::Mutex;
use std::{
    io::{Read, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
struct State {
    child: Mutex<Child>,
    input: Mutex<Option<ChildStdin>>,
    closed: AtomicBool,
    pong: Mutex<Instant>,
}
pub(crate) struct Lease {
    id: uuid::Uuid,
    state: Arc<State>,
}
impl std::fmt::Debug for Lease {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("IosLease").field("id", &self.id).finish()
    }
}
impl PartialEq for Lease {
    fn eq(&self, other: &Self) -> bool {
        self.id == other.id
    }
}
impl Lease {
    pub(super) fn start(mut command: Command, guard: &Authority) -> IdeResult<Arc<Self>> {
        guard()?;
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        ide_core::process::prepare(&mut command);
        ide_core::process::own_group(&mut command);
        let mut child =
            command.spawn().map_err(|_| IdeError::unavailable("Could not start the simulator lifecycle helper."))?;
        let output = child.stdout.take().expect("piped helper stdout");
        let input = child.stdin.take();
        let state = Arc::new(State {
            child: Mutex::new(child),
            input: Mutex::new(input),
            closed: AtomicBool::new(false),
            pong: Mutex::new(Instant::now()),
        });
        let lease = Arc::new(Self { id: uuid::Uuid::new_v4(), state: state.clone() });
        let (sender, receiver) = mpsc::sync_channel(8);
        thread::spawn(move || {
            let mut output = output;
            let mut line = Vec::new();
            let mut byte = [0];
            while output.read_exact(&mut byte).is_ok() {
                if byte[0] == b'\n' {
                    if sender.try_send(std::mem::take(&mut line)).is_err() {
                        break;
                    }
                } else {
                    line.push(byte[0]);
                    if line.len() > 32 {
                        break;
                    }
                }
            }
        });
        // Cleanup is owned before awaiting readiness, including cancelled startup.
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        thread::spawn(move || {
            let mut ready = false;
            while !state.closed.load(Ordering::SeqCst) {
                match receiver.recv_timeout(Duration::from_millis(100)) {
                    Ok(line) if !ready && line == b"READY 1" => {
                        ready = true;
                        let _ = ready_tx.try_send(());
                    }
                    Ok(line) if ready && line == b"PONG" => *state.pong.lock() = Instant::now(),
                    Ok(_) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
                if state.pong.lock().elapsed() > Duration::from_secs(2) {
                    break;
                }
                if !matches!(state.child.lock().try_wait(), Ok(None)) {
                    break;
                }
                if ready && state.input.lock().as_mut().is_none_or(|input| input.write_all(b"p").is_err()) {
                    break;
                }
                thread::sleep(Duration::from_millis(100));
            }
            state.closed.store(true, Ordering::SeqCst);
            state.input.lock().take();
            let deadline = Instant::now() + Duration::from_millis(500);
            loop {
                if !matches!(state.child.lock().try_wait(), Ok(None)) {
                    break;
                }
                if Instant::now() >= deadline {
                    ide_core::process::kill_tree(&mut state.child.lock());
                    break;
                }
                thread::sleep(Duration::from_millis(10));
            }
        });
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            guard()?;
            if ready_rx.try_recv().is_ok() {
                lease.check()?;
                return Ok(lease);
            }
            if lease.state.closed.load(Ordering::SeqCst) || Instant::now() >= deadline {
                return Err(IdeError::unavailable("The simulator lifecycle helper did not become ready."));
            }
            thread::sleep(Duration::from_millis(10));
        }
    }
    pub(crate) fn check(&self) -> IdeResult<()> {
        if self.state.closed.load(Ordering::SeqCst)
            || self.state.pong.lock().elapsed() > Duration::from_secs(2)
            || !matches!(self.state.child.lock().try_wait(), Ok(None))
        {
            self.close();
            return Err(IdeError::cancelled());
        }
        Ok(())
    }
    pub(crate) fn close(&self) {
        self.state.closed.store(true, Ordering::SeqCst);
        self.state.input.lock().take();
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        self.close();
    }
}
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    fn start(script: &str) -> IdeResult<Arc<Lease>> {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", script]);
        {
            let guard: Authority = Arc::new(|| Ok(()));
            Lease::start(cmd, &guard)
        }
    }
    #[test]
    fn close_invalidates_every_clone_and_reaps_helper() {
        let lease = start("printf 'READY 1\\n'; cat >/dev/null").unwrap();
        let duplicate = lease.clone();
        lease.close();
        assert!(duplicate.check().is_err());
        let deadline = Instant::now() + Duration::from_secs(2);
        while matches!(lease.state.child.lock().try_wait(), Ok(None)) {
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(10));
        }
    }
    #[test]
    fn exited_helper_never_revalidates() {
        let lease = start("printf 'READY 1\\n'; sleep 0.1").unwrap();
        thread::sleep(Duration::from_millis(200));
        assert!(lease.check().is_err());
        assert!(lease.check().is_err());
    }
    #[test]
    fn malformed_handshake_fails_closed() {
        assert!(start("printf 'WRONG\\n'").is_err());
    }
}
