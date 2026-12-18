#![cfg(unix)]

use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use std::{
    io::{Read, Write},
    sync::mpsc,
    time::{Duration, Instant},
};

/// A wait that a busy machine does not turn into a failure.
///
/// The limit is what the step may take on a quiet machine. Every one of these tests writes
/// new executables (fixture agents, editors, hooks) and has the client run them, and the
/// first run of a new executable is checked by the system: a few milliseconds when the
/// machine is quiet, a second or two each while other builds keep that check busy (the
/// same file runs in 4 ms the second time). That, not processor time, is what ran these
/// waits out. So when a limit runs out the test measures what a first run costs right
/// now and allows the step `FIRST_RUNS` of them more, at most `MOST` times its limit. On a
/// quiet machine that adds a fraction of a second, and a step that is too slow still fails.
struct Limit {
    started: Instant,
    quiet: Duration,
    allowed: Option<Duration>,
}
impl Limit {
    /// How many first runs one waited-for step can hide: the client, a fixture's shell
    /// wrapper and its interpreter, and the programs the client probes while it starts.
    const FIRST_RUNS: u32 = 8;
    const MOST: u32 = 12;
    fn secs(seconds: u64) -> Self {
        Self { started: Instant::now(), quiet: Duration::from_secs(seconds), allowed: None }
    }
    fn holds(&mut self) -> bool {
        let waited = self.started.elapsed();
        if waited < self.quiet {
            return true;
        }
        let quiet = self.quiet;
        waited
            < *self.allowed.get_or_insert_with(|| (quiet + first_run_cost() * Self::FIRST_RUNS).min(quiet * Self::MOST))
    }
}

/// What the first run of a newly written executable costs now: the slowest of three.
fn first_run_cost() -> Duration {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    (0..3)
        .map(|n| {
            let program = dir.path().join(format!("first-run-{n}"));
            // Different bytes each time, so no earlier verdict applies.
            std::fs::write(&program, format!("#!/bin/sh\n# {n} {:?}\nexit 0\n", Instant::now())).unwrap();
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o700)).unwrap();
            let started = Instant::now();
            let _ = std::process::Command::new(&program).status();
            started.elapsed()
        })
        .max()
        .unwrap_or_default()
}

/// One terminal at a time: each of these tests starts the client, a pty and fixture
/// agents, and run side by side they take the processor from each other until their
/// waits run out. A test may open a second terminal of its own while it holds the turn.
static TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());
std::thread_local! {
    static HELD: std::cell::RefCell<(usize, Option<std::sync::MutexGuard<'static, ()>>)> =
        const { std::cell::RefCell::new((0, None)) };
}
struct Turn;
impl Turn {
    fn take() -> Self {
        HELD.with(|held| {
            let mut held = held.borrow_mut();
            if held.0 == 0 {
                held.1 = Some(TURN.lock().unwrap_or_else(std::sync::PoisonError::into_inner));
            }
            held.0 += 1;
        });
        Self
    }
}
impl Drop for Turn {
    fn drop(&mut self) {
        HELD.with(|held| {
            let mut held = held.borrow_mut();
            held.0 -= 1;
            if held.0 == 0 {
                held.1 = None;
            }
        });
    }
}

/// A program a test started beside its terminal (the serving daemon). A test that fails
/// part way never reaches the line that stops it, and it would serve on with nobody to
/// talk to; dropped, it is stopped and waited for.
struct Reaped(std::process::Child);
impl std::ops::Deref for Reaped {
    type Target = std::process::Child;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl std::ops::DerefMut for Reaped {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.0
    }
}
impl Drop for Reaped {
    fn drop(&mut self) {
        // Already stopped by the test: `try_wait` says so and nothing is killed.
        if matches!(self.0.try_wait(), Ok(None)) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

struct Session {
    _turn: Turn,
    pair: portable_pty::PtyPair,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    writer: Box<dyn Write + Send>,
    output: mpsc::Receiver<Vec<u8>>,
    captured: Vec<u8>,
    screen: vt100::Parser,
}
fn open_pty_with_retry_size(rows: u16, cols: u16) -> portable_pty::PtyPair {
    let size = PtySize { rows, cols, pixel_width: 0, pixel_height: 0 };
    let mut last_err = None;
    for attempt in 0..8 {
        match native_pty_system().openpty(size) {
            Ok(pair) => return pair,
            Err(err) => {
                last_err = Some(err);
                std::thread::sleep(Duration::from_millis(40 * (attempt + 1)));
            }
        }
    }
    panic!("failed to openpty after retries: {:?}", last_err);
}

impl Session {
    fn start(project: &std::path::Path, data: &std::path::Path) -> Self {
        Self::start_agent(project, data, "codex")
    }
    fn start_agent(project: &std::path::Path, data: &std::path::Path, agent: &str) -> Self {
        Self::start_agent_sized(project, data, agent, 28, 110)
    }
    fn start_agent_sized(project: &std::path::Path, data: &std::path::Path, agent: &str, rows: u16, cols: u16) -> Self {
        Self::start_agent_with_env(project, data, agent, rows, cols, &[])
    }
    fn start_agent_with_env(
        project: &std::path::Path,
        data: &std::path::Path,
        agent: &str,
        rows: u16,
        cols: u16,
        extra_env: &[(&str, &std::ffi::OsStr)],
    ) -> Self {
        let turn = Turn::take();
        let pair = open_pty_with_retry_size(rows, cols);
        let mut command = CommandBuilder::new(env!("CARGO_BIN_EXE_coldwave"));
        command.args(["agent", project.to_str().unwrap(), "--data-dir", data.to_str().unwrap()]);
        command.args(["--agent", agent]);
        // No installed provider is reachable in this UI test; no accounts or network calls.
        command.env("PATH", project);
        command.env("TERM", "xterm-256color");
        command.env("COLDWAVE_AGENT_PATH_ONLY", "1");
        command.env("COLDWAVE_CREW_CONNECTOR", project.join("fixture-crew"));
        command.env("COLDWAVE_CREW_SERVER", "https://crew.example.test");
        for (key, value) in extra_env {
            command.env(key, value);
        }
        let child = pair.slave.spawn_command(command).unwrap();
        let writer = pair.master.take_writer().unwrap();
        let mut reader = pair.master.try_clone_reader().unwrap();
        let (send, output) = mpsc::channel();
        std::thread::spawn(move || {
            let mut buf = [0; 8192];
            while let Ok(size) = reader.read(&mut buf) {
                if size == 0 || send.send(buf[..size].to_vec()).is_err() {
                    break;
                }
            }
        });
        Self {
            _turn: turn,
            pair,
            child,
            writer,
            output,
            captured: Vec::new(),
            screen: vt100::Parser::new(rows.try_into().unwrap(), cols.try_into().unwrap(), 0),
        }
    }
    fn wait_for(&mut self, text: &str) {
        let mut deadline = Limit::secs(10);
        while !self.screen.screen().contents().contains(text) {
            assert!(deadline.holds(), "Missing {text:?}: {}", self.screen.screen().contents());
            if let Ok(chunk) = self.output.recv_timeout(Duration::from_millis(100)) {
                self.capture(chunk);
            }
        }
    }
    fn wait_for_absent(&mut self, text: &str) {
        let mut deadline = Limit::secs(10);
        while self.screen.screen().contents().contains(text) {
            assert!(deadline.holds(), "Still present {text:?}: {}", self.screen.screen().contents());
            if let Ok(chunk) = self.output.recv_timeout(Duration::from_millis(100)) {
                self.capture(chunk);
            }
        }
    }
    fn capture(&mut self, chunk: Vec<u8>) {
        self.screen.process(&chunk);
        self.captured.extend(chunk);
    }
    fn pump(&mut self, duration: Duration) {
        let deadline = Instant::now() + duration;
        while Instant::now() < deadline {
            if let Ok(chunk) = self.output.recv_timeout(Duration::from_millis(20)) {
                self.capture(chunk);
            }
        }
    }
    fn stop(&mut self) {
        self.input("\u{11}");
        self.finish();
    }
    fn input(&mut self, text: &str) {
        self.writer.write_all(text.as_bytes()).unwrap();
        self.writer.flush().unwrap();
    }
    fn finish(&mut self) {
        let mut deadline = Limit::secs(10);
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                assert!(status.success(), "{status:?}");
                break;
            }
            assert!(deadline.holds(), "CLI did not exit");
            std::thread::sleep(Duration::from_millis(25));
        }
        while let Ok(chunk) = self.output.try_recv() {
            self.capture(chunk);
        }
        let output = String::from_utf8_lossy(&self.captured);
        assert!(output.contains("\u{1b}[?1049l"), "alternate screen was not restored");
        assert!(output.contains("\u{1b}[?2004l"), "bracketed paste was not disabled");
        let termios = self.pair.master.get_termios().unwrap();
        assert_ne!(termios.local_flags.bits() & libc::ICANON, 0, "raw mode leaked");
        assert_ne!(termios.local_flags.bits() & libc::ECHO, 0, "terminal echo was not restored");
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

fn local_route_label() -> &'static str {
    if cfg!(target_os = "macos") {
        "This Mac"
    } else if cfg!(target_os = "windows") {
        "This PC"
    } else {
        "This computer"
    }
}

#[test]
fn cli_works_without_ide_and_restores_terminal_on_quit() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let mut session = Session::start(project.path(), data.path());
    session.wait_for(local_route_label());
    session.input("/help\r");
    session.wait_for("/sessions");
    session.input("/quit\r");
    session.finish();
}

#[test]
fn pasted_draft_survives_sigterm_without_being_submitted() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let mut session = Session::start(project.path(), data.path());
    session.wait_for(local_route_label());
    session.input("\u{1b}[200~Unsent recovery draft\n/quit\u{1b}[201~");
    session.wait_for("Unsent recovery draft");
    let pid = session.child.process_id().unwrap();
    assert_eq!(unsafe { libc::kill(pid as i32, libc::SIGTERM) }, 0);
    session.finish();
    let state_dir = std::fs::read_dir(data.path()).unwrap().next().unwrap().unwrap().path();
    let composer: serde_json::Value =
        serde_json::from_slice(&std::fs::read(state_dir.join("composer.json")).unwrap()).unwrap();
    assert_eq!(composer["draft"], "Unsent recovery draft\n/quit");
    assert_eq!(std::fs::read_dir(state_dir.join("tasks")).unwrap().count(), 0);
    let mut restored = Session::start(project.path(), data.path());
    restored.wait_for("Unsent recovery draft");
    let pid = restored.child.process_id().unwrap();
    assert_eq!(unsafe { libc::kill(pid as i32, libc::SIGTERM) }, 0);
    restored.finish();
}

