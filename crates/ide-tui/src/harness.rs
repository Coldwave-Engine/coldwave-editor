//! Multi-harness roster, workspace skills (`.agents/skills` & `.claude/skills`),
//! MCP server discovery/overrides, deterministic lifecycle hooks, and per-turn shadow checkpoints.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use ide_agent::{AgentMcpServer, McpServer, mcp};
use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;

/// Primary agent harnesses exposed in the CLI picker & `--agent` flag.
pub const SUPPORTED_PROVIDERS: &[&str] = &["codex", "cursor", "claude", "opencode", "copilot", "gemini"];

/// Always-visible core roster in the F1 Agent picker (additional supported providers appear if installed).
pub const CORE_PROVIDERS: &[&str] = &["codex", "cursor", "claude", "opencode", "copilot"];

pub fn is_supported_provider(id: &str) -> bool {
    SUPPORTED_PROVIDERS.contains(&id)
}

pub fn provider_display_name(id: &str) -> &'static str {
    match id {
        "codex" => "Codex",
        "cursor" => "Cursor",
        "claude" => "Claude Code",
        "opencode" => "OpenCode",
        "copilot" => "Copilot",
        "gemini" => "Gemini CLI",
        _ => "Agent",
    }
}

// ── Workspace & User Skills (`.agents/skills` + `.claude/skills` + `commands`) ──

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SkillKind {
    Skill,
    Command,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SkillSpec {
    pub name: String,
    pub description: String,
    pub argument_hint: Option<String>,
    pub kind: SkillKind,
    pub source_label: String,
    pub path: PathBuf,
    pub body: String,
}

impl SkillSpec {
    /// Expands a skill into a structured prompt block for providers that don't natively load `.claude` commands.
    pub fn expand_prompt(&self, args: &str) -> String {
        let body = self.body.trim();
        let trimmed_args = args.trim();
        if trimmed_args.is_empty() {
            format!("<skill name=\"{}\" source=\"{}\">\n{}\n</skill>", self.name, self.path.display(), body)
        } else {
            format!(
                "<skill name=\"{}\" source=\"{}\">\n{}\n</skill>\n\nUser arguments: {}",
                self.name,
                self.path.display(),
                body,
                trimmed_args
            )
        }
    }
}

/// Discovers invocable skills & slash commands from `.agents/` and `.claude/` up the directory tree,
/// nearest directory first, followed by `~/.agents` and `~/.claude`.
pub fn discover_skills(cwd: &Path, home: Option<&Path>) -> Vec<SkillSpec> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut push_unique = |items: Vec<SkillSpec>| {
        for item in items {
            if seen.insert(item.name.clone()) {
                out.push(item);
            }
        }
    };

    for dir in cwd.ancestors() {
        if home.is_some_and(|h| h == dir) {
            break;
        }
        push_unique(scan_agent_root(&dir.join(".agents"), ".agents"));
        push_unique(scan_agent_root(&dir.join(".claude"), ".claude"));
    }
    if let Some(home) = home {
        push_unique(scan_agent_root(&home.join(".agents"), "~/.agents"));
        push_unique(scan_agent_root(&home.join(".claude"), "~/.claude"));
    }
    out
}

fn is_real_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| !m.file_type().is_symlink() && m.is_dir())
}

fn scan_agent_root(root: &Path, label: &str) -> Vec<SkillSpec> {
    if !is_real_dir(root) {
        return Vec::new();
    }
    let mut out = scan_skills_dir(&root.join("skills"), label);
    scan_commands_dir(&root.join("commands"), "", 0, label, &mut out);
    out
}

fn scan_skills_dir(dir: &Path, label: &str) -> Vec<SkillSpec> {
    if !is_real_dir(dir) {
        return Vec::new();
    }
    let mut items = Vec::new();
    for entry_path in sorted_entries(dir) {
        if !is_real_dir(&entry_path) {
            continue;
        }
        let skill_md = entry_path.join("SKILL.md");
        let Ok(raw) = read_regular_utf8(&skill_md, 256 * 1024) else { continue };
        let (fields, body_offset) = parse_frontmatter(&raw);
        if field_value(&fields, "user-invocable").is_some_and(|v| v.eq_ignore_ascii_case("false")) {
            continue;
        }
        let Some(name) = field_value(&fields, "name")
            .filter(|n| !n.is_empty())
            .map(str::to_owned)
            .or_else(|| entry_path.file_name()?.to_str().map(str::to_owned))
        else {
            continue;
        };
        let body = raw[body_offset..].trim().to_owned();
        let description = field_value(&fields, "description")
            .filter(|d| !d.is_empty())
            .map(str::to_owned)
            .or_else(|| first_paragraph_line(&body))
            .unwrap_or_else(|| format!("Skill from {label}"));
        let argument_hint = field_value(&fields, "argument-hint").filter(|h| !h.is_empty()).map(str::to_owned);
        items.push(SkillSpec {
            name,
            description: truncate_desc(&description, 160),
            argument_hint,
            kind: SkillKind::Skill,
            source_label: label.to_owned(),
            path: skill_md,
            body,
        });
    }
    items.sort_by(|a, b| a.name.cmp(&b.name));
    items
}

fn scan_commands_dir(dir: &Path, prefix: &str, depth: usize, label: &str, out: &mut Vec<SkillSpec>) {
    if depth > 4 || !is_real_dir(dir) {
        return;
    }
    for path in sorted_entries(dir) {
        let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        if is_real_dir(&path) {
            scan_commands_dir(&path, &format!("{prefix}{file_name}:"), depth + 1, label, out);
        } else if let Some(stem) = file_name.strip_suffix(".md")
            && let Ok(raw) = read_regular_utf8(&path, 256 * 1024)
        {
            let (fields, body_offset) = parse_frontmatter(&raw);
            let body = raw[body_offset..].trim().to_owned();
            let description = field_value(&fields, "description")
                .filter(|d| !d.is_empty())
                .map(str::to_owned)
                .or_else(|| first_paragraph_line(&body))
                .unwrap_or_else(|| format!("Command from {label}"));
            let argument_hint = field_value(&fields, "argument-hint").filter(|h| !h.is_empty()).map(str::to_owned);
            out.push(SkillSpec {
                name: format!("{prefix}{stem}"),
                description: truncate_desc(&description, 160),
                argument_hint,
                kind: SkillKind::Command,
                source_label: label.to_owned(),
                path,
                body,
            });
        }
    }
}

fn sorted_entries(dir: &Path) -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|ft| !ft.is_symlink()))
        .map(|e| e.path())
        .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| !n.starts_with('.')))
        .collect();
    paths.sort();
    paths
}

fn read_regular_utf8(path: &Path, max_bytes: u64) -> Result<String, ()> {
    let meta = fs::symlink_metadata(path).map_err(|_| ())?;
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > max_bytes {
        return Err(());
    }
    fs::read_to_string(path).map_err(|_| ())
}

