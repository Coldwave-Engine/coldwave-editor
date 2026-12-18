//! Sessions the user started outside OpenIDEA (a terminal, another editor, the CLI):
//! scanned so they can be listed and imported as tasks instead of re-explained (#312).
//!
//! Only the native providers keep transcripts on disk in a readable form: Claude Code
//! (`<config>/projects/*/<id>.jsonl`, see `native::claude::history`) and Codex
//! (`<home>/.codex/sessions/**`, rollout files with a `session_meta` line, named in
//! `<home>/.codex/session_index.jsonl`).

use super::native::claude::history;
use crate::{Shared, acp, client_info};
use serde::Serialize;
use serde_json::{Value, json};
use specta::Type;
use std::collections::{HashMap, HashSet};
use std::io::BufRead;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// A session on this machine that no task holds yet.
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalSession {
    /// The [`crate::AgentProvider`] id that owns it.
    pub provider: String,
    /// The id resuming it names (`--resume`, `thread/resume`).
    pub session_id: String,
    pub title: String,
    /// Where it ran, when the transcript names one.
    pub cwd: Option<String>,
    /// File modification time, ms since the epoch.
    pub updated_ms: f64,
}

#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalSessionDiscovery {
    pub sessions: Vec<ExternalSession>,
    pub errors: Vec<ExternalSessionDiscoveryError>,
}

#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalSessionDiscoveryError {
    pub provider: String,
    pub message: String,
    pub kind: ExternalSessionDiscoveryErrorKind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ExternalSessionDiscoveryErrorKind {
    Unavailable,
    Failed,
}

#[derive(Debug)]
pub(crate) struct SessionDiscoveryFailure {
    pub message: String,
    pub kind: ExternalSessionDiscoveryErrorKind,
}

impl From<String> for SessionDiscoveryFailure {
    fn from(message: String) -> Self {
        Self { message, kind: ExternalSessionDiscoveryErrorKind::Failed }
    }
}

impl SessionDiscoveryFailure {
    fn unavailable(message: String) -> Self {
        Self { message, kind: ExternalSessionDiscoveryErrorKind::Unavailable }
    }