#[test]
fn quitting_during_provider_startup_stops_the_owned_process() {
    use std::os::unix::fs::PermissionsExt;
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let executable = project.path().join("opencode");
    std::fs::write(&executable, "#!/bin/sh\nprintf '%s' \"$$\" > startup.pid\nexec /bin/sleep 60\n").unwrap();
    std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700)).unwrap();
    let mut session = Session::start_agent(project.path(), data.path(), "opencode");
    session.wait_for(local_route_label());
    let mut deadline = Limit::secs(10);
    let pid_file = project.path().join("startup.pid");
    while !pid_file.exists() {
        assert!(deadline.holds(), "provider fixture never started");
        std::thread::sleep(Duration::from_millis(25));
    }
    let pid: i32 = std::fs::read_to_string(pid_file).unwrap().parse().unwrap();
    session.input("\u{11}");
    session.finish();
    let mut deadline = Limit::secs(5);
    while unsafe { libc::kill(pid, 0) } == 0 {
        if !deadline.holds() {
            unsafe {
                libc::kill(pid, libc::SIGKILL);
            }
            panic!("provider process survived CLI shutdown");
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn install_offline_fixtures(project: &std::path::Path) -> std::path::PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let python = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .map(|directory| directory.join("python3"))
        .find(|path| path.is_file())
        .expect("Python 3 is required by the repository's offline agent fixtures")
        .canonicalize()
        .unwrap();
    let script = project.join("acp_agent.py");
    std::fs::write(&script, include_str!("fixtures/acp_agent.py")).unwrap();
    let quote = |path: &std::path::Path| format!("'{}'", path.to_str().unwrap().replace('\'', "'\\''"));
    for (name, argument) in [("opencode", ""), ("fixture-crew", "--crew")] {
        let executable = project.join(name);
        std::fs::write(
            &executable,
            format!("#!/bin/sh\nexec {} {} {argument} \"$@\"\n", quote(&python), quote(&script)),
        )
        .unwrap();
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700)).unwrap();
    }
    project.join("requests.jsonl")
}

fn transcript(path: &std::path::Path) -> Vec<serde_json::Value> {
    std::fs::read_to_string(path)
        .unwrap_or_default()
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect()
}

fn wait_for_record(path: &std::path::Path, predicate: impl Fn(&serde_json::Value) -> bool) -> serde_json::Value {
    let mut deadline = Limit::secs(15);
    loop {
        let records = transcript(path);
        if let Some(record) = records.iter().find(|record| predicate(record)) {
            return record.clone();
        }
        assert!(deadline.holds(), "Fixture record missing: {records:#?}");
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn state_dir(data: &std::path::Path) -> std::path::PathBuf {
    std::fs::read_dir(data).unwrap().next().unwrap().unwrap().path()
}

fn composer(data: &std::path::Path) -> serde_json::Value {
    serde_json::from_slice(&std::fs::read(state_dir(data).join("composer.json")).unwrap()).unwrap()
}

#[test]
fn f1_routes_preserve_separate_drafts_without_dispatching_them() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent(project.path(), data.path(), "opencode");
    session.wait_for("Fixture Model A");
    session.input("LOCAL_DRAFT_ONLY");
    session.wait_for("LOCAL_DRAFT_ONLY");
    session.input("\u{1b}OP");
    session.wait_for("Where should this run?");
    session.input("\u{1b}[B\r");
    wait_for_record(&log, |record| record["event"] == "crew" && record["kind"] == "status");
    session.wait_for("Connect Crew to sign in; your draft is kept.");
    session.wait_for("Account: not connected");
    session.input("CREW_DRAFT_ONLY");
    session.wait_for("CREW_DRAFT_ONLY");
    session.input("\u{1b}OP");
    session.wait_for("Where should this run?");
    session.input("\r");
    session.wait_for(&format!("F1 {}", local_route_label()));
    session.stop();
    let saved = composer(data.path());
    assert_eq!(saved["route"], "thisComputer");
    assert_eq!(saved["draft"], "LOCAL_DRAFT_ONLY");
    assert_eq!(saved["route_drafts"]["localCrew"], "CREW_DRAFT_ONLY");
    assert!(!transcript(&log).iter().any(|record| record["event"] == "prompt"));
    assert!(!transcript(&log).iter().any(|record| record["event"] == "crew" && record["kind"] == "chat"));
}

#[test]
fn advertised_settings_and_slash_completion_reach_the_agent_from_the_compact_controls() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent(project.path(), data.path(), "opencode");
    session.wait_for("Fixture Model A");
    // Slash commands and function keys open the same advertised-value pickers.
    session.input("/model\r");
    session.wait_for("Fixture Model B");
    session.input("\u{1b}[B\r");
    session.wait_for("F4 ✦ Fixture Model B");
    session.input("\u{1b}OR");
    session.wait_for("Fixture Auto");
    session.input("\u{1b}[B\r");
    session.wait_for("F3 ▸ Fixture Auto");
    session.input("/workflow\r");
    session.wait_for("Fixture Plan");
    session.input("\u{1b}[B\r");
    session.wait_for("F6 ☰ Fixture Plan");
    session.input("settings-check\r");
    let prompt = wait_for_record(&log, |record| record["event"] == "prompt" && record["text"] == "settings-check");
    assert_eq!(prompt["selected"]["model"], "model-b");
    assert_eq!(prompt["selected"]["mode"], "auto");
    assert_eq!(prompt["selected"]["workflow"], "plan");
    session.wait_for("FIXTURE_REPLY_COMPLETED");
    session.wait_for("Ready");
    // Reasoning is model-specific: use the values reported by this actual session.
    session.input("/rea\t\r");
    session.wait_for("Fixture High");
    session.input("\u{1b}[B\r");
    wait_for_record(&log, |record| {
        record["request"]["method"] == "session/set_config_option"
            && record["request"]["params"]["configId"] == "reasoning"
            && record["request"]["params"]["value"] == "high"
    });
    session.wait_for("F5 ◕ Fixture High");
    session.input("reasoning-check\r");
    let prompt = wait_for_record(&log, |record| record["event"] == "prompt" && record["text"] == "reasoning-check");
    assert_eq!(prompt["selected"]["reasoning"], "high");
    session.wait_for("FIXTURE_REPLY_COMPLETED reasoning-check");
    session.wait_for("Ready");
    session.stop();
}

#[test]
fn permission_requires_selection_and_sends_exact_allow_and_reject_ids() {
    for (prompt, movements, expected, reply) in [
        ("allow-check", "\u{1b}[B", "fixture-allow-21", "FIXTURE_ALLOW_CONFIRMED"),
        ("reject-check", "\u{1b}[B\u{1b}[B", "fixture-reject-87", "FIXTURE_REJECT_CONFIRMED"),
    ] {
        let project = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let log = install_offline_fixtures(project.path());
        let mut session = Session::start_agent(project.path(), data.path(), "opencode");
        session.wait_for("Fixture Model A");
        session.input(&format!("{prompt}\r"));
        session.wait_for("FIXTURE_PERMISSION_REQUIRED");
        session.wait_for("Awaiting approval");
        let screen = session.screen.screen().contents();
        let header = screen.lines().next().unwrap_or_default();
        assert!(
            !header.chars().any(|character| ('\u{2800}'..='\u{28ff}').contains(&character)),
            "a permission waiting for the user must not look like active work: {header}"
        );
        session.input("\r");
        session.pump(Duration::from_millis(200));
        assert!(
            !transcript(&log).iter().any(|record| record["event"] == "permission"),
            "Enter must not approve a default option"
        );
        session.input(movements);
        session.input("\r");
        let response = wait_for_record(&log, |record| record["event"] == "permission");
        assert_eq!(response["outcome"]["outcome"], "selected");
        assert_eq!(response["outcome"]["optionId"], expected);
        session.wait_for(reply);
        session.stop();
    }
}

#[test]
fn interrupted_permission_recovers_as_history_without_replaying_the_prompt() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent(project.path(), data.path(), "opencode");
    session.wait_for("Fixture Model A");
    session.input("recover-check\r");
    session.wait_for("FIXTURE_PERMISSION_REQUIRED");
    let pid = session.child.process_id().unwrap();
    assert_eq!(unsafe { libc::kill(pid as i32, libc::SIGTERM) }, 0);
    session.finish();
    let prompts_before = transcript(&log).iter().filter(|record| record["event"] == "prompt").count();
    assert_eq!(prompts_before, 1);
    let mut restored = Session::start_agent(project.path(), data.path(), "opencode");
    restored.wait_for(local_route_label());
    restored.input("/sessions\r");
    restored.wait_for("recover-check");
    restored.input("\r");
    restored.wait_for("Cancelled");
    restored.pump(Duration::from_millis(200));
    assert_eq!(transcript(&log).iter().filter(|record| record["event"] == "prompt").count(), prompts_before);
    restored.input("explicit-followup\r");
    wait_for_record(&log, |record| record["event"] == "prompt" && record["text"] == "explicit-followup");
    restored.wait_for("FIXTURE_REPLY_COMPLETED");
    assert!(transcript(&log).iter().any(|record| record["request"]["method"] == "session/load"));
    restored.stop();
}

#[test]
fn ctrl_c_cancels_only_the_active_turn_and_allows_an_explicit_followup() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent(project.path(), data.path(), "opencode");
    session.wait_for("Fixture Model A");
    session.input("hold-turn\r");
    session.wait_for("FIXTURE_TURN_WAITING");
    // The fixture sends no more output: elapsed activity must still repaint on its own.
    session.wait_for("Streaming");
    session.wait_for("· 1s");
    session.input("\u{3}");
    wait_for_record(&log, |record| record["event"] == "cancel");
    session.wait_for("Ready");
    session.input("after-cancel\r");
    wait_for_record(&log, |record| record["event"] == "prompt" && record["text"] == "after-cancel");
    session.wait_for("FIXTURE_REPLY_COMPLETED");
    session.stop();
    assert_eq!(transcript(&log).iter().filter(|record| record["event"] == "prompt").count(), 2);
}

