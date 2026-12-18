//! Private `0600` Unix control socket IPC (`control.sock`), persistent headless `--serve`
//! workspace host daemon, live interactive `--attach` TUI streaming, and explicit
//! Single-Writer Lease (`/takeover`) across local Terminal and Desktop IDE clients.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use ide_agent::{AgentEntry, AgentEvent, AgentModelCatalog, AgentProvider, AgentTask};
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriterLease {
    pub holder_id: String,
    pub holder_label: String,
    pub acquired_ms: u64,
}

impl WriterLease {
    pub fn new(holder_id: impl Into<String>, holder_label: impl Into<String>) -> Self {
        let acquired_ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        Self { holder_id: holder_id.into(), holder_label: holder_label.into(), acquired_ms }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSessionBrief {
    pub id: String,
    pub provider: String,
    pub title: String,
    pub status: String,
    pub branch: Option<String>,
    pub worktree: bool,
    pub pending_approval: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatusSnapshot {
    pub pid: u32,
    pub mode: String,
    pub project: String,
    pub active_session: Option<String>,
    pub writer_lease: WriterLease,
    pub pending_approvals: usize,
    pub sessions: Vec<LiveSessionBrief>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachHydration {
    pub status: HostStatusSnapshot,
    pub latest_seq: u64,
    #[serde(default)]
    pub default_provider: String,
    pub providers: Vec<AgentProvider>,
    pub catalogs: Vec<AgentModelCatalog>,
    pub tasks: Vec<AgentTask>,
    pub histories: BTreeMap<String, Vec<AgentEntry>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "frame", rename_all = "camelCase")]
pub enum AttachStreamFrame {
    Event { seq: u64, event: Box<AgentEvent> },
    Lease { writer_lease: WriterLease },
    Closing,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum ControlRequest {
    Ping,
    Status,
    Hydrate,
    Subscribe {
        #[serde(default)]
        after_seq: u64,
    },
    Send {
        #[serde(default)]
        session: Option<String>,
        text: String,
        #[serde(default)]
        steer: bool,
    },
    Spawn {
        provider: String,
        text: String,
        #[serde(default)]
        worktree: bool,
    },
    Cancel {
        task: String,
    },
    RespondPermission {
        task: String,
        permission: u32,
        #[serde(default)]
        option: Option<String>,
    },
    AnswerQuestion {
        task: String,
        question: String,
        #[serde(default)]
        answer: Option<String>,
    },
    TakeLease {
        holder_id: String,
        holder_label: String,
    },
    DesktopHandoff {
        #[serde(default)]
        rel_path: Option<String>,
        #[serde(default)]
        line: Option<u32>,
    },
    Shutdown,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<HostStatusSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hydration: Option<AttachHydration>,
}

impl ControlResponse {
    pub fn ok_msg(msg: impl Into<String>, task_id: Option<String>) -> Self {
        Self { ok: true, message: Some(msg.into()), task_id, status: None, hydration: None }
    }

    pub fn err(msg: impl Into<String>) -> Self {
        Self { ok: false, message: Some(msg.into()), task_id: None, status: None, hydration: None }
    }
}

/// Computes a `sun_path`-safe (`<= 100` bytes on macOS) private `0600` control socket path for `state_dir`.
pub fn control_socket_path(state_dir: &Path) -> PathBuf {
    let direct = state_dir.join("control.sock");
    if direct.as_os_str().len() <= 96 {
        return direct;
    }
    let hash = blake3::hash(state_dir.as_os_str().as_encoded_bytes()).to_hex();
    #[cfg(unix)]
    let uid = unsafe { libc::geteuid() };
    #[cfg(not(unix))]
    let uid = 0u32;
    let short_dir = std::env::temp_dir().join(format!("tc-{uid}"));
    let _ = std::fs::create_dir_all(&short_dir);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&short_dir, std::fs::Permissions::from_mode(0o700));
    }
    short_dir.join(format!("{}.sock", &hash.as_str()[..16]))
}

struct HostInner {
    status: HostStatusSnapshot,
    latest_seq: u64,
    default_provider: String,
    providers: Vec<AgentProvider>,
    catalogs: Vec<AgentModelCatalog>,
    tasks: Vec<AgentTask>,
    histories: BTreeMap<String, Vec<AgentEntry>>,
}

#[derive(Clone)]
pub struct SharedHostState {
    inner: Arc<Mutex<HostInner>>,
    stream_tx: broadcast::Sender<AttachStreamFrame>,
}

impl SharedHostState {
    pub fn new(mode: &str, project: &str, lease: WriterLease) -> Self {
        let (stream_tx, _) = broadcast::channel(1024);
        Self {
            inner: Arc::new(Mutex::new(HostInner {
                status: HostStatusSnapshot {
                    pid: std::process::id(),
                    mode: mode.to_owned(),
                    project: project.to_owned(),
                    active_session: None,
                    writer_lease: lease,
                    pending_approvals: 0,
                    sessions: Vec::new(),
                },
                latest_seq: 0,
                default_provider: "codex".into(),
                providers: Vec::new(),
                catalogs: Vec::new(),
                tasks: Vec::new(),
                histories: BTreeMap::new(),
            })),
            stream_tx,
        }
    }

    pub fn update(&self, active_session: Option<String>, pending_approvals: usize, sessions: Vec<LiveSessionBrief>) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.status.active_session = active_session;
        guard.status.pending_approvals = pending_approvals;
        guard.status.sessions = sessions;
    }

    pub fn update_hydration(
        &self,
        default_provider: String,
        providers: Vec<AgentProvider>,
        catalogs: Vec<AgentModelCatalog>,
        tasks: Vec<AgentTask>,
        histories: BTreeMap<String, Vec<AgentEntry>>,
    ) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.default_provider = default_provider;
        guard.providers = providers;
        guard.catalogs = catalogs;
        guard.tasks = tasks;
        guard.histories = histories;
    }

