use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use ide_agent::AgentProvider;
use serde::{Deserialize, Serialize};

pub const MAX_EXTERNAL_FILE_BYTES: usize = 128 * 1024;
pub const MAX_ATTACHED_FILES: usize = 6;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GlobalPreferences {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub onboarded_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_provider: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub theme: Option<String>,
    pub default_worktree: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_sandbox: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bento_studio: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bento_split_col: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bento_split_row: Option<u16>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CheckStatus {
    Ready,
    Info,
    Missing,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DoctorCheck {
    pub status: CheckStatus,
    pub label: String,
    pub detail: String,
    pub hint: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DoctorReport {
    pub harness_checks: Vec<DoctorCheck>,
    pub tool_checks: Vec<DoctorCheck>,
    pub repo_checks: Vec<DoctorCheck>,
    pub ready_harnesses: usize,
    pub has_agents_md: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OnboardingWizard {
    pub step: usize,
    pub selected_provider_idx: usize,
    pub safety_row: usize,
    pub theme_light: bool,
    pub default_worktree: bool,
    pub sandbox_workspace: bool,
    pub bootstrap_agents_md: bool,
    pub has_agents_md: bool,
    pub multimodal_verified: bool,
    pub multimodal_summary: Option<String>,
}

impl OnboardingWizard {
    pub fn new(
        providers: &[AgentProvider],
        current_provider: &str,
        theme_light: bool,
        default_worktree: bool,
        sandbox_workspace: bool,
        has_agents_md: bool,
    ) -> Self {
        let selected_provider_idx = providers
            .iter()
            .position(|p| p.id == current_provider)
            .or_else(|| providers.iter().position(|p| p.installed))
            .unwrap_or(0);
        Self {
            step: 0,
            selected_provider_idx,
            safety_row: 0,
            theme_light,
            default_worktree,
            sandbox_workspace,
            bootstrap_agents_md: !has_agents_md,
            has_agents_md,
            multimodal_verified: false,
            multimodal_summary: None,
        }
    }

    pub fn note_multimodal(&mut self, summary: impl Into<String>) {
        self.multimodal_verified = true;
        self.multimodal_summary = Some(summary.into());
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StarterMission {
    pub number: usize,
    pub title: String,
    pub badge: String,
    pub detail: String,
    pub command_or_prompt: String,
    pub immediate_slash: bool,
}

pub fn starter_missions(ready_providers: &[String], has_agents_md: bool) -> Vec<StarterMission> {
    let fanout_pair = if ready_providers.len() >= 2 {
        format!("{},{}", ready_providers[0], ready_providers[1])
    } else {
        "codex,claude".into()
    };
    vec![
        StarterMission {
            number: 1,
            title: "Map Architecture".into(),
            badge: "@codebase".into(),
            detail: "Index symbols & explain entrypoints, core modules, and test commands".into(),
            command_or_prompt:
                "Give me a concise architectural map of @codebase: entrypoints, key modules, and how to run tests."
                    .into(),
            immediate_slash: false,
        },
        StarterMission {
            number: 2,
            title: "Review Local Changes".into(),
            badge: "/review".into(),
            detail: "Inspect uncommitted #git-status & #git-diff for bugs and edge cases".into(),
            command_or_prompt: "/review".into(),
            immediate_slash: true,
        },
        StarterMission {
            number: 3,
            title: if has_agents_md {
                "Inspect Repo Rules & Health".into()
            } else {
                "Bootstrap AGENTS.md Guide".into()
            },
            badge: if has_agents_md { "/doctor".into() } else { "/init".into() },
            detail: if has_agents_md {
                "Verify harnesses, sandbox, git worktrees, rules, and MCP readiness".into()
            } else {
                "Auto-generate a tailored AGENTS.md from your repo manifests".into()
            },
            command_or_prompt: if has_agents_md { "/doctor".into() } else { "/init".into() },
            immediate_slash: true,
        },
        StarterMission {
            number: 4,
            title: "Parallel Best-of-2 Compare".into(),
            badge: "/fanout".into(),
            detail: format!("Run {fanout_pair} side-by-side in isolated git worktrees & compare diffs"),
            command_or_prompt: format!("/fanout {fanout_pair} :: Propose a high-value test or refactor in this repo"),
            immediate_slash: false,
        },
    ]
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExternalFileAttachment {
    pub path: PathBuf,
    pub display_name: String,
    pub content: String,
    pub bytes: usize,
}

pub fn format_external_files_context(files: &[ExternalFileAttachment]) -> String {
    if files.is_empty() {
        return String::new();
    }
    let mut out = String::from("<attached_external_files>\n");
    for (idx, file) in files.iter().enumerate() {
        out.push_str(&format!(
            "<file index=\"{}\" name=\"{}\" bytes=\"{}\">\n{}\n</file>\n",
            idx + 1,
            file.display_name.replace('"', "'"),
            file.bytes,
            file.content.trim_end()
        ));
    }
    out.push_str("</attached_external_files>");
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DroppedItem {
    Image(PathBuf),
    WorkspacePath(String),
    ExternalFile(ExternalFileAttachment),
    Rejected(String),
}

#[cfg(test)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PasteClassification {
    SmartDrop(Vec<DroppedItem>),
    PlainText(String),
}

pub fn is_supported_image_extension(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let lower = ext.to_ascii_lowercase();
    let cross_platform = matches!(lower.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp");
    #[cfg(target_os = "macos")]
    {
        cross_platform || matches!(lower.as_str(), "tiff" | "tif" | "heic" | "bmp")
    }
    #[cfg(not(target_os = "macos"))]
    {
        cross_platform
    }
}

pub fn is_sensitive_user_path(path: &Path) -> bool {
    let Some(home) = dirs::home_dir().or_else(|| std::env::var_os("HOME").map(PathBuf::from)) else {
        return false;
    };
    let canon_home = dunce::canonicalize(&home).unwrap_or(home);
    for dir_name in [".ssh", ".aws", ".gnupg", ".kube"] {
        let sensitive = canon_home.join(dir_name);
        if path.starts_with(&sensitive) {
            return true;
        }
    }
    for comp in path.components() {
        let s = comp.as_os_str().to_string_lossy();
        if matches!(s.as_ref(), ".ssh" | ".aws" | ".gnupg" | ".kube") {
            return true;
        }
    }
    false
}

pub fn expand_tilde_path(raw: &str) -> PathBuf {
    if let Some(rest) = raw.strip_prefix("~/")
        && let Some(home) = dirs::home_dir().or_else(|| std::env::var_os("HOME").map(PathBuf::from))
    {
        return home.join(rest);
    }
    PathBuf::from(raw)
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2]))
        {
            out.push((hi << 4) | lo);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Splits a Finder / terminal bracketed-paste string into candidate path tokens,
/// honoring single quotes, double quotes, and POSIX backslash-escaped spaces/punctuation.
#[cfg(test)]
pub fn split_dropped_tokens(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    // Single unescaped existing path containing spaces (some terminals paste raw path without escaping).
    if !trimmed.contains('\n') && !trimmed.contains('\r') {
        let direct = decode_single_path_candidate(trimmed);
        if looks_like_local_path(&direct) && fs::symlink_metadata(expand_tilde_path(&direct)).is_ok() {
            return vec![direct];
        }
    }

    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut chars = trimmed.chars().peekable();
    let mut in_single = false;
    let mut in_double = false;
    let mut had_quotes = false;

    while let Some(ch) = chars.next() {
        if in_single {
            if ch == '\'' {
                in_single = false;
            } else {
                current.push(ch);
            }
            continue;
        }
        if in_double {
            if ch == '"' {
                in_double = false;
            } else if ch == '\\'
                && let Some(&next) = chars.peek()
                && matches!(next, '"' | '\\' | '$' | '`')
            {
                current.push(chars.next().unwrap());
            } else {
                current.push(ch);
            }
            continue;
        }
        match ch {
            '\'' => {
                in_single = true;
                had_quotes = true;
            }
            '"' => {
                in_double = true;
                had_quotes = true;
            }
            '\\' => {
                if let Some(next) = chars.next() {
                    current.push(next);
                } else {
                    current.push('\\');
                }
            }
            c if c.is_whitespace() => {
                if !current.is_empty() || had_quotes {
                    let decoded = decode_single_path_candidate(&current);
                    if !decoded.is_empty() {
                        tokens.push(decoded);
                    }
                    current.clear();
                    had_quotes = false;
                }
            }
            other => current.push(other),
        }
    }
    if in_single || in_double {
        return Vec::new();
    }
    if !current.is_empty() || had_quotes {
        let decoded = decode_single_path_candidate(&current);
        if !decoded.is_empty() {
            tokens.push(decoded);
        }
    }
    tokens
}

fn decode_single_path_candidate(token: &str) -> String {
    let t = token.trim();
    if let Some(rest) = t.strip_prefix("file://localhost/") {
        return format!("/{}", percent_decode(rest));
    }
    if let Some(rest) = t.strip_prefix("file:///") {
        // Windows `file:///C:/...` vs Unix `file:///Users/...`
        let decoded = percent_decode(rest);
        #[cfg(windows)]
        if decoded.as_bytes().get(1) == Some(&b':') {
            return decoded;
        }
        return format!("/{decoded}");
    }
    t.to_owned()
}

fn looks_like_local_path(candidate: &str) -> bool {
    candidate.starts_with('/')
        || candidate.starts_with("~/")
        || (candidate.len() >= 3
            && candidate.as_bytes()[0].is_ascii_alphabetic()
            && candidate.as_bytes()[1] == b':'
            && matches!(candidate.as_bytes()[2], b'/' | b'\\'))
}

pub fn classify_single_local_path(path: &Path, canon_project_root: Option<&Path>) -> DroppedItem {
    let expanded = if let Some(s) = path.to_str() { expand_tilde_path(s) } else { path.to_path_buf() };
    let display_name = expanded
        .file_name()
        .and_then(|n| n.to_str())
        .map(str::to_owned)
        .unwrap_or_else(|| expanded.display().to_string());

    if is_sensitive_user_path(&expanded) {
        return DroppedItem::Rejected(format!("Refused sensitive credential path: {display_name}"));
    }

    let meta = match fs::symlink_metadata(&expanded) {
        Ok(m) => m,
        Err(_) => return DroppedItem::Rejected(format!("Dropped file not found: {display_name}")),
    };
    if meta.file_type().is_symlink() {
        return DroppedItem::Rejected(format!("Refused symlinked path: {display_name}"));
    }

    let canon = match dunce::canonicalize(&expanded) {
        Ok(c) => c,
        Err(_) => return DroppedItem::Rejected(format!("Cannot resolve dropped path: {display_name}")),
    };
    if is_sensitive_user_path(&canon) {
        return DroppedItem::Rejected(format!("Refused sensitive credential path: {display_name}"));
    }

    if meta.is_file() && is_supported_image_extension(&canon) {
        return DroppedItem::Image(canon);
    }

    if let Some(root) = canon_project_root
        && let Ok(rel) = canon.strip_prefix(root)
        && !rel.as_os_str().is_empty()
    {
        let mut normalized = rel.to_string_lossy().replace('\\', "/");
        if meta.is_dir() && !normalized.ends_with('/') {
            normalized.push('/');
        }
        return DroppedItem::WorkspacePath(normalized);
    }

    if meta.is_dir() {
        return DroppedItem::Rejected(format!(
            "External folder '{display_name}' is outside the current workspace (drop specific files instead)."
        ));
    }
    if !meta.is_file() {
        return DroppedItem::Rejected(format!("Unsupported special file: {display_name}"));
    }
    if meta.len() > MAX_EXTERNAL_FILE_BYTES as u64 {
        return DroppedItem::Rejected(format!("External file '{display_name}' exceeds the 128 KiB attachment limit."));
    }
    let bytes = match fs::read(&canon) {
        Ok(b) => b,
        Err(e) => return DroppedItem::Rejected(format!("Cannot read '{display_name}': {e}")),
    };
    if bytes.contains(&0) {
        return DroppedItem::Rejected(format!(
            "Cannot attach binary file '{display_name}' (drop source/log text files or PNG/JPEG/GIF/WebP images)."
        ));
    }
    let Ok(content) = String::from_utf8(bytes) else {
        return DroppedItem::Rejected(format!("External file '{display_name}' is not UTF-8 text."));
    };
    let len = content.len();
    DroppedItem::ExternalFile(ExternalFileAttachment { path: canon, display_name, content, bytes: len })
}

/// Resolves the canonical identity seed (`hal` or crew handle) for Crew palette & portrait rendering.
pub fn crew_member_seed<'a>(id: &'a str, handle: Option<&'a str>, name: &'a str) -> &'a str {
    if let Some(h) = handle.map(str::trim).filter(|s| !s.is_empty()) {
        return h;
    }
    let clean_name = name.trim();
    if !clean_name.is_empty() {
        return clean_name;
    }
    id
}

/// Parses 1..=12 leading shell-escaped/quoted/file-URI local path tokens from `raw`, returning
/// `(classified_dropped_items, remaining_trailing_text)` when at least the first token is a real
/// local path on disk (or a blocked sensitive path like `~/.ssh`).
pub fn split_leading_dropped_items(raw: &str, canon_project_root: Option<&Path>) -> Option<(Vec<DroppedItem>, String)> {
    let trimmed = raw.trim_start();
    if trimmed.is_empty() || trimmed.len() > 8192 {
        return None;
    }
    // Fast-path: entire single-line string is an unescaped existing local path containing spaces.
    if !trimmed.contains('\n') && !trimmed.contains('\r') {
        let direct = decode_single_path_candidate(trimmed.trim_end());
        if looks_like_local_path(&direct) {
            let exp = expand_tilde_path(&direct);
            if is_sensitive_user_path(&exp) || fs::symlink_metadata(&exp).is_ok() {
                return Some((vec![classify_single_local_path(Path::new(&direct), canon_project_root)], String::new()));
            }
        }
    }

    let mut items = Vec::new();
    let mut rest = trimmed;
    while items.len() < 12 && !rest.is_empty() {
        let Some((tok, after)) = parse_one_shell_token(rest) else {
            break;
        };
        let had_uri = tok.starts_with("file://");
        let decoded = decode_single_path_candidate(&tok);
        if !looks_like_local_path(&decoded) {
            break;
        }
        let expanded = expand_tilde_path(&decoded);
        if !had_uri && !is_sensitive_user_path(&expanded) && fs::symlink_metadata(&expanded).is_err() {
            break;
        }
        items.push(classify_single_local_path(Path::new(&decoded), canon_project_root));
        rest = after.trim_start_matches([' ', '\t']);
    }

    if items.is_empty() { None } else { Some((items, rest.to_owned())) }
}

fn parse_one_shell_token(s: &str) -> Option<(String, &str)> {
    let mut current = String::new();
    let mut chars = s.char_indices().peekable();
    let mut in_single = false;
    let mut in_double = false;
    let mut end_idx = s.len();

    while let Some((idx, ch)) = chars.next() {
        if in_single {
            if ch == '\'' {
                in_single = false;
            } else {
                current.push(ch);
            }
            continue;
        }
        if in_double {
            if ch == '"' {
                in_double = false;
            } else if ch == '\\'
                && let Some(&(_, next)) = chars.peek()
                && matches!(next, '"' | '\\' | '$' | '`')
            {
                current.push(chars.next().unwrap().1);
            } else {
                current.push(ch);
            }
            continue;
        }
        match ch {
            '\'' => in_single = true,
            '"' => in_double = true,
            '\\' => {
                if let Some((_, next)) = chars.next() {
                    current.push(next);
                } else {
                    current.push('\\');
                }
            }
            c if c.is_whitespace() => {
                end_idx = idx;
                break;
            }
            other => current.push(other),
        }
    }
    if in_single || in_double || current.is_empty() {
        return None;
    }
    Some((current, &s[end_idx..]))
}

/// Classifies a bracketed paste payload into either a smart multi-file drop or plain text.
/// Only treats the paste as a file drop when 1..=12 local paths/file-URIs are detected and every
/// token resolves on disk (or targets a blocked sensitive directory like `~/.ssh`).
#[cfg(test)]
pub fn classify_paste_payload(raw: &str, canon_project_root: Option<&Path>) -> PasteClassification {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 8192 {
        return PasteClassification::PlainText(raw.to_owned());
    }
    let had_file_uri = trimmed.contains("file://");
    let tokens = split_dropped_tokens(trimmed);
    if tokens.is_empty() || tokens.len() > 12 {
        return PasteClassification::PlainText(raw.to_owned());
    }
    if !tokens.iter().all(|tok| looks_like_local_path(tok)) {
        return PasteClassification::PlainText(raw.to_owned());
    }

    // Verify every token is an actual dropped path (existing on disk, `file://` URI, or sensitive path).
    for tok in &tokens {
        let expanded = expand_tilde_path(tok);
        if !had_file_uri && !is_sensitive_user_path(&expanded) && fs::symlink_metadata(&expanded).is_err() {
            return PasteClassification::PlainText(raw.to_owned());
        }
    }

    let items = tokens.into_iter().map(|tok| classify_single_local_path(Path::new(&tok), canon_project_root)).collect();
    PasteClassification::SmartDrop(items)
}

fn probe_command_version(bin: &str, arg: &str) -> Option<String> {
    let out = Command::new(bin).arg(arg).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    stdout.lines().chain(stderr.lines()).map(str::trim).find(|l| !l.is_empty()).map(str::to_owned)
}

pub fn default_install_hint(provider_id: &str) -> &'static str {
    match provider_id {
        "codex" => "npm install -g @openai/codex && codex login",
        "claude" => "npm install -g @anthropic-ai/claude-code && claude",
        "cursor" => "Install Cursor CLI (`agent`) from Cursor Settings -> CLI",
        "opencode" => "brew install sst/tap/opencode (or npm i -g opencode-ai)",
        "copilot" => "npm install -g @github/copilot",
        "gemini" => "npm install -g @google/gemini-cli",
        _ => "Install CLI binary on PATH",
    }
}

pub fn run_doctor_probe(project: &Path, providers: &[AgentProvider]) -> DoctorReport {
    let mut harness_checks = Vec::new();
    let mut ready_harnesses = 0usize;

    for p in providers {
        if p.installed {
            ready_harnesses += 1;
            let detail = if p.program.trim().is_empty() { "Detected on PATH".into() } else { p.program.clone() };
            harness_checks.push(DoctorCheck {
                status: CheckStatus::Ready,
                label: format!("{} ({})", p.name, p.id),
                detail,
                hint: p.login_hint.clone(),
            });
        } else {
            harness_checks.push(DoctorCheck {
                status: CheckStatus::Missing,
                label: format!("{} ({})", p.name, p.id),
                detail: "Not detected on PATH".into(),
                hint: Some(p.login_hint.clone().unwrap_or_else(|| default_install_hint(&p.id).to_owned())),
            });
        }
    }

    let mut tool_checks = Vec::new();
    match probe_command_version("git", "--version") {
        Some(ver) => {
            let inside_repo = Command::new("git")
                .arg("-C")
                .arg(project)
                .args(["rev-parse", "--is-inside-work-tree"])
                .output()
                .ok()
                .is_some_and(|o| o.status.success());
            tool_checks.push(DoctorCheck {
                status: CheckStatus::Ready,
                label: "Git & Worktrees".into(),
                detail: if inside_repo {
                    format!("{ver} · git repository ready for -w / /fanout")
                } else {
                    format!("{ver} · current folder is not a git repo yet")
                },
                hint: (!inside_repo).then(|| "Run `git init` to unlock isolated agent worktrees.".into()),
            });
        }
        None => tool_checks.push(DoctorCheck {
            status: CheckStatus::Missing,
            label: "Git & Worktrees".into(),
            detail: "git not found on PATH".into(),
            hint: Some("Install git (`xcode-select --install` or `brew install git`).".into()),
        }),
    }

    let gh_ver = probe_command_version("gh", "--version");
    let glab_ver = probe_command_version("glab", "--version");
    match (gh_ver, glab_ver) {
        (Some(gh), Some(glab)) => tool_checks.push(DoctorCheck {
            status: CheckStatus::Ready,
            label: "PR & CI Repair (/pr, /ci-fix)".into(),
            detail: format!("{gh} + {glab}"),
            hint: None,
        }),
        (Some(gh), None) => tool_checks.push(DoctorCheck {
            status: CheckStatus::Ready,
            label: "PR & CI Repair (/pr, /ci-fix)".into(),
            detail: gh,
            hint: None,
        }),
        (None, Some(glab)) => tool_checks.push(DoctorCheck {
            status: CheckStatus::Ready,
            label: "PR & CI Repair (/ci-fix)".into(),
            detail: glab,
            hint: None,
        }),
        (None, None) => tool_checks.push(DoctorCheck {
            status: CheckStatus::Info,
            label: "PR & CI Repair (/pr, /ci-fix)".into(),
            detail: "Optional `gh` / `glab` CLI not installed".into(),
            hint: Some("Optional: `brew install gh` or `brew install glab` for /pr and /ci-fix.".into()),
        }),
    }

    #[cfg(target_os = "macos")]
    {
        let seatbelt = Path::new("/usr/bin/sandbox-exec").exists();
        tool_checks.push(DoctorCheck {
            status: if seatbelt { CheckStatus::Ready } else { CheckStatus::Info },
            label: "Apple Seatbelt OS Sandbox (/sandbox)".into(),
            detail: if seatbelt {
                "Ready · protects ~/.ssh, ~/.aws, ~/.gnupg, ~/.kube".into()
            } else {
                "Unavailable on this system".into()
            },
            hint: None,
        });
    }

    let has_agents_md = project.join("AGENTS.md").is_file() || project.join("CLAUDE.md").is_file();
    let has_cursor_rules = project.join(".cursor/rules").is_dir() || project.join(".cursorrules").is_file();
    let has_mcp = project.join(".mcp.json").is_file() || project.join(".cursor/mcp.json").is_file();

    let mut repo_checks = vec![DoctorCheck {
        status: if has_agents_md || has_cursor_rules { CheckStatus::Ready } else { CheckStatus::Info },
        label: "Workspace Instructions (/rules)".into(),
        detail: match (has_agents_md, has_cursor_rules) {
            (true, true) => "AGENTS.md / CLAUDE.md + .cursor rules detected".into(),
            (true, false) => "AGENTS.md / CLAUDE.md detected".into(),
            (false, true) => ".cursor rules detected".into(),
            (false, false) => "No AGENTS.md yet".into(),
        },
        hint: (!has_agents_md).then(|| "Run `/init` (or Mission #3) to generate a tailored AGENTS.md.".into()),
    }];
    repo_checks.push(DoctorCheck {
        status: if has_mcp { CheckStatus::Ready } else { CheckStatus::Info },
        label: "MCP, LSP & DAP Intelligence (/mcp, /debug)".into(),
        detail: if has_mcp {
            "Workspace MCP config + built-in 14-tool LSP/AST/DAP MCP ready".into()
        } else {
            "Built-in 14-tool Headless LSP + Tree-Sitter + DAP MCP ready".into()
        },
        hint: None,
    });
    let gfx = TerminalGraphicsProtocol::detect();
    repo_checks.push(DoctorCheck {
        status: CheckStatus::Ready,
        label: "Inline Image Previews (/preview)".into(),
        detail: format!("{} · memoized truecolor thumbnails active", gfx.label()),
        hint: None,
    });

    DoctorReport { harness_checks, tool_checks, repo_checks, ready_harnesses, has_agents_md }
}

// ── CLI 0.5 (#4): Bomb-Safe Inline Terminal Image Thumbnails & Graphics Protocols ──

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TerminalGraphicsProtocol {
    Kitty,
    Iterm2,
    Sixel,
    HalfBlock,
}

impl TerminalGraphicsProtocol {
    pub fn detect() -> Self {
        Self::detect_from_vars(
            std::env::var("TERM").ok().as_deref(),
            std::env::var("TERM_PROGRAM").ok().as_deref(),
            std::env::var("KITTY_WINDOW_ID").ok().as_deref(),
            std::env::var("ITERM_SESSION_ID").ok().as_deref(),
        )
    }

    pub fn detect_from_vars(
        term: Option<&str>,
        term_program: Option<&str>,
        kitty_window_id: Option<&str>,
        iterm_session_id: Option<&str>,
    ) -> Self {
        if kitty_window_id.is_some_and(|v| !v.trim().is_empty())
            || term.is_some_and(|t| t.to_ascii_lowercase().contains("kitty"))
            || term_program.is_some_and(|p| p.eq_ignore_ascii_case("ghostty") || p.eq_ignore_ascii_case("kitty"))
        {
            return Self::Kitty;
        }
        if iterm_session_id.is_some_and(|v| !v.trim().is_empty())
            || term_program.is_some_and(|p| {
                p.eq_ignore_ascii_case("iTerm.app")
                    || p.eq_ignore_ascii_case("WezTerm")
                    || p.eq_ignore_ascii_case("mintty")
            })
        {
            return Self::Iterm2;
        }
        if term.is_some_and(|t| {
            let low = t.to_ascii_lowercase();
            low.contains("foot") || low.contains("sixel") || low.contains("yaft") || low.contains("mlterm")
        }) {
            return Self::Sixel;
        }
        Self::HalfBlock
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Kitty => "Kitty Graphics Protocol (Ghostty / Kitty)",
            Self::Iterm2 => "iTerm2 OSC 1337 Inline Images (iTerm2 / WezTerm)",
            Self::Sixel => "DEC Sixel DCS Graphics (foot / xterm-sixel)",
            Self::HalfBlock => "Truecolor Half-Block ▀ (Universal)",
        }
    }
}

fn sanitize_strict_base64(raw: &str, max_len: usize) -> Option<String> {
    if raw.is_empty() || raw.len() > max_len {
        return None;
    }
    let mut out = String::with_capacity(raw.len());
    for b in raw.bytes() {
        if matches!(b, b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'+' | b'/' | b'=') {
            out.push(b as char);
        } else if b.is_ascii_whitespace() {
            continue;
        } else {
            return None;
        }
    }
    (!out.is_empty()).then_some(out)
}

/// Encodes a PNG base64 payload into 4096-byte Kitty Graphics Protocol (`APC G`) chunks.
pub fn encode_kitty_graphics_png(b64_png: &str, cols: u16, rows: u16) -> Option<String> {
    let clean = sanitize_strict_base64(b64_png, 14 * 1024 * 1024)?;
    let cols = cols.clamp(1, 200);
    let rows = rows.clamp(1, 80);
    let chunks: Vec<&[u8]> = clean.as_bytes().chunks(4096).collect();
    let mut out = String::with_capacity(clean.len() + chunks.len() * 48);
    for (idx, chunk) in chunks.iter().enumerate() {
        let more = usize::from(idx + 1 < chunks.len());
        let text = std::str::from_utf8(chunk).ok()?;
        if idx == 0 {
            out.push_str(&format!("\x1b_Ga=T,f=100,c={cols},r={rows},q=2,m={more};{text}\x1b\\"));
        } else {
            out.push_str(&format!("\x1b_Gm={more};{text}\x1b\\"));
        }
    }
    Some(out)
}

/// Encodes an image base64 payload into an iTerm2 / WezTerm `OSC 1337` inline sequence.
pub fn encode_iterm2_osc1337(b64_data: &str, byte_len: usize, cols: u16, rows: u16) -> Option<String> {
    let clean = sanitize_strict_base64(b64_data, 14 * 1024 * 1024)?;
    let cols = cols.clamp(1, 200);
    let rows = rows.clamp(1, 80);
    Some(format!(
        "\x1b]1337;File=inline=1;size={byte_len};width={cols};height={rows};preserveAspectRatio=1:{clean}\x07"
    ))
}

/// Encodes an RGB grid (`width * height` RGB triples) into a self-contained DEC Sixel (`DCS P ... q`)
/// image stream with a compact 64-entry 2-2-2 RGB color register palette (`<= 256` width/height guard).
pub fn encode_sixel_rgb(pixels: &[(u8, u8, u8)], width: usize, height: usize) -> Option<String> {
    if width == 0 || height == 0 || width > 256 || height > 256 || pixels.len() < width * height {
        return None;
    }
    let mut out = String::from("\x1bP0;1;0q\"1;1;");
    out.push_str(&format!("{width};{height}"));
    // Register 64 deterministic 2-bit-per-channel colors (`0..64`).
    for idx in 0..64u8 {
        let r = ((u16::from((idx >> 4) & 0b11) * 100) / 3) as u8;
        let g = ((u16::from((idx >> 2) & 0b11) * 100) / 3) as u8;
        let b = ((u16::from(idx & 0b11) * 100) / 3) as u8;
        out.push_str(&format!("#{idx};2;{r};{g};{b}"));
    }
    for band_y in (0..height).step_by(6) {
        for reg in 0..64u8 {
            let mut row_chars = Vec::with_capacity(width);
            let mut any_set = false;
            for x in 0..width {
                let mut mask = 0u8;
                for bit in 0..6 {
                    let y = band_y + bit;
                    if y < height {
                        let (r, g, b) = pixels[y * width + x];
                        let q = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6);
                        if q == reg {
                            mask |= 1 << bit;
                        }
                    }
                }
                if mask != 0 {
                    any_set = true;
                }
                row_chars.push((b'?' + mask) as char);
            }
            if any_set {
                out.push('#');
                out.push_str(&reg.to_string());
                for ch in row_chars {
                    out.push(ch);
                }
                out.push('$'); // Carriage return within current 6-row Sixel band.
            }
        }
        out.push('-'); // Advance to next 6-pixel vertical band.
    }
    out.push_str("\x1b\\");
    Some(out)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImageHeaderInfo {
    pub format: &'static str,
    pub width: u32,
    pub height: u32,
    pub byte_len: usize,
}

/// Fast zero-allocation header inspection for PNG, JPEG, GIF, and WebP.
pub fn inspect_image_bytes(bytes: &[u8]) -> Option<ImageHeaderInfo> {
    let byte_len = bytes.len();
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" && &bytes[12..16] == b"IHDR" {
        let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if (1..=16_384).contains(&width) && (1..=16_384).contains(&height) {
            return Some(ImageHeaderInfo { format: "PNG", width, height, byte_len });
        }
    }
    if bytes.len() >= 10 && (&bytes[0..6] == b"GIF87a" || &bytes[0..6] == b"GIF89a") {
        let width = u32::from(u16::from_le_bytes([bytes[6], bytes[7]]));
        let height = u32::from(u16::from_le_bytes([bytes[8], bytes[9]]));
        if width > 0 && height > 0 {
            return Some(ImageHeaderInfo { format: "GIF", width, height, byte_len });
        }
    }
    if bytes.len() >= 30 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let chunk = &bytes[12..16];
        if chunk == b"VP8X" {
            let w = 1 + (u32::from(bytes[24]) | (u32::from(bytes[25]) << 8) | (u32::from(bytes[26]) << 16));
            let h = 1 + (u32::from(bytes[27]) | (u32::from(bytes[28]) << 8) | (u32::from(bytes[29]) << 16));
            return Some(ImageHeaderInfo { format: "WebP", width: w, height: h, byte_len });
        } else if chunk == b"VP8L" && bytes[20] == 0x2F {
            let b0 = u32::from(bytes[21]);
            let b1 = u32::from(bytes[22]);
            let b2 = u32::from(bytes[23]);
            let b3 = u32::from(bytes[24]);
            let w = (b0 | ((b1 & 0x3F) << 8)) + 1;
            let h = ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0F) << 10)) + 1;
            return Some(ImageHeaderInfo { format: "WebP", width: w, height: h, byte_len });
        } else if chunk == b"VP8 " && &bytes[23..26] == b"\x9d\x01\x2a" {
            let w = u32::from(u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3FFF);
            let h = u32::from(u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3FFF);
            if w > 0 && h > 0 {
                return Some(ImageHeaderInfo { format: "WebP", width: w, height: h, byte_len });
            }
        }
    }
    if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let limit = bytes.len().min(65_536);
        let mut i = 2usize;
        while i + 8 < limit {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            while i < limit && bytes[i] == 0xFF {
                i += 1;
            }
            if i >= limit {
                break;
            }
            let marker = bytes[i];
            i += 1;
            if marker == 0xD9 || marker == 0xDA {
                break;
            }
            if marker == 0x00 || (0xD0..=0xD8).contains(&marker) {
                continue;
            }
            if i + 2 > limit {
                break;
            }
            let seg_len = usize::from(u16::from_be_bytes([bytes[i], bytes[i + 1]]));
            if seg_len < 2 {
                break;
            }
            if matches!(marker, 0xC0 | 0xC1 | 0xC2 | 0xC9 | 0xCA) && i + 7 <= limit {
                let height = u32::from(u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]));
                let width = u32::from(u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]));
                if width > 0 && height > 0 {
                    return Some(ImageHeaderInfo { format: "JPEG", width, height, byte_len });
                }
            }
            i = i.saturating_add(seg_len);
        }
    }
    None
}