#[test]
fn large_stream_keeps_the_composer_responsive() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent(project.path(), data.path(), "opencode");
    session.wait_for("Fixture Model A");
    let started = Instant::now();
    session.input("stream-large\r");
    session.wait_for("STREAM_FINAL_VISIBLE");
    let stream = started.elapsed();
    let started = Instant::now();
    session.input("DRAFT_LATENCY_PROBE");
    session.wait_for("DRAFT_LATENCY_PROBE");
    let compose = started.elapsed();
    eprintln!(
        "PTY performance (debug, 110×28): 1,000 chunks / 116 KB visible in {stream:?}; composer edit after history {compose:?}"
    );
    assert!(compose < Duration::from_secs(2), "large history blocked composer input for {compose:?}");
    session.stop();
    assert_eq!(composer(data.path())["draft"], "DRAFT_LATENCY_PROBE");
    assert_eq!(transcript(&log).iter().filter(|record| record["event"] == "prompt").count(), 1);
}

#[test]
fn typing_during_streaming_preserves_an_unsent_draft() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent(project.path(), data.path(), "opencode");
    session.wait_for("Fixture Model A");
    session.input("stream-paced\r");
    session.wait_for("LIVE_STREAM_START");
    session.wait_for("Streaming");
    let started = Instant::now();
    session.input("DRAFT_DURING_STREAM");
    session.wait_for("DRAFT_DURING_STREAM");
    let latency = started.elapsed();
    assert!(
        !transcript(&log).iter().any(|record| record["event"] == "stream_completed"),
        "input did not become visible until the stream ended"
    );
    eprintln!("PTY live stream composer latency (debug, 110×28): {latency:?}");
    // Release the fixture only after the draft is visible, avoiding a timing-dependent stream length.
    std::fs::write(project.path().join("finish-stream"), b"finish").unwrap();
    session.wait_for("LIVE_STREAM_FINISHED");
    session.wait_for("Ready");
    let screen = session.screen.screen().contents();
    let header = screen.lines().next().unwrap_or_default();
    assert!(
        !header.contains("Streaming") && !header.contains("· "),
        "completed activity still appears active: {header}"
    );
    assert!(
        !header.chars().any(|character| ('\u{2800}'..='\u{28ff}').contains(&character)),
        "completed activity still has a spinner: {header}"
    );
    session.stop();
    assert_eq!(composer(data.path())["draft"], "DRAFT_DURING_STREAM");
    assert_eq!(transcript(&log).iter().filter(|record| record["event"] == "prompt").count(), 1);
}

#[test]
fn headless_print_mode_streams_json_and_fails_closed_on_permissions() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());

    // 1. Normal completion in headless --print --json mode (no TTY attached!)
    let ok = std::process::Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--agent",
            "opencode",
            "-p",
            "headless-hello",
            "--json",
        ])
        .env("PATH", project.path())
        .env("COLDWAVE_AGENT_PATH_ONLY", "1")
        .output()
        .unwrap();
    assert!(ok.status.success(), "headless ok failed: {}", String::from_utf8_lossy(&ok.stderr));
    let stdout = String::from_utf8_lossy(&ok.stdout);
    assert!(stdout.contains("FIXTURE_REPLY_COMPLETED"), "stdout: {stdout}");
    assert!(stdout.contains("\"ok\":true"), "stdout: {stdout}");

    // 2. Permission request in headless mode must cancel fail-closed and exit non-zero!
    let perm_data = tempfile::tempdir().unwrap();
    let denied = std::process::Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            perm_data.path().to_str().unwrap(),
            "--agent",
            "opencode",
            "-p",
            "allow-check",
            "--json",
        ])
        .env("PATH", project.path())
        .env("COLDWAVE_AGENT_PATH_ONLY", "1")
        .output()
        .unwrap();
    assert!(!denied.status.success(), "headless permission must fail closed");
    let records = transcript(&log);
    assert!(
        records.iter().any(|r| r["event"] == "permission" && r["outcome"]["outcome"] == "cancelled"),
        "permission must be explicitly cancelled, never auto-approved: {records:?}"
    );
}

#[test]
fn inline_bang_shell_executes_sanitizes_ansi_and_attaches_to_composer() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    std::fs::write(project.path().join("marker.txt"), "INLINE_SHELL_READY\n").unwrap();
    let _log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent(project.path(), data.path(), "opencode");
    session.wait_for("Fixture Model A");
    session.input("! printf '\\033[31mSHELL_OUT_OK\\033[0m\\n' && while IFS= read -r l; do printf '%s\\n' \"$l\"; done < marker.txt\r");
    session.wait_for("SHELL_OUT_OK");
    session.wait_for("INLINE_SHELL_READY");
    session.wait_for("/attach");
    session.input("/attach\r");
    session.wait_for("Attached latest `!` shell output");
    session.stop();
    let saved = composer(data.path())["draft"].as_str().unwrap_or_default().to_owned();
    assert!(saved.contains("SHELL_OUT_OK") && saved.contains("INLINE_SHELL_READY"), "saved draft: {saved}");
    assert!(!saved.contains('\u{1b}'), "ANSI escapes must be stripped before entering transcript/draft");
}

#[test]
fn ctrl_c_cancels_hung_inline_shell_process_group_without_exiting_cli() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let _log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent(project.path(), data.path(), "opencode");
    session.wait_for("Fixture Model A");
    let pid_file = project.path().join("child.pid");
    session.input("! /bin/sleep 60 &\r");
    // Now launch a foreground hanging child inside the process group and record its PID
    session.input("! /bin/sh -c 'echo $$ > child.pid; exec /bin/sleep 60'\r");
    let mut deadline = Limit::secs(8);
    while !pid_file.exists() {
        session.pump(Duration::from_millis(25));
        assert!(deadline.holds(), "child.pid never created");
    }
    let child_pid: i32 = std::fs::read_to_string(&pid_file).unwrap().trim().parse().unwrap();
    session.wait_for("Running `!");
    // Ctrl+C must cancel the running inline shell and keep Coldwave interactive!
    session.input("\u{3}");
    let mut kill_deadline = Limit::secs(5);
    while unsafe { libc::kill(child_pid, 0) } == 0 {
        session.pump(Duration::from_millis(25));
        assert!(kill_deadline.holds(), "inline shell child PID {child_pid} leaked after Ctrl+C");
    }
    session.input("STILL_ALIVE_AFTER_SHELL_CANCEL");
    session.wait_for("STILL_ALIVE_AFTER_SHELL_CANCEL");
    session.stop();
}

#[test]
fn wide_pty_shift_tab_mode_cycle_compact_recap_find_and_sidebar_jump_work_e2e() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent_sized(project.path(), data.path(), "opencode", 34, 162);
    session.wait_for("F3 ◎ Fixture Ask");

    // 1. Shift+Tab (\x1b[Z) cycles pre-session mode from Fixture Ask -> Fixture Auto and reaches the agent
    session.input("\u{1b}[Z");
    session.wait_for("F3 ▸ Fixture Auto");
    session.input("first-rail-task\r");
    let first = wait_for_record(&log, |r| r["event"] == "prompt" && r["text"] == "first-rail-task");
    assert_eq!(first["selected"]["mode"], "auto");
    session.wait_for("FIXTURE_REPLY_COMPLETED first-rail-task");
    session.wait_for("◌ Worked for");
    session.wait_for("SESSIONS");

    // 2. /compact pins recap banner in live PTY; Ctrl+F (/find) highlights & clears on Esc
    session.input("/compact\r");
    session.wait_for("◈ Session recap");
    session.input("\u{6}FIXTURE_REPLY\r");
    session.wait_for("◎ Find: \"FIXTURE_REPLY\"");
    session.input("\u{1b}");
    session.pump(Duration::from_millis(120));
    assert!(!session.screen.screen().contents().contains("◎ Find:"));

    // 3. Start a second conversation (/new), then focus the rail via Ctrl+B (\x02), arrow Down + Enter to open the earlier session, and Ctrl+B twice to hide!
    session.input("/new\r");
    session.wait_for("A fresh conversation");
    session.input("second-rail-task\r");
    wait_for_record(&log, |r| r["event"] == "prompt" && r["text"] == "second-rail-task");
    session.wait_for("FIXTURE_REPLY_COMPLETED second-rail-task");
    session.wait_for("⌥2");
    session.input("\u{2}");
    session.wait_for("› SESSIONS");
    session.input("\u{1b}[B\r");
    session.wait_for("FIXTURE_REPLY_COMPLETED first-rail-task");
    session.input("\u{2}");
    session.wait_for("› SESSIONS");
    session.input("\u{2}");
    session.wait_for("Sessions rail hidden");
    assert!(!session.screen.screen().contents().contains("SESSIONS · Alt+1–9"));
    // Ctrl+B once more re-shows AND focuses the rail immediately
    session.input("\u{2}");
    session.wait_for("› SESSIONS");
    session.stop();
}

#[test]
fn external_editor_ctrl_x_and_edit_suspend_resume_pty_cleanly() {
    use std::os::unix::fs::PermissionsExt;
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let editor = project.path().join("mock_editor.sh");
    let mode_out = project.path().join("editor_seen.txt");
    let fail_flag = project.path().join("fail_editor");
    let script = format!(
        "#!/bin/sh\nif [ -f '{}' ]; then exit 1; fi\nwhile IFS= read -r l || [ -n \"$l\" ]; do printf '%s\\n' \"$l\"; done < \"$1\" > '{}'\nprintf 'EDITED_VIA_VISUAL_LINE_1\\nEDITED_VIA_VISUAL_LINE_2' > \"$1\"\n",
        fail_flag.display(),
        mode_out.display(),
    );
    std::fs::write(&editor, script).unwrap();
    std::fs::set_permissions(&editor, std::fs::Permissions::from_mode(0o755)).unwrap();

    let mut session = Session::start_agent_with_env(
        project.path(),
        data.path(),
        "opencode",
        28,
        110,
        &[("VISUAL", editor.as_os_str())],
    );
    session.wait_for("Fixture Model A");

    // 1. Non-zero editor exit preserves existing draft and reports clean status notice
    std::fs::write(&fail_flag, b"1").unwrap();
    session.input("initial-draft-seed");
    session.wait_for("initial-draft-seed");
    session.input("\u{18}"); // Ctrl+X
    session.wait_for("exited without saving");
    session.wait_for("initial-draft-seed");
    std::fs::remove_file(&fail_flag).unwrap();

    // 2. Successful Ctrl+X suspends TUI, passes current draft to $VISUAL, resumes alt-screen, and submits multi-line result
    session.input("\u{18}");
    session.wait_for("Updated prompt from external editor");
    session.wait_for("EDITED_VIA_VISUAL_LINE_1");
    session.wait_for("EDITED_VIA_VISUAL_LINE_2");
    let seen = std::fs::read_to_string(&mode_out).unwrap();
    assert!(seen.contains("initial-draft-seed"), "editor should receive existing draft: {seen}");

    session.input("\r");
    let record = wait_for_record(&log, |r| {
        r["event"] == "prompt" && r["text"].as_str().unwrap_or_default().contains("EDITED_VIA_VISUAL_LINE_1")
    });
    assert_eq!(record["text"], "EDITED_VIA_VISUAL_LINE_1\nEDITED_VIA_VISUAL_LINE_2");
    session.wait_for("FIXTURE_REPLY_COMPLETED");
    session.stop();
}