    fn launch(spec: &crate::provider::ProviderSpec, cwd: &Path, error: std::io::Error) -> Self {
        // Classify only a real failed spawn. An existing script with a missing interpreter,
        // a missing project directory, and permission errors must remain actionable failures.
        if error.kind() == std::io::ErrorKind::NotFound && cwd.is_dir() {
            let program = ide_jsonrpc::resolve_spawn_program(&spec.command, &spec.env);
            let missing = if program.components().count() == 1 && !program.is_absolute() {
                true // The same child PATH resolver could not locate this bare command.
            } else {
                let program = if program.is_absolute() { program } else { cwd.join(program) };
                matches!(program.metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
            };
            if missing {
                return Self::unavailable(format!("{} is not installed or its executable is unavailable.", spec.name));
            }
        }
        format!("Couldn't list {} sessions: {error}", spec.name).into()
    }
}

pub(crate) fn native_sessions(shared: &Shared, all_projects: bool) -> ide_core::IdeResult<Vec<ExternalSession>> {
    let mut out = Vec::new();
    let roots = if all_projects { None } else { Some(shared.session_roots()?) };
    if let Some(spec) = shared.spec("claude")
        && let Some(dir) = crate::native::claude::cli::config_dir(&spec.env)
    {
        match &roots {
            Some(roots) => {
                for root in roots {
                    out.extend(claude_sessions(&dir, root));
                }
            }
            None => out.extend(claude_all_sessions(&dir)),
        }
    }
    let codex_home = shared
        .spec("codex")
        .and_then(|spec| {
            spec.env.into_iter().find(|(key, _)| key == "CODEX_HOME").map(|(_, value)| PathBuf::from(value))
        })
        .or_else(|| ide_core::process::host_var_os("CODEX_HOME").map(PathBuf::from))
        .or_else(|| shared.paths.home_dir.clone().or_else(crate::home_dir).map(|home| home.join(".codex")));
    if let Some(home) = codex_home {
        out.extend(codex_sessions_in_scope(&home, roots.as_deref()));
    }
    Ok(out)
}

const LIST_TIMEOUT: Duration = if cfg!(test) { Duration::from_secs(1) } else { Duration::from_secs(10) };
const MAX_PAGES: usize = 20;
const MAX_SESSIONS: usize = 2_000;

/// Lists through the provider's protocol, without creating a session or attaching project tools.
pub(crate) async fn acp_sessions(
    shared: &Arc<Shared>,
    provider: &str,
    all_projects: bool,
) -> Result<Vec<ExternalSession>, SessionDiscoveryFailure> {
    let spec = shared.spec(provider).ok_or_else(|| format!("unknown agent {provider}"))?;
    let root = shared.paths.project_root.clone();
    let scope = shared.clone();
    let (spec, root, roots) = tokio::task::spawn_blocking(move || {
        let roots = if all_projects { None } else { Some(scope.session_roots().map_err(|e| e.to_string())?) };
        let spec = spec.resolve_for_launch(&root);
        Ok::<_, String>((spec, dunce::canonicalize(&root).unwrap_or(root), roots))
    })
    .await
    .map_err(|e| e.to_string())??;
    let client = acp::Dialect::wrap(Arc::new(ide_jsonrpc::NoopHandler));
    let peer = match (shared.connector)(&spec, &root, client.clone(), Box::new(|_| {})) {
        Ok(peer) => peer,
        Err(error) => {
            return Err(tokio::task::spawn_blocking(move || SessionDiscoveryFailure::launch(&spec, &root, error))
                .await
                .map_err(|e| e.to_string())?);
        }
    };
    let conn = acp::Conn::new(peer.clone(), client);
    let work = async {
        let init = conn.initialize(&client_info()).await.map_err(|e| e.to_string())?;
        if !init.load_session() || !init.session("list") {
            return Err(SessionDiscoveryFailure::unavailable(format!(
                "{} does not support listing and resuming saved sessions.",
                spec.name
            )));
        }
        let mut rows = Vec::new();
        let mut tried_auth = false;
        let scopes: Vec<Option<PathBuf>> = match roots {
            Some(roots) => roots.into_iter().map(Some).collect(),
            None => vec![None],
        };
        for scope in &scopes {
            let mut cursors = HashSet::new();
            let mut cursor = None;
            for _ in 0..MAX_PAGES {
                let mut params = match scope {
                    Some(scope) => json!({ "cwd": scope.to_string_lossy() }),
                    None => json!({}),
                };
                if let Some(cursor) = &cursor {
                    params["cursor"] = json!(cursor);
                }
                let mut result = conn.request::<_, Value>("session/list", params.clone(), None).await;
                if !tried_auth
                    && let Err(ide_jsonrpc::RpcError::Server { code, ref message, .. }) = result
                    && acp::auth_required(code, message)
                    && let Some(method_id) = init.agent_auth_method()
                {
                    tried_auth = true;
                    conn.request::<_, Value>("authenticate", json!({ "methodId": method_id }), None)
                        .await
                        .map_err(|_| spec.sign_in_message(&init.auth_methods))?;
                    result = conn.request("session/list", params, None).await;
                }
                let result = result.map_err(|e| {
                    if let ide_jsonrpc::RpcError::Server { code, message, .. } = &e
                        && acp::auth_required(*code, message)
                    {
                        return spec.sign_in_message(&init.auth_methods);
                    }
                    format!("Couldn't list {} sessions: {e}", spec.name)
                })?;
                let page = result
                    .get("sessions")
                    .and_then(Value::as_array)
                    .ok_or_else(|| format!("{} returned an invalid session list.", spec.name))?;
                rows.extend(
                    page.iter().take(MAX_SESSIONS.saturating_sub(rows.len())).cloned().map(|row| (row, scope.clone())),
                );
                if rows.len() >= MAX_SESSIONS {
                    break;
                }
                let next = result.get("nextCursor").and_then(Value::as_str).filter(|value| !value.is_empty());
                let Some(next) = next else { break };
                if !cursors.insert(next.to_owned()) {
                    return Err(format!("{} repeated a session-list cursor.", spec.name).into());
                }
                cursor = Some(next.to_owned());
            }
            if rows.len() >= MAX_SESSIONS {
                break;
            }
        }
        Ok::<_, SessionDiscoveryFailure>(rows)
    };
    let result = tokio::time::timeout(LIST_TIMEOUT, work).await;
    peer.kill();
    let rows = result.map_err(|_| format!("{} did not return its sessions in time.", spec.name))??;
    tokio::task::spawn_blocking(move || {
        let mut ids = HashSet::new();
        rows.iter()
            .filter_map(|(row, scope)| acp_session(row, &spec.id, &spec.name, scope.as_deref()))
            .filter(|row| ids.insert(row.session_id.clone()))
            .collect()
    })
    .await
    .map_err(|e| e.to_string().into())
}

fn acp_session(row: &Value, provider: &str, name: &str, root: Option<&Path>) -> Option<ExternalSession> {
    let id = row.get("sessionId")?.as_str()?;
    let cwd = row.get("cwd")?.as_str()?;
    if id.trim().is_empty() || !Path::new(cwd).is_absolute() {
        return None;
    }
    if let Some(root) = root
        && !in_project(Some(cwd), root)
    {
        return None;
    }
    let title = row
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(short)
        .unwrap_or_else(|| format!("{name} session {}", id.chars().take(8).collect::<String>()));
    let updated_ms = row
        .get("updatedAt")
        .and_then(Value::as_str)
        .and_then(|timestamp| {
            time::OffsetDateTime::parse(timestamp, &time::format_description::well_known::Rfc3339).ok()
        })
        .map(|timestamp| timestamp.unix_timestamp_nanos() as f64 / 1_000_000.0)
        .unwrap_or(0.0);
    Some(ExternalSession {
        provider: provider.to_owned(),
        session_id: id.to_owned(),
        title,
        cwd: Some(cwd.to_owned()),
        updated_ms,
    })
}

/// Modification time of `path` in ms, else 0.
fn mtime(path: &Path) -> f64 {
    path.metadata()
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as f64)
        .unwrap_or(0.0)
}

