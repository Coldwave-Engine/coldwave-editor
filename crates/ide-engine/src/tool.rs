//! A run of the engine tool that is not the served game: an export, or the game in the
//! engine's own window. Every line the tool prints is handed on as it comes, and the run
//! can be ended from another thread with everything it started.
use std::io::{BufRead, BufReader, Read};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::RecvTimeoutError;
use std::time::Duration;

use ide_core::{IdeError, IdeResult};
use parking_lot::Mutex;

use crate::children::Children;
use crate::types::{EngineRunEnd, EngineToolNote};

/// How often a stopped run that has not ended is ended again.
const AGAIN: Duration = Duration::from_millis(100);

/// The handle on one run. It outlives the run: stopping one that has ended does nothing.
#[derive(Default)]
pub struct ToolRun {
    /// The tool's process while it has not been waited for. Stopping holds this lock, so
    /// the number it signals is never one the system has given to another process.
    pid: Mutex<Option<u32>>,
    stopped: AtomicBool,
}

impl ToolRun {
    /// Ends the tool and what it started. One asked to stop before it started does not start.
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        if let Some(pid) = *self.pid.lock() {
            ide_core::process::kill_tree_of(pid);
        }
    }

    /// Whether [`Self::stop`] was called: an end that follows it is not the tool's own.
    pub fn was_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }
}

/// How a run ended: the tool's exit status, when it ended by itself with one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Ended {
    pub code: Option<i32>,
}

impl Ended {
    pub fn ok(self) -> bool {
        self.code == Some(0)
    }

    /// How the run ended, for the window: with the first error the tool printed on the
    /// way (`frost VERB: …`), read from `lines`.
    pub fn end(self, run: &ToolRun, lines: &[String], verb: &str) -> EngineRunEnd {
        let refusal = (!self.ok())
            .then(|| lines.iter().filter_map(|line| note(line, verb)).find(|(warning, _)| !warning).map(|(_, n)| n))
            .flatten();
        EngineRunEnd { code: self.code, stopped: run.was_stopped(), refusal }
    }
}

/// An error or a warning of `frost VERB` in one of its lines: `frost export: E0517: …`,
/// `frost export: warning: W0452: …`. The first of the pair is whether it is a warning.
pub fn note(line: &str, verb: &str) -> Option<(bool, EngineToolNote)> {
    let rest = line.strip_prefix("frost ")?.strip_prefix(verb)?.strip_prefix(": ")?;
    let (warning, rest) = match rest.strip_prefix("warning: ") {
        Some(rest) => (true, rest),
        None => (false, rest),
    };
    let coded = rest.split_once(": ").filter(|(code, _)| {
        code.len() == 5 && code.starts_with(['E', 'W']) && code[1..].chars().all(|c| c.is_ascii_digit())
    });
    let note = match coded {
        Some((code, message)) => EngineToolNote { code: Some(code.to_owned()), message: message.to_owned() },
        None => EngineToolNote { code: None, message: rest.to_owned() },
    };
    Some((warning, note))
}