#[test]
fn clipboard_ctrl_v_and_slash_image_deliver_base64_attachments_to_agent_e2e() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let png_bytes: [u8; 69] = [
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00,
        0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xDE, 0x00, 0x00, 0x00,
        0x0C, 0x49, 0x44, 0x41, 0x54, 0x08, 0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18,
        0xDD, 0x8D, 0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ];
    let clip_file = project.path().join("clipboard-shot.png");
    let workspace_img = project.path().join("diagram.png");
    std::fs::write(&clip_file, png_bytes).unwrap();
    std::fs::write(&workspace_img, png_bytes).unwrap();

    let mut session = Session::start_agent_with_env(
        project.path(),
        data.path(),
        "opencode",
        28,
        110,
        &[("COLDWAVE_CLIPBOARD_IMAGE_FILE", clip_file.as_os_str())],
    );
    session.wait_for("Fixture Model A");

    // 1. Ctrl+V (\x16) attaches clipboard PNG, shows [Image #1], and submits even with empty text!
    session.input("\u{16}");
    session.wait_for("[Image #1]");
    session.input("\r");
    let first = wait_for_record(&log, |r| r["event"] == "prompt");
    assert_eq!(first["images"], serde_json::json!(["image/png"]));
    assert_eq!(first["text"], "See attached image(s).");
    session.wait_for("FIXTURE_REPLY_COMPLETED See attached image(s).");

    // 2. `/image diagram.png` attaches workspace PNG alongside custom text prompt
    session.input("/image diagram.png\r");
    session.wait_for("[Image #1]");
    session.input("Review architecture screenshot\r");
    let second = wait_for_record(&log, |r| r["event"] == "prompt" && r["text"] == "Review architecture screenshot");
    assert_eq!(second["images"], serde_json::json!(["image/png"]));
    session.wait_for("FIXTURE_REPLY_COMPLETED Review architecture screenshot");
    session.stop();
}

#[test]
fn mouse_click_on_model_chip_and_slash_links_browser_opener_work_e2e() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let browser_log = project.path().join("opened_url.txt");
    std::fs::write(project.path().join("README.md"), "# Pilot\n").unwrap();

    let mut session = Session::start_agent_with_env(
        project.path(),
        data.path(),
        "opencode",
        30,
        162,
        &[("COLDWAVE_BROWSER_OPENER_LOG", browser_log.as_os_str())],
    );
    session.wait_for("F4 ✦ Fixture Model A");

    // 1. Locate `F4 ✦` on the rendered PTY screen and send an SGR left-click (\x1b[<0;col;rowM)
    let contents = session.screen.screen().contents();
    let (click_row_1based, click_col_1based) = contents
        .lines()
        .enumerate()
        .find_map(|(r, line)| {
            let byte_pos = line.find("F4 ✦")?;
            let col = unicode_width::UnicodeWidthStr::width(&line[..byte_pos]) + 2;
            Some((r + 1, col + 1))
        })
        .expect("locate F4 ✦ chip on PTY screen");
    session.input(&format!("\u{1b}[<0;{click_col_1based};{click_row_1based}M"));
    session.wait_for("✦ Fixture Model A · current");
    session.input("\u{1b}[B\r");
    session.wait_for("F4 ✦ Fixture Model B");

    // 2. Send a prompt containing a URL and workspace file ref, wait for turn completion ("Ready · Enter sends"), then open `/links`
    session.input("Visit https://coldwave.example.dev/docs and check README.md:1\r");
    wait_for_record(&log, |r| r["event"] == "prompt");
    session.wait_for("FIXTURE_REPLY_COMPLETED");
    session.wait_for("Ready · Enter sends your next prompt");
    session.input("\u{c}");
    session.wait_for("Conversation links & workspace files");
    session.wait_for("↗ https://coldwave.example.dev/docs");
    session.wait_for("≡ README.md:1");
    // Filter to https and press Enter to open via COLDWAVE_BROWSER_OPENER_LOG
    session.input("https\r");
    session.wait_for("Opened https://coldwave.example.dev/docs in browser.");
    let opened = std::fs::read_to_string(&browser_log).unwrap();
    assert_eq!(opened.trim(), "https://coldwave.example.dev/docs");

    // 3. `/usage` opens the segmented Context Usage card with all 8 token buckets
    session.input("/usage\r");
    session.wait_for("Context Usage");
    session.wait_for("System prompt");
    session.wait_for("MCP & dynamic tools");
    session.input("\u{1b}");
    session.stop();

    // 4. Verify OSC 7501 Program Status Protocol sequences (idle -> working -> done -> clear)
    let raw_tty = String::from_utf8_lossy(&session.captured);
    assert!(raw_tty.contains("\x1b]7501;state=idle:app=coldwave\x1b\\"), "missing OSC 7501 idle");
    assert!(raw_tty.contains("\x1b]7501;state=working:app=coldwave"), "missing OSC 7501 working");
    assert!(raw_tty.contains("\x1b]7501;state=done:app=coldwave"), "missing OSC 7501 done");
    assert!(raw_tty.contains("\x1b]7501;state=clear\x1b\\"), "missing OSC 7501 clear on exit");

    // 5. Verify scriptable CLI `coldwave agent --list --json` inspects the saved session without TTY
    let list_out = std::process::Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--list",
            "--json",
        ])
        .output()
        .expect("run --list --json");
    assert!(list_out.status.success(), "list failed: {:?}", list_out);
    let parsed: serde_json::Value = serde_json::from_slice(&list_out.stdout).expect("valid JSON array");
    let arr = parsed.as_array().expect("sessions array");
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["provider"], "opencode");
    assert!(arr[0]["entries"].as_u64().unwrap_or(0) >= 2);
}

#[test]
fn acp_subagent_tree_drilldown_skills_mcp_and_worktree_apply_work_e2e() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let _log = install_offline_fixtures(project.path());

    // Initialize a real git repository + .agents/skills + .mcp.json
    let run_git = |args: &[&str]| {
        let out = std::process::Command::new("git").args(args).current_dir(project.path()).output().unwrap();
        assert!(out.status.success(), "git {args:?} failed: {:?}", out);
    };
    run_git(&["init"]);
    run_git(&["config", "user.email", "pilot@example.com"]);
    run_git(&["config", "user.name", "Pilot"]);
    std::fs::write(project.path().join("README.md"), "# Worktree E2E\n").unwrap();
    std::fs::create_dir_all(project.path().join(".agents/skills/check-auth")).unwrap();
    std::fs::write(
        project.path().join(".agents/skills/check-auth/SKILL.md"),
        "---\nname: check-auth\ndescription: Verify auth invariants\n---\nAudit JWT middleware.",
    )
    .unwrap();
    std::fs::write(
        project.path().join(".mcp.json"),
        r#"{"mcpServers":{"playwright":{"command":"npx","args":["@playwright/mcp"]}}}"#,
    )
    .unwrap();
    run_git(&["add", "."]);
    run_git(&["commit", "-m", "initial"]);

    let sys_path = format!("{}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", project.path().display());
    let pair = open_pty_with_retry_size(32, 162);
    let mut command = CommandBuilder::new(env!("CARGO_BIN_EXE_coldwave"));
    command.args([
        "agent",
        project.path().to_str().unwrap(),
        "--data-dir",
        data.path().to_str().unwrap(),
        "--agent",
        "opencode",
        "--worktree",
    ]);
    command.env("PATH", &sys_path);
    command.env("TERM", "xterm-256color");
    command.env("COLDWAVE_AGENT_PATH_ONLY", "1");
    command.env("COLDWAVE_CREW_CONNECTOR", project.path().join("fixture-crew"));

    let child = pair.slave.spawn_command(command).unwrap();
    let writer = pair.master.take_writer().unwrap();
    let mut reader = pair.master.try_clone_reader().unwrap();
    let (send, output) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = [0; 8192];
        while let Ok(size) = reader.read(&mut buf) {
            if size == 0 || send.send(buf[..size].to_vec()).is_err() {
                break;
            }
        }
    });
    let mut session = Session {
        _turn: Turn::take(),
        pair,
        child,
        writer,
        output,
        captured: Vec::new(),
        screen: vt100::Parser::new(32u16.try_into().unwrap(), 162u16.try_into().unwrap(), 0),
    };

    session.wait_for("Worktree ON (Alt+W)");
    session.wait_for("F4 ✦ Fixture Model A");

    // 1. Verify `/mcp` discovers `.mcp.json` and `/skills` discovers `.agents/skills/check-auth`
    session.input("/mcp\r");
    session.wait_for("● ON  playwright");
    session.input("\u{1b}");
    std::thread::sleep(Duration::from_millis(60));
    session.input("/skills\r");
    session.wait_for("/check-auth");
    session.input("\u{1b}");
    std::thread::sleep(Duration::from_millis(60));

    // 2. Run `subagent-worktree-demo`: modifies `worktree_generated.txt` inside isolated git worktree & streams ACP subagent
    session.input("subagent-worktree-demo\r");
    session.wait_for("PARENT_TURN_WITH_SUBAGENT_DONE");
    session.wait_for("Ready · Enter sends your next prompt");

    // Main checkout MUST remain untouched before `/apply`!
    assert!(
        !project.path().join("worktree_generated.txt").exists(),
        "isolated worktree leaked file into main checkout before /apply"
    );

    // 3. Open `/tree`, drill into `◇ Explore Auth` stream, verify child output & breadcrumb, then Esc back to root
    session.input("/tree\r");
    session.wait_for("Subagent & Multi-Agent Tree");
    session.wait_for("◇ Explore Auth");
    session.input("\u{1b}[B\r");
    session.wait_for("CHILD_SUBAGENT_FINDINGS_READY");
    session.wait_for("Esc/⌫ parent");
    session.input("\u{1b}");
    std::thread::sleep(Duration::from_millis(60));
    session.wait_for("Returned to root conversation.");

    // 4. Open `/changes`, verify `worktree_generated.txt` is listed, press `A` to apply to main checkout!
    session.input("/changes\r");
    session.wait_for("Task Changes & Checkpoints");
    session.wait_for("worktree_generated.txt");
    session.input("A");
    session.wait_for("Applied 1 file(s) from worktree into local checkout.");
    session.input("\u{1b}");
    std::thread::sleep(Duration::from_millis(60));
    session.stop();

    assert_eq!(
        std::fs::read_to_string(project.path().join("worktree_generated.txt")).unwrap(),
        "created inside isolated worktree\n"
    );
}