/// Short display text: collapsed whitespace, truncated to `MAX_TITLE` chars.
fn short(text: &str) -> String {
    const MAX_TITLE: usize = 80;
    let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= MAX_TITLE {
        flat
    } else {
        format!("{}…", flat.chars().take(MAX_TITLE - 1).collect::<String>())
    }
}

/// The text of a Claude Code transcript entry's message, when it carries prose.
fn message_text(e: &serde_json::Value) -> Option<String> {
    match e.pointer("/message/content") {
        Some(serde_json::Value::String(s)) => Some(s.clone()),
        Some(serde_json::Value::Array(blocks)) => {
            let text: Vec<&str> = blocks
                .iter()
                .filter(|b| b.get("type").and_then(serde_json::Value::as_str) == Some("text"))
                .filter_map(|b| b.get("text").and_then(serde_json::Value::as_str))
                .collect();
            (!text.is_empty()).then(|| text.join("\n"))
        }
        _ => None,
    }
}

/// Whether a session that ran in `cwd` belongs to the project at `root` (in it or below it).
fn in_project(cwd: Option<&str>, root: &Path) -> bool {
    cwd.is_some_and(|cwd| {
        let cwd = Path::new(cwd);
        if !cwd.is_absolute() {
            return false;
        }
        let root = dunce::canonicalize(root).unwrap_or_else(|_| root.to_owned());
        let cwd = dunce::canonicalize(cwd).unwrap_or_else(|_| cwd.to_owned());
        cwd.starts_with(root)
    })
}

/// Claude Code transcripts of the project at `root`: `<config>/projects/<escaped cwd>/<id>.jsonl`.
/// Only the folders named after `root` or a folder below it are read, so other projects'
/// transcripts (often gigabytes) are never opened.
pub fn claude_sessions(config_dir: &Path, root: &Path) -> Vec<ExternalSession> {
    claude_sessions_in_dirs(config_dir, Some(root))
}

fn claude_all_sessions(config_dir: &Path) -> Vec<ExternalSession> {
    claude_sessions_in_dirs(config_dir, None)
}