/// Runs `command` to its end. Each line it prints, on either stream, goes to `on_line` in
/// the order it arrived. The child leads its own group and is written down in `children`
/// while it lives, so a crash of this app leaves a record to end it by.
pub fn run_lines(
    command: &mut Command,
    children: Option<&Arc<Children>>,
    run: &ToolRun,
    mut on_line: impl FnMut(String),
) -> IdeResult<Ended> {
    ide_core::process::own_group(command).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = {
        // Under the lock, so a stop asked meanwhile either prevents the start or finds the process.
        let mut pid = run.pid.lock();
        if run.was_stopped() {
            return Ok(Ended { code: None });
        }
        let child = command.spawn().map_err(|e| {
            IdeError::unavailable(format!(
                "Cannot start the engine tool {}: {e}",
                command.get_program().to_string_lossy()
            ))
        })?;
        *pid = Some(child.id());
        child
    };
    let id = child.id();
    if let Some(children) = children {
        children.record(id);
    }
    let (send, lines) = std::sync::mpsc::channel::<String>();
    let mut readers = Vec::new();
    let streams: [Option<Box<dyn Read + Send>>; 2] = [
        child.stdout.take().map(|pipe| Box::new(pipe) as Box<dyn Read + Send>),
        child.stderr.take().map(|pipe| Box::new(pipe) as Box<dyn Read + Send>),
    ];
    for stream in streams.into_iter().flatten() {
        let send = send.clone();
        readers.push(std::thread::spawn(move || {
            let mut reader = BufReader::new(stream);
            let mut bytes = Vec::new();
            while let Ok(1..) = reader.read_until(b'\n', &mut bytes) {
                let line = String::from_utf8_lossy(&bytes);
                let _ = send.send(line.trim_end_matches(['\n', '\r']).to_owned());
                bytes.clear();
            }
        }));
    }
    drop(send);
    loop {
        match lines.recv_timeout(AGAIN) {
            Ok(line) => on_line(line),
            // A process the tool was starting just as the group was signalled can miss the
            // signal and hold the streams open: a stopped run signals its group again until
            // they close. The tool is not reaped yet, so its number is still its own.
            Err(RecvTimeoutError::Timeout) => {
                if run.was_stopped() {
                    ide_core::process::kill_tree_of(id);
                }
            }
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
    for reader in readers {
        let _ = reader.join();
    }
    // Both streams are closed: the tool has ended, or was ended. From here its number may
    // be given away, so nobody signals it any more.
    let status = {
        let mut pid = run.pid.lock();
        *pid = None;
        child.wait()
    };
    if let Some(children) = children {
        children.forget(id);
    }
    Ok(Ended { code: status.ok().and_then(|status| status.code()) })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn shell(script: &str) -> Command {
        let mut command = Command::new("sh");
        command.arg("-c").arg(script);
        command
    }

    #[test]
    fn every_line_of_both_streams_is_handed_on_and_the_status_is_the_tools() {
        let mut said = Vec::new();
        let run = ToolRun::default();
        let ended = run_lines(&mut shell("echo one; echo two 1>&2; printf 'no end'; exit 3"), None, &run, |line| {
            said.push(line)
        })
        .unwrap();
        said.sort();
        assert_eq!(said, ["no end", "one", "two"]);
        assert_eq!(ended, Ended { code: Some(3) });
        assert!(!ended.ok() && !run.was_stopped());
    }

    #[test]
    fn a_run_is_recorded_while_it_lives_and_forgotten_when_it_ends() {
        let dir = tempfile::tempdir().unwrap();
        let children = Arc::new(Children::new(dir.path().join("engine-children.json")));
        let seen = children.clone();
        let mut recorded = false;
        let ended = run_lines(&mut shell("echo started; sleep 0.3"), Some(&children), &ToolRun::default(), |_| {
            // The first line comes while the tool is still there.
            for _ in 0..50 {
                recorded = recorded || seen.file().exists();
                if recorded {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        })
        .unwrap();
        assert!(ended.ok() && recorded);
        assert!(!children.file().exists(), "nothing is left recorded");
    }

    #[test]
    fn stopping_ends_the_tool_and_what_it_started() {
        let run = Arc::new(ToolRun::default());
        let stopper = run.clone();
        let started = std::time::Instant::now();
        // The tool starts another process that would hold the streams open for ten minutes.
        let ended = run_lines(&mut shell("echo going; sleep 600 & wait"), None, &run, |line| {
            assert_eq!(line, "going");
            let stopper = stopper.clone();
            std::thread::spawn(move || stopper.stop());
        })
        .unwrap();
        assert!(started.elapsed() < std::time::Duration::from_secs(20), "the run did not end when stopped");
        assert_eq!(ended.code, None);
        assert!(run.was_stopped());
    }

    #[test]
    fn a_run_stopped_before_it_started_does_not_start() {
        let dir = tempfile::tempdir().unwrap();
        let mark = dir.path().join("ran");
        let run = ToolRun::default();
        run.stop();
        let ended = run_lines(&mut shell(&format!("touch '{}'", mark.display())), None, &run, |_| {}).unwrap();
        assert_eq!(ended.code, None);
        assert!(!mark.exists());
    }

    #[test]
    fn the_tools_errors_and_warnings_are_read_with_their_codes() {
        let (warning, found) = note("frost export: warning: W0452: the game saves", "export").unwrap();
        assert!(warning);
        assert_eq!(found, EngineToolNote { code: Some("W0452".into()), message: "the game saves".into() });
        let (warning, found) = note("frost dev: E0517: this `frost` was built: elsewhere", "dev").unwrap();
        assert!(!warning);
        assert_eq!(found.code.as_deref(), Some("E0517"));
        assert_eq!(found.message, "this `frost` was built: elsewhere");
        assert_eq!(note("frost dev: no game here", "dev").unwrap().1.code, None);
        assert_eq!(note("frost export: E0517: another command's", "dev"), None);
        assert_eq!(note("exported pong to out", "export"), None);
        // A run that ended well has no refusal, whatever it warned of.
        let lines = ["frost test: warning: W0101: odd".to_owned(), "frost test: E0501: wrong".to_owned()];
        let run = ToolRun::default();
        assert_eq!(Ended { code: Some(0) }.end(&run, &lines, "test").refusal, None);
        let failed = Ended { code: Some(2) }.end(&run, &lines, "test");
        assert_eq!(failed.refusal.unwrap().code.as_deref(), Some("E0501"));
        assert!(!failed.stopped);
    }

    #[test]
    fn a_tool_that_is_not_there_is_an_error_that_names_it() {
        let error = run_lines(&mut Command::new("/no/such/engine"), None, &ToolRun::default(), |_| {}).unwrap_err();
        assert!(error.message.contains("/no/such/engine"), "{}", error.message);
    }
}
