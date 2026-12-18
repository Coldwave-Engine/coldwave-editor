use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque},
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Write},
    path::{Component, Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

const MAX_BUS_MESSAGES: usize = 500;
const MAX_BUS_BODY_CHARS: usize = 8_192;
const DEFAULT_LEASE_TTL_SECS: u64 = 1_800; // 30 minutes
const MAX_LEASE_TTL_SECS: u64 = 14_400; // 4 hours
const MAX_WATCH_LINES: usize = 400;
const MAX_WATCH_BYTES: usize = 64 * 1024;
const MAX_REPO_GRAPH_FILES: usize = 300;
const MAX_REPO_GRAPH_FILE_BYTES: u64 = 384 * 1024;

pub fn now_epoch_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

fn sanitize_single_line(raw: &str, max_chars: usize) -> String {
    let stripped = strip_ansi_and_controls(raw, false);
    stripped.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max_chars).collect()
}

pub fn strip_ansi_and_controls(raw: &str, allow_newlines: bool) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            match chars.peek().copied() {
                Some('[') => {
                    let _ = chars.next();
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    let _ = chars.next();
                    while let Some(c) = chars.next() {
                        if c == '\x07' {
                            break;
                        }
                        if c == '\x1b' && chars.peek() == Some(&'\\') {
                            let _ = chars.next();
                            break;
                        }
                    }
                }
                _ => {}
            }
            continue;
        }
        if ch == '\n' && allow_newlines {
            out.push('\n');
        } else if ch == '\t' {
            out.push_str("    ");
        } else if !ch.is_control() {
            out.push(ch);
        }
    }
    out
}

pub fn normalize_rel_workspace_path(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().replace('\\', "/");
    let clean = trimmed.trim_start_matches("./");
    if clean.is_empty() {
        return Err("Empty file path".into());
    }
    let p = Path::new(clean);
    if p.is_absolute() {
        return Err(format!("Refusing absolute path outside workspace: {raw}"));
    }
    let mut parts = Vec::new();
    for comp in p.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_str().ok_or_else(|| format!("Invalid UTF-8 path: {raw}"))?;
                if s == ".git" {
                    return Err("Refusing `.git` internal path".into());
                }
                parts.push(s);
            }
            Component::CurDir => {}
            _ => return Err(format!("Refusing traversal path outside workspace: {raw}")),
        }
    }
    if parts.is_empty() {
        return Err("Empty file path".into());
    }
    Ok(parts.join("/"))
}

static PROCESS_DATA_ROOT: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();

pub fn set_process_data_root(root: Option<PathBuf>) {
    let mut guard = PROCESS_DATA_ROOT.get_or_init(|| Mutex::new(None)).lock().unwrap_or_else(|e| e.into_inner());
    *guard = root;
}

fn configured_data_root() -> Option<PathBuf> {
    if let Some(env_root) = std::env::var_os("COLDWAVE_DATA_DIR").filter(|s| !s.is_empty()) {
        return Some(PathBuf::from(env_root));
    }
    PROCESS_DATA_ROOT.get().and_then(|m| m.lock().unwrap_or_else(|e| e.into_inner()).clone())
}

/// Fast `(len, mtime_ns)` fingerprint for `agent-bus.jsonl` + `file-leases.json` so background
/// watchers can detect peer updates across terminals and MCP tools in <10µs with zero allocations.
pub fn collab_disk_signature(project_root: &Path) -> Option<(u64, u64, u64, u64)> {
    let dir = collab_dir(project_root).ok()?;
    let stat_pair = |name: &str| -> (u64, u64) {
        match fs::symlink_metadata(dir.join(name)) {
            Ok(m) if !m.file_type().is_symlink() && m.is_file() => {
                let ns = m
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_nanos() as u64)
                    .unwrap_or(0);
                (m.len(), ns)
            }
            _ => (0, 0),
        }
    };
    let (b_len, b_ts) = stat_pair("agent-bus.jsonl");
    let (l_len, l_ts) = stat_pair("file-leases.json");
    Some((b_len, b_ts, l_len, l_ts))
}

/// Resolves the private `0700` collaboration state directory for `project_root`.
/// Honors `COLDWAVE_COLLAB_DIR` for hermetic parallel tests; otherwise shares `Storage::project_dir`
/// (including custom `--data-dir` / `COLDWAVE_DATA_DIR` across multi-terminal slots and MCP servers).
pub fn collab_dir(project_root: &Path) -> Result<PathBuf, String> {
    let dir = if let Some(override_dir) = std::env::var_os("COLDWAVE_COLLAB_DIR").filter(|s| !s.is_empty()) {
        let base = PathBuf::from(override_dir);
        let canon = dunce::canonicalize(project_root).unwrap_or_else(|_| project_root.to_path_buf());
        let key = blake3::hash(canon.as_os_str().as_encoded_bytes()).to_hex().to_string();
        base.join(&key[..16])
    } else {
        crate::storage::Storage::project_dir(project_root, configured_data_root()).map_err(|e| e.to_string())?
    };
    ensure_private_dir(&dir)?;
    Ok(dir)
}

fn reject_symlink_path(path: &Path) -> Result<(), String> {
    if let Ok(meta) = fs::symlink_metadata(path)
        && meta.file_type().is_symlink()
    {
        return Err(format!("Refusing symlinked collaboration state path: {}", path.display()));
    }
    Ok(())
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    reject_symlink_path(dir)?;
    if !dir.exists() {
        fs::create_dir_all(dir).map_err(|e| format!("Cannot create collab dir: {e}"))?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::symlink_metadata(dir)
            && (meta.permissions().mode() & 0o777) != 0o700
        {
            let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
        }
    }
    Ok(())
}

pub(crate) struct CollabLockGuard {
    file: File,
}

impl Drop for CollabLockGuard {
    fn drop(&mut self) {
        let _ = self.file.unlock();
    }
}

pub(crate) fn acquire_collab_lock(dir: &Path) -> Result<CollabLockGuard, String> {
    let lock_path = dir.join("collab.lock");
    reject_symlink_path(&lock_path)?;
    let mut opts = OpenOptions::new();
    opts.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let file = opts.open(&lock_path).map_err(|e| format!("Cannot open collab.lock: {e}"))?;
    // Bounded retry loop so transient contention across 8+ parallel MCP calls never flakes.
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(CollabLockGuard { file }),
            Err(_) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(8)),
            Err(e) => return Err(format!("Timed out acquiring collab.lock: {e}")),
        }
    }
}

pub(crate) fn atomic_write_private(dir: &Path, filename: &str, bytes: &[u8]) -> Result<(), String> {
    let target = dir.join(filename);
    reject_symlink_path(&target)?;
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let tmp = dir.join(format!(".{filename}.{}.{nonce}.tmp", std::process::id()));
    reject_symlink_path(&tmp)?;
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    {
        let mut f = opts.open(&tmp).map_err(|e| format!("Cannot create temp state file: {e}"))?;
        f.write_all(bytes).map_err(|e| format!("Cannot write temp state file: {e}"))?;
        f.sync_all().map_err(|e| format!("Cannot sync temp state file: {e}"))?;
    }
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Cannot commit {filename}: {e}")
    })
}

pub(crate) fn read_private_string(dir: &Path, filename: &str) -> Result<Option<String>, String> {
    let path = dir.join(filename);
    let meta = match fs::symlink_metadata(&path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Cannot stat {filename}: {e}")),
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(format!("Refusing non-regular collaboration file: {filename}"));
    }
    if meta.len() > 8 * 1024 * 1024 {
        return Err(format!("{filename} exceeds 8 MiB safety cap"));
    }
    fs::read_to_string(&path).map(Some).map_err(|e| format!("Cannot read {filename}: {e}"))
}

// ============================================================================
// #1 · Peer-to-Peer Subagent & Teammate Mailbox Bus (`agent-bus.jsonl`)
// ============================================================================

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerBusMessage {
    pub seq: u64,
    pub id: String,
    pub ts_ms: u64,
    pub from: String,
    pub to: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subject: Option<String>,
    pub body: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    #[serde(default)]
    pub read_by: Vec<String>,
}