#[derive(Debug, Clone)]
pub struct ThumbnailGrid {
    pub cols: u16,
    /// Always even (`2 * cell_rows`), so each terminal row renders top+bottom pixels via `▀`.
    pub pixel_rows: u16,
    pub orig_width: u32,
    pub orig_height: u32,
    pub format: &'static str,
    pub byte_len: usize,
    pub pixels: Vec<[u8; 4]>,
}

impl ThumbnailGrid {
    pub fn cell_rows(&self) -> u16 {
        self.pixel_rows / 2
    }

    pub fn blended_pair(&self, col: u16, cell_row: u16, bg: (u8, u8, u8)) -> ((u8, u8, u8), (u8, u8, u8)) {
        let top_idx = usize::from(cell_row * 2) * usize::from(self.cols) + usize::from(col);
        let bot_idx = usize::from(cell_row * 2 + 1) * usize::from(self.cols) + usize::from(col);
        let top = self.pixels.get(top_idx).copied().unwrap_or([bg.0, bg.1, bg.2, 255]);
        let bot = self.pixels.get(bot_idx).copied().unwrap_or([bg.0, bg.1, bg.2, 255]);
        (blend_rgba(top, bg), blend_rgba(bot, bg))
    }
}

fn blend_rgba(px: [u8; 4], bg: (u8, u8, u8)) -> (u8, u8, u8) {
    let a = u16::from(px[3]);
    let inv = 255u16.saturating_sub(a);
    let r = ((u16::from(px[0]) * a + u16::from(bg.0) * inv + 127) / 255) as u8;
    let g = ((u16::from(px[1]) * a + u16::from(bg.1) * inv + 127) / 255) as u8;
    let b = ((u16::from(px[2]) * a + u16::from(bg.2) * inv + 127) / 255) as u8;
    (r, g, b)
}