#[test]
fn headless_verify_hook_pre_submit_gate_skill_expansion_and_detached_bg_are_resilient() {
    use std::os::unix::fs::PermissionsExt;

    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    std::fs::create_dir_all(project.path().join(".agents/skills/audit-sec")).unwrap();
    std::fs::write(
        project.path().join(".agents/skills/audit-sec/SKILL.md"),
        "---\nname: audit-sec\ndescription: Security skill\n---\nEXPANDED_SKILL_BODY_PAYLOAD",
    )
    .unwrap();

    let sys_path = format!("{}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", project.path().display());

    // 1. `-p "/audit-sec login" --verify "echo VERIFY_BOOM >&2; exit 7" --json`:
    //    expands SKILL.md, runs turn, executes --verify BEFORE result JSON, emits ok:false, and exits non-zero!
    let verify_fail = std::process::Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--agent",
            "opencode",
            "-p",
            "/audit-sec login",
            "--verify",
            "echo VERIFY_BOOM >&2; exit 7",
            "--json",
        ])
        .env("PATH", &sys_path)
        .env("COLDWAVE_AGENT_PATH_ONLY", "1")
        .env("COLDWAVE_CREW_CONNECTOR", project.path().join("fixture-crew"))
        .output()
        .expect("run headless --verify");
    assert!(!verify_fail.status.success(), "failing --verify hook must exit non-zero");

    // Confirm skill body was expanded before reaching the provider
    let sent_record = wait_for_record(&log, |r| r["event"] == "prompt");
    let sent_text = sent_record["text"].as_str().unwrap_or_default();
    assert!(sent_text.contains("EXPANDED_SKILL_BODY_PAYLOAD"));
    assert!(sent_text.contains("User arguments: login"));

    // Confirm NDJSON contains both `type: "hook"` (passed: false, exitCode: 7) AND final `type: "result"` (ok: false)
    let json_lines: Vec<serde_json::Value> = String::from_utf8_lossy(&verify_fail.stdout)
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).expect("valid NDJSON line"))
        .collect();
    let hook_ev = json_lines.iter().find(|v| v["type"] == "hook").expect("hook NDJSON event");
    assert_eq!(hook_ev["passed"], false);
    assert_eq!(hook_ev["exitCode"], 7);
    assert!(hook_ev["output"].as_str().unwrap_or_default().contains("VERIFY_BOOM"));
    let res_ev = json_lines.last().expect("final result NDJSON event");
    assert_eq!(res_ev["type"], "result");
    assert_eq!(res_ev["ok"], false);
    assert!(res_ev["error"].as_str().unwrap_or_default().contains("VERIFY_BOOM"));

    // 2. `.coldwave/hooks.json` `preSubmit` gate blocks submission fail-closed before provider receives prompt
    std::fs::create_dir_all(project.path().join(".coldwave")).unwrap();
    std::fs::write(project.path().join(".coldwave/hooks.json"), r#"{"preSubmit": "echo PRE_GATE_DENIED >&2; exit 3"}"#)
        .unwrap();
    let pre_blocked = std::process::Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--agent",
            "opencode",
            "-p",
            "SHOULD_NEVER_REACH_AGENT",
            "--json",
        ])
        .env("PATH", &sys_path)
        .env("COLDWAVE_AGENT_PATH_ONLY", "1")
        .env("COLDWAVE_CREW_CONNECTOR", project.path().join("fixture-crew"))
        .output()
        .expect("run preSubmit gate");
    assert!(!pre_blocked.status.success());
    let pre_res: serde_json::Value = String::from_utf8_lossy(&pre_blocked.stdout)
        .lines()
        .filter_map(|l| serde_json::from_str(l).ok())
        .next_back()
        .expect("result JSON");
    assert_eq!(pre_res["ok"], false);
    assert!(pre_res["error"].as_str().unwrap_or_default().contains("PRE_GATE_DENIED"));
    let raw_log = std::fs::read_to_string(&log).unwrap_or_default();
    assert!(!raw_log.contains("SHOULD_NEVER_REACH_AGENT"), "preSubmit failure leaked prompt to agent!");

    // Remove preSubmit gate and test `--bg -p ... --json` detached background mode + 0600 log permissions
    std::fs::remove_file(project.path().join(".coldwave/hooks.json")).unwrap();
    let bg_data = tempfile::tempdir().unwrap();
    let bg_out = std::process::Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            bg_data.path().to_str().unwrap(),
            "--agent",
            "opencode",
            "--bg",
            "-p",
            "detached-hello",
            "--json",
        ])
        .env("PATH", &sys_path)
        .env("COLDWAVE_AGENT_PATH_ONLY", "1")
        .env("COLDWAVE_CREW_CONNECTOR", project.path().join("fixture-crew"))
        .output()
        .expect("run --bg");
    assert!(bg_out.status.success(), "--bg failed: {:?}", bg_out);
    let bg_json: serde_json::Value = serde_json::from_slice(&bg_out.stdout).expect("valid --bg JSON");
    assert_eq!(bg_json["status"], "detached");
    let bg_log_path = std::path::PathBuf::from(bg_json["log"].as_str().unwrap());
    let meta = std::fs::metadata(&bg_log_path).expect("detached log file exists");
    assert_eq!(meta.permissions().mode() & 0o777, 0o600, "detached log must be private 0600");

    let mut deadline = Limit::secs(10);
    loop {
        let contents = std::fs::read_to_string(&bg_log_path).unwrap_or_default();
        if contents.contains("FIXTURE_REPLY_COMPLETED detached-hello") {
            break;
        }
        assert!(deadline.holds(), "detached --bg run did not finish in time: {contents:?}");
        std::thread::sleep(Duration::from_millis(80));
    }
}

#[cfg(unix)]
#[test]
fn mcp_code_intel_stdio_daemon_control_socket_and_worktree_prune_work_e2e() {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};

    let project = tempfile::tempdir().unwrap();
    let run_git = |args: &[&str]| {
        let out = Command::new("git").args(args).current_dir(project.path()).output().unwrap();
        assert!(out.status.success(), "git {args:?} failed: {:?}", out);
    };
    run_git(&["init", "-b", "main"]);
    run_git(&["config", "user.email", "pilot@example.com"]);
    run_git(&["config", "user.name", "Pilot"]);
    std::fs::write(project.path().join("README.md"), "# Intel & Daemon E2E\n").unwrap();
    run_git(&["add", "."]);
    run_git(&["commit", "-m", "initial"]);
    std::fs::create_dir_all(project.path().join("src")).unwrap();
    std::fs::write(
        project.path().join("src/engine.rs"),
        "pub struct QuantumRouter {\n    pub lanes: usize,\n}\n\nimpl QuantumRouter {\n    pub fn dispatch_packet(&self) -> usize {\n        self.lanes\n    }\n}\n",
    )
    .unwrap();
    std::fs::write(project.path().join("src/broken.rs"), "pub fn broken( {\n").unwrap();

    // 1. Verify `--mcp-code-intel` STDIO JSON-RPC 2.0 MCP server (`initialize`, `tools/list`, `workspace_symbols`, `syntax_diagnostics`)
    let mut mcp = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args(["agent", project.path().to_str().unwrap(), "--mcp-code-intel"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn --mcp-code-intel");
    let mut mcp_in = mcp.stdin.take().unwrap();
    let mut mcp_out = BufReader::new(mcp.stdout.take().unwrap());

    let mut rpc = |req: serde_json::Value| -> serde_json::Value {
        writeln!(mcp_in, "{req}").unwrap();
        mcp_in.flush().unwrap();
        let mut line = String::new();
        mcp_out.read_line(&mut line).unwrap();
        serde_json::from_str(line.trim()).expect("valid JSON-RPC reply")
    };

    let init_resp = rpc(serde_json::json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}));
    assert_eq!(init_resp["result"]["serverInfo"]["name"], "coldwave-code-intel");

    let list_resp = rpc(serde_json::json!({"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}));
    let tool_names: Vec<&str> =
        list_resp["result"]["tools"].as_array().unwrap().iter().filter_map(|t| t["name"].as_str()).collect();
    assert!(tool_names.contains(&"workspace_symbols") && tool_names.contains(&"syntax_diagnostics"));

    let sym_resp = rpc(serde_json::json!({
        "jsonrpc":"2.0","id":3,"method":"tools/call",
        "params":{"name":"workspace_symbols","arguments":{"query":"dispatch_packet"}}
    }));
    let sym_text = sym_resp["result"]["content"][0]["text"].as_str().unwrap_or_default();
    assert!(sym_text.contains("dispatch_packet") && sym_text.contains("src/engine.rs"), "got: {sym_text}");

    let diag_resp = rpc(serde_json::json!({
        "jsonrpc":"2.0","id":4,"method":"tools/call",
        "params":{"name":"syntax_diagnostics","arguments":{"paths":["src/broken.rs"]}}
    }));
    let diag_text = diag_resp["result"]["content"][0]["text"].as_str().unwrap_or_default();
    let diag_json: serde_json::Value = serde_json::from_str(diag_text).expect("structured diagnostics JSON");
    assert_eq!(diag_json[0]["relPath"], "src/broken.rs");
    assert_eq!(diag_json[0]["line"], 1);

    drop(mcp_in);
    let _ = mcp.wait();

    // Clean up broken.rs & commit so git repo is clean for daemon + worktree prune test
    std::fs::remove_file(project.path().join("src/broken.rs")).unwrap();
    let _ = Command::new("git").args(["add", "."]).current_dir(project.path()).output();
    let _ = Command::new("git").args(["commit", "-m", "add engine"]).current_dir(project.path()).output();

    // 2. Spawn `--serve --json` Workspace Host Daemon, test `--host-status`, `--send`, and `--takeover`!
    let data = tempfile::tempdir().unwrap();
    let bin_dir = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(bin_dir.path());
    let sys_path =
        format!("{}:{}", bin_dir.path().display(), std::env::var("PATH").unwrap_or_else(|_| "/usr/bin:/bin".into()));

    let mut daemon = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--agent",
            "opencode",
            "--serve",
            "--json",
        ])
        .env("PATH", &sys_path)
        .env("COLDWAVE_AGENT_PATH_ONLY", "1")
        .env("ACP_LOG", &log)
        .env("COLDWAVE_CREW_CONNECTOR", bin_dir.path().join("fixture-crew"))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map(Reaped)
        .expect("spawn --serve daemon");

    let mut daemon_out = BufReader::new(daemon.stdout.take().unwrap());
    let mut ready_line = String::new();
    daemon_out.read_line(&mut ready_line).expect("read daemon ready line");
    let ready_json: serde_json::Value = serde_json::from_str(ready_line.trim()).expect("daemon ready JSON");
    assert_eq!(ready_json["event"], "ready");

    // Immediately `--send` a prompt over control.sock (queued seamlessly while discovery completes)!
    let send_out = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--send",
            "daemon-ipc-ping",
            "--json",
        ])
        .output()
        .expect("--send IPC");
    assert!(send_out.status.success(), "--send failed: {:?}", send_out);

    // Wait until session appears in `--host-status --json`
    let mut deadline = Limit::secs(10);
    loop {
        let st_out = Command::new(env!("CARGO_BIN_EXE_coldwave"))
            .args([
                "agent",
                project.path().to_str().unwrap(),
                "--data-dir",
                data.path().to_str().unwrap(),
                "--host-status",
                "--json",
            ])
            .output()
            .expect("--host-status");
        if st_out.status.success() {
            let st_json: serde_json::Value = serde_json::from_slice(&st_out.stdout).unwrap();
            if st_json["sessions"].as_array().is_some_and(|s| !s.is_empty()) {
                break;
            }
        }
        assert!(deadline.holds(), "daemon session did not appear in --host-status");
        std::thread::sleep(Duration::from_millis(100));
    }

    // Acquire writer lease via `--takeover --json`
    let take_out = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--takeover",
            "--json",
        ])
        .output()
        .expect("--takeover");
    assert!(take_out.status.success());
    let take_json: serde_json::Value = serde_json::from_slice(&take_out.stdout).unwrap();
    assert_eq!(take_json["ok"], true);
    assert!(take_json["status"]["writerLease"]["holderLabel"].as_str().unwrap_or_default().contains("External CLI"));

    // Stop daemon cleanly via SIGTERM
    let _ = Command::new("kill").args(["-TERM", &daemon.id().to_string()]).status();
    let _ = daemon.wait();

    // 3. Verify `--prune-worktrees --json` cleans up orphaned worktrees on disk!
    let prune_out = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--prune-worktrees",
            "--json",
        ])
        .output()
        .expect("--prune-worktrees");
    assert!(prune_out.status.success(), "--prune-worktrees failed: {:?}", prune_out);
    let prune_json: serde_json::Value = serde_json::from_slice(&prune_out.stdout).unwrap();
    assert!(prune_json.get("removedDirs").is_some());
}