    pub fn push_agent_event(&self, event: AgentEvent) {
        let seq = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.latest_seq = guard.latest_seq.saturating_add(1);
            guard.latest_seq
        };
        let _ = self.stream_tx.send(AttachStreamFrame::Event { seq, event: Box::new(event) });
    }

    pub fn set_lease(&self, lease: WriterLease) {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).status.writer_lease = lease.clone();
        let _ = self.stream_tx.send(AttachStreamFrame::Lease { writer_lease: lease });
    }

    pub fn notify_closing(&self) {
        let _ = self.stream_tx.send(AttachStreamFrame::Closing);
    }

    pub fn snapshot(&self) -> HostStatusSnapshot {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).status.clone()
    }

    pub fn hydration(&self) -> AttachHydration {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        AttachHydration {
            status: guard.status.clone(),
            latest_seq: guard.latest_seq,
            default_provider: guard.default_provider.clone(),
            providers: guard.providers.clone(),
            catalogs: guard.catalogs.clone(),
            tasks: guard.tasks.clone(),
            histories: guard.histories.clone(),
        }
    }

    pub fn subscribe_stream(&self) -> broadcast::Receiver<AttachStreamFrame> {
        self.stream_tx.subscribe()
    }
}

/// Sends one synchronous IPC request to a running workspace host (`--serve` or live TUI) at `sock`.
#[cfg(unix)]
pub fn send_control_request_at_socket(sock: &Path, req: &ControlRequest) -> Result<ControlResponse, String> {
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::net::UnixStream;

    if !sock.exists() {
        return Err(
            "No live workspace host is running for this project (start `coldwave agent --serve` or open TUI).".into()
        );
    }
    let mut stream =
        UnixStream::connect(sock).map_err(|_| "No live workspace host is listening for this project.".to_owned())?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(8)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(8)));

    let mut line = serde_json::to_vec(req).map_err(|e| e.to_string())?;
    line.push(b'\n');
    stream.write_all(&line).map_err(|e| format!("Failed to send IPC request: {e}"))?;
    stream.flush().map_err(|e| format!("Failed to flush IPC request: {e}"))?;

    let mut reader = BufReader::new(stream);
    let mut reply_line = String::new();
    reader.read_line(&mut reply_line).map_err(|e| format!("Failed reading IPC response: {e}"))?;
    serde_json::from_str::<ControlResponse>(reply_line.trim())
        .map_err(|e| format!("Invalid IPC response from workspace host: {e}"))
}

#[cfg(unix)]
pub fn send_control_request(state_dir: &Path, req: &ControlRequest) -> Result<ControlResponse, String> {
    let sock = control_socket_path(state_dir);
    send_control_request_at_socket(&sock, req)
}

#[cfg(not(unix))]
pub fn send_control_request_at_socket(_sock: &Path, _req: &ControlRequest) -> Result<ControlResponse, String> {
    Err("Unix control socket IPC is only supported on Unix platforms.".into())
}

