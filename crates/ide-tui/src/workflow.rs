//! CLI 0.3 workflow, safety, and orchestration engines:
//! - Lead-Worker DAG Multi-Agent Coordinator (`/team`)
//! - Autonomous GitHub Actions & GitLab CI Failure Inspector (`/ci-fix`, `--watch-pr`)
//! - Per-Session Cost, Turn & Wall-Clock Guardrails (`--max-cost`, `--max-turns`, `--timeout`, `/budget`)
//! - Secret-Redacted Session & Scorecard Exporter (`/export [md|html]`, `--export`)
//! - OS Keychain Secret Broker (`/secret`, `keychain://`) & macOS Seatbelt OS Sandbox (`/sandbox`, `--sandbox`)

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use ide_agent::{AgentEntry, AgentTask};
use serde::{Deserialize, Serialize};

// ═══════════════════════════════════════════════════════════════════════════════
// 5. Lead-Worker DAG Multi-Agent Coordinator (`/team`)
// ═══════════════════════════════════════════════════════════════════════════════

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TeamNodeStatus {
    Pending,
    Running { task_id: String },
    Completed { task_id: String },
    Failed { task_id: Option<String>, error: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TeamNode {
    pub id: String,
    pub title: String,
    pub provider: String,
    pub prompt: String,
    pub depends_on: Vec<String>,
    pub wave: usize,
    pub status: TeamNodeStatus,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TeamPlan {
    pub goal: String,
    pub nodes: Vec<TeamNode>,
    pub verify_cmd: Option<String>,
}

impl TeamPlan {
    /// Builds a Lead-Worker DAG from `/team` input.
    ///
    /// Syntax options:
    /// - Explicit waves & parallel branches:
    ///   `[codex,claude] Design schema :: Build API endpoints -> Integrate & run tests`
    ///   (`::` splits parallel tasks inside a wave; `->` chains sequential dependency waves)
    /// - Plain natural-language goal:
    ///   Automatically creates a 2-wave DAG: parallel Implementer + Reviewer/Test-Writer workers -> Lead Synthesizer.
    pub fn parse(
        raw: &str,
        available_providers: &[String],
        default_provider: &str,
        verify_cmd: Option<String>,
    ) -> Result<Self, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("Usage: /team [a,b] <goal>  OR  /team <step1a> :: <step1b> -> <step2_synthesis>".into());
        }

        let (roster, body) = if let Some(rest) = trimmed.strip_prefix('[')
            && let Some((inside, after)) = rest.split_once(']')
        {
            let parsed: Vec<String> = inside
                .split(',')
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| crate::harness::is_supported_provider(s))
                .collect();
            if parsed.is_empty() {
                return Err(format!("No valid harness names in [{inside}]."));
            }
            (parsed, after.trim())
        } else {
            let mut r: Vec<String> = available_providers.to_vec();
            if r.is_empty() {
                r.push(default_provider.to_owned());
            }
            (r, trimmed)
        };

        if body.is_empty() {
            return Err("Team goal cannot be empty.".into());
        }

        let pick_provider = |idx: usize| -> String {
            roster.get(idx % roster.len()).cloned().unwrap_or_else(|| default_provider.to_owned())
        };

        let mut nodes = Vec::new();
        if body.contains("->") || body.contains("::") {
            let wave_specs: Vec<&str> = body.split("->").map(str::trim).filter(|s| !s.is_empty()).collect();
            if wave_specs.is_empty() {
                return Err("DAG specification contained no non-empty stages.".into());
            }
            let mut prev_wave_ids: Vec<String> = Vec::new();
            let mut global_idx = 0usize;
            for (wave_idx, wave_raw) in wave_specs.into_iter().enumerate() {
                let branches: Vec<&str> = wave_raw.split("::").map(str::trim).filter(|s| !s.is_empty()).collect();
                let mut current_wave_ids = Vec::new();
                for branch in branches {
                    let node_id = format!("step-{}", global_idx + 1);
                    let title: String = branch.chars().take(54).collect();
                    nodes.push(TeamNode {
                        id: node_id.clone(),
                        title,
                        provider: pick_provider(global_idx),
                        prompt: branch.to_owned(),
                        depends_on: prev_wave_ids.clone(),
                        wave: wave_idx,
                        status: TeamNodeStatus::Pending,
                    });
                    current_wave_ids.push(node_id);
                    global_idx += 1;
                }
                prev_wave_ids = current_wave_ids;
            }
        } else {
            let lead = roster.first().cloned().unwrap_or_else(|| default_provider.to_owned());
            let worker_b = if roster.len() > 1 { roster[1].clone() } else { lead.clone() };
            nodes.push(TeamNode {
                id: "worker-impl".into(),
                title: "Worker 1 · Core Implementation".into(),
                provider: lead.clone(),
                prompt: format!(
                    "Team Goal: {body}\n\nRole: Primary Implementer.\nImplement the core production changes cleanly with minimal, idiomatic diffs."
                ),
                depends_on: Vec::new(),
                wave: 0,
                status: TeamNodeStatus::Pending,
            });
            nodes.push(TeamNode {
                id: "worker-tests".into(),
                title: "Worker 2 · Edge-Case & Test Suite".into(),
                provider: worker_b,
                prompt: format!(
                    "Team Goal: {body}\n\nRole: Adversarial Test & Edge-Case Engineer.\nDesign thorough unit/integration tests and audit failure modes or security edge cases for this goal."
                ),
                depends_on: Vec::new(),
                wave: 0,
                status: TeamNodeStatus::Pending,
            });
            nodes.push(TeamNode {
                id: "lead-synth".into(),
                title: "Lead · Synthesize & Verify".into(),
                provider: lead,
                prompt: format!(
                    "Team Goal: {body}\n\nRole: Lead Integrator.\nSynthesize the upstream worker implementations and tests referenced above, resolve any gaps, and ensure all checks pass."
                ),
                depends_on: vec!["worker-impl".into(), "worker-tests".into()],
                wave: 1,
                status: TeamNodeStatus::Pending,
            });
        }

        Ok(Self { goal: body.to_owned(), nodes, verify_cmd })
    }

    /// Updates running node statuses from `tasks` and returns `(node_id, provider, composed_prompt)`
    /// for any `Pending` nodes whose upstream `depends_on` nodes have all `Completed`.
    pub fn tick_and_collect_ready(&mut self, tasks: &BTreeMap<String, AgentTask>) -> Vec<(String, String, String)> {
        for node in &mut self.nodes {
            if let TeamNodeStatus::Running { ref task_id } = node.status
                && let Some(t) = tasks.get(task_id)
            {
                match t.status {
                    ide_agent::AgentStatus::Ready => {
                        node.status = TeamNodeStatus::Completed { task_id: task_id.clone() };
                    }
                    ide_agent::AgentStatus::Failed | ide_agent::AgentStatus::Limited => {
                        node.status = TeamNodeStatus::Failed {
                            task_id: Some(task_id.clone()),
                            error: t.error.clone().unwrap_or_else(|| format!("{:?}", t.status)),
                        };
                    }
                    _ => {}
                }
            }
        }

        let completed_map: BTreeMap<String, String> = self
            .nodes
            .iter()
            .filter_map(|n| match &n.status {
                TeamNodeStatus::Completed { task_id } => Some((n.id.clone(), task_id.clone())),
                _ => None,
            })
            .collect();
        let failed_ids: BTreeSet<String> = self
            .nodes
            .iter()
            .filter(|n| matches!(n.status, TeamNodeStatus::Failed { .. }))
            .map(|n| n.id.clone())
            .collect();

        let mut ready = Vec::new();
        for node in &mut self.nodes {
            if !matches!(node.status, TeamNodeStatus::Pending) {
                continue;
            }
            if node.depends_on.iter().any(|dep| failed_ids.contains(dep)) {
                node.status =
                    TeamNodeStatus::Failed { task_id: None, error: "Blocked by upstream failed node.".into() };
                continue;
            }
            if node.depends_on.iter().all(|dep| completed_map.contains_key(dep)) {
                let mut prompt = String::new();
                if !node.depends_on.is_empty() {
                    let refs: Vec<String> = node
                        .depends_on
                        .iter()
                        .filter_map(|dep| completed_map.get(dep).map(|tid| format!("@session:{tid}")))
                        .collect();
                    if !refs.is_empty() {
                        prompt.push_str("Upstream completed worker sessions: ");
                        prompt.push_str(&refs.join(" "));
                        prompt.push_str("\n\n");
                    }
                }
                prompt.push_str(&node.prompt);
                ready.push((node.id.clone(), node.provider.clone(), prompt));
            }
        }
        ready
    }

    pub fn bind_spawned_tasks(&mut self, pending_node_ids: &[String], spawned_tasks: &[AgentTask]) {
        for (node_id, task) in pending_node_ids.iter().zip(spawned_tasks.iter()) {
            if let Some(node) = self.nodes.iter_mut().find(|n| &n.id == node_id) {
                node.status = TeamNodeStatus::Running { task_id: task.id.clone() };
            }
        }
    }

    pub fn is_finished(&self) -> bool {
        self.nodes.iter().all(|n| matches!(n.status, TeamNodeStatus::Completed { .. } | TeamNodeStatus::Failed { .. }))
    }

    pub fn summary_line(&self) -> String {
        let done = self.nodes.iter().filter(|n| matches!(n.status, TeamNodeStatus::Completed { .. })).count();
        let running = self.nodes.iter().filter(|n| matches!(n.status, TeamNodeStatus::Running { .. })).count();
        let failed = self.nodes.iter().filter(|n| matches!(n.status, TeamNodeStatus::Failed { .. })).count();
        format!("Team DAG: {done}/{} done · {running} running · {failed} failed", self.nodes.len())
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// 6. Autonomous GitHub Actions & GitLab CI Failure Repair (`/ci-fix`, `--watch-pr`)
// ═══════════════════════════════════════════════════════════════════════════════

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CiFailureReport {
    pub provider: String,
    pub branch: String,
    pub all_green: bool,
    pub pending: bool,
    pub failed_jobs: Vec<String>,
    pub log_excerpt: String,
}

/// Inspects GitHub Actions (`gh`) or GitLab CI (`glab`) status for the current branch in `project_root`.
pub fn inspect_branch_ci_failures(project_root: &Path) -> Result<CiFailureReport, String> {
    let branch = detect_current_branch(project_root)
        .ok_or_else(|| "Cannot determine current git branch for CI inspection.".to_owned())?;
    let remotes = run_bounded_cmd(project_root, "git", &["remote", "-v"], Duration::from_secs(5)).unwrap_or_default();
    let prefers_gitlab = remotes.contains("gitlab.");

    if prefers_gitlab
        && let Some(glab_out) =
            run_bounded_cmd(project_root, "glab", &["ci", "status", "--branch", &branch], Duration::from_secs(12))
        && !glab_out.trim().is_empty()
    {
        return Ok(classify_text_ci_output("gitlab-ci", &branch, &glab_out));
    }

    if let Some(gh_json) = run_bounded_cmd(
        project_root,
        "gh",
        &["run", "list", "--branch", &branch, "--limit", "5", "--json", "databaseId,name,status,conclusion"],
        Duration::from_secs(12),
    ) && let Ok(runs) = serde_json::from_str::<Vec<serde_json::Value>>(&gh_json)
        && !runs.is_empty()
    {
        let mut failed_jobs = Vec::new();
        let mut failed_run_id: Option<String> = None;
        let mut any_pending = false;
        for run in &runs {
            let status = run.get("status").and_then(|v| v.as_str()).unwrap_or_default();
            let conclusion = run.get("conclusion").and_then(|v| v.as_str()).unwrap_or_default();
            let name = run.get("name").and_then(|v| v.as_str()).unwrap_or("workflow");
            if matches!(status, "queued" | "in_progress" | "waiting" | "pending") {
                any_pending = true;
            }
            if matches!(conclusion, "failure" | "timed_out" | "startup_failure" | "action_required") {
                failed_jobs.push(format!("{name} ({conclusion})"));
                if failed_run_id.is_none()
                    && let Some(id_num) = run.get("databaseId").and_then(|v| v.as_u64())
                {
                    failed_run_id = Some(id_num.to_string());
                }
            }
        }
        let log_excerpt = if let Some(run_id) = failed_run_id {
            let raw_log =
                run_bounded_cmd(project_root, "gh", &["run", "view", &run_id, "--log-failed"], Duration::from_secs(15))
                    .unwrap_or_default();
            redact_secrets(&tail_chars(&raw_log, 5000))
        } else {
            String::new()
        };
        return Ok(CiFailureReport {
            provider: "github-actions".into(),
            branch,
            all_green: failed_jobs.is_empty() && !any_pending,
            pending: any_pending,
            failed_jobs,
            log_excerpt,
        });
    }

    if !prefers_gitlab
        && let Some(glab_out) =
            run_bounded_cmd(project_root, "glab", &["ci", "status", "--branch", &branch], Duration::from_secs(12))
        && !glab_out.trim().is_empty()
    {
        return Ok(classify_text_ci_output("gitlab-ci", &branch, &glab_out));
    }

    Err(format!(
        "No GitHub Actions (`gh`) or GitLab CI (`glab`) runs found for branch `{branch}` (ensure `gh` or `glab` is signed in)."
    ))
}

fn classify_text_ci_output(provider: &str, branch: &str, raw: &str) -> CiFailureReport {
    let lower = raw.to_ascii_lowercase();
    let mut failed_jobs = Vec::new();
    for line in raw.lines() {
        let ll = line.to_ascii_lowercase();
        if ll.contains("failed") || ll.contains("✗") || ll.contains("error:") {
            failed_jobs.push(line.trim().chars().take(100).collect());
        }
    }
    let pending = lower.contains("running") || lower.contains("pending");
    let all_green = failed_jobs.is_empty() && !pending && (lower.contains("passed") || lower.contains("success"));
    CiFailureReport {
        provider: provider.to_owned(),
        branch: branch.to_owned(),
        all_green,
        pending,
        failed_jobs,
        log_excerpt: redact_secrets(&tail_chars(raw, 4500)),
    }
}

pub fn build_ci_repair_prompt(report: &CiFailureReport) -> String {
    let jobs =
        if report.failed_jobs.is_empty() { "CI pipeline failure".to_owned() } else { report.failed_jobs.join(", ") };
    let logs = if report.log_excerpt.trim().is_empty() {
        "(No inline failed-job log excerpt returned — inspect local test/lint commands to reproduce.)".to_owned()
    } else {
        format!("```text\n{}\n```", report.log_excerpt.trim())
    };
    format!(
        "CI pipeline ({}) is failing on branch `{}`.\n\
         Failing checks: {jobs}\n\n\
         Failed CI log excerpt:\n{logs}\n\n\
         Diagnose the root cause, reproduce locally, apply the minimal targeted fix, and verify the failing check passes.",
        report.provider, report.branch
    )
}

fn detect_current_branch(project_root: &Path) -> Option<String> {
    let out = run_bounded_cmd(project_root, "git", &["rev-parse", "--abbrev-ref", "HEAD"], Duration::from_secs(4))?;
    let trimmed = out.trim();
    if trimmed.is_empty() || trimmed == "HEAD" { None } else { Some(trimmed.to_owned()) }
}

fn tail_chars(s: &str, max_chars: usize) -> String {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= max_chars {
        return s.to_owned();
    }
    let start = chars.len() - max_chars;
    format!("…[truncated]…\n{}", chars[start..].iter().collect::<String>())
}

/// A command run behind the screen must not stop to ask on the terminal: git, its
/// credential manager and the forge tools open `/dev/tty` themselves, whatever stdin is.
pub(crate) fn never_prompt(cmd: &mut Command) -> &mut Command {
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("GH_PROMPT_DISABLED", "1")
        .env("GLAB_NO_PROMPT", "true")
}

fn run_bounded_cmd(cwd: &Path, program: &str, args: &[&str], timeout: Duration) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    never_prompt(&mut cmd);
    ide_core::process::own_group(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let stdout_pipe = child.stdout.take()?;
    let stderr_pipe = child.stderr.take()?;
    let out_h = std::thread::spawn(move || {
        use std::io::Read;
        let mut b = Vec::new();
        let _ = stdout_pipe.take(1024 * 1024).read_to_end(&mut b);
        String::from_utf8_lossy(&b).into_owned()
    });
    let err_h = std::thread::spawn(move || {
        use std::io::Read;
        let mut b = Vec::new();
        let _ = stderr_pipe.take(512 * 1024).read_to_end(&mut b);
        String::from_utf8_lossy(&b).into_owned()
    });
    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(Some(_)) = child.try_wait() {
            break;
        }
        if Instant::now() >= deadline {
            #[cfg(unix)]
            ide_core::process::kill_tree_of(child.id());
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let stdout = out_h.join().unwrap_or_default();
    let stderr = err_h.join().unwrap_or_default();
    if stdout.trim().is_empty() && stderr.trim().is_empty() {
        None
    } else if stdout.trim().is_empty() {
        Some(stderr)
    } else {
        Some(stdout)
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// 8. Per-Session Budget, Turn & Wall-Clock Guardrails (`/budget`, `--max-*`)
// ═══════════════════════════════════════════════════════════════════════════════

pub fn task_cost_usd(task: &AgentTask) -> Option<f64> {
    task.usage.as_ref()?.cost.as_ref().map(|c| c.amount)
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionBudget {
    pub max_cost_usd: Option<f64>,
    pub max_turns: Option<u32>,
    pub timeout_secs: Option<u64>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum BudgetViolation {
    CostExceeded { spent_usd: f64, limit_usd: f64 },
    MaxTurnsReached { turns: u32, limit: u32 },
    TimedOut { elapsed_secs: u64, limit_secs: u64 },
}

impl BudgetViolation {
    pub fn message(&self) -> String {
        match self {
            Self::CostExceeded { spent_usd, limit_usd } => {
                format!("Paused safely: session spend ${spent_usd:.4} reached --max-cost ${limit_usd:.2} guardrail.")
            }
            Self::MaxTurnsReached { turns, limit } => {
                format!("Paused safely: completed {turns} turn(s), reaching --max-turns {limit} guardrail.")
            }
            Self::TimedOut { elapsed_secs, limit_secs } => {
                format!("Paused safely: elapsed {elapsed_secs}s reached --timeout {limit_secs}s guardrail.")
            }
        }
    }
}

impl SessionBudget {
    pub fn is_empty(&self) -> bool {
        self.max_cost_usd.is_none() && self.max_turns.is_none() && self.timeout_secs.is_none()
    }

    pub fn evaluate(&self, spent_usd: Option<f64>, completed_turns: u32, elapsed: Duration) -> Option<BudgetViolation> {
        if let (Some(limit), Some(spent)) = (self.max_cost_usd, spent_usd)
            && spent.is_finite()
            && spent >= limit
        {
            return Some(BudgetViolation::CostExceeded { spent_usd: spent, limit_usd: limit });
        }
        if let Some(limit) = self.max_turns
            && completed_turns >= limit
        {
            return Some(BudgetViolation::MaxTurnsReached { turns: completed_turns, limit });
        }
        if let Some(limit_secs) = self.timeout_secs
            && elapsed.as_secs() >= limit_secs
        {
            return Some(BudgetViolation::TimedOut { elapsed_secs: elapsed.as_secs(), limit_secs });
        }
        None
    }

    pub fn apply_slash(&mut self, arg: &str) -> Result<String, String> {
        let trimmed = arg.trim();
        if trimmed.is_empty() {
            return Ok(self.summary());
        }
        if matches!(trimmed.to_ascii_lowercase().as_str(), "clear" | "off" | "reset" | "none") {
            *self = Self::default();
            return Ok("Cleared all session budget, turn, and timeout guardrails.".into());
        }
        let mut parts = trimmed.split_whitespace();
        let kind = parts.next().unwrap_or_default().to_ascii_lowercase();
        let val_str = parts.next().ok_or_else(|| {
            "Usage: /budget cost <USD> | /budget turns <N> | /budget timeout <SECS|15m> | /budget clear".to_owned()
        })?;
        match kind.as_str() {
            "cost" | "usd" | "$" => {
                let clean = val_str.trim_start_matches('$');
                let v: f64 = clean.parse().map_err(|_| format!("Invalid USD amount: {val_str}"))?;
                if !v.is_finite() || v <= 0.0 {
                    return Err("Budget cost must be > 0.".into());
                }
                self.max_cost_usd = Some(v);
                Ok(format!("Guardrail active · {}", self.summary()))
            }
            "turns" | "turn" => {
                let n: u32 = val_str.parse().map_err(|_| format!("Invalid turn limit: {val_str}"))?;
                if n == 0 {
                    return Err("Max turns must be >= 1.".into());
                }
                self.max_turns = Some(n);
                Ok(format!("Guardrail active · {}", self.summary()))
            }
            "timeout" | "time" => {
                let secs = parse_duration_secs(val_str)?;
                self.timeout_secs = Some(secs);
                Ok(format!("Guardrail active · {}", self.summary()))
            }
            _ => Err(
                "Unknown /budget field — use `/budget cost <USD>`, `/budget turns <N>`, `/budget timeout <SECS>`, or `/budget clear`."
                    .into(),
            ),
        }
    }

    pub fn summary(&self) -> String {
        if self.is_empty() {
            return "No active guardrails · set `/budget cost <USD>`, `/budget turns <N>`, or `/budget timeout <10m>`."
                .into();
        }
        let mut chips = Vec::new();
        if let Some(c) = self.max_cost_usd {
            chips.push(format!("max-cost ${c:.2}"));
        }
        if let Some(t) = self.max_turns {
            chips.push(format!("max-turns {t}"));
        }
        if let Some(s) = self.timeout_secs {
            chips.push(format!("timeout {s}s"));
        }
        chips.join(" · ")
    }
}

pub fn parse_duration_secs(raw: &str) -> Result<u64, String> {
    let s = raw.trim().to_ascii_lowercase();
    if let Some(num) = s.strip_suffix('m') {
        let m: u64 = num.parse().map_err(|_| format!("Invalid duration: {raw}"))?;
        if m == 0 {
            return Err("Timeout must be >= 1s.".into());
        }
        return Ok(m.saturating_mul(60));
    }
    if let Some(num) = s.strip_suffix('h') {
        let h: u64 = num.parse().map_err(|_| format!("Invalid duration: {raw}"))?;
        if h == 0 {
            return Err("Timeout must be >= 1s.".into());
        }
        return Ok(h.saturating_mul(3600));
    }
    let clean = s.strip_suffix('s').unwrap_or(&s);
    let secs: u64 = clean.parse().map_err(|_| format!("Invalid duration in seconds: {raw}"))?;
    if secs == 0 {
        return Err("Timeout must be >= 1s.".into());
    }
    Ok(secs)
}

// ═══════════════════════════════════════════════════════════════════════════════
// 9. Secret-Redacted Session Replay & Scorecard Exporter (`/export [md|html]`)
// ═══════════════════════════════════════════════════════════════════════════════

/// Scrubs common API keys, PATs, Bearer tokens, and secret env assignments from exported text.
pub fn redact_secrets(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for line in input.split_inclusive('\n') {
        out.push_str(&redact_line(line));
    }
    out
}

fn redact_line(line: &str) -> String {
    let prefixes = ["sk-", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "glpat-", "xoxb-", "xoxp-", "AKIA"];
    let mut s = line.to_owned();

    // Redact `Bearer <token>`
    if let Some(idx) = s.find("Bearer ") {
        let token_start = idx + "Bearer ".len();
        let token_len = s[token_start..]
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '='))
            .map(char::len_utf8)
            .sum::<usize>();
        if token_len >= 12 {
            s.replace_range(token_start..token_start + token_len, "[REDACTED]");
        }
    }

    // Redact `KEY=value` / `TOKEN: value` assignments
    for kw in ["API_KEY", "SECRET", "PASSWORD", "ACCESS_TOKEN", "PRIVATE_KEY", "AUTH_TOKEN"] {
        if let Some(pos) = s.to_ascii_uppercase().find(kw) {
            let after_kw = pos + kw.len();
            if let Some(rest) = s.get(after_kw..)
                && let Some(eq_rel) = rest.find(['=', ':'])
                && eq_rel <= 12
            {
                let val_start = after_kw + eq_rel + 1;
                let trimmed_lead = s[val_start..]
                    .chars()
                    .take_while(|c| *c == ' ' || *c == '"' || *c == '\'')
                    .map(char::len_utf8)
                    .sum::<usize>();
                let secret_start = val_start + trimmed_lead;
                let secret_len = s[secret_start..]
                    .chars()
                    .take_while(|c| !c.is_whitespace() && *c != '"' && *c != '\'' && *c != ',' && *c != ';')
                    .map(char::len_utf8)
                    .sum::<usize>();
                if secret_len >= 6 && &s[secret_start..secret_start + secret_len] != "[REDACTED]" {
                    s.replace_range(secret_start..secret_start + secret_len, "[REDACTED]");
                }
            }
        }
    }

    // Redact known token prefixes (`sk-*`, `ghp_*`, `glpat-*`, `AKIA*`, etc.)
    for pfx in prefixes {
        let mut search_from = 0usize;
        while let Some(rel) = s[search_from..].find(pfx) {
            let start = search_from + rel;
            let tok_len = s[start..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
                .map(char::len_utf8)
                .sum::<usize>();
            let min_len = if pfx == "AKIA" { 16 } else { pfx.len() + 12 };
            if tok_len >= min_len {
                let replacement = format!("{pfx}[REDACTED]");
                s.replace_range(start..start + tok_len, &replacement);
                search_from = start + replacement.len();
            } else {
                search_from = start + pfx.len();
            }
        }
    }
    s
}

#[derive(Clone, Debug)]
pub struct ExportScorecardRow {
    pub id: String,
    pub provider: String,
    pub branch: Option<String>,
    pub status: String,
    pub files_changed: usize,
    pub added: usize,
    pub removed: usize,
}

pub fn render_session_markdown(
    project: &str,
    task: Option<&AgentTask>,
    entries: &[AgentEntry],
    scorecards: &[ExportScorecardRow],
) -> String {
    let mut md = String::new();
    let title = task.map(|t| t.title.as_str()).unwrap_or("Workspace Session");
    md.push_str(&format!("# Coldwave Session Replay — {}\n\n", redact_secrets(title)));
    md.push_str(&format!("- **Project**: `{}`\n", redact_secrets(project)));
    if let Some(t) = task {
        md.push_str(&format!("- **Session ID**: `{}`\n", t.id));
        md.push_str(&format!("- **Harness**: `{}`\n", t.provider));
        if let Some(ref b) = t.branch {
            md.push_str(&format!("- **Branch**: `{b}`\n"));
        }
        if let Some(cost) = task_cost_usd(t) {
            md.push_str(&format!("- **Session Spend**: `${cost:.4}`\n"));
        }
    }
    md.push_str("\n---\n\n");

    if !scorecards.is_empty() {
        md.push_str("## Parallel Session Scorecard (`/compare`)\n\n");
        md.push_str("| Session | Harness | Branch | Status | Files | +Added / -Removed |\n");
        md.push_str("| :--- | :--- | :--- | :--- | ---: | ---: |\n");
        for row in scorecards {
            let short_id: String = row.id.chars().take(8).collect();
            let br = row.branch.as_deref().unwrap_or("local");
            md.push_str(&format!(
                "| `{short_id}` | `{}` | `{br}` | {} | {} | `+{} / -{}` |\n",
                row.provider, row.status, row.files_changed, row.added, row.removed
            ));
        }
        md.push_str("\n---\n\n");
    }

    md.push_str("## Transcript\n\n");
    for entry in entries {
        match entry {
            AgentEntry::User { text, .. } => {
                md.push_str("### User\n\n");
                md.push_str(&redact_secrets(text));
                md.push_str("\n\n");
            }
            AgentEntry::Thought { text, .. } if !text.trim().is_empty() => {
                md.push_str("<details><summary>Reasoning</summary>\n\n");
                md.push_str(&redact_secrets(text));
                md.push_str("\n\n</details>\n\n");
            }
            AgentEntry::Tool { title, kind, status, output, diffs, .. } => {
                let st_label = format!("{status:?}").to_ascii_lowercase();
                md.push_str(&format!("- **Tool** (`{kind}` · `{st_label}`): `{}`\n", redact_secrets(title)));
                if !diffs.is_empty() {
                    let summary: Vec<String> =
                        diffs.iter().map(|d| format!("{} (+{}/-{})", d.path.0.display(), d.added, d.removed)).collect();
                    md.push_str(&format!("  - Changed: `{}`\n", redact_secrets(&summary.join(", "))));
                }
                if let Some(o) = output.as_deref().filter(|s| !s.trim().is_empty()) {
                    let snippet = tail_chars(o.trim(), 1200);
                    md.push_str(&format!("\n```text\n{}\n```\n\n", redact_secrets(&snippet)));
                }
            }
            AgentEntry::Agent { text } if !text.trim().is_empty() => {
                md.push_str("### Assistant\n\n");
                md.push_str(&redact_secrets(text));
                md.push_str("\n\n");
            }
            _ => {}
        }
    }
    md
}

fn escape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn render_session_html(
    project: &str,
    task: Option<&AgentTask>,
    entries: &[AgentEntry],
    scorecards: &[ExportScorecardRow],
) -> String {
    let title = escape_html(&redact_secrets(task.map(|t| t.title.as_str()).unwrap_or("Workspace Session")));
    let proj_esc = escape_html(&redact_secrets(project));
    let meta = if let Some(t) = task {
        format!(
            "Session <code>{}</code> &middot; Harness <code>{}</code>{}",
            escape_html(&t.id),
            escape_html(&t.provider),
            t.branch
                .as_deref()
                .map_or_else(String::new, |b| format!(" &middot; Branch <code>{}</code>", escape_html(b)))
        )
    } else {
        "Local Workspace Replay".to_owned()
    };

    let mut body = String::new();
    if !scorecards.is_empty() {
        body.push_str("<section class=\"card\"><h2>Parallel Session Scorecard</h2><table><thead><tr><th>Session</th><th>Harness</th><th>Branch</th><th>Status</th><th>Files</th><th>Delta</th></tr></thead><tbody>");
        for r in scorecards {
            let sid: String = r.id.chars().take(8).collect();
            body.push_str(&format!(
                "<tr><td><code>{}</code></td><td>{}</td><td><code>{}</code></td><td>{}</td><td>{}</td><td>+{} / -{}</td></tr>",
                escape_html(&sid),
                escape_html(&r.provider),
                escape_html(r.branch.as_deref().unwrap_or("local")),
                escape_html(&r.status),
                r.files_changed,
                r.added,
                r.removed
            ));
        }
        body.push_str("</tbody></table></section>");
    }

    for entry in entries {
        match entry {
            AgentEntry::User { text, .. } => {
                body.push_str(&format!(
                    "<article class=\"turn user\"><div class=\"role\">User</div><pre>{}</pre></article>",
                    escape_html(&redact_secrets(text))
                ));
            }
            AgentEntry::Thought { text, .. } if !text.trim().is_empty() => {
                body.push_str(&format!(
                    "<details class=\"thought\"><summary>Reasoning</summary><pre>{}</pre></details>",
                    escape_html(&redact_secrets(text))
                ));
            }
            AgentEntry::Tool { title, kind, status, diffs, output, .. } => {
                let st_label = format!("{status:?}").to_ascii_lowercase();
                body.push_str(&format!(
                    "<div class=\"tool\"><span class=\"badge\">{}</span> <strong>{}</strong> <span class=\"muted\">({})</span>",
                    escape_html(kind),
                    escape_html(&redact_secrets(title)),
                    escape_html(&st_label)
                ));
                if !diffs.is_empty() {
                    let summary: Vec<String> =
                        diffs.iter().map(|d| format!("{} (+{}/-{})", d.path.0.display(), d.added, d.removed)).collect();
                    body.push_str(&format!(
                        "<pre class=\"diff\">{}</pre>",
                        escape_html(&redact_secrets(&summary.join("\n")))
                    ));
                }
                if let Some(o) = output.as_deref().filter(|s| !s.trim().is_empty()) {
                    body.push_str(&format!(
                        "<pre class=\"out\">{}</pre>",
                        escape_html(&redact_secrets(&tail_chars(o.trim(), 1200)))
                    ));
                }
                body.push_str("</div>");
            }
            AgentEntry::Agent { text } if !text.trim().is_empty() => {
                body.push_str(&format!(
                    "<article class=\"turn agent\"><div class=\"role\">Assistant</div><pre>{}</pre></article>",
                    escape_html(&redact_secrets(text))
                ));
            }
            _ => {}
        }
    }

    format!(
        "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>{title} — Coldwave Replay</title>\
         <style>\
         :root{{color-scheme:dark;--bg:#131417;--panel:#1b1d22;--border:#2b2e37;--fg:#e5e7eb;--muted:#9ca3af;--accent:#569cd6;}}\
         body{{margin:0;padding:32px;background:var(--bg);color:var(--fg);font:14px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:980px;margin-inline:auto;}}\
         h1{{font-size:20px;margin:0 0 6px;}} h2{{font-size:15px;margin:0 0 10px;}}\
         .meta{{color:var(--muted);font-size:13px;margin-bottom:24px;}}\
         .turn,.card,.tool,details.thought{{background:var(--panel);border:1px solid var(--border);border-radius:8px;padding:12px 16px;margin-bottom:12px;}}\
         .turn.user{{border-left:3px solid var(--accent);}}\
         .role{{font-size:12px;font-weight:600;color:var(--muted);text-transform:uppercase;margin-bottom:6px;}}\
         pre{{white-space:pre-wrap;word-break:break-word;margin:6px 0 0;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;}}\
         .badge{{background:#252831;border:1px solid var(--border);border-radius:4px;padding:1px 6px;font-size:11px;}}\
         .muted{{color:var(--muted);font-size:12px;}}\
         table{{width:100%;border-collapse:collapse;font-size:13px;}} th,td{{text-align:left;padding:6px 8px;border-bottom:1px solid var(--border);}}\
         </style></head><body>\
         <h1>{title}</h1><div class=\"meta\">{proj_esc} &middot; {meta}</div>{body}</body></html>"
    )
}

pub fn export_session_to_file(
    target_path: &Path,
    project: &str,
    task: Option<&AgentTask>,
    entries: &[AgentEntry],
    scorecards: &[ExportScorecardRow],
) -> Result<PathBuf, String> {
    if fs::symlink_metadata(target_path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(format!("Refusing to overwrite symlink: {}", target_path.display()));
    }
    let is_html = target_path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| matches!(ext.to_ascii_lowercase().as_str(), "html" | "htm"));
    let content = if is_html {
        render_session_html(project, task, entries, scorecards)
    } else {
        render_session_markdown(project, task, entries, scorecards)
    };
    if let Some(parent) = target_path.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent).map_err(|e| format!("Cannot create export directory: {e}"))?;
    }
    fs::write(target_path, content).map_err(|e| format!("Failed writing export file: {e}"))?;
    Ok(target_path.to_path_buf())
}

// ═══════════════════════════════════════════════════════════════════════════════
// 10. OS Keychain Secret Broker (`/secret`, `keychain://`) & OS Sandbox (`/sandbox`)
// ═══════════════════════════════════════════════════════════════════════════════

const KEYCHAIN_SERVICE: &str = "com.coldwave.terminal.secrets";

fn validate_secret_name(name: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty()
        || clean.len() > 96
        || !clean.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
    {
        return Err("Secret name must contain only ASCII letters, digits, `_`, `-`, or `.`.".into());
    }
    Ok(clean.to_owned())
}

fn secret_index_path(state_dir: &Path) -> PathBuf {
    state_dir.join("secret-keys.json")
}

pub fn list_secret_names(state_dir: &Path) -> Vec<String> {
    let path = secret_index_path(state_dir);
    let Ok(meta) = fs::symlink_metadata(&path) else { return Vec::new() };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Vec::new();
    }
    fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok()).unwrap_or_default()
}

fn save_secret_names(state_dir: &Path, names: &BTreeSet<String>) -> Result<(), String> {
    fs::create_dir_all(state_dir).map_err(|e| e.to_string())?;
    let path = secret_index_path(state_dir);
    let mut tmp = tempfile::NamedTempFile::new_in(state_dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = tmp.as_file().set_permissions(fs::Permissions::from_mode(0o600));
    }
    let vec: Vec<&String> = names.iter().collect();
    let bytes = serde_json::to_vec_pretty(&vec).map_err(|e| e.to_string())?;
    tmp.write_all(&bytes).map_err(|e| e.to_string())?;
    tmp.persist(&path).map_err(|e| e.error.to_string())?;
    Ok(())
}

fn secret_mem_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, String>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, String>>> =
        std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

pub fn set_keychain_secret(state_dir: &Path, name: &str, value: &str) -> Result<(), String> {
    let key = validate_secret_name(name)?;
    if value.is_empty() {
        return Err("Secret value cannot be empty.".into());
    }
    #[cfg(target_os = "macos")]
    {
        use std::io::Write;
        use std::process::Stdio;
        let mut hex = String::with_capacity(value.len() * 2);
        for b in value.as_bytes() {
            use std::fmt::Write as _;
            let _ = write!(&mut hex, "{b:02x}");
        }
        let mut child = std::process::Command::new("/usr/bin/security")
            .arg("-i")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Keychain unavailable: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let line = format!("add-generic-password -U -a {key} -s {KEYCHAIN_SERVICE} -X {hex}\n");
            stdin.write_all(line.as_bytes()).map_err(|e| format!("Failed writing secret to Keychain: {e}"))?;
        }
        let out = child.wait_with_output().map_err(|e| format!("Keychain unavailable: {e}"))?;
        if !out.status.success() {
            return Err("Failed saving secret to OS Keychain.".into());
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &key).map_err(|e| format!("Keychain unavailable: {e}"))?;
        entry.set_password(value).map_err(|e| format!("Failed saving secret to OS Keychain: {e}"))?;
    }
    secret_mem_cache().lock().unwrap_or_else(|e| e.into_inner()).insert(key.clone(), value.to_owned());
    let mut names: BTreeSet<String> = list_secret_names(state_dir).into_iter().collect();
    names.insert(key);
    save_secret_names(state_dir, &names)
}