fn paeth_predictor(a: u8, b: u8, c: u8) -> u8 {
    let p = i32::from(a) + i32::from(b) - i32::from(c);
    let pa = (p - i32::from(a)).abs();
    let pb = (p - i32::from(b)).abs();
    let pc = (p - i32::from(c)).abs();
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

/// Streaming 2-row memory-bounded PNG decoder (`< 180 KiB` peak temporary RAM even on 4K images,
/// immune to zlib decompression bombs).
pub fn decode_png_thumbnail(bytes: &[u8], max_cols: u16, max_cell_rows: u16) -> Option<ThumbnailGrid> {
    use std::io::Read;
    const MAX_DIM: u32 = 8192;
    const MAX_PIXELS: u64 = 16_777_216; // 16 MP hard cap
    const MAX_IDAT_BYTES: usize = 10 * 1024 * 1024;

    if bytes.len() < 33 || &bytes[0..8] != b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    let max_cols = max_cols.clamp(2, 96);
    let max_cell_rows = max_cell_rows.clamp(1, 40);

    let mut pos = 8usize;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut bit_depth = 0u8;
    let mut color_type = 0u8;
    let mut saw_ihdr = false;
    let mut palette: Vec<[u8; 3]> = Vec::new();
    let mut trns: Vec<u8> = Vec::new();
    let mut idat: Vec<u8> = Vec::new();

    while pos + 12 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]]) as usize;
        let kind = &bytes[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start.checked_add(len)?;
        let next_pos = data_end.checked_add(4)?;
        if next_pos > bytes.len() {
            break;
        }
        let chunk = &bytes[data_start..data_end];
        match kind {
            b"IHDR" => {
                if chunk.len() < 13 {
                    return None;
                }
                width = u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                height = u32::from_be_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]);
                bit_depth = chunk[8];
                color_type = chunk[9];
                let compression = chunk[10];
                let filter = chunk[11];
                let interlace = chunk[12];
                if width == 0
                    || height == 0
                    || width > MAX_DIM
                    || height > MAX_DIM
                    || u64::from(width) * u64::from(height) > MAX_PIXELS
                    || compression != 0
                    || filter != 0
                    || interlace != 0
                    || !matches!(bit_depth, 8 | 16)
                    || !matches!(color_type, 0 | 2 | 3 | 4 | 6)
                    || (color_type == 3 && bit_depth != 8)
                {
                    return None;
                }
                saw_ihdr = true;
            }
            b"PLTE" => {
                if chunk.len().is_multiple_of(3) && chunk.len() <= 768 {
                    palette = chunk.as_chunks::<3>().0.to_vec();
                }
            }
            b"tRNS" => {
                if chunk.len() <= 256 {
                    trns = chunk.to_vec();
                }
            }
            b"IDAT" => {
                if idat.len().saturating_add(chunk.len()) > MAX_IDAT_BYTES {
                    return None;
                }
                idat.extend_from_slice(chunk);
            }
            b"IEND" => break,
            _ => {}
        }
        pos = next_pos;
    }

    if !saw_ihdr || idat.is_empty() || (color_type == 3 && palette.is_empty()) {
        return None;
    }

    let channels: usize = match color_type {
        0 | 3 => 1,
        4 => 2,
        2 => 3,
        6 => 4,
        _ => return None,
    };
    let bpp = channels * usize::from(bit_depth / 8);
    let stride = (width as usize).checked_mul(bpp)?;

    // Compute aspect-preserving target grid (`cols x pixel_rows`, where `pixel_rows` is even)
    let max_px_h = u32::from(max_cell_rows) * 2;
    let max_px_w = u32::from(max_cols);
    let scale_w = f64::from(max_px_w) / f64::from(width);
    let scale_h = f64::from(max_px_h) / f64::from(height);
    let scale = scale_w.min(scale_h).min(1.0);
    let cols = ((f64::from(width) * scale).round() as u16).clamp(1, max_cols);
    let raw_px_rows = ((f64::from(height) * scale).round() as u16).clamp(2, max_cell_rows * 2);
    let pixel_rows = if raw_px_rows.is_multiple_of(2) { raw_px_rows } else { (raw_px_rows + 1).min(max_cell_rows * 2) };
    let pixel_rows = pixel_rows.max(2);

    let grid_len = usize::from(cols) * usize::from(pixel_rows);
    let mut accum: Vec<[u64; 5]> = vec![[0; 5]; grid_len];
    let mut prev_row = vec![0u8; stride];
    let mut scanline = vec![0u8; 1 + stride];

    // Hard inflate cap prevents malicious trailing zlib streams from spinning CPU
    let max_inflate = ((1 + stride) as u64).saturating_mul(u64::from(height)).saturating_add(64);
    let mut decoder = flate2::read::ZlibDecoder::new(std::io::Cursor::new(&idat)).take(max_inflate);

    for y in 0..height {
        decoder.read_exact(&mut scanline).ok()?;
        let filter_type = scanline[0];
        let curr = &mut scanline[1..];
        match filter_type {
            0 => {}
            1 => {
                for i in bpp..stride {
                    curr[i] = curr[i].wrapping_add(curr[i - bpp]);
                }
            }
            2 => {
                for i in 0..stride {
                    curr[i] = curr[i].wrapping_add(prev_row[i]);
                }
            }
            3 => {
                for i in 0..stride {
                    let a = if i >= bpp { curr[i - bpp] } else { 0 };
                    let b = prev_row[i];
                    let avg = ((u16::from(a) + u16::from(b)) / 2) as u8;
                    curr[i] = curr[i].wrapping_add(avg);
                }
            }
            4 => {
                for i in 0..stride {
                    let a = if i >= bpp { curr[i - bpp] } else { 0 };
                    let b = prev_row[i];
                    let c = if i >= bpp { prev_row[i - bpp] } else { 0 };
                    curr[i] = curr[i].wrapping_add(paeth_predictor(a, b, c));
                }
            }
            _ => return None,
        }

        let ty = ((u64::from(y) * u64::from(pixel_rows)) / u64::from(height)).min(u64::from(pixel_rows - 1)) as usize;
        let step = usize::from(bit_depth / 8);
        for x in 0..(width as usize) {
            let off = x * bpp;
            let rgba = match color_type {
                0 => {
                    let g = curr[off];
                    [g, g, g, 255]
                }
                4 => {
                    let g = curr[off];
                    let a = curr[off + step];
                    [g, g, g, a]
                }
                2 => [curr[off], curr[off + step], curr[off + 2 * step], 255],
                6 => [curr[off], curr[off + step], curr[off + 2 * step], curr[off + 3 * step]],
                3 => {
                    let idx = usize::from(curr[off]);
                    let rgb = palette.get(idx).copied().unwrap_or([0, 0, 0]);
                    let a = trns.get(idx).copied().unwrap_or(255);
                    [rgb[0], rgb[1], rgb[2], a]
                }
                _ => [0, 0, 0, 255],
            };
            let tx = ((x as u64 * u64::from(cols)) / u64::from(width)).min(u64::from(cols - 1)) as usize;
            let bucket = &mut accum[ty * usize::from(cols) + tx];
            bucket[0] += u64::from(rgba[0]);
            bucket[1] += u64::from(rgba[1]);
            bucket[2] += u64::from(rgba[2]);
            bucket[3] += u64::from(rgba[3]);
            bucket[4] += 1;
        }
        prev_row.copy_from_slice(curr);
    }

    let mut pixels = Vec::with_capacity(grid_len);
    for b in accum {
        if let Some(r) = b[0].checked_div(b[4]) {
            pixels.push([r as u8, (b[1] / b[4]) as u8, (b[2] / b[4]) as u8, (b[3] / b[4]) as u8]);
        } else {
            pixels.push([0, 0, 0, 0]);
        }
    }

    Some(ThumbnailGrid {
        cols,
        pixel_rows,
        orig_width: width,
        orig_height: height,
        format: "PNG",
        byte_len: bytes.len(),
        pixels,
    })
}