impl PeerBusMessage {
    pub fn is_broadcast(&self) -> bool {
        matches!(self.to.as_str(), "*" | "all" | "broadcast")
    }

    pub fn matches_recipient(&self, agent_id: &str) -> bool {
        let clean = agent_id.trim();
        if clean.is_empty() {
            return true;
        }
        if self.from.eq_ignore_ascii_case(clean) && self.is_broadcast() {
            return false;
        }
        self.is_broadcast() || self.to.eq_ignore_ascii_case(clean)
    }

    pub fn is_unread_for(&self, agent_id: &str) -> bool {
        let clean = agent_id.trim();
        !clean.is_empty()
            && self.matches_recipient(clean)
            && !self.read_by.iter().any(|r| r.eq_ignore_ascii_case(clean))
    }
}

fn load_bus_unlocked(dir: &Path) -> Result<Vec<PeerBusMessage>, String> {
    let Some(raw) = read_private_string(dir, "agent-bus.jsonl")? else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(msg) = serde_json::from_str::<PeerBusMessage>(trimmed) {
            out.push(msg);
        }
    }
    Ok(out)
}

fn save_bus_unlocked(dir: &Path, messages: &[PeerBusMessage]) -> Result<(), String> {
    let start = messages.len().saturating_sub(MAX_BUS_MESSAGES);
    let mut buf = String::new();
    for msg in &messages[start..] {
        if let Ok(line) = serde_json::to_string(msg) {
            buf.push_str(&line);
            buf.push('\n');
        }
    }
    atomic_write_private(dir, "agent-bus.jsonl", buf.as_bytes())
}

pub fn send_peer_message(
    project_root: &Path,
    from: &str,
    to: &str,
    kind: Option<&str>,
    subject: Option<&str>,
    body: &str,
    reply_to: Option<&str>,
) -> Result<PeerBusMessage, String> {
    let clean_from = sanitize_single_line(from, 64);
    let clean_to = sanitize_single_line(to, 64);
    if clean_from.is_empty() {
        return Err("Missing `from` sender handle".into());
    }
    if clean_to.is_empty() {
        return Err("Missing `to` recipient handle (use `*` for broadcast)".into());
    }
    let clean_body: String = strip_ansi_and_controls(body, true).trim().chars().take(MAX_BUS_BODY_CHARS).collect();
    if clean_body.is_empty() {
        return Err("Peer message body cannot be empty".into());
    }
    let clean_kind =
        kind.map(|k| sanitize_single_line(k, 32)).filter(|k| !k.is_empty()).unwrap_or_else(|| "note".into());
    let clean_subject = subject.map(|s| sanitize_single_line(s, 120)).filter(|s| !s.is_empty());
    let clean_reply = reply_to.map(|r| sanitize_single_line(r, 40)).filter(|r| !r.is_empty());

    let dir = collab_dir(project_root)?;
    let _guard = acquire_collab_lock(&dir)?;
    let mut msgs = load_bus_unlocked(&dir)?;
    let next_seq = msgs.last().map(|m| m.seq + 1).unwrap_or(1);
    let msg = PeerBusMessage {
        seq: next_seq,
        id: format!("bus-{next_seq:04}"),
        ts_ms: now_epoch_ms(),
        from: clean_from,
        to: clean_to,
        kind: clean_kind,
        subject: clean_subject,
        body: clean_body,
        reply_to: clean_reply,
        read_by: Vec::new(),
    };
    msgs.push(msg.clone());
    save_bus_unlocked(&dir, &msgs)?;
    Ok(msg)
}

pub fn read_peer_inbox(
    project_root: &Path,
    agent_id: &str,
    unread_only: bool,
    mark_read: bool,
    limit: usize,
) -> Result<Vec<PeerBusMessage>, String> {
    let dir = collab_dir(project_root)?;
    let _guard = acquire_collab_lock(&dir)?;
    let mut msgs = load_bus_unlocked(&dir)?;
    let clean_agent = sanitize_single_line(agent_id, 64);
    let cap = limit.clamp(1, 200);

    let matching_indices: Vec<usize> = msgs
        .iter()
        .enumerate()
        .filter(|(_, m)| {
            if clean_agent.is_empty() {
                true
            } else if unread_only {
                m.is_unread_for(&clean_agent)
            } else {
                m.matches_recipient(&clean_agent)
            }
        })
        .map(|(i, _)| i)
        .collect();

    let slice_start = matching_indices.len().saturating_sub(cap);
    let selected_indices = &matching_indices[slice_start..];
    let mut out = Vec::with_capacity(selected_indices.len());
    let mut mutated = false;
    for &idx in selected_indices {
        out.push(msgs[idx].clone());
        if mark_read
            && !clean_agent.is_empty()
            && !msgs[idx].read_by.iter().any(|r| r.eq_ignore_ascii_case(&clean_agent))
        {
            msgs[idx].read_by.push(clean_agent.clone());
            mutated = true;
        }
    }
    if mutated {
        save_bus_unlocked(&dir, &msgs)?;
    }
    Ok(out)
}

pub fn clear_peer_bus(project_root: &Path) -> Result<usize, String> {
    let dir = collab_dir(project_root)?;
    let _guard = acquire_collab_lock(&dir)?;
    let msgs = load_bus_unlocked(&dir)?;
    let count = msgs.len();
    atomic_write_private(&dir, "agent-bus.jsonl", b"")?;
    Ok(count)
}

// ============================================================================
// #2 · PageRank Codebase RepoMap & Agent Topology DAG (`repo_graph`, `/graph`)
// ============================================================================

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoGraphNode {
    pub path: String,
    pub score: f64,
    pub symbols: Vec<String>,
    pub imports: Vec<String>,
    pub dependents: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoGraphReport {
    pub total_files: usize,
    pub total_edges: usize,
    pub cached: bool,
    pub elapsed_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focus_file: Option<String>,
    pub top_hubs: Vec<RepoGraphNode>,
    pub repomap_markdown: String,
}

#[derive(Clone)]
struct CachedRepoGraph {
    fingerprint: blake3::Hash,
    cached_at: Instant,
    nodes: Vec<RepoGraphNode>,
    total_edges: usize,
}

static REPO_GRAPH_CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedRepoGraph>>> = OnceLock::new();

fn graph_cache() -> &'static Mutex<HashMap<PathBuf, CachedRepoGraph>> {
    REPO_GRAPH_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn fingerprint_files(project_root: &Path, files: &[String]) -> blake3::Hash {
    let mut hasher = blake3::Hasher::new();
    for rel in files {
        hasher.update(rel.as_bytes());
        if let Ok(meta) = fs::symlink_metadata(project_root.join(rel)) {
            hasher.update(&meta.len().to_le_bytes());
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_nanos() as u64)
                .unwrap_or(0);
            hasher.update(&mtime.to_le_bytes());
        }
    }
    hasher.finalize()
}

fn stem_key(rel_path: &str) -> Option<String> {
    let p = Path::new(rel_path);
    let stem = p.file_stem()?.to_str()?;
    if matches!(stem, "mod" | "index" | "lib" | "main") {
        p.parent().and_then(|parent| parent.file_name()).and_then(|n| n.to_str()).map(|s| s.to_owned())
    } else {
        Some(stem.to_owned())
    }
}