pub fn get_keychain_secret(name: &str) -> Result<String, String> {
    let key = validate_secret_name(name)?;
    if let Some(val) = secret_mem_cache().lock().unwrap_or_else(|e| e.into_inner()).get(&key).cloned() {
        return Ok(val);
    }
    #[cfg(target_os = "macos")]
    let val = {
        let out = std::process::Command::new("/usr/bin/security")
            .args(["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", &key, "-w"])
            .output()
            .map_err(|e| format!("Keychain error: {e}"))?;
        if !out.status.success() {
            return Err(format!("Keychain secret `{key}` not found"));
        }
        let mut raw = String::from_utf8(out.stdout).map_err(|e| format!("Invalid UTF-8 secret `{key}`: {e}"))?;
        while raw.ends_with(['\n', '\r']) {
            raw.pop();
        }
        raw
    };
    #[cfg(not(target_os = "macos"))]
    let val = {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &key).map_err(|e| format!("Keychain error: {e}"))?;
        entry.get_password().map_err(|e| format!("Keychain secret `{key}` not found: {e}"))?
    };
    secret_mem_cache().lock().unwrap_or_else(|e| e.into_inner()).insert(key, val.clone());
    Ok(val)
}

pub fn delete_keychain_secret(state_dir: &Path, name: &str) -> Result<(), String> {
    let key = validate_secret_name(name)?;
    secret_mem_cache().lock().unwrap_or_else(|e| e.into_inner()).remove(&key);
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("/usr/bin/security")
            .args(["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", &key])
            .output();
    }
    #[cfg(not(target_os = "macos"))]
    if let Ok(entry) = keyring::Entry::new(KEYCHAIN_SERVICE, &key) {
        let _ = entry.delete_credential();
    }
    let mut names: BTreeSet<String> = list_secret_names(state_dir).into_iter().collect();
    names.remove(&key);
    save_secret_names(state_dir, &names)
}