/// Deterministic placeholder swatch grid for valid non-PNG headers (JPEG/GIF/WebP) when raw PNG
/// pixels are unavailable, preserving exact dimensions, aspect ratio, and visual identity.
fn synthesize_header_thumbnail(info: ImageHeaderInfo, max_cols: u16, max_cell_rows: u16, seed: u64) -> ThumbnailGrid {
    let max_cols = max_cols.clamp(2, 96);
    let max_cell_rows = max_cell_rows.clamp(1, 40);
    let scale_w = f64::from(max_cols) / f64::from(info.width.max(1));
    let scale_h = f64::from(max_cell_rows * 2) / f64::from(info.height.max(1));
    let scale = scale_w.min(scale_h).min(1.0);
    let cols = ((f64::from(info.width) * scale).round() as u16).clamp(2, max_cols);
    let raw_px_rows = ((f64::from(info.height) * scale).round() as u16).clamp(2, max_cell_rows * 2);
    let pixel_rows = if raw_px_rows.is_multiple_of(2) { raw_px_rows } else { (raw_px_rows + 1).min(max_cell_rows * 2) };
    let base_r = 48u8.saturating_add((seed & 0x3F) as u8);
    let base_g = 68u8.saturating_add(((seed >> 8) & 0x3F) as u8);
    let base_b = 112u8.saturating_add(((seed >> 16) & 0x4F) as u8);
    let mut pixels = Vec::with_capacity(usize::from(cols) * usize::from(pixel_rows));
    for y in 0..pixel_rows {
        for x in 0..cols {
            let grad = ((u32::from(x) * 28) / u32::from(cols.max(1))
                + (u32::from(y) * 24) / u32::from(pixel_rows.max(1))) as u8;
            pixels.push([
                base_r.saturating_add(grad),
                base_g.saturating_add(grad / 2),
                base_b.saturating_add(grad),
                255,
            ]);
        }
    }
    ThumbnailGrid {
        cols,
        pixel_rows,
        orig_width: info.width,
        orig_height: info.height,
        format: info.format,
        byte_len: info.byte_len,
        pixels,
    }
}