#[test]
fn cli_03_live_attach_semantic_mcp_export_and_sandbox_e2e() {
    use std::io::{BufRead, BufReader};
    use std::process::{Command, Stdio};

    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let bin_dir = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(bin_dir.path());
    std::fs::create_dir_all(project.path().join("src")).unwrap();
    std::fs::write(
        project.path().join("src/auth.rs"),
        "pub fn verify_session_bearer(token: &str) -> bool {\n    !token.is_empty()\n}\n\npub fn check_handler() -> bool {\n    verify_session_bearer(\"ok\")\n}\n",
    )
    .unwrap();

    // 1. Verify upgraded `--mcp-code-intel` v0.3.0 (all 9 semantic & BM25 tools)
    let mut mcp = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args(["agent", project.path().to_str().unwrap(), "--mcp-code-intel"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn --mcp-code-intel");
    {
        let stdin = mcp.stdin.as_mut().unwrap();
        writeln!(stdin, r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{}}}}"#).unwrap();
        writeln!(stdin, r#"{{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{{}}}}"#).unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{{"name":"semantic_search","arguments":{{"query":"verify session bearer token"}}}}}}"#
        )
        .unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{{"name":"goto_definition","arguments":{{"rel_path":"src/auth.rs","line":6,"column":8}}}}}}"#
        )
        .unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{{"name":"rename_symbol","arguments":{{"old_name":"verify_session_bearer","new_name":"validate_bearer","apply":false}}}}}}"#
        )
        .unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{{"name":"debug_adapters","arguments":{{}}}}}}"#
        )
        .unwrap();
    }
    drop(mcp.stdin.take());
    let mcp_out = mcp.wait_with_output().unwrap();
    assert!(mcp_out.status.success());
    let mcp_lines: Vec<serde_json::Value> = String::from_utf8_lossy(&mcp_out.stdout)
        .lines()
        .map(|l| serde_json::from_str(l).expect("valid MCP JSON"))
        .collect();
    assert_eq!(mcp_lines[0]["result"]["serverInfo"]["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(mcp_lines[1]["result"]["tools"].as_array().unwrap().len(), 23);
    assert!(mcp_lines[2]["result"]["content"][0]["text"].as_str().unwrap().contains("verify_session_bearer"));
    assert!(mcp_lines[3]["result"]["content"][0]["text"].as_str().unwrap().contains("\"line\": 1"));
    assert!(mcp_lines[4]["result"]["content"][0]["text"].as_str().unwrap().contains("\"totalReplacements\": 2"));
    assert!(mcp_lines[5]["result"]["content"][0]["text"].as_str().unwrap().contains("codelldb"));

    // 2. Spawn `--serve` Workspace Host Daemon and attach a REAL interactive PTY TUI (`--attach`)!
    let path_env = format!("{}:{}", bin_dir.path().display(), std::env::var("PATH").unwrap_or_default());
    let mut daemon = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--agent",
            "opencode",
            "--serve",
            "--json",
        ])
        .env("PATH", &path_env)
        .env("COLDWAVE_AGENT_PATH_ONLY", "1")
        .env("ACP_LOG", &log)
        .env("COLDWAVE_CREW_CONNECTOR", bin_dir.path().join("fixture-crew"))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map(Reaped)
        .expect("spawn --serve daemon");
    let mut daemon_stdout = BufReader::new(daemon.stdout.take().unwrap());
    let mut ready_line = String::new();
    daemon_stdout.read_line(&mut ready_line).expect("daemon ready JSON");
    assert!(ready_line.contains("\"ready\""));

    // Open interactive PTY with `--attach`
    let pair = open_pty_with_retry_size(28, 120);
    let mut attach_cmd = CommandBuilder::new(env!("CARGO_BIN_EXE_coldwave"));
    attach_cmd.args([
        "agent",
        project.path().to_str().unwrap(),
        "--data-dir",
        data.path().to_str().unwrap(),
        "--attach",
    ]);
    attach_cmd.env("TERM", "xterm-256color");
    let child = pair.slave.spawn_command(attach_cmd).unwrap();
    let writer = pair.master.take_writer().unwrap();
    let mut reader = pair.master.try_clone_reader().unwrap();
    let (send, output) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = [0; 8192];
        while let Ok(size) = reader.read(&mut buf) {
            if size == 0 || send.send(buf[..size].to_vec()).is_err() {
                break;
            }
        }
    });
    let mut attached = Session {
        _turn: Turn::take(),
        pair,
        child,
        writer,
        output,
        captured: Vec::new(),
        screen: vt100::Parser::new(28u16.try_into().unwrap(), 120u16.try_into().unwrap(), 0),
    };

    attached.wait_for("Attached (/detach)");
    attached.wait_for("Ready");
    // Send a prompt from inside the attached TUI over `control.sock` and verify live streamed reply!
    attached.input("hello over live attach\r");
    attached.wait_for("FIXTURE_REPLY_COMPLETED hello over live attach");

    // Detach cleanly via `/detach` — attached TUI exits while `--serve` daemon stays alive!
    attached.input("/detach\r");
    attached.finish();

    let st_after = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data.path().to_str().unwrap(),
            "--host-status",
            "--json",
        ])
        .output()
        .expect("--host-status after detach");
    assert!(st_after.status.success(), "daemon must remain alive after /detach!");
    let st_json: serde_json::Value = serde_json::from_slice(&st_after.stdout).unwrap();
    assert_eq!(st_json["sessions"].as_array().unwrap().len(), 1);

    let _ = Command::new("kill").args(["-TERM", &daemon.id().to_string()]).status();
    let _ = daemon.wait();

    // 3. Verify headless `-p` with `--export replay.html` + `--sandbox workspace` redacts secrets!
    let data2 = tempfile::tempdir().unwrap();
    let export_file = project.path().join("replay.html");
    let headless_out = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args([
            "agent",
            project.path().to_str().unwrap(),
            "--data-dir",
            data2.path().to_str().unwrap(),
            "--agent",
            "opencode",
            "--sandbox",
            "workspace",
            "--export",
            export_file.to_str().unwrap(),
            "-p",
            "audit token OPENAI_API_KEY=sk-proj-1234567890abcdefghij",
        ])
        .env("PATH", &path_env)
        .env("COLDWAVE_AGENT_PATH_ONLY", "1")
        .env("ACP_LOG", &log)
        .env("COLDWAVE_CREW_CONNECTOR", bin_dir.path().join("fixture-crew"))
        .output()
        .expect("headless --export --sandbox");
    assert!(headless_out.status.success(), "headless failed: {:?}", headless_out);
    let html = std::fs::read_to_string(&export_file).expect("replay.html written");
    assert!(html.contains("<!DOCTYPE html>"));
    assert!(!html.contains("1234567890abcdefghij"), "API key leaked into exported HTML!");
    assert!(html.contains("[REDACTED]"));
}