/// Resolves `keychain://SECRET_NAME` and `${keychain:SECRET_NAME}` references using `resolver`
/// (which defaults to `get_keychain_secret` in production and an in-memory map in offline tests).
pub fn resolve_secret_placeholders_with<F>(raw: &str, mut resolver: F) -> String
where
    F: FnMut(&str) -> Option<String>,
{
    if let Some(key) = raw.trim().strip_prefix("keychain://") {
        return resolver(key.trim()).unwrap_or_else(|| raw.to_owned());
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find("${keychain:") {
        out.push_str(&rest[..start]);
        let after = &rest[start + "${keychain:".len()..];
        if let Some(end) = after.find('}') {
            let key = after[..end].trim();
            if let Some(secret_val) = resolver(key) {
                out.push_str(&secret_val);
            } else {
                out.push_str(&rest[start..start + "${keychain:".len() + end + 1]);
            }
            rest = &after[end + 1..];
        } else {
            out.push_str(&rest[start..]);
            rest = "";
        }
    }
    out.push_str(rest);
    out
}

pub fn resolve_secret_placeholders(raw: &str) -> String {
    resolve_secret_placeholders_with(raw, |k| get_keychain_secret(k).ok())
}

// ── Per-Project OS Sandboxing (`/sandbox`, `--sandbox`) ──

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SandboxMode {
    #[default]
    Off,
    WorkspaceWrite,
    ReadOnly,
}

impl SandboxMode {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "off" | "none" | "disable" | "disabled" => Some(Self::Off),
            "workspace" | "workspace-write" | "strict" | "on" | "auto" => Some(Self::WorkspaceWrite),
            "readonly" | "read-only" | "ro" => Some(Self::ReadOnly),
            _ => None,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::WorkspaceWrite => "workspace-write",
            Self::ReadOnly => "read-only",
        }
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn sbpl_escape_path(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"")
}