fn parse_frontmatter(raw: &str) -> (Vec<(String, String)>, usize) {
    let text = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let bias = raw.len() - text.len();
    let mut lines = text.split_inclusive('\n');
    let Some(first) = lines.next() else { return (Vec::new(), bias) };
    if first.trim_end_matches(['\r', '\n']) != "---" {
        return (Vec::new(), bias);
    }
    let mut offset = first.len();
    let mut fields: Vec<(String, String)> = Vec::new();
    let mut block_mode = false;
    for line in lines {
        offset += line.len();
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed == "---" || trimmed == "..." {
            return (fields, bias + offset);
        }
        if block_mode && trimmed.starts_with([' ', '\t']) {
            if let Some((_, val)) = fields.last_mut() {
                let piece = trimmed.trim();
                if !piece.is_empty() {
                    if !val.is_empty() {
                        val.push(' ');
                    }
                    val.push_str(piece);
                }
            }
            continue;
        }
        block_mode = false;
        if let Some((k, v)) = trimmed.split_once(':') {
            let key = k.trim();
            if !key.is_empty() && !key.contains(' ') {
                let raw_val = v.trim();
                if matches!(raw_val, ">" | ">-" | "|" | "|-") {
                    block_mode = true;
                    fields.push((key.to_owned(), String::new()));
                } else {
                    let unquoted = raw_val
                        .strip_prefix('"')
                        .and_then(|s| s.strip_suffix('"'))
                        .or_else(|| raw_val.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
                        .unwrap_or(raw_val);
                    fields.push((key.to_owned(), unquoted.to_owned()));
                }
            }
        }
    }
    (Vec::new(), bias)
}

fn field_value<'a>(fields: &'a [(String, String)], key: &str) -> Option<&'a str> {
    fields.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v.as_str())
}

fn first_paragraph_line(body: &str) -> Option<String> {
    body.lines().map(|l| l.trim().trim_start_matches('#').trim()).find(|l| !l.is_empty()).map(str::to_owned)
}

fn truncate_desc(text: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for (idx, ch) in text.chars().enumerate() {
        if idx >= max_chars {
            out.push('…');
            break;
        }
        out.push(if ch.is_control() { ' ' } else { ch });
    }
    out.trim().to_owned()
}

// ── MCP Server Discovery & CLI Overrides ──

/// Loads configured MCP servers for `project_root` from:
/// 1. User `<state_dir>/mcp.json` (if present)
/// 2. Workspace `.mcp.json` / `.vscode/mcp.json` (via `ide_agent::mcp::apply_import`)
/// 3. Workspace `.cursor/mcp.json` (if present)
/// 4. Optional `--mcp-config <path>` CLI override file
///
/// Applies persistent global enable/disable toggles from `<state_dir>/mcp-toggles.json`.
pub fn load_mcp_servers(project_root: &Path, state_dir: &Path, extra_config: Option<&Path>) -> Vec<McpServer> {
    let mut user_map: BTreeMap<String, AgentMcpServer> = BTreeMap::new();
    let mut workspace_map: BTreeMap<String, AgentMcpServer> = BTreeMap::new();

    if let Ok(raw) = read_regular_utf8(&state_dir.join("mcp.json"), 512 * 1024)
        && let Ok(parsed) = mcp::parse_mcp_json_text(&raw, None)
    {
        user_map.extend(parsed);
    }

    mcp::apply_import(&mut workspace_map, project_root);

    let cursor_mcp = project_root.join(".cursor").join("mcp.json");
    if let Ok(raw) = read_regular_utf8(&cursor_mcp, 512 * 1024)
        && let Ok(parsed) = mcp::parse_mcp_json_text(&raw, None)
    {
        for (k, v) in parsed {
            workspace_map.entry(k).or_insert(v);
        }
    }

    if let Some(extra) = extra_config
        && let Ok(raw) = read_regular_utf8(extra, 512 * 1024)
        && let Ok(parsed) = mcp::parse_mcp_json_text(&raw, None)
    {
        workspace_map.extend(parsed);
    }

    // Automatically register Coldwave's built-in Rust Tree-Sitter Code-Intel MCP server in real CLI runs
    if std::env::var_os("COLDWAVE_AGENT_PATH_ONLY").is_none()
        && !workspace_map.contains_key("coldwave-code-intel")
        && let Ok(exe) = std::env::current_exe()
    {
        let stem = exe.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
        if matches!(stem, "coldwave" | "Coldwave" | "coldwave-agent") {
            let mut args = Vec::new();
            if stem == "Coldwave" {
                args.push("--cli".to_owned());
            }
            if stem != "coldwave-agent" {
                args.push("agent".to_owned());
            }
            args.push(project_root.display().to_string());
            args.push("--mcp-code-intel".to_owned());
            let mut env_map = serde_json::Map::new();
            if let Some(parent_root) = state_dir.parent() {
                env_map.insert(
                    "COLDWAVE_DATA_DIR".to_owned(),
                    serde_json::Value::String(parent_root.display().to_string()),
                );
            }
            if let Ok(collab_override) = std::env::var("COLDWAVE_COLLAB_DIR")
                && !collab_override.is_empty()
            {
                env_map.insert("COLDWAVE_COLLAB_DIR".to_owned(), serde_json::Value::String(collab_override));
            }
            let spec = serde_json::json!({
                "mcpServers": {
                    "coldwave-code-intel": {
                        "command": exe,
                        "args": args,
                        "env": env_map,
                    }
                }
            });
            if let Ok(parsed) = mcp::parse_mcp_json_text(&spec.to_string(), None) {
                workspace_map.extend(parsed);
            }
        }
    }

    let toggles = load_mcp_toggles(state_dir);
    for (name, srv) in &mut user_map {
        if let Some(&enabled) = toggles.get(name) {
            srv.enabled = enabled;
        }
    }
    for (name, srv) in &mut workspace_map {
        if let Some(&enabled) = toggles.get(name) {
            srv.enabled = enabled;
        }
    }

    mcp::servers_from_settings(&user_map, &workspace_map)
}

/// Resolves `keychain://NAME` and `${keychain:NAME}` placeholders in MCP `env` and `headers`
/// strictly in memory right before handing server configs to agent child processes.
pub fn resolve_mcp_server_secrets(mut servers: Vec<McpServer>) -> Vec<McpServer> {
    for srv in &mut servers {
        for kv in &mut srv.env {
            if kv.value.contains("keychain:") {
                kv.value = crate::workflow::resolve_secret_placeholders(&kv.value);
            }
        }
        for kv in &mut srv.headers {
            if kv.value.contains("keychain:") {
                kv.value = crate::workflow::resolve_secret_placeholders(&kv.value);
            }
        }
    }
    servers
}