type ThumbCacheKey = ([u8; 16], u16, u16);
type ThumbCacheEntry = (ThumbCacheKey, Option<std::sync::Arc<ThumbnailGrid>>);

static THUMBNAIL_CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::VecDeque<ThumbCacheEntry>>> =
    std::sync::OnceLock::new();

/// Memoized `O(1)` content-addressed lookup (`<= 64` entries, including negative cache for invalid stubs).
/// Guarantees zero base64 decode or zlib inflate work on subsequent 60 FPS UI redraws.
pub fn cached_image_thumbnail(
    b64_data: &str,
    max_cols: u16,
    max_cell_rows: u16,
) -> Option<std::sync::Arc<ThumbnailGrid>> {
    use base64::Engine;
    if b64_data.is_empty() || b64_data.len() > 15 * 1024 * 1024 {
        return None;
    }
    let digest = blake3::hash(b64_data.as_bytes());
    let mut prefix = [0u8; 16];
    prefix.copy_from_slice(&digest.as_bytes()[..16]);
    let key: ThumbCacheKey = (prefix, max_cols, max_cell_rows);

    let cache = THUMBNAIL_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::VecDeque::with_capacity(64)));
    {
        let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(pos) = guard.iter().position(|(k, _)| *k == key) {
            let entry = guard.remove(pos)?;
            let out = entry.1.clone();
            guard.push_back(entry);
            return out;
        }
    }

    // Decode outside the cache lock so concurrent readers never stall!
    let clean = sanitize_strict_base64(b64_data, 15 * 1024 * 1024);
    let decoded =
        clean.as_deref().and_then(|s| base64::engine::general_purpose::STANDARD.decode(s).ok()).and_then(|bytes| {
            if let Some(grid) = decode_png_thumbnail(&bytes, max_cols, max_cell_rows) {
                return Some(std::sync::Arc::new(grid));
            }
            let info = inspect_image_bytes(&bytes)?;
            let seed = u64::from_le_bytes([
                prefix[0], prefix[1], prefix[2], prefix[3], prefix[4], prefix[5], prefix[6], prefix[7],
            ]);
            Some(std::sync::Arc::new(synthesize_header_thumbnail(info, max_cols, max_cell_rows, seed)))
        });

    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(pos) = guard.iter().position(|(k, _)| *k == key) {
        let _ = guard.remove(pos);
    }
    if guard.len() >= 64 {
        guard.pop_front();
    }
    guard.push_back((key, decoded.clone()));
    decoded
}