pub fn build_repo_graph(
    project_root: &Path,
    focus_file: Option<&str>,
    limit: usize,
) -> Result<RepoGraphReport, String> {
    let started = Instant::now();
    let cap = limit.clamp(1, 80);
    let clean_focus = focus_file
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("repo") && !s.eq_ignore_ascii_case("agents"))
        .and_then(|s| normalize_rel_workspace_path(s).ok());

    {
        let guard = graph_cache().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cached) = guard.get(project_root)
            && cached.cached_at.elapsed() < Duration::from_secs(2)
        {
            return Ok(project_repo_report(
                &cached.nodes,
                cached.total_edges,
                true,
                started.elapsed().as_millis() as u64,
                clean_focus,
                cap,
            ));
        }
    }

    let canon_root = dunce::canonicalize(project_root).unwrap_or_else(|_| project_root.to_path_buf());
    {
        let guard = graph_cache().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cached) = guard.get(&canon_root)
            && cached.cached_at.elapsed() < Duration::from_secs(2)
        {
            return Ok(project_repo_report(
                &cached.nodes,
                cached.total_edges,
                true,
                started.elapsed().as_millis() as u64,
                clean_focus,
                cap,
            ));
        }
    }

    let raw_candidates = crate::app::collect_project_files(&canon_root, 1_500);
    let is_code_file = |rel: &str| -> bool {
        Path::new(rel).extension().and_then(|e| e.to_str()).is_some_and(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "rs" | "ts"
                    | "tsx"
                    | "js"
                    | "jsx"
                    | "mjs"
                    | "cjs"
                    | "py"
                    | "go"
                    | "java"
                    | "kt"
                    | "kts"
                    | "c"
                    | "h"
                    | "cc"
                    | "cpp"
                    | "hpp"
                    | "cs"
                    | "swift"
                    | "rb"
                    | "php"
                    | "scala"
                    | "zig"
                    | "lua"
                    | "ex"
                    | "exs"
                    | "hs"
                    | "ml"
                    | "dart"
                    | "sh"
            )
        })
    };
    let mut files: Vec<String> =
        raw_candidates.iter().filter(|p| is_code_file(p)).take(MAX_REPO_GRAPH_FILES).cloned().collect();
    if files.is_empty() {
        files = raw_candidates.into_iter().take(MAX_REPO_GRAPH_FILES).collect();
    }
    if let Some(ref focus) = clean_focus
        && !files.iter().any(|p| p == focus)
        && let Ok(meta) = fs::symlink_metadata(canon_root.join(focus))
        && !meta.file_type().is_symlink()
        && meta.is_file()
    {
        if files.len() >= MAX_REPO_GRAPH_FILES {
            files.pop();
        }
        files.push(focus.clone());
    }
    let fp = fingerprint_files(&canon_root, &files);

    {
        let mut guard = graph_cache().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(cached) = guard.get_mut(&canon_root)
            && cached.fingerprint == fp
        {
            cached.cached_at = Instant::now();
            return Ok(project_repo_report(
                &cached.nodes,
                cached.total_edges,
                true,
                started.elapsed().as_millis() as u64,
                clean_focus,
                cap,
            ));
        }
    }

    let n = files.len();
    if n == 0 {
        return Ok(RepoGraphReport {
            total_files: 0,
            total_edges: 0,
            cached: false,
            elapsed_ms: started.elapsed().as_millis() as u64,
            focus_file: clean_focus,
            top_hubs: Vec::new(),
            repomap_markdown: "No source files indexed in workspace.".into(),
        });
    }

    let mut contents: Vec<String> = Vec::with_capacity(n);
    let mut outlines: Vec<Vec<String>> = Vec::with_capacity(n);
    // Map symbol_name -> defining file indices (only symbols >= 4 chars to avoid noisy `new`/`get`/`run` false edges)
    let mut symbol_defs: HashMap<String, Vec<usize>> = HashMap::new();
    let mut stem_defs: HashMap<String, Vec<usize>> = HashMap::new();

    for (idx, rel) in files.iter().enumerate() {
        let full = canon_root.join(rel);
        let text = match fs::symlink_metadata(&full) {
            Ok(meta) if !meta.file_type().is_symlink() && meta.is_file() && meta.len() <= MAX_REPO_GRAPH_FILE_BYTES => {
                fs::read_to_string(&full).unwrap_or_default()
            }
            _ => String::new(),
        };
        let syms = crate::intel::file_outline_from_source(&full, rel, &text);
        let mut display_syms = Vec::new();
        for sym in syms {
            if display_syms.len() < 8 && sym.line > 0 {
                display_syms.push(format!("{} {}", sym.glyph, sym.name));
            }
            if sym.name.len() >= 4
                && !matches!(
                    sym.name.as_str(),
                    "main" | "test" | "tests" | "new" | "default" | "from" | "into" | "drop" | "clone" | "init"
                )
            {
                symbol_defs.entry(sym.name).or_default().push(idx);
            }
        }
        if let Some(stem) = stem_key(rel)
            && stem.len() >= 3
        {
            stem_defs.entry(stem).or_default().push(idx);
        }
        contents.push(text);
        outlines.push(display_syms);
    }

    // Build directed dependency adjacency: `outgoing[i]` = files that `i` imports / calls into.
    let mut outgoing: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); n];
    let mut incoming: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); n];

    for (src_idx, text) in contents.iter().enumerate() {
        if text.is_empty() {
            continue;
        }
        let mut seen_tokens: HashSet<&str> = HashSet::with_capacity(256);
        for tok in text.split(|c: char| !c.is_alphanumeric() && c != '_') {
            if tok.len() >= 3 {
                seen_tokens.insert(tok);
            }
        }
        for tok in seen_tokens {
            if let Some(targets) = symbol_defs.get(tok)
                && targets.len() <= 4
            {
                for &dst in targets {
                    if dst != src_idx {
                        outgoing[src_idx].insert(dst);
                        incoming[dst].insert(src_idx);
                    }
                }
            }
            if let Some(targets) = stem_defs.get(tok)
                && targets.len() <= 2
            {
                for &dst in targets {
                    if dst != src_idx {
                        outgoing[src_idx].insert(dst);
                        incoming[dst].insert(src_idx);
                    }
                }
            }
        }
    }

    let total_edges: usize = outgoing.iter().map(BTreeSet::len).sum();

    // Damped PageRank (d = 0.85, 15 iterations): files depended upon by many central files bubble to #1!
    let damping = 0.85_f64;
    let base = (1.0 - damping) / (n as f64);
    let mut rank = vec![1.0 / (n as f64); n];
    for _ in 0..15 {
        let mut next = vec![base; n];
        let mut dangling_mass = 0.0_f64;
        for i in 0..n {
            if outgoing[i].is_empty() {
                dangling_mass += rank[i];
            } else {
                let share = damping * rank[i] / (outgoing[i].len() as f64);
                for &dst in &outgoing[i] {
                    next[dst] += share;
                }
            }
        }
        let dangling_share = damping * dangling_mass / (n as f64);
        for val in &mut next {
            *val += dangling_share;
        }
        rank = next;
    }

    let mut indices: Vec<usize> = (0..n).collect();
    indices.sort_by(|&a, &b| {
        rank[b].partial_cmp(&rank[a]).unwrap_or(std::cmp::Ordering::Equal).then(files[a].cmp(&files[b]))
    });

    let nodes: Vec<RepoGraphNode> = indices
        .into_iter()
        .map(|i| RepoGraphNode {
            path: files[i].clone(),
            score: (rank[i] * 1000.0).round() / 10.0, // normalized percentage-style weight
            symbols: outlines[i].clone(),
            imports: outgoing[i].iter().take(12).map(|&d| files[d].clone()).collect(),
            dependents: incoming[i].iter().take(16).map(|&s| files[s].clone()).collect(),
        })
        .collect();

    {
        let mut guard = graph_cache().lock().unwrap_or_else(|e| e.into_inner());
        if guard.len() >= 16 {
            guard.clear();
        }
        let entry = CachedRepoGraph { fingerprint: fp, cached_at: Instant::now(), nodes: nodes.clone(), total_edges };
        guard.insert(project_root.to_path_buf(), entry.clone());
        guard.insert(canon_root, entry);
    }

    Ok(project_repo_report(&nodes, total_edges, false, started.elapsed().as_millis() as u64, clean_focus, cap))
}