/// Generates a macOS Seatbelt (`sandbox-exec -p`) SBPL policy that:
/// - Denies reading sensitive user credential folders (`~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.kube`)
/// - Restricts `(file-write*)` strictly to `project_root`, `extra_writable` (e.g. worktree/state_dir), and temp dirs
///   (or `/dev/null` only in `ReadOnly` mode).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn build_macos_seatbelt_profile(
    mode: SandboxMode,
    project_root: &Path,
    extra_writable: &[PathBuf],
    home_dir: Option<&Path>,
) -> String {
    let canon_proj = dunce::canonicalize(project_root).unwrap_or_else(|_| project_root.to_path_buf());
    let mut sbpl = String::from("(version 1)\n(allow default)\n");

    if let Some(home) = home_dir {
        let canon_home = dunce::canonicalize(home).unwrap_or_else(|_| home.to_path_buf());
        for sensitive in [".ssh", ".aws", ".gnupg", ".kube"] {
            let target = canon_home.join(sensitive);
            if !canon_proj.starts_with(&target) {
                sbpl.push_str(&format!("(deny file-read* (subpath \"{}\"))\n", sbpl_escape_path(&target)));
            }
        }
    }

    sbpl.push_str("(deny file-write*)\n");
    sbpl.push_str("(allow file-write* (literal \"/dev/null\") (literal \"/dev/tty\"))\n");

    if mode == SandboxMode::WorkspaceWrite {
        sbpl.push_str(&format!("(allow file-write* (subpath \"{}\"))\n", sbpl_escape_path(&canon_proj)));
        for extra in extra_writable {
            let canon_extra = dunce::canonicalize(extra).unwrap_or_else(|_| extra.clone());
            sbpl.push_str(&format!("(allow file-write* (subpath \"{}\"))\n", sbpl_escape_path(&canon_extra)));
        }
    }
    sbpl
}