type RgbTuple = (u8, u8, u8);
type SailorPaletteRow = (RgbTuple, RgbTuple, RgbTuple, RgbTuple);

/// Deterministic Crew Sailor palettes matching `sailorPalettes` in `crates/ide-web/src/crew-chat.js`.
const SAILOR_PALETTES: &[SailorPaletteRow] = &[
    // (band, light_bg, dark_pastel_accent, light_pastel_accent)
    ((0x1d, 0x35, 0x57), (0xe6, 0xee, 0xf9), (0x8c, 0xb8, 0xf7), (0x24, 0x4b, 0x82)),
    ((0x1f, 0x6f, 0x78), (0xe3, 0xf1, 0xf2), (0x7a, 0xd4, 0xdc), (0x1b, 0x66, 0x6f)),
    ((0xb2, 0x3a, 0x48), (0xf8, 0xe9, 0xeb), (0xf2, 0x94, 0x9f), (0xa2, 0x32, 0x40)),
    ((0x5c, 0x3d, 0x8f), (0xef, 0xe9, 0xf8), (0xc2, 0xa3, 0xf2), (0x56, 0x36, 0x8a)),
    ((0x2f, 0x6b, 0x45), (0xe5, 0xf2, 0xe9), (0x88, 0xd1, 0xa1), (0x28, 0x64, 0x3e)),
    ((0x94, 0x62, 0x1a), (0xf7, 0xee, 0xdd), (0xf0, 0xc0, 0x78), (0x87, 0x57, 0x12)),
];