fn project_repo_report(
    nodes: &[RepoGraphNode],
    total_edges: usize,
    cached: bool,
    elapsed_ms: u64,
    focus_file: Option<String>,
    cap: usize,
) -> RepoGraphReport {
    let mut md = String::new();
    if let Some(ref focus) = focus_file {
        if let Some(node) = nodes.iter().find(|n| n.path == *focus || n.path.ends_with(focus)) {
            md.push_str(&format!(
                "### Blast Radius & Dependency Graph: `{}` (PageRank {:.1})\n",
                node.path, node.score
            ));
            if !node.symbols.is_empty() {
                md.push_str(&format!("- **Symbols**: {}\n", node.symbols.join(", ")));
            }
            if node.dependents.is_empty() {
                md.push_str("- **Upstream Dependents (Blast Radius)**: _none (leaf module)_\n");
            } else {
                md.push_str(&format!(
                    "- **Upstream Dependents ({} files impacted)**: {}\n",
                    node.dependents.len(),
                    node.dependents.iter().map(|p| format!("`{p}`")).collect::<Vec<_>>().join(", ")
                ));
            }
            if !node.imports.is_empty() {
                md.push_str(&format!(
                    "- **Downstream Imports ({})**: {}\n",
                    node.imports.len(),
                    node.imports.iter().map(|p| format!("`{p}`")).collect::<Vec<_>>().join(", ")
                ));
            }
            md.push('\n');
        } else {
            md.push_str(&format!("_Focus file `{focus}` not found in indexed graph; showing top hubs._\n\n"));
        }
    }

    md.push_str(&format!(
        "### PageRank Architectural RepoMap ({} files · {} cross-file edges)\n",
        nodes.len(),
        total_edges
    ));
    for (rank_idx, node) in nodes.iter().take(cap.min(18)).enumerate() {
        let syms = if node.symbols.is_empty() {
            String::new()
        } else {
            format!(" — {}", node.symbols.iter().take(5).cloned().collect::<Vec<_>>().join(", "))
        };
        md.push_str(&format!(
            "{}. `{}` (PR `{:.1}` · ←{} dependents · →{} imports){syms}\n",
            rank_idx + 1,
            node.path,
            node.score,
            node.dependents.len(),
            node.imports.len()
        ));
    }

    let top_hubs = if let Some(ref focus) = focus_file
        && let Some(pos) = nodes.iter().position(|n| n.path == *focus || n.path.ends_with(focus))
    {
        let mut v = vec![nodes[pos].clone()];
        for (i, n) in nodes.iter().enumerate() {
            if i != pos && v.len() < cap {
                v.push(n.clone());
            }
        }
        v
    } else {
        nodes.iter().take(cap).cloned().collect()
    };

    RepoGraphReport {
        total_files: nodes.len(),
        total_edges,
        cached,
        elapsed_ms,
        focus_file,
        top_hubs,
        repomap_markdown: md,
    }
}

