use super::*;
use serde_json::json;

fn frame(channel: Channel, parent: &str, kind: &str, content: Value) -> Frame {
    Frame { channel, parent: parent.into(), kind: kind.into(), content, bytes: 1, _permit: None }
}

#[test]
fn completion_requires_both_channels_in_either_order_and_ignores_old_requests() {
    for idle_first in [false, true] {
        let mut completion = Completion::default();
        let idle = frame(Channel::Iopub, "current", "status", json!({"execution_state":"idle"}));
        let reply = frame(Channel::Shell, "current", "execute_reply", json!({"status":"error","execution_count":7}));
        let old_idle = frame(Channel::Iopub, "old-generation", "status", json!({"execution_state":"idle"}));
        let old_reply =
            frame(Channel::Shell, "old-generation", "execute_reply", json!({"status":"ok","execution_count":99}));
        completion.observe(&old_reply, "current").unwrap();
        completion.observe(&old_idle, "current").unwrap();
        assert!(!completion.complete());
        let (first, second) = if idle_first { (&idle, &reply) } else { (&reply, &idle) };
        completion.observe(first, "current").unwrap();
        assert!(!completion.complete(), "one channel cannot finalize execution");
        completion.observe(second, "current").unwrap();
        assert!(completion.complete());
        let result = completion.reply.unwrap();
        assert_eq!(result.status, "error");
        assert_eq!(result.execution_count, Some(7));
    }
}

#[test]
fn wrong_channel_cannot_forge_execution_completion() {
    let mut completion = Completion::default();
    completion
        .observe(&frame(Channel::Iopub, "run", "execute_reply", json!({"status":"ok","execution_count":2})), "run")
        .unwrap();
    completion.observe(&frame(Channel::Shell, "run", "status", json!({"execution_state":"idle"})), "run").unwrap();
    assert!(!completion.complete());
    assert!(completion.reply.is_none());
    assert!(!completion.idle);
}

#[test]
fn malformed_reply_is_rejected_instead_of_reported_as_success() {
    for content in [
        json!({"status":"unexpected"}),
        json!({"execution_count":1}),
        json!({"status":"ok","execution_count":-1}),
        json!({"status":"ok","execution_count":4294967296_u64}),
    ] {
        let mut completion = Completion::default();
        let error = completion.observe(&frame(Channel::Shell, "run", "execute_reply", content), "run").unwrap_err();
        assert_eq!(error.kind, ide_core::error::ErrorKind::Protocol);
        assert!(!completion.complete());
    }
}

#[test]
fn output_budget_stops_at_byte_or_message_boundary_without_wrapping() {
    let mut bytes = Budget::default();
    bytes.add(MAX_OUTPUT_BYTES).unwrap();
    assert_eq!(bytes.add(1).unwrap_err().kind, ide_core::error::ErrorKind::Unavailable);
    let mut messages = Budget::default();
    for _ in 0..MAX_OUTPUT_MESSAGES {
        messages.add(0).unwrap();
    }
    assert_eq!(messages.add(0).unwrap_err().kind, ide_core::error::ErrorKind::Unavailable);
    let mut overflow = Budget::default();
    assert_eq!(overflow.add(usize::MAX).unwrap_err().kind, ide_core::error::ErrorKind::Unavailable);
    assert_eq!(overflow.add(1).unwrap_err().kind, ide_core::error::ErrorKind::Unavailable);
}

// These fake interpreters never bind their reserved ports. Keep their connection
// attempts separate so another fixture cannot temporarily reserve the same port.
#[cfg(unix)]
static STARTUP_TESTS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[cfg(unix)]
fn startup_python(root: &std::path::Path, source: &str) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    let path = root.join("python");
    std::fs::write(&path, format!("#!/bin/sh\n{source}\n")).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path
}