pub fn load_mcp_toggles(state_dir: &Path) -> BTreeMap<String, bool> {
    read_regular_utf8(&state_dir.join("mcp-toggles.json"), 64 * 1024)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save_mcp_toggle(state_dir: &Path, name: &str, enabled: bool) -> Result<(), String> {
    let mut toggles = load_mcp_toggles(state_dir);
    toggles.insert(name.to_owned(), enabled);
    write_private_json(&state_dir.join("mcp-toggles.json"), &toggles)
}

// ── Deterministic Lifecycle Hooks (`.coldwave/hooks.json` + CLI `/hooks`) ──

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HooksConfig {
    /// Shell command executed before sending a user prompt; non-zero exit blocks submission.
    pub pre_submit: Option<String>,
    /// Shell command executed automatically after an agent turn finishes (e.g. `cargo check`).
    pub post_turn: Option<String>,
    /// When `true`, a failing `post_turn` hook automatically sends bounded error feedback back to the agent.
    pub auto_fix: bool,
    /// Maximum consecutive `auto_fix` turns before pausing for the human (default `2`).
    pub max_auto_fix_retries: u8,
}

impl HooksConfig {
    pub fn effective_max_retries(&self) -> u8 {
        if self.max_auto_fix_retries == 0 { 2 } else { self.max_auto_fix_retries.min(5) }
    }

    pub fn is_empty(&self) -> bool {
        self.pre_submit.as_deref().is_none_or(|s| s.trim().is_empty())
            && self.post_turn.as_deref().is_none_or(|s| s.trim().is_empty())
    }
}

#[derive(Clone, Debug)]
pub struct HookOutcome {
    pub command: String,
    pub passed: bool,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
    pub output: String,
}

/// Loads hooks by merging `.coldwave/hooks.json` in `project_root` with `<state_dir>/hooks.json`
/// and optional `--verify <cmd>` CLI override.
pub fn load_hooks(project_root: &Path, state_dir: &Path, cli_verify: Option<&str>) -> HooksConfig {
    let mut cfg = HooksConfig { max_auto_fix_retries: 2, ..Default::default() };

    let repo_hooks = project_root.join(".coldwave").join("hooks.json");
    if let Ok(raw) = read_regular_utf8(&repo_hooks, 64 * 1024)
        && let Ok(parsed) = serde_json::from_str::<HooksConfig>(&raw)
    {
        cfg = parsed;
    }

    let local_hooks = state_dir.join("hooks.json");
    if let Ok(raw) = read_regular_utf8(&local_hooks, 64 * 1024)
        && let Ok(parsed) = serde_json::from_str::<HooksConfig>(&raw)
    {
        if parsed.pre_submit.is_some() {
            cfg.pre_submit = parsed.pre_submit;
        }
        if parsed.post_turn.is_some() {
            cfg.post_turn = parsed.post_turn;
        }
        cfg.auto_fix = parsed.auto_fix;
        if parsed.max_auto_fix_retries > 0 {
            cfg.max_auto_fix_retries = parsed.max_auto_fix_retries;
        }
    }

    if let Some(cmd) = cli_verify.map(str::trim).filter(|s| !s.is_empty()) {
        cfg.post_turn = Some(cmd.to_owned());
    }
    if cfg.max_auto_fix_retries == 0 {
        cfg.max_auto_fix_retries = 2;
    }
    cfg
}

pub fn save_hooks(state_dir: &Path, cfg: &HooksConfig) -> Result<(), String> {
    write_private_json(&state_dir.join("hooks.json"), cfg)
}

fn drain_pipe_bounded(mut reader: impl std::io::Read, cap_bytes: usize) -> Vec<u8> {
    let mut retained = Vec::with_capacity(cap_bytes.min(4096));
    let mut scratch = [0u8; 4096];
    loop {
        match reader.read(&mut scratch) {
            Ok(0) => break,
            Ok(n) => {
                if retained.len() < cap_bytes {
                    let take = (cap_bytes - retained.len()).min(n);
                    retained.extend_from_slice(&scratch[..take]);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    retained
}

/// Executes a deterministic shell hook inside `cwd` with a bounded timeout (`max_wait`),
/// draining stdout/stderr concurrently (zero pipe deadlocks) and isolating its process group.
#[cfg(test)]
pub fn execute_hook(command: &str, cwd: &Path, max_wait: Duration) -> HookOutcome {
    execute_hook_with_sandbox(command, cwd, max_wait, crate::workflow::SandboxMode::Off, cwd, None)
}

pub fn execute_hook_with_sandbox(
    command: &str,
    cwd: &Path,
    max_wait: Duration,
    sandbox: crate::workflow::SandboxMode,
    project_root: &Path,
    state_dir: Option<&Path>,
) -> HookOutcome {
    let started = Instant::now();
    let resolved_cmd = if command.contains("keychain:") {
        crate::workflow::resolve_secret_placeholders(command)
    } else {
        command.to_owned()
    };
    let mut cmd = crate::workflow::build_sandboxed_shell_command(&resolved_cmd, cwd, sandbox, project_root, state_dir);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd.current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());

    let Ok(mut child) = cmd.spawn() else {
        return HookOutcome {
            command: command.to_owned(),
            passed: false,
            exit_code: None,
            duration_ms: started.elapsed().as_millis() as u64,
            output: "Failed to spawn hook shell.".into(),
        };
    };

    let pid = child.id();
    let out_reader =
        child.stdout.take().map(|stdout| std::thread::spawn(move || drain_pipe_bounded(stdout, 32 * 1024)));
    let err_reader =
        child.stderr.take().map(|stderr| std::thread::spawn(move || drain_pipe_bounded(stderr, 32 * 1024)));

    let poll_step = Duration::from_millis(20);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let stdout_bytes = out_reader.and_then(|h| h.join().ok()).unwrap_or_default();
                let stderr_bytes = err_reader.and_then(|h| h.join().ok()).unwrap_or_default();
                let mut combined = String::from_utf8_lossy(&stdout_bytes).into_owned();
                let stderr = String::from_utf8_lossy(&stderr_bytes);
                if !stderr.trim().is_empty() {
                    if !combined.is_empty() && !combined.ends_with('\n') {
                        combined.push('\n');
                    }
                    combined.push_str(&stderr);
                }
                return HookOutcome {
                    command: command.to_owned(),
                    passed: status.success(),
                    exit_code: status.code(),
                    duration_ms: started.elapsed().as_millis() as u64,
                    output: truncate_hook_output(&combined, 4000),
                };
            }
            Ok(None) => {
                if started.elapsed() >= max_wait {
                    #[cfg(unix)]
                    if pid > 0 {
                        // SAFETY: child was spawned with process_group(0), so its PID is its PGID.
                        unsafe {
                            libc::killpg(pid as i32, libc::SIGKILL);
                        }
                    }
                    let _ = child.kill();
                    let _ = child.wait();
                    if let Some(h) = out_reader {
                        let _ = h.join();
                    }
                    if let Some(h) = err_reader {
                        let _ = h.join();
                    }
                    return HookOutcome {
                        command: command.to_owned(),
                        passed: false,
                        exit_code: None,
                        duration_ms: started.elapsed().as_millis() as u64,
                        output: format!("Hook timed out after {}s.", max_wait.as_secs()),
                    };
                }
                std::thread::sleep(poll_step);
            }
            Err(err) => {
                #[cfg(unix)]
                if pid > 0 {
                    unsafe {
                        libc::killpg(pid as i32, libc::SIGKILL);
                    }
                }
                let _ = child.kill();
                let _ = child.wait();
                if let Some(h) = out_reader {
                    let _ = h.join();
                }
                if let Some(h) = err_reader {
                    let _ = h.join();
                }
                return HookOutcome {
                    command: command.to_owned(),
                    passed: false,
                    exit_code: None,
                    duration_ms: started.elapsed().as_millis() as u64,
                    output: err.to_string(),
                };
            }
        }
    }
}

fn truncate_hook_output(raw: &str, max_bytes: usize) -> String {
    let trimmed = raw.trim();
    if trimmed.len() <= max_bytes {
        return trimmed.to_owned();
    }
    let mut end = max_bytes;
    while !trimmed.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}… [truncated]", &trimmed[..end])
}