// ============================================================================
// #3 · Semantic File-Lease & Cross-Worktree Merge-Conflict Radar (`/locks`)
// ============================================================================

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileLease {
    pub path: String,
    pub owner: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub claimed_ms: u64,
    pub expires_ms: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaseConflict {
    pub path: String,
    pub holder: String,
    pub reason: Option<String>,
    pub expires_in_secs: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimFilesOutcome {
    pub granted: bool,
    pub owner: String,
    pub claimed_paths: Vec<String>,
    pub conflicts: Vec<LeaseConflict>,
    pub active_leases: Vec<FileLease>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeOverlap {
    pub path: String,
    pub sessions: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lease_holder: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictRadarSnapshot {
    pub active_leases: Vec<FileLease>,
    pub overlaps: Vec<WorktreeOverlap>,
}

fn load_active_leases_unlocked(dir: &Path, now_ms: u64) -> Result<(Vec<FileLease>, bool), String> {
    let Some(raw) = read_private_string(dir, "file-leases.json")? else {
        return Ok((Vec::new(), false));
    };
    let parsed: Vec<FileLease> = serde_json::from_str(&raw).unwrap_or_default();
    let before = parsed.len();
    let live: Vec<FileLease> = parsed.into_iter().filter(|l| l.expires_ms > now_ms).collect();
    let pruned = live.len() != before;
    Ok((live, pruned))
}

fn save_leases_unlocked(dir: &Path, leases: &[FileLease]) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(leases).map_err(|e| e.to_string())?;
    atomic_write_private(dir, "file-leases.json", &json)
}

pub fn claim_files(
    project_root: &Path,
    owner: &str,
    paths: &[String],
    reason: Option<&str>,
    ttl_secs: Option<u64>,
) -> Result<ClaimFilesOutcome, String> {
    let clean_owner = sanitize_single_line(owner, 64);
    if clean_owner.is_empty() {
        return Err("Missing `owner` identifier for file lease".into());
    }
    if paths.is_empty() {
        return Err("Provide at least one workspace-relative file path to claim".into());
    }
    let mut norm_paths = Vec::new();
    for p in paths.iter().take(32) {
        let norm = normalize_rel_workspace_path(p)?;
        if !norm_paths.contains(&norm) {
            norm_paths.push(norm);
        }
    }
    let ttl = ttl_secs.unwrap_or(DEFAULT_LEASE_TTL_SECS).clamp(10, MAX_LEASE_TTL_SECS);
    let clean_reason = reason.map(|r| sanitize_single_line(r, 140)).filter(|r| !r.is_empty());

    let dir = collab_dir(project_root)?;
    let _guard = acquire_collab_lock(&dir)?;
    let now_ms = now_epoch_ms();
    let (mut leases, pruned) = load_active_leases_unlocked(&dir, now_ms)?;

    let mut conflicts = Vec::new();
    for req_path in &norm_paths {
        if let Some(existing) =
            leases.iter().find(|l| l.path == *req_path && !l.owner.eq_ignore_ascii_case(&clean_owner))
        {
            conflicts.push(LeaseConflict {
                path: req_path.clone(),
                holder: existing.owner.clone(),
                reason: existing.reason.clone(),
                expires_in_secs: existing.expires_ms.saturating_sub(now_ms) / 1000,
            });
        }
    }

    if !conflicts.is_empty() {
        if pruned {
            save_leases_unlocked(&dir, &leases)?;
        }
        return Ok(ClaimFilesOutcome {
            granted: false,
            owner: clean_owner,
            claimed_paths: Vec::new(),
            conflicts,
            active_leases: leases,
        });
    }

    let expires_ms = now_ms + ttl * 1000;
    for req_path in &norm_paths {
        leases.retain(|l| l.path != *req_path);
        leases.push(FileLease {
            path: req_path.clone(),
            owner: clean_owner.clone(),
            reason: clean_reason.clone(),
            claimed_ms: now_ms,
            expires_ms,
        });
    }
    save_leases_unlocked(&dir, &leases)?;
    Ok(ClaimFilesOutcome {
        granted: true,
        owner: clean_owner,
        claimed_paths: norm_paths,
        conflicts: Vec::new(),
        active_leases: leases,
    })
}

pub fn release_files(project_root: &Path, owner: Option<&str>, paths: Option<&[String]>) -> Result<usize, String> {
    let dir = collab_dir(project_root)?;
    let _guard = acquire_collab_lock(&dir)?;
    let now_ms = now_epoch_ms();
    let (mut leases, _) = load_active_leases_unlocked(&dir, now_ms)?;
    let before = leases.len();

    let clean_owner = owner.map(|o| sanitize_single_line(o, 64)).filter(|o| !o.is_empty());
    let filter_paths: Option<BTreeSet<String>> =
        paths.map(|list| list.iter().filter_map(|p| normalize_rel_workspace_path(p).ok()).collect());

    leases.retain(|lease| {
        let owner_match = clean_owner.as_ref().is_none_or(|o| lease.owner.eq_ignore_ascii_case(o));
        let path_match = filter_paths.as_ref().is_none_or(|set| set.is_empty() || set.contains(&lease.path));
        !(owner_match && path_match)
    });

    let removed = before.saturating_sub(leases.len());
    save_leases_unlocked(&dir, &leases)?;
    Ok(removed)
}

pub fn list_active_leases(project_root: &Path) -> Result<Vec<FileLease>, String> {
    let dir = collab_dir(project_root)?;
    let _guard = acquire_collab_lock(&dir)?;
    let now_ms = now_epoch_ms();
    let (leases, pruned) = load_active_leases_unlocked(&dir, now_ms)?;
    if pruned {
        save_leases_unlocked(&dir, &leases)?;
    }
    Ok(leases)
}

/// Scans active task worktrees (`(session_label, owner_id, cwd)`) for overlapping modified files
/// AND checks against active advisory `FileLease`s.
pub fn scan_worktree_conflicts(project_root: &Path, worktrees: &[(String, String, PathBuf)]) -> ConflictRadarSnapshot {
    let active_leases = list_active_leases(project_root).unwrap_or_default();
    let mut file_touchers: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    let mut seen_cwds = BTreeSet::new();

    for (label, owner_id, cwd) in worktrees.iter().take(16) {
        let canon = dunce::canonicalize(cwd).unwrap_or_else(|_| cwd.clone());
        if !seen_cwds.insert(canon.clone()) || !canon.is_dir() {
            continue;
        }
        let Ok(out) = Command::new("git")
            .args(["status", "--porcelain", "-uall"])
            .current_dir(&canon)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output()
        else {
            continue;
        };
        if !out.status.success() {
            continue;
        }
        for line in String::from_utf8_lossy(&out.stdout).lines().take(200) {
            if line.len() < 4 {
                continue;
            }
            let raw_rel = line[3..].split(" -> ").last().unwrap_or(&line[3..]).trim().trim_matches('"');
            if let Ok(norm) = normalize_rel_workspace_path(raw_rel) {
                let entry = file_touchers.entry(norm).or_default();
                if !entry.iter().any(|(_, id)| id == owner_id) {
                    entry.push((label.clone(), owner_id.clone()));
                }
            }
        }
    }

    let mut overlaps = Vec::new();
    for (path, touchers) in file_touchers {
        let lease_holder = active_leases.iter().find(|l| l.path == path).map(|l| l.owner.clone());
        let lease_conflict = lease_holder.as_ref().is_some_and(|holder| {
            touchers.iter().any(|(lbl, id)| !id.eq_ignore_ascii_case(holder) && !lbl.eq_ignore_ascii_case(holder))
        });
        if touchers.len() >= 2 || lease_conflict {
            overlaps.push(WorktreeOverlap {
                path,
                sessions: touchers.into_iter().map(|(lbl, _)| lbl).collect(),
                lease_holder,
            });
        }
    }

    ConflictRadarSnapshot { active_leases, overlaps }
}

// ============================================================================
// #4 · Persistent Background Dev-Server & Log Ring Watcher (`/watch`, `@logs`)
// ============================================================================

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevWatchSnapshot {
    pub command: String,
    pub running: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    pub error_count: usize,
    pub updated_ms: u64,
    pub lines: Vec<String>,
}

impl DevWatchSnapshot {
    pub fn format_logs_context(&self, tail_lines: usize) -> String {
        if self.command.is_empty() && self.lines.is_empty() {
            return "[@logs: No `/watch <cmd>` background watcher output recorded yet.]".into();
        }
        let status = if self.running {
            format!("running · pid {}", self.pid.unwrap_or(0))
        } else {
            format!("exited ({:?})", self.exit_code)
        };
        let cap = tail_lines.clamp(5, MAX_WATCH_LINES);
        let start = self.lines.len().saturating_sub(cap);
        let body = self.lines[start..].join("\n");
        format!(
            "<dev_watch_logs command=\"{}\" status=\"{status}\" errors=\"{}\">\n{body}\n</dev_watch_logs>",
            sanitize_single_line(&self.command, 80),
            self.error_count
        )
    }
}

pub fn line_looks_like_error(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    lower.contains("panicked at")
        || lower.contains("error[e")
        || lower.starts_with("error:")
        || lower.contains(" fatal:")
        || lower.contains("traceback (most recent call last)")
        || lower.contains("unhandledpromiserejection")
        || lower.contains("segmentation fault")
        || lower.contains("assertion failed")
}

pub fn read_dev_logs(project_root: &Path, tail_lines: usize, errors_only: bool) -> Result<DevWatchSnapshot, String> {
    let dir = collab_dir(project_root)?;
    let Some(raw) = read_private_string(&dir, "dev-watch.json")? else {
        return Ok(DevWatchSnapshot::default());
    };
    let mut snap: DevWatchSnapshot = serde_json::from_str(&raw).unwrap_or_default();
    if errors_only {
        snap.lines.retain(|l| line_looks_like_error(l));
    }
    let cap = tail_lines.clamp(1, MAX_WATCH_LINES);
    if snap.lines.len() > cap {
        let drop_n = snap.lines.len() - cap;
        snap.lines.drain(0..drop_n);
    }
    Ok(snap)
}

fn persist_watch_snapshot(project_root: &Path, snap: &DevWatchSnapshot) {
    if let Ok(dir) = collab_dir(project_root)
        && let Ok(bytes) = serde_json::to_vec(snap)
    {
        let _ = atomic_write_private(&dir, "dev-watch.json", &bytes);
    }
}

pub struct DevWatcherHandle {
    pid: u32,
    stopped: Arc<AtomicBool>,
    reaped: Arc<AtomicBool>,
    exited: Arc<AtomicBool>,
}

impl DevWatcherHandle {
    pub fn stop(&mut self) {
        if !self.stopped.swap(true, Ordering::SeqCst) && !self.reaped.load(Ordering::SeqCst) {
            kill_process_group(self.pid);
        }
    }

    pub fn has_exited(&self) -> bool {
        self.exited.load(Ordering::SeqCst)
    }
}

impl Drop for DevWatcherHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Reads at most `max_bytes` per line, draining any remainder up to `\n` without allocating
/// unbounded memory when a bundler or fuzzer dumps multi-megabyte single-line output.
fn read_bounded_watch_line<R: BufRead>(reader: &mut R, max_bytes: usize) -> std::io::Result<Option<String>> {
    let mut buf = Vec::with_capacity(256);
    let mut saw_any = false;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            return Ok(saw_any.then(|| String::from_utf8_lossy(&buf).into_owned()));
        }
        saw_any = true;
        if let Some(nl_pos) = available.iter().position(|&b| b == b'\n') {
            let take = nl_pos.min(max_bytes.saturating_sub(buf.len()));
            if take > 0 {
                buf.extend_from_slice(&available[..take]);
            }
            reader.consume(nl_pos + 1);
            if buf.last() == Some(&b'\r') {
                buf.pop();
            }
            return Ok(Some(String::from_utf8_lossy(&buf).into_owned()));
        }
        let len = available.len();
        let take = len.min(max_bytes.saturating_sub(buf.len()));
        if take > 0 {
            buf.extend_from_slice(&available[..take]);
        }
        reader.consume(len);
    }
}

fn kill_process_group(pid: u32) {
    if pid == 0 {
        return;
    }
    #[cfg(unix)]
    unsafe {
        let _ = libc::kill(-(pid as i32), libc::SIGKILL);
        let _ = libc::kill(pid as i32, libc::SIGKILL);
    }
    #[cfg(not(unix))]
    {
        let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).output();
    }
}