#[cfg(unix)]
#[test]
fn first_run_onboarding_doctor_drag_drop_and_clipboard_paste_e2e() {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    let project = tempfile::tempdir().unwrap();
    fs::create_dir_all(project.path().join("src")).unwrap();
    fs::write(project.path().join("Cargo.toml"), "[package]\nname = \"onboard-demo\"\nversion = \"0.1.0\"\n").unwrap();
    fs::write(project.path().join("src/lib.rs"), "pub fn greet() -> &'static str { \"hi\" }\n").unwrap();

    let ext_dir = tempfile::tempdir().unwrap();
    let dropped_png = ext_dir.path().join("Finder Screenshot 2026.png");
    fs::write(&dropped_png, [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]).unwrap();
    let finder_copied_log = ext_dir.path().join("finder-copied.log");
    fs::write(&finder_copied_log, "WARN: slow query 412ms\n").unwrap();

    let data = tempfile::tempdir().unwrap();
    let bin_dir = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(bin_dir.path());
    let sys_path = std::env::var("PATH").unwrap_or_default();
    let path_env = format!("{}:{sys_path}", bin_dir.path().display());

    let pair = open_pty_with_retry_size(28, 120);
    let mut cmd = CommandBuilder::new(env!("CARGO_BIN_EXE_coldwave"));
    cmd.args([
        "agent",
        project.path().to_str().unwrap(),
        "--data-dir",
        data.path().to_str().unwrap(),
        "--agent",
        "opencode",
        "--onboard",
    ]);
    cmd.env("TERM", "xterm-256color");
    cmd.env("PATH", &path_env);
    cmd.env("COLDWAVE_AGENT_PATH_ONLY", "1");
    cmd.env("ACP_LOG", &log);
    cmd.env("COLDWAVE_CREW_CONNECTOR", bin_dir.path().join("fixture-crew"));
    cmd.env("COLDWAVE_CLIPBOARD_FILE", &finder_copied_log);

    let child = pair.slave.spawn_command(cmd).unwrap();
    let writer = pair.master.take_writer().unwrap();
    let mut reader = pair.master.try_clone_reader().unwrap();
    let (send, output) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = [0; 8192];
        while let Ok(size) = reader.read(&mut buf) {
            if size == 0 || send.send(buf[..size].to_vec()).is_err() {
                break;
            }
        }
    });
    let mut session = Session {
        _turn: Turn::take(),
        pair,
        child,
        writer,
        output,
        captured: Vec::new(),
        screen: vt100::Parser::new(28u16.try_into().unwrap(), 120u16.try_into().unwrap(), 0),
    };

    // Step 1 of 3: Harness scan shows OpenCode Ready
    session.wait_for("Step 1 of 3");
    session.wait_for("OpenCode");
    session.input("\r");

    // Step 2 of 3: Theme & Safety defaults
    session.wait_for("Step 2 of 3");
    session.input("\x1b[B "); // Down to Git Isolation Default + Space to enable Safe Git Worktree
    session.wait_for("Safe Git Worktree");
    session.input("\r");

    // Step 3 of 3: Drop a Finder screenshot (with spaces!) + workspace file via Bracketed Paste!
    session.wait_for("Step 3 of 3");
    let bracketed_drop =
        format!("\x1b[200~'{}' '{}'\x1b[201~", dropped_png.display(), project.path().join("src/lib.rs").display());
    session.input(&bracketed_drop);
    session.wait_for("Multimodal Verified!");
    session.wait_for("[Image #1: Finder Screenshot 2026.png]");

    // Finish onboarding -> writes preferences.json (0600), bootstraps AGENTS.md, and opens Quick Start Launchpad!
    session.input("\r");
    session.wait_for("Quick Start & Multimodal Guide");
    session.wait_for("Starter Missions");
    session.wait_for("[Image #1]");
    assert!(project.path().join("AGENTS.md").is_file(), "onboarding should bootstrap AGENTS.md");
    let prefs_path = data.path().join("preferences.json");
    assert!(prefs_path.is_file(), "onboarding should persist preferences.json");
    assert_eq!(fs::metadata(&prefs_path).unwrap().permissions().mode() & 0o777, 0o600);

    // Clear `@src/lib.rs ` from composer (`Ctrl+A` home + `Ctrl+K` kill-to-end on non-empty draft)
    session.input("\x01\x0b");
    session.input("/paste\r");
    session.wait_for("[File #1: finder-copied.");

    session.input("/doctor\r");
    session.wait_for("Coldwave Environment & Harness Doctor (/doctor)");
    session.input("\x1b"); // Esc closes /doctor
    session.wait_for_absent("Coldwave Environment & Harness Doctor (/doctor)");
    session.wait_for("Quick Start & Multimodal Guide");
    session.input("/quit\r");
    session.finish();
}

#[cfg(unix)]
#[test]
fn cli_05_lsp_mcp_v04_gitlab_mr_autopilot_and_interactive_plan_e2e() {
    use std::fs;
    use std::io::Write;
    use std::os::unix::fs::PermissionsExt;
    use std::process::{Command, Stdio};

    let project = tempfile::tempdir().unwrap();
    fs::create_dir_all(project.path().join("src")).unwrap();
    fs::write(
        project.path().join("src/checkout.rs"),
        "/// Validates checkout cart totals.\npub fn validate_cart(total: u64) -> bool {\n    total > 0\n}\n",
    )
    .unwrap();
    Command::new("git").args(["init", "-b", "feat/checkout-plan"]).current_dir(project.path()).output().unwrap();
    Command::new("git").args(["config", "user.email", "t@example.com"]).current_dir(project.path()).output().unwrap();
    Command::new("git").args(["config", "user.name", "T"]).current_dir(project.path()).output().unwrap();
    Command::new("git")
        .args(["remote", "add", "gitlab", "https://gitlab.example.com/acme/checkout.git"])
        .current_dir(project.path())
        .output()
        .unwrap();
    Command::new("git").args(["add", "."]).current_dir(project.path()).output().unwrap();
    Command::new("git").args(["commit", "-m", "init"]).current_dir(project.path()).output().unwrap();

    // 1. Verify `--mcp-code-intel` v0.4.0 STDIO JSON-RPC server exposes 12 tools (`lsp_hover`, `lsp_references`, `lsp_code_actions`):
    let mut mcp_child = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args(["agent", project.path().to_str().unwrap(), "--mcp-code-intel"])
        .env("COLDWAVE_LSP_DISABLE", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    {
        let stdin = mcp_child.stdin.as_mut().unwrap();
        stdin
            .write_all(
                b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}\n\
                  {\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\",\"params\":{}}\n\
                  {\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"lsp_hover\",\"arguments\":{\"path\":\"src/checkout.rs\",\"line\":2,\"column\":8}}}\n",
            )
            .unwrap();
    }
    let mcp_out = mcp_child.wait_with_output().unwrap();
    assert!(mcp_out.status.success());
    let mcp_stdout = String::from_utf8_lossy(&mcp_out.stdout);
    assert!(
        mcp_stdout.contains(concat!("\"version\":\"", env!("CARGO_PKG_VERSION"), "\"")),
        "expected the package's version from MCP: {mcp_stdout}"
    );
    assert!(mcp_stdout.contains("\"lsp_hover\""));
    assert!(mcp_stdout.contains("\"lsp_references\""));
    assert!(mcp_stdout.contains("\"lsp_code_actions\""));
    assert!(mcp_stdout.contains("\"debug_adapters\""));
    assert!(mcp_stdout.contains("\"debug_session\""));
    assert!(mcp_stdout.contains("Validates checkout cart totals"));

    // 2. Drive Interactive `/plan` Card + GitLab `/mr` Autopilot inside a real PTY!
    let data = tempfile::tempdir().unwrap();
    let bin_dir = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(bin_dir.path());
    let mock_glab = bin_dir.path().join("glab");
    fs::write(
        &mock_glab,
        "#!/bin/sh\nif [ \"$1\" = \"mr\" ] && [ \"$2\" = \"create\" ]; then\n  printf 'https://gitlab.example.com/acme/checkout/-/merge_requests/99\\n'\n  exit 0\nfi\nexit 1\n",
    )
    .unwrap();
    fs::set_permissions(&mock_glab, fs::Permissions::from_mode(0o755)).unwrap();

    let sys_path = std::env::var("PATH").unwrap_or_default();
    let path_env = format!("{}:{sys_path}", bin_dir.path().display());

    let pair = open_pty_with_retry_size(28, 125);
    let mut cmd = CommandBuilder::new(env!("CARGO_BIN_EXE_coldwave"));
    cmd.args([
        "agent",
        project.path().to_str().unwrap(),
        "--data-dir",
        data.path().to_str().unwrap(),
        "--agent",
        "opencode",
    ]);
    cmd.env("TERM", "xterm-256color");
    cmd.env("PATH", &path_env);
    cmd.env("COLDWAVE_AGENT_PATH_ONLY", "1");
    cmd.env("COLDWAVE_FORGE_BIN_DIR", bin_dir.path());
    cmd.env("ACP_LOG", &log);
    cmd.env("COLDWAVE_CREW_CONNECTOR", bin_dir.path().join("fixture-crew"));

    let child = pair.slave.spawn_command(cmd).unwrap();
    let writer = pair.master.take_writer().unwrap();
    let mut reader = pair.master.try_clone_reader().unwrap();
    let (send, output) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = [0; 8192];
        while let Ok(size) = reader.read(&mut buf) {
            if size == 0 || send.send(buf[..size].to_vec()).is_err() {
                break;
            }
        }
    });
    let mut session = Session {
        _turn: Turn::take(),
        pair,
        child,
        writer,
        output,
        captured: Vec::new(),
        screen: vt100::Parser::new(28u16.try_into().unwrap(), 125u16.try_into().unwrap(), 0),
    };

    session.wait_for("Ready · /help for commands");

    // Open Interactive Plan Card with 3 inline steps, skip step #2 (`Down` + `Space`), and press `Enter` to execute!
    session.input("/plan Inspect checkout -> Skip docs -> Add cart test\r");
    session.wait_for("Interactive Plan Card · 0/3 steps");
    session.input("\x1b[B "); // Down to step #2 + Space to toggle `[–]` Skipped
    session.wait_for("Interactive Plan Card · 0/2 steps");
    session.input("\r"); // Start step-by-step checkpointed execution!
    session.wait_for("Plan 2/2 complete");

    // Create GitLab Merge Request via `/mr` on the `gitlab.example.com` remote!
    session.input("/mr --draft Checkout cart guard\r");
    session.wait_for("merge_requests/99");

    session.input("/quit\r");
    session.finish();
}