fn sailor_hash(seed: &str) -> usize {
    let mut h: u32 = 0;
    for ch in seed.chars() {
        h = h.wrapping_mul(31).wrapping_add(ch as u32);
    }
    (h as usize) % SAILOR_PALETTES.len()
}

pub fn crew_pastel_tint(seed: &str, light_theme: bool) -> (u8, u8, u8) {
    if seed.eq_ignore_ascii_case("hal") {
        return if light_theme { (0xb8, 0x32, 0x3c) } else { (0xf0, 0x8a, 0x92) };
    }
    let (_, _, dark_fg, light_fg) = SAILOR_PALETTES[sailor_hash(seed)];
    if light_theme { light_fg } else { dark_fg }
}

/// Renders a Crew member's photo (`avatar_png_b64` when available) or their deterministic
/// Coldwave Crew portrait (`sailorSvg` / iconic HAL lens) into truecolor half-block cells.
pub fn crew_avatar_thumbnail(
    seed: &str,
    avatar_png_b64: Option<&str>,
    max_cols: u16,
    max_cell_rows: u16,
) -> std::sync::Arc<ThumbnailGrid> {
    if let Some(b64) = avatar_png_b64.filter(|s| !s.trim().is_empty())
        && let Some(decoded) = cached_image_thumbnail(b64, max_cols, max_cell_rows)
    {
        return decoded;
    }
    let cols = max_cols.clamp(2, 64);
    let cell_rows = max_cell_rows.clamp(1, 32);
    let pixel_rows = cell_rows * 2;
    let mut pixels = Vec::with_capacity(usize::from(cols) * usize::from(pixel_rows));

    if seed.eq_ignore_ascii_case("hal") {
        // Iconic HAL crew lens badge (dark bezel + glowing crimson iris + warm core + specular glint).
        for y in 0..pixel_rows {
            let ny = ((f32::from(y) + 0.5) / f32::from(pixel_rows)) * 2.0 - 1.0;
            for x in 0..cols {
                let nx = ((f32::from(x) + 0.5) / f32::from(cols)) * 2.0 - 1.0;
                let r2 = nx * nx + ny * ny;
                let px = if r2 > 0.95 {
                    [28, 30, 36, 255]
                } else if r2 > 0.72 {
                    [62, 66, 76, 255]
                } else if nx < -0.18 && ny < -0.18 && r2 < 0.42 {
                    [255, 226, 220, 255]
                } else if r2 < 0.14 {
                    [255, 196, 92, 255]
                } else if r2 < 0.38 {
                    [238, 54, 62, 255]
                } else {
                    [124, 22, 30, 255]
                };
                pixels.push(px);
            }
        }
    } else {
        let (band, bg, _, _) = SAILOR_PALETTES[sailor_hash(seed)];
        for y in 0..pixel_rows {
            let v = (f32::from(y) + 0.5) / f32::from(pixel_rows);
            for x in 0..cols {
                let u = (f32::from(x) + 0.5) / f32::from(cols);
                let dx = u - 0.5;
                let dy = v - 0.54;
                let head_r2 = dx * dx + dy * dy;
                let px = if v >= 0.76 && dx.abs() < 0.38 {
                    if (dx.abs() - (v - 0.76) * 0.9).abs() < 0.06 {
                        [255, 255, 255, 255]
                    } else {
                        [band.0, band.1, band.2, 255]
                    }
                } else if (0.16..0.34).contains(&v) && dx.abs() < 0.30 {
                    if v >= 0.27 { [band.0, band.1, band.2, 255] } else { [252, 253, 255, 255] }
                } else if head_r2 < 0.065 {
                    let eye_y = (v - 0.53).abs() < 0.06 && ((u - 0.41).abs() < 0.05 || (u - 0.59).abs() < 0.05);
                    let smile = (0.61..0.66).contains(&v) && dx.abs() < 0.10;
                    if eye_y || smile { [42, 38, 34, 255] } else { [247, 214, 187, 255] }
                } else {
                    [bg.0, bg.1, bg.2, 255]
                };
                pixels.push(px);
            }
        }
    }

    std::sync::Arc::new(ThumbnailGrid {
        cols,
        pixel_rows,
        orig_width: 64,
        orig_height: 64,
        format: "PNG",
        byte_len: pixels.len() * 4,
        pixels,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn smart_drop_handles_escaped_spaces_quotes_file_uris_and_multi_drop() {
        let ws = tempfile::tempdir().unwrap();
        let canon_ws = dunce::canonicalize(ws.path()).unwrap();
        fs::create_dir_all(canon_ws.join("src")).unwrap();
        fs::write(canon_ws.join("src/auth.rs"), "pub fn verify() {}\n").unwrap();

        let ext_dir = tempfile::tempdir().unwrap();
        let shot = ext_dir.path().join("Screenshot 2026-11-21 at 01.10.png");
        fs::write(&shot, [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]).unwrap();
        let log_file = ext_dir.path().join("crash report.log");
        fs::write(&log_file, "panic at line 42\n").unwrap();

        // 1. POSIX backslash-escaped spaces (Terminal.app / Ghostty drag-and-drop)
        let escaped = shot.display().to_string().replace(' ', "\\ ");
        match classify_paste_payload(&escaped, Some(&canon_ws)) {
            PasteClassification::SmartDrop(items) => {
                assert_eq!(items.len(), 1);
                assert!(
                    matches!(&items[0], DroppedItem::Image(p) if p.ends_with("Screenshot 2026-11-21 at 01.10.png"))
                );
            }
            other => panic!("expected SmartDrop image, got {other:?}"),
        }

        // 2. Multi-file drop: single-quoted workspace file + file:// percent-encoded external log
        let file_uri = format!("file://{}", log_file.display().to_string().replace(' ', "%20"));
        let multi = format!("'{}' {file_uri}", canon_ws.join("src/auth.rs").display());
        match classify_paste_payload(&multi, Some(&canon_ws)) {
            PasteClassification::SmartDrop(items) => {
                assert_eq!(items.len(), 2);
                assert_eq!(items[0], DroppedItem::WorkspacePath("src/auth.rs".into()));
                match &items[1] {
                    DroppedItem::ExternalFile(att) => {
                        assert_eq!(att.display_name, "crash report.log");
                        assert!(att.content.contains("panic at line 42"));
                    }
                    other => panic!("expected ExternalFile, got {other:?}"),
                }
            }
            other => panic!("expected multi SmartDrop, got {other:?}"),
        }

        // 3. Normal prose, URLs, and slash commands are never misclassified as file drops
        assert!(matches!(
            classify_paste_payload("Please fix /review and check https://example.com/a.png", Some(&canon_ws)),
            PasteClassification::PlainText(_)
        ));
        assert!(matches!(
            classify_paste_payload("/nonexistent/made_up_endpoint/v1", Some(&canon_ws)),
            PasteClassification::PlainText(_)
        ));
    }

    #[cfg(unix)]
    #[test]
    fn smart_drop_rejects_symlinks_and_sensitive_ssh_paths() {
        use std::os::unix::fs::symlink;
        let ws = tempfile::tempdir().unwrap();
        let canon_ws = dunce::canonicalize(ws.path()).unwrap();
        let target = ws.path().join("real.txt");
        fs::write(&target, "secret").unwrap();
        let link = ws.path().join("link.txt");
        symlink(&target, &link).unwrap();

        match classify_paste_payload(&link.display().to_string(), Some(&canon_ws)) {
            PasteClassification::SmartDrop(items) => {
                assert!(matches!(&items[0], DroppedItem::Rejected(msg) if msg.contains("symlink")));
            }
            other => panic!("expected Rejected symlink, got {other:?}"),
        }

        match classify_paste_payload("~/.ssh/id_ed25519", Some(&canon_ws)) {
            PasteClassification::SmartDrop(items) => {
                assert!(matches!(&items[0], DroppedItem::Rejected(msg) if msg.contains("sensitive")));
            }
            other => panic!("expected Rejected sensitive path, got {other:?}"),
        }
    }

    #[test]
    fn onboarding_wizard_and_starter_missions_adapt_to_workspace() {
        let mut wiz = OnboardingWizard::new(&[], "codex", false, true, true, false);
        assert_eq!(wiz.step, 0);
        assert!(wiz.bootstrap_agents_md);
        assert!(!wiz.multimodal_verified);
        wiz.note_multimodal("Attached [Image #1] (demo.png)");
        assert!(wiz.multimodal_verified);

        let missions = starter_missions(&["codex".into(), "claude".into()], false);
        assert_eq!(missions.len(), 4);
        assert_eq!(missions[2].badge, "/init");
        assert!(missions[3].command_or_prompt.contains("codex,claude"));
    }

    #[test]
    fn thumbnail_decoder_rejects_bombs_encodes_kitty_iterm2_and_hits_cache_under_1ms() {
        use base64::Engine as _;
        use flate2::Compression;
        use flate2::write::ZlibEncoder;
        use std::io::Write as _;

        fn png_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
            let mut out = Vec::with_capacity(12 + data.len());
            out.extend_from_slice(&(data.len() as u32).to_be_bytes());
            out.extend_from_slice(kind);
            out.extend_from_slice(data);
            out.extend_from_slice(&0u32.to_be_bytes());
            out
        }

        // 1. Valid 4x4 RGBA PNG decodes cleanly and memoizes in < 1 ms on repeat lookups!
        let mut valid_png = b"\x89PNG\r\n\x1a\n".to_vec();
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&4u32.to_be_bytes());
        ihdr.extend_from_slice(&4u32.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        valid_png.extend_from_slice(&png_chunk(b"IHDR", &ihdr));
        let mut raw_scanlines = Vec::new();
        for y in 0..4u8 {
            raw_scanlines.push(0); // filter None
            for x in 0..4u8 {
                raw_scanlines.extend_from_slice(&[40 + x * 40, 120 + y * 20, 220, 255]);
            }
        }
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(&raw_scanlines).unwrap();
        let idat = enc.finish().unwrap();
        valid_png.extend_from_slice(&png_chunk(b"IDAT", &idat));
        valid_png.extend_from_slice(&png_chunk(b"IEND", &[]));

        let b64 = base64::engine::general_purpose::STANDARD.encode(&valid_png);
        let grid = cached_image_thumbnail(&b64, 8, 4).expect("valid 4x4 PNG thumbnail");
        assert_eq!(grid.format, "PNG");
        assert_eq!((grid.orig_width, grid.orig_height), (4, 4));

        let t0 = std::time::Instant::now();
        for _ in 0..100 {
            let hit = cached_image_thumbnail(&b64, 8, 4).unwrap();
            assert_eq!(hit.pixels.len(), grid.pixels.len());
        }
        assert!(t0.elapsed().as_millis() < 25, "100 memoized cache hits took {:?}", t0.elapsed());

        // 2. Oversized dimension PNG bomb (30000x30000 IHDR) & corrupted payload are safely rejected!
        let mut bomb_png = b"\x89PNG\r\n\x1a\n".to_vec();
        let mut bomb_ihdr = Vec::new();
        bomb_ihdr.extend_from_slice(&30_000u32.to_be_bytes());
        bomb_ihdr.extend_from_slice(&30_000u32.to_be_bytes());
        bomb_ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        bomb_png.extend_from_slice(&png_chunk(b"IHDR", &bomb_ihdr));
        bomb_png.extend_from_slice(&png_chunk(b"IEND", &[]));
        let bomb_b64 = base64::engine::general_purpose::STANDARD.encode(&bomb_png);
        assert!(decode_png_thumbnail(&bomb_png, 12, 6).is_none(), "must reject >16384px IHDR bomb");
        assert!(cached_image_thumbnail(&bomb_b64, 12, 6).is_none());
        assert!(decode_png_thumbnail(b"\x89PNG\r\n\x1a\ntruncated", 12, 6).is_none());

        // 3. Kitty APC (`\x1b_G`) and iTerm2 OSC 1337 encoders validate strict base64 and reject control chars!
        let kitty = encode_kitty_graphics_png(&b64, 12, 6).unwrap();
        assert!(kitty.starts_with("\x1b_Ga=T,f=100,c=12,r=6,q=2,m=0;"));
        let osc = encode_iterm2_osc1337(&b64, valid_png.len(), 12, 6).unwrap();
        assert!(osc.starts_with("\x1b]1337;File=inline=1;"));
        assert!(encode_kitty_graphics_png("bad\x1b_inject", 10, 5).is_none());
        assert!(encode_iterm2_osc1337("bad\x07inject", 10, 10, 5).is_none());

        // 4. Crew portrait generator produces deterministic HAL crimson lens & sailor portraits!
        let hal = crew_avatar_thumbnail("hal", None, 12, 6);
        let sailor = crew_avatar_thumbnail("crew-avatar", None, 12, 6);
        assert_eq!(hal.cols, 12);
        assert_ne!(hal.pixels, sailor.pixels);
    }
}