/// Builds a shell `Command` wrapped in OS sandboxing (`sandbox-exec` on macOS when `mode != Off`),
/// falling back cleanly to `sh -c` on platforms without `sandbox-exec`.
pub fn build_sandboxed_shell_command(
    shell_cmd: &str,
    cwd: &Path,
    mode: SandboxMode,
    project_root: &Path,
    state_dir: Option<&Path>,
) -> Command {
    #[cfg(target_os = "macos")]
    if mode != SandboxMode::Off && Path::new("/usr/bin/sandbox-exec").is_file() {
        let uid = unsafe { libc::geteuid() };
        let sandbox_tmp = std::env::temp_dir().join(format!("coldwave-sbx-{uid}"));
        let _ = fs::create_dir_all(&sandbox_tmp);
        let mut extras = vec![sandbox_tmp.clone()];
        if mode == SandboxMode::WorkspaceWrite {
            if let Some(sd) = state_dir {
                extras.push(sd.to_path_buf());
            }
            extras.push(cwd.to_path_buf());
        }
        let home = std::env::var_os("HOME").map(PathBuf::from);
        let mut profile = build_macos_seatbelt_profile(mode, project_root, &extras, home.as_deref());
        let canon_sbx_tmp = dunce::canonicalize(&sandbox_tmp).unwrap_or_else(|_| sandbox_tmp.clone());
        profile.push_str(&format!("(allow file-write* (subpath \"{}\"))\n", sbpl_escape_path(&canon_sbx_tmp)));
        let mut cmd = Command::new("/usr/bin/sandbox-exec");
        cmd.arg("-p")
            .arg(profile)
            .arg("/bin/sh")
            .arg("-c")
            .arg(shell_cmd)
            .env("TMPDIR", &canon_sbx_tmp)
            .current_dir(cwd);
        return cmd;
    }
    let _ = (mode, project_root, state_dir);
    #[cfg(unix)]
    {
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg(shell_cmd).current_dir(cwd);
        cmd
    }
    #[cfg(windows)]
    {
        let mut cmd = Command::new("cmd");
        cmd.arg("/C").arg(shell_cmd).current_dir(cwd);
        cmd
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// CLI 0.5 (#2): First-Class GitLab MR & Ticket-to-MR Autopilot (`/issue`, `/mr`, `/pr`, `/review-mr`)
// ═══════════════════════════════════════════════════════════════════════════════

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum ForgeKind {
    GitLab,
    GitHub,
}

impl ForgeKind {
    pub fn label(self) -> &'static str {
        match self {
            Self::GitLab => "GitLab",
            Self::GitHub => "GitHub",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ForgeTarget {
    pub kind: ForgeKind,
    pub remote_name: String,
    pub remote_url: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssueAutopilotSpec {
    pub forge: ForgeKind,
    pub issue_ref: String,
    pub title: String,
    pub url: Option<String>,
    pub labels: Vec<String>,
    pub suggested_branch: String,
    pub prompt: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MrReviewSpec {
    pub forge: ForgeKind,
    pub mr_ref: String,
    pub title: String,
    pub url: Option<String>,
    pub prompt: String,
}

#[cfg(test)]
std::thread_local! {
    static TEST_FORGE_BIN_DIR: std::cell::RefCell<Option<PathBuf>> =
        const { std::cell::RefCell::new(None) };
}

fn resolve_forge_program(program: &str) -> PathBuf {
    #[cfg(test)]
    if let Some(cand) = TEST_FORGE_BIN_DIR.with(|c| c.borrow().as_ref().map(|d| d.join(program)))
        && cand.is_file()
    {
        return cand;
    }
    #[cfg(not(test))]
    if let Ok(dir) = std::env::var("COLDWAVE_FORGE_BIN_DIR")
        && !dir.trim().is_empty()
    {
        let cand = Path::new(dir.trim()).join(program);
        if cand.is_file() {
            return cand;
        }
    }
    for dir in ["/opt/homebrew/bin", "/usr/local/bin"] {
        let cand = Path::new(dir).join(program);
        if cand.is_file() {
            return cand;
        }
    }
    PathBuf::from(program)
}

fn run_forge_cmd(
    cwd: &Path,
    program: &str,
    args: &[&str],
    timeout: Duration,
) -> Result<(bool, String, String), String> {
    let exe = resolve_forge_program(program);
    let mut cmd = Command::new(&exe);
    cmd.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    never_prompt(&mut cmd);
    ide_core::process::own_group(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("`{program}` CLI not found or failed to launch: {e}"))?;
    let stdout_pipe = child.stdout.take().ok_or("Missing stdout pipe")?;
    let stderr_pipe = child.stderr.take().ok_or("Missing stderr pipe")?;
    let out_h = std::thread::spawn(move || {
        use std::io::Read;
        let mut b = Vec::new();
        let _ = stdout_pipe.take(1024 * 1024).read_to_end(&mut b);
        String::from_utf8_lossy(&b).into_owned()
    });
    let err_h = std::thread::spawn(move || {
        use std::io::Read;
        let mut b = Vec::new();
        let _ = stderr_pipe.take(512 * 1024).read_to_end(&mut b);
        String::from_utf8_lossy(&b).into_owned()
    });
    let deadline = Instant::now() + timeout;
    let status = loop {
        if let Ok(Some(st)) = child.try_wait() {
            break st;
        }
        if Instant::now() >= deadline {
            #[cfg(unix)]
            ide_core::process::kill_tree_of(child.id());
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("`{program}` timed out after {}s", timeout.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(25));
    };
    let stdout = out_h.join().unwrap_or_default();
    let stderr = err_h.join().unwrap_or_default();
    Ok((status.success(), stdout, stderr))
}

/// Detects whether `cwd` targets GitLab (`gitlab.*`, e.g. `gitlab.example.com`) or GitHub,
/// honoring an optional `prefer` hint (e.g., `/mr` prefers a GitLab remote when multiple remotes exist).
pub fn detect_forge_remote(cwd: &Path, prefer: Option<ForgeKind>) -> ForgeTarget {
    let branch = detect_current_branch(cwd);
    let tracked_remote = branch
        .as_deref()
        .and_then(|b| run_bounded_cmd(cwd, "git", &["config", &format!("branch.{b}.remote")], Duration::from_secs(3)))
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());

    let raw_remotes = run_bounded_cmd(cwd, "git", &["remote", "-v"], Duration::from_secs(4)).unwrap_or_default();
    let mut entries: Vec<(String, String, ForgeKind)> = Vec::new();
    for line in raw_remotes.lines() {
        if !line.ends_with("(push)") && raw_remotes.contains("(push)") {
            continue;
        }
        let mut parts = line.split_whitespace();
        let Some(name) = parts.next() else { continue };
        let Some(url) = parts.next() else { continue };
        if entries.iter().any(|(n, _, _)| n == name) {
            continue;
        }
        let lower = url.to_ascii_lowercase();
        let kind = if lower.contains("gitlab") { ForgeKind::GitLab } else { ForgeKind::GitHub };
        entries.push((name.to_owned(), url.to_owned(), kind));
    }

    if let Some(wanted) = prefer
        && let Some((n, u, k)) = entries.iter().find(|(_, _, k)| *k == wanted)
    {
        return ForgeTarget { kind: *k, remote_name: n.clone(), remote_url: u.clone() };
    }
    if let Some(ref tracked) = tracked_remote
        && let Some((n, u, k)) = entries.iter().find(|(name, _, _)| name == tracked)
    {
        return ForgeTarget { kind: *k, remote_name: n.clone(), remote_url: u.clone() };
    }
    if let Some((n, u, k)) = entries.iter().find(|(_, _, k)| *k == ForgeKind::GitLab) {
        return ForgeTarget { kind: *k, remote_name: n.clone(), remote_url: u.clone() };
    }
    if let Some((n, u, k)) = entries.into_iter().next() {
        return ForgeTarget { kind: k, remote_name: n, remote_url: u };
    }
    ForgeTarget { kind: prefer.unwrap_or(ForgeKind::GitHub), remote_name: "origin".into(), remote_url: String::new() }
}

fn parse_draft_and_title(raw: Option<&str>) -> (bool, Option<String>) {
    let Some(text) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return (false, None);
    };
    let mut draft = false;
    let mut kept = Vec::new();
    for tok in text.split_whitespace() {
        if matches!(tok, "--draft" | "-d") {
            draft = true;
        } else {
            kept.push(tok);
        }
    }
    let joined = kept.join(" ");
    (draft, (!joined.is_empty()).then_some(joined))
}

/// Pushes the active feature/worktree branch to its detected remote and creates (or updates)
/// a GitLab Merge Request (`glab`) or GitHub Pull Request (`gh`).
pub fn create_or_update_mr_or_pr(
    cwd: &Path,
    raw_arg: Option<&str>,
    prefer_forge: Option<ForgeKind>,
) -> Result<String, String> {
    let branch =
        detect_current_branch(cwd).ok_or_else(|| "Cannot determine current git branch (detached HEAD).".to_owned())?;
    if matches!(branch.as_str(), "main" | "master" | "develop" | "trunk") {
        return Err(format!(
            "Refusing to open MR/PR directly from `{branch}` — switch to a feature/worktree branch (`-w` / `/worktree`)."
        ));
    }

    let target = detect_forge_remote(cwd, prefer_forge);
    let (is_draft, clean_title) = parse_draft_and_title(raw_arg);
    let safe_title = clean_title.as_deref().map(redact_secrets);

    let _ = run_forge_cmd(cwd, "git", &["push", "-u", &target.remote_name, &branch], Duration::from_secs(25));

    match target.kind {
        ForgeKind::GitLab => {
            // Check if an open MR already exists for this source branch
            if let Ok((true, existing_out, _)) =
                run_forge_cmd(cwd, "glab", &["mr", "view", &branch, "--output", "json"], Duration::from_secs(12))
                && let Ok(val) = serde_json::from_str::<serde_json::Value>(&existing_out)
                && val.get("state").and_then(|v| v.as_str()) == Some("opened")
                && let Some(web_url) = val.get("web_url").and_then(|v| v.as_str())
            {
                if let Some(ref t) = safe_title {
                    let _ =
                        run_forge_cmd(cwd, "glab", &["mr", "update", &branch, "--title", t], Duration::from_secs(12));
                }
                return Ok(format!("Updated existing GitLab MR: {web_url}"));
            }

            let mut args: Vec<String> =
                vec!["mr".into(), "create".into(), "--yes".into(), "--source-branch".into(), branch];
            if is_draft {
                args.push("--draft".into());
            }
            if let Some(ref t) = safe_title {
                args.extend([
                    "--title".into(),
                    t.clone(),
                    "--description".into(),
                    "Created via Coldwave Terminal (`coldwave-agent`).".into(),
                ]);
            } else {
                args.push("--fill".into());
            }
            let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
            let (ok, stdout, stderr) = run_forge_cmd(cwd, "glab", &arg_refs, Duration::from_secs(20))?;
            if !ok {
                return Err(format!("`glab mr create` failed: {}", stderr.trim()));
            }
            let combined = if stdout.trim().is_empty() { stderr.trim() } else { stdout.trim() };
            Ok(combined.lines().last().unwrap_or(combined).trim().to_owned())
        }
        ForgeKind::GitHub => {
            if let Ok((true, existing_out, _)) =
                run_forge_cmd(cwd, "gh", &["pr", "view", "--json", "url,state"], Duration::from_secs(12))
                && let Ok(val) = serde_json::from_str::<serde_json::Value>(&existing_out)
                && val.get("state").and_then(|v| v.as_str()) == Some("OPEN")
                && let Some(url) = val.get("url").and_then(|v| v.as_str())
            {
                if let Some(ref t) = safe_title {
                    let _ = run_forge_cmd(cwd, "gh", &["pr", "edit", "--title", t], Duration::from_secs(12));
                }
                return Ok(format!("Updated existing GitHub PR: {url}"));
            }

            let mut args: Vec<String> = vec!["pr".into(), "create".into()];
            if is_draft {
                args.push("--draft".into());
            }
            if let Some(ref t) = safe_title {
                args.extend([
                    "--title".into(),
                    t.clone(),
                    "--body".into(),
                    "Created via Coldwave Terminal (`coldwave-agent`).".into(),
                ]);
            } else {
                args.push("--fill".into());
            }
            let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
            let (ok, stdout, stderr) = run_forge_cmd(cwd, "gh", &arg_refs, Duration::from_secs(20))?;
            if !ok {
                return Err(format!("`gh pr create` failed: {}", stderr.trim()));
            }
            Ok(stdout.trim().to_owned())
        }
    }
}

fn slugify_branch_segment(title: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in title.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
            if out.len() >= 36 {
                break;
            }
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() { "task".into() } else { trimmed.to_owned() }
}

fn normalize_issue_or_mr_ref(raw: &str) -> (Option<ForgeKind>, String) {
    let trimmed = raw.trim().trim_start_matches('#').trim_start_matches('!');
    let lower = trimmed.to_ascii_lowercase();
    let hint = if lower.contains("gitlab") || raw.trim().starts_with('!') {
        Some(ForgeKind::GitLab)
    } else if lower.contains("github.com") {
        Some(ForgeKind::GitHub)
    } else {
        None
    };
    (hint, trimmed.to_owned())
}

/// Fetches a GitLab (`glab issue view`) or GitHub (`gh issue view`) ticket and builds a secret-scrubbed
/// Ticket-to-MR autopilot prompt + clean worktree branch name.
pub fn fetch_forge_issue(cwd: &Path, raw_ref: &str) -> Result<IssueAutopilotSpec, String> {
    let trimmed = raw_ref.trim();
    if trimmed.is_empty() {
        return Err(
            "Usage: /issue <number-or-url> (fetches GitLab/GitHub issue spec & comments into an isolated task)".into(),
        );
    }
    let (url_hint, clean_ref) = normalize_issue_or_mr_ref(trimmed);
    let target = detect_forge_remote(cwd, url_hint);

    match target.kind {
        ForgeKind::GitLab => {
            let (ok, stdout, stderr) = run_forge_cmd(
                cwd,
                "glab",
                &["issue", "view", &clean_ref, "--comments", "--output", "json"],
                Duration::from_secs(15),
            )?;
            if ok && let Ok(val) = serde_json::from_str::<serde_json::Value>(&stdout) {
                let iid =
                    val.get("iid").and_then(|v| v.as_u64()).map(|n| n.to_string()).unwrap_or_else(|| clean_ref.clone());
                let title = redact_secrets(val.get("title").and_then(|v| v.as_str()).unwrap_or("GitLab Issue"));
                let desc = redact_secrets(val.get("description").and_then(|v| v.as_str()).unwrap_or_default());
                let web_url = val.get("web_url").and_then(|v| v.as_str()).map(str::to_owned);
                let labels: Vec<String> = val
                    .get("labels")
                    .and_then(|v| v.as_array())
                    .map(|arr| arr.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect())
                    .unwrap_or_default();
                let mut notes_text = String::new();
                if let Some(notes) = val.get("notes").and_then(|v| v.as_array()) {
                    for note in notes.iter().take(10) {
                        if note.get("system").and_then(|v| v.as_bool()) == Some(true) {
                            continue;
                        }
                        let author = note.pointer("/author/username").and_then(|v| v.as_str()).unwrap_or("reviewer");
                        let body = redact_secrets(note.get("body").and_then(|v| v.as_str()).unwrap_or_default());
                        if !body.trim().is_empty() {
                            notes_text.push_str(&format!("- @{author}: {}\n", body.trim()));
                        }
                    }
                }
                let branch = format!("issue-{iid}-{}", slugify_branch_segment(&title));
                let prompt = build_issue_prompt(
                    ForgeKind::GitLab,
                    &iid,
                    &title,
                    web_url.as_deref(),
                    &labels,
                    &desc,
                    &notes_text,
                );
                return Ok(IssueAutopilotSpec {
                    forge: ForgeKind::GitLab,
                    issue_ref: format!("#{iid}"),
                    title,
                    url: web_url,
                    labels,
                    suggested_branch: branch,
                    prompt,
                });
            }
            // Fallback to plain-text `glab issue view` for older `glab` versions without `--output json`
            let (ok2, txt_out, txt_err) =
                run_forge_cmd(cwd, "glab", &["issue", "view", &clean_ref, "--comments"], Duration::from_secs(15))?;
            if !ok2 {
                let err_msg = if txt_err.trim().is_empty() { stderr.trim() } else { txt_err.trim() };
                return Err(format!("`glab issue view {clean_ref}` failed: {err_msg}"));
            }
            let safe_txt = redact_secrets(&tail_chars(&txt_out, 6000));
            let title = safe_txt
                .lines()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("GitLab Issue")
                .trim_start_matches("title:")
                .trim()
                .to_owned();
            let num_part: String =
                clean_ref.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<String>().chars().rev().collect();
            let id_label = if num_part.is_empty() { "ticket".to_owned() } else { num_part };
            let branch = format!("issue-{id_label}-{}", slugify_branch_segment(&title));
            let prompt = build_issue_prompt(ForgeKind::GitLab, &id_label, &title, None, &[], &safe_txt, "");
            Ok(IssueAutopilotSpec {
                forge: ForgeKind::GitLab,
                issue_ref: format!("#{id_label}"),
                title,
                url: None,
                labels: Vec::new(),
                suggested_branch: branch,
                prompt,
            })
        }
        ForgeKind::GitHub => {
            let (ok, stdout, stderr) = run_forge_cmd(
                cwd,
                "gh",
                &["issue", "view", &clean_ref, "--json", "number,title,body,labels,comments,url"],
                Duration::from_secs(15),
            )?;
            if !ok {
                return Err(format!("`gh issue view {clean_ref}` failed: {}", stderr.trim()));
            }
            let val: serde_json::Value =
                serde_json::from_str(&stdout).map_err(|e| format!("Invalid JSON from `gh issue view`: {e}"))?;
            let num =
                val.get("number").and_then(|v| v.as_u64()).map(|n| n.to_string()).unwrap_or_else(|| clean_ref.clone());
            let title = redact_secrets(val.get("title").and_then(|v| v.as_str()).unwrap_or("GitHub Issue"));
            let body = redact_secrets(val.get("body").and_then(|v| v.as_str()).unwrap_or_default());
            let url = val.get("url").and_then(|v| v.as_str()).map(str::to_owned);
            let labels: Vec<String> = val
                .get("labels")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter().filter_map(|x| x.get("name").and_then(|n| n.as_str()).map(str::to_owned)).collect()
                })
                .unwrap_or_default();
            let mut comments_txt = String::new();
            if let Some(comments) = val.get("comments").and_then(|v| v.as_array()) {
                for c in comments.iter().take(10) {
                    let author = c.pointer("/author/login").and_then(|v| v.as_str()).unwrap_or("author");
                    let cbody = redact_secrets(c.get("body").and_then(|v| v.as_str()).unwrap_or_default());
                    if !cbody.trim().is_empty() {
                        comments_txt.push_str(&format!("- @{author}: {}\n", cbody.trim()));
                    }
                }
            }
            let branch = format!("issue-{num}-{}", slugify_branch_segment(&title));
            let prompt =
                build_issue_prompt(ForgeKind::GitHub, &num, &title, url.as_deref(), &labels, &body, &comments_txt);
            Ok(IssueAutopilotSpec {
                forge: ForgeKind::GitHub,
                issue_ref: format!("#{num}"),
                title,
                url,
                labels,
                suggested_branch: branch,
                prompt,
            })
        }
    }
}

fn build_issue_prompt(
    forge: ForgeKind,
    id: &str,
    title: &str,
    url: Option<&str>,
    labels: &[String],
    body: &str,
    comments: &str,
) -> String {
    let mut out = format!("Resolve {} Issue #{id}: **{title}**\n", forge.label());
    if let Some(u) = url {
        out.push_str(&format!("URL: {u}\n"));
    }
    if !labels.is_empty() {
        out.push_str(&format!("Labels: {}\n", labels.join(", ")));
    }
    out.push_str("\n### Ticket Specification\n");
    if body.trim().is_empty() {
        out.push_str("(No description body provided.)\n");
    } else {
        out.push_str(&tail_chars(body.trim(), 5000));
        out.push('\n');
    }
    if !comments.trim().is_empty() {
        out.push_str("\n### Discussion & Clarifications\n");
        out.push_str(&tail_chars(comments.trim(), 2500));
        out.push('\n');
    }
    let close_cmd = if forge == ForgeKind::GitLab { "/mr" } else { "/pr" };
    out.push_str(&format!(
        "\n### Instructions\n\
         1. Trace all relevant symbols and reproduce/understand the requirement first.\n\
         2. Implement a focused, well-tested solution matching repository conventions.\n\
         3. Run the relevant unit/lint checks to verify zero regressions, so this worktree is ready for `{close_cmd}` (`Closes #{id}`)."
    ));
    out
}

/// Fetches an open GitLab MR (`glab mr view` + `glab mr diff`) or GitHub PR (`gh pr view` + `gh pr diff`)
/// along with review discussions/comments for automated review resolution (`/review-mr`).
pub fn fetch_forge_mr_review(cwd: &Path, raw_ref: Option<&str>) -> Result<MrReviewSpec, String> {
    let clean = raw_ref.map(str::trim).filter(|s| !s.is_empty());
    let (hint, ref_arg) = match clean {
        Some(r) => {
            let (h, c) = normalize_issue_or_mr_ref(r);
            (h, Some(c))
        }
        None => (None, None),
    };
    let target = detect_forge_remote(cwd, hint);

    match target.kind {
        ForgeKind::GitLab => {
            let mut view_args = vec!["mr", "view", "--comments"];
            if let Some(ref r) = ref_arg {
                view_args.insert(2, r.as_str());
            }
            let (ok, view_out, view_err) = run_forge_cmd(cwd, "glab", &view_args, Duration::from_secs(15))?;
            if !ok {
                return Err(format!("`glab mr view` failed: {}", view_err.trim()));
            }
            let mut diff_args = vec!["mr", "diff"];
            if let Some(ref r) = ref_arg {
                diff_args.push(r.as_str());
            }
            let diff_out = run_forge_cmd(cwd, "glab", &diff_args, Duration::from_secs(15))
                .ok()
                .filter(|(ok, _, _)| *ok)
                .map(|(_, out, _)| out)
                .unwrap_or_default();

            let safe_view = redact_secrets(&tail_chars(&view_out, 5000));
            let safe_diff = redact_secrets(&tail_chars(&diff_out, 6000));
            let title = safe_view
                .lines()
                .find(|l| !l.trim().is_empty())
                .unwrap_or("GitLab Merge Request")
                .trim_start_matches("title:")
                .trim()
                .to_owned();
            let label = ref_arg.as_deref().map_or_else(|| "current-branch".into(), |r| format!("!{r}"));
            let prompt = format!(
                "Inspect GitLab Merge Request {label} (**{title}**), review every unresolved reviewer comment/thread and diff hunk below, apply fixes where requested, and run tests to verify.\n\n\
                 ### Merge Request Metadata & Review Comments\n```text\n{safe_view}\n```\n\n\
                 ### Merge Request Diff\n```diff\n{safe_diff}\n```"
            );
            Ok(MrReviewSpec { forge: ForgeKind::GitLab, mr_ref: label, title, url: None, prompt })
        }
        ForgeKind::GitHub => {
            let mut view_args = vec!["pr", "view", "--comments"];
            if let Some(ref r) = ref_arg {
                view_args.insert(2, r.as_str());
            }
            let (ok, view_out, view_err) = run_forge_cmd(cwd, "gh", &view_args, Duration::from_secs(15))?;
            if !ok {
                return Err(format!("`gh pr view` failed: {}", view_err.trim()));
            }
            let mut diff_args = vec!["pr", "diff"];
            if let Some(ref r) = ref_arg {
                diff_args.push(r.as_str());
            }
            let diff_out = run_forge_cmd(cwd, "gh", &diff_args, Duration::from_secs(15))
                .ok()
                .filter(|(ok, _, _)| *ok)
                .map(|(_, out, _)| out)
                .unwrap_or_default();

            let safe_view = redact_secrets(&tail_chars(&view_out, 5000));
            let safe_diff = redact_secrets(&tail_chars(&diff_out, 6000));
            let title = safe_view.lines().next().unwrap_or("GitHub Pull Request").trim().to_owned();
            let label = ref_arg.as_deref().map_or_else(|| "current-branch".into(), |r| format!("#{r}"));
            let prompt = format!(
                "Inspect GitHub Pull Request {label} (**{title}**), address unresolved review comments and diff issues below, and verify with local tests.\n\n\
                 ### Pull Request Metadata & Review Comments\n```text\n{safe_view}\n```\n\n\
                 ### Pull Request Diff\n```diff\n{safe_diff}\n```"
            );
            Ok(MrReviewSpec { forge: ForgeKind::GitHub, mr_ref: label, title, url: None, prompt })
        }
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// CLI 0.5 (#3): Structured Interactive Plan Card -> Step-by-Step Checkpointed Execution (`/plan`)
// ═══════════════════════════════════════════════════════════════════════════════

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PlanStepStatus {
    Pending,
    Skipped,
    Running,
    Completed,
    Failed(String),
}

impl PlanStepStatus {
    pub fn badge(&self) -> &'static str {
        match self {
            Self::Pending => "[x]",
            Self::Skipped => "[–]",
            Self::Running => "[▶]",
            Self::Completed => "[✓]",
            Self::Failed(_) => "[!]",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlanStep {
    pub title: String,
    pub status: PlanStepStatus,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PlanPhase {
    Drafting { task_id: Option<String> },
    Review,
    Executing { active_idx: usize, task_id: Option<String> },
    Paused { reason: String },
    Completed,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct InteractivePlan {
    pub goal: String,
    pub steps: Vec<PlanStep>,
    pub selected: usize,
    pub phase: PlanPhase,
}

impl InteractivePlan {
    pub fn from_steps(goal: String, titles: Vec<String>) -> Self {
        let steps = titles.into_iter().map(|t| PlanStep { title: t, status: PlanStepStatus::Pending }).collect();
        Self { goal, steps, selected: 0, phase: PlanPhase::Review }
    }

    pub fn new_drafting(goal: String, task_id: Option<String>) -> Self {
        Self { goal, steps: Vec::new(), selected: 0, phase: PlanPhase::Drafting { task_id } }
    }

    /// Parses inline step specs (`A -> B -> C` or `1. A ; 2. B`) or multi-line markdown checklists/numbered steps.
    pub fn extract_steps_from_text(text: &str) -> Vec<String> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return Vec::new();
        }
        // Single-line `->` arrow syntax:
        if !trimmed.contains('\n') && trimmed.contains("->") {
            let parts: Vec<String> =
                trimmed.split("->").map(|s| clean_step_prefix(s).trim().to_owned()).filter(|s| !s.is_empty()).collect();
            if parts.len() >= 2 {
                return parts;
            }
        }

        let mut in_fence = false;
        let mut numbered = Vec::new();
        let mut bullets = Vec::new();
        for raw_line in trimmed.lines() {
            let line = raw_line.trim();
            if line.starts_with("```") {
                in_fence = !in_fence;
                continue;
            }
            if in_fence || line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some(step) = parse_numbered_or_checkbox_line(line) {
                numbered.push(step);
            } else if let Some(rest) = line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")) {
                let cleaned = clean_markdown_inline(rest);
                if cleaned.len() >= 4 && cleaned.len() <= 220 {
                    bullets.push(cleaned);
                }
            }
        }
        let chosen = if !numbered.is_empty() { numbered } else { bullets };
        chosen.into_iter().take(12).collect()
    }

    pub fn build_drafting_prompt(goal: &str) -> String {
        format!(
            "Create a concise, concrete implementation plan for:\n\n\
             **{goal}**\n\n\
             IMPORTANT: Inspect the relevant files/symbols in read-only mode ONLY — do NOT edit, write, or delete any files yet.\n\
             Output ONLY 3 to 7 ordered, self-contained steps formatted strictly as a numbered markdown list (`1. ...`, `2. ...`), naming exact file paths and verification checks."
        )
    }

    pub fn build_step_execution_prompt(&self, idx: usize) -> Option<String> {
        let step = self.steps.get(idx)?;
        let active_total = self.steps.iter().filter(|s| s.status != PlanStepStatus::Skipped).count().max(1);
        let completed_so_far = self.steps.iter().take(idx).filter(|s| s.status == PlanStepStatus::Completed).count();
        let mut prev_summary = String::new();
        if completed_so_far > 0 {
            prev_summary.push_str("\nCompleted earlier steps:\n");
            for s in self.steps.iter().take(idx).filter(|s| s.status == PlanStepStatus::Completed) {
                prev_summary.push_str(&format!("- [✓] {}\n", s.title));
            }
        }
        Some(format!(
            "Execute Step {} of {} for plan **{}**:\n\n\
             **{}**\n\
             {prev_summary}\n\
             Focus strictly on completing this step cleanly and verifying it before stopping so a git checkpoint can be recorded.",
            completed_so_far + 1,
            active_total,
            self.goal,
            step.title
        ))
    }

    pub fn toggle_selected(&mut self) {
        if let Some(step) = self.steps.get_mut(self.selected) {
            step.status = match step.status {
                PlanStepStatus::Skipped => PlanStepStatus::Pending,
                PlanStepStatus::Pending | PlanStepStatus::Failed(_) => PlanStepStatus::Skipped,
                PlanStepStatus::Completed | PlanStepStatus::Running => return,
            };
        }
    }

    pub fn move_selected(&mut self, delta: isize) {
        if self.steps.len() < 2 {
            return;
        }
        let cur = self.selected as isize;
        let next = (cur + delta).clamp(0, self.steps.len() as isize - 1) as usize;
        if next != self.selected {
            self.steps.swap(self.selected, next);
            self.selected = next;
        }
    }

    pub fn delete_selected(&mut self) {
        if self.steps.len() <= 1 || self.selected >= self.steps.len() {
            return;
        }
        self.steps.remove(self.selected);
        if self.selected >= self.steps.len() {
            self.selected = self.steps.len().saturating_sub(1);
        }
    }

    pub fn next_runnable_index(&self) -> Option<usize> {
        self.steps.iter().position(|s| matches!(s.status, PlanStepStatus::Pending | PlanStepStatus::Failed(_)))
    }

    pub fn progress_counts(&self) -> (usize, usize) {
        let runnable = self.steps.iter().filter(|s| s.status != PlanStepStatus::Skipped).count();
        let done = self.steps.iter().filter(|s| s.status == PlanStepStatus::Completed).count();
        (done, runnable)
    }

    pub fn status_badge(&self) -> String {
        let (done, total) = self.progress_counts();
        match &self.phase {
            PlanPhase::Drafting { .. } => "Plan · drafting…".into(),
            PlanPhase::Review => format!("Plan · {total} steps ready (/plan)"),
            PlanPhase::Executing { .. } => format!("Plan {done}/{total} running"),
            PlanPhase::Paused { .. } => format!("Plan {done}/{total} paused (/plan)"),
            PlanPhase::Completed => format!("Plan {done}/{total} complete"),
        }
    }
}

fn clean_step_prefix(s: &str) -> &str {
    let t = s.trim();
    if let Some((_, rest)) = t.split_once(". ")
        && t.chars().take_while(|c| *c != '.').all(|c| c.is_ascii_digit())
    {
        return rest.trim();
    }
    t
}

fn clean_markdown_inline(s: &str) -> String {
    let trimmed = s.trim().trim_start_matches("**").trim_end_matches("**");
    trimmed.replace("**", "").chars().take(180).collect()
}

fn parse_numbered_or_checkbox_line(line: &str) -> Option<String> {
    if let Some(rest) = line
        .strip_prefix("- [ ] ")
        .or_else(|| line.strip_prefix("- [x] "))
        .or_else(|| line.strip_prefix("* [ ] "))
        .or_else(|| line.strip_prefix("* [x] "))
    {
        let cleaned = clean_markdown_inline(rest);
        return (cleaned.len() >= 3).then_some(cleaned);
    }
    let digits_len = line.bytes().take_while(u8::is_ascii_digit).count();
    if digits_len > 0 && digits_len <= 3 {
        let after = &line[digits_len..];
        if let Some(rest) = after.strip_prefix(". ").or_else(|| after.strip_prefix(") ")) {
            let cleaned = clean_markdown_inline(rest);
            return (cleaned.len() >= 3).then_some(cleaned);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn background_commands_are_told_never_to_prompt() {
        let dir = tempfile::tempdir().unwrap();
        let script = "echo $GIT_TERMINAL_PROMPT $GCM_INTERACTIVE $GH_PROMPT_DISABLED $GLAB_NO_PROMPT";
        let said = run_bounded_cmd(dir.path(), "sh", &["-c", script], Duration::from_secs(10)).unwrap();
        assert_eq!(said.trim(), "0 never 1 true");
        let (ok, out, _) = run_forge_cmd(dir.path(), "sh", &["-c", script], Duration::from_secs(10)).unwrap();
        assert!(ok);
        assert_eq!(out.trim(), "0 never 1 true");
    }

    #[test]
    fn team_dag_parses_waves_and_advances_dependencies_with_session_mentions() {
        let mut plan = TeamPlan::parse(
            "[codex,claude] Design DB schema :: Build REST handlers -> Wire integration tests",
            &["codex".into(), "claude".into()],
            "codex",
            Some("cargo test".into()),
        )
        .unwrap();
        assert_eq!(plan.nodes.len(), 3);
        assert_eq!(plan.nodes[0].wave, 0);
        assert_eq!(plan.nodes[1].wave, 0);
        assert_eq!(plan.nodes[2].wave, 1);
        assert_eq!(plan.nodes[2].depends_on, vec!["step-1", "step-2"]);

        let mut tasks = BTreeMap::new();
        let wave0 = plan.tick_and_collect_ready(&tasks);
        assert_eq!(wave0.len(), 2, "both wave-0 nodes unlock immediately");

        let make_task = |id: &str, status: ide_agent::AgentStatus| AgentTask {
            project_root: Some(PathBuf::from("/tmp").into()),
            id: id.into(),
            title: id.into(),
            provider: "codex".into(),
            model: None,
            status,
            isolation: ide_agent::Isolation::Worktree,
            cwd: PathBuf::from("/tmp").into(),
            branch: None,
            base: None,
            base_commit: None,
            error: None,
            created_ms: 1.0,
            updated_ms: 2.0,
            config: Vec::new(),
            commands: Vec::new(),
            usage: None,
            queue: Vec::new(),
            capabilities: Default::default(),
            resets_ms: None,
            retry: None,
            background: Box::default(),
            mcp_overrides: BTreeMap::new(),
            skill_overrides: BTreeMap::new(),
            stats: Box::default(),
        };

        let t1 = make_task("sess-w1", ide_agent::AgentStatus::Running);
        let t2 = make_task("sess-w2", ide_agent::AgentStatus::Running);
        plan.bind_spawned_tasks(&["step-1".into(), "step-2".into()], &[t1.clone(), t2.clone()]);
        tasks.insert("sess-w1".into(), t1);
        tasks.insert("sess-w2".into(), t2);
        assert!(plan.tick_and_collect_ready(&tasks).is_empty(), "wave-1 waits while wave-0 runs");

        tasks.insert("sess-w1".into(), make_task("sess-w1", ide_agent::AgentStatus::Ready));
        tasks.insert("sess-w2".into(), make_task("sess-w2", ide_agent::AgentStatus::Ready));
        let wave1 = plan.tick_and_collect_ready(&tasks);
        assert_eq!(wave1.len(), 1);
        assert_eq!(wave1[0].0, "step-3");
        assert!(wave1[0].2.contains("@session:sess-w1") && wave1[0].2.contains("@session:sess-w2"));
    }

    #[test]
    fn session_budget_enforces_cost_turns_and_timeout_safely() {
        let mut budget = SessionBudget::default();
        budget.apply_slash("cost $1.25").unwrap();
        budget.apply_slash("turns 4").unwrap();
        budget.apply_slash("timeout 5m").unwrap();
        assert_eq!(budget.timeout_secs, Some(300));

        assert!(budget.evaluate(Some(0.40), 2, Duration::from_secs(60)).is_none());
        assert!(matches!(
            budget.evaluate(Some(1.30), 2, Duration::from_secs(60)),
            Some(BudgetViolation::CostExceeded { .. })
        ));
        assert!(matches!(
            budget.evaluate(Some(0.40), 4, Duration::from_secs(60)),
            Some(BudgetViolation::MaxTurnsReached { turns: 4, limit: 4 })
        ));
        assert!(matches!(
            budget.evaluate(Some(0.40), 1, Duration::from_secs(301)),
            Some(BudgetViolation::TimedOut { .. })
        ));
    }

    #[test]
    fn export_redacts_api_keys_tokens_and_escapes_html_xss() {
        let entries = vec![
            AgentEntry::User {
                text: "Deploy with OPENAI_API_KEY=sk-proj-1234567890abcdefghij and glpat-abcdefghijklmnopqrst".into(),
                attachments: Vec::new(),
                images: Vec::new(),
                sent_ms: None,
                done_ms: None,
                steered: false,
            },
            AgentEntry::Agent {
                text: "Checked <script>alert(1)</script> & Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9".into(),
            },
        ];
        let md = render_session_markdown("/repo", None, &entries, &[]);
        assert!(!md.contains("1234567890abcdefghij"), "OpenAI secret leaked in MD: {md}");
        assert!(!md.contains("abcdefghijklmnopqrst"), "GitLab PAT leaked in MD: {md}");
        assert!(md.contains("[REDACTED]"));

        let html = render_session_html("/repo", None, &entries, &[]);
        assert!(!html.contains("<script>alert(1)</script>"), "XSS unescaped in HTML: {html}");
        assert!(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        assert!(!html.contains("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"), "Bearer JWT leaked in HTML: {html}");
    }

    #[test]
    fn keychain_placeholder_resolution_and_seatbelt_sandbox_profile_work() {
        let resolved = resolve_secret_placeholders_with(
            "Authorization: Bearer ${keychain:PROD_API_TOKEN} (raw=${keychain:MISSING})",
            |k| (k == "PROD_API_TOKEN").then(|| "s3cr3t-val".to_owned()),
        );
        assert_eq!(resolved, "Authorization: Bearer s3cr3t-val (raw=${keychain:MISSING})");

        let direct =
            resolve_secret_placeholders_with("keychain://DB_PASS", |k| (k == "DB_PASS").then(|| "hunter2".to_owned()));
        assert_eq!(direct, "hunter2");

        let sbpl = build_macos_seatbelt_profile(
            SandboxMode::WorkspaceWrite,
            Path::new("/Users/dev/project"),
            &[],
            Some(Path::new("/Users/dev")),
        );
        assert!(sbpl.contains("(deny file-read* (subpath \"/Users/dev/.ssh\"))"));
        assert!(sbpl.contains("(deny file-write*)"));
        assert!(sbpl.contains("(allow file-write* (subpath \"/Users/dev/project\"))"));

        #[cfg(target_os = "macos")]
        if Path::new("/usr/bin/sandbox-exec").is_file() {
            let allowed_dir = tempfile::tempdir().unwrap();
            let forbidden_dir = tempfile::tempdir().unwrap();
            let allowed_file = allowed_dir.path().join("inside.txt");
            let forbidden_file = forbidden_dir.path().join("outside.txt");
            let mut ok_cmd = build_sandboxed_shell_command(
                &format!("echo allowed > '{}'", allowed_file.display()),
                allowed_dir.path(),
                SandboxMode::WorkspaceWrite,
                allowed_dir.path(),
                None,
            );
            assert!(ok_cmd.output().unwrap().status.success(), "sandbox-exec must allow writes inside workspace");
            assert!(allowed_file.exists());

            let mut blocked_cmd = build_sandboxed_shell_command(
                &format!("echo blocked > '{}' 2>/dev/null", forbidden_file.display()),
                allowed_dir.path(),
                SandboxMode::WorkspaceWrite,
                allowed_dir.path(),
                None,
            );
            let out = blocked_cmd.output().unwrap();
            assert!(!out.status.success(), "sandbox-exec must block writes outside workspace");
            assert!(!forbidden_file.exists());
        }
    }

    #[test]
    fn gitlab_mr_and_issue_autopilot_detects_remote_scrubs_secrets_and_creates_mr() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().join("repo");
        let bin_dir = temp.path().join("mock-bin");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&bin_dir).unwrap();

        Command::new("git").args(["init", "-b", "feat/checkout-v2"]).current_dir(&repo).output().unwrap();
        Command::new("git").args(["config", "user.email", "t@example.com"]).current_dir(&repo).output().unwrap();
        Command::new("git").args(["config", "user.name", "T"]).current_dir(&repo).output().unwrap();
        Command::new("git")
            .args(["remote", "add", "gitlab", "https://gitlab.example.com/acme/checkout.git"])
            .current_dir(&repo)
            .output()
            .unwrap();
        Command::new("git")
            .args(["remote", "add", "origin", "https://github.com/Coldwave-Engine/coldwave.git"])
            .current_dir(&repo)
            .output()
            .unwrap();
        fs::write(repo.join("README.md"), "# test\n").unwrap();
        Command::new("git").args(["add", "."]).current_dir(&repo).output().unwrap();
        Command::new("git").args(["commit", "-m", "init"]).current_dir(&repo).output().unwrap();

        // Automatically prioritizes the `gitlab.example.com` remote!
        let detected = detect_forge_remote(&repo, None);
        assert_eq!(detected.kind, ForgeKind::GitLab);
        assert_eq!(detected.remote_name, "gitlab");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let glab = bin_dir.join("glab");
            fs::write(
                &glab,
                r#"#!/bin/sh
if [ "$1" = "issue" ] && [ "$2" = "view" ]; then
  printf '{"iid":108,"title":"Add retry backoff to checkout","description":"Token glpat-1234567890abcdefghij must never leak","web_url":"https://gitlab.example.com/acme/checkout/issues/108","labels":["backend","p1"],"notes":[{"author":{"username":"reviewer"},"body":"Keep latency under 50ms"}]}'
  exit 0
fi
if [ "$1" = "mr" ] && [ "$2" = "view" ]; then
  if [ "$4" = "json" ] || [ "$5" = "json" ]; then
    exit 1
  fi
  printf 'title:\tAdd retry backoff\n--\nreviewer comment: please add jitter test\n'
  exit 0
fi
if [ "$1" = "mr" ] && [ "$2" = "diff" ]; then
  printf '+pub fn retry_with_jitter() {}\n'
  exit 0
fi
if [ "$1" = "mr" ] && [ "$2" = "create" ]; then
  printf 'https://gitlab.example.com/acme/checkout/-/merge_requests/42\n'
  exit 0
fi
exit 1
"#,
            )
            .unwrap();
            fs::set_permissions(&glab, fs::Permissions::from_mode(0o755)).unwrap();

            struct ResetForgeBin;
            impl Drop for ResetForgeBin {
                fn drop(&mut self) {
                    TEST_FORGE_BIN_DIR.with(|c| *c.borrow_mut() = None);
                }
            }
            let _reset_forge = ResetForgeBin;
            TEST_FORGE_BIN_DIR.with(|c| *c.borrow_mut() = Some(bin_dir.clone()));
            let issue = fetch_forge_issue(&repo, "#108").unwrap();
            assert_eq!(issue.forge, ForgeKind::GitLab);
            assert_eq!(issue.issue_ref, "#108");
            assert_eq!(issue.suggested_branch, "issue-108-add-retry-backoff-to-checkout");
            assert!(!issue.prompt.contains("1234567890abcdefghij"), "GitLab PAT leaked in issue prompt!");
            assert!(issue.prompt.contains("[REDACTED]"));
            assert!(issue.prompt.contains("@reviewer: Keep latency under 50ms"));
            assert!(issue.prompt.contains("`/mr`"));

            let review = fetch_forge_mr_review(&repo, Some("!42")).unwrap();
            assert_eq!(review.forge, ForgeKind::GitLab);
            assert!(review.prompt.contains("please add jitter test"));
            assert!(review.prompt.contains("+pub fn retry_with_jitter()"));

            let mr_url =
                create_or_update_mr_or_pr(&repo, Some("--draft Add retry backoff"), Some(ForgeKind::GitLab)).unwrap();
            assert_eq!(mr_url, "https://gitlab.example.com/acme/checkout/-/merge_requests/42");
        }
    }

    #[test]
    fn interactive_plan_extracts_steps_toggles_reorders_and_advances() {
        let md = "### Implementation Plan\n\n1. **Inspect `src/auth.rs`** token verifier\n2. Add refresh rotation in `src/session.rs`\n```rust\n// 1. ignored inside code fence\n```\n3. Run `cargo test -p ide-tui`\n";
        let steps = InteractivePlan::extract_steps_from_text(md);
        assert_eq!(
            steps,
            vec![
                "Inspect `src/auth.rs` token verifier",
                "Add refresh rotation in `src/session.rs`",
                "Run `cargo test -p ide-tui`",
            ]
        );

        let arrow_steps = InteractivePlan::extract_steps_from_text("Audit schema -> Add migration -> Verify rollback");
        assert_eq!(arrow_steps.len(), 3);

        let mut plan = InteractivePlan::from_steps("Upgrade Auth".into(), steps);
        assert_eq!(plan.progress_counts(), (0, 3));
        plan.selected = 1;
        plan.toggle_selected();
        assert_eq!(plan.steps[1].status, PlanStepStatus::Skipped);
        assert_eq!(plan.progress_counts(), (0, 2));

        // Move step #2 up to index #0
        plan.selected = 2;
        plan.move_selected(-2);
        assert_eq!(plan.steps[0].title, "Run `cargo test -p ide-tui`");
        assert_eq!(plan.next_runnable_index(), Some(0));

        plan.steps[0].status = PlanStepStatus::Completed;
        // Skips `[–]` Skipped step and advances straight to the remaining Pending step!
        let next_idx = plan.next_runnable_index().unwrap();
        assert_eq!(plan.steps[next_idx].title, "Inspect `src/auth.rs` token verifier");
        let exec_prompt = plan.build_step_execution_prompt(next_idx).unwrap();
        assert!(exec_prompt.contains("Execute Step 2 of 2"));
        assert!(exec_prompt.contains("- [✓] Run `cargo test -p ide-tui`"));
    }
}