#[cfg(unix)]
#[test]
fn dragged_screenshot_with_escaped_spaces_renders_inline_image_pill_and_sends_e2e() {
    let project = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let shot_dir = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());

    let shot_path = shot_dir.path().join("Screenshot 2026-11-22 at 09.11.56.png");
    let png_bytes: [u8; 69] = [
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00,
        0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xDE, 0x00, 0x00, 0x00,
        0x0C, 0x49, 0x44, 0x41, 0x54, 0x08, 0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18,
        0xDD, 0x8D, 0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ];
    std::fs::write(&shot_path, png_bytes).unwrap();
    let escaped_drop = shot_path.to_string_lossy().replace(' ', "\\ ");

    let mut session = Session::start_agent_with_env(project.path(), data.path(), "opencode", 28, 110, &[]);
    session.wait_for("Ready · /help for commands");

    // Simulate terminal drag-and-drop via bracketed paste of shell-escaped `/var/folders/.../Screenshot\ ...png`
    session.input(&format!("\x1b[200~{escaped_drop}\x1b[201~"));
    session.wait_for("[Image #1]");
    session.input("whats this\r");

    let record = wait_for_record(&log, |r| r["event"] == "prompt" && r["text"] == "[Image #1] whats this");
    assert_eq!(record["images"], serde_json::json!(["image/png"]));
    session.wait_for("FIXTURE_REPLY_COMPLETED [Image #1] whats this");
    session.stop();
}

#[cfg(unix)]
#[test]
fn cli_06_peer_bus_pagerank_graph_file_leases_and_dev_watcher_e2e() {
    use std::fs;
    use std::io::Write;
    use std::process::{Command, Stdio};

    let project = tempfile::tempdir().unwrap();
    let collab_override = tempfile::tempdir().unwrap();
    fs::create_dir_all(project.path().join("src")).unwrap();
    fs::write(
        project.path().join("src/ledger.rs"),
        "pub struct LedgerEntry { pub amount_cents: i64 }\npub fn verify_ledger(e: &LedgerEntry) -> bool { e.amount_cents >= 0 }\n",
    )
    .unwrap();
    fs::write(
        project.path().join("src/api.rs"),
        "use crate::ledger::{LedgerEntry, verify_ledger};\npub fn post_order(e: &LedgerEntry) -> bool { verify_ledger(e) }\n",
    )
    .unwrap();

    // 1. Exercise all 6 new CLI 0.6 MCP tools over `--mcp-code-intel` v0.6.0 stdio!
    let mut mcp = Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args(["agent", project.path().to_str().unwrap(), "--mcp-code-intel"])
        .env("COLDWAVE_COLLAB_DIR", collab_override.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    {
        let stdin = mcp.stdin.as_mut().unwrap();
        writeln!(stdin, r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{}}}}"#).unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{{"name":"send_peer_message","arguments":{{"from":"backend","to":"frontend","kind":"schema","body":"LedgerEntry uses amount_cents"}}}}}}"#
        )
        .unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{{"name":"read_peer_inbox","arguments":{{"agentId":"frontend","unreadOnly":true}}}}}}"#
        )
        .unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{{"name":"repo_graph","arguments":{{"focusFile":"src/ledger.rs"}}}}}}"#
        )
        .unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{{"name":"claim_files","arguments":{{"owner":"backend","paths":["src/ledger.rs"],"reason":"adding currency"}}}}}}"#
        )
        .unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{{"name":"claim_files","arguments":{{"owner":"frontend","paths":["src/ledger.rs"]}}}}}}"#
        )
        .unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{{"name":"release_files","arguments":{{"owner":"backend"}}}}}}"#
        )
        .unwrap();
    }
    let mcp_out = mcp.wait_with_output().unwrap();
    assert!(mcp_out.status.success());
    let lines: Vec<serde_json::Value> = String::from_utf8_lossy(&mcp_out.stdout)
        .lines()
        .map(|l| serde_json::from_str(l).expect("valid MCP JSON"))
        .collect();
    assert_eq!(lines[0]["result"]["serverInfo"]["version"], env!("CARGO_PKG_VERSION"));
    assert!(lines[1]["result"]["content"][0]["text"].as_str().unwrap().contains("bus-0001"));
    assert!(lines[2]["result"]["content"][0]["text"].as_str().unwrap().contains("LedgerEntry uses amount_cents"));
    assert!(lines[3]["result"]["content"][0]["text"].as_str().unwrap().contains("src/api.rs"));
    assert!(lines[4]["result"]["content"][0]["text"].as_str().unwrap().contains("\"granted\": true"));
    assert!(lines[5]["result"]["content"][0]["text"].as_str().unwrap().contains("\"granted\": false"));
    assert!(lines[6]["result"]["content"][0]["text"].as_str().unwrap().contains("\"releasedCount\":1"));

    // 2. Drive `/watch`, `@logs` injection, `/bus`, and `/graph` inside a real interactive PTY!
    let data = tempfile::tempdir().unwrap();
    let log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent_with_env(
        project.path(),
        data.path(),
        "opencode",
        30,
        120,
        &[("COLDWAVE_COLLAB_DIR", collab_override.path().as_os_str())],
    );
    session.wait_for("Ready · /help for commands");

    // Start background watcher emitting build output, then send prompt with `@logs`!
    session.input("/watch echo WATCH_SERVER_READY_3000\r");
    session.wait_for("Watching `echo WATCH_SERVER_READY_3000`");
    std::thread::sleep(std::time::Duration::from_millis(250));
    session.input("Check server @logs\r");
    let prompt_rec = wait_for_record(&log, |r| {
        r["event"] == "prompt" && r["text"].as_str().is_some_and(|t| t.contains("WATCH_SERVER_READY_3000"))
    });
    assert!(prompt_rec["text"].as_str().unwrap().contains("<dev_watch_logs"));

    // Open `/graph repo` modal inside the real PTY and verify PageRank RepoMap renders `src/ledger.rs`!
    session.input("/graph repo\r");
    session.wait_for("PageRank Architectural RepoMap");
    session.wait_for("src/ledger.rs");
    session.input("\x1b"); // Esc closes /graph
    session.wait_for_absent("PageRank Architectural RepoMap");

    // 3. Open a SECOND simultaneous interactive terminal on the exact same project & data_dir
    //    while `session` (#1) is still live — must launch cleanly on slot #2 with zero owner.lock error!
    let mut second_terminal = Session::start_agent_with_env(
        project.path(),
        data.path(),
        "opencode",
        28,
        128,
        &[("COLDWAVE_COLLAB_DIR", collab_override.path().as_os_str())],
    );
    second_terminal.wait_for("Parallel terminal #2 ready");
    second_terminal.wait_for("⧉ #2");
    second_terminal.stop();

    session.stop();
}

#[test]
fn cli_07_bento_studio_live_pty_git_dock_and_mcp_pty_bridge_e2e() {
    let project = tempfile::tempdir().unwrap();
    std::process::Command::new("git").args(["init", "-b", "main"]).current_dir(project.path()).output().unwrap();
    std::fs::create_dir_all(project.path().join("demo")).unwrap();
    std::fs::write(project.path().join("demo/hello.sh"), "#!/bin/sh\nprintf 'BENTO_PTY_LIVE_OK\\n'\n").unwrap();
    let collab_override = tempfile::tempdir().unwrap();

    // 1. Exercise MCP v0.7.0 `open_pty_pane` + `send_pty_keys` + `read_pty_screen`
    let mut mcp = std::process::Command::new(env!("CARGO_BIN_EXE_coldwave"))
        .args(["--mcp-code-intel", project.path().to_str().unwrap()])
        .env("COLDWAVE_COLLAB_DIR", collab_override.path())
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .unwrap();
    {
        use std::io::Write;
        let stdin = mcp.stdin.as_mut().unwrap();
        writeln!(stdin, r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{}}}}"#).unwrap();
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{{"name":"open_pty_pane","arguments":{{"command":"sh demo/hello.sh","title":"hello-demo"}}}}}}"#
        )
        .unwrap();
        stdin.flush().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(350));
        writeln!(
            stdin,
            r#"{{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{{"name":"read_pty_screen","arguments":{{}}}}}}"#
        )
        .unwrap();
    }
    let mcp_out = mcp.wait_with_output().unwrap();
    assert!(mcp_out.status.success());
    let lines: Vec<serde_json::Value> = String::from_utf8_lossy(&mcp_out.stdout)
        .lines()
        .map(|l| serde_json::from_str(l).expect("valid MCP JSON"))
        .collect();
    assert_eq!(lines[0]["result"]["serverInfo"]["version"], env!("CARGO_PKG_VERSION"));
    let screen_txt = lines[2]["result"]["content"][0]["text"].as_str().unwrap();
    assert!(
        screen_txt.contains("BENTO_PTY_LIVE_OK"),
        "expected MCP read_pty_screen to capture live PTY output:\n{screen_txt}"
    );

    // 2. Drive Bento Studio (`/bento`, `/term`, Double-Esc Zero-Trap, `/bento off`) inside a real 144x34 PTY!
    let data = tempfile::tempdir().unwrap();
    let _log = install_offline_fixtures(project.path());
    let mut session = Session::start_agent_with_env(
        project.path(),
        data.path(),
        "opencode",
        34,
        144,
        &[("COLDWAVE_COLLAB_DIR", collab_override.path().as_os_str())],
    );
    session.wait_for("Ready · /help for commands");
    session.wait_for("◫ Studio");

    session.input("/term sh -c \"printf 'BENTO_PTY_LIVE_OK\\n'; sleep 10\"\r");
    session.wait_for("← Classic");
    session.wait_for("hello.sh");
    session.wait_for("BENTO_PTY_LIVE_OK");

    // Double-Esc returns focus cleanly from a LIVE running PTY to Agent Composer so `/bento off` & `/quit` work immediately!
    session.wait_for("Esc×2");
    session.input("\x1b");
    std::thread::sleep(std::time::Duration::from_millis(60));
    session.input("\x1b");
    session.wait_for("Focus Terminal");
    session.input("/bento off\r");
    session.wait_for("Returned to classic single-pane");

    session.stop();
}

#[test]
fn a_program_started_beside_a_test_is_stopped_when_the_test_fails() {
    use std::process::{Command, Stdio};
    let started = std::thread::spawn(|| {
        let program = Command::new("sleep").arg("600").spawn().map(Reaped).unwrap();
        let id = program.id();
        std::panic::resume_unwind(Box::new(id));
    })
    .join()
    .unwrap_err();
    let id = *started.downcast::<u32>().unwrap();
    // Signal 0 asks only whether the process is there.
    let alive = Command::new("kill").args(["-0", &id.to_string()]).stderr(Stdio::null()).status().unwrap().success();
    assert!(!alive, "process {id} outlived the test that started it");
}