fn claude_sessions_in_dirs(config_dir: &Path, root: Option<&Path>) -> Vec<ExternalSession> {
    let mut out = Vec::new();
    let projects = config_dir.join("projects");
    let escaped = root.map(history::escape);
    let dirs: Vec<PathBuf> = std::fs::read_dir(&projects)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|d| match &escaped {
            Some(escaped) => {
                let name = d.file_name().to_string_lossy().into_owned();
                name == *escaped || name.starts_with(&format!("{escaped}-"))
            }
            None => true,
        })
        .map(|d| d.path())
        .collect();
    let mut candidate_files: Vec<(PathBuf, f64)> = Vec::new();
    for dir in dirs {
        for path in std::fs::read_dir(&dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|d| d.path())
            .filter(|p| p.extension().is_some_and(|e| e == "jsonl"))
        {
            let updated = mtime(&path);
            candidate_files.push((path, updated));
        }
    }
    // Stat-sort newest-first so `All projects` bounds I/O to the newest `MAX_SESSIONS` transcripts.
    candidate_files.sort_by(|a, b| b.1.total_cmp(&a.1));
    for (path, updated_ms) in candidate_files {
        if out.len() >= MAX_SESSIONS {
            break;
        }
        let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_owned();
        if id.is_empty() {
            continue;
        }
        let entries = history::read(&path).unwrap_or_default();
        if entries.is_empty() {
            continue;
        }
        let title = history::title(&entries)
            .or_else(|| entries.iter().filter(|e| history::is_turn_start(e)).filter_map(message_text).next())
            .map(|t| short(&t))
            .unwrap_or_else(|| format!("Claude Code session {}", id.chars().take(8).collect::<String>()));
        let cwd =
            entries.iter().filter_map(|e| e.get("cwd").and_then(serde_json::Value::as_str)).next().map(str::to_owned);
        // Escaping is lossy (`a/b-c` and `a/b/c` share a folder): the transcript decides.
        if let Some(root) = root {
            if !in_project(cwd.as_deref(), root) {
                continue;
            }
        } else if !cwd.as_deref().is_some_and(|c| Path::new(c).is_absolute()) {
            continue;
        }
        out.push(ExternalSession { provider: "claude".to_owned(), session_id: id, title, cwd, updated_ms });
    }
    out
}

/// The `session_meta` line of a Codex rollout file: `(id, cwd, is_subagent)`, across shapes.
fn codex_meta(line: &serde_json::Value) -> Option<(String, Option<String>, bool)> {
    let payload =
        line.get("payload").filter(|p| p.get("type").and_then(serde_json::Value::as_str) == Some("session_meta"));
    let inner = payload.and_then(|p| p.get("payload")).or_else(|| {
        line.get("type")
            .and_then(serde_json::Value::as_str)
            .filter(|t| *t == "session_meta")
            .and_then(|_| line.get("payload").filter(|p| p.get("id").is_some()).or(Some(line)))
    })?;
    let id = inner.get("id").and_then(serde_json::Value::as_str)?.to_owned();
    let cwd = inner.get("cwd").and_then(serde_json::Value::as_str).map(str::to_owned);
    let is_subagent = inner.get("parent_thread_id").and_then(Value::as_str).is_some_and(|s| !s.is_empty())
        || inner.get("source").and_then(Value::as_object).is_some_and(|o| o.contains_key("subagent"))
        || matches!(inner.get("thread_source").and_then(Value::as_str), Some("guardian_review" | "subagent"));
    Some((id, cwd, is_subagent))
}

/// A prose line of a Codex rollout file (a user message), across shapes.
fn codex_user_text(line: &serde_json::Value) -> Option<String> {
    let payload = line.get("payload")?;
    let ty = payload.get("type").and_then(serde_json::Value::as_str)?;
    if ty == "item_completed" {
        let item = payload.get("item")?;
        if item.get("type").and_then(Value::as_str) != Some("UserMessage") {
            return None;
        }
        let text: Vec<&str> = item
            .get("content")?
            .as_array()?
            .iter()
            .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|block| block.get("text").and_then(Value::as_str))
            .filter(|text| !text.trim().is_empty())
            .collect();
        return (!text.is_empty()).then(|| text.join("\n"));
    }
    if !(ty == "user_message" || ty == "userMessage" || ty == "event_msg") {
        return None;
    }
    let inner = payload.get("payload").unwrap_or(&serde_json::Value::Null);
    for v in [payload, inner] {
        if let Some(s) = v.get("message").and_then(serde_json::Value::as_str) {
            return Some(s.to_owned());
        }
        if let Some(s) = v.get("text").and_then(serde_json::Value::as_str) {
            return Some(s.to_owned());
        }
    }
    None
}