#[cfg(not(unix))]
pub fn send_control_request(_state_dir: &Path, _req: &ControlRequest) -> Result<ControlResponse, String> {
    Err("Unix control socket IPC is only supported on Unix platforms.".into())
}

/// Opens a persistent streaming subscription to `sock`, returning initial `AttachHydration`
/// and an async receiver of `AttachStreamFrame` updates.
#[cfg(unix)]
pub async fn connect_attach_stream(
    sock: &Path,
) -> Result<(AttachHydration, tokio::sync::mpsc::UnboundedReceiver<AttachStreamFrame>), String> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    let stream = tokio::net::UnixStream::connect(sock).await.map_err(|_| {
        "No live workspace host is listening for `--attach` (start `coldwave agent --serve` first).".to_owned()
    })?;
    let (rd, mut wr) = stream.into_split();
    let mut req_bytes = serde_json::to_vec(&ControlRequest::Subscribe { after_seq: 0 }).map_err(|e| e.to_string())?;
    req_bytes.push(b'\n');
    wr.write_all(&req_bytes).await.map_err(|e| format!("Failed sending Subscribe request: {e}"))?;
    wr.flush().await.map_err(|e| format!("Failed flushing Subscribe request: {e}"))?;

    let mut lines = BufReader::new(rd).lines();
    let first = tokio::time::timeout(Duration::from_secs(8), lines.next_line())
        .await
        .map_err(|_| "Timed out waiting for workspace host hydration.".to_owned())?
        .map_err(|e| format!("Socket read error: {e}"))?
        .ok_or_else(|| "Workspace host closed connection before hydration.".to_owned())?;
    let resp: ControlResponse =
        serde_json::from_str(first.trim()).map_err(|e| format!("Invalid attach handshake JSON: {e}"))?;
    if !resp.ok {
        return Err(resp.message.unwrap_or_else(|| "Workspace host rejected attach.".into()));
    }
    let hydration = resp.hydration.ok_or_else(|| "Workspace host returned empty hydration.".to_owned())?;

    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    tokio::spawn(async move {
        let _keep_wr = wr;
        while let Ok(Some(line)) = lines.next_line().await {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(frame) = serde_json::from_str::<AttachStreamFrame>(trimmed) {
                let is_closing = matches!(frame, AttachStreamFrame::Closing);
                if tx.send(frame).is_err() || is_closing {
                    break;
                }
            }
        }
    });

    Ok((hydration, rx))
}

#[cfg(not(unix))]
pub async fn connect_attach_stream(
    _sock: &Path,
) -> Result<(AttachHydration, tokio::sync::mpsc::UnboundedReceiver<AttachStreamFrame>), String> {
    Err("Live socket `--attach` is only supported on Unix platforms.".into())
}