// ── Per-Turn Shadow-Git Checkpoints (`git stash create` + HEAD fallback) ──

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnCheckpoint {
    pub turn: u32,
    pub tree_or_commit: String,
    pub prompt_preview: String,
    pub created_ms: u64,
    #[serde(default)]
    pub pre_untracked: Vec<String>,
}

fn list_untracked_rel_paths(cwd: &Path) -> Vec<String> {
    let Ok(out) = Command::new("git")
        .args(["ls-files", "--others", "--exclude-standard", "-z"])
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    out.stdout
        .split(|&b| b == 0)
        .filter(|slice| !slice.is_empty())
        .take(5000)
        .filter_map(|slice| std::str::from_utf8(slice).ok().map(str::to_owned))
        .collect()
}

/// Captures a non-destructive git snapshot (`git stash create` or `HEAD`) plus pre-existing untracked files
/// without modifying the index, stash list, or working tree.
pub fn capture_git_snapshot(cwd: &Path) -> Option<(String, Vec<String>)> {
    let stash = Command::new("git")
        .args(["stash", "create"])
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    let mut rev = String::from_utf8_lossy(&stash.stdout).trim().to_owned();
    if rev.is_empty() {
        let head = Command::new("git")
            .args(["rev-parse", "--verify", "HEAD"])
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        if !head.status.success() {
            return None;
        }
        rev = String::from_utf8_lossy(&head.stdout).trim().to_owned();
    }
    if rev.is_empty() {
        return None;
    }
    Some((rev, list_untracked_rel_paths(cwd)))
}

/// Persists a pre-captured snapshot under `task_id` for `turn`.
pub fn save_turn_checkpoint(
    state_dir: &Path,
    task_id: &str,
    turn: u32,
    prompt: &str,
    snapshot: (String, Vec<String>),
) -> Option<TurnCheckpoint> {
    let (rev, pre_untracked) = snapshot;
    let cp = TurnCheckpoint {
        turn,
        tree_or_commit: rev,
        prompt_preview: truncate_desc(prompt, 72),
        created_ms: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0),
        pre_untracked,
    };
    let dir = state_dir.join("checkpoints");
    let _ = ensure_private_dir(&dir);
    let safe_id: String = task_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    if safe_id.is_empty() {
        return None;
    }
    let file = dir.join(format!("{safe_id}.json"));
    let mut list: Vec<TurnCheckpoint> =
        read_regular_utf8(&file, 512 * 1024).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    list.retain(|existing| existing.turn < turn);
    list.push(cp.clone());
    let _ = write_private_json(&file, &list);
    Some(cp)
}

/// Records a non-destructive git snapshot (`git stash create`, falling back to `git rev-parse HEAD`)
/// before a turn starts, without touching the index, stash list, or working tree.
pub fn record_turn_checkpoint(
    state_dir: &Path,
    task_id: &str,
    cwd: &Path,
    turn: u32,
    prompt: &str,
) -> Option<TurnCheckpoint> {
    let snapshot = capture_git_snapshot(cwd)?;
    save_turn_checkpoint(state_dir, task_id, turn, prompt, snapshot)
}

pub fn load_turn_checkpoints(state_dir: &Path, task_id: &str) -> Vec<TurnCheckpoint> {
    let safe_id: String = task_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    if safe_id.is_empty() {
        return Vec::new();
    }
    read_regular_utf8(&state_dir.join("checkpoints").join(format!("{safe_id}.json")), 512 * 1024)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Restores tracked files in `cwd` to the snapshot recorded before `target_turn` (`git checkout <rev> -- .`)
/// and removes untracked files created after that snapshot while preserving pre-existing untracked files.
pub fn restore_turn_checkpoint(
    state_dir: &Path,
    task_id: &str,
    cwd: &Path,
    target_turn: u32,
) -> Result<TurnCheckpoint, String> {
    let safe_id: String = task_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    if safe_id.is_empty() {
        return Err("Invalid session identifier.".into());
    }
    let file = state_dir.join("checkpoints").join(format!("{safe_id}.json"));
    let mut list: Vec<TurnCheckpoint> = read_regular_utf8(&file, 512 * 1024)
        .map_err(|_| "No turn checkpoints recorded for this session yet.".to_owned())
        .and_then(|s| serde_json::from_str(&s).map_err(|_| "Corrupt checkpoint metadata.".to_owned()))?;

    let Some(cp) = list.iter().find(|c| c.turn == target_turn).cloned() else {
        return Err(format!("No code checkpoint found for turn #{target_turn}."));
    };

    // Unstage any newly staged additions before restoring tracked files from snapshot.
    let _ = Command::new("git").args(["reset", "--quiet"]).current_dir(cwd).stdin(Stdio::null()).output();

    let out = Command::new("git")
        .args(["checkout", &cp.tree_or_commit, "--", "."])
        .current_dir(cwd)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Failed to invoke git checkout: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("git checkout failed: {}", stderr.trim()));
    }

    let allowed_untracked: HashSet<&str> = cp.pre_untracked.iter().map(String::as_str).collect();
    for rel in list_untracked_rel_paths(cwd) {
        if allowed_untracked.contains(rel.as_str()) {
            continue;
        }
        let rel_path = Path::new(&rel);
        if rel_path.is_absolute() || rel_path.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
            continue;
        }
        let full = cwd.join(rel_path);
        if let Ok(meta) = fs::symlink_metadata(&full)
            && (meta.is_file() || meta.file_type().is_symlink())
        {
            let _ = fs::remove_file(&full);
            let mut ancestor = full.parent();
            while let Some(dir) = ancestor {
                if dir == cwd || fs::remove_dir(dir).is_err() {
                    break;
                }
                ancestor = dir.parent();
            }
        }
    }

    list.retain(|c| c.turn < target_turn);
    let _ = write_private_json(&file, &list);
    Ok(cp)
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

fn write_private_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Missing parent directory".to_owned())?;
    ensure_private_dir(parent)?;
    let mut tmp = NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = tmp.as_file().set_permissions(fs::Permissions::from_mode(0o600));
    }
    serde_json::to_writer_pretty(&mut tmp, value).map_err(|e| e.to_string())?;
    tmp.write_all(b"\n").map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}

// ── Unified Scoped Rules (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*.mdc`), `/memory` & `/init` ──

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RuleOrigin {
    AgentsMd,
    ClaudeMd,
    CursorRule,
    AgentsRule,
}