#[cfg(unix)]
#[tokio::test]
async fn child_exit_before_socket_bind_fails_promptly_with_stderr() {
    let _serial = STARTUP_TESTS.lock().await;
    let root = tempfile::tempdir().unwrap();
    let runtime = root.path().join("runtime");
    let python = startup_python(root.path(), "echo 'No module named ipykernel_launcher' >&2\nexit 23");
    let statuses = Arc::new(Mutex::new(Vec::new()));
    let sink = statuses.clone();
    let (running, ready) = Running::spawn(
        runtime.clone(),
        root.path().join("example.ipynb"),
        python,
        Arc::new(move |_, state, _| sink.lock().push(state)),
    );
    let result = tokio::time::timeout(Duration::from_secs(2), ready).await;
    running.shutdown().await;
    let error = result.expect("child death must not wait for the 30-second startup timeout").unwrap().unwrap_err();
    assert!(error.message.contains("kernel exited"), "{}", error.message);
    assert!(error.message.contains("No module named ipykernel_launcher"), "{}", error.message);
    assert!(!error.message.contains("startup timed out"), "{}", error.message);
    assert_eq!(std::fs::read_dir(runtime).unwrap().count(), 0);
    assert!(!statuses.lock().contains(&KernelState::Busy));
}

#[cfg(unix)]
#[tokio::test]
async fn child_death_is_observed_while_any_socket_connection_is_pending() {
    let _serial = STARTUP_TESTS.lock().await;
    for pending in 0..3 {
        let root = tempfile::tempdir().unwrap();
        let runtime = root.path().join("runtime");
        let python = startup_python(root.path(), "sleep 0.1\necho 'connection-phase-exit' >&2\nexit 24");
        let (mut process, _) = Process::spawn(&runtime, &root.path().join("example.ipynb"), &python).await.unwrap();
        let connection = |index| async move {
            if index == pending { std::future::pending::<IdeResult<()>>().await } else { Ok(()) }
        };
        let connections = async { tokio::try_join!(connection(0), connection(1), connection(2)) };
        let result = tokio::time::timeout(Duration::from_secs(2), connect_while_alive(&mut process, connections)).await;
        process.shutdown().await;
        drop(process);
        let error = result.expect("one pending socket must not hide child death").unwrap_err();
        assert!(error.message.contains("connection-phase-exit"), "socket {pending}: {}", error.message);
        assert_eq!(std::fs::read_dir(runtime).unwrap().count(), 0);
    }
}

#[cfg(unix)]
#[tokio::test]
async fn cancelling_startup_cleans_pending_sockets_and_owned_process() {
    let _serial = STARTUP_TESTS.lock().await;
    let root = tempfile::tempdir().unwrap();
    let runtime = root.path().join("runtime");
    let python = startup_python(root.path(), "echo $$ > owned.pid\nwhile :; do sleep 1; done");
    let statuses = Arc::new(Mutex::new(Vec::new()));
    let sink = statuses.clone();
    let (running, ready) = Running::spawn(
        runtime.clone(),
        root.path().join("example.ipynb"),
        python,
        Arc::new(move |_, state, message| sink.lock().push((state, message))),
    );
    let started = tokio::time::timeout(Duration::from_secs(5), async {
        while !root.path().join("owned.pid").exists() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    if started.is_err() {
        running.shutdown().await;
        panic!("fixture child did not start: {:?}", statuses.lock());
    }
    let pid: i32 = std::fs::read_to_string(root.path().join("owned.pid")).unwrap().trim().parse().unwrap();
    tokio::time::timeout(Duration::from_secs(2), running.shutdown())
        .await
        .expect("startup cancellation must be bounded");
    let error = ready.await.unwrap().unwrap_err();
    assert_eq!(error.kind, ide_core::error::ErrorKind::Cancelled);
    tokio::time::timeout(Duration::from_secs(2), async {
        // SAFETY: signal zero only checks the child PID captured from this test's private directory.
        while unsafe { libc::kill(pid, 0) } == 0 {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("owned interpreter must be reaped");
    assert_eq!(std::fs::read_dir(runtime).unwrap().count(), 0);
}