/// Starts a private `0600` Unix domain socket listener forwarding external CLI & attached TUI commands
/// into the running TUI or `--serve` host event loop, and streaming live `Subscribe` frames.
#[cfg(unix)]
pub fn spawn_control_listener(
    state_dir: &Path,
    host_state: SharedHostState,
    tx: tokio::sync::mpsc::UnboundedSender<ControlRequest>,
) -> Option<ControlSocketGuard> {
    use std::os::unix::fs::PermissionsExt;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    let sock_path = control_socket_path(state_dir);
    if sock_path.exists() {
        // Never steal a live socket; remove only stale dead sockets.
        if std::os::unix::net::UnixStream::connect(&sock_path).is_ok() {
            return None;
        }
        let _ = std::fs::remove_file(&sock_path);
    }
    let std_listener = std::os::unix::net::UnixListener::bind(&sock_path).ok()?;
    let _ = std::fs::set_permissions(&sock_path, std::fs::Permissions::from_mode(0o600));
    std_listener.set_nonblocking(true).ok()?;
    let listener = tokio::net::UnixListener::from_std(std_listener).ok()?;

    let join = tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let host_state = host_state.clone();
            let tx = tx.clone();
            tokio::spawn(async move {
                let (rd, mut wr) = stream.into_split();
                let mut lines = BufReader::new(rd).lines();
                let Ok(Ok(Some(raw))) = tokio::time::timeout(Duration::from_secs(5), lines.next_line()).await else {
                    return;
                };
                if raw.len() > 256 * 1024 {
                    let resp = ControlResponse::err("Control payload exceeds 256 KB limit.");
                    if let Ok(mut bytes) = serde_json::to_vec(&resp) {
                        bytes.push(b'\n');
                        let _ = wr.write_all(&bytes).await;
                    }
                    return;
                }
                match serde_json::from_str::<ControlRequest>(raw.trim()) {
                    Ok(ControlRequest::Subscribe { .. }) => {
                        let mut sub_rx = host_state.subscribe_stream();
                        let initial = ControlResponse {
                            ok: true,
                            message: None,
                            task_id: host_state.snapshot().active_session,
                            status: None,
                            hydration: Some(host_state.hydration()),
                        };
                        let Ok(mut init_bytes) = serde_json::to_vec(&initial) else {
                            return;
                        };
                        init_bytes.push(b'\n');
                        if wr.write_all(&init_bytes).await.is_err() || wr.flush().await.is_err() {
                            return;
                        }
                        loop {
                            match sub_rx.recv().await {
                                Ok(frame) => {
                                    let closing = matches!(frame, AttachStreamFrame::Closing);
                                    let Ok(mut frame_bytes) = serde_json::to_vec(&frame) else {
                                        continue;
                                    };
                                    frame_bytes.push(b'\n');
                                    if wr.write_all(&frame_bytes).await.is_err() || wr.flush().await.is_err() || closing
                                    {
                                        break;
                                    }
                                }
                                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                                Err(broadcast::error::RecvError::Closed) => break,
                            }
                        }
                    }
                    other => {
                        let reply = match other {
                            Ok(ControlRequest::Ping) => ControlResponse::ok_msg("pong", None),
                            Ok(ControlRequest::Status) => ControlResponse {
                                ok: true,
                                message: None,
                                task_id: host_state.snapshot().active_session,
                                status: Some(host_state.snapshot()),
                                hydration: None,
                            },
                            Ok(ControlRequest::Hydrate) => ControlResponse {
                                ok: true,
                                message: None,
                                task_id: host_state.snapshot().active_session,
                                status: None,
                                hydration: Some(host_state.hydration()),
                            },
                            Ok(req @ ControlRequest::TakeLease { .. }) => {
                                if let ControlRequest::TakeLease { ref holder_id, ref holder_label } = req {
                                    host_state.set_lease(WriterLease::new(holder_id.clone(), holder_label.clone()));
                                }
                                let _ = tx.send(req);
                                ControlResponse {
                                    ok: true,
                                    message: Some("Writer lease acquired.".into()),
                                    task_id: None,
                                    status: Some(host_state.snapshot()),
                                    hydration: None,
                                }
                            }
                            Ok(req @ ControlRequest::Send { .. }) => {
                                let snap = host_state.snapshot();
                                let resolved = if let ControlRequest::Send { ref session, .. } = req {
                                    resolve_session_id(&snap, session.as_deref())
                                } else {
                                    None
                                };
                                if tx.send(req).is_ok() {
                                    ControlResponse::ok_msg("Dispatched prompt to live workspace host.", resolved)
                                } else {
                                    ControlResponse::err("Workspace host is shutting down.")
                                }
                            }
                            Ok(req @ ControlRequest::Spawn { .. })
                            | Ok(req @ ControlRequest::Cancel { .. })
                            | Ok(req @ ControlRequest::RespondPermission { .. })
                            | Ok(req @ ControlRequest::AnswerQuestion { .. })
                            | Ok(req @ ControlRequest::DesktopHandoff { .. }) => {
                                if tx.send(req).is_ok() {
                                    ControlResponse::ok_msg("Dispatched action to live workspace host.", None)
                                } else {
                                    ControlResponse::err("Workspace host is shutting down.")
                                }
                            }
                            Ok(ControlRequest::Shutdown) => {
                                let _ = tx.send(ControlRequest::Shutdown);
                                ControlResponse::ok_msg("Shutting down workspace host.", None)
                            }
                            Ok(ControlRequest::Subscribe { .. }) => unreachable!(),
                            Err(e) => ControlResponse::err(format!("Malformed control request: {e}")),
                        };
                        if let Ok(mut bytes) = serde_json::to_vec(&reply) {
                            bytes.push(b'\n');
                            let _ = wr.write_all(&bytes).await;
                            let _ = wr.flush().await;
                        }
                    }
                }
            });
        }
    });

    Some(ControlSocketGuard { path: sock_path, join })
}