/// One rollout file's session, or `None` when it names no `session_meta` or is a subagent/guardian rollout.
fn codex_file(path: &Path) -> Option<ExternalSession> {
    let file = std::fs::File::open(path).ok()?;
    let mut id: Option<(String, Option<String>)> = None;
    let mut title: Option<String> = None;
    // `session_meta` is first, but cap the scan: giant rollouts must not stall listing.
    for line in std::io::BufReader::new(file).lines().take(400) {
        let Ok(line) = line else { break };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        if id.is_none()
            && let Some((session_id, cwd, is_subagent)) = codex_meta(&v)
        {
            if is_subagent {
                return None;
            }
            id = Some((session_id, cwd));
        }
        if title.is_none()
            && let Some(t) = codex_user_text(&v)
        {
            title = Some(short(&t));
        }
        if id.is_some() && title.is_some() {
            break;
        }
    }
    let (session_id, cwd) = id?;
    Some(ExternalSession {
        provider: "codex".to_owned(),
        title: title.unwrap_or_else(|| format!("Codex session {}", session_id.chars().take(8).collect::<String>())),
        session_id,
        cwd,
        updated_ms: mtime(path),
    })
}

/// Collects `*.jsonl` below `dir`, up to 4 levels (`sessions/YYYY/MM/DD/<rollout>`).
fn rollout_files(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth == 0 {
        return;
    }
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            rollout_files(&path, depth - 1, out);
        } else if path.extension().is_some_and(|e| e == "jsonl") {
            out.push(path);
        }
    }
}

/// Thread names Codex keeps in `session_index.jsonl`, by thread id. A rename adds a line,
/// so the last one wins.
fn codex_names(codex_home: &Path) -> HashMap<String, String> {
    let Ok(file) = std::fs::File::open(codex_home.join("session_index.jsonl")) else { return HashMap::new() };
    let mut names = HashMap::new();
    for line in std::io::BufReader::new(file).lines() {
        let Ok(line) = line else { break };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        let id = v.get("id").and_then(serde_json::Value::as_str);
        let name = v.get("thread_name").and_then(serde_json::Value::as_str).map(str::trim).filter(|n| !n.is_empty());
        if let (Some(id), Some(name)) = (id, name) {
            names.insert(id.to_owned(), name.to_owned());
        }
    }
    names
}

/// Codex sessions of the project at `root`: `<home>/.codex/sessions/**`, titled by their
/// thread names, else by their first prompts.
#[cfg(test)]
pub fn codex_sessions(codex_home: &Path, root: &Path) -> Vec<ExternalSession> {
    codex_sessions_in_scope(codex_home, Some(&[root.to_owned()]))
}

pub(crate) fn codex_sessions_in_scope(codex_home: &Path, roots: Option<&[PathBuf]>) -> Vec<ExternalSession> {
    let mut files = Vec::new();
    rollout_files(&codex_home.join("sessions"), 4, &mut files);
    rollout_files(&codex_home.join("archived_sessions"), 4, &mut files);
    let mut dated: Vec<(PathBuf, f64)> = files
        .into_iter()
        .map(|p| {
            let updated = mtime(&p);
            (p, updated)
        })
        .collect();
    dated.sort_by(|a, b| b.1.total_cmp(&a.1));

    let mut seen = HashSet::new();
    let mut sessions = Vec::new();
    for (path, _) in dated {
        if sessions.len() >= MAX_SESSIONS {
            break;
        }
        let Some(s) = codex_file(&path) else { continue };
        let matches_scope = match roots {
            Some(roots) => roots.iter().any(|root| in_project(s.cwd.as_deref(), root)),
            None => s.cwd.as_deref().is_some_and(|c| Path::new(c).is_absolute()),
        };
        if !matches_scope || !seen.insert(s.session_id.clone()) {
            continue;
        }
        sessions.push(s);
    }
    if !sessions.is_empty() {
        let names = codex_names(codex_home);
        for s in &mut sessions {
            if let Some(name) = names.get(&s.session_id) {
                s.title = short(name);
            }
        }
    }
    sessions
}