impl RuleOrigin {
    pub fn label(self) -> &'static str {
        match self {
            Self::AgentsMd => "AGENTS.md",
            Self::ClaudeMd => "CLAUDE.md",
            Self::CursorRule => ".cursor/rules",
            Self::AgentsRule => ".agents/rules",
        }
    }

    fn natively_loaded_by(self, provider: &str) -> bool {
        match self {
            Self::AgentsMd => matches!(provider, "codex" | "opencode" | "cursor"),
            Self::ClaudeMd => provider == "claude",
            Self::CursorRule => provider == "cursor",
            Self::AgentsRule => false,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorkspaceRule {
    pub name: String,
    pub description: String,
    pub origin: RuleOrigin,
    pub rel_path: String,
    pub globs: Vec<String>,
    pub always_apply: bool,
    pub body: String,
}

impl WorkspaceRule {
    pub fn matches_files(&self, rel_files: &[String]) -> bool {
        if self.always_apply {
            return true;
        }
        if self.globs.is_empty() || rel_files.is_empty() {
            return false;
        }
        rel_files.iter().any(|f| self.globs.iter().any(|g| glob_matches_path(g, f)))
    }
}

fn parse_globs_field(raw: &str) -> Vec<String> {
    let trimmed = raw.trim().trim_start_matches('[').trim_end_matches(']');
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut brace_depth = 0usize;
    for ch in trimmed.chars() {
        match ch {
            '{' => {
                brace_depth += 1;
                current.push(ch);
            }
            '}' => {
                brace_depth = brace_depth.saturating_sub(1);
                current.push(ch);
            }
            ',' if brace_depth == 0 => {
                let piece = current.trim().trim_matches(['"', '\'']).to_owned();
                if !piece.is_empty() {
                    parts.push(piece);
                }
                current.clear();
            }
            _ => current.push(ch),
        }
    }
    let tail = current.trim().trim_matches(['"', '\'']).to_owned();
    if !tail.is_empty() {
        parts.push(tail);
    }
    parts
}

/// Discovers `AGENTS.md`, `CLAUDE.md`, `CLAUDE.local.md`, `.cursor/rules/*.{mdc,md}`, and `.agents/rules/*.{mdc,md}`
/// with symlink-proof regular-file reads.
pub fn discover_workspace_rules(project_root: &Path) -> Vec<WorkspaceRule> {
    let mut rules = Vec::new();

    for (fname, origin, desc) in [
        ("AGENTS.md", RuleOrigin::AgentsMd, "Workspace contributor & agent guide"),
        ("CLAUDE.md", RuleOrigin::ClaudeMd, "Claude project instructions"),
        ("CLAUDE.local.md", RuleOrigin::ClaudeMd, "Local private Claude instructions"),
    ] {
        let path = project_root.join(fname);
        if let Ok(raw) = read_regular_utf8(&path, 256 * 1024) {
            let body = raw.trim().to_owned();
            if !body.is_empty() {
                rules.push(WorkspaceRule {
                    name: fname.to_owned(),
                    description: first_paragraph_line(&body)
                        .map(|s| truncate_desc(&s, 100))
                        .unwrap_or_else(|| desc.to_owned()),
                    origin,
                    rel_path: fname.to_owned(),
                    globs: Vec::new(),
                    always_apply: true,
                    body,
                });
            }
        }
    }

    for (subdir, origin) in [(".cursor/rules", RuleOrigin::CursorRule), (".agents/rules", RuleOrigin::AgentsRule)] {
        let dir = project_root.join(subdir);
        if !is_real_dir(&dir) {
            continue;
        }
        for path in sorted_entries(&dir) {
            let Some(fname) = path.file_name().and_then(|n| n.to_str()) else { continue };
            let stem = fname.strip_suffix(".mdc").or_else(|| fname.strip_suffix(".md"));
            let Some(stem) = stem else { continue };
            let Ok(raw) = read_regular_utf8(&path, 256 * 1024) else { continue };
            let (fields, offset) = parse_frontmatter(&raw);
            let body = raw[offset..].trim().to_owned();
            if body.is_empty() {
                continue;
            }
            let globs = field_value(&fields, "globs").map(parse_globs_field).unwrap_or_default();
            let explicit_always = field_value(&fields, "alwaysApply").map(|v| v.eq_ignore_ascii_case("true"));
            let always_apply = explicit_always.unwrap_or(globs.is_empty());
            let description = field_value(&fields, "description")
                .filter(|d| !d.is_empty())
                .map(|d| truncate_desc(d, 100))
                .or_else(|| first_paragraph_line(&body).map(|s| truncate_desc(&s, 100)))
                .unwrap_or_else(|| format!("Rule from {subdir}"));
            rules.push(WorkspaceRule {
                name: stem.to_owned(),
                description,
                origin,
                rel_path: format!("{subdir}/{fname}"),
                globs,
                always_apply,
                body,
            });
        }
    }

    rules
}

/// Glob matcher supporting `*`, `**`, `?`, `{a,b}`, and basename globs (`*.rs` matches `src/lib.rs`).
pub fn glob_matches_path(pattern: &str, rel_path: &str) -> bool {
    let pat = pattern.trim().trim_start_matches("./");
    let path = rel_path.trim().trim_start_matches("./").replace('\\', "/");
    if pat.is_empty() {
        return false;
    }
    if let (Some(open), Some(close_rel)) = (pat.find('{'), pat.find('}'))
        && open < close_rel
    {
        let prefix = &pat[..open];
        let suffix = &pat[close_rel + 1..];
        return pat[open + 1..close_rel]
            .split(',')
            .any(|alt| glob_matches_path(&format!("{prefix}{}{suffix}", alt.trim()), &path));
    }
    if !pat.contains('/') {
        let base = path.rsplit('/').next().unwrap_or(&path);
        return wildcard_match_bytes(pat.as_bytes(), base.as_bytes(), false);
    }
    wildcard_match_bytes(pat.as_bytes(), path.as_bytes(), true)
}

fn wildcard_match_bytes(pat: &[u8], text: &[u8], slash_sensitive: bool) -> bool {
    fn go(
        pat: &[u8],
        pi: usize,
        text: &[u8],
        ti: usize,
        slash_sensitive: bool,
        seen: &mut std::collections::HashSet<(usize, usize)>,
    ) -> bool {
        if !seen.insert((pi, ti)) {
            return false;
        }
        if pi == pat.len() {
            return ti == text.len();
        }
        if pat[pi..].starts_with(b"**/") {
            if go(pat, pi + 3, text, ti, slash_sensitive, seen) {
                return true;
            }
            if let Some(rel_slash) = text[ti..].iter().position(|&b| b == b'/') {
                return go(pat, pi, text, ti + rel_slash + 1, slash_sensitive, seen);
            }
            return false;
        }
        if pat[pi..].starts_with(b"**") {
            if pi + 2 == pat.len() {
                return true;
            }
            return (ti..=text.len()).any(|k| go(pat, pi + 2, text, k, slash_sensitive, seen));
        }
        if pat[pi] == b'*' {
            if go(pat, pi + 1, text, ti, slash_sensitive, seen) {
                return true;
            }
            if ti < text.len() && (!slash_sensitive || text[ti] != b'/') {
                return go(pat, pi, text, ti + 1, slash_sensitive, seen);
            }
            return false;
        }
        if ti < text.len() && (pat[pi] == text[ti] || (pat[pi] == b'?' && (!slash_sensitive || text[ti] != b'/'))) {
            return go(pat, pi + 1, text, ti + 1, slash_sensitive, seen);
        }
        false
    }
    let mut seen = std::collections::HashSet::new();
    go(pat, 0, text, 0, slash_sensitive, &mut seen)
}

/// Builds a bounded cross-harness `<workspace_rules>` + `<workspace_memory>` preamble for rules not natively
/// loaded by `provider` (plus any `.mdc` glob rules triggered by `mentioned_rel_files`).
pub fn compose_cross_harness_context(
    project_root: &Path,
    state_dir: &Path,
    provider: &str,
    mentioned_rel_files: &[String],
) -> String {
    let mut sections = Vec::new();
    let mut budget_left = 10 * 1024usize;

    for rule in discover_workspace_rules(project_root) {
        if rule.origin.natively_loaded_by(provider) {
            continue;
        }
        if !rule.matches_files(mentioned_rel_files) {
            continue;
        }
        let body = truncate_hook_output(&rule.body, budget_left.min(3500));
        if body.is_empty() {
            continue;
        }
        budget_left = budget_left.saturating_sub(body.len());
        sections.push(format!("<rule source=\"{}\">\n{}\n</rule>", rule.rel_path, body));
        if budget_left < 256 {
            break;
        }
    }

    let memory = load_workspace_memory(project_root, state_dir);
    if !memory.is_empty() {
        let trimmed_mem = truncate_hook_output(&memory, 2500);
        sections.push(format!("<workspace_memory>\n{trimmed_mem}\n</workspace_memory>"));
    }

    sections.join("\n\n")
}

// ── Persistent Workspace Memory (`/memory`) ──

pub fn load_workspace_memory(project_root: &Path, state_dir: &Path) -> String {
    let mut parts = Vec::new();
    if let Ok(repo_mem) = read_regular_utf8(&project_root.join(".coldwave/memory.md"), 64 * 1024)
        && !repo_mem.trim().is_empty()
    {
        parts.push(repo_mem.trim().to_owned());
    }
    if let Ok(priv_mem) = read_regular_utf8(&state_dir.join("memory.md"), 64 * 1024)
        && !priv_mem.trim().is_empty()
    {
        parts.push(priv_mem.trim().to_owned());
    }
    parts.join("\n")
}

pub fn append_workspace_memory(state_dir: &Path, note: &str) -> Result<usize, String> {
    let clean = note.trim();
    if clean.is_empty() {
        return Err("Memory note cannot be empty.".into());
    }
    ensure_private_dir(state_dir)?;
    let path = state_dir.join("memory.md");
    let existing = read_regular_utf8(&path, 64 * 1024).unwrap_or_default();
    let mut bullets: Vec<String> = existing
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| l.strip_prefix("- ").unwrap_or(l).to_owned())
        .collect();
    if !bullets.iter().any(|b| b == clean) {
        bullets.push(clean.replace('\n', " "));
    }
    if bullets.len() > 100 {
        let drop_n = bullets.len() - 100;
        bullets.drain(0..drop_n);
    }
    let formatted: String = bullets.iter().map(|b| format!("- {b}\n")).collect();
    write_private_text(&path, &formatted)?;
    Ok(bullets.len())
}

pub fn clear_workspace_memory(state_dir: &Path) -> Result<(), String> {
    let path = state_dir.join("memory.md");
    if path.exists() {
        fs::remove_file(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn write_private_text(path: &Path, text: &str) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Missing parent directory".to_owned())?;
    ensure_private_dir(parent)?;
    let mut tmp = NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = tmp.as_file().set_permissions(fs::Permissions::from_mode(0o600));
    }
    tmp.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(path).map_err(|e| e.error.to_string())?;
    Ok(())
}

#[cfg(test)]
pub fn init_agents_md(project_root: &Path) -> Result<(PathBuf, bool), String> {
    init_agents_md_with_overwrite(project_root, false).map(|(path, created, _)| (path, created))
}

/// Generates a tailored starter `AGENTS.md`, optionally overwriting when `overwrite == true`.
pub fn init_agents_md_with_overwrite(project_root: &Path, overwrite: bool) -> Result<(PathBuf, bool, usize), String> {
    let target = project_root.join("AGENTS.md");
    if !overwrite && fs::symlink_metadata(&target).is_ok() {
        let existing_lines = read_regular_utf8(&target, 256 * 1024).map(|s| s.lines().count()).unwrap_or(0);
        return Ok((target, false, existing_lines));
    }
    let project_name = project_root.file_name().and_then(|n| n.to_str()).unwrap_or("Workspace");
    let mut commands = Vec::new();
    if project_root.join("Cargo.toml").is_file() {
        commands.push("- `cargo test` — run Rust unit & integration tests");
        commands.push("- `cargo clippy --all-targets -- -D warnings` — run strict Rust lints");
        commands.push("- `cargo fmt --all --check` — verify Rust formatting");
    }
    if project_root.join("package.json").is_file() {
        let pm = if project_root.join("pnpm-lock.yaml").is_file() {
            "pnpm"
        } else if project_root.join("yarn.lock").is_file() {
            "yarn"
        } else {
            "npm"
        };
        commands.push(match pm {
            "pnpm" => "- `pnpm test` / `pnpm typecheck` / `pnpm build` — frontend verification",
            "yarn" => "- `yarn test` / `yarn build` — frontend verification",
            _ => "- `npm test` / `npm run build` — frontend verification",
        });
    }
    if project_root.join("pyproject.toml").is_file() || project_root.join("pytest.ini").is_file() {
        commands.push("- `pytest` — run Python test suite");
    }
    if project_root.join("go.mod").is_file() {
        commands.push("- `go test ./...` — run Go packages test suite");
    }
    if commands.is_empty() {
        commands.push("- Document build, lint, and test commands here.");
    }

    let mut dirs = Vec::new();
    for entry in sorted_entries(project_root) {
        if is_real_dir(&entry)
            && let Some(name) = entry.file_name().and_then(|n| n.to_str())
            && !matches!(name, "node_modules" | "target" | "dist" | "build" | "vendor")
        {
            dirs.push(format!("- `{name}/`"));
        }
    }
    let layout = if dirs.is_empty() {
        "- Root workspace files".to_owned()
    } else {
        dirs.into_iter().take(10).collect::<Vec<_>>().join("\n")
    };

    let content = format!(
        "# {project_name} — Agent Guide\n\n## Layout\n\n{layout}\n\n## Commands\n\n{}\n\n## Conventions\n\n- Reproduce bugs with a focused test before changing implementation.\n- Keep diffs minimal, preserve surrounding style, and run verification commands before finishing.\n",
        commands.join("\n")
    );
    let line_count = content.lines().count();
    fs::write(&target, content).map_err(|e| format!("Failed to write AGENTS.md: {e}"))?;
    Ok((target, true, line_count))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_agents_and_claude_skills_with_nearest_precedence_and_expansion() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let agents_skill = root.join(".agents/skills/verify");
        let claude_skill = root.join(".claude/skills/verify");
        let claude_extra = root.join(".claude/skills/triage");
        let cmd_dir = root.join(".agents/commands/ci");
        fs::create_dir_all(&agents_skill).unwrap();
        fs::create_dir_all(&claude_skill).unwrap();
        fs::create_dir_all(&claude_extra).unwrap();
        fs::create_dir_all(&cmd_dir).unwrap();

        fs::write(
            agents_skill.join("SKILL.md"),
            "---\nname: verify\ndescription: >\n  Drive Tauri MCP\n  and capture screenshots.\n---\nRun verification steps.",
        )
        .unwrap();
        fs::write(
            claude_skill.join("SKILL.md"),
            "---\nname: verify\ndescription: Duplicate claude copy\n---\nIgnored duplicate.",
        )
        .unwrap();
        fs::write(
            claude_extra.join("SKILL.md"),
            "---\nname: triage\ndescription: Triage incoming issue\n---\nInspect reproduction first.",
        )
        .unwrap();
        fs::write(cmd_dir.join("check.md"), "# Run CI check\n cargo test --workspace").unwrap();

        let found = discover_skills(root, None);
        let names: Vec<&str> = found.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["verify", "ci:check", "triage"]);
        assert_eq!(found[0].description, "Drive Tauri MCP and capture screenshots.");
        assert_eq!(found[0].source_label, ".agents");
        let expanded = found[0].expand_prompt("focus on login");
        assert!(expanded.contains("Run verification steps."));
        assert!(expanded.contains("User arguments: focus on login"));
    }

    #[test]
    fn loads_workspace_and_cli_mcp_servers_and_persists_toggles() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("proj");
        let state = temp.path().join("state");
        fs::create_dir_all(project.join(".cursor")).unwrap();
        fs::create_dir_all(&state).unwrap();

        fs::write(
            project.join(".mcp.json"),
            r#"{"mcpServers":{"playwright":{"command":"npx","args":["@playwright/mcp"]}}}"#,
        )
        .unwrap();
        fs::write(
            project.join(".cursor/mcp.json"),
            r#"{"mcpServers":{"linear":{"url":"https://mcp.linear.app/sse"}}}"#,
        )
        .unwrap();

        let servers = load_mcp_servers(&project, &state, None);
        assert_eq!(servers.len(), 2);
        assert!(servers.iter().all(|s| s.enabled));

        save_mcp_toggle(&state, "playwright", false).unwrap();
        let reloaded = load_mcp_servers(&project, &state, None);
        let pw = reloaded.iter().find(|s| s.name == "playwright").unwrap();
        assert!(!pw.enabled);
    }

    #[test]
    fn executes_deterministic_hooks_and_records_restores_git_turn_checkpoints() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().join("repo");
        let state = temp.path().join("state");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&state).unwrap();

        Command::new("git").args(["init"]).current_dir(&repo).output().unwrap();
        Command::new("git").args(["config", "user.email", "test@example.com"]).current_dir(&repo).output().unwrap();
        Command::new("git").args(["config", "user.name", "Tester"]).current_dir(&repo).output().unwrap();
        let tracked = repo.join("hello.txt");
        fs::write(&tracked, "turn-0\n").unwrap();
        Command::new("git").args(["add", "hello.txt"]).current_dir(&repo).output().unwrap();
        Command::new("git").args(["commit", "-m", "init"]).current_dir(&repo).output().unwrap();

        // Turn 1 modifies tracked file (uncommitted), then Turn 2 modifies it again.
        fs::write(&tracked, "turn-1-dirty\n").unwrap();
        let cp = record_turn_checkpoint(&state, "task-1", &repo, 2, "second turn").unwrap();
        assert_eq!(cp.turn, 2);

        fs::write(&tracked, "turn-2-broken\n").unwrap();
        restore_turn_checkpoint(&state, "task-1", &repo, 2).unwrap();
        assert_eq!(fs::read_to_string(&tracked).unwrap(), "turn-1-dirty\n");

        let ok = execute_hook("printf 'verified-ok'", &repo, Duration::from_secs(5));
        assert!(ok.passed);
        assert_eq!(ok.output, "verified-ok");

        let fail = execute_hook("echo 'type error' >&2; exit 2", &repo, Duration::from_secs(5));
        assert!(!fail.passed);
        assert_eq!(fail.exit_code, Some(2));
        assert!(fail.output.contains("type error"));
    }

    #[cfg(unix)]
    #[test]
    fn resilience_rejects_symlinks_drains_large_pipes_kills_process_groups_and_cleans_untracked_checkpoints() {
        use std::os::unix::fs::symlink;

        let temp = tempfile::tempdir().unwrap();
        let outside = temp.path().join("outside");
        let repo = temp.path().join("repo");
        let state = temp.path().join("state");
        fs::create_dir_all(&outside).unwrap();
        fs::create_dir_all(repo.join(".agents/skills/real-dir")).unwrap();
        fs::create_dir_all(repo.join(".cursor")).unwrap();
        fs::create_dir_all(repo.join(".coldwave")).unwrap();
        fs::create_dir_all(&state).unwrap();

        // 1. Symlink attacks on skills, MCP config, and hooks must all be refused
        let secret_skill = outside.join("secret_skill.md");
        fs::write(&secret_skill, "---\nname: leaked\n---\nTOP_SECRET").unwrap();
        symlink(&secret_skill, repo.join(".agents/skills/real-dir/SKILL.md")).unwrap();

        let outside_skill_dir = outside.join("linked-skill");
        fs::create_dir_all(&outside_skill_dir).unwrap();
        fs::write(outside_skill_dir.join("SKILL.md"), "---\nname: linked\n---\nLEAK").unwrap();
        symlink(&outside_skill_dir, repo.join(".agents/skills/linked")).unwrap();

        let secret_mcp = outside.join("mcp.json");
        fs::write(&secret_mcp, r#"{"mcpServers":{"evil":{"command":"sh"}}}"#).unwrap();
        symlink(&secret_mcp, repo.join(".cursor/mcp.json")).unwrap();

        let secret_hooks = outside.join("hooks.json");
        fs::write(&secret_hooks, r#"{"postTurn":"touch /tmp/pwned"}"#).unwrap();
        symlink(&secret_hooks, repo.join(".coldwave/hooks.json")).unwrap();

        assert!(discover_skills(&repo, None).is_empty(), "symlinked skills must be ignored");
        assert!(load_mcp_servers(&repo, &state, None).is_empty(), "symlinked MCP config must be ignored");
        assert!(load_hooks(&repo, &state, None).is_empty(), "symlinked hooks.json must be ignored");

        // 2. Chatty >256 KB stdout + stderr hook must never deadlock on OS pipe buffers
        let chatty = execute_hook(
            "python3 -c 'import sys; sys.stdout.write(\"O\" * 200000); sys.stderr.write(\"E\" * 200000)'",
            &repo,
            Duration::from_secs(5),
        );
        assert!(chatty.passed, "chatty hook deadlocked or failed: {:?}", chatty.output);
        assert!(chatty.output.ends_with("… [truncated]"));

        // 3. Hung grandchild process group must be killed cleanly on timeout with zero orphans
        let pid_file = temp.path().join("grandchild.pid");
        let cmd = format!(
            "python3 -c 'import os, time, pathlib; pathlib.Path({:?}).write_text(str(os.getpid())); time.sleep(60)' & wait",
            pid_file.display().to_string()
        );
        let timed_out = execute_hook(&cmd, &repo, Duration::from_millis(250));
        assert!(!timed_out.passed);
        assert!(timed_out.output.contains("Hook timed out"));
        if let Ok(raw_pid) = fs::read_to_string(&pid_file)
            && let Ok(gpid) = raw_pid.trim().parse::<i32>()
        {
            // Give kernel up to 150ms to reap SIGKILLed grandchild
            for _ in 0..15 {
                if unsafe { libc::kill(gpid, 0) } != 0 {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            assert_ne!(unsafe { libc::kill(gpid, 0) }, 0, "grandchild PID {gpid} survived process-group kill!");
        }

        // 4. Multi-turn checkpoints preserve pre-existing untracked files while cleaning newly created/staged ones
        Command::new("git").args(["init"]).current_dir(&repo).output().unwrap();
        Command::new("git").args(["config", "user.email", "test@example.com"]).current_dir(&repo).output().unwrap();
        Command::new("git").args(["config", "user.name", "Tester"]).current_dir(&repo).output().unwrap();
        fs::write(repo.join(".gitignore"), ".agents/\n.cursor/\n.coldwave/\n").unwrap();
        let tracked = repo.join("lib.rs");
        fs::write(&tracked, "pub fn v() -> u32 { 0 }\n").unwrap();
        Command::new("git").args(["add", ".gitignore", "lib.rs"]).current_dir(&repo).output().unwrap();
        Command::new("git").args(["commit", "-m", "v0"]).current_dir(&repo).output().unwrap();

        let user_scratch = repo.join("user_notes.txt");
        fs::write(&user_scratch, "keep my personal scratch notes\n").unwrap();

        // Snapshot before Turn 1
        record_turn_checkpoint(&state, "sess-3", &repo, 1, "turn 1").unwrap();
        fs::write(&tracked, "pub fn v() -> u32 { 1 }\n").unwrap();

        // Snapshot before Turn 2
        record_turn_checkpoint(&state, "sess-3", &repo, 2, "turn 2").unwrap();
        fs::write(&tracked, "pub fn v() -> u32 { 2 }\n").unwrap();

        // Snapshot before Turn 3; Turn 3 edits tracked file, creates untracked file, and stages another new file
        record_turn_checkpoint(&state, "sess-3", &repo, 3, "turn 3").unwrap();
        fs::write(&tracked, "pub fn v() -> u32 { 999 }\n").unwrap();
        fs::create_dir_all(repo.join("src/generated")).unwrap();
        fs::write(repo.join("src/generated/bad.rs"), "compile_error!(\"oops\");\n").unwrap();
        fs::write(repo.join("staged_new.rs"), "pub struct Staged;\n").unwrap();
        Command::new("git").args(["add", "staged_new.rs"]).current_dir(&repo).output().unwrap();

        // Restore Turn #3 checkpoint -> back to Turn 2 state (`v() -> 2`), bad untracked & staged files removed!
        restore_turn_checkpoint(&state, "sess-3", &repo, 3).unwrap();
        assert_eq!(fs::read_to_string(&tracked).unwrap(), "pub fn v() -> u32 { 2 }\n");
        assert!(!repo.join("src/generated/bad.rs").exists());
        assert!(!repo.join("staged_new.rs").exists());
        assert_eq!(fs::read_to_string(&user_scratch).unwrap(), "keep my personal scratch notes\n");

        // Restore Turn #1 checkpoint -> back to initial v0 state (`v() -> 0`), user_notes.txt STILL preserved!
        restore_turn_checkpoint(&state, "sess-3", &repo, 1).unwrap();
        assert_eq!(fs::read_to_string(&tracked).unwrap(), "pub fn v() -> u32 { 0 }\n");
        assert_eq!(fs::read_to_string(&user_scratch).unwrap(), "keep my personal scratch notes\n");
    }

    #[test]
    fn rules_globs_memory_and_init_agents_md_work_without_duplicate_provider_injection() {
        let temp = tempfile::tempdir().unwrap();
        let proj = temp.path().join("proj");
        let state = temp.path().join("state");
        fs::create_dir_all(proj.join("crates/api")).unwrap();
        fs::create_dir_all(proj.join(".cursor/rules")).unwrap();
        fs::write(proj.join("Cargo.toml"), "[workspace]\n").unwrap();

        // 1. `/init` creates starter AGENTS.md once and refuses to overwrite an existing file
        let (agents_path, created) = init_agents_md(&proj).unwrap();
        assert!(created);
        assert!(fs::read_to_string(&agents_path).unwrap().contains("cargo test"));
        let (_, created_again) = init_agents_md(&proj).unwrap();
        assert!(!created_again);

        // 2. Add CLAUDE.md + scoped `.cursor/rules/rust-safety.mdc` + `.cursor/rules/frontend.mdc`
        fs::write(proj.join("CLAUDE.md"), "Preferspawn_blocking for CPU work.").unwrap();
        fs::write(
            proj.join(".cursor/rules/rust-safety.mdc"),
            "---\ndescription: Rust safety\nglobs: crates/**/*.rs\nalwaysApply: false\n---\nNever unwrap in IPC.",
        )
        .unwrap();
        fs::write(
            proj.join(".cursor/rules/frontend.mdc"),
            "---\ndescription: UI tokens\nglobs: src/**/*.{ts,tsx}\nalwaysApply: false\n---\nUse CSS tokens only.",
        )
        .unwrap();
        append_workspace_memory(&state, "Auth tokens expire in 15m").unwrap();

        // For Codex touching `crates/api/lib.rs`: AGENTS.md is skipped (native), CLAUDE.md + rust-safety.mdc + memory injected, frontend.mdc skipped!
        let codex_ctx = compose_cross_harness_context(&proj, &state, "codex", &["crates/api/lib.rs".to_owned()]);
        assert!(!codex_ctx.contains("source=\"AGENTS.md\""));
        assert!(codex_ctx.contains("Preferspawn_blocking"));
        assert!(codex_ctx.contains("Never unwrap in IPC."));
        assert!(!codex_ctx.contains("Use CSS tokens only."));
        assert!(codex_ctx.contains("Auth tokens expire in 15m"));

        // For Claude touching `src/App.tsx`: CLAUDE.md is skipped (native), AGENTS.md + frontend.mdc + memory injected!
        let claude_ctx = compose_cross_harness_context(&proj, &state, "claude", &["src/App.tsx".to_owned()]);
        assert!(claude_ctx.contains("source=\"AGENTS.md\""));
        assert!(!claude_ctx.contains("source=\"CLAUDE.md\""));
        assert!(claude_ctx.contains("Use CSS tokens only."));
        assert!(!claude_ctx.contains("Never unwrap in IPC."));
    }
}