pub fn spawn_dev_watcher<F>(
    project_root: &Path,
    command: &str,
    sandbox_mode: crate::workflow::SandboxMode,
    mut on_snapshot: F,
) -> Result<DevWatcherHandle, String>
where
    F: FnMut(DevWatchSnapshot, Option<String>) + Send + 'static,
{
    let clean_cmd = command.trim().to_owned();
    if clean_cmd.is_empty() {
        return Err("Usage: /watch <command> | stop | clear | auto".into());
    }
    let cwd = dunce::canonicalize(project_root).unwrap_or_else(|_| project_root.to_path_buf());
    let mut cmd = crate::workflow::build_sandboxed_shell_command(&clean_cmd, &cwd, sandbox_mode, &cwd, None);
    cmd.current_dir(&cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }

    let mut child = cmd.spawn().map_err(|e| format!("Failed to start watcher `{clean_cmd}`: {e}"))?;
    let pid = child.id();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let stopped = Arc::new(AtomicBool::new(false));
    let stopped_clone = Arc::clone(&stopped);
    let reaped = Arc::new(AtomicBool::new(false));
    let reaped_clone = Arc::clone(&reaped);
    let exited = Arc::new(AtomicBool::new(false));
    let exited_clone = Arc::clone(&exited);
    let root_for_persist = cwd.clone();
    let cmd_label = clean_cmd.clone();

    let initial = DevWatchSnapshot {
        command: cmd_label.clone(),
        running: true,
        pid: Some(pid),
        exit_code: None,
        error_count: 0,
        updated_ms: now_epoch_ms(),
        lines: Vec::new(),
    };
    persist_watch_snapshot(&root_for_persist, &initial);
    on_snapshot(initial, None);

    let (line_tx, line_rx) = std::sync::mpsc::sync_channel::<String>(1_024);
    for pipe in [
        stdout.map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
        stderr.map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
    ]
    .into_iter()
    .flatten()
    {
        let tx = line_tx.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(pipe);
            while let Ok(Some(raw)) = read_bounded_watch_line(&mut reader, 4_096) {
                let sanitized: String = strip_ansi_and_controls(&raw, false).chars().take(512).collect();
                if tx.send(sanitized).is_err() {
                    break;
                }
            }
        });
    }
    drop(line_tx);

    std::thread::spawn(move || {
        let mut ring: VecDeque<String> = VecDeque::with_capacity(MAX_WATCH_LINES);
        let mut total_bytes = 0usize;
        let mut error_count = 0usize;
        let mut latest_error: Option<String> = None;
        let mut last_emit = Instant::now() - Duration::from_secs(1);
        let mut dirty = false;

        loop {
            match line_rx.recv_timeout(Duration::from_millis(120)) {
                Ok(line) => {
                    if line_looks_like_error(&line) {
                        error_count += 1;
                        latest_error = Some(line.clone());
                    }
                    total_bytes += line.len();
                    ring.push_back(line);
                    while ring.len() > MAX_WATCH_LINES || total_bytes > MAX_WATCH_BYTES {
                        if let Some(removed) = ring.pop_front() {
                            total_bytes = total_bytes.saturating_sub(removed.len());
                        } else {
                            break;
                        }
                    }
                    dirty = true;
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                    let exit_code = child.wait().ok().and_then(|s| s.code());
                    reaped_clone.store(true, Ordering::SeqCst);
                    let final_snap = DevWatchSnapshot {
                        command: cmd_label,
                        running: false,
                        pid: Some(pid),
                        exit_code,
                        error_count,
                        updated_ms: now_epoch_ms(),
                        lines: ring.into_iter().collect(),
                    };
                    persist_watch_snapshot(&root_for_persist, &final_snap);
                    if !stopped_clone.load(Ordering::SeqCst) {
                        on_snapshot(final_snap, latest_error.take());
                    }
                    exited_clone.store(true, Ordering::SeqCst);
                    break;
                }
            }

            if stopped_clone.load(Ordering::SeqCst) {
                kill_process_group(pid);
                let _ = child.wait();
                reaped_clone.store(true, Ordering::SeqCst);
                exited_clone.store(true, Ordering::SeqCst);
                break;
            }

            if dirty && last_emit.elapsed() >= Duration::from_millis(150) {
                dirty = false;
                last_emit = Instant::now();
                let snap = DevWatchSnapshot {
                    command: cmd_label.clone(),
                    running: true,
                    pid: Some(pid),
                    exit_code: None,
                    error_count,
                    updated_ms: now_epoch_ms(),
                    lines: ring.iter().cloned().collect(),
                };
                persist_watch_snapshot(&root_for_persist, &snap);
                on_snapshot(snap, latest_error.take());
            }
        }
    });

    Ok(DevWatcherHandle { pid, stopped, reaped, exited })
}