pub(crate) fn session_root(cwd: &Path, roots: &[PathBuf]) -> Option<PathBuf> {
    let cwd = dunce::canonicalize(cwd).unwrap_or_else(|_| cwd.to_owned());
    roots.iter().filter(|root| cwd.starts_with(root)).max_by_key(|root| root.components().count()).cloned()
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    #[tokio::test]
    async fn spawn_classification_preserves_permission_interpreter_and_cwd_failures() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let mut spec = crate::provider::builtin_spec("cursor").unwrap();
        spec.env = vec![("PATH".into(), tmp.path().to_string_lossy().into_owned())];
        let missing = tmp.path().join("missing-cursor");
        let denied = tmp.path().join("denied-cursor");
        let broken = tmp.path().join("broken-cursor");
        std::fs::write(&denied, "#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&denied, std::fs::Permissions::from_mode(0o644)).unwrap();
        std::fs::write(&broken, format!("#!{}\n", tmp.path().join("missing-interpreter").display())).unwrap();
        std::fs::set_permissions(&broken, std::fs::Permissions::from_mode(0o755)).unwrap();
        let absent_cwd = tmp.path().join("missing-project");
        for (command, cwd, expected) in [
            (missing.as_path(), tmp.path(), ExternalSessionDiscoveryErrorKind::Unavailable),
            (Path::new("missing-on-runtime-path"), tmp.path(), ExternalSessionDiscoveryErrorKind::Unavailable),
            (denied.as_path(), tmp.path(), ExternalSessionDiscoveryErrorKind::Failed),
            (broken.as_path(), tmp.path(), ExternalSessionDiscoveryErrorKind::Failed),
            (missing.as_path(), absent_cwd.as_path(), ExternalSessionDiscoveryErrorKind::Failed),
            (Path::new("/bin/sh"), absent_cwd.as_path(), ExternalSessionDiscoveryErrorKind::Failed),
        ] {
            spec.command = command.to_string_lossy().into_owned();
            let launch = spec.clone().resolve_for_launch(cwd);
            let error = std::process::Command::new(&launch.command)
                .envs(launch.env.iter().map(|(k, v)| (k, v)))
                .current_dir(cwd)
                .spawn()
                .unwrap_err();
            let failure = SessionDiscoveryFailure::launch(&launch, cwd, error);
            assert_eq!(failure.kind, expected, "{}: {}", command.display(), failure.message);
        }
        // A binary deleted after resolution is unavailable; replacement with a broken
        // interpreter is still an actual launch failure, even though both report ENOENT.
        spec.command = broken.to_string_lossy().into_owned();
        let launch = spec.clone().resolve_for_launch(tmp.path());
        std::fs::remove_file(&broken).unwrap();
        let error = std::process::Command::new(&launch.command).current_dir(tmp.path()).spawn().unwrap_err();
        assert_eq!(
            SessionDiscoveryFailure::launch(&launch, tmp.path(), error).kind,
            ExternalSessionDiscoveryErrorKind::Unavailable
        );
    }

    use super::*;
    use serde_json::json;
    use std::io::Write;

    fn write(path: &Path, lines: &[serde_json::Value]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut f = std::fs::File::create(path).unwrap();
        for line in lines {
            writeln!(f, "{line}").unwrap();
        }
    }

    fn claude_user(uuid: &str, text: &str) -> serde_json::Value {
        json!({"type": "user", "uuid": uuid, "parentUuid": null,
            "message": {"role": "user", "content": text}, "cwd": "/work/app"})
    }

    #[test]
    fn lists_claude_transcripts_with_titles() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("projects/-work-app/abc123.jsonl"),
            &[
                claude_user("u1", "fix the login bug"),
                json!({"type": "assistant", "uuid": "a1", "parentUuid": "u1",
                    "message": {"role": "assistant", "content": []}}),
                json!({"type": "ai-title", "aiTitle": "Login fix"}),
            ],
        );
        write(&tmp.path().join("projects/-work-app/empty.jsonl"), &[]);
        let sessions = claude_sessions(tmp.path(), Path::new("/work/app"));
        assert_eq!(sessions.len(), 1);
        let s = &sessions[0];
        assert_eq!((s.provider.as_str(), s.session_id.as_str()), ("claude", "abc123"));
        assert_eq!(s.title, "Login fix");
        assert_eq!(s.cwd.as_deref(), Some("/work/app"));
        assert!(s.updated_ms > 0.0);
    }

    #[test]
    fn claude_title_falls_back_to_the_first_prompt() {
        let tmp = tempfile::tempdir().unwrap();
        write(&tmp.path().join("projects/-work-app/def456.jsonl"), &[claude_user("u1", "hello there")]);
        let sessions = claude_sessions(tmp.path(), Path::new("/work/app"));
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].title, "hello there");
    }

    #[test]
    fn codex_meta_accepts_current_and_legacy_shapes_and_flags_subagents() {
        let meta = json!({"id": "thread-1", "cwd": "/work/app"});
        for line in [
            json!({"type": "session_meta", "payload": meta}),
            json!({"payload": {"type": "session_meta", "payload": meta}}),
            json!({"type": "session_meta", "id": "thread-1", "cwd": "/work/app"}),
        ] {
            assert_eq!(codex_meta(&line), Some(("thread-1".to_owned(), Some("/work/app".to_owned()), false)));
        }
        let guardian = json!({
            "type": "session_meta",
            "payload": {
                "id": "guard-1",
                "parent_thread_id": "thread-1",
                "cwd": "/work/app",
                "source": {"subagent": {"other": "guardian"}},
                "thread_source": "guardian_review"
            }
        });
        assert_eq!(codex_meta(&guardian), Some(("guard-1".to_owned(), Some("/work/app".to_owned()), true)));
    }

    #[test]
    fn lists_codex_rollouts_with_meta() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("sessions/2026/01/02/rollout-01.jsonl"),
            &[
                json!({"timestamp": "t", "type": "session_meta",
                    "payload": {"id": "thread-1", "cwd": "/work/app"}}),
                json!({"timestamp": "t", "type": "event_msg",
                    "payload": {"type": "user_message", "message": "add tests"}}),
            ],
        );
        write(&tmp.path().join("sessions/notes.jsonl"), &[json!({"nope": true})]);
        let sessions = codex_sessions(tmp.path(), Path::new("/work"));
        assert_eq!(sessions.len(), 1);
        let s = &sessions[0];
        assert_eq!((s.provider.as_str(), s.session_id.as_str()), ("codex", "thread-1"));
        assert_eq!(s.title, "add tests");
        assert_eq!(s.cwd.as_deref(), Some("/work/app"));

        write(
            &tmp.path().join("session_index.jsonl"),
            &[
                json!({"id": "thread-1", "thread_name": "Add tests", "updated_at": "t1"}),
                json!({"id": "thread-2", "thread_name": "Other", "updated_at": "t1"}),
                json!({"id": "thread-1", "thread_name": "Add parser tests", "updated_at": "t2"}),
            ],
        );
        assert_eq!(codex_sessions(tmp.path(), Path::new("/work"))[0].title, "Add parser tests");
    }

    #[test]
    fn lists_current_codex_rollouts_and_preserves_unicode_ids() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("sessions/2026/11/16/current.jsonl"),
            &[
                json!({"type": "session_meta", "payload": {"id": "modern", "cwd": "/work/app"}}),
                json!({"type": "event_msg", "payload": {"type": "user_message", "message": "Resume this task"}}),
            ],
        );
        write(
            &tmp.path().join("sessions/2026/11/16/unicode.jsonl"),
            &[json!({"type": "session_meta", "payload": {"id": "会話の識別子", "cwd": "/work/app"}})],
        );
        let sessions = codex_sessions(tmp.path(), Path::new("/work/app"));
        assert_eq!(sessions.len(), 2);
        assert_eq!(sessions.iter().find(|s| s.session_id == "modern").unwrap().title, "Resume this task");
        assert_eq!(
            sessions.iter().find(|s| s.session_id == "会話の識別子").unwrap().title,
            "Codex session 会話の識別子"
        );
    }

    #[test]
    fn codex_title_uses_completed_user_messages_instead_of_injected_context() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            &tmp.path().join("sessions/2026/11/16/current.jsonl"),
            &[
                json!({"type": "session_meta", "payload": {"id": "current", "cwd": "/work/app"}}),
                json!({"type": "response_item", "payload": {"type": "message", "role": "user",
                "content": [{"type": "input_text", "text": "Injected AGENTS instructions"}],
                "metadata": {"content_item_kinds": ["agents_md.instructions"]}}}),
                json!({"type": "event_msg", "payload": {"type": "item_completed", "item": {
                "type": "AgentMessage", "id": "agent", "content": [{"type": "Text", "text": "Assistant reply"}]}}}),
                json!({"type": "event_msg", "payload": {"type": "item_completed", "item": {
                "type": "UserMessage", "id": "empty", "content": [{"type": "text", "text": " "}]}}}),
                json!({"type": "event_msg", "payload": {"type": "item_completed", "item": {
                "type": "UserMessage", "id": "user", "content": [
                    {"type": "text", "text": "Continue the", "text_elements": []},
                    {"type": "image", "text": "ignore non-text"},
                    {"type": "text", "text": "database refactor", "text_elements": []}]}}}),
            ],
        );
        let sessions = codex_sessions(tmp.path(), Path::new("/work/app"));
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].title, "Continue the database refactor");
    }

    #[test]
    fn acp_rows_are_scoped_and_handle_missing_metadata() {
        let root = Some(Path::new("/work/app"));
        assert!(acp_session(&json!({"sessionId": "s", "cwd": "/work/app-old"}), "cursor", "Cursor", root).is_none());
        assert!(acp_session(&json!({"sessionId": "s"}), "cursor", "Cursor", root).is_none());
        let row = acp_session(
            &json!({"sessionId": "s", "cwd": "/work/app", "updatedAt": "bad", "title": " "}),
            "cursor",
            "Cursor",
            root,
        )
        .unwrap();
        assert_eq!(row.title, "Cursor session s");
        assert_eq!(row.updated_ms, 0.0);
        // Unscoped ("All projects") mode keeps valid absolute cwds across directories.
        assert!(acp_session(&json!({"sessionId": "s", "cwd": "/work/app-old"}), "cursor", "Cursor", None).is_some());
        assert!(acp_session(&json!({"sessionId": "s", "cwd": "relative/path"}), "cursor", "Cursor", None).is_none());
    }

    #[test]
    fn missing_directories_list_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(claude_sessions(&tmp.path().join("nope"), Path::new("/work")).is_empty());
        assert!(codex_sessions(&tmp.path().join("nope"), Path::new("/work")).is_empty());
    }

    #[test]
    fn only_sessions_of_the_project_are_listed() {
        let tmp = tempfile::tempdir().unwrap();
        let user = |cwd: &str| {
            json!({"type": "user", "uuid": "u1", "parentUuid": null,
                "message": {"role": "user", "content": "hi"}, "cwd": cwd})
        };
        write(&tmp.path().join("projects/-work-app/in-root.jsonl"), &[user("/work/app")]);
        write(&tmp.path().join("projects/-work-app-web/below.jsonl"), &[user("/work/app/web")]);
        // `/work/app-old` escapes like a folder below `/work/app`; its transcript says otherwise.
        write(&tmp.path().join("projects/-work-app-old/sibling.jsonl"), &[user("/work/app-old")]);
        write(&tmp.path().join("projects/-other/elsewhere.jsonl"), &[user("/other")]);
        let mut ids: Vec<String> =
            claude_sessions(tmp.path(), Path::new("/work/app")).into_iter().map(|s| s.session_id).collect();
        ids.sort();
        assert_eq!(ids, ["below", "in-root"]);

        let rollout = |name: &str, cwd: &str| {
            write(
                &tmp.path().join(format!("codex/sessions/2026/01/02/{name}.jsonl")),
                &[json!({"payload": {"type": "session_meta", "payload": {"id": name, "cwd": cwd}}})],
            )
        };
        rollout("mine", "/work/app/api");
        rollout("theirs", "/other");
        let codex: Vec<String> = codex_sessions(&tmp.path().join("codex"), Path::new("/work/app"))
            .into_iter()
            .map(|s| s.session_id)
            .collect();
        assert_eq!(codex, ["mine"]);
    }
}