#[cfg(not(unix))]
pub fn spawn_control_listener(
    _state_dir: &Path,
    _host_state: SharedHostState,
    _tx: tokio::sync::mpsc::UnboundedSender<ControlRequest>,
) -> Option<ControlSocketGuard> {
    None
}

pub fn resolve_session_id(snap: &HostStatusSnapshot, selector: Option<&str>) -> Option<String> {
    let sel = selector.map(str::trim).filter(|s| !s.is_empty() && *s != "latest" && *s != "active");
    match sel {
        None => snap.active_session.clone().or_else(|| snap.sessions.first().map(|s| s.id.clone())),
        Some(prefix) => snap
            .sessions
            .iter()
            .find(|s| s.id == prefix || s.id.starts_with(prefix) || s.provider.eq_ignore_ascii_case(prefix))
            .map(|s| s.id.clone()),
    }
}

pub struct ControlSocketGuard {
    path: PathBuf,
    join: tokio::task::JoinHandle<()>,
}

impl Drop for ControlSocketGuard {
    fn drop(&mut self) {
        self.join.abort();
        let _ = std::fs::remove_file(&self.path);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[tokio::test]
    async fn private_control_socket_handles_status_send_and_writer_lease_safely() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let state =
            SharedHostState::new("daemon", "/workspace/demo", WriterLease::new("daemon-0", "Background Daemon"));
        state.update(
            Some("sess-alpha-123".into()),
            1,
            vec![LiveSessionBrief {
                id: "sess-alpha-123".into(),
                provider: "codex".into(),
                title: "Refactor router".into(),
                status: "Ready".into(),
                branch: Some("agent/refactor".into()),
                worktree: true,
                pending_approval: Some("Run cargo test".into()),
            }],
        );
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let _guard = spawn_control_listener(dir.path(), state.clone(), tx).expect("bind control socket");

        let sock = control_socket_path(dir.path());
        let mode = std::fs::metadata(&sock).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "control socket must be mode 0600");

        let dir_path = dir.path().to_path_buf();
        let status_resp =
            tokio::task::spawn_blocking(move || send_control_request(&dir_path, &ControlRequest::Status).unwrap())
                .await
                .unwrap();
        assert!(status_resp.ok);
        let snap = status_resp.status.unwrap();
        assert_eq!(snap.pending_approvals, 1);
        assert_eq!(snap.sessions[0].id, "sess-alpha-123");

        let dir_path2 = dir.path().to_path_buf();
        let send_resp = tokio::task::spawn_blocking(move || {
            send_control_request(
                &dir_path2,
                &ControlRequest::Send {
                    session: Some("sess-alpha".into()),
                    text: "Follow up from CLI".into(),
                    steer: false,
                },
            )
            .unwrap()
        })
        .await
        .unwrap();
        assert!(send_resp.ok);
        assert_eq!(send_resp.task_id.as_deref(), Some("sess-alpha-123"));
        assert!(matches!(rx.recv().await, Some(ControlRequest::Send { text, .. }) if text == "Follow up from CLI"));

        // Verify live `Subscribe` streaming + `Lease` & `Event` frames over control.sock!
        let (hydration, mut sub_rx) = connect_attach_stream(&sock).await.unwrap();
        assert_eq!(hydration.status.sessions[0].id, "sess-alpha-123");

        let dir_path3 = dir.path().to_path_buf();
        let lease_resp = tokio::task::spawn_blocking(move || {
            send_control_request(
                &dir_path3,
                &ControlRequest::TakeLease { holder_id: "tui-client-2".into(), holder_label: "Warp Terminal".into() },
            )
            .unwrap()
        })
        .await
        .unwrap();
        assert_eq!(lease_resp.status.unwrap().writer_lease.holder_label, "Warp Terminal");

        let streamed = tokio::time::timeout(Duration::from_secs(2), sub_rx.recv()).await.unwrap().unwrap();
        assert!(
            matches!(streamed, AttachStreamFrame::Lease { writer_lease } if writer_lease.holder_label == "Warp Terminal")
        );

        state.push_agent_event(AgentEvent::Removed { id: "sess-alpha-123".into() });
        let ev_frame = tokio::time::timeout(Duration::from_secs(2), sub_rx.recv()).await.unwrap().unwrap();
        assert!(matches!(ev_frame, AttachStreamFrame::Event { seq: 1, .. }));
    }
}