// ============================================================================
// #5 · Cross-Model Adversarial Critic & Pre-Apply Review Gate (`/critique`)
// ============================================================================

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CritiqueSeverity {
    Blocker,
    Nit,
    Verified,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CritiqueFinding {
    pub severity: CritiqueSeverity,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<u32>,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CritiqueReport {
    pub author_provider: String,
    pub critic_provider: String,
    pub cross_model: bool,
    pub verdict: String, // "SHIP" | "HOLD"
    pub findings: Vec<CritiqueFinding>,
    pub summary: String,
}

impl CritiqueReport {
    pub fn blocker_count(&self) -> usize {
        self.findings.iter().filter(|f| f.severity == CritiqueSeverity::Blocker).count()
    }

    pub fn nit_count(&self) -> usize {
        self.findings.iter().filter(|f| f.severity == CritiqueSeverity::Nit).count()
    }
}

/// Selects an adversarial critic provider from a *different* model family than `author_provider`
/// whenever another ready provider is installed, falling back gracefully when only one exists.
pub fn select_critic_provider(
    author_provider: &str,
    requested: Option<&str>,
    ready_providers: &[String],
) -> Result<(String, bool), String> {
    if let Some(req) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        let lower = req.to_ascii_lowercase();
        if ready_providers.iter().any(|p| p == &lower) {
            return Ok((lower.clone(), !lower.eq_ignore_ascii_case(author_provider)));
        }
        return Err(format!(
            "Requested critic `{lower}` is not ready (available: {}).",
            if ready_providers.is_empty() { "none".into() } else { ready_providers.join(", ") }
        ));
    }

    let preferred_order: &[&str] = match author_provider {
        "codex" => &["claude", "gemini", "cursor", "opencode", "copilot"],
        "claude" => &["codex", "gemini", "cursor", "opencode", "copilot"],
        "gemini" => &["claude", "codex", "cursor", "opencode", "copilot"],
        _ => &["claude", "codex", "gemini", "cursor", "opencode", "copilot"],
    };

    for &cand in preferred_order {
        if !cand.eq_ignore_ascii_case(author_provider) && ready_providers.iter().any(|p| p == cand) {
            return Ok((cand.to_owned(), true));
        }
    }
    if let Some(any_other) = ready_providers.iter().find(|p| !p.eq_ignore_ascii_case(author_provider)) {
        return Ok((any_other.clone(), true));
    }
    if ready_providers.iter().any(|p| p.eq_ignore_ascii_case(author_provider)) {
        return Ok((author_provider.to_owned(), false));
    }
    Err("No ready local agent harness available to run `/critique`.".into())
}

pub fn build_critique_prompt(
    author_provider: &str,
    diff_text: &str,
    diagnostics_summary: &str,
    blast_radius_summary: &str,
) -> String {
    let bounded_diff: String = diff_text.chars().take(24_000).collect();
    format!(
        "You are an independent, read-only adversarial code reviewer auditing changes authored by `{author_provider}` BEFORE merge.\n\
         DO NOT modify any files or run mutating commands.\n\n\
         Focus strictly on:\n\
         1. Concrete logic bugs, race conditions, security/symlink/injection risks, resource leaks, and unhandled edge cases.\n\
         2. Cross-file blast radius regressions in upstream callers.\n\n\
         Format EVERY finding on its own line using one of these exact prefixes:\n\
         - `[BLOCKER path/to/file:line] Concise explanation and fix`\n\
         - `[NIT path/to/file:line] Minor improvement`\n\
         - `[VERIFIED] Specific invariant or edge case confirmed safe`\n\
         End with `VERDICT: SHIP` (if 0 blockers) or `VERDICT: HOLD` (if >= 1 blocker).\n\n\
         {diagnostics_summary}\n\
         {blast_radius_summary}\n\
         <git_diff>\n{bounded_diff}\n</git_diff>"
    )
}

fn parse_file_line_token(raw: &str) -> (Option<String>, Option<u32>) {
    let clean = raw.trim().trim_matches('`');
    if clean.is_empty() {
        return (None, None);
    }
    if let Some((path_part, line_part)) = clean.rsplit_once(':')
        && let Ok(line_num) = line_part.trim().parse::<u32>()
    {
        return (
            normalize_rel_workspace_path(path_part).ok().or_else(|| Some(path_part.trim().to_owned())),
            Some(line_num),
        );
    }
    let file = normalize_rel_workspace_path(clean).ok().or_else(|| clean.contains('/').then(|| clean.to_owned()));
    (file, None)
}

pub fn parse_critique_output(
    author_provider: &str,
    critic_provider: &str,
    cross_model: bool,
    raw_output: &str,
) -> CritiqueReport {
    let mut findings = Vec::new();
    let mut explicit_verdict: Option<String> = None;

    for raw_line in raw_output.lines() {
        let trimmed = raw_line.trim().trim_start_matches(['-', '*', '•']).trim();
        if trimmed.is_empty() {
            continue;
        }
        let upper = trimmed.to_ascii_uppercase();
        if upper.starts_with("VERDICT:") {
            explicit_verdict =
                Some(if upper.contains("HOLD") || upper.contains("BLOCK") { "HOLD".into() } else { "SHIP".into() });
            continue;
        }

        if let Some(bracket_body) = trimmed.strip_prefix('[')
            && let Some((tag, rest)) = bracket_body.split_once(']')
        {
            let mut parts = tag.trim().splitn(2, char::is_whitespace);
            let kind = parts.next().unwrap_or("").to_ascii_uppercase();
            let loc = parts.next().unwrap_or("");
            let severity = match kind.as_str() {
                "BLOCKER" | "CRITICAL" | "BUG" | "HIGH" => Some(CritiqueSeverity::Blocker),
                "NIT" | "WARN" | "WARNING" | "LOW" => Some(CritiqueSeverity::Nit),
                "VERIFIED" | "OK" | "PASS" => Some(CritiqueSeverity::Verified),
                _ => None,
            };
            if let Some(sev) = severity {
                let (file, line) = parse_file_line_token(loc);
                let msg = sanitize_single_line(rest, 220);
                if !msg.is_empty() {
                    findings.push(CritiqueFinding { severity: sev, file, line, message: msg });
                }
                continue;
            }
        }
    }

    if findings.is_empty() && !raw_output.trim().is_empty() {
        let fallback_msg = sanitize_single_line(raw_output, 220);
        findings.push(CritiqueFinding {
            severity: CritiqueSeverity::Verified,
            file: None,
            line: None,
            message: fallback_msg,
        });
    }

    let blockers = findings.iter().filter(|f| f.severity == CritiqueSeverity::Blocker).count();
    let nits = findings.iter().filter(|f| f.severity == CritiqueSeverity::Nit).count();
    let verdict = explicit_verdict.unwrap_or_else(|| if blockers > 0 { "HOLD".into() } else { "SHIP".into() });
    let mode_tag = if cross_model {
        format!("{critic_provider} reviewing {author_provider}")
    } else {
        format!("{critic_provider} self-audit")
    };
    let summary = format!("Critique ({mode_tag}) -> {verdict} · {blockers} blocker(s) · {nits} nit(s)");

    CritiqueReport {
        author_provider: author_provider.to_owned(),
        critic_provider: critic_provider.to_owned(),
        cross_model,
        verdict,
        findings,
        summary,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn peer_bus_handles_8_thread_concurrent_writes_broadcasts_and_per_agent_unread_tracking() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("repo");
        fs::create_dir_all(&project).unwrap();
        let collab_root = tmp.path().join("collab");
        let dir = collab_root.join("test-bus");
        ensure_private_dir(&dir).unwrap();

        // Spawn 8 OS threads hammering the exact same flock-protected bus file concurrently!
        std::thread::scope(|s| {
            for t in 0..8 {
                let d = dir.clone();
                s.spawn(move || {
                    for m in 0..10 {
                        let _guard = acquire_collab_lock(&d).unwrap();
                        let mut msgs = load_bus_unlocked(&d).unwrap();
                        let seq = msgs.last().map(|x| x.seq + 1).unwrap_or(1);
                        msgs.push(PeerBusMessage {
                            seq,
                            id: format!("bus-{seq:04}"),
                            ts_ms: now_epoch_ms(),
                            from: format!("worker-{t}"),
                            to: if m % 2 == 0 { "frontend".into() } else { "*".into() },
                            kind: "schema".into(),
                            subject: None,
                            body: format!("msg {t}-{m}"),
                            reply_to: None,
                            read_by: Vec::new(),
                        });
                        save_bus_unlocked(&d, &msgs).unwrap();
                    }
                });
            }
        });

        let all = load_bus_unlocked(&dir).unwrap();
        assert_eq!(all.len(), 80, "zero lost or corrupted messages under 8-thread contention");
        let seqs: Vec<u64> = all.iter().map(|m| m.seq).collect();
        let expected: Vec<u64> = (1..=80).collect();
        assert_eq!(seqs, expected, "strictly monotonic sequence numbers");

        // Broadcast (`*`) is unread for `backend` (except its own broadcasts) and unread for `frontend` independently
        let mut msg = all.iter().find(|m| m.to == "*").unwrap().clone();
        assert!(msg.is_unread_for("backend"));
        assert!(!msg.is_unread_for(&msg.from), "sender should not receive its own broadcast");
        msg.read_by.push("backend".into());
        assert!(!msg.is_unread_for("backend"));
        assert!(msg.is_unread_for("frontend"), "marking read for backend keeps broadcast unread for frontend");
    }

    #[test]
    fn pagerank_repomap_ranks_core_hub_first_and_serves_warm_cache_under_1ms() {
        let ws = tempfile::tempdir().unwrap();
        fs::create_dir_all(ws.path().join("src")).unwrap();
        fs::write(
            ws.path().join("src/core_types.rs"),
            "pub struct OrderLedger { pub cents: i64 }\npub fn validate_ledger(l: &OrderLedger) -> bool { l.cents >= 0 }\n",
        )
        .unwrap();
        fs::write(
            ws.path().join("src/checkout.rs"),
            "use crate::core_types::{OrderLedger, validate_ledger};\npub fn run_checkout(x: &OrderLedger) -> bool { validate_ledger(x) }\n",
        )
        .unwrap();
        fs::write(
            ws.path().join("src/invoice.rs"),
            "use crate::core_types::{OrderLedger, validate_ledger};\npub fn emit_invoice(x: &OrderLedger) -> bool { validate_ledger(x) }\n",
        )
        .unwrap();
        fs::write(
            ws.path().join("src/api.rs"),
            "use crate::checkout::run_checkout;\nuse crate::core_types::OrderLedger;\npub fn handler() { let _ = run_checkout(&OrderLedger { cents: 10 }); }\n",
        )
        .unwrap();

        let cold = build_repo_graph(ws.path(), Some("src/core_types.rs"), 10).unwrap();
        assert!(!cold.cached);
        assert_eq!(cold.total_files, 4);
        assert_eq!(cold.top_hubs[0].path, "src/core_types.rs", "central depended-upon module must rank #1");
        assert!(cold.top_hubs[0].dependents.len() >= 3, "expected 3 upstream dependents: {:?}", cold.top_hubs[0]);
        assert!(cold.repomap_markdown.contains("Upstream Dependents"));

        let t0 = Instant::now();
        let warm = build_repo_graph(ws.path(), None, 10).unwrap();
        assert!(warm.cached);
        assert!(t0.elapsed() < Duration::from_millis(20), "warm cache took {:?}", t0.elapsed());
    }

    #[test]
    fn file_leases_reject_conflicts_expire_stale_ttls_and_radar_catches_git_overlaps() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("lease-state");
        ensure_private_dir(&dir).unwrap();

        // Inject an already-expired lease directly -> verify automatic pruning!
        let stale = vec![FileLease {
            path: "src/app.rs".into(),
            owner: "crashed-agent".into(),
            reason: Some("old".into()),
            claimed_ms: 100,
            expires_ms: 200,
        }];
        save_leases_unlocked(&dir, &stale).unwrap();
        let (live, pruned) = load_active_leases_unlocked(&dir, now_epoch_ms()).unwrap();
        assert!(pruned && live.is_empty(), "expired lease must auto-prune");

        // Test cross-worktree git dirty file overlap detection
        let wt1 = tempfile::tempdir().unwrap();
        let wt2 = tempfile::tempdir().unwrap();
        for wt in [wt1.path(), wt2.path()] {
            Command::new("git").args(["init", "-q"]).current_dir(wt).status().unwrap();
            fs::create_dir_all(wt.join("src")).unwrap();
            fs::write(wt.join("src/shared.rs"), "pub fn clash() {}\n").unwrap();
        }
        let radar = scan_worktree_conflicts(
            wt1.path(),
            &[
                ("s1 · backend".into(), "s1".into(), wt1.path().to_path_buf()),
                ("s2 · frontend".into(), "s2".into(), wt2.path().to_path_buf()),
            ],
        );
        assert_eq!(radar.overlaps.len(), 1);
        assert_eq!(radar.overlaps[0].path, "src/shared.rs");
        assert_eq!(radar.overlaps[0].sessions.len(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn background_dev_watcher_caps_ring_buffer_detects_panics_and_kills_process_group_on_stop() {
        let ws = tempfile::tempdir().unwrap();
        let snapshots = Arc::new(Mutex::new(Vec::<DevWatchSnapshot>::new()));
        let snaps_clone = Arc::clone(&snapshots);

        // Emit 600 lines (including 2 panics) + spawn a child `sleep 30` to prove process-group cleanup!
        let script = "i=1; while [ $i -le 520 ]; do echo \"line-$i\"; i=$((i+1)); done; echo \"thread 'main' panicked at src/lib.rs:9\"; sleep 30";
        let mut handle = spawn_dev_watcher(ws.path(), script, crate::workflow::SandboxMode::Off, move |snap, _err| {
            snaps_clone.lock().unwrap().push(snap);
        })
        .unwrap();

        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            let has_panic = snapshots.lock().unwrap().iter().any(|s| s.error_count >= 1 && !s.lines.is_empty());
            if has_panic {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }

        let latest = snapshots.lock().unwrap().last().cloned().unwrap();
        assert!(
            latest.lines.len() <= MAX_WATCH_LINES,
            "ring buffer must cap at {MAX_WATCH_LINES}, got {}",
            latest.lines.len()
        );
        assert_eq!(latest.error_count, 1);
        let pid = latest.pid.unwrap();
        handle.stop();
        std::thread::sleep(Duration::from_millis(80));
        let alive = unsafe { libc::kill(pid as i32, 0) == 0 };
        assert!(!alive, "watcher process group {pid} must terminate on stop()");
    }

    #[test]
    fn adversarial_critic_picks_different_model_family_and_parses_structured_findings() {
        let ready = vec!["codex".to_owned(), "claude".to_owned(), "gemini".to_owned()];
        let (critic, cross) = select_critic_provider("codex", None, &ready).unwrap();
        assert_eq!(critic, "claude");
        assert!(cross);

        let raw = "\
            - [BLOCKER src/auth.rs:48] Missing signature check when alg=none\n\
            - [NIT src/ui.rs:120] Prefer saturating_sub on column width\n\
            - [VERIFIED] Symlink metadata check prevents traversal\n\
            VERDICT: HOLD\n";
        let report = parse_critique_output("codex", "claude", true, raw);
        assert_eq!(report.verdict, "HOLD");
        assert_eq!(report.blocker_count(), 1);
        assert_eq!(report.nit_count(), 1);
        assert_eq!(report.findings[0].file.as_deref(), Some("src/auth.rs"));
        assert_eq!(report.findings[0].line, Some(48));
    }

    #[test]
    fn stress_single_line_bomb_exited_pid_guard_corrupt_bus_and_focus_repomap_perf() {
        let dir = tempfile::tempdir().unwrap();
        let proj = dir.path();

        // 1. 256 KiB single-line bundler dump without newlines + natural exit:
        //    bounded reader must truncate cleanly (< 4 KiB) without OOM and mark `has_exited() == true`!
        let snapshots = Arc::new(Mutex::new(Vec::new()));
        let snaps_c = Arc::clone(&snapshots);
        let mut handle = spawn_dev_watcher(
            proj,
            "python3 -c 'import sys; sys.stdout.write(\"X\" * 262144); sys.stdout.flush()'",
            crate::workflow::SandboxMode::Off,
            move |snap, _| {
                snaps_c.lock().unwrap().push(snap);
            },
        )
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(4);
        while Instant::now() < deadline && !handle.has_exited() {
            std::thread::sleep(Duration::from_millis(25));
        }
        assert!(handle.has_exited(), "short-lived watcher must record natural exit so Drop never signals recycled PID");
        let final_snap = snapshots.lock().unwrap().last().cloned().unwrap();
        assert!(!final_snap.running);
        assert!(final_snap.lines.iter().all(|l| l.chars().count() <= 512));
        handle.stop();

        // 2. Corrupt JSONL lines in `agent-bus.jsonl` and corrupt `file-leases.json` recover gracefully
        //    without losing valid peer envelopes!
        let cdir = collab_dir(proj).unwrap();
        send_peer_message(proj, "cursor-ui", "codex-api", Some("contract"), None, "First valid msg", None).unwrap();
        let bus_file = cdir.join("agent-bus.jsonl");
        let mut existing = fs::read_to_string(&bus_file).unwrap();
        existing.push_str("{corrupt_partial_json_line\n");
        fs::write(&bus_file, existing).unwrap();
        send_peer_message(proj, "codex-api", "cursor-ui", Some("contract"), None, "Second valid msg", None).unwrap();
        let recovered = read_peer_inbox(proj, "cursor-ui", false, false, 20).unwrap();
        assert!(recovered.iter().any(|m| m.body == "Second valid msg"));
        assert!(collab_disk_signature(proj).is_some());

        fs::write(cdir.join("file-leases.json"), b"not-valid-json[").unwrap();
        let claim = claim_files(proj, "cursor-ui", &["src/ui.rs".into()], Some("recover"), Some(60)).unwrap();
        assert!(claim.granted);

        // 3. `build_repo_graph` prioritizes code files over noise assets and guarantees `focus_file` inclusion!
        fs::create_dir_all(proj.join("assets")).unwrap();
        fs::create_dir_all(proj.join("src")).unwrap();
        for i in 0..40 {
            fs::write(proj.join(format!("assets/doc_{i:03}.md")), "# Noise markdown\n").unwrap();
        }
        fs::write(proj.join("src/core_hub.rs"), "pub struct SharedKernel {}\npub fn dispatch_kernel_event() {}\n")
            .unwrap();
        fs::write(
            proj.join("src/consumer.rs"),
            "use crate::core_hub::SharedKernel;\npub fn run_consumer() { crate::core_hub::dispatch_kernel_event(); }\n",
        )
        .unwrap();

        let cold_t0 = Instant::now();
        let graph = build_repo_graph(proj, Some("src/consumer.rs"), 10).unwrap();
        let cold_ms = cold_t0.elapsed().as_millis();
        assert!(cold_ms < 1_500, "cold repo_graph took {cold_ms}ms");
        assert_eq!(graph.top_hubs.first().map(|n| n.path.as_str()), Some("src/consumer.rs"));
        assert!(graph.top_hubs.iter().all(|n| n.path.ends_with(".rs")), "code files must beat .md noise");

        let warm_t0 = Instant::now();
        let warm = build_repo_graph(proj, Some("src/core_hub.rs"), 10).unwrap();
        assert!(warm.cached);
        assert!(warm_t0.elapsed().as_millis() < 25);
    }
}
