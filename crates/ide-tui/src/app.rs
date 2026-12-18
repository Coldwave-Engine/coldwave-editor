use std::collections::{BTreeMap, HashSet};

use crossterm::event::{KeyCode, KeyEvent, KeyEventKind, KeyModifiers};
use ide_agent::{
    AgentChange, AgentCommand, AgentConfigChoice, AgentConfigOption, AgentEntry, AgentEvent, AgentImage, AgentLimit,
    AgentModelCatalog, AgentPermissionOption, AgentProvider, AgentQuestion, AgentStatus, AgentSubagentStatus,
    AgentTask, ExternalSession, Isolation, McpScope, McpServer, McpTransport,
};
use unicode_segmentation::UnicodeSegmentation;

use crate::crew::CrewView;
use crate::routes::Route;
use crate::runtime::CrewCommand;
use crate::runtime::{RuntimeCommand, RuntimeEvent, catalog_problem};
use ide_web::crew_surface::CrewState;

const MAX_DRAFT_BYTES: usize = 64 * 1024;
static NEXT_RENDER_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

pub const COMMANDS: &[(&str, &str)] = &[
    ("route", "Choose local machine or Local Crew"),
    ("connect", "Sign in to the selected destination"),
    ("member", "Choose a Crew member for this account"),
    ("answer", "Open pending Crew approval or question card"),
    ("disconnect", "Disconnect this CLI from the selected destination"),
    ("acknowledge", "After checking the service, acknowledge an unknown send outcome"),
    ("refresh", "Check account, member or activity status"),
    ("overview", "See all execution routes and their connection state"),
    ("workflow", "Choose the advertised workflow, including Plan"),
    ("help", "Show keyboard shortcuts and commands"),
    ("details", "Expand or compact reasoning and tool output"),
    ("diff", "Inspect colored git diff for this workspace"),
    ("copy", "Copy the latest agent reply to clipboard"),
    ("theme", "Switch IDE theme (/theme [dark|light|harbor-night|solarized-dark|solarized-light|dark-hc|next])"),
    ("retry", "Retry agent discovery; Ctrl+R keeps your draft"),
    ("status", "Show backend availability and connection details"),
    ("usage", "Inspect segmented context window & token usage breakdown (Alt+U)"),
    ("agent", "Choose a local agent (Codex, Cursor, Claude, OpenCode, Copilot)"),
    ("mode", "Choose an agent-advertised mode"),
    ("model", "Choose an agent-advertised model"),
    ("reasoning", "Choose an agent-advertised reasoning level"),
    ("config", "All settings exposed by this agent"),
    ("new", "Start a new conversation (Ctrl+N)"),
    ("continue", "Reopen the most recent saved conversation"),
    ("sessions", "Open a saved conversation (Ctrl+S)"),
    ("import", "Import an external CLI session (Codex, Cursor, Claude, OpenCode)"),
    ("tree", "Open hierarchical Subagent & Multi-Agent Tree (Alt+A)"),
    ("subagents", "Inspect & drill into ACP/native subagent streams (Alt+A)"),
    ("worktree", "Toggle isolated Git worktree mode or prune clean worktrees (/worktree [on|off|clean])"),
    ("prune", "Reclaim orphaned & clean/merged agent worktrees (/prune [--force])"),
    ("changes", "Inspect task file changes, worktree apply & checkpoints (Alt+G)"),
    ("apply", "Copy isolated worktree changes into your local checkout (/apply [file])"),
    ("revert", "Revert uncommitted task file changes (/revert [file])"),
    ("checkpoint", "Rewind conversation turn(s) AND restore tracked files (/checkpoint [N])"),
    ("spawn", "Spawn a background agent in an isolated worktree (/spawn <agent> <prompt>)"),
    ("fanout", "Run Best-of-N agents in parallel worktrees (/fanout [a,b ::] <prompt>)"),
    ("team", "Orchestrate a multi-stage Lead-Worker DAG (/team [a,b] <goal | a :: b -> c>)"),
    ("mcp", "Inspect & toggle Workspace/User MCP servers for this session"),
    ("skills", "Browse & invoke .agents/skills and .claude/skills"),
    ("hooks", "Configure deterministic pre-submit & post-turn verify hooks"),
    ("symbols", "Search workspace AST symbols via Tree-Sitter (Alt+S)"),
    ("search", "Semantic & BM25 codebase search (/search <query> or @codebase)"),
    ("rules", "Inspect active AGENTS.md, CLAUDE.md & .cursor/rules/*.mdc"),
    ("memory", "View or save persistent workspace notes (/memory [add <note>|clear])"),
    ("init", "Bootstrap a smart project-tailored AGENTS.md"),
    ("onboard", "Launch the interactive 3-step setup wizard & multimodal tour"),
    ("doctor", "Check installed harnesses, git worktrees, sandbox & repo rules"),
    ("paste", "Paste screenshot, copied image, or Finder-copied file (Ctrl+V)"),
    ("split", "Toggle side-by-side multi-agent split view (Alt+\\, Alt+] focus)"),
    ("inbox", "Open global cross-session approval & question inbox (Alt+I)"),
    ("compare", "Compare parallel Best-of-N sessions side-by-side (Alt+C)"),
    ("review", "Run structured local diff code review (/review [focus])"),
    ("ci-fix", "Inspect failing GitHub Actions / GitLab CI & dispatch repair (/ci-fix)"),
    ("mr", "Push branch & create/update GitLab Merge Request via glab (/mr [--draft] [title])"),
    ("pr", "Push branch & open/update MR/PR via glab or gh (/pr [--draft] [title])"),
    ("issue", "Fetch GitLab/GitHub issue & comments into a worktree task (/issue <id|url>)"),
    ("review-mr", "Inspect open GitLab MR / GitHub PR diff & review threads (/review-mr [id])"),
    ("plan", "Create, review, skip/reorder, and execute checkpointed steps (/plan [<goal|a -> b>|pause|resume|clear])"),
    ("debug", "Run headless DAP / pdb breakpoint inspection (/debug [adapters|<prog> @file:line [expr]])"),
    ("bus", "Peer-to-peer subagent & teammate mailbox bus (/bus [<to> <msg>|clear])"),
    ("graph", "Interactive Agent Topology DAG & PageRank RepoMap (/graph [agents|repo|<file>])"),
    ("locks", "Semantic file-lease & cross-worktree conflict radar (/locks [claim <files>|release [owner]])"),
    ("watch", "Persistent background dev-server & log ring watcher (/watch [<cmd>|stop|clear|auto])"),
    ("critique", "Cross-model adversarial diff review gate before /apply (/critique [claude|codex|gemini])"),
    ("bento", "Toggle 3-pane Bento Studio: Pill Tabs + Agent + Git Dock + Live PTY (/bento [off|git|term|zoom])"),
    ("term", "Open or run an interactive app/shell in the Right Bento PTY Pane (/term [<cmd>|new|close])"),
    ("git", "Open or drive the Bottom-Left Live Git Worktree Dock (/git [stage|commit <msg>|stash|pop])"),
    ("themes", "Open the 6-theme Coldwave Desktop IDE color palette picker (/themes)"),
    ("budget", "Set per-session cost, turn & timeout guardrails (/budget [cost|turns|timeout|clear])"),
    ("export", "Export secret-redacted session replay & scorecard (/export [md|html] [path])"),
    ("secret", "Manage OS Keychain secrets for MCP & hooks (/secret [set <k> <v>|list|delete <k>])"),
    ("sandbox", "Toggle macOS Seatbelt / OS workspace sandbox (/sandbox [workspace|readonly|off])"),
    ("desktop", "Open or hand off this workspace session to Coldwave Desktop IDE"),
    ("detach", "Detach TUI while keeping background --serve workspace host running"),
    ("takeover", "Reclaim exclusive writer lease on this workspace"),
    ("fork", "Branch this conversation into an independent copy"),
    ("rewind", "Drop the latest turn(s) and restore your prompt (/rewind [N] [--code])"),
    ("handoff", "Carry a reviewed summary + @files to another agent"),
    ("unqueue", "Pop the latest queued follow-up back into composer"),
    ("palette", "Open the command palette (Ctrl+K)"),
    ("attach", "Attach the latest `!` shell command output into your draft"),
    ("edit", "Compose or edit your prompt in $VISUAL / $EDITOR (Ctrl+X)"),
    ("image", "Attach a clipboard screenshot or workspace image (/image [path|clear])"),
    ("preview", "Open high-res inline terminal preview for attached or session images (/preview [N])"),
    ("debug", "Run headless DAP debugger on a failing test or binary & inspect locals (/debug <target>)"),
    ("compact", "Summarize this conversation into a crisp recap banner"),
    ("sidebar", "Show, focus (↑↓/Enter), or hide the sessions rail (Ctrl+B)"),
    ("links", "Extract & open URLs and workspace files from this chat (Ctrl+L)"),
    ("find", "Search messages and tool output in this transcript (/find <text>)"),
    ("top", "Jump to the earliest message in this conversation (Alt+<)"),
    ("bottom", "Jump back to the live bottom of this conversation (Alt+>)"),
    ("cancel", "Stop the current turn"),
    ("steer", "Send guidance into the currently running local turn"),
    ("send", "Send literal text or an agent command"),
    ("quit", "Exit and stop this CLI's agents"),
];

pub const CONTEXT_TOKENS: &[(&str, &str)] = &[
    ("codebase", "Attach top BM25 + Tree-Sitter AST codebase chunks"),
    ("repomap", "Attach PageRank architectural RepoMap & dependency hubs"),
    ("logs", "Attach live ring-buffered `/watch <cmd>` dev-server & compiler logs"),
    ("git-status", "Attach `git status --short --branch` snapshot"),
    ("git-diff", "Attach uncommitted `git diff --stat` + patch excerpt"),
    ("recent-commits", "Attach latest 8 git commits (`git log --oneline`)"),
    ("branch", "Attach current git branch and workspace path"),
    ("tree", "Attach compact project directory & file tree"),
];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ProgramState {
    Idle,
    Working,
    BlockedPermission,
    BlockedQuestion,
    BlockedAuth,
    Done,
    Error,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct ProgramStatus {
    pub state: ProgramState,
    pub msg: Option<String>,
}

const MAX_UNDO_HISTORY: usize = 64;
const MAX_UNDO_TOTAL_BYTES: usize = 512 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
enum GraphemeClass {
    Whitespace,
    Word,
    Symbol,
}

fn grapheme_class(g: &str) -> GraphemeClass {
    if g.chars().all(char::is_whitespace) {
        GraphemeClass::Whitespace
    } else if g.chars().any(|c| c.is_alphanumeric() || c == '_') {
        GraphemeClass::Word
    } else {
        GraphemeClass::Symbol
    }
}

fn pop_grapheme(text: &mut String) {
    if let Some((idx, _)) = text.grapheme_indices(true).next_back() {
        text.truncate(idx);
    }
}

fn delete_word_in_string(text: &mut String) {
    let mut pos = text.len();
    let mut iter = text.grapheme_indices(true).rev().peekable();
    while let Some(&(i, g)) = iter.peek() {
        if g != "\n" && grapheme_class(g) == GraphemeClass::Whitespace {
            pos = i;
            iter.next();
        } else {
            break;
        }
    }
    if let Some(&(first_i, first_g)) = iter.peek() {
        if first_g == "\n" {
            if pos == text.len() {
                pos = first_i;
            }
        } else {
            let cls = grapheme_class(first_g);
            while let Some(&(i, g)) = iter.peek() {
                if g != "\n" && grapheme_class(g) == cls {
                    pos = i;
                    iter.next();
                } else {
                    break;
                }
            }
        }
    }
    text.truncate(pos);
}

#[derive(Default)]
pub struct Draft {
    pub text: String,
    pub cursor: usize,
    pub truncated: bool,
    undo_stack: Vec<(String, usize)>,
    redo_stack: Vec<(String, usize)>,
}

impl Draft {
    fn trim_history_budget(&mut self) {
        let mut total = self.undo_stack.iter().map(|(s, _)| s.len()).sum::<usize>()
            + self.redo_stack.iter().map(|(s, _)| s.len()).sum::<usize>();
        while total > MAX_UNDO_TOTAL_BYTES && (self.undo_stack.len() + self.redo_stack.len()) > 2 {
            if self.redo_stack.len() > 1 {
                let (removed, _) = self.redo_stack.remove(0);
                total = total.saturating_sub(removed.len());
            } else if self.undo_stack.len() > 1 {
                let (removed, _) = self.undo_stack.remove(0);
                total = total.saturating_sub(removed.len());
            } else {
                break;
            }
        }
    }

    fn record_undo(&mut self) {
        if self.undo_stack.last().is_some_and(|(prev, cur)| prev == &self.text && *cur == self.cursor) {
            return;
        }
        if self.undo_stack.len() >= MAX_UNDO_HISTORY {
            self.undo_stack.remove(0);
        }
        self.undo_stack.push((self.text.clone(), self.cursor));
        self.redo_stack.clear();
        self.trim_history_budget();
    }

    pub fn undo(&mut self) -> bool {
        let Some((prev_text, prev_cursor)) = self.undo_stack.pop() else {
            return false;
        };
        if self.redo_stack.len() >= MAX_UNDO_HISTORY {
            self.redo_stack.remove(0);
        }
        self.redo_stack.push((std::mem::replace(&mut self.text, prev_text), self.cursor));
        let mut cur = prev_cursor.min(self.text.len());
        while cur > 0 && !self.text.is_char_boundary(cur) {
            cur -= 1;
        }
        self.cursor = cur;
        self.truncated = false;
        self.trim_history_budget();
        true
    }

    pub fn redo(&mut self) -> bool {
        let Some((next_text, next_cursor)) = self.redo_stack.pop() else {
            return false;
        };
        if self.undo_stack.len() >= MAX_UNDO_HISTORY {
            self.undo_stack.remove(0);
        }
        self.undo_stack.push((std::mem::replace(&mut self.text, next_text), self.cursor));
        let mut cur = next_cursor.min(self.text.len());
        while cur > 0 && !self.text.is_char_boundary(cur) {
            cur -= 1;
        }
        self.cursor = cur;
        self.truncated = false;
        self.trim_history_budget();
        true
    }

    pub fn replace(&mut self, text: impl Into<String>) {
        let incoming = text.into();
        if incoming.is_empty() {
            self.undo_stack.clear();
            self.redo_stack.clear();
        } else if !self.text.is_empty() && self.text != incoming {
            self.record_undo();
        }
        self.text.clear();
        self.cursor = 0;
        self.insert_raw(&incoming);
    }

    pub fn insert(&mut self, text: &str) {
        if text.is_empty() {
            return;
        }
        let multi = text.graphemes(true).nth(1).is_some();
        let at_word_start = self.text.is_empty()
            || self.cursor == 0
            || self.text[..self.cursor]
                .graphemes(true)
                .next_back()
                .is_some_and(|g| grapheme_class(g) != GraphemeClass::Word);
        if multi || at_word_start {
            self.record_undo();
        } else {
            self.redo_stack.clear();
        }
        self.insert_raw(text);
    }

    fn insert_raw(&mut self, text: &str) {
        let clean: String = text.chars().filter(|c| !c.is_control() || *c == '\n' || *c == '\t').collect();
        let remaining = MAX_DRAFT_BYTES.saturating_sub(self.text.len());
        let end = clean
            .grapheme_indices(true)
            .map(|(offset, grapheme)| offset + grapheme.len())
            .take_while(|end| *end <= remaining)
            .last()
            .unwrap_or(0);
        self.truncated = end < clean.len();
        self.text.insert_str(self.cursor, &clean[..end]);
        self.cursor += end;
    }

    fn left(&mut self) {
        self.cursor = self.text[..self.cursor].grapheme_indices(true).next_back().map_or(0, |(i, _)| i);
    }

    fn right(&mut self) {
        if let Some(next) = self.text[self.cursor..].graphemes(true).next() {
            self.cursor += next.len();
        }
    }

    fn backspace(&mut self) {
        if self.cursor == 0 {
            return;
        }
        self.record_undo();
        let end = self.cursor;
        self.left();
        self.text.drain(self.cursor..end);
    }

    fn delete(&mut self) {
        if self.cursor >= self.text.len() {
            return;
        }
        self.record_undo();
        let start = self.cursor;
        self.right();
        self.text.drain(start..self.cursor);
        self.cursor = start;
    }

    fn home(&mut self) {
        self.cursor = self.text[..self.cursor].rfind('\n').map_or(0, |i| i + 1);
    }

    fn end(&mut self) {
        self.cursor += self.text[self.cursor..].find('\n').unwrap_or(self.text.len() - self.cursor);
    }

    fn word_left(&mut self) {
        let mut pos = self.cursor;
        let before = &self.text[..pos];
        let mut iter = before.grapheme_indices(true).rev().peekable();
        while let Some(&(i, g)) = iter.peek() {
            if g != "\n" && grapheme_class(g) == GraphemeClass::Whitespace {
                pos = i;
                iter.next();
            } else {
                break;
            }
        }
        if let Some(&(first_i, first_g)) = iter.peek() {
            if first_g == "\n" {
                if pos == self.cursor {
                    pos = first_i;
                }
            } else {
                let target_class = grapheme_class(first_g);
                while let Some(&(i, g)) = iter.peek() {
                    if g != "\n" && grapheme_class(g) == target_class {
                        pos = i;
                        iter.next();
                    } else {
                        break;
                    }
                }
            }
        }
        self.cursor = pos;
    }

    fn word_right(&mut self) {
        let origin = self.cursor;
        let mut pos = origin;
        let after = &self.text[origin..];
        let mut iter = after.grapheme_indices(true).peekable();
        while let Some(&(i, g)) = iter.peek() {
            if g != "\n" && grapheme_class(g) == GraphemeClass::Whitespace {
                pos = origin + i + g.len();
                iter.next();
            } else {
                break;
            }
        }
        if let Some(&(first_i, first_g)) = iter.peek() {
            if first_g == "\n" {
                if pos == origin {
                    pos = origin + first_i + first_g.len();
                }
            } else {
                let target_class = grapheme_class(first_g);
                while let Some(&(i, g)) = iter.peek() {
                    if g != "\n" && grapheme_class(g) == target_class {
                        pos = origin + i + g.len();
                        iter.next();
                    } else {
                        break;
                    }
                }
            }
        }
        self.cursor = pos;
    }

    fn delete_word(&mut self) {
        if self.cursor == 0 {
            return;
        }
        self.record_undo();
        let end = self.cursor;
        self.word_left();
        self.text.drain(self.cursor..end);
    }

    fn delete_word_forward(&mut self) {
        if self.cursor >= self.text.len() {
            return;
        }
        self.record_undo();
        let start = self.cursor;
        self.word_right();
        self.text.drain(start..self.cursor);
        self.cursor = start;
    }

    /// macOS `Command+Delete` (`Cmd+Backspace` / Unix `Ctrl+U`): deletes from cursor to start of
    /// current line, or joins with the previous line when already at column 0 of line 2+.
    fn kill_to_start(&mut self) {
        if self.cursor == 0 {
            return;
        }
        self.record_undo();
        let line_start = self.text[..self.cursor].rfind('\n').map_or(0, |i| i + 1);
        if line_start < self.cursor {
            self.text.drain(line_start..self.cursor);
            self.cursor = line_start;
        } else {
            let end = self.cursor;
            self.left();
            self.text.drain(self.cursor..end);
        }
    }

    fn kill_to_end(&mut self) {
        if self.cursor >= self.text.len() {
            return;
        }
        self.record_undo();
        let end = self.cursor + self.text[self.cursor..].find('\n').unwrap_or(self.text.len() - self.cursor);
        if end > self.cursor {
            self.text.drain(self.cursor..end);
        } else {
            let start = self.cursor;
            self.right();
            self.text.drain(start..self.cursor);
            self.cursor = start;
        }
    }
}

#[derive(Clone, PartialEq, Eq)]
pub enum PickerAction {
    Route(Route),
    CrewMember(String),
    Provider(String),
    HandoffProvider(String),
    Session(String),
    ExternalSession { provider: String, session_id: String },
    Command(String),
    Config(String),
    Value { option: String, value: String },
    OpenLink(String),
    WorkspaceRef { rel_path: String, line: Option<u32> },
    ToggleMcpServer(String),
    InsertSkill(String),
    HookAction(String),
    Theme(ThemeMode),
}

pub struct PickerItem {
    pub label: String,
    pub detail: String,
    pub action: PickerAction,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PickerKind {
    Static,
    LocalSessions,
    ExternalSessions,
    Providers,
    McpServers,
    Symbols,
    Codebase,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TreeStatusKind {
    Running,
    NeedsInput,
    Done,
    Failed,
    Muted,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TreeRowTarget {
    RootTask(String),
    Subagent { path: Vec<String>, cancellable: bool },
    Background { id: String },
    SiblingTask(String),
}

#[derive(Clone, Debug)]
pub struct SubagentTreeRow {
    pub prefix: String,
    pub status_glyph: &'static str,
    pub status_kind: TreeStatusKind,
    pub title: String,
    pub meta: String,
    pub detail: Option<String>,
    pub active: bool,
    pub target: TreeRowTarget,
}

pub struct SubagentTreeModal {
    pub selected: usize,
}

pub struct ChangesModal {
    pub selected: usize,
}

#[derive(Clone, Debug)]
pub enum InboxPayload {
    Permission { id: u32, title: String, command: Option<String>, options: Vec<AgentPermissionOption> },
    Question { title: String },
}

#[derive(Clone, Debug)]
pub struct InboxItem {
    pub task_id: String,
    pub provider: String,
    pub task_title: String,
    pub branch: Option<String>,
    pub payload: InboxPayload,
}

pub struct InboxModal {
    pub selected: usize,
}

pub struct CompareModal {
    pub selected: usize,
    pub cards: Vec<crate::runtime::SessionScorecard>,
    pub loading: bool,
}

pub struct Picker {
    kind: PickerKind,
    pub title: String,
    pub items: Vec<PickerItem>,
    pub selected: usize,
    pub filter: String,
}

impl Picker {
    fn replace_items(&mut self, items: Vec<PickerItem>) {
        let selected = self.visible().get(self.selected).map(|item| item.action.clone());
        self.items = items;
        let visible = self.visible();
        self.selected = selected
            .and_then(|action| visible.iter().position(|item| item.action == action))
            .unwrap_or_else(|| self.selected.min(visible.len().saturating_sub(1)));
    }
    pub fn visible(&self) -> Vec<&PickerItem> {
        if matches!(self.kind, PickerKind::Symbols | PickerKind::Codebase) {
            return self.items.iter().collect();
        }
        let query = self.filter.to_lowercase();
        if query.is_empty() {
            return self.items.iter().collect();
        }
        self.items
            .iter()
            .filter(|item| item.label.to_lowercase().contains(&query) || item.detail.to_lowercase().contains(&query))
            .collect()
    }
}

pub struct Permission {
    pub task: String,
    pub id: u32,
    pub title: String,
    pub command: Option<String>,
    pub options: Vec<AgentPermissionOption>,
    pub unsupported_form: bool,
    pub selected: Option<usize>,
    pub sending: bool,
    pub page: usize,
}

pub struct DiffViewer {
    pub text: String,
    pub scroll: usize,
    pub hunks: Vec<crate::intel::DiffHunk>,
    pub selected_hunk: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GraphModalTab {
    Agents,
    Repo,
}

#[derive(Clone, Debug)]
pub struct GraphModalState {
    pub tab: GraphModalTab,
    pub selected: usize,
    pub repo_graph: Option<crate::collab::RepoGraphReport>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CollabModalKind {
    Bus,
    Locks,
    Watch,
}

#[derive(Clone, Debug)]
pub struct ActiveCritiqueState {
    pub critic_task_id: String,
    pub target_task_id: Option<String>,
    pub author_provider: String,
    pub critic_provider: String,
    pub cross_model: bool,
    pub diff_text: String,
}

#[derive(Clone, Debug)]
pub struct AgentTopologyRow {
    pub id: String,
    pub label: String,
    pub provider: String,
    pub status: String,
    pub depth: u8,
    pub is_subagent_of: Option<String>,
    pub unread_bus: usize,
    pub sent_bus: usize,
    pub active_tool: Option<String>,
}

impl DiffViewer {
    pub fn new(text: String) -> Self {
        let hunks = crate::intel::parse_unified_diff_hunks(&text);
        Self { text, scroll: 0, hunks, selected_hunk: 0 }
    }
}

#[derive(Clone, Debug)]
pub struct ShellRun {
    pub id: u64,
    pub route: Route,
    pub command: String,
    pub output: String,
    pub running: bool,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
    pub timed_out: bool,
}

#[derive(Clone, Debug)]
pub struct SidebarTarget {
    pub shortcut: usize,
    pub route: Route,
    pub badge: &'static str,
    pub title: String,
    pub active: bool,
    pub running: bool,
    pub action: SidebarAction,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SidebarAction {
    LocalTask(String),
    CrewMember(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum QuestionOrigin {
    Local { task: String },
    Crew { account: String, member: String, can_dismiss: bool },
}

pub struct QuestionPrompt {
    pub origin: QuestionOrigin,
    pub id: String,
    pub title: String,
    pub questions: Vec<AgentQuestion>,
    pub allow_custom: bool,
    pub custom_text: String,
    pub typing_custom: bool,
    pub current: usize,
    pub selected: usize,
    pub answers: BTreeMap<String, Vec<String>>,
    pub sending: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum ThemeMode {
    #[default]
    Dark,
    Light,
    HighContrast,
    HarborNight,
    SolarizedDark,
    SolarizedLight,
}

impl ThemeMode {
    pub const ALL: &[Self] =
        &[Self::Dark, Self::HarborNight, Self::SolarizedDark, Self::HighContrast, Self::Light, Self::SolarizedLight];

    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "dark" | "islands-dark" | "islands" => Some(Self::Dark),
            "light" | "islands-light" => Some(Self::Light),
            "dark-hc" | "high-contrast" | "hc" => Some(Self::HighContrast),
            "harbor-night" | "harbor" | "harbor_night" => Some(Self::HarborNight),
            "solarized-dark" | "solarized" | "solarized_dark" => Some(Self::SolarizedDark),
            "solarized-light" | "solarized_light" => Some(Self::SolarizedLight),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Dark => "dark",
            Self::Light => "light",
            Self::HighContrast => "dark-hc",
            Self::HarborNight => "harbor-night",
            Self::SolarizedDark => "solarized-dark",
            Self::SolarizedLight => "solarized-light",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Dark => "Coldwave Dusk",
            Self::Light => "Coldwave Dawn",
            Self::HighContrast => "High Contrast",
            Self::HarborNight => "Harbor Night",
            Self::SolarizedDark => "Solarized Dark",
            Self::SolarizedLight => "Solarized Light",
        }
    }

    pub fn is_light(self) -> bool {
        matches!(self, Self::Light | Self::SolarizedLight)
    }

    pub fn id(self) -> u8 {
        match self {
            Self::Dark => 0,
            Self::Light => 1,
            Self::HighContrast => 2,
            Self::HarborNight => 3,
            Self::SolarizedDark => 4,
            Self::SolarizedLight => 5,
        }
    }

    pub fn toggled(self) -> Self {
        match self {
            Self::Dark => Self::Light,
            Self::Light => Self::Dark,
            Self::SolarizedDark => Self::SolarizedLight,
            Self::SolarizedLight => Self::SolarizedDark,
            Self::HighContrast | Self::HarborNight => Self::Dark,
        }
    }

    pub fn next_in_cycle(self) -> Self {
        let pos = Self::ALL.iter().position(|t| *t == self).unwrap_or(0);
        Self::ALL[(pos + 1) % Self::ALL.len()]
    }

    pub fn detect_default() -> Self {
        if let Ok(env) = std::env::var("COLDWAVE_THEME")
            && let Some(mode) = Self::parse(&env)
        {
            return mode;
        }
        if let Ok(fgbg) = std::env::var("COLORFGBG")
            && let Some(bg) = fgbg.rsplit(';').next().and_then(|v| v.parse::<u8>().ok())
            && matches!(bg, 7 | 15)
        {
            return Self::Light;
        }
        Self::Dark
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CrewLiveProgress {
    pub headline: String,
    pub steps: Vec<(String, String, bool)>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StartupSession {
    Latest,
    Picker,
    Match(String),
}

pub struct App {
    pub render_id: u64,
    pub transcript_revision: u64,
    pub theme: ThemeMode,
    pub show_activity: bool,
    activity_hint: Option<(Route, &'static str)>,
    activity_phase: Option<(String, bool)>,
    activity_started: Option<std::time::Instant>,
    activity_tick: Option<std::time::Instant>,
    activity_frame: usize,
    pub activity_seconds: u64,
    pub project: String,
    pub git_branch: Option<String>,
    pub git_worktree: bool,
    pub route: Route,
    pub route_drafts: BTreeMap<Route, String>,
    pub show_overview: bool,
    pub crew_drafts: BTreeMap<String, String>,
    pub crew_draft_scope: Option<String>,
    pub crew_selected_member: Option<String>,
    pub crew_dismissed_asks: HashSet<String>,
    pub crew_view: CrewView,
    pub crew_busy: bool,
    pub crew_observe: bool,
    pub providers: Vec<AgentProvider>,
    pub tasks: BTreeMap<String, AgentTask>,
    pub selected: Option<String>,
    pub provider: String,
    pub catalogs: BTreeMap<String, AgentModelCatalog>,
    pub provider_limits: BTreeMap<String, Vec<AgentLimit>>,
    pub external_sessions: Vec<ExternalSession>,
    pub choices: Vec<AgentConfigChoice>,
    pub histories: BTreeMap<String, Vec<AgentEntry>>,
    pub subagent_histories: BTreeMap<(String, String), Vec<AgentEntry>>,
    pub draft: Draft,
    pub picker: Option<Picker>,
    pub permission: Option<Permission>,
    pub question_prompt: Option<QuestionPrompt>,
    pub diff_viewer: Option<DiffViewer>,
    pub notice: String,
    pub show_help: bool,
    pub show_status: bool,
    pub show_usage: bool,
    pub status_scroll: usize,
    pub scroll: usize,
    /// When true, new transcript output keeps the view pinned to the latest lines.
    pub follow_transcript: bool,
    pub completion: usize,
    popup_dismissed: bool,
    pub expanded_runs: HashSet<usize>,
    pub focused_run: Option<usize>,
    project_files: Vec<String>,
    files_indexed: bool,
    canon_project_root: Option<std::path::PathBuf>,
    draft_mentions_cache: std::cell::RefCell<Option<(String, Vec<String>)>>,
    prompt_history: Vec<String>,
    history_cursor: Option<usize>,
    pub should_quit: bool,
    pub submitting: bool,
    pub pending_submit: Option<(Route, String)>,
    pub draft_images: Vec<AgentImage>,
    pending_submit_images: Vec<AgentImage>,
    pending_drop_images: usize,
    pub request_external_editor: bool,
    pub shell_runs: Vec<ShellRun>,
    next_shell_id: u64,
    pub session_recap: Option<String>,
    pub show_sidebar: bool,
    pub sidebar_focused: bool,
    pub sidebar_selected: usize,
    pub find_query: Option<String>,
    pub find_editing: bool,
    pub crew_polling: bool,
    pub startup_session: Option<StartupSession>,
    pub saved_local_session: Option<String>,
    pub terminal_completion: Option<(ProgramState, Option<String>)>,
    pub subagent_path: Vec<String>,
    pub subagent_tree: Option<SubagentTreeModal>,
    pub changes_modal: Option<ChangesModal>,
    pub inbox_modal: Option<InboxModal>,
    pub compare_modal: Option<CompareModal>,
    pub split_panes: Vec<String>,
    pub writer_lease_holder: Option<String>,
    pub reclaim_writer_lease: bool,
    pub pending_ipc_submits: Vec<(String, Vec<std::path::PathBuf>)>,
    pub task_changes: Vec<AgentChange>,
    pub task_uncommitted_count: usize,
    pub task_commit_count: usize,
    pub new_task_isolation: Isolation,
    pub mcp_servers: Vec<McpServer>,
    pub skills: Vec<crate::harness::SkillSpec>,
    pub provider_commands: BTreeMap<String, Vec<AgentCommand>>,
    pub hooks: crate::harness::HooksConfig,
    pub state_dir: Option<std::path::PathBuf>,
    hook_retries: BTreeMap<String, u8>,
    pub budget: crate::workflow::SessionBudget,
    pub session_started_at: std::time::Instant,
    pub budget_paused_tasks: HashSet<String>,
    pub sandbox_mode: crate::workflow::SandboxMode,
    pub team_plan: Option<crate::workflow::TeamPlan>,
    pending_team_node_ids: Vec<String>,
    pub interactive_plan: Option<crate::workflow::InteractivePlan>,
    pub show_plan_modal: bool,
    pub graph_modal: Option<GraphModalState>,
    pub collab_modal: Option<CollabModalKind>,
    pub bus_messages: Vec<crate::collab::PeerBusMessage>,
    pub conflict_radar: crate::collab::ConflictRadarSnapshot,
    pub dev_watch: crate::collab::DevWatchSnapshot,
    pub watch_auto_nudge: bool,
    watch_nudges_sent: u8,
    last_watch_nudge_at: Option<std::time::Instant>,
    pub active_critique: Option<ActiveCritiqueState>,
    pub critique_report: Option<crate::collab::CritiqueReport>,
    pub bento: crate::bento::BentoWorkspace,
    pub git_commit_input: Option<String>,
    pub image_preview_idx: Option<usize>,
    pub attached_host: bool,
    pub terminal_slot: usize,
    pub request_desktop_handoff: bool,
    pub onboarding: Option<crate::onboard::OnboardingWizard>,
    pub doctor_report: Option<crate::onboard::DoctorReport>,
    pub show_doctor: bool,
    pub pending_auto_onboard: bool,
    pub force_onboard: bool,
    pub prefs_root: Option<std::path::PathBuf>,
    pub draft_files: Vec<crate::onboard::ExternalFileAttachment>,
    pending_submit_files: Vec<crate::onboard::ExternalFileAttachment>,
    cancel_on_submitted: bool,
    loading: BTreeMap<String, Vec<AgentEvent>>,
    pending_entry_refresh: HashSet<String>,
}

impl App {
    pub fn new(project: String) -> Self {
        let project_path = std::path::Path::new(&project);
        let git_branch = detect_git_branch(project_path);
        let git_worktree = project_path.join(".git").is_file();
        let canon_project_root = dunce::canonicalize(project_path).ok();
        let home_dir =
            std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(std::path::PathBuf::from);
        let skills = crate::harness::discover_skills(project_path, home_dir.as_deref());
        let hooks = crate::harness::load_hooks(project_path, project_path, None);
        Self {
            render_id: NEXT_RENDER_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            transcript_revision: 0,
            theme: ThemeMode::Dark,
            show_activity: false,
            activity_hint: None,
            activity_phase: None,
            activity_started: None,
            activity_tick: None,
            activity_frame: 0,
            activity_seconds: 0,
            project,
            git_branch,
            git_worktree,
            route: Route::ThisComputer,
            route_drafts: BTreeMap::new(),
            show_overview: false,
            crew_drafts: BTreeMap::new(),
            crew_draft_scope: None,
            crew_selected_member: None,
            crew_dismissed_asks: HashSet::new(),
            crew_view: CrewView::default(),
            crew_busy: false,
            crew_observe: false,
            providers: Vec::new(),
            tasks: BTreeMap::new(),
            selected: None,
            provider: "codex".into(),
            catalogs: BTreeMap::new(),
            provider_limits: BTreeMap::new(),
            external_sessions: Vec::new(),
            choices: Vec::new(),
            histories: BTreeMap::new(),
            subagent_histories: BTreeMap::new(),
            draft: Draft::default(),
            picker: None,
            permission: None,
            question_prompt: None,
            diff_viewer: None,
            notice: "Choose an agent with /agent. Everything runs on this computer.".into(),
            show_help: false,
            show_status: false,
            show_usage: false,
            status_scroll: 0,
            scroll: 0,
            follow_transcript: true,
            completion: 0,
            popup_dismissed: false,
            expanded_runs: HashSet::new(),
            focused_run: None,
            project_files: Vec::new(),
            files_indexed: false,
            canon_project_root,
            draft_mentions_cache: std::cell::RefCell::new(None),
            prompt_history: Vec::new(),
            history_cursor: None,
            should_quit: false,
            submitting: false,
            pending_submit: None,
            draft_images: Vec::new(),
            pending_submit_images: Vec::new(),
            pending_drop_images: 0,
            request_external_editor: false,
            shell_runs: Vec::new(),
            next_shell_id: 1,
            session_recap: None,
            show_sidebar: true,
            sidebar_focused: false,
            sidebar_selected: 0,
            find_query: None,
            find_editing: false,
            crew_polling: false,
            startup_session: None,
            saved_local_session: None,
            terminal_completion: None,
            subagent_path: Vec::new(),
            subagent_tree: None,
            changes_modal: None,
            inbox_modal: None,
            compare_modal: None,
            split_panes: Vec::new(),
            writer_lease_holder: None,
            reclaim_writer_lease: false,
            pending_ipc_submits: Vec::new(),
            task_changes: Vec::new(),
            task_uncommitted_count: 0,
            task_commit_count: 0,
            new_task_isolation: Isolation::Local,
            mcp_servers: Vec::new(),
            skills,
            provider_commands: BTreeMap::new(),
            hooks,
            state_dir: None,
            hook_retries: BTreeMap::new(),
            budget: crate::workflow::SessionBudget::default(),
            session_started_at: std::time::Instant::now(),
            budget_paused_tasks: HashSet::new(),
            sandbox_mode: crate::workflow::SandboxMode::Off,
            team_plan: None,
            pending_team_node_ids: Vec::new(),
            interactive_plan: None,
            show_plan_modal: false,
            graph_modal: None,
            collab_modal: None,
            bus_messages: Vec::new(),
            conflict_radar: crate::collab::ConflictRadarSnapshot::default(),
            dev_watch: crate::collab::DevWatchSnapshot::default(),
            watch_auto_nudge: false,
            watch_nudges_sent: 0,
            last_watch_nudge_at: None,
            active_critique: None,
            critique_report: None,
            bento: crate::bento::BentoWorkspace::new(),
            git_commit_input: None,
            image_preview_idx: None,
            attached_host: false,
            terminal_slot: 0,
            request_desktop_handoff: false,
            onboarding: None,
            doctor_report: None,
            show_doctor: false,
            pending_auto_onboard: false,
            force_onboard: false,
            prefs_root: None,
            draft_files: Vec::new(),
            pending_submit_files: Vec::new(),
            cancel_on_submitted: false,
            loading: BTreeMap::new(),
            pending_entry_refresh: HashSet::new(),
        }
    }

    pub fn configure_state_dir(&mut self, state_dir: std::path::PathBuf, cli_verify: Option<&str>) {
        self.hooks = crate::harness::load_hooks(std::path::Path::new(&self.project), &state_dir, cli_verify);
        self.state_dir = Some(state_dir);
    }

    fn request_entry_refresh(&mut self, task: &str, effects: &mut Vec<RuntimeCommand>) {
        if self.pending_entry_refresh.insert(task.to_owned()) {
            effects.push(RuntimeCommand::RefreshEntries(task.to_owned()));
        }
    }

    pub fn note_command(&mut self, command: &RuntimeCommand) {
        let label = match command {
            RuntimeCommand::Crew(command) => Some((
                Route::LocalCrew,
                match command {
                    CrewCommand::Connect => "Connecting",
                    CrewCommand::Submit { .. } => "Submitting",
                    CrewCommand::AnswerAsk { .. } => "Sending answer",
                    CrewCommand::Select(_) => "Selecting member",
                    CrewCommand::Disconnect => "Disconnecting",
                    CrewCommand::Discover => "Loading members",
                    CrewCommand::Poll => "Checking activity",
                    CrewCommand::Acknowledge(_) => "Saving acknowledgement",
                },
            )),
            _ => None,
        };
        if label.is_some() {
            self.activity_hint = label;
        }
    }
    pub fn activity(&self) -> Option<(String, bool)> {
        let phase = match self.route {
            Route::ThisComputer => {
                if self.permission.as_ref().is_some_and(|permission| !permission.sending) {
                    return Some(("Awaiting approval".into(), false));
                }
                if self.submitting {
                    "Starting agent"
                } else if let Some(task) = self.task() {
                    match task.status {
                        AgentStatus::NeedsInput => return Some(("Awaiting approval".into(), false)),
                        AgentStatus::Starting => "Starting agent",
                        AgentStatus::Running if task.retry.is_some() => "Reconnecting",
                        AgentStatus::Running => {
                            if let Some(live) = self.entries().iter().rev().find_map(|entry| match entry {
                                AgentEntry::Tool {
                                    title,
                                    kind,
                                    status: ide_agent::AgentToolStatus::Running | ide_agent::AgentToolStatus::Pending,
                                    ..
                                } => {
                                    let label = if title.trim().is_empty() { kind.as_str() } else { title.as_str() };
                                    let short: String = label.chars().take(36).collect();
                                    Some(format!("Running {short}"))
                                }
                                AgentEntry::Subagent {
                                    status: ide_agent::AgentSubagentStatus::Running,
                                    activity,
                                    title,
                                    ..
                                } => {
                                    let label = activity.as_deref().or(title.as_deref()).unwrap_or("Subagent");
                                    let short: String = label.chars().take(36).collect();
                                    Some(format!("Subagent: {short}"))
                                }
                                _ => None,
                            }) {
                                return Some((live, true));
                            }
                            match self.entries().last() {
                                Some(AgentEntry::Thought { .. }) => "Thinking",
                                Some(AgentEntry::Agent { .. }) => "Streaming",
                                _ => "Working",
                            }
                        }
                        _ => return None,
                    }
                } else if self.discovery_status() == "Loading" {
                    "Discovering"
                } else {
                    return None;
                }
            }
            Route::LocalCrew => {
                if self.crew_view.asks.iter().any(|ask| ask.chosen.is_none() && (ask.can_answer || ask.can_dismiss)) {
                    return Some(("Awaiting approval".into(), false));
                }
                if self.crew_busy {
                    self.activity_hint
                        .filter(|(route, _)| *route == self.route)
                        .map_or("Checking activity", |(_, label)| label)
                } else if self.crew_observe && self.crew_view.status.state == CrewState::Loading {
                    "Restoring Crew session"
                } else if self.crew_observe && self.crew_view.status.state == CrewState::SigningIn {
                    "Signing in"
                } else {
                    let progress = self.crew_live_progress()?;
                    return Some((progress.headline, true));
                }
            }
        };
        Some((phase.into(), true))
    }
    pub fn tick_activity(&mut self, now: std::time::Instant) -> bool {
        let phase = self.activity();
        if phase != self.activity_phase {
            self.activity_phase = phase;
            self.activity_started = self.activity_phase.as_ref().filter(|(_, animated)| *animated).map(|_| now);
            self.activity_tick = Some(now);
            self.activity_frame = 0;
            self.activity_seconds = 0;
            return true;
        }
        let tick_ms = if self.busy() { 80 } else { 100 };
        if let Some(started) = self.activity_started
            && self
                .activity_tick
                .is_none_or(|last| now.saturating_duration_since(last) >= std::time::Duration::from_millis(tick_ms))
        {
            self.activity_tick = Some(now);
            self.activity_frame = (self.activity_frame + 1) % 8;
            self.activity_seconds = now.saturating_duration_since(started).as_secs();
            return true;
        }
        false
    }
    pub fn spinner_frame(&self) -> &'static str {
        const FRAMES: [&str; 8] = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧"];
        FRAMES[self.activity_frame % FRAMES.len()]
    }

    pub fn activity_indicator(&self) -> Option<String> {
        let (label, animated) = self.activity()?;
        Some(if animated {
            format!("{} {label} · {}s", self.spinner_frame(), self.activity_seconds)
        } else {
            format!("◇ {label}")
        })
    }

    pub fn program_status(&self) -> ProgramStatus {
        if let Some(perm) = self.permission.as_ref().filter(|p| !p.sending) {
            return ProgramStatus { state: ProgramState::BlockedPermission, msg: Some(perm.title.clone()) };
        }
        if let Some(prompt) = self.question_prompt.as_ref() {
            let msg = prompt.questions.get(prompt.current).map(|q| q.question.clone());
            return ProgramStatus { state: ProgramState::BlockedQuestion, msg };
        }
        if self.route == Route::LocalCrew
            && let Some(ask) =
                self.crew_view.asks.iter().find(|ask| ask.chosen.is_none() && (ask.can_answer || ask.can_dismiss))
        {
            return ProgramStatus {
                state: ProgramState::BlockedPermission,
                msg: Some(if ask.title.is_empty() { ask.text.clone() } else { ask.title.clone() }),
            };
        }
        if self.route == Route::LocalCrew && self.crew_view.status.state == CrewState::SigningIn {
            return ProgramStatus {
                state: ProgramState::BlockedAuth,
                msg: Some("Waiting for Crew browser sign-in".into()),
            };
        }
        if let Some(run) = self.shell_runs.iter().rev().find(|r| r.running) {
            return ProgramStatus { state: ProgramState::Working, msg: Some(format!("! {}", run.command)) };
        }
        if let Some((label, animated)) = self.activity() {
            if !animated && label == "Needs input" {
                return ProgramStatus { state: ProgramState::BlockedQuestion, msg: Some(label) };
            }
            if !animated && label == "Awaiting approval" {
                return ProgramStatus { state: ProgramState::BlockedPermission, msg: Some(label) };
            }
            if label != "Discovering" {
                return ProgramStatus { state: ProgramState::Working, msg: Some(label) };
            }
        }
        if let Some((state, msg)) = &self.terminal_completion {
            return ProgramStatus { state: *state, msg: msg.clone() };
        }
        ProgramStatus { state: ProgramState::Idle, msg: None }
    }

    pub fn discovery_status(&self) -> &'static str {
        match self.catalogs.get(&self.provider) {
            Some(catalog) if catalog.refreshing => "Loading",
            Some(catalog) if catalog_problem(catalog).is_some() => "Unavailable",
            Some(_) => "Ready",
            None => "Loading",
        }
    }

    fn apply_crew_view(&mut self, view: CrewView) {
        let scope = view.status.account.as_ref().zip(view.selected.as_ref()).map(|(account, member)| {
            blake3::hash(serde_json::to_string(&(account, &member.id)).expect("string tuple").as_bytes())
                .to_hex()
                .to_string()
        });
        if scope != self.crew_draft_scope {
            self.picker = None;
            let draft = if self.route == Route::LocalCrew {
                self.draft.text.clone()
            } else {
                self.route_drafts.get(&Route::LocalCrew).cloned().unwrap_or_default()
            };
            let key = self.crew_draft_scope.clone().unwrap_or_default();
            if draft.is_empty() {
                self.crew_drafts.remove(&key);
            } else {
                self.crew_drafts.insert(key, draft);
            }
            let restored = self.crew_drafts.get(scope.as_deref().unwrap_or("")).cloned().unwrap_or_default();
            if self.route == Route::LocalCrew {
                self.draft.replace(restored);
            } else {
                self.route_drafts.insert(Route::LocalCrew, restored);
            }
            self.crew_draft_scope = scope;
        }
        if let Some(selected) = &view.selected {
            self.crew_selected_member = Some(selected.id.clone());
        } else if view.status.state != CrewState::Ready
            || (!view.members.is_empty()
                && self
                    .crew_selected_member
                    .as_ref()
                    .is_some_and(|saved| !view.members.iter().any(|m| &m.id == saved && m.can_message && !m.archived)))
        {
            self.crew_selected_member = None;
        }
        let open_ids: HashSet<String> = view.asks.iter().filter(|a| a.chosen.is_none()).map(|a| a.id.clone()).collect();
        self.crew_dismissed_asks.retain(|id| open_ids.contains(id));
        self.crew_view = view;
    }

    pub fn poll_crew(&mut self) -> Vec<RuntimeCommand> {
        if self.route != Route::LocalCrew || self.crew_busy || self.crew_polling {
            return Vec::new();
        }
        self.crew_polling = true;
        vec![RuntimeCommand::Crew(CrewCommand::Poll)]
    }

    fn retry(&mut self) -> Vec<RuntimeCommand> {
        if self.busy() {
            return Vec::new();
        }
        match self.route {
            Route::ThisComputer => vec![RuntimeCommand::Retry(self.provider.clone())],
            Route::LocalCrew => {
                self.crew_observe = true;
                self.poll_crew()
            }
        }
    }

    pub fn set_initial_provider(&mut self, provider: &str) {
        self.provider = provider.into();
    }

    pub fn background_active_count(&self) -> usize {
        self.tasks
            .values()
            .filter(|task| {
                supported_provider(&task.provider)
                    && self.selected.as_deref() != Some(task.id.as_str())
                    && matches!(task.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput)
            })
            .count()
    }

    pub fn provider_display_name(&self, id: &str) -> String {
        self.providers
            .iter()
            .find(|p| p.id == id)
            .map_or_else(|| crate::harness::provider_display_name(id).to_owned(), |p| p.name.clone())
    }

    pub fn display_task_title(&self, task: &AgentTask) -> String {
        let raw_title = task.title.trim();
        let looks_like_injected_rule = raw_title.starts_with("<rule")
            || raw_title.starts_with("<workspace_")
            || raw_title.eq_ignore_ascii_case("OpenIDEA — contributor guide")
            || raw_title.eq_ignore_ascii_case("# OpenIDEA — contributor guide")
            || raw_title.eq_ignore_ascii_case("OpenIDEA Contributor Guide");
        if looks_like_injected_rule
            && let Some(entries) = self.histories.get(&task.id)
            && let Some(first_user) = entries.iter().find_map(|e| match e {
                AgentEntry::User { text, .. } => Some(text.as_str()),
                _ => None,
            })
        {
            let (clean, _) = crate::ui::strip_injected_prompt_blocks(first_user);
            if let Some(line) = clean.lines().map(str::trim).find(|l| !l.is_empty()) {
                return line.chars().take(60).collect();
            }
        }
        if raw_title.starts_with("<rule") {
            return "Conversation".into();
        }
        task.title.clone()
    }

    pub fn latest_session_summary(&self) -> Option<(String, String, String)> {
        let mut tasks: Vec<_> = self.tasks.values().filter(|t| supported_provider(&t.provider)).collect();
        tasks.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
        let latest = tasks.into_iter().next()?;
        Some((
            self.display_task_title(latest),
            self.provider_display_name(&latest.provider),
            relative_age_now(latest.updated_ms),
        ))
    }

    pub fn continue_latest(&mut self, query: Option<&str>) -> Vec<RuntimeCommand> {
        if self.route != Route::ThisComputer {
            self.open_sessions();
            return Vec::new();
        }
        if self.submitting {
            self.notice = "Wait for the new session to finish starting before switching conversations.".into();
            return Vec::new();
        }
        let mut tasks: Vec<_> = self.tasks.values().filter(|t| supported_provider(&t.provider)).collect();
        tasks.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
        let needle = query.map(|q| q.trim().trim_start_matches('#')).filter(|q| !q.is_empty());
        let matched = if let Some(q) = needle {
            let lower = q.to_ascii_lowercase();
            tasks
                .iter()
                .copied()
                .find(|t| t.id == q)
                .or_else(|| {
                    tasks.iter().copied().find(|t| {
                        let id_lower = t.id.to_ascii_lowercase();
                        id_lower.starts_with(&lower)
                            || short_session_id(&t.id).to_ascii_lowercase().starts_with(&lower)
                            || id_lower.contains(&lower)
                    })
                })
                .or_else(|| {
                    tasks.iter().copied().find(|t| {
                        t.title.to_ascii_lowercase().contains(&lower) || t.provider.to_ascii_lowercase() == lower
                    })
                })
        } else {
            tasks.into_iter().next()
        };
        match matched {
            Some(task) => {
                let id = task.id.clone();
                self.resume(id)
            }
            None if needle.is_some() => {
                self.open_sessions();
                if let (Some(picker), Some(q)) = (self.picker.as_mut(), needle) {
                    picker.filter = q.to_owned();
                }
                self.notice = "No exact session match — filter saved conversations or Esc to cancel.".into();
                Vec::new()
            }
            None => {
                self.notice = "No saved conversations in this workspace yet.".into();
                Vec::new()
            }
        }
    }

    pub fn start_new_conversation(&mut self) -> Vec<RuntimeCommand> {
        if self.route == Route::LocalCrew {
            self.notice = "Crew messages go to the selected member inbox. Use /member to choose a destination.".into();
            return Vec::new();
        }
        if self.submitting {
            self.notice = "Wait for the pending session to start, or Ctrl+C to cancel it.".into();
            return Vec::new();
        }
        let had_running = self.task().is_some_and(|t| {
            matches!(t.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput)
        });
        self.selected = None;
        self.subagent_path.clear();
        self.subagent_tree = None;
        self.changes_modal = None;
        self.task_changes.clear();
        self.permission = None;
        self.question_prompt = None;
        self.choices.clear();
        self.scroll = 0;
        self.follow_transcript = true;
        self.draft.replace("");
        self.notice = if had_running {
            "New conversation · previous session keeps running in background (Ctrl+S to switch back).".into()
        } else {
            "New conversation. Settings come from the selected agent.".into()
        };
        vec![RuntimeCommand::Discover(self.provider.clone())]
    }

    pub fn task(&self) -> Option<&AgentTask> {
        if self.route != Route::ThisComputer {
            return None;
        }
        self.selected.as_ref().and_then(|id| self.tasks.get(id))
    }

    pub fn root_entries(&self) -> &[AgentEntry] {
        if self.route != Route::ThisComputer {
            return &[];
        }
        self.selected.as_ref().and_then(|id| self.histories.get(id)).map_or(&[], Vec::as_slice)
    }

    pub fn entries(&self) -> &[AgentEntry] {
        if self.route != Route::ThisComputer {
            return &[];
        }
        if let Some(sub_id) = self.subagent_path.last() {
            return self.subagent_entries(sub_id);
        }
        self.root_entries()
    }

    pub fn subagent_entries(&self, subagent: &str) -> &[AgentEntry] {
        if self.route != Route::ThisComputer {
            return &[];
        }
        self.selected
            .as_ref()
            .and_then(|task| self.subagent_histories.get(&(task.clone(), subagent.to_owned())))
            .map_or(&[], Vec::as_slice)
    }

    pub fn busy(&self) -> bool {
        self.submitting
            || self.crew_busy
            || self.task().is_some_and(|task| {
                matches!(task.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput)
            })
    }

    /// Bumps the transcript viewport cache while the live spinner and stream tail animate.
    pub fn transcript_live_pulse(&self) -> u32 {
        let shell_running = self.shell_runs.iter().any(|r| r.running && r.route == self.route);
        let animated_activity = self.activity().is_some_and(|(_, animated)| animated);
        if !self.busy() && !shell_running && !animated_activity {
            return 0;
        }
        ((self.activity_frame as u32) << 16) | (self.activity_seconds as u32).min(0xffff)
    }

    /// Computes live progressive stage & trailing steps when observing a Crew member wake.
    pub fn crew_live_progress(&self) -> Option<CrewLiveProgress> {
        if !self.crew_observe || self.crew_view.status.state != CrewState::Ready {
            return None;
        }
        if self.crew_view.asks.iter().any(|ask| ask.chosen.is_none() && (ask.can_answer || ask.can_dismiss)) {
            return None;
        }
        let member = self.crew_view.selected.as_ref()?;
        let entries = &self.crew_view.entries;
        let presentation = &self.crew_view.presentation;

        let is_paused_boundary = |idx: usize| -> bool {
            presentation.get(&idx) == Some(&crate::crew::CrewPresentation::Boundary)
                && matches!(&entries[idx], AgentEntry::Agent { text } if {
                    let lower = text.to_ascii_lowercase();
                    lower.starts_with("paused") || lower.contains("idle container")
                })
        };

        // Check if any local accepted inbox submission for this member is still awaiting a reply.
        let unanswered_record =
            self.crew_view.records.iter().rev().filter(|r| r.member_id == member.id && !r.uncertain).find(|record| {
                let needle = record.text.trim();
                let Some(user_idx) =
                    entries.iter().rposition(|e| matches!(e, AgentEntry::User { text, .. } if text.trim() == needle))
                else {
                    return true;
                };
                !((user_idx + 1)..entries.len()).any(|idx| {
                    matches!(
                        presentation.get(&idx),
                        Some(crate::crew::CrewPresentation::Response | crate::crew::CrewPresentation::Result)
                    ) || is_paused_boundary(idx)
                })
            });

        // Locate the tail wake slice since the latest boundary/result.
        let last_settled_idx = (0..entries.len()).rev().find(|&idx| {
            is_paused_boundary(idx) || presentation.get(&idx) == Some(&crate::crew::CrewPresentation::Result)
        });
        let wake_start = last_settled_idx.map_or(0, |i| i + 1);
        let tail_slice = &entries[wake_start..];
        let tail_has_response = (wake_start..entries.len())
            .any(|idx| presentation.get(&idx) == Some(&crate::crew::CrewPresentation::Response));

        let member_working = member
            .status
            .as_deref()
            .is_some_and(|s| matches!(s.to_ascii_lowercase().as_str(), "working" | "running" | "waking" | "starting"));
        let streaming = self.crew_view.stream_stats.transient_count > 0;
        let has_running_tool = tail_slice
            .iter()
            .any(|e| matches!(e, AgentEntry::Tool { status: ide_agent::AgentToolStatus::Running, .. }));

        let wake_active = streaming
            || has_running_tool
            || (member_working && !tail_slice.is_empty() && !tail_has_response)
            || (unanswered_record.is_some() && !tail_slice.is_empty() && !tail_has_response);

        if wake_active {
            let mut steps = Vec::new();
            let mut latest_running_tool: Option<String> = None;
            let mut latest_any_tool: Option<String> = None;
            let mut latest_thought: Option<String> = None;

            for (offset, entry) in tail_slice.iter().enumerate() {
                let abs_idx = wake_start + offset;
                match entry {
                    AgentEntry::Tool { title, status, .. } => {
                        let clean = truncate_chars(title.lines().next().unwrap_or(title).trim(), 46);
                        let running = *status == ide_agent::AgentToolStatus::Running;
                        if running {
                            latest_running_tool = Some(clean.clone());
                        }
                        latest_any_tool = Some(clean.clone());
                        let glyph = match status {
                            ide_agent::AgentToolStatus::Pending => "◌".to_owned(),
                            ide_agent::AgentToolStatus::Running => "…".to_owned(),
                            ide_agent::AgentToolStatus::Failed => "✕".to_owned(),
                            ide_agent::AgentToolStatus::Completed => "✓".to_owned(),
                        };
                        steps.push((glyph, clean, running));
                    }
                    AgentEntry::Thought { text, .. } => {
                        let first = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
                        if !first.is_empty() {
                            let clean = truncate_chars(first, 56);
                            latest_thought = Some(clean.clone());
                            steps.push(("◌".into(), clean, false));
                        }
                    }
                    AgentEntry::Agent { text }
                        if presentation.get(&abs_idx) == Some(&crate::crew::CrewPresentation::Activity) =>
                    {
                        let first = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
                        if !first.is_empty() {
                            steps.push(("◌".into(), truncate_chars(first, 56), false));
                        }
                    }
                    _ => {}
                }
            }
            if steps.len() > 3 {
                steps.drain(0..steps.len() - 3);
            }
            let headline = if streaming && tail_has_response {
                "Writing reply".into()
            } else if let Some(tool) = latest_running_tool.or(latest_any_tool) {
                format!("Running {}", truncate_chars(&tool, 28))
            } else if latest_thought.is_some() {
                "Thinking".into()
            } else {
                format!("{} is working", member.name)
            };
            return Some(CrewLiveProgress { headline, steps });
        }

        if let Some(record) = unanswered_record {
            let was_paused = entries.len().checked_sub(1).is_some_and(is_paused_boundary)
                || member.status.as_deref().is_some_and(|s| {
                    matches!(s.to_ascii_lowercase().as_str(), "paused" | "idle" | "sleeping" | "waking" | "starting")
                });
            let headline = if was_paused {
                format!("Waking {} · resuming container", member.name)
            } else {
                format!("Queued for {} · awaiting wake", member.name)
            };
            let receipt_note = match record.receipt {
                Some(id) => format!("Inbox receipt #{id} accepted · waiting for Crew wake stream…"),
                None => "Message accepted in inbox · waiting for Crew wake stream…".into(),
            };
            return Some(CrewLiveProgress { headline, steps: vec![("◌".into(), receipt_note, true)] });
        }

        None
    }

    pub fn config(&self) -> Vec<&AgentConfigOption> {
        if self.route != Route::ThisComputer {
            return Vec::new();
        }
        if let Some(task) = self.task() {
            return task.config.iter().collect();
        }
        let Some(catalog) = self.catalogs.get(&self.provider) else {
            return Vec::new();
        };
        let mut options: Vec<_> = catalog.config.iter().collect();
        let model =
            options.iter().find(|option| config_matches(option, "model")).and_then(|option| self.current_value(option));
        if let Some(levels) = model.and_then(|model| catalog.thought_levels.get(model)) {
            for level in levels {
                options.retain(|option| option.id != level.id);
                options.push(level);
            }
        }
        options
    }

    fn prune_choices(&mut self) {
        let allowed: Vec<_> = self
            .config()
            .iter()
            .flat_map(|option| option.values.iter().map(|value| (option.id.clone(), value.value.clone())))
            .collect();
        self.choices.retain(|choice| allowed.iter().any(|(id, value)| *id == choice.id && *value == choice.value));
    }

    pub fn current_value<'a>(&'a self, option: &'a AgentConfigOption) -> Option<&'a str> {
        if self.selected.is_none()
            && let Some(choice) = self.choices.iter().find(|choice| choice.id == option.id)
        {
            return Some(&choice.value);
        }
        option.current.as_deref()
    }

    pub fn option_label(&self, option: &AgentConfigOption) -> String {
        let current = self.current_value(option);
        let raw = option
            .values
            .iter()
            .find(|value| Some(value.value.as_str()) == current)
            .map(|value| value.name.clone())
            .or_else(|| current.map(str::to_owned))
            .unwrap_or_else(|| "Default".into());
        raw.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    pub fn strip_option_label(&self, kind: &str, option: &AgentConfigOption) -> String {
        let label = self.option_label(option);
        let value = self.current_value(option).unwrap_or_default();
        let glyph = config_option_glyph(kind, option, value);
        format!("{glyph} {label}")
    }

    fn config_options(&self, kind: &str) -> Vec<&AgentConfigOption> {
        let options = self.config();
        let has_approval =
            options.iter().any(|option| matches!(option.category.as_deref(), Some("approval" | "permissions")));
        options
            .into_iter()
            .filter(|option| match kind {
                "mode" if has_approval => matches!(option.category.as_deref(), Some("approval" | "permissions")),
                "workflow" if has_approval => matches!(option.category.as_deref(), Some("mode" | "collaboration_mode")),
                _ => config_matches(option, kind),
            })
            .collect()
    }

    pub fn config_for(&self, kind: &str) -> Option<&AgentConfigOption> {
        self.config_options(kind).into_iter().next()
    }

    pub fn route_commands(&self) -> Vec<(&'static str, &'static str)> {
        COMMANDS
            .iter()
            .copied()
            .filter(|(name, _)| match self.route {
                Route::ThisComputer => !matches!(*name, "connect" | "disconnect" | "acknowledge" | "member" | "answer"),
                Route::LocalCrew => !matches!(
                    *name,
                    "agent"
                        | "mode"
                        | "model"
                        | "reasoning"
                        | "workflow"
                        | "config"
                        | "new"
                        | "continue"
                        | "import"
                        | "tree"
                        | "subagents"
                        | "worktree"
                        | "prune"
                        | "changes"
                        | "apply"
                        | "revert"
                        | "checkpoint"
                        | "spawn"
                        | "fanout"
                        | "team"
                        | "mcp"
                        | "skills"
                        | "hooks"
                        | "symbols"
                        | "search"
                        | "rules"
                        | "memory"
                        | "init"
                        | "onboard"
                        | "doctor"
                        | "split"
                        | "inbox"
                        | "compare"
                        | "review"
                        | "ci-fix"
                        | "pr"
                        | "bus"
                        | "graph"
                        | "locks"
                        | "watch"
                        | "critique"
                        | "bento"
                        | "term"
                        | "git"
                        | "budget"
                        | "export"
                        | "secret"
                        | "sandbox"
                        | "desktop"
                        | "detach"
                        | "takeover"
                        | "fork"
                        | "rewind"
                        | "handoff"
                        | "unqueue"
                ),
            })
            .map(|(name, description)| match (self.route, name) {
                (Route::LocalCrew, "cancel") => (name, "Stop observing; service work continues"),
                (Route::LocalCrew, "quit") => (name, "Exit the CLI; service work continues"),
                _ => (name, description),
            })
            .collect()
    }

    pub fn completions(&self) -> Vec<(String, String)> {
        if self.popup_dismissed
            || !self.draft.text.starts_with('/')
            || self.draft.text.contains(char::is_whitespace)
            || self.draft.text[1..].contains('/')
            || self.draft.text[1..].contains('\\')
        {
            return Vec::new();
        }
        let needle = self.draft.text[1..].to_ascii_lowercase();
        let mut prefix_matches = Vec::new();
        let mut contains_matches = Vec::new();
        for (name, detail) in self.route_commands() {
            let lower = name.to_ascii_lowercase();
            if lower.starts_with(&needle) {
                prefix_matches.push((name.to_string(), detail.to_string()));
            } else if !needle.is_empty() && (lower.contains(&needle) || detail.to_ascii_lowercase().contains(&needle)) {
                contains_matches.push((name.to_string(), detail.to_string()));
            }
        }
        let advertised = (self.route == Route::ThisComputer)
            .then(|| {
                self.task().map(|task| &task.commands).or_else(|| {
                    self.providers
                        .iter()
                        .find(|provider| provider.id == self.provider)
                        .map(|provider| &provider.commands)
                })
            })
            .flatten();
        if let Some(advertised) = advertised {
            for command in advertised {
                if COMMANDS.iter().any(|(name, _)| *name == command.name) {
                    continue;
                }
                let lower = command.name.to_ascii_lowercase();
                if lower.starts_with(&needle) {
                    prefix_matches.push((command.name.clone(), command.description.clone()));
                } else if !needle.is_empty()
                    && (lower.contains(&needle) || command.description.to_ascii_lowercase().contains(&needle))
                {
                    contains_matches.push((command.name.clone(), command.description.clone()));
                }
            }
        }
        if self.route == Route::ThisComputer {
            for skill in &self.skills {
                if COMMANDS.iter().any(|(name, _)| *name == skill.name)
                    || prefix_matches.iter().any(|(n, _)| n == &skill.name)
                    || contains_matches.iter().any(|(n, _)| n == &skill.name)
                {
                    continue;
                }
                let lower = skill.name.to_ascii_lowercase();
                let desc = format!("[{}] {}", skill.source_label, skill.description);
                if lower.starts_with(&needle) {
                    prefix_matches.push((skill.name.clone(), desc));
                } else if !needle.is_empty() && (lower.contains(&needle) || desc.to_ascii_lowercase().contains(&needle))
                {
                    contains_matches.push((skill.name.clone(), desc));
                }
            }
        }
        prefix_matches.extend(contains_matches);
        prefix_matches
    }

    /// Byte range `(start, end)` and query of an `@file` token immediately before the cursor.
    pub fn active_mention(&self) -> Option<(usize, usize, &str)> {
        if self.popup_dismissed || self.route != Route::ThisComputer || self.draft.text.starts_with('/') {
            return None;
        }
        let before = &self.draft.text[..self.draft.cursor.min(self.draft.text.len())];
        let token_start = before.rfind(char::is_whitespace).map_or(0, |idx| idx + 1);
        let token = &before[token_start..];
        let query = token.strip_prefix('@')?;
        if query.contains('/') && query.ends_with(' ') {
            return None;
        }
        Some((token_start, self.draft.cursor, query))
    }

    fn ensure_project_files(&mut self) -> Option<RuntimeCommand> {
        if self.files_indexed {
            return None;
        }
        self.files_indexed = true;
        // Fast synchronous seed for tiny workspaces (< 64 entries) so unit tests & small dirs work in 0 turns,
        // and offload deeper workspace indexing (> 64 files) to background `IndexProjectFiles`.
        self.project_files = collect_project_files(std::path::Path::new(&self.project), 64);
        if self.project_files.len() >= 64 { Some(RuntimeCommand::IndexProjectFiles) } else { None }
    }

    pub fn mention_completions(&self) -> Vec<String> {
        let Some((_, _, query)) = self.active_mention() else {
            return Vec::new();
        };
        let needle = query.to_ascii_lowercase();
        if let Some(sess_q) = needle.strip_prefix("session:") {
            let mut peers: Vec<_> =
                self.tasks.values().filter(|t| self.selected.as_deref() != Some(t.id.as_str())).collect();
            peers.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
            return peers
                .into_iter()
                .filter(|t| {
                    sess_q.is_empty()
                        || t.id.to_ascii_lowercase().starts_with(sess_q)
                        || t.title.to_ascii_lowercase().contains(sess_q)
                })
                .take(12)
                .map(|t| format!("session:{}", short_session_id(&t.id)))
                .collect();
        }
        let mut name_prefix = Vec::new();
        if "codebase".starts_with(&needle) {
            name_prefix.push("codebase".to_owned());
        }
        if needle.is_empty() && !self.tasks.is_empty() {
            for peer in self.tasks.values().filter(|t| self.selected.as_deref() != Some(t.id.as_str())).take(3) {
                name_prefix.push(format!("session:{}", short_session_id(&peer.id)));
            }
        }
        let mut path_prefix = Vec::new();
        let mut contains = Vec::new();
        for path in &self.project_files {
            if needle.is_empty() {
                path_prefix.push(path.clone());
                if path_prefix.len() >= 20 {
                    break;
                }
                continue;
            }
            let lower = path.to_ascii_lowercase();
            let file_name = lower.rsplit('/').next().unwrap_or(&lower);
            if file_name.starts_with(&needle) {
                name_prefix.push(path.clone());
            } else if lower.starts_with(&needle) {
                path_prefix.push(path.clone());
            } else if lower.contains(&needle) {
                contains.push(path.clone());
            }
        }
        let mut result = name_prefix;
        result.extend(path_prefix);
        result.extend(contains);
        result.truncate(20);
        result
    }

    /// Valid `@relative/path` mentions currently in the draft (rendered as pills and attached on submit).
    /// Strictly bounded to regular files inside `project` (rejects symlinks and path traversal).
    /// Cached per draft string so rendering never performs filesystem syscalls on unchanged drafts.
    pub fn draft_mentions(&self) -> Vec<String> {
        if self.route != Route::ThisComputer || !self.draft.text.contains('@') {
            return Vec::new();
        }
        if let Some((cached_draft, cached)) = self.draft_mentions_cache.borrow().as_ref()
            && cached_draft == &self.draft.text
        {
            return cached.clone();
        }
        let root = std::path::Path::new(&self.project);
        let canon_root = self.canon_project_root.as_ref();
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for raw in self.draft.text.split_whitespace() {
            let Some(candidate) = raw.strip_prefix('@') else { continue };
            let trimmed = candidate.trim_end_matches([',', '.', ';', ':', ')', ']']);
            if trimmed.is_empty()
                || trimmed.starts_with('/')
                || trimmed.contains('\\')
                || trimmed.split('/').any(|part| part.is_empty() || part == "." || part == "..")
            {
                continue;
            }
            let joined = root.join(trimmed);
            let Ok(meta) = std::fs::symlink_metadata(&joined) else { continue };
            if !meta.is_file() || meta.file_type().is_symlink() {
                continue;
            }
            if let Some(cr) = canon_root {
                let Ok(canon_file) = dunce::canonicalize(&joined) else { continue };
                if !canon_file.starts_with(cr) {
                    continue;
                }
            }
            if seen.insert(trimmed.to_owned()) {
                out.push(trimmed.to_owned());
            }
        }
        *self.draft_mentions_cache.borrow_mut() = Some((self.draft.text.clone(), out.clone()));
        out
    }

    fn apply_mention_completion(&mut self, chosen: &str) {
        let Some((start, end, _)) = self.active_mention() else {
            return;
        };
        let mut next = String::with_capacity(self.draft.text.len() + chosen.len() + 2);
        next.push_str(&self.draft.text[..start]);
        next.push('@');
        next.push_str(chosen);
        next.push(' ');
        let cursor = next.len();
        next.push_str(&self.draft.text[end..]);
        self.draft.replace(next);
        self.draft.cursor = cursor.min(self.draft.text.len());
        self.completion = 0;
    }

    /// Byte range `(start, end)` and query of a `#context` token immediately before the cursor.
    pub fn active_context_token(&self) -> Option<(usize, usize, &str)> {
        if self.popup_dismissed || self.route != Route::ThisComputer || self.draft.text.starts_with('/') {
            return None;
        }
        let before = &self.draft.text[..self.draft.cursor.min(self.draft.text.len())];
        let token_start = before.rfind(char::is_whitespace).map_or(0, |idx| idx + 1);
        let token = &before[token_start..];
        let query = token.strip_prefix('#')?;
        if query.starts_with('#') || query.contains(char::is_whitespace) {
            return None;
        }
        Some((token_start, self.draft.cursor, query))
    }

    pub fn context_completions(&self) -> Vec<(&'static str, &'static str)> {
        let Some((_, _, query)) = self.active_context_token() else {
            return Vec::new();
        };
        let needle = query.to_ascii_lowercase();
        let mut prefix = Vec::new();
        let mut contains = Vec::new();
        for &(name, desc) in CONTEXT_TOKENS {
            if name.starts_with(&needle) {
                prefix.push((name, desc));
            } else if !needle.is_empty() && (name.contains(&needle) || desc.to_ascii_lowercase().contains(&needle)) {
                contains.push((name, desc));
            }
        }
        prefix.extend(contains);
        prefix
    }

    fn apply_context_completion(&mut self, chosen: &str) {
        let Some((start, end, _)) = self.active_context_token() else {
            return;
        };
        let mut next = String::with_capacity(self.draft.text.len() + chosen.len() + 2);
        next.push_str(&self.draft.text[..start]);
        next.push('#');
        next.push_str(chosen);
        next.push(' ');
        let cursor = next.len();
        next.push_str(&self.draft.text[end..]);
        self.draft.replace(next);
        self.draft.cursor = cursor.min(self.draft.text.len());
        self.completion = 0;
    }

    /// Valid `#context` tokens currently in the draft (rendered as context pills and expanded on submit).
    pub fn draft_context_tokens(&self) -> Vec<&'static str> {
        if self.route != Route::ThisComputer {
            return Vec::new();
        }
        extract_context_tokens(&self.draft.text)
    }

    fn collapsible_run_starts(&self) -> Vec<usize> {
        if self.route == Route::LocalCrew {
            let entries = &self.crew_view.entries;
            let len = entries.len();
            let mut starts = Vec::new();
            let mut index = 0;
            while index < len {
                let is_act = matches!(entries[index], AgentEntry::Thought { .. } | AgentEntry::Tool { .. })
                    || (matches!(entries[index], AgentEntry::Agent { .. })
                        && self.crew_view.presentation.get(&index) == Some(&crate::crew::CrewPresentation::Activity));
                if !is_act {
                    index += 1;
                    continue;
                }
                let start = index;
                while index < len
                    && (matches!(entries[index], AgentEntry::Thought { .. } | AgentEntry::Tool { .. })
                        || (matches!(entries[index], AgentEntry::Agent { .. })
                            && self.crew_view.presentation.get(&index)
                                == Some(&crate::crew::CrewPresentation::Activity)))
                {
                    index += 1;
                }
                starts.push(start);
            }
            return starts;
        }
        let entries = self.entries();
        let len = entries.len();
        let mut starts = Vec::new();
        let mut index = 0;
        while index < len {
            let is_proc = matches!(entries[index], AgentEntry::Thought { .. } | AgentEntry::Tool { .. });
            if !is_proc {
                index += 1;
                continue;
            }
            let start = index;
            while index < len && matches!(entries[index], AgentEntry::Thought { .. } | AgentEntry::Tool { .. }) {
                index += 1;
            }
            if index - start > 1 && !(self.busy() && index == len) {
                starts.push(start);
            }
        }
        starts
    }

    pub fn toggle_next_process_run(&mut self) {
        let starts = self.collapsible_run_starts();
        if starts.is_empty() {
            self.show_activity = !self.show_activity;
            self.transcript_revision = self.transcript_revision.wrapping_add(1);
            return;
        }
        // Step from most recent run backwards, toggling the newly focused run open.
        let ordered: Vec<_> = starts.into_iter().rev().collect();
        let next = match self.focused_run.and_then(|cur| ordered.iter().position(|&id| id == cur)) {
            None => ordered[0],
            Some(pos) => {
                let current = ordered[pos];
                if self.expanded_runs.remove(&current) { ordered[(pos + 1) % ordered.len()] } else { current }
            }
        };
        self.focused_run = Some(next);
        if self.expanded_runs.contains(&next) {
            self.expanded_runs.remove(&next);
            self.notice = "Collapsed activity run · F8 / Ctrl+G next · Ctrl+O all".into();
        } else {
            self.expanded_runs.insert(next);
            self.notice = "Expanded activity run · F8 / Ctrl+G next · Ctrl+O all".into();
        }
        self.transcript_revision = self.transcript_revision.wrapping_add(1);
    }

    pub fn paste(&mut self, text: &str) -> Vec<RuntimeCommand> {
        if let Some(prompt) = self.question_prompt.as_mut() {
            if prompt.allow_custom && prompt.typing_custom && !prompt.sending {
                let single: String = text.chars().filter(|c| !c.is_control()).collect();
                if prompt.custom_text.len() + single.len() <= 3000 {
                    prompt.custom_text.push_str(&single);
                }
            }
            return Vec::new();
        }
        let other_modal_open = self.permission.is_some()
            || self.picker.is_some()
            || self.question_prompt.is_some()
            || self.diff_viewer.is_some()
            || self.inbox_modal.is_some()
            || self.compare_modal.is_some()
            || self.graph_modal.is_some()
            || self.collab_modal.is_some()
            || self.show_doctor;
        if other_modal_open {
            return Vec::new();
        }

        // Route paste directly into the active PTY terminal when Bento PTY pane has focus (escape-hardened!).
        if self.route == Route::ThisComputer
            && self.bento.is_active()
            && self.bento.focus == crate::bento::BentoFocus::Pty
            && !self.has_blocking_overlay()
            && !text.is_empty()
            && let Some(sess) = self.bento.active_pty_session_mut()
            && sess.running
        {
            // Strip ESC (`\x1b`) and C0 control injection so untrusted clipboard snippets cannot break
            // out of `\x1b[200~...\x1b[201~` bracketed paste and execute shell commands automatically.
            let sanitized: String =
                text.chars().filter(|&c| c == '\n' || c == '\r' || c == '\t' || !c.is_control()).collect();
            let payload = if sess.parser.screen().bracketed_paste() {
                format!("\x1b[200~{sanitized}\x1b[201~")
            } else {
                sanitized.replace('\n', "\r")
            };
            let _ = sess.write_bytes(payload.as_bytes());
            return Vec::new();
        }

        // Empty bracketed paste (`Cmd+V` in terminals when an image or Finder file is on the clipboard).
        if text.is_empty() {
            return self.paste_clipboard_image();
        }

        if let Some((items, trailing)) =
            crate::onboard::split_leading_dropped_items(text, self.canon_project_root.as_deref())
        {
            let mut effects = Vec::new();
            let mut attached_labels = Vec::new();
            let mut rejected_msg = None;
            for item in items {
                self.apply_dropped_item(item, &mut effects, &mut attached_labels, &mut rejected_msg, false);
            }
            if !trailing.is_empty() && self.onboarding.is_none() {
                self.draft.insert(&trailing);
                self.completion = 0;
                self.popup_dismissed = false;
            }
            if !attached_labels.is_empty() {
                let summary = format!("Attached {}", attached_labels.join(", "));
                if let Some(wiz) = self.onboarding.as_mut() {
                    wiz.note_multimodal(summary.clone());
                }
                self.notice = format!("{summary} · press Enter to send or /clear-attachments to remove.");
                if attached_labels.iter().any(|l| l.starts_with('@'))
                    && let Some(cmd) = self.ensure_project_files()
                {
                    effects.push(cmd);
                }
            } else if let Some(err) = rejected_msg {
                self.notice = err;
            }
            return effects;
        }

        if self.onboarding.is_none() {
            let line_count = text.lines().count();
            self.draft.insert(text);
            self.completion = 0;
            self.popup_dismissed = false;
            if line_count >= 10 {
                self.notice = format!("Pasted {line_count} lines into composer.");
            }
        }
        Vec::new()
    }

    fn apply_dropped_item(
        &mut self,
        item: crate::onboard::DroppedItem,
        effects: &mut Vec<RuntimeCommand>,
        attached_labels: &mut Vec<String>,
        rejected_msg: &mut Option<String>,
        sync_load_image: bool,
    ) {
        match item {
            crate::onboard::DroppedItem::Image(path) => {
                if self.draft_images.len() + self.pending_drop_images >= 6 {
                    *rejected_msg =
                        Some("Up to 6 images can be attached per prompt (/image clear removes them).".into());
                } else if sync_load_image {
                    match crate::runtime::load_image_file_any_format(&path) {
                        Ok(image) => {
                            let slot = self.draft_images.len() + self.pending_drop_images + 1;
                            let name = image.name.clone().unwrap_or_else(|| "image.png".into());
                            self.draft_images.push(image);
                            if self.onboarding.is_none() {
                                let needs_space =
                                    !self.draft.text.is_empty() && !self.draft.text.ends_with(char::is_whitespace);
                                let pill = if needs_space {
                                    format!(" [Image #{slot}] ")
                                } else {
                                    format!("[Image #{slot}] ")
                                };
                                self.draft.insert(&pill);
                                self.completion = 0;
                                self.popup_dismissed = true;
                            }
                            attached_labels.push(format!("[Image #{slot}: {name}]"));
                        }
                        Err(err) => {
                            *rejected_msg = Some(err);
                        }
                    }
                } else {
                    let slot = self.draft_images.len() + self.pending_drop_images + 1;
                    self.pending_drop_images += 1;
                    if self.onboarding.is_none() {
                        let needs_space =
                            !self.draft.text.is_empty() && !self.draft.text.ends_with(char::is_whitespace);
                        let pill = if needs_space { format!(" [Image #{slot}] ") } else { format!("[Image #{slot}] ") };
                        self.draft.insert(&pill);
                        self.completion = 0;
                        self.popup_dismissed = true;
                    }
                    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("image").to_owned();
                    attached_labels.push(format!("[Image #{slot}: {name}]"));
                    effects.push(RuntimeCommand::AttachImageFromPath(path));
                }
            }
            crate::onboard::DroppedItem::WorkspacePath(rel) => {
                let needs_space = !self.draft.text.is_empty() && !self.draft.text.ends_with(char::is_whitespace);
                let pill = if needs_space { format!(" @{rel} ") } else { format!("@{rel} ") };
                self.draft.insert(&pill);
                self.completion = 0;
                self.popup_dismissed = true;
                attached_labels.push(format!("@{rel}"));
            }
            crate::onboard::DroppedItem::ExternalFile(att) => {
                if self.draft_files.len() >= crate::onboard::MAX_ATTACHED_FILES {
                    *rejected_msg = Some(format!(
                        "Up to {} external files can be attached per prompt (/files clear removes them).",
                        crate::onboard::MAX_ATTACHED_FILES
                    ));
                } else {
                    let n = self.draft_files.len() + 1;
                    attached_labels.push(format!("[File #{n}: {}]", att.display_name));
                    self.draft_files.push(att);
                }
            }
            crate::onboard::DroppedItem::Rejected(reason) => {
                *rejected_msg = Some(reason);
            }
        }
    }

    pub fn scroll_to_top(&mut self) {
        let cap = crate::transcript::last_max_scroll();
        let target = if cap > 0 { cap } else { usize::MAX / 4 };
        self.follow_transcript = false;
        self.scroll = target;
    }

    pub fn scroll_to_bottom(&mut self) {
        self.scroll = 0;
        self.follow_transcript = true;
    }

    pub fn scroll_transcript_by(&mut self, lines_up: isize) {
        if lines_up > 0 {
            if self.scroll == 0 {
                self.follow_transcript = false;
            }
            let next = self.scroll.saturating_add(lines_up as usize);
            let cap = crate::transcript::last_max_scroll();
            self.scroll = if cap > 0 { next.min(cap) } else { next };
        } else if lines_up < 0 {
            let cap = crate::transcript::last_max_scroll();
            let base = if cap > 0 { self.scroll.min(cap) } else { self.scroll };
            self.scroll = base.saturating_sub((-lines_up) as usize);
            if self.scroll == 0 {
                self.follow_transcript = true;
            }
        }
    }

    pub fn has_blocking_overlay(&self) -> bool {
        self.onboarding.is_some()
            || self.permission.is_some()
            || self.question_prompt.is_some()
            || self.picker.is_some()
            || self.diff_viewer.is_some()
            || self.subagent_tree.is_some()
            || self.changes_modal.is_some()
            || self.inbox_modal.is_some()
            || self.compare_modal.is_some()
            || self.graph_modal.is_some()
            || self.collab_modal.is_some()
            || (self.show_plan_modal && self.interactive_plan.is_some())
            || self.image_preview_idx.is_some()
            || self.show_doctor
            || self.show_help
            || self.show_status
            || self.show_overview
            || self.show_usage
    }

    #[cfg(test)]
    pub fn mouse_scroll(&mut self, up: bool) {
        self.mouse_scroll_inner(up, None);
    }

    pub fn mouse_scroll_at(&mut self, up: bool, col: u16, row: u16) {
        self.mouse_scroll_inner(up, crate::ui::hit_test(col, row));
    }

    fn mouse_scroll_inner(&mut self, up: bool, hovered: Option<crate::ui::UiHitTarget>) {
        if self.subagent_tree.is_some() {
            let max_idx = self.subagent_tree_rows().len().saturating_sub(1);
            if let Some(tree) = self.subagent_tree.as_mut() {
                if up {
                    tree.selected = tree.selected.saturating_sub(1);
                } else {
                    tree.selected = (tree.selected + 1).min(max_idx);
                }
            }
            return;
        }
        if let Some(changes) = self.changes_modal.as_mut() {
            let max_idx = self.task_changes.len().saturating_sub(1);
            if up {
                changes.selected = changes.selected.saturating_sub(1);
            } else {
                changes.selected = (changes.selected + 1).min(max_idx);
            }
            return;
        }
        if self.inbox_modal.is_some() {
            let max_idx = self.global_pending_inbox().len().saturating_sub(1);
            if let Some(inbox) = self.inbox_modal.as_mut() {
                if up {
                    inbox.selected = inbox.selected.saturating_sub(1);
                } else {
                    inbox.selected = (inbox.selected + 1).min(max_idx);
                }
            }
            return;
        }
        if let Some(comp) = self.compare_modal.as_mut() {
            let max_idx = comp.cards.len().saturating_sub(1);
            if up {
                comp.selected = comp.selected.saturating_sub(1);
            } else {
                comp.selected = (comp.selected + 1).min(max_idx);
            }
            return;
        }
        if let Some(graph) = self.graph_modal.as_mut() {
            let max_idx = match graph.tab {
                GraphModalTab::Agents => self.tasks.len().saturating_sub(1),
                GraphModalTab::Repo => graph.repo_graph.as_ref().map_or(0, |r| r.top_hubs.len().saturating_sub(1)),
            };
            if up {
                graph.selected = graph.selected.saturating_sub(1);
            } else {
                graph.selected = (graph.selected + 1).min(max_idx);
            }
            return;
        }
        if self.show_plan_modal
            && let Some(plan) = self.interactive_plan.as_mut()
        {
            let max_idx = plan.steps.len().saturating_sub(1);
            if up {
                plan.selected = plan.selected.saturating_sub(1);
            } else {
                plan.selected = (plan.selected + 1).min(max_idx);
            }
            return;
        }
        if let Some(viewer) = self.diff_viewer.as_mut() {
            if up {
                viewer.scroll = viewer.scroll.saturating_sub(3);
            } else {
                viewer.scroll = viewer.scroll.saturating_add(3);
            }
            return;
        }
        if let Some(picker) = self.picker.as_mut() {
            if up {
                picker.selected = picker.selected.saturating_sub(1);
            } else {
                picker.selected = (picker.selected + 1).min(picker.visible().len().saturating_sub(1));
            }
            return;
        }
        let comp_len = {
            let slash = self.completions().len();
            if slash > 0 {
                slash
            } else {
                let men = self.mention_completions().len();
                if men > 0 { men } else { self.context_completions().len() }
            }
        };
        if comp_len > 0 {
            if up {
                self.completion = self.completion.saturating_sub(1);
            } else {
                self.completion = (self.completion + 1).min(comp_len.saturating_sub(1));
            }
            return;
        }
        if let Some(prompt) = self.question_prompt.as_mut() {
            let base = prompt.questions.get(prompt.current).map_or(0, |q| q.options.len());
            let count = base + usize::from(prompt.allow_custom);
            if up {
                prompt.selected = prompt.selected.saturating_sub(1);
                prompt.typing_custom = prompt.allow_custom && prompt.selected == base;
            } else if count > 0 {
                prompt.selected = (prompt.selected + 1).min(count - 1);
                prompt.typing_custom = prompt.allow_custom && prompt.selected == base;
            }
            return;
        }
        if self.route == Route::ThisComputer && self.bento.is_active() {
            let target_pane = match hovered {
                Some(crate::ui::UiHitTarget::BentoPtyPane | crate::ui::UiHitTarget::BentoPtyTab(_)) => {
                    crate::bento::BentoFocus::Pty
                }
                Some(
                    crate::ui::UiHitTarget::BentoGitPane
                    | crate::ui::UiHitTarget::BentoGitTab
                    | crate::ui::UiHitTarget::BentoGitFileRow(_)
                    | crate::ui::UiHitTarget::BentoGitSubTab(_),
                ) => crate::bento::BentoFocus::Git,
                Some(crate::ui::UiHitTarget::BentoAgentPane | crate::ui::UiHitTarget::BentoAgentTab) => {
                    crate::bento::BentoFocus::Agent
                }
                _ => self.bento.focus,
            };
            match target_pane {
                crate::bento::BentoFocus::Pty => {
                    if let Some(sess) = self.bento.active_pty_session_mut() {
                        sess.scroll(up, 3);
                        return;
                    }
                }
                crate::bento::BentoFocus::Git => {
                    let max_scroll = self.bento.git.diff_lines.len().saturating_sub(4) as u16;
                    if up {
                        self.bento.git.diff_scroll = self.bento.git.diff_scroll.saturating_sub(3);
                    } else {
                        self.bento.git.diff_scroll = self.bento.git.diff_scroll.saturating_add(3).min(max_scroll);
                    }
                    return;
                }
                crate::bento::BentoFocus::Agent => {}
            }
        }
        self.scroll_transcript_by(if up { 3 } else { -3 });
    }

    pub fn mouse_drag(&mut self, col: u16, row: u16) -> bool {
        if self.has_blocking_overlay() {
            return false;
        }
        self.bento.update_sash_drag(col, row)
    }

    pub fn mouse_up(&mut self) -> bool {
        if self.bento.end_sash_drag() {
            self.persist_bento_splits();
            return true;
        }
        false
    }

    pub fn mouse_move(&mut self, col: u16, row: u16) -> bool {
        if self.bento.active_drag.is_some() {
            return self.bento.update_sash_drag(col, row);
        }
        if !self.bento.is_active() || self.has_blocking_overlay() {
            if self.bento.hover_sash.is_some() {
                self.bento.hover_sash = None;
                return true;
            }
            return false;
        }
        let hovered = match crate::ui::hit_test(col, row) {
            Some(crate::ui::UiHitTarget::BentoResizeCol) => Some(crate::bento::BentoDragAxis::VerticalCol),
            Some(crate::ui::UiHitTarget::BentoResizeRow) => Some(crate::bento::BentoDragAxis::HorizontalRow),
            _ => None,
        };
        if hovered != self.bento.hover_sash {
            self.bento.hover_sash = hovered;
            return true;
        }
        false
    }

    pub fn mouse_click(&mut self, col: u16, row: u16) -> Vec<RuntimeCommand> {
        self.terminal_completion = None;
        if self.permission.is_some()
            || self.question_prompt.is_some()
            || self.diff_viewer.is_some()
            || self.subagent_tree.is_some()
            || self.changes_modal.is_some()
            || self.inbox_modal.is_some()
            || self.compare_modal.is_some()
            || self.graph_modal.is_some()
            || self.collab_modal.is_some()
            || (self.show_plan_modal && self.interactive_plan.is_some())
            || self.onboarding.is_some()
        {
            return Vec::new();
        }
        if self.show_doctor || self.image_preview_idx.is_some() {
            self.show_doctor = false;
            self.image_preview_idx = None;
            return Vec::new();
        }
        let target = crate::ui::hit_test(col, row);
        if self.picker.is_some() {
            return match target {
                Some(crate::ui::UiHitTarget::PickerRow(idx)) => {
                    if let Some(picker) = self.picker.as_mut() {
                        picker.selected = idx;
                    }
                    self.picker_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE))
                }
                _ => {
                    self.picker = None;
                    Vec::new()
                }
            };
        }
        if self.show_help || self.show_status || self.show_overview || self.show_usage {
            self.show_help = false;
            self.show_status = false;
            self.show_overview = false;
            self.show_usage = false;
            return Vec::new();
        }
        if let Some(crate::ui::UiHitTarget::CompletionRow(idx)) = target {
            self.completion = idx;
            return self.handle_key(KeyEvent::new(KeyCode::Tab, KeyModifiers::NONE));
        }
        self.sidebar_focused = false;
        let project_path = std::path::PathBuf::from(&self.project);
        match target {
            Some(crate::ui::UiHitTarget::BentoResizeCol) => {
                if self.bento.begin_sash_drag(crate::bento::BentoDragAxis::VerticalCol) {
                    self.persist_bento_splits();
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoResizeRow) => {
                if self.bento.begin_sash_drag(crate::bento::BentoDragAxis::HorizontalRow) {
                    self.persist_bento_splits();
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoToggleStudio) => {
                if self.bento.is_active() {
                    self.bento.enabled = false;
                    self.bento.zoom = crate::bento::BentoZoom::None;
                    self.bento.focus = crate::bento::BentoFocus::Agent;
                    self.persist_bento_preference(false);
                    self.notice.clear();
                } else {
                    match self.bento.activate_full(&project_path) {
                        Ok(()) => {
                            self.bento.focus = crate::bento::BentoFocus::Agent;
                            self.bento.zoom = crate::bento::BentoZoom::None;
                            self.persist_bento_preference(true);
                            self.notice.clear();
                        }
                        Err(e) => self.notice = e,
                    }
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoUnzoom) => {
                self.bento.zoom = crate::bento::BentoZoom::None;
                self.bento.show_git_dock = true;
                if !self.bento.pty_tabs.is_empty() {
                    self.bento.show_pty_pane = true;
                }
                self.bento.note_transition();
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoAgentTab) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                if self.bento.zoom != crate::bento::BentoZoom::None {
                    self.bento.zoom = crate::bento::BentoZoom::None;
                }
                self.bento.note_transition();
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoAgentPane) => {
                if self.bento.focus != crate::bento::BentoFocus::Agent {
                    self.bento.focus = crate::bento::BentoFocus::Agent;
                    self.bento.note_transition();
                }
                if self.bento.zoom == crate::bento::BentoZoom::Pty || self.bento.zoom == crate::bento::BentoZoom::Git {
                    self.bento.zoom = crate::bento::BentoZoom::None;
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoPtyTab(idx)) => {
                if idx < self.bento.pty_tabs.len() {
                    self.bento.active_pty = idx;
                    self.bento.enabled = true;
                    self.bento.show_pty_pane = true;
                    if self.bento.zoom != crate::bento::BentoZoom::None {
                        self.bento.zoom = crate::bento::BentoZoom::None;
                    }
                    self.bento.focus = crate::bento::BentoFocus::Pty;
                    self.bento.note_transition();
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoNewPtyTab) => {
                match self.bento.open_pty_tab(&project_path, None, None, 26, 72) {
                    Ok(_) => {
                        self.bento.zoom = crate::bento::BentoZoom::None;
                        self.bento.focus = crate::bento::BentoFocus::Pty;
                    }
                    Err(e) => self.notice = e,
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoRunDemo) => self.launch_bento_snake_demo(),
            Some(crate::ui::UiHitTarget::BentoGitSubTab(tab)) => {
                self.bento.git.view_tab = tab;
                self.bento.focus = crate::bento::BentoFocus::Git;
                self.bento.note_transition();
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoPtyPane) => {
                if self.bento.focus != crate::bento::BentoFocus::Pty {
                    self.bento.focus = crate::bento::BentoFocus::Pty;
                    self.bento.note_transition();
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoGitTab) => {
                self.bento.enabled = true;
                if !self.bento.show_git_dock {
                    self.bento.show_git_dock = true;
                    self.bento.git.refresh(&project_path);
                }
                if self.bento.zoom != crate::bento::BentoZoom::None {
                    self.bento.zoom = crate::bento::BentoZoom::None;
                }
                self.bento.focus = crate::bento::BentoFocus::Git;
                self.bento.note_transition();
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoGitPane) => {
                if self.bento.focus != crate::bento::BentoFocus::Git {
                    self.bento.focus = crate::bento::BentoFocus::Git;
                    self.bento.note_transition();
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoGitFileRow(idx)) => {
                if self.bento.focus != crate::bento::BentoFocus::Git {
                    self.bento.focus = crate::bento::BentoFocus::Git;
                    self.bento.note_transition();
                }
                self.bento.git.select_index(&project_path, idx);
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoToggleRightPty) => {
                if !self.bento.show_pty_pane || self.bento.pty_tabs.is_empty() {
                    if self.bento.pty_tabs.is_empty()
                        && let Err(e) = self.bento.open_pty_tab(&project_path, None, None, 26, 72)
                    {
                        self.notice = e;
                        return Vec::new();
                    }
                    self.bento.enabled = true;
                    self.bento.show_pty_pane = true;
                    self.bento.focus = crate::bento::BentoFocus::Pty;
                } else {
                    self.bento.show_pty_pane = false;
                    if self.bento.focus == crate::bento::BentoFocus::Pty {
                        self.bento.focus = crate::bento::BentoFocus::Agent;
                    }
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoToggleGitDock) => {
                self.bento.enabled = true;
                self.bento.show_git_dock = !self.bento.show_git_dock;
                if self.bento.show_git_dock {
                    self.bento.git.refresh(&project_path);
                    self.bento.focus = crate::bento::BentoFocus::Git;
                } else if self.bento.focus == crate::bento::BentoFocus::Git {
                    self.bento.focus = crate::bento::BentoFocus::Agent;
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoZoomAgent) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.bento.toggle_zoom(crate::bento::BentoZoom::Agent);
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoZoomGit) => {
                self.bento.focus = crate::bento::BentoFocus::Git;
                self.bento.toggle_zoom(crate::bento::BentoZoom::Git);
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoZoomPty) => {
                self.bento.focus = crate::bento::BentoFocus::Pty;
                self.bento.toggle_zoom(crate::bento::BentoZoom::Pty);
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoCloseGit) => {
                self.bento.show_git_dock = false;
                if self.bento.zoom == crate::bento::BentoZoom::Git {
                    self.bento.zoom = crate::bento::BentoZoom::None;
                }
                if self.bento.focus == crate::bento::BentoFocus::Git {
                    self.bento.focus = crate::bento::BentoFocus::Agent;
                }
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoClosePty) => {
                self.bento.close_active_pty();
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::BentoInboxBadge) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.open_inbox_modal();
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::ContextUsage) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.show_usage = true;
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::F1) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.open_routes();
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::F2) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                match self.route {
                    Route::LocalCrew => {
                        self.open_members();
                        Vec::new()
                    }
                    Route::ThisComputer => {
                        self.open_providers();
                        Vec::new()
                    }
                }
            }
            Some(crate::ui::UiHitTarget::F3) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.open_config(Some("mode"));
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::F4) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.open_config(Some("model"));
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::F5) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.open_config(Some("reasoning"));
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::F6) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.open_config(Some("workflow"));
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::F7) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.show_activity = !self.show_activity;
                self.transcript_revision = self.transcript_revision.wrapping_add(1);
                Vec::new()
            }
            Some(crate::ui::UiHitTarget::SubmitOrCancel) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                if self.busy() {
                    self.cancel()
                } else {
                    self.popup_dismissed = false;
                    self.submit()
                }
            }
            Some(crate::ui::UiHitTarget::SidebarSlot(idx)) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.sidebar_selected = idx;
                self.activate_sidebar_slot(idx)
            }
            Some(crate::ui::UiHitTarget::StarterMission(number)) => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.trigger_starter_mission(number)
            }
            Some(crate::ui::UiHitTarget::PickerRow(_)) | Some(crate::ui::UiHitTarget::CompletionRow(_)) | None => {
                Vec::new()
            }
        }
    }

    pub fn resume(&mut self, id: String) -> Vec<RuntimeCommand> {
        if self.submitting {
            self.notice = "Wait for the new session to finish starting before switching conversations.".into();
            return Vec::new();
        }
        if let Some(task) = self.tasks.get(&id) {
            self.provider.clone_from(&task.provider);
        }
        let prev_running = self.task().is_some_and(|t| {
            t.id != id && matches!(t.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput)
        });
        self.selected = Some(id.clone());
        self.subagent_path.clear();
        self.subagent_tree = None;
        self.changes_modal = None;
        self.task_changes.clear();
        self.permission = None;
        self.question_prompt = None;
        self.scroll = 0;
        self.follow_transcript = true;
        self.sync_permission();
        self.notice = if prev_running {
            "Switched conversation · previous session keeps running in background (Ctrl+S to switch back).".into()
        } else {
            "Conversation opened. Send a message to continue it.".into()
        };
        self.loading.entry(id.clone()).or_default();
        vec![RuntimeCommand::Resume(id)]
    }

    pub fn handle_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        if key.kind == KeyEventKind::Release {
            return Vec::new();
        }
        self.terminal_completion = None;
        let pty_focused = self.route == Route::ThisComputer
            && self.bento.is_active()
            && self.bento.focus == crate::bento::BentoFocus::Pty
            && !self.has_blocking_overlay();

        // Universal Bento Studio focus/pane hotkeys (`Ctrl+\`, `Ctrl+G`, `Alt+T`, `Alt+Z`) work even from inside live PTY!
        if self.route == Route::ThisComputer && !self.has_blocking_overlay() {
            if (key.modifiers.contains(KeyModifiers::CONTROL) && matches!(key.code, KeyCode::Char('\\' | '4')))
                || matches!(key.code, KeyCode::Char('\x1c'))
            {
                let project_path = std::path::PathBuf::from(&self.project);
                if !self.bento.is_active() {
                    match self.bento.activate_full(&project_path) {
                        Ok(()) => {
                            self.bento.focus = crate::bento::BentoFocus::Pty;
                            self.notice.clear();
                        }
                        Err(e) => self.notice = e,
                    }
                } else {
                    self.bento.zoom = crate::bento::BentoZoom::None;
                    self.bento.cycle_focus();
                    self.notice.clear();
                }
                return Vec::new();
            }
            if key.modifiers.contains(KeyModifiers::CONTROL) && matches!(key.code, KeyCode::Char('g')) {
                let project_path = std::path::PathBuf::from(&self.project);
                self.bento.enabled = true;
                self.bento.zoom = crate::bento::BentoZoom::None;
                if !self.bento.show_git_dock {
                    self.bento.show_git_dock = true;
                    self.bento.git.refresh(&project_path);
                    self.bento.focus = crate::bento::BentoFocus::Git;
                } else if self.bento.focus != crate::bento::BentoFocus::Git {
                    self.bento.git.refresh(&project_path);
                    self.bento.focus = crate::bento::BentoFocus::Git;
                } else {
                    self.bento.focus = crate::bento::BentoFocus::Agent;
                }
                self.notice.clear();
                return Vec::new();
            }
            if key.modifiers.contains(KeyModifiers::ALT) && matches!(key.code, KeyCode::Char('t')) {
                let project_path = std::path::PathBuf::from(&self.project);
                self.bento.zoom = crate::bento::BentoZoom::None;
                if self.bento.pty_tabs.is_empty() {
                    if let Err(e) = self.bento.open_pty_tab(&project_path, None, None, 26, 72) {
                        self.notice = e;
                        return Vec::new();
                    }
                } else {
                    self.bento.enabled = true;
                    self.bento.show_pty_pane = true;
                }
                self.bento.focus = crate::bento::BentoFocus::Pty;
                self.notice.clear();
                return Vec::new();
            }
            if key.modifiers.contains(KeyModifiers::ALT) && self.bento.is_active() {
                match key.code {
                    KeyCode::Char('z') => {
                        let target = match self.bento.focus {
                            crate::bento::BentoFocus::Agent => crate::bento::BentoZoom::Agent,
                            crate::bento::BentoFocus::Git => crate::bento::BentoZoom::Git,
                            crate::bento::BentoFocus::Pty => crate::bento::BentoZoom::Pty,
                        };
                        self.bento.toggle_zoom(target);
                        return Vec::new();
                    }
                    KeyCode::Char('[') => {
                        self.bento.nudge_col_split(-4);
                        self.persist_bento_splits();
                        return Vec::new();
                    }
                    KeyCode::Char(']') => {
                        self.bento.nudge_col_split(4);
                        self.persist_bento_splits();
                        return Vec::new();
                    }
                    KeyCode::Char('-') => {
                        self.bento.nudge_row_split(-4);
                        self.persist_bento_splits();
                        return Vec::new();
                    }
                    KeyCode::Char('=') => {
                        self.bento.nudge_row_split(4);
                        self.persist_bento_splits();
                        return Vec::new();
                    }
                    KeyCode::Char('0') => {
                        self.bento.reset_splits();
                        self.persist_bento_splits();
                        return Vec::new();
                    }
                    _ => {}
                }
            }
        }

        if key.modifiers.contains(KeyModifiers::CONTROL) && !pty_focused {
            match key.code {
                KeyCode::Char('c') => {
                    if let Some(run) = self.shell_runs.iter_mut().rev().find(|r| r.running && r.route == self.route) {
                        run.running = false;
                        self.transcript_revision = self.transcript_revision.wrapping_add(1);
                        self.notice = "Stopping inline shell command…".into();
                        return vec![RuntimeCommand::CancelShell(run.id)];
                    }
                    if self.busy() || (self.route == Route::LocalCrew && self.crew_observe) {
                        return self.cancel();
                    }
                    self.should_quit = true;
                    return Vec::new();
                }
                KeyCode::Char('r') => {
                    if !self.busy() {
                        return self.retry();
                    }
                    return Vec::new();
                }
                KeyCode::Char('q') => {
                    self.should_quit = true;
                    return Vec::new();
                }
                _ => {}
            }
        }
        // Even when the PTY pane has focus, `Ctrl+Q` cleanly quits Coldwave.
        if pty_focused && key.modifiers.contains(KeyModifiers::CONTROL) && matches!(key.code, KeyCode::Char('q')) {
            self.should_quit = true;
            return Vec::new();
        }
        if self.onboarding.is_some() {
            // Allow Ctrl+V inside Step 3 of the onboarding wizard so users can test clipboard paste live!
            if key.modifiers.contains(KeyModifiers::CONTROL) && matches!(key.code, KeyCode::Char('v')) {
                return self.paste_clipboard_image();
            }
            return self.onboarding_key(key);
        }
        if self.show_doctor {
            match key.code {
                KeyCode::Char('r') => {
                    self.notice = "Re-scanning environment…".into();
                    return vec![RuntimeCommand::RunDoctor];
                }
                KeyCode::Char('o') => {
                    self.show_doctor = false;
                    return self.open_onboarding_wizard();
                }
                _ => {
                    self.show_doctor = false;
                    return Vec::new();
                }
            }
        }
        if self.show_plan_modal {
            return self.plan_modal_key(key);
        }
        if self.graph_modal.is_some() {
            return self.graph_modal_key(key);
        }
        if self.collab_modal.is_some() {
            return self.collab_modal_key(key);
        }
        if self.image_preview_idx.is_some() {
            self.image_preview_key(key);
            return Vec::new();
        }
        if self.permission.is_some() {
            return self.permission_key(key);
        }
        if self.question_prompt.is_some() {
            return self.question_key(key);
        }
        if self.subagent_tree.is_some() {
            return self.subagent_tree_key(key);
        }
        if self.changes_modal.is_some() {
            return self.changes_modal_key(key);
        }
        if self.inbox_modal.is_some() {
            return self.inbox_modal_key(key);
        }
        if self.compare_modal.is_some() {
            return self.compare_modal_key(key);
        }
        if self.diff_viewer.is_some() {
            return self.diff_viewer_key(key);
        }
        if self.picker.is_some() {
            return self.picker_key(key);
        }
        if self.show_status {
            match key.code {
                KeyCode::Up | KeyCode::Char('k') => {
                    self.status_scroll = self.status_scroll.saturating_sub(1);
                    return Vec::new();
                }
                KeyCode::Down | KeyCode::Char('j') => {
                    self.status_scroll = self.status_scroll.saturating_add(1);
                    return Vec::new();
                }
                KeyCode::PageUp => {
                    self.status_scroll = self.status_scroll.saturating_sub(8);
                    return Vec::new();
                }
                KeyCode::PageDown => {
                    self.status_scroll = self.status_scroll.saturating_add(8);
                    return Vec::new();
                }
                KeyCode::Home => {
                    self.status_scroll = 0;
                    return Vec::new();
                }
                KeyCode::Esc => {
                    self.show_status = false;
                    self.status_scroll = 0;
                    return Vec::new();
                }
                _ => {
                    self.show_status = false;
                    self.status_scroll = 0;
                }
            }
        }
        if self.show_help || self.show_overview || self.show_usage {
            let was_usage = self.show_usage;
            self.show_help = false;
            self.show_overview = false;
            self.show_usage = false;
            if key.code == KeyCode::Esc {
                return Vec::new();
            }
            if was_usage && matches!(key.code, KeyCode::Char('s')) {
                self.show_status = true;
                self.status_scroll = 0;
                return Vec::new();
            }
            if was_usage && matches!(key.code, KeyCode::Char('c')) {
                if let Some(recap) = self.build_session_recap() {
                    self.session_recap = Some(recap);
                    self.transcript_revision = self.transcript_revision.wrapping_add(1);
                    self.pin_transcript_tail();
                    self.notice = "Pinned session recap at transcript tail (/compact clear dismisses).".into();
                }
                return Vec::new();
            }
        }
        if self.find_editing {
            return self.find_key(key);
        }
        if self.sidebar_focused {
            return self.sidebar_key(key);
        }
        if self.route == Route::ThisComputer && self.bento.is_active() {
            match self.bento.focus {
                crate::bento::BentoFocus::Pty => return self.bento_pty_key(key),
                crate::bento::BentoFocus::Git => return self.bento_git_key(key),
                crate::bento::BentoFocus::Agent => {}
            }
        }
        match (key.modifiers, key.code) {
            (modifiers, KeyCode::Char('j')) if modifiers.contains(KeyModifiers::CONTROL) => self.draft.insert("\n"),
            (modifiers, KeyCode::Char('a')) if modifiers.contains(KeyModifiers::CONTROL) => self.draft.home(),
            (modifiers, KeyCode::Char('e')) if modifiers.contains(KeyModifiers::CONTROL) => self.draft.end(),
            (modifiers, KeyCode::Char('w')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.draft.delete_word();
                self.completion = 0;
                self.popup_dismissed = false;
            }
            (modifiers, KeyCode::Char('d')) if modifiers.contains(KeyModifiers::ALT) => {
                self.draft.delete_word_forward();
                self.completion = 0;
                self.popup_dismissed = false;
            }
            (modifiers, KeyCode::Char('z' | 'Z'))
                if (modifiers.contains(KeyModifiers::SUPER) && modifiers.contains(KeyModifiers::SHIFT)) =>
            {
                self.draft.redo();
                self.completion = 0;
            }
            (modifiers, KeyCode::Char('y')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.draft.redo();
                self.completion = 0;
            }
            (modifiers, KeyCode::Char('z' | '_'))
                if modifiers.intersects(KeyModifiers::SUPER | KeyModifiers::CONTROL) =>
            {
                self.draft.undo();
                self.completion = 0;
            }
            (modifiers, KeyCode::Char('k'))
                if modifiers.contains(KeyModifiers::SUPER)
                    || (modifiers.contains(KeyModifiers::CONTROL) && self.draft.text.is_empty()) =>
            {
                self.open_palette();
            }
            (modifiers, KeyCode::Char('k')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.draft.kill_to_end();
                self.completion = 0;
                self.popup_dismissed = false;
            }
            (modifiers, KeyCode::Left) if modifiers.contains(KeyModifiers::SUPER) => self.draft.home(),
            (modifiers, KeyCode::Right) if modifiers.contains(KeyModifiers::SUPER) => self.draft.end(),
            (modifiers, KeyCode::Left) if modifiers.intersects(KeyModifiers::ALT | KeyModifiers::CONTROL) => {
                self.draft.word_left();
            }
            (modifiers, KeyCode::Right) if modifiers.intersects(KeyModifiers::ALT | KeyModifiers::CONTROL) => {
                self.draft.word_right();
            }
            (modifiers, KeyCode::Char('b')) if modifiers.contains(KeyModifiers::ALT) => self.draft.word_left(),
            (modifiers, KeyCode::Char('f')) if modifiers.contains(KeyModifiers::ALT) => self.draft.word_right(),
            (modifiers, KeyCode::Char('m')) if modifiers.contains(KeyModifiers::ALT) => {
                self.open_config(Some("model"));
            }
            (modifiers, KeyCode::Char('u')) if modifiers.contains(KeyModifiers::ALT) => {
                self.show_usage = !self.show_usage;
            }
            (modifiers, KeyCode::Char('a')) if modifiers.contains(KeyModifiers::ALT) => {
                self.open_subagent_tree();
            }
            (modifiers, KeyCode::Char('w')) if modifiers.contains(KeyModifiers::ALT) => {
                self.toggle_worktree_isolation(None);
            }
            (modifiers, KeyCode::Char('g')) if modifiers.contains(KeyModifiers::ALT) => {
                return self.open_changes_modal();
            }
            (modifiers, KeyCode::Char('i')) if modifiers.contains(KeyModifiers::ALT) => {
                self.open_inbox_modal();
            }
            (modifiers, KeyCode::Char('c')) if modifiers.contains(KeyModifiers::ALT) => {
                return self.open_compare_modal();
            }
            (modifiers, KeyCode::Char('s')) if modifiers.contains(KeyModifiers::ALT) => {
                return self.open_symbols_picker("");
            }
            (modifiers, KeyCode::Char('\\')) if modifiers.contains(KeyModifiers::ALT) => {
                self.toggle_split_view("");
            }
            (modifiers, KeyCode::Char(']')) if modifiers.contains(KeyModifiers::ALT) => {
                return self.cycle_split_pane_focus();
            }
            (modifiers, KeyCode::Char('b')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.toggle_or_focus_sidebar();
            }
            (modifiers, KeyCode::Char('l')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.open_links();
            }
            (modifiers, KeyCode::Char('f')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.find_editing = true;
                if self.find_query.is_none() {
                    self.find_query = Some(String::new());
                }
            }
            (modifiers, KeyCode::Char('x')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.request_external_editor = true;
            }
            (modifiers, KeyCode::Char('v')) if modifiers.contains(KeyModifiers::CONTROL) => {
                return self.paste_clipboard_image();
            }
            (modifiers, KeyCode::Char(d @ '1'..='9')) if modifiers.contains(KeyModifiers::ALT) => {
                let idx = (d as usize) - ('1' as usize);
                if self.route == Route::ThisComputer && self.tasks.is_empty() && self.selected.is_none() && idx < 4 {
                    return self.trigger_starter_mission(idx + 1);
                }
                return self.activate_sidebar_slot(idx);
            }
            (_, KeyCode::BackTab) => {
                return self.cycle_mode();
            }
            (modifiers, KeyCode::Char('p'))
                if modifiers.contains(KeyModifiers::CONTROL) && modifiers.contains(KeyModifiers::SHIFT) =>
            {
                self.open_palette();
            }
            (modifiers, KeyCode::Char('p')) if modifiers.contains(KeyModifiers::CONTROL) => match self.route {
                Route::LocalCrew => self.open_members(),
                Route::ThisComputer => self.open_providers(),
            },
            (modifiers, KeyCode::Char('o')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.show_activity = !self.show_activity;
                self.transcript_revision = self.transcript_revision.wrapping_add(1);
            }
            (modifiers, KeyCode::Char('g')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.toggle_next_process_run();
            }
            (modifiers, KeyCode::Char('s')) if modifiers.contains(KeyModifiers::CONTROL) => self.open_sessions(),
            (modifiers, KeyCode::Char('n')) if modifiers.contains(KeyModifiers::CONTROL) => {
                return self.start_new_conversation();
            }
            (modifiers, KeyCode::Char('t')) if modifiers.contains(KeyModifiers::CONTROL) => self.open_routes(),
            (modifiers, KeyCode::Char('u')) if modifiers.contains(KeyModifiers::CONTROL) => {
                // macOS terminals (Warp, iTerm2, Terminal.app) emit Ctrl+U (`\x15`) on Command+Delete!
                // When typing in the composer, kill back to line start; when composer is empty, scroll up.
                if !self.draft.text.is_empty() && self.draft.cursor > 0 {
                    self.draft.kill_to_start();
                    self.completion = 0;
                    self.popup_dismissed = false;
                } else {
                    if self.scroll == 0 {
                        self.follow_transcript = false;
                    }
                    self.scroll = self.scroll.saturating_add(10);
                }
            }
            (modifiers, KeyCode::Char('d')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.scroll = self.scroll.saturating_sub(10);
                if self.scroll == 0 {
                    self.follow_transcript = true;
                }
            }
            (_, KeyCode::F(1)) => self.open_routes(),
            (_, KeyCode::F(2)) => match self.route {
                Route::LocalCrew => self.open_members(),
                Route::ThisComputer => self.open_providers(),
            },
            (_, KeyCode::F(3)) => self.open_config(Some("mode")),
            (_, KeyCode::F(4)) => self.open_config(Some("model")),
            (_, KeyCode::F(5)) => self.open_config(Some("reasoning")),
            (_, KeyCode::F(6)) => self.open_config(Some("workflow")),
            (_, KeyCode::F(7)) => {
                self.show_activity = !self.show_activity;
                self.transcript_revision = self.transcript_revision.wrapping_add(1);
            }
            (_, KeyCode::F(8)) => self.toggle_next_process_run(),
            (modifiers, KeyCode::Enter) if modifiers.intersects(KeyModifiers::SHIFT | KeyModifiers::ALT) => {
                self.draft.insert("\n");
            }
            (_, KeyCode::Enter) => {
                self.popup_dismissed = false;
                return self.submit();
            }
            (modifiers, KeyCode::Backspace) if modifiers.contains(KeyModifiers::SUPER) => {
                if self.draft.text.is_empty() && !self.draft_images.is_empty() {
                    let idx = self.draft_images.len();
                    self.draft_images.pop();
                    self.notice = format!("Removed [Image #{idx}].");
                } else {
                    self.draft.kill_to_start();
                    self.completion = 0;
                    self.popup_dismissed = false;
                }
            }
            (modifiers, KeyCode::Backspace) if modifiers.intersects(KeyModifiers::ALT | KeyModifiers::CONTROL) => {
                if self.draft.text.is_empty() && !self.draft_images.is_empty() {
                    let idx = self.draft_images.len();
                    self.draft_images.pop();
                    self.notice = format!("Removed [Image #{idx}].");
                } else {
                    self.draft.delete_word();
                    self.completion = 0;
                    self.popup_dismissed = false;
                }
            }
            (_, KeyCode::Backspace) => {
                if self.draft.text.is_empty() && !self.subagent_path.is_empty() {
                    self.pop_subagent_view();
                } else if self.draft.text.is_empty() && !self.draft_images.is_empty() {
                    let idx = self.draft_images.len();
                    self.draft_images.pop();
                    self.notice = format!("Removed [Image #{idx}].");
                } else {
                    self.draft.backspace();
                    self.completion = 0;
                    self.popup_dismissed = false;
                }
            }
            (modifiers, KeyCode::Delete) if modifiers.contains(KeyModifiers::SUPER) => {
                self.draft.kill_to_end();
                self.completion = 0;
                self.popup_dismissed = false;
            }
            (modifiers, KeyCode::Delete) if modifiers.intersects(KeyModifiers::ALT | KeyModifiers::CONTROL) => {
                self.draft.delete_word_forward();
                self.completion = 0;
                self.popup_dismissed = false;
            }
            (_, KeyCode::Delete) => {
                self.draft.delete();
                self.completion = 0;
                self.popup_dismissed = false;
            }
            (_, KeyCode::Left) => self.draft.left(),
            (_, KeyCode::Right) => self.draft.right(),
            (modifiers, KeyCode::Home) if modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) => {
                self.scroll_to_top();
            }
            (modifiers, KeyCode::End) if modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) => {
                self.scroll_to_bottom();
            }
            (modifiers, KeyCode::Char('<')) if modifiers.contains(KeyModifiers::ALT) => {
                self.scroll_to_top();
            }
            (modifiers, KeyCode::Char('>')) if modifiers.contains(KeyModifiers::ALT) => {
                self.scroll_to_bottom();
            }
            (_, KeyCode::Home) => self.draft.home(),
            (_, KeyCode::End) => self.draft.end(),
            (modifiers, KeyCode::Up) if modifiers.intersects(KeyModifiers::SHIFT | KeyModifiers::ALT) => {
                self.scroll_transcript_by(3);
            }
            (modifiers, KeyCode::Down) if modifiers.intersects(KeyModifiers::SHIFT | KeyModifiers::ALT) => {
                self.scroll_transcript_by(-3);
            }
            (_, KeyCode::PageUp) => {
                self.scroll_transcript_by(10);
            }
            (_, KeyCode::PageDown) => {
                self.scroll_transcript_by(-10);
            }
            (_, KeyCode::Up) if !self.completions().is_empty() => self.completion = self.completion.saturating_sub(1),
            (_, KeyCode::Down) if !self.completions().is_empty() => {
                self.completion = (self.completion + 1).min(self.completions().len() - 1);
            }
            (_, KeyCode::Up) if !self.mention_completions().is_empty() => {
                self.completion = self.completion.saturating_sub(1);
            }
            (_, KeyCode::Down) if !self.mention_completions().is_empty() => {
                self.completion = (self.completion + 1).min(self.mention_completions().len() - 1);
            }
            (_, KeyCode::Up) if !self.context_completions().is_empty() => {
                self.completion = self.completion.saturating_sub(1);
            }
            (_, KeyCode::Down) if !self.context_completions().is_empty() => {
                self.completion = (self.completion + 1).min(self.context_completions().len() - 1);
            }
            (_, KeyCode::Up)
                if !self.prompt_history.is_empty() && (self.draft.text.is_empty() || self.history_cursor.is_some()) =>
            {
                let next = match self.history_cursor {
                    None => self.prompt_history.len() - 1,
                    Some(pos) => pos.saturating_sub(1),
                };
                self.history_cursor = Some(next);
                self.draft.replace(self.prompt_history[next].clone());
            }
            (_, KeyCode::Down) if self.history_cursor.is_some() => {
                let pos = self.history_cursor.unwrap();
                if pos + 1 < self.prompt_history.len() {
                    let next = pos + 1;
                    self.history_cursor = Some(next);
                    self.draft.replace(self.prompt_history[next].clone());
                } else {
                    self.history_cursor = None;
                    self.draft.replace("");
                }
            }
            (_, KeyCode::Tab) => {
                if let Some((name, _)) = self.completions().get(self.completion) {
                    self.draft.replace(format!("/{name}"));
                    self.completion = 0;
                } else if let Some(path) = self.mention_completions().get(self.completion).cloned() {
                    self.apply_mention_completion(&path);
                } else if let Some(&(ctx, _)) = self.context_completions().get(self.completion) {
                    self.apply_context_completion(ctx);
                }
            }
            (_, KeyCode::Esc) => {
                if !self.completions().is_empty()
                    || !self.mention_completions().is_empty()
                    || !self.context_completions().is_empty()
                {
                    self.popup_dismissed = true;
                } else if self.find_query.is_some() && self.draft.text.is_empty() {
                    self.find_query = None;
                    self.find_editing = false;
                    self.transcript_revision = self.transcript_revision.wrapping_add(1);
                } else if !self.subagent_path.is_empty() && self.draft.text.is_empty() {
                    self.pop_subagent_view();
                } else {
                    self.notice.clear();
                    self.scroll = 0;
                    self.follow_transcript = true;
                    self.history_cursor = None;
                }
            }
            (modifiers, KeyCode::Char(c))
                if !modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT | KeyModifiers::SUPER) =>
            {
                self.draft.insert(&c.to_string());
                self.completion = 0;
                self.popup_dismissed = false;
                self.history_cursor = None;
                if c == ' ' && self.draft_looks_like_inline_drop() {
                    let drop_cmds = self.absorb_inline_dropped_paths(false);
                    if !drop_cmds.is_empty() || self.draft.text.starts_with("[Image #") {
                        return drop_cmds;
                    }
                }
                if (c == '@' || self.active_mention().is_some())
                    && let Some(cmd) = self.ensure_project_files()
                {
                    return vec![cmd];
                }
            }
            _ => {}
        }
        Vec::new()
    }

    fn draft_looks_like_inline_drop(&self) -> bool {
        let t = self.draft.text.trim_start();
        t.starts_with('/')
            || t.starts_with("~/")
            || t.starts_with('\'')
            || t.starts_with('"')
            || t.starts_with("file://")
    }

    fn absorb_inline_dropped_paths(&mut self, sync_load_image: bool) -> Vec<RuntimeCommand> {
        if !self.draft_looks_like_inline_drop() {
            return Vec::new();
        }
        let raw = self.draft.text.clone();
        let Some((items, trailing)) =
            crate::onboard::split_leading_dropped_items(&raw, self.canon_project_root.as_deref())
        else {
            return Vec::new();
        };
        let mut effects = Vec::new();
        let mut attached_labels = Vec::new();
        let mut rejected_msg = None;
        self.draft.replace("");
        for item in items {
            self.apply_dropped_item(item, &mut effects, &mut attached_labels, &mut rejected_msg, sync_load_image);
        }
        if !trailing.is_empty() {
            self.draft.insert(&trailing);
        }
        if !attached_labels.is_empty() {
            let summary = format!("Attached {}", attached_labels.join(", "));
            self.notice = format!("{summary} · press Enter to send or /clear-attachments to remove.");
            if attached_labels.iter().any(|l| l.starts_with('@'))
                && let Some(cmd) = self.ensure_project_files()
            {
                effects.push(cmd);
            }
        } else if let Some(err) = rejected_msg {
            self.draft.replace(raw);
            self.notice = err;
        }
        effects
    }

    fn submit(&mut self) -> Vec<RuntimeCommand> {
        let _ = self.absorb_inline_dropped_paths(true);
        let text = self.draft.text.trim().to_string();
        if text.is_empty() && self.draft_images.is_empty() && self.draft_files.is_empty() {
            return Vec::new();
        }
        if let Some(shell_cmd) = text.strip_prefix('!').filter(|_| !text.contains('\n')) {
            let cmd = shell_cmd.trim();
            if cmd.is_empty() {
                self.notice = "Usage: !<command> — run a quick shell command in this workspace.".into();
                return Vec::new();
            }
            self.record_prompt_history(&text);
            self.draft.replace("");
            let id = self.next_shell_id;
            self.next_shell_id += 1;
            if self.shell_runs.len() >= 25 {
                self.shell_runs.remove(0);
            }
            self.shell_runs.push(ShellRun {
                id,
                route: self.route,
                command: cmd.to_owned(),
                output: String::new(),
                running: true,
                exit_code: None,
                duration_ms: 0,
                timed_out: false,
            });
            self.transcript_revision = self.transcript_revision.wrapping_add(1);
            self.pin_transcript_tail();
            self.notice = format!("Running `! {}`… (Ctrl+C to stop)", truncate_chars(cmd, 42));
            return vec![RuntimeCommand::RunShell { id, command: cmd.to_owned() }];
        }
        if let Some(command) = text.strip_prefix('/').filter(|_| !text.contains('\n')) {
            let (name, argument) = command.split_once(char::is_whitespace).unwrap_or((command, ""));
            if !name.is_empty() && !name.contains('/') && !name.contains('\\') {
                let argument = argument.trim();
                return self.submit_slash_command(name, argument, &text);
            }
        }
        self.send(text)
    }

    fn submit_slash_command(&mut self, name: &str, argument: &str, full_text: &str) -> Vec<RuntimeCommand> {
        {
            match name {
                "help" => self.show_help = true,
                "details" => {
                    self.show_activity = !self.show_activity;
                    self.transcript_revision = self.transcript_revision.wrapping_add(1);
                }
                "diff" => {
                    self.draft.replace("");
                    self.notice = "Loading git diff…".into();
                    if let Some(ref id) = self.selected {
                        return vec![RuntimeCommand::LoadTaskDiff { task: Some(id.clone()) }];
                    }
                    return vec![RuntimeCommand::LoadDiff];
                }
                "copy" => {
                    self.copy_last_reply();
                }
                "edit" => {
                    self.request_external_editor = true;
                }
                "image" => {
                    if argument.eq_ignore_ascii_case("clear") {
                        let removed = self.draft_images.len();
                        self.draft_images.clear();
                        self.pending_drop_images = 0;
                        self.notice = if removed == 0 {
                            "No attached images to clear.".into()
                        } else {
                            format!("Cleared {removed} attached image(s).")
                        };
                    } else if argument.is_empty() {
                        self.draft.replace("");
                        return self.paste_clipboard_image();
                    } else {
                        match self.attach_workspace_image(argument) {
                            Ok(msg) => self.notice = msg,
                            Err(err) => {
                                self.notice = err;
                                return Vec::new();
                            }
                        }
                    }
                }
                "attach" => {
                    let Some(run) = self
                        .shell_runs
                        .iter()
                        .rev()
                        .find(|r| !r.running && r.route == self.route)
                        .or_else(|| self.shell_runs.iter().rev().find(|r| !r.running))
                    else {
                        self.notice = "Run a `! <command>` first, then /attach adds its output to your draft.".into();
                        return Vec::new();
                    };
                    let snippet = truncate_chars(&run.output, 8192);
                    let body = if snippet.trim().is_empty() {
                        format!("```sh\n$ {}\n# (exit {})\n```\n", run.command, run.exit_code.unwrap_or(0))
                    } else {
                        format!("```sh\n$ {}\n{}\n```\n", run.command, snippet.trim_end())
                    };
                    self.draft.replace(body);
                    self.draft.end();
                    self.notice =
                        "Attached latest `!` shell output to draft · add your prompt below and press Enter.".into();
                    return Vec::new();
                }
                "compact" => {
                    if argument.eq_ignore_ascii_case("clear") {
                        self.session_recap = None;
                        self.transcript_revision = self.transcript_revision.wrapping_add(1);
                        self.notice = "Cleared session recap banner.".into();
                    } else if let Some(recap) = self.build_session_recap() {
                        self.session_recap = Some(recap);
                        self.transcript_revision = self.transcript_revision.wrapping_add(1);
                        self.pin_transcript_tail();
                        self.notice = "Pinned session recap at transcript tail (/compact clear dismisses).".into();
                    } else {
                        self.notice = "Start or open a conversation first before creating a /compact recap.".into();
                        return Vec::new();
                    }
                }
                "sidebar" => match argument.trim() {
                    "hide" | "off" => {
                        self.sidebar_focused = false;
                        self.show_sidebar = false;
                        self.notice = "Sessions rail hidden (/sidebar or Ctrl+B to show & focus).".into();
                    }
                    "focus" => {
                        self.show_sidebar = true;
                        let targets = self.sidebar_targets();
                        if !targets.is_empty() {
                            self.sidebar_focused = true;
                            self.sidebar_selected = targets.iter().position(|t| t.active).unwrap_or(0);
                            self.notice =
                                "Sessions rail focused · ↑↓ navigate · Enter open · Esc composer · Ctrl+B hide".into();
                        } else {
                            self.notice = "No saved sessions yet to focus in the rail.".into();
                        }
                    }
                    _ => self.toggle_or_focus_sidebar(),
                },
                "links" => {
                    self.open_links();
                }
                "find" => {
                    if argument.is_empty() {
                        self.find_editing = true;
                        self.find_query = Some(String::new());
                    } else {
                        self.find_editing = false;
                        self.find_query = Some(argument.to_owned());
                        self.transcript_revision = self.transcript_revision.wrapping_add(1);
                    }
                }
                "top" => {
                    self.scroll_to_top();
                    self.notice = "Jumped to the start of the conversation · Alt+> or /bottom to follow live.".into();
                }
                "bottom" => {
                    self.scroll_to_bottom();
                    self.notice = "Following live transcript.".into();
                }
                "themes" => {
                    self.open_theme_picker();
                    return Vec::new();
                }
                "theme" => {
                    let arg = argument.trim().to_ascii_lowercase();
                    if matches!(arg.as_str(), "list" | "picker" | "select") {
                        self.open_theme_picker();
                        return Vec::new();
                    }
                    self.theme = if arg.is_empty() {
                        self.theme.toggled()
                    } else if matches!(arg.as_str(), "next" | "cycle") {
                        self.theme.next_in_cycle()
                    } else if let Some(parsed) = ThemeMode::parse(&arg) {
                        parsed
                    } else {
                        self.notice = "Usage: /theme [dark|light|harbor-night|solarized-dark|solarized-light|dark-hc|picker|next]".into();
                        return Vec::new();
                    };
                    self.transcript_revision = self.transcript_revision.wrapping_add(1);
                    self.notice = format!("Theme switched to {} ({}).", self.theme.display_name(), self.theme.as_str());
                }
                "status" => {
                    self.show_status = true;
                    self.status_scroll = 0;
                }
                "usage" => {
                    self.show_usage = true;
                }
                "overview" => self.show_overview = true,
                "route" => self.open_routes(),
                "retry" | "refresh" => {
                    self.draft.replace("");
                    return self.retry();
                }
                "connect" | "disconnect" => {
                    if self.busy() {
                        self.notice = "Wait for the pending operation before changing connection.".into();
                        return Vec::new();
                    }
                    if self.route == Route::LocalCrew {
                        self.draft.replace("");
                        self.crew_busy = true;
                        self.crew_observe = name == "connect";
                        return vec![RuntimeCommand::Crew(if name == "connect" {
                            CrewCommand::Connect
                        } else {
                            CrewCommand::Disconnect
                        })];
                    }
                    self.notice = "Connection commands belong to Local Crew. Choose it with F1.".into();
                }
                "member" => self.open_members(),
                "answer" => {
                    if self.route != Route::LocalCrew {
                        self.notice = "/answer applies to pending Crew approvals and questions.".into();
                        return Vec::new();
                    }
                    self.crew_dismissed_asks.clear();
                    self.sync_question();
                    if self.question_prompt.is_none() {
                        self.notice = "No open Crew approvals or questions waiting right now.".into();
                    }
                }
                "acknowledge" if self.route == Route::LocalCrew && !self.busy() => {
                    if argument != "checked" {
                        self.notice =
                            "Check the member inbox first, then use /acknowledge checked. Nothing is resent.".into();
                        return Vec::new();
                    }
                    let selected = self.crew_view.selected.as_ref().map(|member| member.id.as_str());
                    if let Some(record) = self
                        .crew_view
                        .records
                        .iter()
                        .rev()
                        .find(|record| record.uncertain && Some(record.member_id.as_str()) == selected)
                    {
                        let id = record.client_id.clone();
                        self.crew_busy = true;
                        self.draft.replace("");
                        return vec![RuntimeCommand::Crew(CrewCommand::Acknowledge(id))];
                    }
                    self.notice = "No selected member has an unknown submission outcome.".into();
                }
                "agent" => self.open_providers(),
                "mode" | "model" | "reasoning" | "workflow" => self.open_config(Some(name)),
                "config" => self.open_config(None),
                "sessions" => self.open_sessions(),
                "palette" => self.open_palette(),
                "import" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/import applies to local CLI sessions on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    self.open_external_sessions();
                    self.notice = "Scanning Codex, Cursor and OpenCode CLI transcripts…".into();
                    return vec![RuntimeCommand::DiscoverExternalSessions];
                }
                "fork" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/fork applies to local conversations on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let Some(task) = self.task() else {
                        self.notice = "Open or start a local conversation first.".into();
                        return Vec::new();
                    };
                    if matches!(task.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput) {
                        self.notice = "Wait for this turn to finish before forking.".into();
                        return Vec::new();
                    }
                    if !task.capabilities.fork {
                        self.notice = format!(
                            "{} has not advertised session/fork for this conversation.",
                            self.provider_display_name(&task.provider)
                        );
                        return Vec::new();
                    }
                    let turns = if argument.is_empty() {
                        None
                    } else if let Ok(n) = argument.parse::<u32>() {
                        Some(n)
                    } else {
                        self.notice = "Usage: /fork [turns_to_keep]".into();
                        return Vec::new();
                    };
                    let id = task.id.clone();
                    self.draft.replace("");
                    self.notice = "Forking conversation…".into();
                    return vec![RuntimeCommand::Fork { task: id, turns }];
                }
                "tree" | "subagents" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!(
                            "/tree inspects local subagents & parallel sessions on {}.",
                            Route::ThisComputer.label()
                        );
                        return Vec::new();
                    }
                    self.draft.replace("");
                    self.open_subagent_tree();
                    return Vec::new();
                }
                "back" | "parent" => {
                    self.draft.replace("");
                    if !self.subagent_path.is_empty() {
                        self.pop_subagent_view();
                    } else {
                        self.notice = "Already at root conversation.".into();
                    }
                    return Vec::new();
                }
                "prune" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/prune applies to local worktrees on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let force = matches!(argument.to_ascii_lowercase().as_str(), "--force" | "force");
                    self.draft.replace("");
                    self.notice = "Pruning orphaned & finished clean worktrees…".into();
                    return vec![RuntimeCommand::PruneWorktrees { force }];
                }
                "worktree" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/worktree applies to local tasks on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let lower = argument.to_ascii_lowercase();
                    if matches!(lower.as_str(), "clean" | "prune" | "clean --force" | "prune --force") {
                        let force = lower.contains("force");
                        self.draft.replace("");
                        self.notice = "Pruning orphaned & finished clean worktrees…".into();
                        return vec![RuntimeCommand::PruneWorktrees { force }];
                    }
                    let desired = match lower.as_str() {
                        "" => None,
                        "on" | "true" | "1" | "worktree" => Some(Isolation::Worktree),
                        "off" | "false" | "0" | "local" => Some(Isolation::Local),
                        _ => {
                            self.notice = "Usage: /worktree [on|off|clean [--force]] (Alt+W toggles)".into();
                            return Vec::new();
                        }
                    };
                    self.draft.replace("");
                    self.toggle_worktree_isolation(desired);
                    return Vec::new();
                }
                "changes" => {
                    self.draft.replace("");
                    return self.open_changes_modal();
                }
                "apply" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/apply applies to local worktree tasks on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let Some(task) = self.task() else {
                        self.notice = "Open a worktree session first.".into();
                        return Vec::new();
                    };
                    if task.isolation != Isolation::Worktree {
                        self.notice = "This session runs directly in the local checkout (nothing to /apply).".into();
                        return Vec::new();
                    }
                    let id = task.id.clone();
                    let rel_paths = (!argument.is_empty()).then(|| vec![argument.to_owned()]);
                    self.draft.replace("");
                    self.notice = "Applying worktree changes into local checkout…".into();
                    return vec![RuntimeCommand::AcceptChanges { task: id, rel_paths }];
                }
                "revert" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/revert applies to local tasks on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let Some(task) = self.task() else {
                        self.notice = "Open a local session first.".into();
                        return Vec::new();
                    };
                    let id = task.id.clone();
                    let rel_paths = (!argument.is_empty()).then(|| vec![argument.to_owned()]);
                    self.draft.replace("");
                    self.notice = "Reverting task file changes…".into();
                    return vec![RuntimeCommand::RevertChanges { task: id, rel_paths, since_start: true }];
                }
                "spawn" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/spawn runs local agents on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    return self.handle_spawn_slash(argument);
                }
                "fanout" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/fanout runs local agents on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    return self.handle_fanout_slash(argument);
                }
                "mcp" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/mcp applies to local agents on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    self.open_mcp_picker();
                    return Vec::new();
                }
                "skills" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/skills applies to local agents on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    let provider = self.provider.clone();
                    let task = self.selected.clone();
                    self.open_skills_picker();
                    return vec![RuntimeCommand::DiscoverCommands { provider, task }];
                }
                "hooks" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/hooks applies to local agents on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    return self.handle_hooks_slash(argument);
                }
                "symbols" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/symbols applies to local workspaces on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    return self.open_symbols_picker(argument);
                }
                "rules" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/rules applies to local workspaces on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    self.open_rules_picker();
                    return Vec::new();
                }
                "memory" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/memory applies to local workspaces on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.handle_memory_slash(argument);
                    return Vec::new();
                }
                "init" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/init applies to local workspaces on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.handle_init_slash(argument);
                    return Vec::new();
                }
                "onboard" | "tour" | "setup" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/onboard runs on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    return self.open_onboarding_wizard();
                }
                "doctor" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/doctor inspects local tools on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    self.show_doctor = true;
                    self.notice = "Scanning harnesses, git worktrees, OS sandbox & workspace rules…".into();
                    return vec![RuntimeCommand::RunDoctor];
                }
                "paste" => {
                    self.draft.replace("");
                    return self.paste_clipboard_image();
                }
                "files" | "clear-files" | "clear-attachments" => {
                    let removed_files = self.draft_files.len();
                    self.draft_files.clear();
                    let removed_imgs = if name == "clear-attachments" {
                        let n = self.draft_images.len();
                        self.draft_images.clear();
                        n
                    } else {
                        0
                    };
                    self.draft.replace("");
                    if removed_files == 0 && removed_imgs == 0 {
                        self.notice = "No attached files or images to clear.".into();
                    } else {
                        self.notice = format!(
                            "Cleared {removed_files} attached file(s){}.",
                            if removed_imgs > 0 { format!(" and {removed_imgs} image(s)") } else { String::new() }
                        );
                    }
                    return Vec::new();
                }
                "1" | "2" | "3" | "4" if argument.is_empty() => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("Starter missions run on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let num = name.parse::<usize>().unwrap_or(1);
                    self.draft.replace("");
                    return self.trigger_starter_mission(num);
                }
                "split" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/split tiles local agent sessions on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    self.toggle_split_view(argument);
                    return Vec::new();
                }
                "inbox" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/inbox inspects local agent approvals on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    self.open_inbox_modal();
                    return Vec::new();
                }
                "compare" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/compare compares local sessions on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    return self.open_compare_modal();
                }
                "review" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/review runs local diff reviews on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let focus = argument.to_owned();
                    self.draft.replace("");
                    return self.handle_review_slash(&focus);
                }
                "mr" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/mr opens merge requests from local branches on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let title = (!argument.is_empty()).then(|| argument.to_owned());
                    self.draft.replace("");
                    self.notice = "Pushing branch & creating/updating GitLab Merge Request via `glab`…".into();
                    return vec![RuntimeCommand::CreatePullRequest {
                        task: self.selected.clone(),
                        title,
                        prefer_forge: Some(crate::workflow::ForgeKind::GitLab),
                    }];
                }
                "pr" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/pr opens pull requests from local branches on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let title = (!argument.is_empty()).then(|| argument.to_owned());
                    self.draft.replace("");
                    self.notice = "Pushing branch & creating/updating Merge/Pull Request…".into();
                    return vec![RuntimeCommand::CreatePullRequest {
                        task: self.selected.clone(),
                        title,
                        prefer_forge: None,
                    }];
                }
                "issue" | "ticket" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/issue hydrates tickets into local worktrees on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let issue_ref = argument.trim().to_owned();
                    if issue_ref.is_empty() {
                        self.notice =
                            "Usage: /issue <number-or-url> (fetches GitLab/GitHub issue spec & comments)".into();
                        return Vec::new();
                    }
                    self.draft.replace("");
                    self.notice = format!("Fetching issue `{issue_ref}` via `glab` / `gh`…");
                    return vec![RuntimeCommand::FetchIssue { task: self.selected.clone(), issue_ref }];
                }
                "review-mr" | "review-pr" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/review-mr inspects local repository MRs/PRs on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let mr_ref = (!argument.trim().is_empty()).then(|| argument.trim().to_owned());
                    self.draft.replace("");
                    self.notice = "Fetching open MR/PR review threads & diff via `glab` / `gh`…".into();
                    return vec![RuntimeCommand::FetchMrReview { task: self.selected.clone(), mr_ref }];
                }
                "plan" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!(
                            "/plan orchestrates step-by-step checkpointed execution on {}.",
                            Route::ThisComputer.label()
                        );
                        return Vec::new();
                    }
                    let spec = argument.to_owned();
                    self.draft.replace("");
                    return self.handle_plan_slash(&spec);
                }
                "preview" => {
                    self.draft.replace("");
                    self.open_image_preview(argument);
                    return Vec::new();
                }
                "debug" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/debug runs local workspace debuggers on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let spec = argument.trim().to_owned();
                    self.draft.replace("");
                    self.notice = if spec.is_empty() || spec.eq_ignore_ascii_case("adapters") {
                        "Probing installed `ide-dap` debug adapters…".into()
                    } else {
                        format!("Running headless debug session `{spec}`…")
                    };
                    return vec![RuntimeCommand::RunDebug { task: self.selected.clone(), spec }];
                }
                "bus" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/bus coordinates local subagents on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let arg = argument.trim().to_owned();
                    self.draft.replace("");
                    return self.handle_bus_slash(&arg);
                }
                "graph" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/graph inspects local agents & repo on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let arg = argument.trim().to_owned();
                    self.draft.replace("");
                    return self.handle_graph_slash(&arg);
                }
                "locks" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/locks coordinates local worktrees on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let arg = argument.trim().to_owned();
                    self.draft.replace("");
                    return self.handle_locks_slash(&arg);
                }
                "watch" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/watch runs local dev watchers on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let arg = argument.trim().to_owned();
                    self.draft.replace("");
                    return self.handle_watch_slash(&arg);
                }
                "critique" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/critique reviews local workspace diffs on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let arg = argument.trim().to_owned();
                    self.draft.replace("");
                    return self.handle_critique_slash(&arg);
                }
                "bento" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/bento opens the Bento workspace on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let arg = argument.trim().to_owned();
                    self.draft.replace("");
                    return self.handle_bento_slash(&arg);
                }
                "term" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/term runs local PTY terminals on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let arg = argument.trim().to_owned();
                    self.draft.replace("");
                    return self.handle_term_slash(&arg);
                }
                "git" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/git inspects local worktrees on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let arg = argument.trim().to_owned();
                    self.draft.replace("");
                    return self.handle_git_slash(&arg);
                }
                "search" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/search indexes local workspace files on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let q = argument.to_owned();
                    self.draft.replace("");
                    return self.open_codebase_picker(&q);
                }
                "team" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!("/team orchestrates local worktrees on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let spec = argument.to_owned();
                    return self.handle_team_slash(&spec);
                }
                "ci-fix" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/ci-fix inspects local git branch CI on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    self.draft.replace("");
                    self.notice = "Inspecting GitHub Actions / GitLab CI status for current branch…".into();
                    return vec![RuntimeCommand::InspectCiFailures { auto_repair: true }];
                }
                "budget" => {
                    let arg = argument.to_owned();
                    self.draft.replace("");
                    match self.budget.apply_slash(&arg) {
                        Ok(msg) => self.notice = msg,
                        Err(err) => self.notice = err,
                    }
                    return self.enforce_budget_guardrails();
                }
                "export" => {
                    let arg = argument.to_owned();
                    self.draft.replace("");
                    match self.export_current_session(&arg) {
                        Ok(path) => self.notice = format!("✓ Exported redacted session replay to {}", path.display()),
                        Err(err) => self.notice = err,
                    }
                    return Vec::new();
                }
                "secret" => {
                    let arg = argument.to_owned();
                    // Clear draft immediately so secret values never persist in composer state or prompt history!
                    self.draft.replace("");
                    self.handle_secret_slash(&arg);
                    return Vec::new();
                }
                "sandbox" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/sandbox applies to local shell & hooks on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let arg = argument.to_owned();
                    self.draft.replace("");
                    return self.handle_sandbox_slash(&arg);
                }
                "desktop" => {
                    self.draft.replace("");
                    self.request_desktop_handoff = true;
                    return Vec::new();
                }
                "detach" => {
                    self.draft.replace("");
                    if self.attached_host {
                        self.should_quit = true;
                        self.notice = "Detaching from live workspace host (background session continues)…".into();
                    } else {
                        self.notice =
                            "Start a daemon with `coldwave agent --serve --bg`, then `coldwave agent --attach` to attach/detach."
                                .into();
                    }
                    return Vec::new();
                }
                "takeover" => {
                    self.draft.replace("");
                    self.writer_lease_holder = None;
                    self.reclaim_writer_lease = true;
                    self.notice = "Reclaimed exclusive writer lease for this terminal.".into();
                    return Vec::new();
                }
                "rewind" | "rollback" | "checkpoint" => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/rewind applies to local conversations on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let Some(task) = self.task() else {
                        self.notice = "Open or start a local conversation first.".into();
                        return Vec::new();
                    };
                    if matches!(task.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput) {
                        self.notice = "Stop or finish the current turn before rewinding.".into();
                        return Vec::new();
                    }
                    let total_turns = self
                        .root_entries()
                        .iter()
                        .filter(|e| matches!(e, AgentEntry::User { steered: false, .. }))
                        .count() as u32;
                    if total_turns == 0 {
                        self.notice = "No completed turns to rewind yet.".into();
                        return Vec::new();
                    }
                    let mut restore_code = name == "checkpoint";
                    let mut num_token: Option<&str> = None;
                    for tok in argument.split_whitespace() {
                        if matches!(tok, "--code" | "-c" | "code") {
                            restore_code = true;
                        } else if num_token.is_none() {
                            num_token = Some(tok);
                        } else {
                            self.notice = "Usage: /rewind [turns_to_drop] [--code]  (or /checkpoint [N])".into();
                            return Vec::new();
                        }
                    }
                    let drop_count = match num_token {
                        None => 1,
                        Some(tok) => match tok.parse::<u32>().map(|v| v.max(1)) {
                            Ok(n) => n,
                            Err(_) => {
                                self.notice = "Usage: /rewind [turns_to_drop] [--code]  (or /checkpoint [N])".into();
                                return Vec::new();
                            }
                        },
                    };
                    let keep = total_turns.saturating_sub(drop_count);
                    if keep > 0 && !task.capabilities.rollback {
                        self.notice = format!(
                            "{} does not support partial turn rollback (use /new or /handoff).",
                            self.provider_display_name(&task.provider)
                        );
                        return Vec::new();
                    }
                    let id = task.id.clone();
                    self.subagent_path.clear();
                    self.draft.replace("");
                    self.notice = if restore_code {
                        format!("Rewinding {drop_count} turn(s) and restoring tracked git checkpoint…")
                    } else {
                        format!("Rewinding {drop_count} turn(s)… (add --code or use /checkpoint to restore files too)")
                    };
                    return vec![RuntimeCommand::Rollback { task: id, turns: keep, restore_code }];
                }
                "handoff" => {
                    if self.route != Route::ThisComputer {
                        self.notice = format!(
                            "/handoff prepares a cross-harness continuation on {}.",
                            Route::ThisComputer.label()
                        );
                        return Vec::new();
                    }
                    if !argument.is_empty() {
                        let target = argument.to_ascii_lowercase();
                        if !supported_provider(&target) {
                            self.notice = "Usage: /handoff [codex|cursor|claude|opencode|copilot]".into();
                            return Vec::new();
                        }
                        self.draft.replace("");
                        return self.perform_handoff(&target);
                    }
                    self.draft.replace("");
                    self.open_handoff_picker();
                    return Vec::new();
                }
                "unqueue" => {
                    if self.route != Route::ThisComputer {
                        self.notice = "/unqueue applies to queued local follow-ups.".into();
                        return Vec::new();
                    }
                    let Some(task) = self.task() else {
                        self.notice = "No active local conversation.".into();
                        return Vec::new();
                    };
                    let Some(last) = task.queue.last() else {
                        self.notice = "No queued follow-up messages.".into();
                        return Vec::new();
                    };
                    let task_id = task.id.clone();
                    let queued_id = last.id.clone();
                    self.draft.replace("");
                    return vec![RuntimeCommand::Unqueue { task: task_id, queued: queued_id }];
                }
                "continue" => {
                    let query = (!argument.is_empty()).then_some(argument);
                    self.draft.replace("");
                    return self.continue_latest(query);
                }
                "new" => {
                    return self.start_new_conversation();
                }
                "cancel" => {
                    self.draft.replace("");
                    return self.cancel();
                }
                "quit" => self.should_quit = true,
                "steer" if !argument.is_empty() => {
                    if self.route != Route::ThisComputer {
                        self.notice =
                            format!("/steer only applies to a running local turn on {}.", Route::ThisComputer.label());
                        return Vec::new();
                    }
                    let Some(task) = self.selected.clone() else {
                        self.notice = "No active local turn to steer.".into();
                        return Vec::new();
                    };
                    if !self.busy() {
                        return self.send(argument.to_string());
                    }
                    let files = self
                        .draft_mentions()
                        .into_iter()
                        .map(|rel| std::path::Path::new(&self.project).join(rel))
                        .collect();
                    let images = std::mem::take(&mut self.draft_images);
                    self.draft.replace("");
                    self.notice = "Steering running turn…".into();
                    return vec![RuntimeCommand::Steer { task, text: argument.to_string(), files, images }];
                }
                "steer" => {
                    self.notice = "Usage: /steer <guidance for the running turn>".into();
                    return Vec::new();
                }
                "send" if !argument.is_empty() => return self.send(argument.to_string()),
                "send" => {
                    self.notice = "Usage: /send <text or /agent-command>".into();
                    return Vec::new();
                }
                _ => {
                    if self.route == Route::ThisComputer
                        && let Some(skill) = self.skills.iter().find(|s| s.name == name).cloned()
                    {
                        let active_provider =
                            self.task().map(|t| t.provider.as_str()).unwrap_or(self.provider.as_str());
                        if active_provider == "claude" && skill.source_label.contains(".claude") {
                            return self.send(full_text.to_owned());
                        }
                        return self.send(skill.expand_prompt(argument));
                    }
                    let advertised = self.task().map(|task| &task.commands).or_else(|| {
                        self.providers
                            .iter()
                            .find(|provider| provider.id == self.provider)
                            .map(|provider| &provider.commands)
                    });
                    if self.route == Route::ThisComputer
                        && advertised.is_some_and(|commands| commands.iter().any(|command| command.name == name))
                    {
                        return self.send(full_text.to_owned());
                    }
                    let matches = self.completions();
                    if let Some((matched, _)) = matches.get(self.completion).cloned() {
                        self.completion = 0;
                        let run_immediately = matches!(
                            matched.as_str(),
                            "connect"
                                | "disconnect"
                                | "member"
                                | "answer"
                                | "workspace"
                                | "route"
                                | "sessions"
                                | "continue"
                                | "new"
                                | "help"
                                | "status"
                                | "usage"
                                | "overview"
                                | "refresh"
                                | "retry"
                                | "doctor"
                                | "onboard"
                                | "palette"
                                | "themes"
                                | "theme"
                                | "diff"
                                | "changes"
                                | "tree"
                                | "subagents"
                                | "inbox"
                                | "compare"
                                | "mcp"
                                | "skills"
                                | "hooks"
                                | "rules"
                                | "copy"
                                | "details"
                                | "top"
                                | "bottom"
                                | "edit"
                                | "paste"
                                | "attach"
                                | "unqueue"
                                | "fork"
                                | "takeover"
                                | "detach"
                                | "desktop"
                                | "preview"
                                | "bus"
                                | "graph"
                                | "locks"
                                | "watch"
                                | "critique"
                                | "bento"
                                | "term"
                                | "git"
                        );
                        self.draft.replace(format!("/{matched}"));
                        if run_immediately {
                            return self.submit();
                        }
                    } else {
                        self.notice = "Unknown command. Use /help, or /send to pass text directly to the agent.".into();
                    }
                    return Vec::new();
                }
            }
            self.draft.replace("");
            Vec::new()
        }
    }

    fn record_prompt_history(&mut self, text: &str) {
        if !text.trim().is_empty() && self.prompt_history.last().map(String::as_str) != Some(text) {
            self.prompt_history.push(text.to_owned());
            if self.prompt_history.len() > 50 {
                self.prompt_history.remove(0);
            }
        }
        self.history_cursor = None;
    }

    fn restore_pending_submit(&mut self, expected_route: Route) {
        let Some((route, prompt)) = self.pending_submit.take() else {
            return;
        };
        if route == expected_route && !self.pending_submit_images.is_empty() {
            let mut restored = std::mem::take(&mut self.pending_submit_images);
            restored.extend(std::mem::take(&mut self.draft_images));
            self.draft_images = restored;
        }
        if route == expected_route && !self.pending_submit_files.is_empty() {
            let mut restored = std::mem::take(&mut self.pending_submit_files);
            restored.extend(std::mem::take(&mut self.draft_files));
            self.draft_files = restored;
        }
        if self.route == route && route == expected_route {
            if self.draft.text.trim().is_empty() {
                self.draft.replace(prompt);
            } else if self.draft.text.trim() != prompt.trim() {
                self.draft.replace(format!("{prompt}\n{}", self.draft.text));
            }
        } else {
            let entry = self.route_drafts.entry(route).or_default();
            if entry.trim().is_empty() {
                *entry = prompt;
            }
        }
    }

    fn strip_bare_image_tags(text: &str) -> String {
        let mut rest = text.trim();
        while rest.starts_with("[Image #")
            && let Some(end) = rest.find(']')
            && end <= 28
        {
            rest = rest[end + 1..].trim_start();
        }
        if rest.is_empty() { String::new() } else { text.to_owned() }
    }

    fn format_nonlocal_payload_with_attachments(
        text: &str,
        images: &[AgentImage],
        ext_files: &[crate::onboard::ExternalFileAttachment],
    ) -> String {
        let mut out = text.trim().to_owned();
        for (idx, img) in images.iter().enumerate() {
            let n = idx + 1;
            let name = img.name.as_deref().unwrap_or("image.png");
            let dims = crate::onboard::cached_image_thumbnail(&img.data, 4, 2)
                .map(|g| format!(" · {}×{}", g.orig_width, g.orig_height))
                .unwrap_or_default();
            let rich_tag = format!("[Image #{n}: {name}{dims}]");
            let plain_tag = format!("[Image #{n}]");
            if out.contains(&plain_tag) {
                out = out.replacen(&plain_tag, &rich_tag, 1);
            } else if out.is_empty() {
                out = rich_tag;
            } else {
                out = format!("{rich_tag} {out}");
            }
        }
        if out.trim().is_empty() && !images.is_empty() {
            out = "See attached image(s).".into();
        }
        if !ext_files.is_empty() {
            let base = if out.trim().is_empty() { "Please inspect the attached file(s)." } else { out.as_str() };
            out = format!("{base}\n\n{}", crate::onboard::format_external_files_context(ext_files));
        }
        out
    }

    fn send(&mut self, text: String) -> Vec<RuntimeCommand> {
        if self.route == Route::LocalCrew {
            if self.crew_busy {
                self.notice = "A Crew request is pending. Your draft is kept.".into();
                return Vec::new();
            }
            let Some(account) =
                self.crew_view.status.account.clone().filter(|_| self.crew_view.status.state == CrewState::Ready)
            else {
                self.notice = "Use /connect to sign in to Local Crew. Your draft is kept.".into();
                return Vec::new();
            };
            let Some(member) = self.crew_view.selected.as_ref().filter(|member| member.can_message && !member.archived)
            else {
                self.notice = "Choose an available Crew member with F2 or /member. Your draft is kept.".into();
                return Vec::new();
            };
            let member = member.id.clone();
            let images = std::mem::take(&mut self.draft_images);
            let ext_files = std::mem::take(&mut self.draft_files);
            self.pending_drop_images = 0;
            self.pending_submit_images.clone_from(&images);
            self.pending_submit_files.clone_from(&ext_files);
            let outbound = Self::format_nonlocal_payload_with_attachments(&text, &images, &ext_files);
            self.crew_busy = true;
            self.crew_observe = true;
            self.record_prompt_history(&outbound);
            self.pending_submit = Some((Route::LocalCrew, text));
            self.draft.replace("");
            self.scroll = 0;
            self.follow_transcript = true;
            self.transcript_revision = self.transcript_revision.wrapping_add(1);
            self.notice = "Sending to the selected member inbox…".into();
            return vec![RuntimeCommand::Crew(CrewCommand::Submit { account, member, text: outbound })];
        }
        if !self.subagent_path.is_empty() {
            self.notice =
                "Viewing subagent stream (read-only) — press Esc to return to parent session, or Alt+A for /tree."
                    .into();
            return Vec::new();
        }
        if let Some(ref holder) = self.writer_lease_holder {
            self.notice =
                format!("Writer lease is held by {holder} · run /takeover to reclaim before sending (draft kept).");
            return Vec::new();
        }
        if self.submitting {
            self.notice = "Starting agent… Your draft is kept until the session opens.".into();
            return Vec::new();
        }
        if let Some(task) = self.task()
            && matches!(task.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput)
        {
            let task_id = task.id.clone();
            let files =
                self.draft_mentions().into_iter().map(|rel| std::path::Path::new(&self.project).join(rel)).collect();
            let images = std::mem::take(&mut self.draft_images);
            let ext_files = std::mem::take(&mut self.draft_files);
            let payload_text = if ext_files.is_empty() {
                text
            } else {
                let base = if text.trim().is_empty() { "Please inspect the attached file(s)." } else { text.as_str() };
                format!("{base}\n\n{}", crate::onboard::format_external_files_context(&ext_files))
            };
            self.draft.replace("");
            self.notice =
                "Queued follow-up for after this turn (/unqueue to edit, /steer <text> for immediate).".into();
            return vec![RuntimeCommand::Queue { task: task_id, text: payload_text, files, images }];
        }
        if self.selected.is_none() {
            match self.catalogs.get(&self.provider) {
                Some(catalog) => {
                    if let Some(problem) = catalog_problem(catalog) {
                        self.notice = problem;
                        return Vec::new();
                    }
                }
                None => {
                    self.notice = "Discovering agent settings… Your draft is kept. Ctrl+R retries.".into();
                    return vec![RuntimeCommand::Discover(self.provider.clone())];
                }
            }
        }
        let clean_text = Self::strip_bare_image_tags(&text);
        let files =
            self.draft_mentions().into_iter().map(|rel| std::path::Path::new(&self.project).join(rel)).collect();
        let images = std::mem::take(&mut self.draft_images);
        let ext_files = std::mem::take(&mut self.draft_files);
        self.pending_drop_images = 0;
        self.pending_submit_images.clone_from(&images);
        self.pending_submit_files.clone_from(&ext_files);
        self.submitting = true;
        if !clean_text.trim().is_empty() {
            self.record_prompt_history(&clean_text);
        }
        self.pending_submit = Some((Route::ThisComputer, text));
        let payload_text = if ext_files.is_empty() {
            clean_text
        } else {
            let base =
                if clean_text.trim().is_empty() { "Please inspect the attached file(s)." } else { clean_text.as_str() };
            format!("{base}\n\n{}", crate::onboard::format_external_files_context(&ext_files))
        };
        self.draft.replace("");
        self.scroll = 0;
        self.follow_transcript = true;
        self.transcript_revision = self.transcript_revision.wrapping_add(1);
        self.notice = "Starting agent…".into();
        if let Some(id) = &self.selected {
            self.hook_retries.insert(id.clone(), 0);
        }
        vec![RuntimeCommand::Submit {
            task: self.selected.clone(),
            provider: self.provider.clone(),
            text: payload_text,
            files,
            images,
            config: self.choices.clone(),
            isolation: self.new_task_isolation,
        }]
    }

    fn cancel(&mut self) -> Vec<RuntimeCommand> {
        if self.route == Route::LocalCrew {
            self.crew_observe = false;
            self.notice = "Observation stopped. Crew work continues; pending requests must still resolve.".into();
            return vec![RuntimeCommand::StopCrewObservation];
        }
        if self.submitting && self.selected.is_none() {
            self.cancel_on_submitted = true;
            self.notice = "Stopping the pending turn as soon as its session is available…".into();
            return Vec::new();
        }
        if let Some(id) = &self.selected {
            self.notice = "Stopping current turn…".into();
            vec![RuntimeCommand::Cancel(id.clone())]
        } else {
            self.notice = "No active conversation to stop.".into();
            Vec::new()
        }
    }

    fn open_routes(&mut self) {
        self.picker = Some(Picker {
            kind: PickerKind::Static,
            title: "Where should this run?".into(),
            items: Route::ALL
                .into_iter()
                .map(|route| PickerItem {
                    label: route.label().into(),
                    detail: route.description().into(),
                    action: PickerAction::Route(route),
                })
                .collect(),
            selected: 0,
            filter: String::new(),
        });
    }

    pub fn switch_route(&mut self, route: Route) -> Vec<RuntimeCommand> {
        if self.busy() {
            self.notice = "Stop the current turn before changing destination. Your draft is kept.".into();
            return Vec::new();
        }
        if route == self.route {
            return Vec::new();
        }
        self.route_drafts.insert(self.route, self.draft.text.clone());
        self.draft.replace(self.route_drafts.get(&route).cloned().unwrap_or_default());
        self.route = route;
        self.permission = None;
        self.question_prompt = None;
        self.scroll = 0;
        self.notice = route.description().into();
        self.sync_permission();
        if route == Route::ThisComputer {
            vec![RuntimeCommand::Discover(self.provider.clone())]
        } else {
            self.crew_busy = true;
            self.crew_observe = true;
            vec![RuntimeCommand::Crew(CrewCommand::Discover)]
        }
    }

    fn open_members(&mut self) {
        if self.route != Route::LocalCrew {
            self.notice = "Choose Local Crew with F1 to select a member.".into();
            return;
        }
        if self.busy() {
            self.notice = "Wait for the current request before choosing a member.".into();
            return;
        }
        self.picker = Some(Picker {
            kind: PickerKind::Static,
            title: "Crew members · verified account".into(),
            selected: 0,
            filter: String::new(),
            items: self
                .crew_view
                .members
                .iter()
                .filter(|member| member.can_message && !member.archived)
                .map(|member| PickerItem {
                    label: member.name.clone(),
                    detail: [
                        member.handle.as_deref(),
                        member.title.as_deref(),
                        member.team.as_deref(),
                        member.status.as_deref(),
                    ]
                    .into_iter()
                    .flatten()
                    .collect::<Vec<_>>()
                    .join(" · "),
                    action: PickerAction::CrewMember(member.id.clone()),
                })
                .collect(),
        });
        if self.crew_view.members.is_empty() {
            self.notice = "Use /connect, then /refresh to load your Crew members.".into();
        }
    }

    pub fn open_theme_picker(&mut self) {
        let selected = ThemeMode::ALL.iter().position(|t| *t == self.theme).unwrap_or(0);
        self.picker = Some(Picker {
            kind: PickerKind::Static,
            title: "IDE Theme · aligned with Coldwave Desktop".into(),
            filter: String::new(),
            selected,
            items: ThemeMode::ALL
                .iter()
                .map(|mode| {
                    let desc = match mode {
                        ThemeMode::Dark => "Warm charcoal + soft pastel peach/sage/periwinkle chat accents",
                        ThemeMode::HarborNight => "Deep maritime slate + seafoam teal & aqua accents",
                        ThemeMode::SolarizedDark => "Ethan Schoonover Solarized dark teal + warm amber code",
                        ThemeMode::HighContrast => "WCAG AAA crisp obsidian + high-contrast pastel syntax",
                        ThemeMode::Light => "Daylight paper surfaces + calm ink & terracotta accents",
                        ThemeMode::SolarizedLight => "Warm parchment cream + classic Solarized cyan/blue",
                    };
                    let current = if *mode == self.theme { " · current" } else { "" };
                    PickerItem {
                        label: format!("{} ({}){current}", mode.display_name(), mode.as_str()),
                        detail: desc.into(),
                        action: PickerAction::Theme(*mode),
                    }
                })
                .collect(),
        });
    }

    fn open_providers(&mut self) {
        if self.route != Route::ThisComputer {
            self.notice =
                format!("Agent settings belong to {}. Use F1 to change destination.", Route::ThisComputer.label());
            return;
        }
        if self.submitting {
            self.notice = "Wait for the new session to finish starting before choosing another agent.".into();
            return;
        }
        self.picker = Some(Picker {
            kind: PickerKind::Providers,
            title: "Agent · new conversation".into(),
            selected: 0,
            filter: String::new(),
            items: self.provider_items(),
        });
    }
    fn provider_items(&self) -> Vec<PickerItem> {
        let mut ordered: Vec<&AgentProvider> = Vec::new();
        for &core_id in crate::harness::CORE_PROVIDERS {
            if let Some(p) = self.providers.iter().find(|p| p.id == core_id) {
                ordered.push(p);
            }
        }
        for p in &self.providers {
            if supported_provider(&p.id) && !ordered.iter().any(|existing| existing.id == p.id) && p.installed {
                ordered.push(p);
            }
        }
        ordered
            .into_iter()
            .map(|provider| PickerItem {
                label: provider.name.clone(),
                detail: if provider.installed {
                    Route::ThisComputer.label().into()
                } else {
                    "Not installed · see agent setup".into()
                },
                action: PickerAction::Provider(provider.id.clone()),
            })
            .collect()
    }

    fn open_sessions(&mut self) {
        if self.route == Route::LocalCrew {
            if self.crew_busy {
                self.notice = "Wait for the pending operation before switching conversations.".into();
                return;
            }
            self.open_members();
            return;
        }
        if self.submitting {
            self.notice = "Wait for the pending session to finish starting before switching conversations.".into();
            return;
        }
        self.picker = Some(Picker {
            kind: PickerKind::LocalSessions,
            title: "Saved conversations · multi-harness (open without running)".into(),
            selected: 0,
            filter: String::new(),
            items: self.local_session_items(),
        });
    }
    fn local_session_items(&self) -> Vec<PickerItem> {
        let mut tasks: Vec<_> = self.tasks.values().filter(|task| supported_provider(&task.provider)).collect();
        tasks.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
        tasks
            .into_iter()
            .map(|task| {
                let harness = self.provider_display_name(&task.provider);
                let model = task
                    .config
                    .iter()
                    .find(|opt| config_matches(opt, "model"))
                    .and_then(|opt| opt.current.as_deref())
                    .and_then(|cur| {
                        task.config
                            .iter()
                            .find(|opt| config_matches(opt, "model"))
                            .and_then(|opt| opt.values.iter().find(|v| v.value == cur))
                            .map(|v| v.name.as_str())
                            .or(Some(cur))
                    });
                let is_current = self.selected.as_deref() == Some(task.id.as_str());
                let status = if is_current && matches!(task.status, AgentStatus::Starting | AgentStatus::Running) {
                    "● current · running"
                } else if is_current {
                    "● current"
                } else if matches!(task.status, AgentStatus::Starting | AgentStatus::Running) {
                    "◌ running"
                } else {
                    status_label(task.status)
                };
                let age = relative_age_now(task.updated_ms);
                let short_id = short_session_id(&task.id);
                let mut parts = vec![harness];
                if let Some(model) = model.filter(|m| !m.is_empty()) {
                    parts.push(model.to_owned());
                }
                parts.push(status.to_owned());
                parts.push(age);
                parts.push(format!("#{short_id}"));
                PickerItem {
                    label: task.title.clone(),
                    detail: parts.join(" · "),
                    action: PickerAction::Session(task.id.clone()),
                }
            })
            .collect()
    }
    fn refresh_startup_picker(&mut self) {
        let items = match self.picker.as_ref().map(|picker| picker.kind) {
            Some(PickerKind::LocalSessions) => self.local_session_items(),
            Some(PickerKind::ExternalSessions) => self.external_session_items(),
            Some(PickerKind::Providers) => self.provider_items(),
            _ => return,
        };
        self.picker.as_mut().expect("startup picker").replace_items(items);
    }

    fn open_external_sessions(&mut self) {
        self.picker = Some(Picker {
            kind: PickerKind::ExternalSessions,
            title: "Import external CLI session (Codex · Cursor · OpenCode)".into(),
            selected: 0,
            filter: String::new(),
            items: self.external_session_items(),
        });
    }

    fn external_session_items(&self) -> Vec<PickerItem> {
        self.external_sessions
            .iter()
            .filter(|s| supported_provider(&s.provider))
            .map(|s| {
                let harness = self.provider_display_name(&s.provider);
                let age = relative_age_now(s.updated_ms);
                let short = short_session_id(&s.session_id);
                let cwd = s
                    .cwd
                    .as_deref()
                    .and_then(|p| std::path::Path::new(p).file_name().and_then(|n| n.to_str()))
                    .unwrap_or("workspace");
                PickerItem {
                    label: s.title.clone(),
                    detail: format!("{harness} · {cwd} · {age} · #{short}"),
                    action: PickerAction::ExternalSession {
                        provider: s.provider.clone(),
                        session_id: s.session_id.clone(),
                    },
                }
            })
            .collect()
    }

    fn open_palette(&mut self) {
        let mut items = Vec::new();
        for (name, desc) in self.route_commands() {
            items.push(PickerItem {
                label: format!("/{name}"),
                detail: desc.to_owned(),
                action: PickerAction::Command(name.to_owned()),
            });
        }
        if self.route == Route::ThisComputer {
            let advertised = self.task().map(|task| &task.commands).or_else(|| {
                self.providers.iter().find(|provider| provider.id == self.provider).map(|provider| &provider.commands)
            });
            if let Some(commands) = advertised {
                for cmd in commands {
                    if COMMANDS.iter().any(|(name, _)| *name == cmd.name) {
                        continue;
                    }
                    items.push(PickerItem {
                        label: format!("/{}", cmd.name),
                        detail: format!("{} · {}", self.provider_display_name(&self.provider), cmd.description),
                        action: PickerAction::Command(cmd.name.clone()),
                    });
                }
            }
            for option in self.config() {
                items.push(PickerItem {
                    label: format!("Setting: {}", option.name),
                    detail: format!("Current: {}", self.option_label(option)),
                    action: PickerAction::Config(option.id.clone()),
                });
            }
        }
        self.picker = Some(Picker {
            kind: PickerKind::Static,
            title: "Command palette · type to search actions & settings".into(),
            selected: 0,
            filter: String::new(),
            items,
        });
    }

    fn open_handoff_picker(&mut self) {
        let items: Vec<_> = crate::harness::CORE_PROVIDERS
            .iter()
            .copied()
            .filter(|id| *id != self.provider)
            .map(|id| {
                let label = self.provider_display_name(id);
                let installed = self.providers.iter().find(|p| p.id == id).is_none_or(|p| p.installed);
                PickerItem {
                    label: format!("Handoff to {label}"),
                    detail: if installed {
                        "Prepares reviewed conversation summary + touched @files in composer (never auto-sent)".into()
                    } else {
                        "Not installed yet · draft will still be prepared".into()
                    },
                    action: PickerAction::HandoffProvider(id.to_owned()),
                }
            })
            .collect();
        self.picker = Some(Picker {
            kind: PickerKind::Static,
            title: "Cross-harness handoff · choose target agent".into(),
            selected: 0,
            filter: String::new(),
            items,
        });
    }

    fn perform_handoff(&mut self, target_provider: &str) -> Vec<RuntimeCommand> {
        let from_name = self.provider_display_name(&self.provider);
        let to_name = self.provider_display_name(target_provider);
        let summary = self.build_handoff_draft(&from_name);
        self.provider = target_provider.to_owned();
        self.selected = None;
        self.subagent_path.clear();
        self.subagent_tree = None;
        self.changes_modal = None;
        self.task_changes.clear();
        self.permission = None;
        self.question_prompt = None;
        self.choices.clear();
        self.scroll = 0;
        self.follow_transcript = true;
        self.draft.replace(summary);
        self.notice = format!(
            "Prepared handoff from {from_name} → {to_name}. Review or edit the summary, then press Enter to send."
        );
        vec![RuntimeCommand::Discover(target_provider.to_owned())]
    }

    fn build_handoff_draft(&self, from_name: &str) -> String {
        let title = self.task().map(|t| t.title.as_str()).unwrap_or("previous local session");
        let entries = self.entries();
        let mut touched = Vec::new();
        let mut seen = HashSet::new();
        let root = std::path::Path::new(&self.project);
        for entry in entries {
            if let AgentEntry::Tool { diffs, locations, .. } = entry {
                for diff in diffs {
                    if let Ok(rel) = diff.path.0.strip_prefix(root) {
                        let s = rel.to_string_lossy().replace('\\', "/");
                        if seen.insert(s.clone()) {
                            touched.push(s);
                        }
                    }
                }
                for loc in locations {
                    if let Ok(rel) = loc.0.strip_prefix(root) {
                        let s = rel.to_string_lossy().replace('\\', "/");
                        if seen.insert(s.clone()) && touched.len() < 6 {
                            touched.push(s);
                        }
                    }
                }
            }
        }
        let last_user = entries.iter().rev().find_map(|e| match e {
            AgentEntry::User { text, .. } if !text.trim().is_empty() => Some(text.trim()),
            _ => None,
        });
        let last_agent = entries.iter().rev().find_map(|e| match e {
            AgentEntry::Agent { text } if !text.trim().is_empty() => Some(text.trim()),
            _ => None,
        });
        let mut out = String::new();
        if !touched.is_empty() {
            let mentions: Vec<_> = touched.iter().take(5).map(|p| format!("@{p}")).collect();
            out.push_str(&mentions.join(" "));
            out.push_str("\n\n");
        }
        out.push_str(&format!("Continuing from {from_name} session \"{title}\":\n"));
        if let Some(u) = last_user {
            let clean: String = u.lines().take(4).collect::<Vec<_>>().join(" ");
            out.push_str(&format!("- Last goal: {}\n", truncate_chars(&clean, 220)));
        }
        if let Some(a) = last_agent {
            let clean: String = a.lines().take(6).collect::<Vec<_>>().join(" ");
            out.push_str(&format!("- Latest state: {}\n", truncate_chars(&clean, 320)));
        }
        out.push_str("\nNext step: ");
        out
    }

    fn open_config(&mut self, kind: Option<&str>) {
        if self.busy() {
            self.notice = "Settings can be changed after this turn. Your draft is kept.".into();
            return;
        }
        let configs = kind.map_or_else(|| self.config(), |kind| self.config_options(kind));
        if configs.is_empty() {
            self.notice = "This agent has not exposed that setting. /config shows its available settings.".into();
        } else if configs.len() == 1 {
            let option = configs[0].id.clone();
            self.open_values(&option);
        } else {
            self.picker = Some(Picker {
                kind: PickerKind::Static,
                title: "Agent settings".into(),
                selected: 0,
                filter: String::new(),
                items: configs
                    .iter()
                    .map(|option| {
                        let cur = self.current_value(option).unwrap_or_default();
                        let glyph = config_option_glyph(option.category.as_deref().unwrap_or(""), option, cur);
                        PickerItem {
                            label: format!("{glyph} {}", option.name),
                            detail: self.option_label(option),
                            action: PickerAction::Config(option.id.clone()),
                        }
                    })
                    .collect(),
            });
        }
    }

    fn open_values(&mut self, id: &str) {
        if let Some(option) = self.config().into_iter().find(|option| option.id == id) {
            let current = self.current_value(option).map(str::to_owned);
            let selected =
                current.as_deref().and_then(|cur| option.values.iter().position(|v| v.value == cur)).unwrap_or(0);
            let items = option
                .values
                .iter()
                .map(|value| {
                    let is_current = current.as_deref() == Some(value.value.as_str());
                    let glyph = config_option_glyph(option.category.as_deref().unwrap_or(""), option, &value.value);
                    let label = if is_current {
                        format!("{glyph} {} · current", value.name)
                    } else {
                        format!("{glyph} {}", value.name)
                    };
                    let mut detail_parts = Vec::new();
                    if let Some(mult) = value.usage_multiplier.as_deref().filter(|s| !s.is_empty()) {
                        detail_parts.push(mult.to_owned());
                    }
                    if let Some(desc) = value.description.as_deref().filter(|s| !s.is_empty()) {
                        detail_parts.push(desc.to_owned());
                    }
                    if detail_parts.is_empty() && value.value != value.name {
                        detail_parts.push(value.value.clone());
                    }
                    PickerItem {
                        label,
                        detail: detail_parts.join(" · "),
                        action: PickerAction::Value { option: option.id.clone(), value: value.value.clone() },
                    }
                })
                .collect();
            self.picker = Some(Picker {
                kind: PickerKind::Static,
                title: option.name.clone(),
                selected,
                filter: String::new(),
                items,
            });
        }
    }

    fn picker_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let picker = self.picker.as_mut().expect("picker was checked");
        match key.code {
            KeyCode::Esc => self.picker = None,
            KeyCode::Up => picker.selected = picker.selected.saturating_sub(1),
            KeyCode::Down => picker.selected = (picker.selected + 1).min(picker.visible().len().saturating_sub(1)),
            KeyCode::Char('u') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                picker.filter.clear();
                picker.selected = 0;
                if picker.kind == PickerKind::Symbols {
                    return vec![RuntimeCommand::SearchSymbols { query: picker.filter.clone() }];
                } else if picker.kind == PickerKind::Codebase {
                    return vec![RuntimeCommand::SearchCodebase { query: picker.filter.clone() }];
                }
            }
            KeyCode::Char('w') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                delete_word_in_string(&mut picker.filter);
                picker.selected = 0;
                if picker.kind == PickerKind::Symbols {
                    return vec![RuntimeCommand::SearchSymbols { query: picker.filter.clone() }];
                } else if picker.kind == PickerKind::Codebase {
                    return vec![RuntimeCommand::SearchCodebase { query: picker.filter.clone() }];
                }
            }
            KeyCode::Backspace => {
                if key.modifiers.contains(KeyModifiers::SUPER) {
                    picker.filter.clear();
                } else if key.modifiers.intersects(KeyModifiers::ALT | KeyModifiers::CONTROL) {
                    delete_word_in_string(&mut picker.filter);
                } else {
                    pop_grapheme(&mut picker.filter);
                }
                picker.selected = 0;
                if picker.kind == PickerKind::Symbols {
                    return vec![RuntimeCommand::SearchSymbols { query: picker.filter.clone() }];
                } else if picker.kind == PickerKind::Codebase {
                    return vec![RuntimeCommand::SearchCodebase { query: picker.filter.clone() }];
                }
            }
            KeyCode::Char('y') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                if let Some(item) = picker.visible().get(picker.selected) {
                    let to_copy = match &item.action {
                        PickerAction::OpenLink(url) => Some(url.clone()),
                        PickerAction::WorkspaceRef { rel_path, line: Some(ln) } => Some(format!("{rel_path}:{ln}")),
                        PickerAction::WorkspaceRef { rel_path, line: None } => Some(rel_path.clone()),
                        _ => None,
                    };
                    if let Some(text) = to_copy {
                        self.picker = None;
                        match copy_to_clipboard(&text) {
                            Ok(()) => self.notice = format!("Copied {text} to clipboard."),
                            Err(err) => self.notice = format!("Could not copy to clipboard: {err}"),
                        }
                    }
                }
            }
            KeyCode::Char(c)
                if !key.modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT | KeyModifiers::SUPER) =>
            {
                picker.filter.push(c);
                picker.selected = 0;
                if picker.kind == PickerKind::Symbols {
                    return vec![RuntimeCommand::SearchSymbols { query: picker.filter.clone() }];
                } else if picker.kind == PickerKind::Codebase {
                    return vec![RuntimeCommand::SearchCodebase { query: picker.filter.clone() }];
                }
            }
            KeyCode::Enter => {
                let action = picker.visible().get(picker.selected).map(|item| item.action.clone());
                self.picker = None;
                match action {
                    Some(PickerAction::Route(route)) => return self.switch_route(route),
                    Some(PickerAction::OpenLink(url)) => match open_url_in_browser(&url) {
                        Ok(()) => self.notice = format!("Opened {url} in browser."),
                        Err(err) => {
                            let _ = copy_to_clipboard(&url);
                            self.notice = format!("{err} (copied URL to clipboard instead)");
                        }
                    },
                    Some(PickerAction::WorkspaceRef { rel_path, line }) => {
                        let token = match line {
                            Some(ln) => format!("@{rel_path} (line {ln}) "),
                            None => format!("@{rel_path} "),
                        };
                        if !self.draft.text.is_empty() && !self.draft.text.ends_with(char::is_whitespace) {
                            self.draft.insert(" ");
                        }
                        self.draft.insert(&token);
                        let _ = copy_to_clipboard(&match line {
                            Some(ln) => format!("{rel_path}:{ln}"),
                            None => rel_path.clone(),
                        });
                        self.notice = format!("Inserted @{rel_path} into composer (and copied path to clipboard).");
                    }
                    Some(PickerAction::ToggleMcpServer(name)) => {
                        return self.toggle_mcp_server(&name);
                    }
                    Some(PickerAction::InsertSkill(skill_name)) => {
                        self.draft.replace(format!("/{skill_name} "));
                        self.notice = format!("Ready to run /{skill_name} — add optional arguments and press Enter.");
                    }
                    Some(PickerAction::HookAction(action)) => {
                        return self.apply_hook_picker_action(&action);
                    }
                    Some(PickerAction::Theme(mode)) => {
                        self.theme = mode;
                        self.transcript_revision = self.transcript_revision.wrapping_add(1);
                        self.notice = format!("Theme switched to {} ({}).", mode.display_name(), mode.as_str());
                        return Vec::new();
                    }
                    Some(PickerAction::CrewMember(id)) => {
                        if self.busy() {
                            return Vec::new();
                        }
                        self.crew_busy = true;
                        self.crew_observe = true;
                        return vec![RuntimeCommand::Crew(CrewCommand::Select(id))];
                    }
                    Some(PickerAction::Provider(provider)) => {
                        self.provider = provider.clone();
                        self.selected = None;
                        self.choices.clear();
                        self.scroll = 0;
                        self.notice = "Discovering agent settings…".into();
                        return vec![RuntimeCommand::Discover(provider)];
                    }
                    Some(PickerAction::HandoffProvider(provider)) => {
                        return self.perform_handoff(&provider);
                    }
                    Some(PickerAction::ExternalSession { provider, session_id }) => {
                        self.notice =
                            format!("Importing {} session… (no prompt is sent)", self.provider_display_name(&provider));
                        return vec![RuntimeCommand::ImportExternalSession { provider, session_id }];
                    }
                    Some(PickerAction::Command(cmd)) => {
                        if matches!(cmd.as_str(), "send" | "steer" | "spawn" | "fanout") {
                            self.draft.replace(format!("/{cmd} "));
                            return Vec::new();
                        }
                        if cmd == "edit" {
                            self.request_external_editor = true;
                            return Vec::new();
                        }
                        if cmd == "image" {
                            return self.paste_clipboard_image();
                        }
                        if cmd == "find" {
                            self.find_editing = true;
                            self.find_query = Some(String::new());
                            return Vec::new();
                        }
                        let previous = self.draft.text.clone();
                        self.draft.replace(format!("/{cmd}"));
                        let effects = self.submit();
                        if self.draft.text.is_empty() && !previous.starts_with('/') {
                            self.draft.replace(previous);
                        }
                        return effects;
                    }
                    Some(PickerAction::Session(id)) => return self.resume(id),
                    Some(PickerAction::Config(id)) => self.open_values(&id),
                    Some(PickerAction::Value { option, value }) => {
                        if !self
                            .config()
                            .iter()
                            .any(|item| item.id == option && item.values.iter().any(|item| item.value == value))
                        {
                            self.notice = "That setting changed. Open /config to choose again.".into();
                        } else if let Some(task) = &self.selected {
                            self.notice = "Updating setting…".into();
                            return vec![RuntimeCommand::SetConfig { task: task.clone(), option, value }];
                        } else {
                            self.choices.retain(|choice| choice.id != option);
                            self.choices.push(AgentConfigChoice { id: option, value });
                            self.prune_choices();
                            self.notice = "Setting selected for the next conversation.".into();
                        }
                    }
                    None => {}
                }
            }
            _ => {}
        }
        Vec::new()
    }

    fn permission_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let permission = self.permission.as_mut().expect("permission was checked");
        if permission.sending {
            return Vec::new();
        }
        let option = match key.code {
            KeyCode::Esc => Some(None),
            KeyCode::PageDown => {
                permission.page = permission.page.wrapping_add(1);
                None
            }
            KeyCode::PageUp => {
                permission.page = permission.page.saturating_sub(1);
                None
            }
            KeyCode::Home => {
                permission.page = 0;
                None
            }
            KeyCode::Down if !permission.options.is_empty() && !permission.unsupported_form => {
                permission.selected =
                    Some(permission.selected.map_or(0, |i| (i + 1).min(permission.options.len() - 1)));
                None
            }
            KeyCode::Up if !permission.options.is_empty() && !permission.unsupported_form => {
                permission.selected =
                    Some(permission.selected.map_or(permission.options.len() - 1, |i| i.saturating_sub(1)));
                None
            }
            KeyCode::Enter if !permission.unsupported_form => {
                if let Some(index) = permission.selected {
                    permission.options.get(index).map(|option| Some(option.id.clone()))
                } else {
                    self.notice = "Choose a permission explicitly with ↑/↓, then Enter. Esc cancels.".into();
                    None
                }
            }
            _ => None,
        };
        if let Some(option) = option {
            permission.sending = true;
            return vec![RuntimeCommand::Respond { task: permission.task.clone(), permission: permission.id, option }];
        }
        Vec::new()
    }

    fn pin_transcript_tail(&mut self) {
        if self.follow_transcript {
            self.scroll = 0;
        }
    }

    pub fn apply(&mut self, event: RuntimeEvent) -> Vec<RuntimeCommand> {
        self.transcript_revision = self.transcript_revision.wrapping_add(1);
        let mut transcript_changed = false;
        let mut effects = Vec::new();
        match event {
            RuntimeEvent::Crew(view) => {
                self.crew_busy = false;
                self.crew_polling = false;
                let auto_select = view.status.state == CrewState::Ready
                    && view.selected.is_none()
                    && self.crew_selected_member.as_ref().is_some_and(|saved| {
                        view.members.iter().any(|m| &m.id == saved && m.can_message && !m.archived)
                    });
                let saved_member = auto_select.then(|| self.crew_selected_member.clone()).flatten();
                if self.route == Route::LocalCrew {
                    self.notice = view.notice.clone();
                    transcript_changed = true;
                }
                self.apply_crew_view(view);
                if let Some(member_id) = saved_member {
                    self.crew_busy = true;
                    self.crew_observe = true;
                    effects.push(RuntimeCommand::Crew(CrewCommand::Select(member_id)));
                }
            }
            RuntimeEvent::CrewError { view, message } => {
                self.crew_busy = false;
                self.crew_polling = false;
                self.crew_observe = false;
                let had_uncertain = view.records.iter().any(|r| r.uncertain);
                self.apply_crew_view(view);
                if self.pending_submit.as_ref().is_some_and(|(r, _)| *r == Route::LocalCrew) {
                    if had_uncertain {
                        // Do NOT restore to composer if outcome is uncertain (prevents accidental duplicate send).
                        self.pending_submit = None;
                    } else {
                        self.restore_pending_submit(Route::LocalCrew);
                    }
                }
                if self.route == Route::LocalCrew {
                    self.notice = message;
                }
            }
            RuntimeEvent::CrewSubmitted { view, text } => {
                self.crew_busy = false;
                self.crew_polling = false;
                if self.pending_submit.as_ref().is_some_and(|(r, _)| *r == Route::LocalCrew) {
                    self.pending_submit = None;
                }
                self.apply_crew_view(view);
                if self.route == Route::LocalCrew {
                    transcript_changed = true;
                    if self.draft.text.trim() == text
                        || self.draft.text.strip_prefix("/send ").is_some_and(|draft| draft.trim() == text)
                    {
                        self.draft.replace("");
                    }
                    if self.crew_observe {
                        effects.extend(self.poll_crew());
                    }
                }
                self.notice = "Accepted in the Crew member inbox. Follow live activity for updates.".into();
            }
            RuntimeEvent::CrewRejected(message) => {
                self.crew_busy = false;
                self.crew_polling = false;
                self.crew_observe = false;
                self.restore_pending_submit(Route::LocalCrew);
                self.notice = message;
            }
            RuntimeEvent::Initial { providers, tasks } => {
                self.providers = providers.into_iter().filter(|provider| supported_provider(&provider.id)).collect();
                self.tasks = tasks
                    .into_iter()
                    .filter(|task| supported_provider(&task.provider))
                    .map(|task| (task.id.clone(), task))
                    .collect();
                self.refresh_startup_picker();
                if let Some(startup) = self.startup_session.take() {
                    self.route = Route::ThisComputer;
                    self.pending_auto_onboard = false;
                    match startup {
                        StartupSession::Latest => effects.extend(self.continue_latest(None)),
                        StartupSession::Picker => self.open_sessions(),
                        StartupSession::Match(query) => effects.extend(self.continue_latest(Some(&query))),
                    }
                } else if self.route == Route::ThisComputer
                    && let Some(saved_id) = self.saved_local_session.take()
                    && self.tasks.contains_key(&saved_id)
                {
                    self.pending_auto_onboard = false;
                    effects.extend(self.continue_latest(Some(&saved_id)));
                } else if std::mem::take(&mut self.pending_auto_onboard)
                    && (self.force_onboard || self.tasks.is_empty())
                {
                    effects.extend(self.open_onboarding_wizard());
                }
                if let Some(wiz) = self.onboarding.as_mut() {
                    wiz.selected_provider_idx = self
                        .providers
                        .iter()
                        .position(|p| p.id == self.provider)
                        .or_else(|| self.providers.iter().position(|p| p.installed))
                        .unwrap_or(0);
                }
                if self.route == Route::ThisComputer {
                    effects.push(RuntimeCommand::Discover(self.provider.clone()));
                } else {
                    self.crew_busy = true;
                    self.crew_observe = true;
                    effects.push(RuntimeCommand::Crew(CrewCommand::Discover));
                }
            }
            RuntimeEvent::Providers(providers) => {
                self.providers = providers.into_iter().filter(|provider| supported_provider(&provider.id)).collect();
                self.refresh_startup_picker();
            }
            RuntimeEvent::Catalog(catalog) => {
                if catalog.provider == self.provider && self.route == Route::ThisComputer && self.selected.is_none() {
                    self.notice = catalog_problem(&catalog).unwrap_or_else(|| "Ready · /help for commands".into());
                }
                let selected_provider = catalog.provider == self.provider;
                self.catalogs.insert(catalog.provider.clone(), catalog);
                if selected_provider && self.route == Route::ThisComputer {
                    self.prune_choices();
                }
            }
            RuntimeEvent::Diff(text) => {
                if text.trim().is_empty() {
                    self.diff_viewer = None;
                    self.notice = "No uncommitted git diff in this workspace.".into();
                } else {
                    let viewer = DiffViewer::new(text);
                    let hunk_count = viewer.hunks.len();
                    self.diff_viewer = Some(viewer);
                    self.notice = if hunk_count > 0 {
                        format!(
                            "Viewing git diff ({hunk_count} hunk{}) · [/] hunk · a apply · x revert · c comment · Esc close",
                            if hunk_count == 1 { "" } else { "s" }
                        )
                    } else {
                        "Viewing git diff · ↑↓/PgUp/PgDn scroll · Esc close".into()
                    };
                }
            }
            RuntimeEvent::HunkApplied { reverse, message } => {
                let prefix = if reverse { "↶ " } else { "✓ " };
                self.notice = format!("{prefix}{message}");
            }
            RuntimeEvent::Symbols(syms) => {
                let items: Vec<PickerItem> = syms
                    .into_iter()
                    .map(|sym| {
                        let detail_suffix = sym.detail.map_or_else(String::new, |d| format!(" · {d}"));
                        PickerItem {
                            label: format!("{} [{}] {}", sym.glyph, sym.kind, sym.qualified_name),
                            detail: format!("{}:{}{detail_suffix}", sym.rel_path, sym.line),
                            action: PickerAction::WorkspaceRef { rel_path: sym.rel_path, line: Some(sym.line) },
                        }
                    })
                    .collect();
                if let Some(picker) = self.picker.as_mut().filter(|p| p.kind == PickerKind::Symbols) {
                    picker.items = items;
                    picker.selected = picker.selected.min(picker.items.len().saturating_sub(1));
                }
            }
            RuntimeEvent::CodebaseResults { query, hits } => {
                let items: Vec<PickerItem> = hits
                    .into_iter()
                    .map(|chunk| {
                        let sym = chunk.symbol.unwrap_or_else(|| "chunk".to_owned());
                        let preview = single_line_preview(&chunk.snippet, 72);
                        PickerItem {
                            label: format!(
                                "{} · {}:{}–{} ({:.1})",
                                sym, chunk.rel_path, chunk.start_line, chunk.end_line, chunk.score
                            ),
                            detail: preview,
                            action: PickerAction::WorkspaceRef {
                                rel_path: chunk.rel_path,
                                line: Some(chunk.start_line),
                            },
                        }
                    })
                    .collect();
                let count = items.len();
                if let Some(picker) = self.picker.as_mut().filter(|p| p.kind == PickerKind::Codebase) {
                    picker.items = items;
                    picker.selected = picker.selected.min(picker.items.len().saturating_sub(1));
                }
                if !query.is_empty() {
                    self.notice = format!("Found {count} semantic/BM25 codebase chunk(s) for `{query}`.");
                }
            }
            RuntimeEvent::CiReport { report, auto_repair } => match report {
                Ok(rep) => {
                    if rep.all_green {
                        self.notice = format!("✓ CI is green on `{}` ({}).", rep.branch, rep.provider);
                    } else if rep.failed_jobs.is_empty() && rep.pending {
                        self.notice = format!("CI pipeline is still running on `{}` ({}).", rep.branch, rep.provider);
                    } else {
                        let repair_prompt = crate::workflow::build_ci_repair_prompt(&rep);
                        if auto_repair {
                            self.notice = format!(
                                "✕ CI failing on `{}` ({}) — dispatching automated repair turn…",
                                rep.branch,
                                rep.failed_jobs.join(", ")
                            );
                            let task_id = self.selected.clone().filter(|id| {
                                self.tasks.get(id).is_some_and(|t| {
                                    !matches!(
                                        t.status,
                                        AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput
                                    )
                                })
                            });
                            effects.push(RuntimeCommand::Submit {
                                task: task_id,
                                provider: self.provider.clone(),
                                text: repair_prompt,
                                files: Vec::new(),
                                images: Vec::new(),
                                config: self.choices.clone(),
                                isolation: self.new_task_isolation,
                            });
                        } else {
                            self.draft.replace(repair_prompt);
                            self.notice = format!("Loaded failing CI logs from `{}` into composer.", rep.branch);
                        }
                    }
                }
                Err(err) => {
                    self.notice = err;
                }
            },
            RuntimeEvent::SessionComparisons(cards) => {
                if let Some(comp) = self.compare_modal.as_mut() {
                    comp.loading = false;
                    comp.selected = comp.selected.min(cards.len().saturating_sub(1));
                    comp.cards = cards;
                }
            }
            RuntimeEvent::PullRequestCreated(outcome) => match outcome {
                Ok(url_or_msg) => {
                    self.notice = format!("✓ MR / PR ready: {url_or_msg}");
                }
                Err(err) => {
                    self.notice = err;
                }
            },
            RuntimeEvent::IssueFetched(outcome) => match outcome {
                Ok(spec) => {
                    if self.selected.is_none() {
                        // Automatically isolate fresh ticket runs in a Git worktree so they never clobber checkout!
                        self.new_task_isolation = Isolation::Worktree;
                    }
                    let close_cmd = if spec.forge == crate::workflow::ForgeKind::GitLab { "/mr" } else { "/pr" };
                    if self.busy() {
                        self.draft.replace(spec.prompt);
                        self.notice = format!(
                            "Loaded {} {} ({}) into composer · press Enter when turn finishes.",
                            spec.forge.label(),
                            spec.issue_ref,
                            truncate_chars(&spec.title, 40)
                        );
                    } else {
                        self.submitting = true;
                        self.notice = format!(
                            "Autopilot started on {} {}: {} (worktree ON · run {close_cmd} when ready)",
                            spec.forge.label(),
                            spec.issue_ref,
                            truncate_chars(&spec.title, 44)
                        );
                        effects.push(RuntimeCommand::Submit {
                            task: self.selected.clone(),
                            provider: self.provider.clone(),
                            text: spec.prompt,
                            files: Vec::new(),
                            images: Vec::new(),
                            config: self.choices.clone(),
                            isolation: self.new_task_isolation,
                        });
                    }
                }
                Err(err) => {
                    self.notice = err;
                }
            },
            RuntimeEvent::MrReviewFetched(outcome) => match outcome {
                Ok(spec) => {
                    if self.busy() {
                        self.draft.replace(spec.prompt);
                        self.notice =
                            format!("Loaded {} review threads for {} into composer.", spec.forge.label(), spec.mr_ref);
                    } else {
                        self.submitting = true;
                        self.notice = format!(
                            "Addressing {} {} review comments: {}…",
                            spec.forge.label(),
                            spec.mr_ref,
                            truncate_chars(&spec.title, 44)
                        );
                        effects.push(RuntimeCommand::Submit {
                            task: self.selected.clone(),
                            provider: self.provider.clone(),
                            text: spec.prompt,
                            files: Vec::new(),
                            images: Vec::new(),
                            config: self.choices.clone(),
                            isolation: self.new_task_isolation,
                        });
                    }
                }
                Err(err) => {
                    self.notice = err;
                }
            },
            RuntimeEvent::DebugCompleted(outcome) => match outcome {
                Ok(res) => {
                    if let Some(prompt) = res.prompt {
                        if self.busy() {
                            self.draft.replace(prompt);
                            self.notice = format!("{} · loaded capture into composer.", res.summary);
                        } else {
                            self.submitting = true;
                            self.notice = format!("{} · dispatching capture to agent…", res.summary);
                            effects.push(RuntimeCommand::Submit {
                                task: self.selected.clone(),
                                provider: self.provider.clone(),
                                text: prompt,
                                files: Vec::new(),
                                images: Vec::new(),
                                config: self.choices.clone(),
                                isolation: self.new_task_isolation,
                            });
                        }
                    } else {
                        self.notice = res.summary;
                    }
                }
                Err(err) => {
                    self.notice = err;
                }
            },
            RuntimeEvent::RepoGraphLoaded(outcome) => match outcome {
                Ok(report) => {
                    self.notice = format!(
                        "RepoMap ready ({} files · {} edges · {}ms{}) · Tab switches Agents/Repo · Esc closes.",
                        report.total_files,
                        report.total_edges,
                        report.elapsed_ms,
                        if report.cached { " cached" } else { "" }
                    );
                    if let Some(modal) = self.graph_modal.as_mut() {
                        modal.repo_graph = Some(report);
                    } else {
                        self.graph_modal =
                            Some(GraphModalState { tab: GraphModalTab::Repo, selected: 0, repo_graph: Some(report) });
                    }
                }
                Err(err) => {
                    self.notice = err;
                }
            },
            RuntimeEvent::CollabStateUpdated { bus_messages, conflict_radar } => {
                let overlap_count = conflict_radar.overlaps.len();
                if overlap_count > 0 && self.conflict_radar.overlaps.is_empty() {
                    let first = &conflict_radar.overlaps[0].path;
                    self.notice = format!(
                        "⚠ Conflict radar: {overlap_count} overlapping file(s) (`{first}`) · inspect `/locks`."
                    );
                }
                self.bus_messages = bus_messages;
                self.conflict_radar = conflict_radar;
            }
            RuntimeEvent::PeerBusDelivered { message, routed_task } => {
                let route_note = match routed_task {
                    Some(tid) => format!(" & delivered live to `{}`", &tid[..tid.len().min(8)]),
                    None => String::new(),
                };
                self.notice = format!("✉ Sent `{}` ({} -> {}){route_note}.", message.id, message.from, message.to);
            }
            RuntimeEvent::FileLeasesUpdated(outcome) => match outcome {
                Ok(msg) | Err(msg) => {
                    self.notice = msg;
                }
            },
            RuntimeEvent::DevWatchUpdated { snapshot, latest_error } => {
                self.dev_watch = snapshot;
                if let Some(err_line) = latest_error
                    && self.watch_auto_nudge
                    && self.watch_nudges_sent < 3
                    && self.route == Route::ThisComputer
                    && !self.busy()
                    && self.last_watch_nudge_at.is_none_or(|t| t.elapsed() >= std::time::Duration::from_secs(45))
                {
                    self.watch_nudges_sent += 1;
                    self.last_watch_nudge_at = Some(std::time::Instant::now());
                    let prompt = format!(
                        "Background `/watch` detected an error ({}/3 auto-nudges):\n`{err_line}`\n\nInspect @logs and fix the root cause.",
                        self.watch_nudges_sent
                    );
                    effects.extend(self.send(prompt));
                }
            }
            RuntimeEvent::CritiqueStarted {
                critic_task_id,
                target_task_id,
                author_provider,
                critic_provider,
                cross_model,
                diff_text,
            } => {
                let mode = if cross_model {
                    format!("`{critic_provider}` reviewing `{author_provider}`")
                } else {
                    format!("`{critic_provider}` self-audit")
                };
                self.active_critique = Some(ActiveCritiqueState {
                    critic_task_id,
                    target_task_id,
                    author_provider,
                    critic_provider,
                    cross_model,
                    diff_text,
                });
                self.notice = format!("Running adversarial critique ({mode})… results will open in `/diff`.");
            }
            RuntimeEvent::WorktreesPruned(report) => {
                let mb = report.bytes_freed as f64 / (1024.0 * 1024.0);
                if report.removed_dirs == 0 && report.skipped_dirty == 0 {
                    self.notice = "Worktrees already clean — no orphaned or idle clean worktrees on disk.".into();
                } else if report.skipped_dirty > 0 {
                    self.notice = format!(
                        "Cleaned {} worktree(s) ({mb:.1} MiB freed); kept {} unmerged dirty worktree(s) (pass --force to discard).",
                        report.removed_dirs, report.skipped_dirty
                    );
                } else {
                    self.notice = format!("✓ Cleaned {} worktree(s) ({mb:.1} MiB freed).", report.removed_dirs);
                }
            }
            RuntimeEvent::ShellOutput { id, command, output, exit_code, duration_ms, timed_out } => {
                if let Some(run) = self.shell_runs.iter_mut().find(|r| r.id == id) {
                    run.running = false;
                    run.output = output;
                    run.exit_code = exit_code;
                    run.duration_ms = duration_ms;
                    run.timed_out = timed_out;
                }
                transcript_changed = true;
                self.pin_transcript_tail();
                let status_label = if timed_out {
                    "timed out after 60s".to_owned()
                } else {
                    match exit_code {
                        Some(0) => format!("✓ 0 · {}ms", duration_ms),
                        Some(code) => format!("✕ exit {code} · {}ms", duration_ms),
                        None => "stopped".to_owned(),
                    }
                };
                self.notice =
                    format!("`! {}` ({status_label}) · /attach adds output to draft", truncate_chars(&command, 32));
            }
            RuntimeEvent::ProjectFiles(files) => {
                self.project_files = files;
                self.files_indexed = true;
            }
            RuntimeEvent::ClipboardImage(outcome) => {
                self.pending_drop_images = self.pending_drop_images.saturating_sub(1);
                match outcome {
                    Ok(image) => {
                        if self.draft_images.len() >= 6 {
                            self.notice =
                                "Up to 6 images can be attached per prompt (/image clear removes them).".into();
                        } else {
                            let img_label = image.name.clone().unwrap_or_else(|| "clipboard.png".into());
                            self.draft_images.push(image);
                            let n = self.draft_images.len();
                            let summary = format!("Attached [Image #{n}: {img_label}]");
                            if let Some(wiz) = self.onboarding.as_mut() {
                                wiz.note_multimodal(summary.clone());
                            }
                            self.notice = format!("{summary} · press Enter to send or /image clear to remove.");
                        }
                    }
                    Err(err) => {
                        self.notice = err;
                    }
                }
            }
            RuntimeEvent::ClipboardFile(path) => {
                let item = crate::onboard::classify_single_local_path(&path, self.canon_project_root.as_deref());
                let mut attached_labels = Vec::new();
                let mut rejected = None;
                self.apply_dropped_item(item, &mut effects, &mut attached_labels, &mut rejected, false);
                if !attached_labels.is_empty() {
                    let summary = format!("Pasted {}", attached_labels.join(", "));
                    if let Some(wiz) = self.onboarding.as_mut() {
                        wiz.note_multimodal(summary.clone());
                    }
                    self.notice = format!("{summary} · press Enter to send or /clear-attachments to remove.");
                } else if let Some(err) = rejected {
                    self.notice = err;
                }
            }
            RuntimeEvent::DoctorCompleted(report) => {
                if let Some(wiz) = self.onboarding.as_mut() {
                    wiz.has_agents_md = report.has_agents_md;
                }
                self.doctor_report = Some(report);
                if self.show_doctor {
                    self.notice = "Environment check ready · press r to re-scan, o for /onboard, Esc to close.".into();
                }
            }
            RuntimeEvent::ExternalSessions(sessions) => {
                let count = sessions.len();
                self.external_sessions = sessions;
                self.refresh_startup_picker();
                self.notice = if count == 0 {
                    "No unimported external CLI sessions found for this workspace.".into()
                } else {
                    format!("Found {count} external CLI session(s) · Enter imports without running.")
                };
            }
            RuntimeEvent::ImportedSession(task) => {
                let id = task.id.clone();
                let provider_name = self.provider_display_name(&task.provider);
                self.provider.clone_from(&task.provider);
                self.tasks.insert(id.clone(), task);
                self.selected = Some(id);
                self.subagent_path.clear();
                self.subagent_tree = None;
                self.changes_modal = None;
                self.task_changes.clear();
                self.scroll = 0;
                self.follow_transcript = true;
                transcript_changed = true;
                self.notice =
                    format!("Imported {provider_name} session. Send a message whenever you want to continue.");
            }
            RuntimeEvent::Forked(task) => {
                let id = task.id.clone();
                let short = short_session_id(&id);
                self.provider.clone_from(&task.provider);
                self.tasks.insert(id.clone(), task);
                self.selected = Some(id);
                self.subagent_path.clear();
                self.subagent_tree = None;
                self.changes_modal = None;
                self.task_changes.clear();
                self.scroll = 0;
                self.follow_transcript = true;
                transcript_changed = true;
                self.notice = format!("Forked into independent conversation #{short}. Original session is untouched.");
            }
            RuntimeEvent::RolledBack { task, restored_prompt } => {
                if self.selected.as_deref() == Some(task.as_str()) {
                    if let Some(prompt) = restored_prompt.filter(|p| !p.trim().is_empty())
                        && self.draft.text.trim().is_empty()
                    {
                        self.draft.replace(prompt);
                    }
                    self.scroll = 0;
                    self.follow_transcript = true;
                    transcript_changed = true;
                    self.notice =
                        "Rewound conversation turn · prompt restored in composer (files on disk unchanged).".into();
                }
            }
            RuntimeEvent::Unqueued { restored_prompt, restored_images } => {
                if self.draft.text.trim().is_empty() {
                    self.draft.replace(restored_prompt);
                }
                for img in restored_images {
                    if self.draft_images.len() < 6 {
                        self.draft_images.push(img);
                    }
                }
                self.notice = "Popped queued follow-up back into composer.".into();
            }
            RuntimeEvent::Queued { text, .. } => {
                if !text.trim().is_empty() && self.prompt_history.last().map(String::as_str) != Some(text.as_str()) {
                    self.prompt_history.push(text);
                    if self.prompt_history.len() > 50 {
                        self.prompt_history.remove(0);
                    }
                }
                self.history_cursor = None;
            }
            RuntimeEvent::QueueFailed { restored_prompt, restored_images, error } => {
                if self.draft.text.trim().is_empty() {
                    self.draft.replace(restored_prompt);
                } else if !restored_prompt.trim().is_empty() {
                    let combined = format!("{restored_prompt}\n{}", self.draft.text);
                    self.draft.replace(combined);
                }
                for img in restored_images {
                    if self.draft_images.len() < 6 {
                        self.draft_images.push(img);
                    }
                }
                self.notice = error;
            }
            RuntimeEvent::Entries { task, entries } => {
                self.pending_entry_refresh.remove(&task);
                self.histories.insert(task.clone(), entries);
                self.check_critique_completion(&task);
                transcript_changed |= self.selected.as_deref() == Some(task.as_str());
                if let Some(buffered) = self.loading.remove(&task) {
                    for event in buffered {
                        effects.extend(self.apply(RuntimeEvent::Agent(event)));
                    }
                }
                effects.extend(self.advance_interactive_plan());
            }
            RuntimeEvent::SubagentEntries { task, subagent, entries } => {
                self.subagent_histories.insert((task.clone(), subagent), entries);
                transcript_changed |= self.selected.as_deref() == Some(task.as_str());
            }
            RuntimeEvent::TaskChanges { task, changes, uncommitted_count, commit_count } => {
                if self.selected.as_deref() == Some(task.as_str()) {
                    self.task_changes = changes;
                    self.task_uncommitted_count = uncommitted_count;
                    self.task_commit_count = commit_count;
                    if let Some(modal) = &mut self.changes_modal {
                        modal.selected = modal.selected.min(self.task_changes.len().saturating_sub(1));
                    }
                }
            }
            RuntimeEvent::ChangesAccepted { task, outcome } => {
                if self.selected.as_deref() == Some(task.as_str()) {
                    if outcome.skipped.is_empty() {
                        self.notice =
                            format!("Applied {} file(s) from worktree into local checkout.", outcome.accepted.len());
                    } else {
                        self.notice = format!(
                            "Applied {} file(s); skipped {} conflicting file(s) in local checkout.",
                            outcome.accepted.len(),
                            outcome.skipped.len()
                        );
                    }
                }
            }
            RuntimeEvent::ChangesReverted { task } => {
                if self.selected.as_deref() == Some(task.as_str()) {
                    self.notice = "Reverted task file changes.".into();
                }
            }
            RuntimeEvent::McpServers(servers) => {
                self.mcp_servers = servers;
                if self.picker.as_ref().is_some_and(|p| p.kind == PickerKind::McpServers) {
                    let items = self.mcp_picker_items();
                    if let Some(p) = &mut self.picker {
                        p.replace_items(items);
                    }
                }
            }
            RuntimeEvent::ProviderCommands { provider, commands } => {
                self.provider_commands.insert(provider, commands);
            }
            RuntimeEvent::ParallelSpawned { tasks: spawned, errors } => {
                let pending_nodes = std::mem::take(&mut self.pending_team_node_ids);
                if !pending_nodes.is_empty()
                    && let Some(plan) = self.team_plan.as_mut()
                {
                    plan.bind_spawned_tasks(&pending_nodes, &spawned);
                }
                let mut names = Vec::new();
                for t in spawned {
                    names.push(format!("{} (#{})", self.provider_display_name(&t.provider), short_session_id(&t.id)));
                    self.tasks.insert(t.id.clone(), t);
                }
                if let Some(ref plan) = self.team_plan {
                    self.notice = format!("{} · {}", plan.summary_line(), names.join(", "));
                } else if names.is_empty() && !errors.is_empty() {
                    self.notice = format!("Parallel spawn failed: {}", errors.join(" · "));
                } else if errors.is_empty() {
                    self.notice = format!(
                        "Spawned {} parallel session(s): {} · Ctrl+B or Alt+A (/tree) to inspect.",
                        names.len(),
                        names.join(", ")
                    );
                } else {
                    self.notice =
                        format!("Spawned {} ({}); warnings: {}", names.len(), names.join(", "), errors.join(" · "));
                }
            }
            RuntimeEvent::HookFinished { task, outcome, auto_fix } => {
                if outcome.passed {
                    if let Some(id) = &task {
                        self.hook_retries.insert(id.clone(), 0);
                    }
                    self.notice = format!(
                        "✓ Verify hook passed (`{}` · {}ms)",
                        truncate_chars(&outcome.command, 36),
                        outcome.duration_ms
                    );
                } else {
                    let max_retries = self.hooks.effective_max_retries();
                    let retries = task.as_ref().and_then(|id| self.hook_retries.get(id)).copied().unwrap_or(0);
                    if auto_fix
                        && !self.submitting
                        && self.pending_submit.is_none()
                        && retries < max_retries
                        && let Some(id) = task
                        && let Some(t) = self.tasks.get(&id).cloned()
                        && matches!(t.status, AgentStatus::Ready)
                    {
                        self.hook_retries.insert(id.clone(), retries + 1);
                        let feedback = format!(
                            "Post-turn verification hook `{}` failed (exit {:?}, attempt {}/{}). Please fix the failure:\n\n```\n{}\n```",
                            outcome.command,
                            outcome.exit_code,
                            retries + 1,
                            max_retries,
                            outcome.output
                        );
                        self.notice = format!(
                            "✕ Verify hook failed ({}/{}) — sending error output back to agent…",
                            retries + 1,
                            max_retries
                        );
                        effects.push(RuntimeCommand::Submit {
                            task: Some(id),
                            provider: t.provider,
                            text: feedback,
                            files: Vec::new(),
                            images: Vec::new(),
                            config: Vec::new(),
                            isolation: t.isolation,
                        });
                    } else {
                        let snippet = if outcome.output.is_empty() {
                            format!("exit {:?}", outcome.exit_code)
                        } else {
                            single_line_preview(&outcome.output, 110)
                        };
                        self.notice =
                            format!("✕ Verify hook `{}` failed: {}", truncate_chars(&outcome.command, 28), snippet);
                    }
                }
            }
            RuntimeEvent::Submitted { task, text } => {
                self.submitting = false;
                if std::mem::take(&mut self.cancel_on_submitted) {
                    self.restore_pending_submit(Route::ThisComputer);
                    self.selected = Some(task.clone());
                    self.notice = "Stopping the pending turn. Your draft is kept.".into();
                    effects.push(RuntimeCommand::Cancel(task));
                    return effects;
                }
                if self.pending_submit.as_ref().is_some_and(|(r, _)| *r == Route::ThisComputer) {
                    self.pending_submit = None;
                    self.pending_submit_images.clear();
                    self.pending_submit_files.clear();
                }
                if self.route == Route::ThisComputer
                    && (self.draft.text.trim() == text
                        || self.draft.text.strip_prefix("/send ").is_some_and(|draft| draft.trim() == text))
                {
                    self.draft.replace("");
                }
                self.record_prompt_history(&text);
                self.selected = Some(task.clone());
                if let Some(plan) = self.interactive_plan.as_mut() {
                    match &mut plan.phase {
                        crate::workflow::PlanPhase::Drafting { task_id } if task_id.is_none() => {
                            *task_id = Some(task.clone());
                        }
                        crate::workflow::PlanPhase::Executing { task_id, .. } if task_id.is_none() => {
                            *task_id = Some(task.clone());
                        }
                        _ => {}
                    }
                }
                self.follow_transcript = true;
                self.scroll = 0;
                if self.route == Route::ThisComputer {
                    let entries = self.histories.entry(task).or_default();
                    let pending = !entries.iter().rev().any(|entry| match entry {
                        AgentEntry::User { text: sent, .. } => sent == &text,
                        _ => false,
                    });
                    if pending {
                        entries.push(AgentEntry::User {
                            text,
                            attachments: Vec::new(),
                            images: Vec::new(),
                            sent_ms: None,
                            done_ms: None,
                            steered: false,
                        });
                        transcript_changed = true;
                    }
                    self.notice = "Agent running · Ctrl+C stops this turn".into();
                }
                effects.extend(self.advance_interactive_plan());
            }
            RuntimeEvent::LocalRejected(error) => {
                self.submitting = false;
                self.cancel_on_submitted = false;
                self.restore_pending_submit(Route::ThisComputer);
                if let Some(plan) = self.interactive_plan.as_mut()
                    && matches!(
                        plan.phase,
                        crate::workflow::PlanPhase::Drafting { .. } | crate::workflow::PlanPhase::Executing { .. }
                    )
                {
                    let tid = match &plan.phase {
                        crate::workflow::PlanPhase::Drafting { task_id }
                        | crate::workflow::PlanPhase::Executing { task_id, .. } => task_id.clone(),
                        _ => None,
                    };
                    if let Some(id) = tid
                        && let Some(t) = self.tasks.get_mut(&id)
                        && t.status == AgentStatus::Starting
                    {
                        t.status = AgentStatus::Ready;
                    }
                    for step in &mut plan.steps {
                        if step.status == crate::workflow::PlanStepStatus::Running {
                            step.status = crate::workflow::PlanStepStatus::Pending;
                        }
                    }
                    plan.phase = crate::workflow::PlanPhase::Paused { reason: error.clone() };
                }
                self.notice = error;
            }
            RuntimeEvent::Error(error) => {
                self.notice = error;
                if let Some(permission) = &mut self.permission {
                    permission.sending = false;
                }
                if let Some(question) = &mut self.question_prompt {
                    question.sending = false;
                }
                let buffered = std::mem::take(&mut self.loading);
                for events in buffered.into_values() {
                    for event in events {
                        effects.extend(self.apply(RuntimeEvent::Agent(event)));
                    }
                }
            }
            RuntimeEvent::Agent(event) => {
                let entry_task = match &event {
                    AgentEvent::Entry { task, subagent: None, .. }
                    | AgentEvent::Append { task, subagent: None, .. }
                    | AgentEvent::Truncated { task, .. } => Some(task),
                    _ => None,
                };
                if let Some(buffer) = entry_task.and_then(|task| self.loading.get_mut(task)) {
                    buffer.push(event);
                    return Vec::new();
                }
                match event {
                    AgentEvent::Task { task } => {
                        let is_new = !self.tasks.contains_key(&task.id);
                        if is_new
                            && self.submitting
                            && !self.cancel_on_submitted
                            && self.selected.is_none()
                            && self.route == Route::ThisComputer
                            && task.provider == self.provider
                            && matches!(task.status, AgentStatus::Starting | AgentStatus::Running)
                        {
                            self.selected = Some(task.id.clone());
                            self.follow_transcript = true;
                            self.scroll = 0;
                            transcript_changed = true;
                        }
                        let prev_status = self.tasks.get(&task.id).map(|old| old.status);
                        let changed = prev_status != Some(task.status);
                        let was_active = matches!(
                            prev_status,
                            Some(AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput)
                        );
                        if changed && was_active {
                            match task.status {
                                AgentStatus::Ready => {
                                    self.terminal_completion = Some((ProgramState::Done, Some(task.title.clone())));
                                    if let Some(post_cmd) =
                                        self.hooks.post_turn.as_deref().map(str::trim).filter(|s| !s.is_empty())
                                    {
                                        effects.push(RuntimeCommand::RunHook {
                                            task: Some(task.id.clone()),
                                            cwd: task.cwd.0.clone(),
                                            command: post_cmd.to_owned(),
                                            auto_fix: self.hooks.auto_fix,
                                        });
                                    }
                                    if self.changes_modal.is_some() && self.selected.as_deref() == Some(&task.id) {
                                        effects.push(RuntimeCommand::LoadChanges { task: task.id.clone() });
                                    }
                                }
                                AgentStatus::Failed | AgentStatus::Limited => {
                                    self.terminal_completion =
                                        Some((ProgramState::Error, task.error.clone().or(Some(task.title.clone()))));
                                }
                                _ => {}
                            }
                        } else if matches!(task.status, AgentStatus::Starting | AgentStatus::Running) {
                            self.terminal_completion = None;
                        }
                        if changed && self.selected.as_deref() == Some(&task.id) {
                            self.notice = match task.status {
                                AgentStatus::Ready => "Ready · Enter sends your next prompt".into(),
                                AgentStatus::Failed | AgentStatus::Limited => {
                                    task.error.clone().unwrap_or_else(|| status_label(task.status).into())
                                }
                                AgentStatus::NeedsInput => "Your agent needs input".into(),
                                AgentStatus::Running | AgentStatus::Starting => {
                                    "Agent running · Ctrl+C stops this turn".into()
                                }
                                AgentStatus::Archived => "Archived conversation".into(),
                            };
                        }
                        let updated_id = task.id.clone();
                        self.tasks.insert(updated_id.clone(), *task);
                        self.check_critique_completion(&updated_id);
                        effects.extend(self.advance_team_plan());
                        effects.extend(self.advance_interactive_plan());
                        effects.extend(self.enforce_budget_guardrails());
                    }
                    AgentEvent::Removed { id } => {
                        self.tasks.remove(&id);
                        self.histories.remove(&id);
                        self.split_panes.retain(|p| p != &id);
                        self.subagent_histories.retain(|(task_id, _), _| task_id != &id);
                        self.loading.remove(&id);
                        if self.selected.as_deref() == Some(&id) {
                            self.selected = None;
                            self.subagent_path.clear();
                            transcript_changed = true;
                        }
                        if let Some(comp) = self.compare_modal.as_mut() {
                            comp.cards.retain(|c| c.id != id);
                            comp.selected = comp.selected.min(comp.cards.len().saturating_sub(1));
                        }
                    }
                    AgentEvent::Truncated { task, length } => {
                        if let Some(entries) = self.histories.get_mut(&task) {
                            entries.truncate(length as usize);
                        }
                    }
                    AgentEvent::Entry { task, subagent: None, index, entry } => {
                        let entries = self.histories.entry(task.clone()).or_default();
                        if (index as usize) < entries.len() {
                            let newer = match (&entries[index as usize], &entry) {
                                (AgentEntry::Agent { text: have }, AgentEntry::Agent { text: incoming })
                                | (
                                    AgentEntry::Thought { text: have, .. },
                                    AgentEntry::Thought { text: incoming, .. },
                                ) => have.len() > incoming.len() && have.starts_with(incoming),
                                (
                                    AgentEntry::Permission { id: current_id, chosen: Some(_), .. },
                                    AgentEntry::Permission { id: incoming_id, chosen: None, .. },
                                ) => current_id == incoming_id,
                                (
                                    AgentEntry::Question { id: current_id, chosen: Some(_), .. },
                                    AgentEntry::Question { id: incoming_id, chosen: None, .. },
                                ) => current_id == incoming_id,
                                _ => false,
                            };
                            if !newer {
                                entries[index as usize] = entry;
                                transcript_changed |= self.selected.as_deref() == Some(task.as_str());
                            }
                        } else if index as usize == entries.len() {
                            entries.push(entry);
                            transcript_changed |= self.selected.as_deref() == Some(task.as_str());
                        } else {
                            self.request_entry_refresh(&task, &mut effects);
                        }
                    }
                    AgentEvent::Append { task, subagent: None, index, from, text } => {
                        let selected = self.selected.as_deref() == Some(task.as_str());
                        let entries = self.histories.entry(task.clone()).or_default();
                        let index = index as usize;
                        if index > entries.len() {
                            self.request_entry_refresh(&task, &mut effects);
                        } else if index == entries.len() {
                            if from == 0 {
                                entries.push(AgentEntry::Agent { text: text.clone() });
                                transcript_changed |= selected;
                            } else {
                                self.request_entry_refresh(&task, &mut effects);
                            }
                        } else {
                            let matched = match &mut entries[index] {
                                AgentEntry::Agent { text: current } | AgentEntry::Thought { text: current, .. } => {
                                    append_utf16(current, from, &text)
                                }
                                _ => false,
                            };
                            if matched {
                                transcript_changed |= selected;
                            } else if from == 0 {
                                entries[index] = AgentEntry::Agent { text: text.clone() };
                                transcript_changed |= selected;
                            } else {
                                self.request_entry_refresh(&task, &mut effects);
                            }
                        }
                    }
                    AgentEvent::Entry { task, subagent: Some(sub), index, entry } => {
                        let entries = self.subagent_histories.entry((task.clone(), sub.clone())).or_default();
                        let idx = index as usize;
                        if idx < entries.len() {
                            let newer = match (&entries[idx], &entry) {
                                (AgentEntry::Agent { text: have }, AgentEntry::Agent { text: incoming })
                                | (
                                    AgentEntry::Thought { text: have, .. },
                                    AgentEntry::Thought { text: incoming, .. },
                                ) => have.len() > incoming.len() && have.starts_with(incoming),
                                _ => false,
                            };
                            if !newer {
                                entries[idx] = entry;
                                transcript_changed |= self.selected.as_deref() == Some(task.as_str());
                            }
                        } else if idx == entries.len() {
                            entries.push(entry);
                            transcript_changed |= self.selected.as_deref() == Some(task.as_str());
                        } else {
                            effects.push(RuntimeCommand::LoadSubagentEntries { task: task.clone(), subagent: sub });
                        }
                    }
                    AgentEvent::Append { task, subagent: Some(sub), index, from, text } => {
                        let selected = self.selected.as_deref() == Some(task.as_str());
                        let entries = self.subagent_histories.entry((task.clone(), sub.clone())).or_default();
                        let idx = index as usize;
                        if idx > entries.len() {
                            effects.push(RuntimeCommand::LoadSubagentEntries { task: task.clone(), subagent: sub });
                        } else if idx == entries.len() {
                            if from == 0 {
                                entries.push(AgentEntry::Agent { text });
                                transcript_changed |= selected;
                            } else {
                                effects.push(RuntimeCommand::LoadSubagentEntries { task: task.clone(), subagent: sub });
                            }
                        } else if let Some(entry) = entries.get_mut(idx) {
                            let matched = match entry {
                                AgentEntry::Agent { text: current } | AgentEntry::Thought { text: current, .. } => {
                                    append_utf16(current, from, &text)
                                }
                                _ => false,
                            };
                            if matched {
                                transcript_changed |= selected;
                            } else if from == 0 {
                                *entry = AgentEntry::Agent { text };
                                transcript_changed |= selected;
                            } else {
                                effects.push(RuntimeCommand::LoadSubagentEntries { task: task.clone(), subagent: sub });
                            }
                        }
                    }
                    AgentEvent::Limits { provider, limits } => {
                        self.provider_limits.insert(provider, limits);
                    }
                    AgentEvent::ModelCatalog { .. } => {}
                    _ => {}
                }
            }
        }
        self.sync_permission();
        if transcript_changed {
            self.pin_transcript_tail();
        }
        effects
    }

    fn diff_viewer_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let Some(viewer) = self.diff_viewer.as_mut() else {
            return Vec::new();
        };
        match key.code {
            KeyCode::Esc | KeyCode::Char('q') => {
                self.diff_viewer = None;
            }
            KeyCode::Up | KeyCode::Char('k') => viewer.scroll = viewer.scroll.saturating_sub(1),
            KeyCode::Down | KeyCode::Char('j') => viewer.scroll = viewer.scroll.saturating_add(1),
            KeyCode::PageUp => viewer.scroll = viewer.scroll.saturating_sub(12),
            KeyCode::PageDown => viewer.scroll = viewer.scroll.saturating_add(12),
            KeyCode::Home => viewer.scroll = 0,
            KeyCode::Char(']') | KeyCode::Tab => {
                if !viewer.hunks.is_empty() {
                    viewer.selected_hunk = (viewer.selected_hunk + 1).min(viewer.hunks.len() - 1);
                    viewer.scroll = viewer.hunks[viewer.selected_hunk].start_line.saturating_sub(2);
                }
            }
            KeyCode::Char('[') | KeyCode::BackTab => {
                if !viewer.hunks.is_empty() {
                    viewer.selected_hunk = viewer.selected_hunk.saturating_sub(1);
                    viewer.scroll = viewer.hunks[viewer.selected_hunk].start_line.saturating_sub(2);
                }
            }
            KeyCode::Char('a') => {
                if let Some(hunk) = viewer.hunks.get(viewer.selected_hunk).cloned() {
                    let is_wt = self.task().is_some_and(|t| t.isolation == Isolation::Worktree);
                    if !is_wt {
                        self.notice =
                            "Hunk is already in your local checkout — press `x` to revert it, or use `-w` worktrees to cherry-apply.".into();
                        return Vec::new();
                    }
                    self.notice = format!("Applying hunk {}:{} into local checkout…", hunk.rel_path, hunk.new_start);
                    return vec![RuntimeCommand::ApplyHunk {
                        task: self.selected.clone(),
                        patch: hunk.patch_text,
                        reverse: false,
                    }];
                }
            }
            KeyCode::Char('x') => {
                if let Some(hunk) = viewer.hunks.get(viewer.selected_hunk).cloned() {
                    self.notice = format!("Reverting hunk {}:{}…", hunk.rel_path, hunk.new_start);
                    return vec![RuntimeCommand::ApplyHunk {
                        task: self.selected.clone(),
                        patch: hunk.patch_text,
                        reverse: true,
                    }];
                }
            }
            KeyCode::Char('c') => {
                if let Some(hunk) = viewer.hunks.get(viewer.selected_hunk).cloned() {
                    self.diff_viewer = None;
                    let token = format!("@{} (line {}) ", hunk.rel_path, hunk.new_start.max(1));
                    if !self.draft.text.is_empty() && !self.draft.text.ends_with(char::is_whitespace) {
                        self.draft.insert(" ");
                    }
                    self.draft.insert(&token);
                    self.notice = format!(
                        "Commenting on {}:{} — type feedback and press Enter.",
                        hunk.rel_path,
                        hunk.new_start.max(1)
                    );
                }
            }
            KeyCode::Char('o') => {
                if let Some(hunk) = viewer.hunks.get(viewer.selected_hunk).cloned() {
                    let rel = hunk.rel_path;
                    let line = hunk.new_start.max(1);
                    match open_file_in_coldwave_ide(&self.project, &rel, Some(line)) {
                        Ok(()) => self.notice = format!("Opened {rel}:{line} in Coldwave IDE."),
                        Err(err) => self.notice = err,
                    }
                }
            }
            _ => {}
        }
        Vec::new()
    }

    fn copy_last_reply(&mut self) {
        let latest = match self.route {
            Route::ThisComputer => self.entries().iter().rev().find_map(|entry| match entry {
                AgentEntry::Agent { text } if !text.trim().is_empty() => Some(text.as_str()),
                _ => None,
            }),
            Route::LocalCrew => self
                .crew_view
                .entries
                .iter()
                .enumerate()
                .rev()
                .find_map(|(idx, entry)| match entry {
                    AgentEntry::Agent { text }
                        if !text.trim().is_empty()
                            && matches!(
                                self.crew_view.presentation.get(&idx),
                                Some(crate::crew::CrewPresentation::Response | crate::crew::CrewPresentation::Result)
                            ) =>
                    {
                        Some(text.as_str())
                    }
                    _ => None,
                })
                .or_else(|| {
                    self.crew_view.messages.iter().rev().find_map(|msg| {
                        matches!(msg.role.as_str(), "assistant" | "agent")
                            .then_some(msg.text.as_str())
                            .filter(|t| !t.trim().is_empty())
                    })
                }),
        };
        let Some(text) = latest else {
            self.notice = "No agent reply to copy yet.".into();
            return;
        };
        match copy_to_clipboard(text) {
            Ok(()) => self.notice = format!("Copied last reply ({} chars) to clipboard.", text.chars().count()),
            Err(err) => self.notice = format!("Could not copy to clipboard: {err}"),
        }
    }

    pub fn paste_clipboard_image(&mut self) -> Vec<RuntimeCommand> {
        if self.draft_images.len() + self.pending_drop_images >= 6 {
            self.notice = "Up to 6 images can be attached per prompt (/image clear removes them).".into();
            return Vec::new();
        }
        self.notice = "Checking clipboard for screenshot / image…".into();
        vec![RuntimeCommand::PasteClipboardImage]
    }

    pub fn attach_workspace_image(&mut self, rel_or_path: &str) -> Result<String, String> {
        if self.draft_images.len() >= 6 {
            return Err("Up to 6 images can be attached per prompt (/image clear removes them).".into());
        }
        let cleaned = rel_or_path.trim().trim_matches(['"', '\'']);
        if cleaned.is_empty() {
            return Err("Usage: /image [image-path | clear]".into());
        }
        let expanded = crate::onboard::expand_tilde_path(cleaned);
        let joined = if expanded.is_absolute() { expanded } else { std::path::Path::new(&self.project).join(expanded) };
        let image = crate::runtime::load_image_file_any_format(&joined)?;
        self.draft_images.push(image);
        let n = self.draft_images.len();
        let summary = format!("Attached [Image #{n}] ({cleaned})");
        if let Some(wiz) = self.onboarding.as_mut() {
            wiz.note_multimodal(summary.clone());
        }
        Ok(format!("{summary} · /image clear removes attachments."))
    }

    pub fn open_onboarding_wizard(&mut self) -> Vec<RuntimeCommand> {
        let project_path = std::path::Path::new(&self.project);
        let has_agents_md = project_path.join("AGENTS.md").is_file() || project_path.join("CLAUDE.md").is_file();
        let mut wiz = crate::onboard::OnboardingWizard::new(
            &self.providers,
            &self.provider,
            self.theme.is_light(),
            self.new_task_isolation == Isolation::Worktree,
            self.sandbox_mode != crate::workflow::SandboxMode::Off,
            has_agents_md,
        );
        if !self.draft_images.is_empty() || !self.draft_files.is_empty() {
            wiz.note_multimodal(format!(
                "{} image(s), {} file(s) ready in composer",
                self.draft_images.len(),
                self.draft_files.len()
            ));
        }
        self.onboarding = Some(wiz);
        self.notice =
            "Welcome to Coldwave! ↑↓ select · Space toggle · Enter next · drag files/screenshots on Step 3 · Esc skip."
                .into();
        vec![RuntimeCommand::RunDoctor]
    }

    fn onboarding_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let Some(mut wiz) = self.onboarding.take() else {
            return Vec::new();
        };
        let mut effects = Vec::new();
        match key.code {
            KeyCode::Esc => {
                // Save onboarded marker even if skipped so we never nag on next launch (/onboard reopens anytime).
                let prefs = crate::onboard::GlobalPreferences {
                    onboarded_version: Some(crate::version::TERMINAL_VERSION.to_owned()),
                    default_provider: Some(self.provider.clone()),
                    theme: Some(self.theme.as_str().to_owned()),
                    default_worktree: self.new_task_isolation == Isolation::Worktree,
                    default_sandbox: Some(self.sandbox_mode.label().to_ascii_lowercase()),
                    bento_studio: Some(self.bento.is_active()),
                    bento_split_col: Some(self.bento.split_col_pct),
                    bento_split_row: Some(self.bento.split_row_pct),
                };
                let _ = crate::storage::Storage::save_global_preferences(self.prefs_root.clone(), &prefs);
                self.notice =
                    "Onboarding closed · run /onboard or /doctor anytime, or /1–/4 for starter missions.".into();
                effects
            }
            KeyCode::Char('r') if wiz.step == 0 => {
                self.notice = "Re-scanning installed harnesses & environment…".into();
                self.onboarding = Some(wiz);
                vec![RuntimeCommand::RunDoctor]
            }
            KeyCode::Left | KeyCode::BackTab => {
                wiz.step = wiz.step.saturating_sub(1);
                self.onboarding = Some(wiz);
                effects
            }
            KeyCode::Up | KeyCode::Char('k') => {
                match wiz.step {
                    0 => {
                        let count = self.providers.len().max(1);
                        wiz.selected_provider_idx = (wiz.selected_provider_idx + count - 1) % count;
                        if let Some(p) = self.providers.get(wiz.selected_provider_idx) {
                            self.provider.clone_from(&p.id);
                        }
                    }
                    1 => wiz.safety_row = (wiz.safety_row + 2) % 3,
                    2 => wiz.bootstrap_agents_md = !wiz.bootstrap_agents_md,
                    _ => {}
                }
                self.onboarding = Some(wiz);
                effects
            }
            KeyCode::Down | KeyCode::Char('j') => {
                match wiz.step {
                    0 => {
                        let count = self.providers.len().max(1);
                        wiz.selected_provider_idx = (wiz.selected_provider_idx + 1) % count;
                        if let Some(p) = self.providers.get(wiz.selected_provider_idx) {
                            self.provider.clone_from(&p.id);
                        }
                    }
                    1 => wiz.safety_row = (wiz.safety_row + 1) % 3,
                    2 => wiz.bootstrap_agents_md = !wiz.bootstrap_agents_md,
                    _ => {}
                }
                self.onboarding = Some(wiz);
                effects
            }
            KeyCode::Char(' ') | KeyCode::Tab => {
                match wiz.step {
                    0 => {
                        let count = self.providers.len().max(1);
                        wiz.selected_provider_idx = (wiz.selected_provider_idx + 1) % count;
                        if let Some(p) = self.providers.get(wiz.selected_provider_idx) {
                            self.provider.clone_from(&p.id);
                        }
                    }
                    1 => match wiz.safety_row {
                        0 => {
                            wiz.theme_light = !wiz.theme_light;
                            self.theme = if wiz.theme_light { ThemeMode::Light } else { ThemeMode::Dark };
                            self.transcript_revision = self.transcript_revision.wrapping_add(1);
                        }
                        1 => {
                            wiz.default_worktree = !wiz.default_worktree;
                            self.new_task_isolation =
                                if wiz.default_worktree { Isolation::Worktree } else { Isolation::Local };
                        }
                        _ => {
                            wiz.sandbox_workspace = !wiz.sandbox_workspace;
                            self.sandbox_mode = if wiz.sandbox_workspace {
                                crate::workflow::SandboxMode::WorkspaceWrite
                            } else {
                                crate::workflow::SandboxMode::Off
                            };
                            effects.push(RuntimeCommand::SetSandboxMode(self.sandbox_mode));
                        }
                    },
                    2 if !wiz.has_agents_md => {
                        wiz.bootstrap_agents_md = !wiz.bootstrap_agents_md;
                    }
                    _ => {}
                }
                self.onboarding = Some(wiz);
                effects
            }
            KeyCode::Right | KeyCode::Enter => {
                if wiz.step < 2 {
                    if wiz.step == 0
                        && let Some(p) = self.providers.get(wiz.selected_provider_idx)
                    {
                        self.provider.clone_from(&p.id);
                    }
                    wiz.step += 1;
                    self.onboarding = Some(wiz);
                    return effects;
                }
                // Step 3 -> Finish & Persist!
                if let Some(p) = self.providers.get(wiz.selected_provider_idx) {
                    self.provider.clone_from(&p.id);
                }
                self.theme = if wiz.theme_light { ThemeMode::Light } else { ThemeMode::Dark };
                self.new_task_isolation = if wiz.default_worktree { Isolation::Worktree } else { Isolation::Local };
                self.sandbox_mode = if wiz.sandbox_workspace {
                    crate::workflow::SandboxMode::WorkspaceWrite
                } else {
                    crate::workflow::SandboxMode::Off
                };
                effects.push(RuntimeCommand::SetSandboxMode(self.sandbox_mode));
                effects.push(RuntimeCommand::Discover(self.provider.clone()));

                let prefs = crate::onboard::GlobalPreferences {
                    onboarded_version: Some(crate::version::TERMINAL_VERSION.to_owned()),
                    default_provider: Some(self.provider.clone()),
                    theme: Some(self.theme.as_str().to_owned()),
                    default_worktree: wiz.default_worktree,
                    default_sandbox: Some(if wiz.sandbox_workspace { "workspace".into() } else { "off".into() }),
                    bento_studio: Some(self.bento.is_active()),
                    bento_split_col: Some(self.bento.split_col_pct),
                    bento_split_row: Some(self.bento.split_row_pct),
                };
                let _ = crate::storage::Storage::save_global_preferences(self.prefs_root.clone(), &prefs);

                let mut init_note = String::new();
                if wiz.bootstrap_agents_md && !wiz.has_agents_md {
                    self.handle_init_slash("");
                    init_note = " · generated AGENTS.md".into();
                }
                self.transcript_revision = self.transcript_revision.wrapping_add(1);
                self.notice = format!(
                    "All set with {}{init_note}! Try /1–/4 starter missions, drag files from Finder, or paste screenshots (Ctrl+V).",
                    self.provider_display_name(&self.provider)
                );
                effects
            }
            _ => {
                self.onboarding = Some(wiz);
                effects
            }
        }
    }

    pub fn starter_missions(&self) -> Vec<crate::onboard::StarterMission> {
        let ready: Vec<String> = self.providers.iter().filter(|p| p.installed).map(|p| p.id.clone()).collect();
        let project_path = std::path::Path::new(&self.project);
        let has_agents_md = self.doctor_report.as_ref().map_or_else(
            || project_path.join("AGENTS.md").is_file() || project_path.join("CLAUDE.md").is_file(),
            |r| r.has_agents_md,
        );
        crate::onboard::starter_missions(&ready, has_agents_md)
    }

    pub fn trigger_starter_mission(&mut self, number: usize) -> Vec<RuntimeCommand> {
        let missions = self.starter_missions();
        let Some(mission) = missions.into_iter().find(|m| m.number == number) else {
            return Vec::new();
        };
        if mission.immediate_slash {
            self.draft.replace(mission.command_or_prompt);
            return self.submit();
        }
        self.draft.replace(mission.command_or_prompt);
        self.draft.end();
        self.notice = format!(
            "Mission #{}: {} ready in composer — press Enter to launch or edit first!",
            mission.number, mission.title
        );
        Vec::new()
    }

    fn find_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        match (key.modifiers, key.code) {
            (_, KeyCode::Esc) => {
                self.find_query = None;
                self.find_editing = false;
                self.transcript_revision = self.transcript_revision.wrapping_add(1);
            }
            (_, KeyCode::Enter) => {
                self.find_editing = false;
                if self.find_query.as_deref().is_some_and(|q| q.trim().is_empty()) {
                    self.find_query = None;
                    self.transcript_revision = self.transcript_revision.wrapping_add(1);
                }
            }
            (modifiers, KeyCode::Char('u')) if modifiers.contains(KeyModifiers::CONTROL) => {
                if let Some(q) = &mut self.find_query {
                    q.clear();
                    self.transcript_revision = self.transcript_revision.wrapping_add(1);
                }
            }
            (modifiers, KeyCode::Char('w')) if modifiers.contains(KeyModifiers::CONTROL) => {
                if let Some(q) = &mut self.find_query {
                    delete_word_in_string(q);
                    self.transcript_revision = self.transcript_revision.wrapping_add(1);
                }
            }
            (modifiers, KeyCode::Backspace) => {
                if let Some(q) = &mut self.find_query {
                    if modifiers.contains(KeyModifiers::SUPER) {
                        q.clear();
                    } else if modifiers.intersects(KeyModifiers::ALT | KeyModifiers::CONTROL) {
                        delete_word_in_string(q);
                    } else {
                        pop_grapheme(q);
                    }
                    self.transcript_revision = self.transcript_revision.wrapping_add(1);
                }
            }
            (_, KeyCode::Up) => self.scroll_transcript_by(2),
            (_, KeyCode::Down) => self.scroll_transcript_by(-2),
            (_, KeyCode::PageUp) => self.scroll_transcript_by(8),
            (_, KeyCode::PageDown) => self.scroll_transcript_by(-8),
            (modifiers, KeyCode::Char(c))
                if !modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT | KeyModifiers::SUPER) =>
            {
                let q = self.find_query.get_or_insert_with(String::new);
                if q.len() < 128 {
                    q.push(c);
                    self.transcript_revision = self.transcript_revision.wrapping_add(1);
                }
            }
            _ => {}
        }
        Vec::new()
    }

    pub fn cycle_mode(&mut self) -> Vec<RuntimeCommand> {
        if self.route != Route::ThisComputer {
            self.notice =
                format!("Shift+Tab cycles agent modes on {} (F1 switches route).", Route::ThisComputer.label());
            return Vec::new();
        }
        if self.busy() {
            self.notice = "Wait for this turn to finish before cycling mode.".into();
            return Vec::new();
        }
        let Some((option_id, option_title, next_val, next_name)) = self
            .config()
            .into_iter()
            .find(|o| o.category.as_deref() == Some("mode"))
            .or_else(|| self.config_for("workflow"))
            .or_else(|| self.config_for("mode"))
            .and_then(|option| {
                if option.values.is_empty() {
                    return None;
                }
                let current = self.current_value(option);
                let next_idx = current
                    .and_then(|cur| option.values.iter().position(|v| v.value == cur))
                    .map_or(0, |idx| (idx + 1) % option.values.len());
                let next = &option.values[next_idx];
                Some((option.id.clone(), option.name.clone(), next.value.clone(), next.name.clone()))
            })
        else {
            self.notice = "No agent mode options advertised yet. Try /config once discovery finishes.".into();
            return Vec::new();
        };
        if let Some(task) = self.selected.clone() {
            self.notice = format!("{option_title} → {next_name} (Shift+Tab to cycle)");
            vec![RuntimeCommand::SetConfig { task, option: option_id, value: next_val }]
        } else {
            self.choices.retain(|choice| choice.id != option_id);
            self.choices.push(AgentConfigChoice { id: option_id, value: next_val });
            self.prune_choices();
            self.notice = format!("{option_title} → {next_name} (Shift+Tab to cycle)");
            Vec::new()
        }
    }

    pub fn sidebar_targets(&self) -> Vec<SidebarTarget> {
        let mut out = Vec::new();
        let mut local_tasks: Vec<_> = self.tasks.values().collect();
        local_tasks.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms).then_with(|| a.id.cmp(&b.id)));
        for task in local_tasks.into_iter().take(5) {
            let active = self.route == Route::ThisComputer && self.selected.as_deref() == Some(task.id.as_str());
            let running = matches!(task.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput);
            let badge = match task.provider.as_str() {
                "codex" => "Codex",
                "cursor" => "Cursor",
                "claude" => "Claude",
                "opencode" => "OpenCode",
                "copilot" => "Copilot",
                "gemini" => "Gemini",
                _ => "Local",
            };
            out.push(SidebarTarget {
                shortcut: out.len() + 1,
                route: Route::ThisComputer,
                badge,
                title: self.display_task_title(task),
                active,
                running,
                action: SidebarAction::LocalTask(task.id.clone()),
            });
        }
        let mut crew_members: Vec<_> = self.crew_view.members.iter().filter(|m| m.can_message && !m.archived).collect();
        if let Some(sel) = &self.crew_view.selected
            && !crew_members.iter().any(|m| m.id == sel.id)
        {
            crew_members.insert(0, sel);
        }
        for member in crew_members.into_iter().take(2) {
            if out.len() >= 9 {
                break;
            }
            let active =
                self.route == Route::LocalCrew && self.crew_view.selected.as_ref().is_some_and(|s| s.id == member.id);
            let running = member
                .status
                .as_deref()
                .is_some_and(|st| st.eq_ignore_ascii_case("busy") || st.eq_ignore_ascii_case("working"))
                || (active && (self.crew_busy || self.crew_observe));
            out.push(SidebarTarget {
                shortcut: out.len() + 1,
                route: Route::LocalCrew,
                badge: "Crew",
                title: member.name.clone(),
                active,
                running,
                action: SidebarAction::CrewMember(member.id.clone()),
            });
        }
        out
    }

    pub fn activate_sidebar_slot(&mut self, index: usize) -> Vec<RuntimeCommand> {
        let targets = self.sidebar_targets();
        let Some(target) = targets.get(index).cloned() else {
            return Vec::new();
        };
        let mut effects = Vec::new();
        if target.route != self.route {
            if self.busy() {
                self.notice = "Stop the current turn before switching route.".into();
                return Vec::new();
            }
            effects.extend(self.switch_route(target.route));
        }
        match target.action {
            SidebarAction::LocalTask(id) => {
                if self.selected.as_deref() != Some(id.as_str()) {
                    effects.extend(self.resume(id));
                }
            }
            SidebarAction::CrewMember(id) => {
                self.crew_selected_member = Some(id.clone());
                self.crew_busy = true;
                self.crew_observe = true;
                effects.push(RuntimeCommand::Crew(CrewCommand::Select(id)));
            }
        }
        effects
    }

    pub fn build_session_recap(&self) -> Option<String> {
        match self.route {
            Route::ThisComputer => {
                let entries = self.entries();
                if entries.is_empty() {
                    return None;
                }
                let turns = entries.iter().filter(|e| matches!(e, AgentEntry::User { .. })).count();
                let tools = entries.iter().filter(|e| matches!(e, AgentEntry::Tool { .. })).count();
                let mut files = Vec::new();
                for entry in entries.iter().rev() {
                    if let AgentEntry::Tool { diffs, locations, .. } = entry {
                        for d in diffs {
                            if let Some(name) = d.path.0.file_name().and_then(|n| n.to_str())
                                && !files.iter().any(|f: &String| f == name)
                                && files.len() < 4
                            {
                                files.push(name.to_owned());
                            }
                        }
                        for loc in locations {
                            if let Some(name) = loc.0.file_name().and_then(|n| n.to_str())
                                && !files.iter().any(|f: &String| f == name)
                                && files.len() < 4
                            {
                                files.push(name.to_owned());
                            }
                        }
                    }
                }
                let last_goal = entries
                    .iter()
                    .rev()
                    .find_map(|e| match e {
                        AgentEntry::User { text, .. } if !text.trim().is_empty() => {
                            Some(truncate_chars(&text.lines().collect::<Vec<_>>().join(" "), 110))
                        }
                        _ => None,
                    })
                    .unwrap_or_else(|| "Active session".into());
                let last_outcome = entries
                    .iter()
                    .rev()
                    .find_map(|e| match e {
                        AgentEntry::Agent { text } if !text.trim().is_empty() => {
                            let first = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
                            Some(truncate_chars(first.trim().trim_start_matches('#').trim(), 130))
                        }
                        _ => None,
                    })
                    .unwrap_or_else(|| "In progress".into());
                let files_part =
                    if files.is_empty() { String::new() } else { format!(" · files: {}", files.join(", ")) };
                Some(format!(
                    "{turns} turn(s), {tools} tool call(s){files_part}\nGoal: {last_goal}\nLatest: {last_outcome}"
                ))
            }
            Route::LocalCrew => {
                let entries = &self.crew_view.entries;
                if entries.is_empty() && self.crew_view.messages.is_empty() {
                    return None;
                }
                let member = self.crew_view.selected.as_ref().map(|m| m.name.as_str()).unwrap_or("Local Crew");
                let wakes = entries.iter().filter(|e| matches!(e, AgentEntry::User { .. })).count();
                let tools = entries.iter().filter(|e| matches!(e, AgentEntry::Tool { .. })).count();
                let latest = entries
                    .iter()
                    .rev()
                    .find_map(|e| match e {
                        AgentEntry::Agent { text } if !text.trim().is_empty() => {
                            let first = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
                            Some(truncate_chars(first.trim(), 140))
                        }
                        _ => None,
                    })
                    .unwrap_or_else(|| self.crew_view.notice.clone());
                Some(format!("{member} · {wakes} wake(s), {tools} tool event(s)\nLatest: {latest}"))
            }
        }
    }

    pub fn toggle_or_focus_sidebar(&mut self) {
        let targets = self.sidebar_targets();
        if !self.show_sidebar {
            self.show_sidebar = true;
            if !targets.is_empty() {
                self.sidebar_focused = true;
                self.sidebar_selected = targets.iter().position(|t| t.active).unwrap_or(0);
                self.notice = "Sessions rail focused · ↑↓ navigate · Enter open · Esc composer · Ctrl+B hide".into();
            } else {
                self.sidebar_focused = false;
                self.notice = "Sessions rail enabled on wide terminals (>= 136 cols).".into();
            }
        } else if !self.sidebar_focused && !targets.is_empty() {
            self.sidebar_focused = true;
            self.sidebar_selected = targets.iter().position(|t| t.active).unwrap_or(0);
            self.notice = "Sessions rail focused · ↑↓ navigate · Enter open · Esc composer · Ctrl+B hide".into();
        } else {
            self.sidebar_focused = false;
            self.show_sidebar = false;
            self.notice = "Sessions rail hidden (/sidebar or Ctrl+B to show & focus).".into();
        }
    }

    fn sidebar_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let targets = self.sidebar_targets();
        if targets.is_empty() {
            self.sidebar_focused = false;
            return Vec::new();
        }
        self.sidebar_selected = self.sidebar_selected.min(targets.len().saturating_sub(1));
        match (key.modifiers, key.code) {
            (modifiers, KeyCode::Char('b')) if modifiers.contains(KeyModifiers::CONTROL) => {
                self.sidebar_focused = false;
                self.show_sidebar = false;
                self.notice = "Sessions rail hidden (/sidebar or Ctrl+B to show & focus).".into();
                Vec::new()
            }
            (_, KeyCode::Esc | KeyCode::Tab | KeyCode::Right | KeyCode::Char('l')) => {
                self.sidebar_focused = false;
                self.notice = "Composer focused · Ctrl+B focuses sessions rail".into();
                Vec::new()
            }
            (_, KeyCode::Up | KeyCode::Char('k')) => {
                self.sidebar_selected = self.sidebar_selected.saturating_sub(1);
                Vec::new()
            }
            (_, KeyCode::Down | KeyCode::Char('j')) => {
                self.sidebar_selected = (self.sidebar_selected + 1).min(targets.len().saturating_sub(1));
                Vec::new()
            }
            (_, KeyCode::Home) => {
                self.sidebar_selected = 0;
                Vec::new()
            }
            (_, KeyCode::End) => {
                self.sidebar_selected = targets.len().saturating_sub(1);
                Vec::new()
            }
            (_, KeyCode::Enter | KeyCode::Char(' ')) => {
                let idx = self.sidebar_selected;
                self.sidebar_focused = false;
                self.activate_sidebar_slot(idx)
            }
            (modifiers, KeyCode::Char(d @ '1'..='9')) if !modifiers.contains(KeyModifiers::CONTROL) => {
                let idx = (d as usize) - ('1' as usize);
                if idx < targets.len() {
                    self.sidebar_selected = idx;
                    self.sidebar_focused = false;
                    self.activate_sidebar_slot(idx)
                } else {
                    Vec::new()
                }
            }
            _ => {
                self.sidebar_focused = false;
                self.handle_key(key)
            }
        }
    }

    pub fn open_links(&mut self) {
        let mut texts: Vec<String> = Vec::new();
        let mut tool_paths: Vec<String> = Vec::new();
        let collect_entries = |entries: &[AgentEntry], texts: &mut Vec<String>, paths: &mut Vec<String>| {
            for entry in entries.iter().rev() {
                match entry {
                    AgentEntry::User { text, attachments, .. } => {
                        texts.push(text.clone());
                        for att in attachments {
                            paths.push(att.clone());
                        }
                    }
                    AgentEntry::Agent { text } | AgentEntry::Thought { text, .. } => texts.push(text.clone()),
                    AgentEntry::Tool { title, output, diffs, locations, .. } => {
                        texts.push(title.clone());
                        if let Some(out) = output
                            && !out.is_empty()
                        {
                            texts.push(out.clone());
                        }
                        for d in diffs {
                            paths.push(d.path.0.to_string_lossy().into_owned());
                        }
                        for loc in locations {
                            paths.push(loc.0.to_string_lossy().into_owned());
                        }
                    }
                    _ => {}
                }
            }
        };
        match self.route {
            Route::ThisComputer => collect_entries(self.entries(), &mut texts, &mut tool_paths),
            Route::LocalCrew => {
                collect_entries(&self.crew_view.entries, &mut texts, &mut tool_paths);
                for msg in self.crew_view.messages.iter().rev() {
                    texts.push(msg.text.clone());
                }
            }
        }
        for run in self.shell_runs.iter().rev().filter(|r| r.route == self.route) {
            texts.push(run.output.clone());
        }

        let mut seen_urls = HashSet::new();
        let mut seen_files = HashSet::new();
        let mut items = Vec::new();
        let canon_root = self.canon_project_root.as_deref();
        let project_root = std::path::Path::new(&self.project);

        let mut try_add_file = |items: &mut Vec<PickerItem>, candidate_raw: &str, line: Option<u32>| {
            let Some(canon_root) = canon_root else {
                return;
            };
            let trimmed = candidate_raw.trim_matches(|c: char| {
                matches!(c, '`' | '"' | '\'' | '(' | ')' | '[' | ']' | '<' | '>' | ',' | ';' | '.')
            });
            if trimmed.is_empty() || trimmed.starts_with("http://") || trimmed.starts_with("https://") {
                return;
            }
            let p = std::path::Path::new(trimmed);
            let full = if p.is_absolute() { p.to_path_buf() } else { project_root.join(p) };
            if let Ok(meta) = std::fs::symlink_metadata(&full)
                && meta.file_type().is_symlink()
            {
                return;
            }
            if let Ok(canon) = dunce::canonicalize(&full)
                && canon.starts_with(canon_root)
                && canon.is_file()
                && let Ok(rel) = canon.strip_prefix(canon_root)
            {
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                let key = (rel_str.clone(), line);
                if seen_files.insert(key) && items.len() < 60 {
                    let label = match line {
                        Some(ln) => format!("≡ {rel_str}:{ln}"),
                        None => format!("≡ {rel_str}"),
                    };
                    items.push(PickerItem {
                        label,
                        detail: "Workspace file · Enter inserts @mention · Ctrl+Y copies".into(),
                        action: PickerAction::WorkspaceRef { rel_path: rel_str, line },
                    });
                }
            }
        };

        for p in &tool_paths {
            try_add_file(&mut items, p, None);
        }

        for block in &texts {
            for raw_tok in block.split_whitespace() {
                let tok = raw_tok.trim_start_matches(['(', '[', '<', '"', '\'', '`']);
                if tok.starts_with("https://") || tok.starts_with("http://") {
                    let url = tok.trim_end_matches([')', ']', '>', '"', '\'', '`', ',', '.', ';', ':']);
                    if url.len() > 8
                        && !url.chars().any(char::is_control)
                        && seen_urls.insert(url.to_owned())
                        && items.len() < 60
                    {
                        items.push(PickerItem {
                            label: format!("↗ {url}"),
                            detail: "Web URL · Enter opens browser · Ctrl+Y copies".into(),
                            action: PickerAction::OpenLink(url.to_owned()),
                        });
                    }
                    continue;
                }
                let cleaned = tok.trim_matches(['(', ')', '[', ']', '<', '>', '"', '\'', '`', ',', ';']);
                if (cleaned.contains('/') || cleaned.contains('.')) && !cleaned.starts_with('-') {
                    let mut parts = cleaned.split(':');
                    if let Some(base) = parts.next() {
                        let line = parts.next().and_then(|s| s.parse::<u32>().ok());
                        try_add_file(&mut items, base, line);
                    }
                }
            }
        }

        if items.is_empty() {
            self.notice = "No URLs or workspace file references found in this conversation yet.".into();
            return;
        }
        self.picker = Some(Picker {
            kind: PickerKind::Static,
            title: "Conversation links & workspace files".into(),
            selected: 0,
            filter: String::new(),
            items,
        });
    }

    fn question_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let Some(prompt) = self.question_prompt.as_mut() else {
            return Vec::new();
        };
        if prompt.sending {
            return Vec::new();
        }
        let base_options = prompt.questions.get(prompt.current).map_or(0, |q| q.options.len());
        let total_options = base_options + usize::from(prompt.allow_custom);
        match key.code {
            KeyCode::Esc => {
                if prompt.typing_custom && !prompt.custom_text.is_empty() {
                    prompt.custom_text.clear();
                    return Vec::new();
                }
                match &prompt.origin {
                    QuestionOrigin::Local { task } => {
                        prompt.sending = true;
                        return vec![RuntimeCommand::AnswerQuestion {
                            task: task.clone(),
                            question: prompt.id.clone(),
                            answer: None,
                        }];
                    }
                    QuestionOrigin::Crew { .. } => {
                        let id = prompt.id.clone();
                        self.crew_dismissed_asks.insert(id);
                        self.question_prompt = None;
                        self.notice = "Closed approval card for now · /answer reopens it anytime.".into();
                        return Vec::new();
                    }
                }
            }
            KeyCode::Up => {
                prompt.selected = prompt.selected.saturating_sub(1);
                prompt.typing_custom = prompt.allow_custom && prompt.selected == base_options;
            }
            KeyCode::Down if total_options > 0 => {
                prompt.selected = (prompt.selected + 1).min(total_options - 1);
                prompt.typing_custom = prompt.allow_custom && prompt.selected == base_options;
            }
            KeyCode::Tab if prompt.allow_custom => {
                if prompt.selected == base_options {
                    prompt.selected = 0;
                    prompt.typing_custom = false;
                } else {
                    prompt.selected = base_options;
                    prompt.typing_custom = true;
                }
            }
            KeyCode::Char('u') if key.modifiers.contains(KeyModifiers::CONTROL) && prompt.typing_custom => {
                prompt.custom_text.clear();
            }
            KeyCode::Char('w') if key.modifiers.contains(KeyModifiers::CONTROL) && prompt.typing_custom => {
                delete_word_in_string(&mut prompt.custom_text);
            }
            KeyCode::Backspace if prompt.typing_custom => {
                if key.modifiers.contains(KeyModifiers::SUPER) {
                    prompt.custom_text.clear();
                } else if key.modifiers.intersects(KeyModifiers::ALT | KeyModifiers::CONTROL) {
                    delete_word_in_string(&mut prompt.custom_text);
                } else {
                    pop_grapheme(&mut prompt.custom_text);
                }
            }
            KeyCode::Char('d')
                if key.modifiers.contains(KeyModifiers::CONTROL)
                    && matches!(prompt.origin, QuestionOrigin::Crew { can_dismiss: true, .. }) =>
            {
                if let QuestionOrigin::Crew { account, member, .. } = prompt.origin.clone() {
                    prompt.sending = true;
                    self.crew_busy = true;
                    return vec![RuntimeCommand::Crew(CrewCommand::AnswerAsk {
                        account,
                        member,
                        ask_id: prompt.id.clone(),
                        answer: None,
                    })];
                }
            }
            KeyCode::Char(c)
                if !key.modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT | KeyModifiers::SUPER) =>
            {
                if prompt.typing_custom {
                    if prompt.custom_text.len() + c.len_utf8() <= 3000 {
                        prompt.custom_text.push(c);
                    }
                } else if let Some(digit) = c.to_digit(10).map(|d| d as usize).filter(|&d| d >= 1 && d <= total_options)
                {
                    prompt.selected = digit - 1;
                    prompt.typing_custom = prompt.allow_custom && prompt.selected == base_options;
                } else if prompt.allow_custom {
                    prompt.selected = base_options;
                    prompt.typing_custom = true;
                    if prompt.custom_text.len() + c.len_utf8() <= 3000 {
                        prompt.custom_text.push(c);
                    }
                }
            }
            KeyCode::Enter => {
                let Some(q) = prompt.questions.get(prompt.current) else {
                    return Vec::new();
                };
                let Some(key_id) = q.answer_key.clone() else {
                    return Vec::new();
                };
                let choice = if prompt.allow_custom && prompt.selected == base_options {
                    let trimmed = prompt.custom_text.trim().to_owned();
                    if trimmed.is_empty() {
                        self.notice = "Type your custom answer first, or ↑/↓ to select an option.".into();
                        return Vec::new();
                    }
                    trimmed
                } else if let Some(opt) = q.options.get(prompt.selected) {
                    opt.label.clone()
                } else {
                    return Vec::new();
                };
                prompt.answers.insert(key_id, vec![choice]);
                if prompt.current + 1 < prompt.questions.len() {
                    prompt.current += 1;
                    prompt.selected = 0;
                    prompt.custom_text.clear();
                    let next_base = prompt.questions.get(prompt.current).map_or(0, |nq| nq.options.len());
                    prompt.typing_custom = prompt.allow_custom && next_base == 0;
                } else {
                    prompt.sending = true;
                    let json = serde_json::to_string(&prompt.answers).unwrap_or_default();
                    return match prompt.origin.clone() {
                        QuestionOrigin::Local { task } => vec![RuntimeCommand::AnswerQuestion {
                            task,
                            question: prompt.id.clone(),
                            answer: Some(json),
                        }],
                        QuestionOrigin::Crew { account, member, .. } => {
                            self.crew_busy = true;
                            vec![RuntimeCommand::Crew(CrewCommand::AnswerAsk {
                                account,
                                member,
                                ask_id: prompt.id.clone(),
                                answer: Some(json),
                            })]
                        }
                    };
                }
            }
            _ => {}
        }
        Vec::new()
    }

    fn sync_permission(&mut self) {
        let pending = self.entries().iter().find_map(|entry| match entry {
            AgentEntry::Permission { id, title, command, options, questions, form, chosen: None } => {
                Some((*id, title.clone(), command.clone(), options.clone(), !questions.is_empty() || form.is_some()))
            }
            _ => None,
        });
        if let (Some(task), Some((id, title, command, options, unsupported_form))) = (&self.selected, pending) {
            if self.permission.as_ref().is_none_or(|permission| permission.task != *task || permission.id != id) {
                self.permission = Some(Permission {
                    task: task.clone(),
                    id,
                    title,
                    command,
                    options,
                    unsupported_form,
                    selected: None,
                    sending: false,
                    page: 0,
                });
            }
        } else {
            self.permission = None;
        }
        self.sync_question();
    }

    fn sync_question(&mut self) {
        if self.route == Route::LocalCrew {
            let Some(account) =
                self.crew_view.status.account.clone().filter(|_| self.crew_view.status.state == CrewState::Ready)
            else {
                self.question_prompt = None;
                return;
            };
            let Some(member) = self.crew_view.selected.as_ref().filter(|m| !m.archived) else {
                self.question_prompt = None;
                return;
            };
            let pending_ask = self
                .crew_view
                .asks
                .iter()
                .find(|ask| ask.chosen.is_none() && ask.can_answer && !self.crew_dismissed_asks.contains(&ask.id));
            if let Some(ask) = pending_ask {
                let options: Vec<ide_agent::AgentQuestionOption> = ask
                    .options
                    .iter()
                    .map(|label| ide_agent::AgentQuestionOption {
                        label: label.clone(),
                        description: String::new(),
                        preview: None,
                    })
                    .collect();
                let header = {
                    let mut chars = ask.kind.chars();
                    match chars.next() {
                        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                        None => String::new(),
                    }
                };
                let origin = QuestionOrigin::Crew { account, member: member.id.clone(), can_dismiss: ask.can_dismiss };
                if self.question_prompt.as_ref().is_none_or(|q| q.origin != origin || q.id != ask.id) {
                    let no_presets = options.is_empty();
                    self.question_prompt = Some(QuestionPrompt {
                        origin,
                        id: ask.id.clone(),
                        title: format!("{} · {}", member.name, ask.title),
                        questions: vec![AgentQuestion {
                            answer_key: Some("0".into()),
                            question: ask.text.clone(),
                            header,
                            options,
                            multi_select: false,
                        }],
                        allow_custom: true,
                        custom_text: String::new(),
                        typing_custom: no_presets,
                        current: 0,
                        selected: 0,
                        answers: BTreeMap::new(),
                        sending: false,
                    });
                }
            } else {
                self.question_prompt = None;
            }
            return;
        }
        let pending = self.entries().iter().find_map(|entry| match entry {
            AgentEntry::Question { id, title, questions, chosen: None }
                if !questions.is_empty() && questions.iter().all(|q| q.answer_key.is_some()) =>
            {
                Some((id.clone(), title.clone(), questions.clone()))
            }
            _ => None,
        });
        if let (Some(task), Some((id, title, questions))) = (&self.selected, pending) {
            let origin = QuestionOrigin::Local { task: task.clone() };
            if self.question_prompt.as_ref().is_none_or(|q| q.origin != origin || q.id != id) {
                let first_empty = questions.first().is_some_and(|q| q.options.is_empty());
                self.question_prompt = Some(QuestionPrompt {
                    origin,
                    id,
                    title,
                    questions,
                    allow_custom: true,
                    custom_text: String::new(),
                    typing_custom: first_empty,
                    current: 0,
                    selected: 0,
                    answers: BTreeMap::new(),
                    sending: false,
                });
            }
        } else {
            self.question_prompt = None;
        }
    }
}

pub fn status_label(status: AgentStatus) -> &'static str {
    match status {
        AgentStatus::Starting => "Starting",
        AgentStatus::Running => "Working",
        AgentStatus::NeedsInput => "Needs input",
        AgentStatus::Ready => "Ready",
        AgentStatus::Failed => "Interrupted",
        AgentStatus::Limited => "Usage limit",
        AgentStatus::Archived => "Archived",
    }
}

pub(crate) fn truncate_chars(text: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for (idx, ch) in text.chars().enumerate() {
        if idx >= max_chars {
            out.push('…');
            break;
        }
        out.push(ch);
    }
    out
}

pub fn extract_context_tokens(text: &str) -> Vec<&'static str> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in text.split_whitespace() {
        let Some(candidate) = raw.strip_prefix('#') else { continue };
        let trimmed = candidate.trim_end_matches([',', '.', ';', ':', ')', ']']);
        if let Some(&(canonical, _)) = CONTEXT_TOKENS.iter().find(|&&(k, _)| k.eq_ignore_ascii_case(trimmed))
            && seen.insert(canonical)
        {
            out.push(canonical);
        }
    }
    out
}

pub fn expand_text_with_workspace_context(root: &std::path::Path, text: &str, tokens: &[&str]) -> String {
    if tokens.is_empty() {
        return text.to_owned();
    }
    let branch = detect_git_branch(root);
    let project_files = if tokens.contains(&"tree") { collect_project_files(root, 400) } else { Vec::new() };
    let mut sections = Vec::new();
    for &token in tokens {
        let body = resolve_context_token(token, root, branch.as_deref(), &project_files);
        if !body.trim().is_empty() {
            sections.push(format!("<workspace_context kind=\"{token}\">\n{}\n</workspace_context>", body.trim()));
        }
    }
    if sections.is_empty() { text.to_owned() } else { format!("{text}\n\n{}", sections.join("\n\n")) }
}

fn run_git_snippet(root: &std::path::Path, args: &[&str], max_bytes: usize) -> String {
    let Ok(output) = std::process::Command::new("git").args(args).current_dir(root).output() else {
        return String::new();
    };
    if !output.status.success() {
        return String::new();
    }
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    if text.len() > max_bytes {
        let mut end = max_bytes;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
        text.push_str("\n… [truncated]");
    }
    text
}

fn resolve_context_token(
    token: &str,
    root: &std::path::Path,
    branch: Option<&str>,
    project_files: &[String],
) -> String {
    match token {
        "git-status" => run_git_snippet(root, &["status", "--short", "--branch"], 4096),
        "git-diff" => {
            let stat = run_git_snippet(root, &["diff", "--stat", "--no-color"], 2048);
            let patch = run_git_snippet(root, &["diff", "--no-color", "--no-ext-diff"], 6144);
            if stat.is_empty() && patch.is_empty() {
                "Working tree clean (no uncommitted diff).".into()
            } else if patch.is_empty() {
                stat
            } else {
                format!("{stat}\n{patch}")
            }
        }
        "recent-commits" => run_git_snippet(root, &["log", "-n", "8", "--oneline", "--decorate"], 2048),
        "branch" => {
            let br = branch.unwrap_or("detached");
            format!("Workspace: {}\nBranch: {br}", root.display())
        }
        "repomap" => crate::collab::build_repo_graph(root, None, 16)
            .map(|g| g.repomap_markdown)
            .unwrap_or_else(|e| format!("RepoMap unavailable: {e}")),
        "logs" => crate::collab::read_dev_logs(root, 80, false).unwrap_or_default().format_logs_context(80),
        "tree" => {
            let preview: Vec<_> = project_files.iter().take(80).cloned().collect();
            if preview.is_empty() {
                format!("Workspace: {}", root.display())
            } else if project_files.len() > 80 {
                format!("{}\n… (+{} more files)", preview.join("\n"), project_files.len() - 80)
            } else {
                preview.join("\n")
            }
        }
        _ => String::new(),
    }
}

pub fn config_option_glyph(kind: &str, option: &AgentConfigOption, value: &str) -> &'static str {
    let cat = option.category.as_deref().unwrap_or(kind);
    let tail: String = value
        .to_ascii_lowercase()
        .rsplit(['#', '/'])
        .next()
        .unwrap_or_default()
        .chars()
        .filter(char::is_ascii_lowercase)
        .collect();
    match cat {
        "model" => "✦",
        "thought_level" | "reasoning" => match tail.as_str() {
            "none" | "off" | "minimal" => "◌",
            "low" => "◔",
            "medium" | "default" | "auto" => "◑",
            "high" => "◕",
            "xhigh" | "max" | "maximum" => "●",
            _ => "◑",
        },
        "approval" | "permissions" => {
            if tail.contains("bypass") || matches!(tail.as_str(), "on" | "true" | "fullaccess" | "yolo" | "dangerous") {
                "⚡"
            } else {
                "⛨"
            }
        }
        "mode" | "workflow" => {
            if tail.contains("plan") || tail == "architect" {
                "☰"
            } else if tail.contains("bypass") || matches!(tail.as_str(), "yolo" | "fullaccess" | "dangerous") {
                "⚡"
            } else if tail.contains("readonly") || matches!(tail.as_str(), "ask" | "chat") {
                "◎"
            } else if tail.contains("edit") || tail == "code" {
                "±"
            } else if matches!(tail.as_str(), "auto" | "agent" | "build") || tail.contains("autopilot") {
                "▸"
            } else {
                "⛨"
            }
        }
        "model_config" => {
            if matches!(tail.as_str(), "true" | "on" | "fast") {
                "⚡"
            } else {
                "◌"
            }
        }
        _ if kind == "workflow" => {
            if tail.contains("plan") || tail == "architect" {
                "☰"
            } else if matches!(tail.as_str(), "ask" | "chat") || tail.contains("readonly") {
                "◎"
            } else if matches!(tail.as_str(), "auto" | "agent" | "build") {
                "▸"
            } else {
                "◈"
            }
        }
        _ => "◈",
    }
}

impl App {
    pub fn pop_subagent_view(&mut self) {
        self.subagent_path.pop();
        self.scroll = 0;
        self.follow_transcript = true;
        self.transcript_revision = self.transcript_revision.wrapping_add(1);
        if self.subagent_path.is_empty() {
            self.notice = "Returned to root conversation.".into();
        } else {
            self.notice = "Returned to parent subagent · Esc returns to root.".into();
        }
    }

    /// Breadcrumb labels `[(title, status)]` along `self.subagent_path` from root's child down to the active leaf.
    pub fn subagent_breadcrumbs(&self) -> Vec<(String, AgentSubagentStatus, u32, bool)> {
        let mut crumbs = Vec::new();
        let mut parent_entries = self.root_entries();
        for sub_id in &self.subagent_path {
            if let Some(AgentEntry::Subagent { title, description, status, tools, cancellable, .. }) =
                parent_entries.iter().find(|e| matches!(e, AgentEntry::Subagent { id, .. } if id == sub_id))
            {
                let label = title.as_deref().or(description.as_deref()).unwrap_or("Subagent").to_owned();
                crumbs.push((label, *status, *tools, *cancellable));
            } else {
                crumbs.push((short_session_id(sub_id), AgentSubagentStatus::Running, 0, false));
            }
            parent_entries = self.subagent_entries(sub_id);
        }
        crumbs
    }

    /// Currently active/working subagents in the visible timeline `(id, title, tools, needs_input)`.
    pub fn working_subagents(&self) -> Vec<(String, String, u32, bool)> {
        self.entries()
            .iter()
            .filter_map(|e| match e {
                AgentEntry::Subagent { id, title, description, status, tools, .. }
                    if matches!(status, AgentSubagentStatus::Running | AgentSubagentStatus::NeedsInput) =>
                {
                    let label = title.as_deref().or(description.as_deref()).unwrap_or("Subagent").to_owned();
                    Some((id.clone(), label, *tools, *status == AgentSubagentStatus::NeedsInput))
                }
                _ => None,
            })
            .collect()
    }

    pub fn open_subagent_tree(&mut self) {
        self.subagent_tree = Some(SubagentTreeModal { selected: 0 });
        let rows = self.subagent_tree_rows();
        if let Some(active_idx) = rows.iter().position(|r| r.active)
            && let Some(modal) = &mut self.subagent_tree
        {
            modal.selected = active_idx;
        }
        self.notice = "Subagent & Multi-Agent Tree · ↑↓ select · Enter open stream · x stop · Esc close".into();
    }

    pub fn subagent_tree_rows(&self) -> Vec<SubagentTreeRow> {
        let mut rows = Vec::new();
        if let Some(task) = self.task() {
            let root_active = self.subagent_path.is_empty();
            let (glyph, kind) = match task.status {
                AgentStatus::Starting | AgentStatus::Running => ("●", TreeStatusKind::Running),
                AgentStatus::NeedsInput => ("▲", TreeStatusKind::NeedsInput),
                AgentStatus::Ready => ("✓", TreeStatusKind::Done),
                AgentStatus::Failed | AgentStatus::Limited => ("×", TreeStatusKind::Failed),
                AgentStatus::Archived => ("−", TreeStatusKind::Muted),
            };
            let iso = if task.isolation == Isolation::Worktree {
                format!("⎇ {}", task.branch.as_deref().unwrap_or("worktree"))
            } else {
                "local".into()
            };
            rows.push(SubagentTreeRow {
                prefix: String::new(),
                status_glyph: glyph,
                status_kind: kind,
                title: format!("{} ({})", task.title, self.provider_display_name(&task.provider)),
                meta: format!("root · {iso}"),
                detail: None,
                active: root_active,
                target: TreeRowTarget::RootTask(task.id.clone()),
            });

            let mut visited = HashSet::new();
            self.collect_subagent_rows(self.root_entries(), &mut Vec::new(), "", &mut visited, &mut rows);

            for (idx, bg) in task.background.iter().enumerate() {
                let is_last = idx + 1 == task.background.len();
                let branch = if is_last { "└─ " } else { "├─ " };
                rows.push(SubagentTreeRow {
                    prefix: branch.into(),
                    status_glyph: "⚙",
                    status_kind: TreeStatusKind::Running,
                    title: format!("Background · {}", bg.kind),
                    meta: "running · press x to stop".into(),
                    detail: (!bg.description.trim().is_empty()).then(|| bg.description.clone()),
                    active: false,
                    target: TreeRowTarget::Background { id: bg.id.clone() },
                });
            }
        }

        let mut siblings: Vec<_> = self
            .tasks
            .values()
            .filter(|t| supported_provider(&t.provider) && self.selected.as_deref() != Some(t.id.as_str()))
            .collect();
        siblings.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
        for peer in siblings.into_iter().take(12) {
            let (glyph, kind) = match peer.status {
                AgentStatus::Starting | AgentStatus::Running => ("●", TreeStatusKind::Running),
                AgentStatus::NeedsInput => ("▲", TreeStatusKind::NeedsInput),
                AgentStatus::Ready => ("✓", TreeStatusKind::Done),
                AgentStatus::Failed | AgentStatus::Limited => ("×", TreeStatusKind::Failed),
                AgentStatus::Archived => ("−", TreeStatusKind::Muted),
            };
            let iso = if peer.isolation == Isolation::Worktree {
                format!("⎇ {}", peer.branch.as_deref().unwrap_or("worktree"))
            } else {
                "local".into()
            };
            rows.push(SubagentTreeRow {
                prefix: String::new(),
                status_glyph: glyph,
                status_kind: kind,
                title: format!(
                    "[{}] {} (#{})",
                    self.provider_display_name(&peer.provider),
                    peer.title,
                    short_session_id(&peer.id)
                ),
                meta: format!("parallel session · {iso}"),
                detail: peer.error.clone(),
                active: false,
                target: TreeRowTarget::SiblingTask(peer.id.clone()),
            });
        }
        rows
    }

    fn collect_subagent_rows(
        &self,
        entries: &[AgentEntry],
        ancestors: &mut Vec<String>,
        indent: &str,
        visited: &mut HashSet<String>,
        out: &mut Vec<SubagentTreeRow>,
    ) {
        if ancestors.len() >= 8 {
            return;
        }
        let sub_cards: Vec<_> = entries
            .iter()
            .filter_map(|e| match e {
                AgentEntry::Subagent {
                    id, title, description, status, tools, activity, error, cancellable, ..
                } => Some((id, title, description, status, tools, activity, error, cancellable)),
                _ => None,
            })
            .collect();

        for (idx, (id, title, description, status, tools, activity, error, cancellable)) in
            sub_cards.into_iter().enumerate()
        {
            if !visited.insert((*id).clone()) {
                continue;
            }
            let is_last = idx + 1 == entries.iter().filter(|e| matches!(e, AgentEntry::Subagent { .. })).count();
            let connector = if is_last { "└─ " } else { "├─ " };
            let child_indent = format!("{indent}{}", if is_last { "   " } else { "│  " });

            ancestors.push((*id).clone());
            let path = ancestors.clone();
            let is_active = self.subagent_path == path;

            let (glyph, kind, state_txt) = match status {
                AgentSubagentStatus::Running => ("●", TreeStatusKind::Running, "running"),
                AgentSubagentStatus::NeedsInput => ("▲", TreeStatusKind::NeedsInput, "needs input"),
                AgentSubagentStatus::Done => ("✓", TreeStatusKind::Done, "done"),
                AgentSubagentStatus::Cancelled => ("−", TreeStatusKind::Muted, "cancelled"),
                AgentSubagentStatus::Failed => ("×", TreeStatusKind::Failed, "failed"),
            };
            let heading = title.as_deref().or(description.as_deref()).unwrap_or("Subagent").to_owned();
            let meta = if *tools > 0 { format!("{state_txt} · {tools} tools") } else { state_txt.to_owned() };
            let detail = error
                .clone()
                .or_else(|| activity.clone())
                .or_else(|| description.clone().filter(|d| Some(d.as_str()) != title.as_deref()));

            out.push(SubagentTreeRow {
                prefix: format!("{indent}{connector}"),
                status_glyph: glyph,
                status_kind: kind,
                title: format!("◇ {heading}"),
                meta,
                detail,
                active: is_active,
                target: TreeRowTarget::Subagent {
                    path,
                    cancellable: *cancellable
                        && matches!(status, AgentSubagentStatus::Running | AgentSubagentStatus::NeedsInput),
                },
            });

            let child_entries = self.subagent_entries(id);
            if !child_entries.is_empty() {
                self.collect_subagent_rows(child_entries, ancestors, &child_indent, visited, out);
            }
            ancestors.pop();
        }
    }

    fn subagent_tree_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let rows = self.subagent_tree_rows();
        let max_idx = rows.len().saturating_sub(1);
        let Some(modal) = self.subagent_tree.as_mut() else {
            return Vec::new();
        };
        modal.selected = modal.selected.min(max_idx);
        match key.code {
            KeyCode::Esc | KeyCode::Char('q') => {
                self.subagent_tree = None;
            }
            KeyCode::Up | KeyCode::Char('k') => {
                modal.selected = modal.selected.saturating_sub(1);
            }
            KeyCode::Down | KeyCode::Char('j') => {
                modal.selected = (modal.selected + 1).min(max_idx);
            }
            KeyCode::Home => modal.selected = 0,
            KeyCode::End => modal.selected = max_idx,
            KeyCode::Char('x') | KeyCode::Delete => {
                if let Some(row) = rows.get(modal.selected)
                    && let Some(task_id) = self.selected.clone()
                {
                    match &row.target {
                        TreeRowTarget::Subagent { path, cancellable: true } => {
                            if let Some(sub_id) = path.last().cloned() {
                                self.notice = format!("Stopping subagent {}…", row.title);
                                return vec![RuntimeCommand::CancelSubagent { task: task_id, subagent: sub_id }];
                            }
                        }
                        TreeRowTarget::Background { id } => {
                            self.notice = format!("Stopping background task {}…", row.title);
                            return vec![RuntimeCommand::StopBackground { task: task_id, background: id.clone() }];
                        }
                        _ => {
                            self.notice = "Selected node has no active cancellable subagent.".into();
                        }
                    }
                }
            }
            KeyCode::Enter => {
                let target = rows.get(modal.selected).map(|r| (r.title.clone(), r.target.clone()));
                self.subagent_tree = None;
                if let Some((title, target)) = target {
                    match target {
                        TreeRowTarget::RootTask(_) => {
                            self.subagent_path.clear();
                            self.scroll = 0;
                            self.follow_transcript = true;
                            self.transcript_revision = self.transcript_revision.wrapping_add(1);
                            self.notice = "Viewing root conversation.".into();
                        }
                        TreeRowTarget::Subagent { path, .. } => {
                            let leaf = path.last().cloned();
                            self.subagent_path = path;
                            self.scroll = 0;
                            self.follow_transcript = true;
                            self.transcript_revision = self.transcript_revision.wrapping_add(1);
                            self.notice =
                                format!("Viewing {title} · Esc/Backspace returns to parent · Alt+A reopens tree");
                            if let (Some(task), Some(subagent)) = (self.selected.clone(), leaf) {
                                return vec![RuntimeCommand::LoadSubagentEntries { task, subagent }];
                            }
                        }
                        TreeRowTarget::SiblingTask(id) => {
                            return self.resume(id);
                        }
                        TreeRowTarget::Background { .. } => {
                            self.notice =
                                "Background task is managed by the agent · press Alt+A then x to stop.".into();
                        }
                    }
                }
            }
            _ => {}
        }
        Vec::new()
    }

    pub fn handle_bus_slash(&mut self, arg: &str) -> Vec<RuntimeCommand> {
        let trimmed = arg.trim();
        if trimmed.is_empty() {
            self.collab_modal = Some(CollabModalKind::Bus);
            self.notice = "Peer Mailbox Bus (`agent-bus.jsonl`) · r refresh · c clear · Enter reply · Esc close".into();
            return vec![RuntimeCommand::RefreshCollabState];
        }
        if trimmed.eq_ignore_ascii_case("clear") {
            let root = std::path::Path::new(&self.project);
            match crate::collab::clear_peer_bus(root) {
                Ok(n) => {
                    self.bus_messages.clear();
                    self.notice = format!("Cleared {n} peer mailbox message(s).");
                }
                Err(err) => self.notice = err,
            }
            return Vec::new();
        }
        let body_part = trimmed.strip_prefix("send ").unwrap_or(trimmed).trim();
        let Some((to_raw, msg_body)) = body_part.split_once(char::is_whitespace) else {
            self.notice = "Usage: /bus [<to_handle_or_*> <message> | clear]".into();
            return Vec::new();
        };
        let to = to_raw.trim().trim_start_matches('@').to_owned();
        let body = msg_body.trim().to_owned();
        if to.is_empty() || body.is_empty() {
            self.notice = "Usage: /bus [<to_handle_or_*> <message> | clear]".into();
            return Vec::new();
        }
        let from = self.selected.as_deref().map(short_session_id).unwrap_or_else(|| "lead".to_owned());
        vec![RuntimeCommand::SendPeerBus { from, to, kind: Some("note".into()), body }]
    }

    pub fn handle_graph_slash(&mut self, arg: &str) -> Vec<RuntimeCommand> {
        let trimmed = arg.trim();
        let lower = trimmed.to_ascii_lowercase();
        if lower == "agents" || lower == "dag" {
            self.graph_modal = Some(GraphModalState {
                tab: GraphModalTab::Agents,
                selected: 0,
                repo_graph: self.graph_modal.as_ref().and_then(|m| m.repo_graph.clone()),
            });
            self.notice = "Agent Topology & Peer Bus DAG · Tab switches RepoMap · Enter opens node · Esc closes".into();
            return vec![RuntimeCommand::RefreshCollabState, RuntimeCommand::LoadRepoGraph { focus_file: None }];
        }
        let focus_file = (!trimmed.is_empty() && lower != "repo").then(|| trimmed.to_owned());
        let default_tab = if trimmed.is_empty() && (!self.tasks.is_empty() || self.team_plan.is_some()) {
            GraphModalTab::Agents
        } else {
            GraphModalTab::Repo
        };
        self.graph_modal = Some(GraphModalState {
            tab: default_tab,
            selected: 0,
            repo_graph: self.graph_modal.as_ref().and_then(|m| m.repo_graph.clone()),
        });
        self.notice = "Building PageRank RepoMap & Agent Topology DAG…".into();
        vec![RuntimeCommand::RefreshCollabState, RuntimeCommand::LoadRepoGraph { focus_file }]
    }

    pub fn handle_locks_slash(&mut self, arg: &str) -> Vec<RuntimeCommand> {
        let trimmed = arg.trim();
        if trimmed.is_empty() {
            self.collab_modal = Some(CollabModalKind::Locks);
            self.notice = "File-Lease & Worktree Conflict Radar · r rescan · x release all · Esc close".into();
            return vec![RuntimeCommand::RefreshCollabState];
        }
        if let Some(rest) = trimmed.strip_prefix("claim ") {
            let paths: Vec<String> = rest.split_whitespace().map(str::to_owned).collect();
            if paths.is_empty() {
                self.notice = "Usage: /locks claim <path1> [path2 ...]".into();
                return Vec::new();
            }
            let owner = self.selected.as_deref().map(short_session_id).unwrap_or_else(|| "lead".to_owned());
            return vec![RuntimeCommand::ManageFileLeases {
                claim: Some((owner, paths, Some("manual /locks claim".into()))),
                release_owner: None,
            }];
        }
        if trimmed.eq_ignore_ascii_case("release") || trimmed.starts_with("release ") {
            let who = trimmed.strip_prefix("release").unwrap_or("").trim();
            let owner = if who.is_empty() {
                self.selected.as_deref().map(short_session_id).unwrap_or_else(|| "all".into())
            } else {
                who.to_owned()
            };
            return vec![RuntimeCommand::ManageFileLeases { claim: None, release_owner: Some(owner) }];
        }
        self.notice = "Usage: /locks [claim <files...> | release [owner|all]]".into();
        Vec::new()
    }

    pub fn handle_watch_slash(&mut self, arg: &str) -> Vec<RuntimeCommand> {
        let trimmed = arg.trim();
        if trimmed.is_empty() {
            self.collab_modal = Some(CollabModalKind::Watch);
            self.notice = "Background Dev Watcher (`/watch <cmd>`) · a toggle auto-nudge · x stop · Esc close".into();
            return Vec::new();
        }
        if trimmed.eq_ignore_ascii_case("stop") {
            self.notice = "Stopped background `/watch` process group.".into();
            return vec![RuntimeCommand::StopDevWatch];
        }
        if trimmed.eq_ignore_ascii_case("clear") {
            self.dev_watch = crate::collab::DevWatchSnapshot::default();
            self.watch_nudges_sent = 0;
            self.notice = "Cleared background `/watch` logs.".into();
            return vec![RuntimeCommand::ClearDevWatch];
        }
        if trimmed.eq_ignore_ascii_case("auto") {
            self.watch_auto_nudge = !self.watch_auto_nudge;
            self.watch_nudges_sent = 0;
            self.notice = format!(
                "Watcher panic auto-nudge: {} (circuit breaker: max 3 nudges, 45s cooldown).",
                if self.watch_auto_nudge { "ON" } else { "OFF" }
            );
            return Vec::new();
        }
        let cmd = trimmed.strip_prefix("start ").unwrap_or(trimmed).trim().to_owned();
        self.watch_nudges_sent = 0;
        self.notice =
            format!("Watching `{}` in background ring buffer (`@logs` attaches output)…", truncate_chars(&cmd, 42));
        vec![RuntimeCommand::StartDevWatch { command: cmd }]
    }

    pub fn handle_critique_slash(&mut self, arg: &str) -> Vec<RuntimeCommand> {
        let requested = (!arg.trim().is_empty()).then(|| arg.trim().to_ascii_lowercase());
        self.notice = "Preparing cross-model adversarial critique (diff + diagnostics + blast radius)…".into();
        vec![RuntimeCommand::RunCritique { task: self.selected.clone(), requested_critic: requested }]
    }

    fn persist_bento_preference(&self, enabled: bool) {
        let mut prefs = crate::storage::Storage::load_global_preferences(self.prefs_root.clone());
        prefs.bento_studio = Some(enabled);
        prefs.bento_split_col = Some(self.bento.split_col_pct);
        prefs.bento_split_row = Some(self.bento.split_row_pct);
        let _ = crate::storage::Storage::save_global_preferences(self.prefs_root.clone(), &prefs);
    }

    fn persist_bento_splits(&self) {
        let mut prefs = crate::storage::Storage::load_global_preferences(self.prefs_root.clone());
        prefs.bento_split_col = Some(self.bento.split_col_pct);
        prefs.bento_split_row = Some(self.bento.split_row_pct);
        let _ = crate::storage::Storage::save_global_preferences(self.prefs_root.clone(), &prefs);
    }

    pub fn handle_bento_slash(&mut self, arg: &str) -> Vec<RuntimeCommand> {
        let project_path = std::path::PathBuf::from(&self.project);
        match arg.trim().to_ascii_lowercase().as_str() {
            "reset" | "layout" => {
                self.bento.enabled = true;
                self.bento.show_git_dock = true;
                if !self.bento.pty_tabs.is_empty() {
                    self.bento.show_pty_pane = true;
                }
                self.bento.reset_splits();
                self.persist_bento_splits();
                self.notice.clear();
            }
            "off" | "close" | "stop" | "classic" => {
                self.bento.enabled = false;
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.bento.zoom = crate::bento::BentoZoom::None;
                self.persist_bento_preference(false);
                self.notice = "Returned to classic single-pane terminal view (/bento reopens).".into();
            }
            "git" => {
                self.bento.enabled = true;
                self.bento.show_git_dock = !self.bento.show_git_dock;
                if self.bento.show_git_dock {
                    self.bento.git.refresh(&project_path);
                    self.bento.focus = crate::bento::BentoFocus::Git;
                } else {
                    self.bento.focus = crate::bento::BentoFocus::Agent;
                }
            }
            "term" | "pty" => {
                return self.handle_term_slash("");
            }
            "demo" | "snake" => {
                return self.launch_bento_snake_demo();
            }
            "zoom" => {
                let target = match self.bento.focus {
                    crate::bento::BentoFocus::Agent => crate::bento::BentoZoom::Agent,
                    crate::bento::BentoFocus::Git => crate::bento::BentoZoom::Git,
                    crate::bento::BentoFocus::Pty => crate::bento::BentoZoom::Pty,
                };
                self.bento.toggle_zoom(target);
            }
            _ => {
                if self.bento.is_active() {
                    self.bento.enabled = false;
                    self.bento.focus = crate::bento::BentoFocus::Agent;
                    self.bento.zoom = crate::bento::BentoZoom::None;
                    self.notice =
                        "Hidden Bento Studio panes (running PTY tabs stay alive in background; /bento restores)."
                            .into();
                } else {
                    match self.bento.activate_full(&project_path) {
                        Ok(()) => {
                            self.notice =
                                "Bento Studio active · Top Pill Tabs + Agent + Git Dock + Live PTY (Ctrl+\\ cycles panes)."
                                    .into();
                        }
                        Err(e) => self.notice = e,
                    }
                }
            }
        }
        Vec::new()
    }

    pub fn launch_bento_snake_demo(&mut self) -> Vec<RuntimeCommand> {
        let project_path = std::path::PathBuf::from(&self.project);
        self.bento.enabled = true;
        self.bento.show_git_dock = true;
        self.bento.zoom = crate::bento::BentoZoom::None;
        self.bento.git.refresh(&project_path);
        match self.bento.open_pty_tab(
            &project_path,
            Some(crate::bento::studio_snake_demo_command()),
            Some("neon-snake"),
            26,
            68,
        ) {
            Ok(_) => {
                self.bento.focus = crate::bento::BentoFocus::Pty;
                self.notice.clear();
            }
            Err(e) => self.notice = e,
        }
        Vec::new()
    }

    pub fn handle_term_slash(&mut self, arg: &str) -> Vec<RuntimeCommand> {
        let project_path = std::path::PathBuf::from(&self.project);
        let clean = arg.trim();
        match clean {
            "demo" | "snake" => {
                return self.launch_bento_snake_demo();
            }
            "close" | "kill" => {
                self.bento.close_active_pty();
                self.notice = "Closed active PTY terminal tab.".into();
                return Vec::new();
            }
            "next" => {
                if !self.bento.pty_tabs.is_empty() {
                    self.bento.active_pty = (self.bento.active_pty + 1) % self.bento.pty_tabs.len();
                    self.bento.focus = crate::bento::BentoFocus::Pty;
                }
                return Vec::new();
            }
            "prev" => {
                if !self.bento.pty_tabs.is_empty() {
                    self.bento.active_pty =
                        (self.bento.active_pty + self.bento.pty_tabs.len() - 1) % self.bento.pty_tabs.len();
                    self.bento.focus = crate::bento::BentoFocus::Pty;
                }
                return Vec::new();
            }
            _ => {}
        }
        let cmd_opt = if clean.is_empty() || clean == "new" {
            None
        } else if let Some(rest) = clean.strip_prefix("new ") {
            Some(rest.trim())
        } else {
            Some(clean)
        };
        match self.bento.open_pty_tab(&project_path, cmd_opt, None, 26, 72) {
            Ok(_) => {
                self.bento.zoom = crate::bento::BentoZoom::None;
                if !self.bento.show_git_dock {
                    self.bento.show_git_dock = true;
                    self.bento.git.refresh(&project_path);
                }
                self.bento.focus = crate::bento::BentoFocus::Pty;
                self.notice.clear();
            }
            Err(e) => self.notice = e,
        }
        Vec::new()
    }

    pub fn handle_git_slash(&mut self, arg: &str) -> Vec<RuntimeCommand> {
        let project_path = std::path::PathBuf::from(&self.project);
        let clean = arg.trim();
        if matches!(clean, "close" | "off") {
            self.bento.show_git_dock = false;
            if self.bento.focus == crate::bento::BentoFocus::Git {
                self.bento.focus = crate::bento::BentoFocus::Agent;
            }
            return Vec::new();
        }
        self.bento.enabled = true;
        self.bento.show_git_dock = true;
        self.bento.git.refresh(&project_path);
        if clean == "stage" {
            match self.bento.git.stage_all(&project_path) {
                Ok(m) | Err(m) => self.notice = m,
            }
        } else if let Some(msg) = clean.strip_prefix("commit ") {
            match self.bento.git.commit(&project_path, msg) {
                Ok(m) | Err(m) => self.notice = m,
            }
        } else if clean == "stash" {
            match self.bento.git.stash_push(&project_path) {
                Ok(m) | Err(m) => self.notice = m,
            }
        } else if clean == "pop" {
            match self.bento.git.stash_pop(&project_path) {
                Ok(m) | Err(m) => self.notice = m,
            }
        } else {
            self.bento.focus = crate::bento::BentoFocus::Git;
            self.notice = "Focused Git Worktree Dock (Space stage · c commit · s stash · Esc return).".into();
        }
        Vec::new()
    }

    fn bento_pty_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        // Double-`Esc` (`Esc Esc` within `380ms`, or fused `\x1b\x1b` -> `Alt+Esc`) always returns focus to Agent Composer!
        if key.code == KeyCode::Esc && key.modifiers == KeyModifiers::ALT {
            self.bento.last_pty_esc = None;
            self.bento.focus = crate::bento::BentoFocus::Agent;
            self.bento.note_transition();
            return Vec::new();
        }
        if key.code == KeyCode::Esc && key.modifiers.is_empty() {
            let now = std::time::Instant::now();
            if self
                .bento
                .last_pty_esc
                .is_some_and(|prev| now.saturating_duration_since(prev) <= std::time::Duration::from_millis(380))
            {
                self.bento.last_pty_esc = None;
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.bento.note_transition();
                self.notice.clear();
                return Vec::new();
            }
            self.bento.last_pty_esc = Some(now);
        } else {
            self.bento.last_pty_esc = None;
        }
        let Some(sess) = self.bento.active_pty_session_mut() else {
            self.bento.focus = crate::bento::BentoFocus::Agent;
            return Vec::new();
        };
        if !sess.running && matches!(key.code, KeyCode::Esc | KeyCode::Char('q')) {
            self.bento.focus = crate::bento::BentoFocus::Agent;
            self.bento.note_transition();
            self.notice.clear();
            return Vec::new();
        }
        if key.modifiers.contains(KeyModifiers::SHIFT) && matches!(key.code, KeyCode::PageUp | KeyCode::PageDown) {
            sess.scroll(key.code == KeyCode::PageUp, 8);
            return Vec::new();
        }
        let app_cursor = sess.parser.screen().application_cursor();
        if let Some(bytes) = crate::bento::encode_key_for_pty(key, app_cursor) {
            let _ = sess.write_bytes(&bytes);
        }
        Vec::new()
    }

    fn bento_git_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let project_path = std::path::PathBuf::from(&self.project);
        if let Some(mut msg) = self.git_commit_input.take() {
            match key.code {
                KeyCode::Esc => {
                    self.notice = "Cancelled commit.".into();
                }
                KeyCode::Enter => match self.bento.git.commit(&project_path, &msg) {
                    Ok(m) | Err(m) => self.notice = m,
                },
                KeyCode::Backspace => {
                    if key.modifiers.contains(KeyModifiers::SUPER) {
                        msg.clear();
                    } else if key.modifiers.intersects(KeyModifiers::ALT | KeyModifiers::CONTROL) {
                        delete_word_in_string(&mut msg);
                    } else {
                        pop_grapheme(&mut msg);
                    }
                    self.git_commit_input = Some(msg);
                }
                KeyCode::Char(c) if !key.modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) => {
                    if msg.len() < 240 {
                        msg.push(c);
                    }
                    self.git_commit_input = Some(msg);
                }
                _ => {
                    self.git_commit_input = Some(msg);
                }
            }
            return Vec::new();
        }

        match key.code {
            KeyCode::Esc | KeyCode::Tab => {
                self.bento.focus = crate::bento::BentoFocus::Agent;
                self.notice.clear();
            }
            KeyCode::Up | KeyCode::Char('k') => {
                let next = self.bento.git.selected.saturating_sub(1);
                self.bento.git.select_index(&project_path, next);
            }
            KeyCode::Down | KeyCode::Char('j') => {
                let next = self.bento.git.selected.saturating_add(1);
                self.bento.git.select_index(&project_path, next);
            }
            KeyCode::PageUp | KeyCode::Char('[') => {
                self.bento.git.diff_scroll = self.bento.git.diff_scroll.saturating_sub(6);
            }
            KeyCode::PageDown | KeyCode::Char(']') => {
                let max_scroll = self.bento.git.diff_lines.len().saturating_sub(4) as u16;
                self.bento.git.diff_scroll = self.bento.git.diff_scroll.saturating_add(6).min(max_scroll);
            }
            KeyCode::Char('1') => {
                self.bento.git.view_tab = 0;
            }
            KeyCode::Char('2') => {
                self.bento.git.view_tab = 1;
            }
            KeyCode::Char(' ') => match self.bento.git.toggle_stage_selected(&project_path) {
                Ok(m) | Err(m) => self.notice = m,
            },
            KeyCode::Char('a') => match self.bento.git.stage_all(&project_path) {
                Ok(m) | Err(m) => self.notice = m,
            },
            KeyCode::Char('c') => {
                self.git_commit_input = Some(String::new());
                self.notice = "Type commit message and press Enter (Esc cancels).".into();
            }
            KeyCode::Char('s') => match self.bento.git.stash_push(&project_path) {
                Ok(m) | Err(m) => self.notice = m,
            },
            KeyCode::Char('S') => match self.bento.git.stash_pop(&project_path) {
                Ok(m) | Err(m) => self.notice = m,
            },
            KeyCode::Char('r') => {
                self.bento.git.refresh(&project_path);
                self.notice = "Refreshed Git worktree status.".into();
            }
            KeyCode::Enter => {
                if let Some(f) = self.bento.git.files.get(self.bento.git.selected) {
                    let mention = format!("@{} ", f.path);
                    self.draft.insert(&mention);
                    self.bento.focus = crate::bento::BentoFocus::Agent;
                    self.notice = format!("Attached @{} to composer.", f.path);
                }
            }
            _ => {}
        }
        Vec::new()
    }

    fn check_critique_completion(&mut self, task_id: &str) {
        let Some(ref active) = self.active_critique else {
            return;
        };
        if active.critic_task_id != task_id {
            return;
        }
        let Some(task) = self.tasks.get(task_id) else {
            return;
        };
        if matches!(task.status, AgentStatus::Failed | AgentStatus::Limited) {
            let err = task.error.clone().unwrap_or_else(|| "critic session failed".into());
            self.notice = format!("Critique halted: {err}");
            self.active_critique = None;
            return;
        }
        if task.status != AgentStatus::Ready {
            return;
        }
        let Some(entries) = self.histories.get(task_id) else {
            return;
        };
        let reply_text: String = entries
            .iter()
            .rev()
            .find_map(|e| match e {
                AgentEntry::Agent { text } if !text.trim().is_empty() => Some(text.clone()),
                _ => None,
            })
            .unwrap_or_default();
        if reply_text.is_empty() {
            return;
        }
        let finished = self.active_critique.take().unwrap();
        if let Some(target_id) = finished.target_task_id
            && self.tasks.contains_key(&target_id)
        {
            self.selected = Some(target_id);
        }
        let report = crate::collab::parse_critique_output(
            &finished.author_provider,
            &finished.critic_provider,
            finished.cross_model,
            &reply_text,
        );
        self.notice = format!("{} · reviewing in `/diff` (`a` apply · `x` revert · `Esc` close)", report.summary);
        self.diff_viewer = Some(DiffViewer::new(finished.diff_text));
        self.critique_report = Some(report);
    }

    pub fn agent_topology_rows(&self) -> Vec<AgentTopologyRow> {
        let mut rows = Vec::new();
        let mut sorted_tasks: Vec<&AgentTask> = self.tasks.values().collect();
        sorted_tasks.sort_by(|a, b| b.updated_ms.partial_cmp(&a.updated_ms).unwrap_or(std::cmp::Ordering::Equal));

        for t in sorted_tasks {
            let short = short_session_id(&t.id);
            let entries = self.histories.get(&t.id).map(Vec::as_slice).unwrap_or(&[]);
            let active_tool = entries.iter().rev().find_map(|e| match e {
                AgentEntry::Tool { title, status: ide_agent::AgentToolStatus::Running, .. } => Some(title.clone()),
                _ => None,
            });
            let unread_bus = self
                .bus_messages
                .iter()
                .filter(|m| m.is_unread_for(&short) || m.is_unread_for(&t.id) || m.is_unread_for(&t.provider))
                .count();
            let sent_bus = self
                .bus_messages
                .iter()
                .filter(|m| m.from.eq_ignore_ascii_case(&short) || m.from.eq_ignore_ascii_case(&t.id))
                .count();
            rows.push(AgentTopologyRow {
                id: t.id.clone(),
                label: format!("#{short} · {}", t.title),
                provider: t.provider.clone(),
                status: status_label(t.status).to_owned(),
                depth: 0,
                is_subagent_of: None,
                unread_bus,
                sent_bus,
                active_tool,
            });
            for entry in entries {
                if let AgentEntry::Subagent { id: sub_id, title, status, .. } = entry {
                    rows.push(AgentTopologyRow {
                        id: sub_id.clone(),
                        label: title.clone().unwrap_or_else(|| sub_id.clone()),
                        provider: t.provider.clone(),
                        status: format!("{status:?}").to_ascii_lowercase(),
                        depth: 1,
                        is_subagent_of: Some(t.id.clone()),
                        unread_bus: self.bus_messages.iter().filter(|m| m.is_unread_for(sub_id)).count(),
                        sent_bus: self.bus_messages.iter().filter(|m| m.from.eq_ignore_ascii_case(sub_id)).count(),
                        active_tool: None,
                    });
                }
            }
        }
        rows
    }

    fn graph_modal_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let Some(mut modal) = self.graph_modal.take() else {
            return Vec::new();
        };
        let agent_rows = self.agent_topology_rows();
        let max_idx = match modal.tab {
            GraphModalTab::Agents => agent_rows.len().saturating_sub(1),
            GraphModalTab::Repo => modal.repo_graph.as_ref().map_or(0, |g| g.top_hubs.len().saturating_sub(1)),
        };
        modal.selected = modal.selected.min(max_idx);

        match key.code {
            KeyCode::Esc | KeyCode::Char('q') => Vec::new(),
            KeyCode::Tab | KeyCode::Left | KeyCode::Right => {
                modal.tab = match modal.tab {
                    GraphModalTab::Agents => GraphModalTab::Repo,
                    GraphModalTab::Repo => GraphModalTab::Agents,
                };
                modal.selected = 0;
                self.graph_modal = Some(modal);
                Vec::new()
            }
            KeyCode::Up | KeyCode::Char('k') => {
                modal.selected = modal.selected.saturating_sub(1);
                self.graph_modal = Some(modal);
                Vec::new()
            }
            KeyCode::Down | KeyCode::Char('j') => {
                modal.selected = (modal.selected + 1).min(max_idx);
                self.graph_modal = Some(modal);
                Vec::new()
            }
            KeyCode::Char('r') => {
                self.graph_modal = Some(modal);
                vec![RuntimeCommand::RefreshCollabState, RuntimeCommand::LoadRepoGraph { focus_file: None }]
            }
            KeyCode::Char('b' | 'm') if modal.tab == GraphModalTab::Agents => {
                if let Some(row) = agent_rows.get(modal.selected) {
                    let handle = short_session_id(&row.id);
                    self.draft.replace(format!("/bus @{handle} "));
                }
                Vec::new()
            }
            KeyCode::Char('@') if modal.tab == GraphModalTab::Repo => {
                if let Some(node) = modal.repo_graph.as_ref().and_then(|g| g.top_hubs.get(modal.selected)) {
                    let prefix = if self.draft.text.is_empty() || self.draft.text.ends_with(' ') { "" } else { " " };
                    self.draft.insert(&format!("{prefix}@{} ", node.path));
                }
                Vec::new()
            }
            KeyCode::Enter => match modal.tab {
                GraphModalTab::Agents => {
                    if let Some(row) = agent_rows.get(modal.selected) {
                        if let Some(ref parent_id) = row.is_subagent_of {
                            let sub_id = row.id.clone();
                            self.selected = Some(parent_id.clone());
                            self.subagent_path = vec![sub_id.clone()];
                            return vec![RuntimeCommand::LoadSubagentEntries {
                                task: parent_id.clone(),
                                subagent: sub_id,
                            }];
                        }
                        return self.resume(row.id.clone());
                    }
                    Vec::new()
                }
                GraphModalTab::Repo => {
                    if let Some(path) =
                        modal.repo_graph.as_ref().and_then(|g| g.top_hubs.get(modal.selected)).map(|n| n.path.clone())
                    {
                        modal.selected = 0;
                        self.graph_modal = Some(modal);
                        return vec![RuntimeCommand::LoadRepoGraph { focus_file: Some(path) }];
                    }
                    self.graph_modal = Some(modal);
                    Vec::new()
                }
            },
            _ => {
                self.graph_modal = Some(modal);
                Vec::new()
            }
        }
    }

    fn collab_modal_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let Some(kind) = self.collab_modal else {
            return Vec::new();
        };
        match (kind, key.code) {
            (_, KeyCode::Esc | KeyCode::Char('q')) => {
                self.collab_modal = None;
                Vec::new()
            }
            (CollabModalKind::Bus | CollabModalKind::Locks, KeyCode::Char('r')) => {
                vec![RuntimeCommand::RefreshCollabState]
            }
            (CollabModalKind::Bus, KeyCode::Char('c')) => {
                self.collab_modal = None;
                self.handle_bus_slash("clear")
            }
            (CollabModalKind::Bus, KeyCode::Enter) => {
                self.collab_modal = None;
                if let Some(last) = self.bus_messages.last() {
                    self.draft.replace(format!("/bus @{} ", last.from));
                } else {
                    self.draft.replace("/bus * ");
                }
                Vec::new()
            }
            (CollabModalKind::Locks, KeyCode::Char('x')) => {
                vec![RuntimeCommand::ManageFileLeases { claim: None, release_owner: Some("all".into()) }]
            }
            (CollabModalKind::Watch, KeyCode::Char('x')) => {
                self.notice = "Stopped background `/watch` process group.".into();
                vec![RuntimeCommand::StopDevWatch]
            }
            (CollabModalKind::Watch, KeyCode::Char('a')) => self.handle_watch_slash("auto"),
            (CollabModalKind::Watch, KeyCode::Char('c')) => self.handle_watch_slash("clear"),
            _ => Vec::new(),
        }
    }

    pub fn toggle_worktree_isolation(&mut self, explicit: Option<Isolation>) {
        let next = explicit.unwrap_or(match self.new_task_isolation {
            Isolation::Local => Isolation::Worktree,
            Isolation::Worktree => Isolation::Local,
        });
        self.new_task_isolation = next;
        self.notice = match next {
            Isolation::Worktree => {
                "⎇ Git Worktree isolation ON for new tasks — runs on its own `agent/<slug>` branch (/changes or /apply merges back).".into()
            }
            Isolation::Local => "Git Worktree isolation OFF — new tasks edit the local checkout directly.".into(),
        };
    }

    pub fn open_codebase_picker(&mut self, initial_query: &str) -> Vec<RuntimeCommand> {
        let q = initial_query.trim().to_owned();
        self.picker = Some(Picker {
            kind: PickerKind::Codebase,
            title: "Semantic & BM25 Codebase Search · Enter inserts @file:line · Ctrl+Y copies".into(),
            selected: 0,
            filter: q.clone(),
            items: Vec::new(),
        });
        self.notice = "Searching workspace AST & BM25 index…".into();
        vec![RuntimeCommand::SearchCodebase { query: q }]
    }

    pub fn handle_team_slash(&mut self, spec: &str) -> Vec<RuntimeCommand> {
        let trimmed = spec.trim();
        if trimmed.is_empty() {
            if let Some(ref plan) = self.team_plan {
                self.draft.replace("");
                self.notice = plan.summary_line();
                return Vec::new();
            }
            self.notice = "Usage: /team [a,b] <goal>  OR  /team <step1a> :: <step1b> -> <step2_lead>".into();
            return Vec::new();
        }
        let available: Vec<String> = self
            .providers
            .iter()
            .filter(|p| p.installed && crate::harness::is_supported_provider(&p.id))
            .map(|p| p.id.clone())
            .collect();
        match crate::workflow::TeamPlan::parse(trimmed, &available, &self.provider, self.hooks.post_turn.clone()) {
            Ok(plan) => {
                self.draft.replace("");
                self.team_plan = Some(plan);
                self.pending_team_node_ids.clear();
                self.advance_team_plan()
            }
            Err(err) => {
                self.notice = err;
                Vec::new()
            }
        }
    }

    pub fn advance_team_plan(&mut self) -> Vec<RuntimeCommand> {
        if !self.pending_team_node_ids.is_empty() {
            return Vec::new();
        }
        let Some(plan) = self.team_plan.as_mut() else {
            return Vec::new();
        };
        let ready = plan.tick_and_collect_ready(&self.tasks);
        if ready.is_empty() {
            if plan.is_finished() {
                self.notice = format!("✓ {} (use /compare or /tree to review)", plan.summary_line());
            }
            return Vec::new();
        }
        let mut specs = Vec::new();
        let mut ids = Vec::new();
        for (node_id, prov, prompt) in ready {
            ids.push(node_id);
            specs.push(crate::runtime::ParallelSpawnSpec {
                provider: prov.clone(),
                text: prompt,
                files: Vec::new(),
                images: Vec::new(),
                config: if prov == self.provider { self.choices.clone() } else { Vec::new() },
                isolation: Isolation::Worktree,
            });
        }
        self.pending_team_node_ids = ids;
        self.notice = format!("Launching {} DAG node(s) in isolated worktrees…", specs.len());
        vec![RuntimeCommand::SpawnParallel { specs }]
    }

    pub fn handle_plan_slash(&mut self, raw: &str) -> Vec<RuntimeCommand> {
        use crate::workflow::{InteractivePlan, PlanPhase, PlanStep, PlanStepStatus};
        let trimmed = raw.trim();
        if trimmed.eq_ignore_ascii_case("clear") || trimmed.eq_ignore_ascii_case("cancel") {
            self.interactive_plan = None;
            self.show_plan_modal = false;
            self.notice = "Cleared interactive plan.".into();
            return Vec::new();
        }
        if trimmed.eq_ignore_ascii_case("pause") {
            if let Some(plan) = self.interactive_plan.as_mut() {
                for s in &mut plan.steps {
                    if s.status == PlanStepStatus::Running {
                        s.status = PlanStepStatus::Pending;
                    }
                }
                plan.phase = PlanPhase::Paused { reason: "Paused by user (/plan resume to continue)".into() };
                self.notice = "Paused plan after current turn · /plan resume or /plan to review.".into();
            } else {
                self.notice = "No active plan to pause.".into();
            }
            return Vec::new();
        }
        if trimmed.eq_ignore_ascii_case("resume") {
            return self.start_or_resume_interactive_plan();
        }
        if let Some(rest) = trimmed.strip_prefix("add ") {
            let step_title = rest.trim();
            if step_title.is_empty() {
                self.notice = "Usage: /plan add <step description>".into();
                return Vec::new();
            }
            let plan = self.interactive_plan.get_or_insert_with(|| InteractivePlan {
                goal: "Custom Step-by-Step Plan".into(),
                steps: Vec::new(),
                selected: 0,
                phase: PlanPhase::Review,
            });
            plan.steps.push(PlanStep { title: step_title.to_owned(), status: PlanStepStatus::Pending });
            plan.selected = plan.steps.len() - 1;
            if matches!(plan.phase, PlanPhase::Completed) {
                plan.phase = PlanPhase::Review;
            }
            self.show_plan_modal = true;
            self.notice = format!("Added step #{} · Space skip/enable, Enter execute.", plan.steps.len());
            return Vec::new();
        }

        if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("show") {
            if self.interactive_plan.is_some() {
                self.show_plan_modal = true;
                self.notice = "Interactive Plan Card · Space toggle step, J/K reorder, Enter execute.".into();
                return Vec::new();
            }
            // Try extracting numbered/checkbox steps from the latest assistant turn in the selected session!
            if let Some(ref tid) = self.selected
                && let Some(entries) = self.histories.get(tid)
                && let Some(last_agent) = entries.iter().rev().find_map(|e| match e {
                    AgentEntry::Agent { text } if !text.trim().is_empty() => Some(text.as_str()),
                    _ => None,
                })
            {
                let extracted = InteractivePlan::extract_steps_from_text(last_agent);
                if extracted.len() >= 2 {
                    let goal =
                        self.tasks.get(tid).map(|t| t.title.clone()).unwrap_or_else(|| "Conversation Plan".into());
                    self.interactive_plan = Some(InteractivePlan::from_steps(goal, extracted));
                    self.show_plan_modal = true;
                    self.notice =
                        "Extracted plan steps from latest reply · review & press Enter for checkpointed execution."
                            .into();
                    return Vec::new();
                }
            }
            self.notice =
                "Usage: /plan <goal> (AI drafts checklist)  OR  /plan <step 1> -> <step 2> -> <step 3>".into();
            return Vec::new();
        }

        // Check if `trimmed` already contains explicit `->` or multi-line steps:
        let inline_steps = InteractivePlan::extract_steps_from_text(trimmed);
        if inline_steps.len() >= 2 {
            let goal = truncate_chars(&inline_steps[0], 48);
            self.interactive_plan = Some(InteractivePlan::from_steps(goal, inline_steps));
            self.show_plan_modal = true;
            self.notice =
                "Plan ready · Space skip/enable steps, J/K reorder, Enter to start checkpointed execution.".into();
            return Vec::new();
        }

        if self.busy() {
            self.notice = "Wait for the current turn to finish before drafting a new /plan.".into();
            return Vec::new();
        }
        if self.selected.is_none() {
            match self.catalogs.get(&self.provider) {
                Some(catalog) => {
                    if let Some(problem) = catalog_problem(catalog) {
                        self.notice = problem;
                        return Vec::new();
                    }
                }
                None => {
                    self.notice = "Discovering agent settings… Try /plan again in a moment (or Ctrl+R).".into();
                    return vec![RuntimeCommand::Discover(self.provider.clone())];
                }
            }
        }

        // Dispatch a read-only planning turn to draft 3–7 numbered steps into the Interactive Plan Card!
        let prompt = InteractivePlan::build_drafting_prompt(trimmed);
        if let Some(ref tid) = self.selected
            && let Some(t) = self.tasks.get_mut(tid)
            && t.status == AgentStatus::Ready
        {
            t.status = AgentStatus::Starting;
        }
        self.interactive_plan = Some(InteractivePlan::new_drafting(trimmed.to_owned(), self.selected.clone()));
        self.submitting = true;
        self.notice = format!(
            "Drafting read-only plan for \"{}\" · checklist card opens automatically when ready…",
            truncate_chars(trimmed, 42)
        );
        vec![RuntimeCommand::Submit {
            task: self.selected.clone(),
            provider: self.provider.clone(),
            text: prompt,
            files: Vec::new(),
            images: Vec::new(),
            config: self.choices.clone(),
            isolation: self.new_task_isolation,
        }]
    }

    pub fn previewable_images(&self) -> Vec<(String, AgentImage)> {
        let mut out = Vec::new();
        for (idx, img) in self.draft_images.iter().enumerate() {
            let label = match img.name.as_deref().filter(|s| !s.trim().is_empty()) {
                Some(name) => format!("Composer Image #{}: {name}", idx + 1),
                None => format!("Composer Image #{}", idx + 1),
            };
            out.push((label, img.clone()));
        }
        let mut turn_img_num = 0usize;
        for entry in self.entries().iter().rev() {
            if let AgentEntry::User { images, .. } = entry {
                for img in images {
                    turn_img_num += 1;
                    let label = match img.name.as_deref().filter(|s| !s.trim().is_empty()) {
                        Some(name) => format!("Transcript Image #{turn_img_num}: {name}"),
                        None => format!("Transcript Image #{turn_img_num}"),
                    };
                    out.push((label, img.clone()));
                }
            }
        }
        if self.route == Route::LocalCrew
            && let Some(member) = &self.crew_view.selected
        {
            let seed = crate::onboard::crew_member_seed(&member.id, member.handle.as_deref(), &member.name);
            let data = member.avatar_png_b64.clone().unwrap_or_else(|| format!("crew-crew:{seed}"));
            let source_tag = member.avatar_url.as_deref().map(|u| format!(" · {u}")).unwrap_or_default();
            out.push((
                format!("{} · Crew Portrait{source_tag}", member.name),
                AgentImage { mime_type: "image/png".into(), data, name: Some(format!("@{seed}.png")) },
            ));
        }
        out
    }

    pub fn open_image_preview(&mut self, argument: &str) {
        let items = self.previewable_images();
        if items.is_empty() {
            self.notice =
                "No attached or transcript images to preview yet · attach one with Ctrl+V or /image <path>.".into();
            return;
        }
        let idx = argument
            .trim()
            .trim_start_matches('#')
            .parse::<usize>()
            .ok()
            .filter(|n| *n >= 1)
            .map(|n| (n - 1).min(items.len() - 1))
            .unwrap_or(0);
        self.image_preview_idx = Some(idx);
        let proto = crate::onboard::TerminalGraphicsProtocol::detect().label();
        self.notice = format!("Opened image preview ({}/{}) · {proto} · ←/→ cycle · Esc closes.", idx + 1, items.len());
    }

    pub fn image_preview_key(&mut self, key: KeyEvent) {
        let items = self.previewable_images();
        if items.is_empty() {
            self.image_preview_idx = None;
            return;
        }
        let cur = self.image_preview_idx.unwrap_or(0).min(items.len() - 1);
        match key.code {
            KeyCode::Esc | KeyCode::Enter | KeyCode::Char('q') => {
                self.image_preview_idx = None;
            }
            KeyCode::Left | KeyCode::Up | KeyCode::Char('h' | 'k') => {
                self.image_preview_idx = Some(if cur == 0 { items.len() - 1 } else { cur - 1 });
            }
            KeyCode::Right | KeyCode::Down | KeyCode::Char('l' | 'j') | KeyCode::Tab => {
                self.image_preview_idx = Some((cur + 1) % items.len());
            }
            _ => {}
        }
    }

    pub fn plan_modal_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let Some(mut plan) = self.interactive_plan.take() else {
            self.show_plan_modal = false;
            return Vec::new();
        };
        match key.code {
            KeyCode::Esc => {
                self.show_plan_modal = false;
                self.notice = format!("{} · run /plan anytime to reopen.", plan.status_badge());
                self.interactive_plan = Some(plan);
                Vec::new()
            }
            KeyCode::Up | KeyCode::Char('k') => {
                plan.selected = plan.selected.saturating_sub(1);
                self.interactive_plan = Some(plan);
                Vec::new()
            }
            KeyCode::Down | KeyCode::Char('j') => {
                if !plan.steps.is_empty() {
                    plan.selected = (plan.selected + 1).min(plan.steps.len() - 1);
                }
                self.interactive_plan = Some(plan);
                Vec::new()
            }
            KeyCode::Char('K') => {
                plan.move_selected(-1);
                self.interactive_plan = Some(plan);
                Vec::new()
            }
            KeyCode::Char('J') => {
                plan.move_selected(1);
                self.interactive_plan = Some(plan);
                Vec::new()
            }
            KeyCode::Char(' ') => {
                plan.toggle_selected();
                self.interactive_plan = Some(plan);
                Vec::new()
            }
            KeyCode::Char('x') | KeyCode::Delete | KeyCode::Backspace => {
                plan.delete_selected();
                self.interactive_plan = Some(plan);
                Vec::new()
            }
            KeyCode::Enter => {
                self.show_plan_modal = false;
                self.interactive_plan = Some(plan);
                self.start_or_resume_interactive_plan()
            }
            _ => {
                self.interactive_plan = Some(plan);
                Vec::new()
            }
        }
    }

    pub fn start_or_resume_interactive_plan(&mut self) -> Vec<RuntimeCommand> {
        use crate::workflow::{PlanPhase, PlanStepStatus};
        if self.busy() {
            self.notice = "Cannot start plan step while a turn is already running.".into();
            return Vec::new();
        }
        let Some(plan) = self.interactive_plan.as_mut() else {
            self.notice = "No interactive plan loaded · use /plan <goal> first.".into();
            return Vec::new();
        };
        let Some(next_idx) = plan.next_runnable_index() else {
            plan.phase = PlanPhase::Completed;
            self.notice = "✓ All enabled plan steps are already complete!".into();
            return Vec::new();
        };
        let Some(prompt) = plan.build_step_execution_prompt(next_idx) else {
            return Vec::new();
        };
        let target_task = match &plan.phase {
            PlanPhase::Executing { task_id: Some(t), .. } | PlanPhase::Drafting { task_id: Some(t) } => Some(t.clone()),
            _ => self.selected.clone(),
        };
        if target_task.is_none() {
            match self.catalogs.get(&self.provider) {
                Some(catalog) => {
                    if let Some(problem) = catalog_problem(catalog) {
                        self.show_plan_modal = true;
                        self.notice = problem;
                        return Vec::new();
                    }
                }
                None => {
                    self.show_plan_modal = true;
                    self.notice = "Discovering agent settings… Press Enter again in a moment.".into();
                    return vec![RuntimeCommand::Discover(self.provider.clone())];
                }
            }
        }
        if let Some(ref tid) = target_task
            && let Some(t) = self.tasks.get_mut(tid)
            && t.status == AgentStatus::Ready
        {
            t.status = AgentStatus::Starting;
        }
        let Some(plan) = self.interactive_plan.as_mut() else {
            return Vec::new();
        };
        plan.steps[next_idx].status = PlanStepStatus::Running;
        plan.selected = next_idx;
        plan.phase = PlanPhase::Executing { active_idx: next_idx, task_id: target_task.clone() };
        let step_title = truncate_chars(&plan.steps[next_idx].title, 44);
        let (_, runnable_total) = plan.progress_counts();
        let done_count = plan.steps.iter().filter(|s| s.status == PlanStepStatus::Completed).count();
        self.submitting = true;
        self.notice = format!(
            "▶ Plan step {}/{}: {step_title} (shadow-git checkpoint active)",
            done_count + 1,
            runnable_total.max(1)
        );
        let isolation =
            target_task.as_ref().and_then(|id| self.tasks.get(id)).map_or(self.new_task_isolation, |t| t.isolation);
        vec![RuntimeCommand::Submit {
            task: target_task,
            provider: self.provider.clone(),
            text: prompt,
            files: Vec::new(),
            images: Vec::new(),
            config: self.choices.clone(),
            isolation,
        }]
    }

    pub fn advance_interactive_plan(&mut self) -> Vec<RuntimeCommand> {
        use crate::workflow::{InteractivePlan, PlanPhase, PlanStep, PlanStepStatus};
        if self.submitting {
            return Vec::new();
        }
        let Some(mut plan) = self.interactive_plan.take() else {
            return Vec::new();
        };

        match &plan.phase {
            PlanPhase::Drafting { task_id } => {
                let Some(tid) = task_id.clone().or_else(|| self.selected.clone()) else {
                    self.interactive_plan = Some(plan);
                    return Vec::new();
                };
                let Some(task) = self.tasks.get(&tid) else {
                    self.interactive_plan = Some(plan);
                    return Vec::new();
                };
                match task.status {
                    AgentStatus::Ready => {
                        let last_agent = self.histories.get(&tid).and_then(|entries| {
                            entries.iter().rev().find_map(|e| match e {
                                AgentEntry::Agent { text } if !text.trim().is_empty() => Some(text.as_str()),
                                _ => None,
                            })
                        });
                        if let Some(reply) = last_agent {
                            let mut extracted = InteractivePlan::extract_steps_from_text(reply);
                            if extracted.is_empty() {
                                extracted.push(plan.goal.clone());
                            }
                            plan.steps = extracted
                                .into_iter()
                                .map(|title| PlanStep { title, status: PlanStepStatus::Pending })
                                .collect();
                            plan.selected = 0;
                            plan.phase = PlanPhase::Review;
                            let count = plan.steps.len();
                            self.show_plan_modal = true;
                            self.notice = format!(
                                "✓ Plan drafted ({count} steps) · Space to skip/enable, J/K reorder, Enter to execute!"
                            );
                        }
                    }
                    AgentStatus::Failed | AgentStatus::Limited => {
                        let err = task.error.clone().unwrap_or_else(|| "Planning turn failed".into());
                        plan.phase = PlanPhase::Paused { reason: err.clone() };
                        self.notice = format!("Plan drafting paused: {err}");
                    }
                    _ => {}
                }
                self.interactive_plan = Some(plan);
                Vec::new()
            }
            PlanPhase::Executing { active_idx, task_id } => {
                let idx = *active_idx;
                let Some(tid) = task_id.clone().or_else(|| self.selected.clone()) else {
                    self.interactive_plan = Some(plan);
                    return Vec::new();
                };
                let Some(task) = self.tasks.get(&tid) else {
                    self.interactive_plan = Some(plan);
                    return Vec::new();
                };
                match task.status {
                    AgentStatus::Ready => {
                        if let Some(step) = plan.steps.get_mut(idx) {
                            step.status = PlanStepStatus::Completed;
                        }
                        if plan.next_runnable_index().is_some() {
                            self.interactive_plan = Some(plan);
                            return self.start_or_resume_interactive_plan();
                        }
                        plan.phase = PlanPhase::Completed;
                        let (done, total) = plan.progress_counts();
                        self.notice = format!(
                            "✓ Plan \"{}\" complete ({done}/{total} checkpointed steps)! Run /changes, /diff, or /mr.",
                            truncate_chars(&plan.goal, 36)
                        );
                        self.interactive_plan = Some(plan);
                        Vec::new()
                    }
                    AgentStatus::Failed | AgentStatus::Limited => {
                        let err = task.error.clone().unwrap_or_else(|| "Step failed".into());
                        if let Some(step) = plan.steps.get_mut(idx) {
                            step.status = PlanStepStatus::Failed(err.clone());
                        }
                        plan.phase = PlanPhase::Paused { reason: err.clone() };
                        self.notice = format!(
                            "✕ Plan paused at step #{}: {err} (/plan to inspect or /rewind to restore checkpoint).",
                            idx + 1
                        );
                        self.interactive_plan = Some(plan);
                        Vec::new()
                    }
                    _ => {
                        self.interactive_plan = Some(plan);
                        Vec::new()
                    }
                }
            }
            _ => {
                self.interactive_plan = Some(plan);
                Vec::new()
            }
        }
    }

    pub fn enforce_budget_guardrails(&mut self) -> Vec<RuntimeCommand> {
        if self.budget.is_empty() {
            return Vec::new();
        }
        let Some(id) = self.selected.clone() else {
            return Vec::new();
        };
        let Some(task) = self.tasks.get(&id).cloned() else {
            return Vec::new();
        };
        let completed_turns = self
            .histories
            .get(&id)
            .map(|entries| {
                entries.iter().filter(|e| matches!(e, AgentEntry::Agent { text } if !text.trim().is_empty())).count()
                    as u32
            })
            .unwrap_or(0);
        let elapsed = self.session_started_at.elapsed();
        let Some(violation) = self.budget.evaluate(crate::workflow::task_cost_usd(&task), completed_turns, elapsed)
        else {
            return Vec::new();
        };
        let msg = violation.message();
        self.notice = msg.clone();
        if matches!(task.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput)
            && self.budget_paused_tasks.insert(id.clone())
        {
            self.terminal_completion = Some((ProgramState::Error, Some(msg)));
            return vec![RuntimeCommand::Cancel(id)];
        }
        Vec::new()
    }

    pub fn export_current_session(&self, raw_arg: &str) -> Result<std::path::PathBuf, String> {
        let trimmed = raw_arg.trim();
        let (fmt, custom_path) = if trimmed.is_empty() {
            ("md", None)
        } else if let Some((first, rest)) = trimmed.split_once(char::is_whitespace)
            && matches!(first.to_ascii_lowercase().as_str(), "md" | "markdown" | "html")
        {
            (first, Some(rest.trim()).filter(|s| !s.is_empty()))
        } else if matches!(trimmed.to_ascii_lowercase().as_str(), "md" | "markdown" | "html") {
            (trimmed, None)
        } else {
            let ext_html =
                trimmed.to_ascii_lowercase().ends_with(".html") || trimmed.to_ascii_lowercase().ends_with(".htm");
            (if ext_html { "html" } else { "md" }, Some(trimmed))
        };
        let ext = if fmt.eq_ignore_ascii_case("html") { "html" } else { "md" };
        let target = if let Some(p) = custom_path {
            let pb = std::path::PathBuf::from(p);
            if pb.is_absolute() { pb } else { std::path::Path::new(&self.project).join(pb) }
        } else {
            let short = self.selected.as_deref().map(short_session_id).unwrap_or_else(|| "session".to_owned());
            std::path::Path::new(&self.project).join(format!("coldwave-replay-{short}.{ext}"))
        };

        let task = self.selected.as_ref().and_then(|id| self.tasks.get(id));
        let entries = self.selected.as_ref().and_then(|id| self.histories.get(id)).map_or(&[][..], Vec::as_slice);
        let scorecards: Vec<crate::workflow::ExportScorecardRow> = self
            .compare_modal
            .as_ref()
            .map(|m| {
                m.cards
                    .iter()
                    .map(|c| crate::workflow::ExportScorecardRow {
                        id: c.id.clone(),
                        provider: c.provider.clone(),
                        branch: c.branch.clone(),
                        status: format!("{:?}", c.status),
                        files_changed: c.files_changed,
                        added: c.added as usize,
                        removed: c.removed as usize,
                    })
                    .collect()
            })
            .unwrap_or_default();

        crate::workflow::export_session_to_file(&target, &self.project, task, entries, &scorecards)
    }

    pub fn handle_secret_slash(&mut self, raw_arg: &str) {
        let Some(ref state_dir) = self.state_dir else {
            self.notice = "Workspace state directory is not initialized.".into();
            return;
        };
        let trimmed = raw_arg.trim();
        if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("list") {
            let names = crate::workflow::list_secret_names(state_dir);
            if names.is_empty() {
                self.notice =
                    "No OS Keychain secrets stored yet · use `/secret set <NAME> <VALUE>` (reference via `keychain://<NAME>`)."
                        .into();
            } else {
                self.notice = format!(
                    "OS Keychain secrets ({}): {} · reference as `keychain://<NAME>`",
                    names.len(),
                    names.join(", ")
                );
            }
            return;
        }
        let mut parts = trimmed.splitn(3, char::is_whitespace);
        let sub = parts.next().unwrap_or_default().to_ascii_lowercase();
        match sub.as_str() {
            "set" => {
                let Some(key) = parts.next() else {
                    self.notice = "Usage: /secret set <NAME> <VALUE>".into();
                    return;
                };
                let Some(val) = parts.next().map(str::trim).filter(|s| !s.is_empty()) else {
                    self.notice = "Usage: /secret set <NAME> <VALUE>".into();
                    return;
                };
                match crate::workflow::set_keychain_secret(state_dir, key, val) {
                    Ok(()) => {
                        self.notice = format!(
                            "✓ Stored `{key}` in OS Keychain (use `keychain://{key}` or `${{keychain:{key}}}` in MCP/hooks)."
                        );
                    }
                    Err(err) => self.notice = err,
                }
            }
            "delete" | "rm" | "remove" => {
                let Some(key) = parts.next() else {
                    self.notice = "Usage: /secret delete <NAME>".into();
                    return;
                };
                match crate::workflow::delete_keychain_secret(state_dir, key) {
                    Ok(()) => self.notice = format!("Removed `{key}` from OS Keychain."),
                    Err(err) => self.notice = err,
                }
            }
            _ => {
                self.notice = "Usage: /secret list | /secret set <NAME> <VALUE> | /secret delete <NAME>".into();
            }
        }
    }

    pub fn handle_sandbox_slash(&mut self, raw_arg: &str) -> Vec<RuntimeCommand> {
        let trimmed = raw_arg.trim();
        let next = if trimmed.is_empty() {
            match self.sandbox_mode {
                crate::workflow::SandboxMode::Off => crate::workflow::SandboxMode::WorkspaceWrite,
                crate::workflow::SandboxMode::WorkspaceWrite | crate::workflow::SandboxMode::ReadOnly => {
                    crate::workflow::SandboxMode::Off
                }
            }
        } else if let Some(parsed) = crate::workflow::SandboxMode::parse(trimmed) {
            parsed
        } else {
            self.notice = "Usage: /sandbox [workspace | readonly | off]".into();
            return Vec::new();
        };
        self.sandbox_mode = next;
        self.notice = format!("OS Sandbox policy set to `{}` for shell & hooks.", next.label());
        vec![RuntimeCommand::SetSandboxMode(next)]
    }

    pub fn open_changes_modal(&mut self) -> Vec<RuntimeCommand> {
        if self.route != Route::ThisComputer {
            self.notice = format!("/changes applies to local sessions on {}.", Route::ThisComputer.label());
            return Vec::new();
        }
        let Some(task) = self.task() else {
            self.notice = "Open or start a local session first (or use /diff for workspace git diff).".into();
            return Vec::new();
        };
        let id = task.id.clone();
        self.changes_modal = Some(ChangesModal { selected: 0 });
        self.notice = "Loading task file changes & checkpoints…".into();
        vec![RuntimeCommand::LoadChanges { task: id }]
    }

    fn changes_modal_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let max_idx = self.task_changes.len().saturating_sub(1);
        let Some(modal) = self.changes_modal.as_mut() else {
            return Vec::new();
        };
        modal.selected = modal.selected.min(max_idx);
        let selected_path = self.task_changes.get(modal.selected).map(|c| c.rel_path.clone());
        match key.code {
            KeyCode::Esc | KeyCode::Char('q') => {
                self.changes_modal = None;
            }
            KeyCode::Up | KeyCode::Char('k') => modal.selected = modal.selected.saturating_sub(1),
            KeyCode::Down | KeyCode::Char('j') => modal.selected = (modal.selected + 1).min(max_idx),
            KeyCode::Char('a') => {
                if let (Some(task), Some(rel)) = (self.task().cloned(), selected_path) {
                    if task.isolation != Isolation::Worktree {
                        self.notice = "Session runs in local checkout — changes are already in place.".into();
                        return Vec::new();
                    }
                    self.notice = format!("Applying {rel} into local checkout…");
                    return vec![RuntimeCommand::AcceptChanges { task: task.id, rel_paths: Some(vec![rel]) }];
                }
            }
            KeyCode::Char('A') => {
                if let Some(task) = self.task().cloned() {
                    if task.isolation != Isolation::Worktree {
                        self.notice = "Session runs in local checkout — changes are already in place.".into();
                        return Vec::new();
                    }
                    self.notice = "Applying all worktree changes into local checkout…".into();
                    return vec![RuntimeCommand::AcceptChanges { task: task.id, rel_paths: None }];
                }
            }
            KeyCode::Char('r') => {
                if let (Some(task), Some(rel)) = (self.task().cloned(), selected_path) {
                    self.notice = format!("Reverting {rel}…");
                    return vec![RuntimeCommand::RevertChanges {
                        task: task.id,
                        rel_paths: Some(vec![rel]),
                        since_start: true,
                    }];
                }
            }
            KeyCode::Char('R') => {
                if let Some(task) = self.task().cloned() {
                    self.notice = "Reverting all task file changes…".into();
                    return vec![RuntimeCommand::RevertChanges { task: task.id, rel_paths: None, since_start: true }];
                }
            }
            KeyCode::Char('o') => {
                if let Some(rel) = selected_path {
                    match open_file_in_coldwave_ide(&self.project, &rel, None) {
                        Ok(()) => self.notice = format!("Opened {rel} in Coldwave IDE."),
                        Err(err) => self.notice = err,
                    }
                }
            }
            KeyCode::Char('d') | KeyCode::Enter => {
                self.changes_modal = None;
                self.notice = "Loading git diff…".into();
                if let Some(ref id) = self.selected {
                    return vec![RuntimeCommand::LoadTaskDiff { task: Some(id.clone()) }];
                }
                return vec![RuntimeCommand::LoadDiff];
            }
            _ => {}
        }
        Vec::new()
    }

    pub fn open_symbols_picker(&mut self, initial_query: &str) -> Vec<RuntimeCommand> {
        let q = initial_query.trim().to_owned();
        self.picker = Some(Picker {
            kind: PickerKind::Symbols,
            title: "Workspace Symbols (Tree-Sitter AST) · Enter inserts @file:line · Ctrl+Y copies".into(),
            selected: 0,
            filter: q.clone(),
            items: Vec::new(),
        });
        self.notice = "Searching workspace AST symbols…".into();
        vec![RuntimeCommand::SearchSymbols { query: q }]
    }

    pub fn open_rules_picker(&mut self) {
        let project_path = std::path::Path::new(&self.project);
        let rules = crate::harness::discover_workspace_rules(project_path);
        let mem = self
            .state_dir
            .as_deref()
            .map(|sd| crate::harness::load_workspace_memory(project_path, sd))
            .unwrap_or_default();
        let mut items: Vec<PickerItem> = rules
            .into_iter()
            .map(|r| {
                let scope = if r.always_apply || r.globs.is_empty() {
                    "always".to_owned()
                } else {
                    format!("globs: {}", r.globs.join(", "))
                };
                let summary = if r.description.is_empty() { single_line_preview(&r.body, 68) } else { r.description };
                PickerItem {
                    label: format!("[{}] {}", r.origin.label(), r.rel_path),
                    detail: format!("{scope} · {summary}"),
                    action: PickerAction::WorkspaceRef { rel_path: r.rel_path, line: Some(1) },
                }
            })
            .collect();
        if !mem.trim().is_empty() {
            let notes = mem.lines().filter(|l| !l.trim().is_empty()).count();
            items.push(PickerItem {
                label: "[Memory] Persistent Workspace Memory".into(),
                detail: format!("{notes} note(s) · {}", single_line_preview(&mem, 64)),
                action: PickerAction::Command("/memory".into()),
            });
        }
        if items.is_empty() {
            self.notice =
                "No AGENTS.md, CLAUDE.md, or .cursor/rules/*.mdc found — run /init to bootstrap AGENTS.md!".into();
            return;
        }
        self.picker = Some(Picker {
            kind: PickerKind::Static,
            title: "Active Workspace Rules & Memory · Enter attaches @file".into(),
            selected: 0,
            filter: String::new(),
            items,
        });
    }

    fn handle_memory_slash(&mut self, argument: &str) {
        let Some(state_dir) = self.state_dir.clone() else {
            self.notice = "Workspace state directory is not configured.".into();
            return;
        };
        let trimmed = argument.trim();
        if trimmed.is_empty() {
            let mem = crate::harness::load_workspace_memory(std::path::Path::new(&self.project), &state_dir);
            self.draft.replace("");
            if mem.trim().is_empty() {
                self.notice =
                    "Workspace memory is empty · use `/memory add <fact>` to remember commands or conventions.".into();
            } else {
                let count = mem.lines().filter(|l| !l.trim().is_empty()).count();
                self.notice = format!("Workspace memory ({count} note(s)): {}", single_line_preview(&mem, 110));
            }
            return;
        }
        if trimmed.eq_ignore_ascii_case("clear") {
            self.draft.replace("");
            match crate::harness::clear_workspace_memory(&state_dir) {
                Ok(()) => self.notice = "Cleared workspace memory.".into(),
                Err(err) => self.notice = err,
            }
            return;
        }
        let note = trimmed.strip_prefix("add ").map(str::trim).unwrap_or(trimmed);
        self.draft.replace("");
        match crate::harness::append_workspace_memory(&state_dir, note) {
            Ok(total) => {
                self.notice = format!(
                    "Saved to workspace memory ({total} note(s)): \"{}\" (injected across all harnesses).",
                    truncate_chars(note, 64)
                )
            }
            Err(err) => self.notice = err,
        }
    }

    fn handle_init_slash(&mut self, argument: &str) {
        let overwrite = matches!(argument.trim(), "--force" | "force");
        self.draft.replace("");
        match crate::harness::init_agents_md_with_overwrite(std::path::Path::new(&self.project), overwrite) {
            Ok((path, created, line_count)) => {
                let fname = path.file_name().and_then(|n| n.to_str()).unwrap_or("AGENTS.md");
                if created {
                    self.notice = format!(
                        "✓ Bootstrapped {fname} ({line_count} lines · Cargo/Node/Python/Go auto-detected). Run /rules to inspect."
                    );
                } else {
                    self.notice =
                        format!("{fname} already exists ({line_count} lines) — pass `/init --force` to overwrite.");
                }
            }
            Err(err) => self.notice = err,
        }
    }

    fn handle_review_slash(&mut self, focus: &str) -> Vec<RuntimeCommand> {
        let extra =
            if focus.trim().is_empty() { String::new() } else { format!("\nFocus especially on: {}", focus.trim()) };
        let prompt = format!(
            "Perform a rigorous, high-signal code review of the current workspace changes (#git-status #git-diff).\n\
             Report only concrete bugs, security/concurrency hazards, edge-case regressions, or missing tests with exact `file:line` references.{extra}"
        );
        self.send(prompt)
    }

    pub fn active_split_panes(&self) -> Vec<String> {
        let mut out: Vec<String> = self.split_panes.iter().filter(|id| self.tasks.contains_key(*id)).cloned().collect();
        out.dedup();
        out.truncate(3);
        out
    }

    pub fn toggle_split_view(&mut self, argument: &str) {
        let arg = argument.trim();
        if matches!(arg.to_ascii_lowercase().as_str(), "off" | "close" | "0" | "single") {
            self.split_panes.clear();
            self.notice = "Closed split-pane view.".into();
            return;
        }
        if !arg.is_empty() {
            let needle = arg.to_ascii_lowercase();
            let found = self
                .tasks
                .values()
                .find(|t| {
                    t.id.to_ascii_lowercase().starts_with(&needle)
                        || t.title.to_ascii_lowercase().contains(&needle)
                        || t.provider.to_ascii_lowercase() == needle
                })
                .map(|t| t.id.clone());
            let Some(target_id) = found else {
                self.notice = format!("No local session matching `{arg}` to tile.");
                return;
            };
            let mut panes = self.active_split_panes();
            if panes.is_empty()
                && let Some(cur) = self.selected.clone()
            {
                panes.push(cur);
            }
            if !panes.contains(&target_id) {
                if panes.len() >= 3 {
                    panes.pop();
                }
                panes.push(target_id);
            }
            if panes.len() < 2 {
                self.notice = "Need at least 2 local sessions to tile side-by-side.".into();
                return;
            }
            self.split_panes = panes;
            self.notice = format!(
                "Tiling {} sessions side-by-side · Alt+] cycles active pane · Alt+\\ closes.",
                self.split_panes.len()
            );
            return;
        }
        if self.active_split_panes().len() >= 2 {
            self.split_panes.clear();
            self.notice = "Closed split-pane view.".into();
            return;
        }
        let mut candidates: Vec<&AgentTask> = self.tasks.values().collect();
        candidates.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
        let mut panes = Vec::new();
        if let Some(ref cur) = self.selected
            && self.tasks.contains_key(cur)
        {
            panes.push(cur.clone());
        }
        for t in candidates {
            if panes.len() >= 3 {
                break;
            }
            if !panes.contains(&t.id) {
                panes.push(t.id.clone());
            }
        }
        if panes.len() < 2 {
            self.notice = "Start or `/fanout` at least 2 local sessions to tile side-by-side (Alt+\\).".into();
            return;
        }
        if self.selected.is_none() {
            self.selected = panes.first().cloned();
        }
        self.split_panes = panes;
        self.notice = format!(
            "Tiling {} sessions side-by-side · Alt+] cycles active pane · Alt+\\ closes.",
            self.split_panes.len()
        );
    }

    pub fn cycle_split_pane_focus(&mut self) -> Vec<RuntimeCommand> {
        let panes = self.active_split_panes();
        if panes.len() < 2 {
            self.notice = "Press Alt+\\ (/split) to tile multiple sessions first.".into();
            return Vec::new();
        }
        let cur_idx = self.selected.as_ref().and_then(|id| panes.iter().position(|p| p == id)).unwrap_or(0);
        let next_id = panes[(cur_idx + 1) % panes.len()].clone();
        self.resume(next_id)
    }

    pub fn global_pending_inbox(&self) -> Vec<InboxItem> {
        let mut tasks_sorted: Vec<&AgentTask> = self.tasks.values().collect();
        tasks_sorted.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
        let mut items = Vec::new();
        for task in tasks_sorted {
            let Some(entries) = self.histories.get(&task.id) else {
                continue;
            };
            for entry in entries {
                match entry {
                    AgentEntry::Permission { id, title, command, options, chosen: None, .. } => {
                        items.push(InboxItem {
                            task_id: task.id.clone(),
                            provider: task.provider.clone(),
                            task_title: task.title.clone(),
                            branch: task.branch.clone(),
                            payload: InboxPayload::Permission {
                                id: *id,
                                title: title.clone(),
                                command: command.clone(),
                                options: options.clone(),
                            },
                        });
                    }
                    AgentEntry::Question { title, chosen: None, .. } => {
                        items.push(InboxItem {
                            task_id: task.id.clone(),
                            provider: task.provider.clone(),
                            task_title: task.title.clone(),
                            branch: task.branch.clone(),
                            payload: InboxPayload::Question { title: title.clone() },
                        });
                    }
                    _ => {}
                }
            }
        }
        items
    }

    pub fn open_inbox_modal(&mut self) {
        let items = self.global_pending_inbox();
        if items.is_empty() {
            self.notice = "Global inbox clear — no sessions are blocked on permissions or questions.".into();
            return;
        }
        self.inbox_modal = Some(InboxModal { selected: 0 });
    }

    fn inbox_modal_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let items = self.global_pending_inbox();
        if items.is_empty() {
            self.inbox_modal = None;
            return Vec::new();
        }
        let max_idx = items.len().saturating_sub(1);
        let Some(modal) = self.inbox_modal.as_mut() else {
            return Vec::new();
        };
        modal.selected = modal.selected.min(max_idx);
        let selected_idx = modal.selected;
        match key.code {
            KeyCode::Esc | KeyCode::Char('q') => {
                self.inbox_modal = None;
            }
            KeyCode::Up | KeyCode::Char('k') => modal.selected = modal.selected.saturating_sub(1),
            KeyCode::Down | KeyCode::Char('j') => modal.selected = (modal.selected + 1).min(max_idx),
            KeyCode::Char('y') | KeyCode::Char('a') => {
                if let Some(item) = items.get(selected_idx) {
                    match &item.payload {
                        InboxPayload::Permission { id, options, title, .. } => {
                            let allow_opt = options
                                .iter()
                                .find(|o| o.kind.contains("allow"))
                                .or_else(|| options.first())
                                .map(|o| o.id.clone());
                            if let Some(opt_id) = allow_opt {
                                if items.len() <= 1 {
                                    self.inbox_modal = None;
                                }
                                self.notice = format!("Approved `{title}` in #{}.", short_session_id(&item.task_id));
                                return vec![RuntimeCommand::Respond {
                                    task: item.task_id.clone(),
                                    permission: *id,
                                    option: Some(opt_id),
                                }];
                            }
                        }
                        InboxPayload::Question { .. } => {
                            let target = item.task_id.clone();
                            self.inbox_modal = None;
                            return self.resume(target);
                        }
                    }
                }
            }
            KeyCode::Char('n') | KeyCode::Char('r') => {
                if let Some(item) = items.get(selected_idx)
                    && let InboxPayload::Permission { id, options, title, .. } = &item.payload
                {
                    let reject_opt = options.iter().find(|o| o.kind.contains("reject")).map(|o| o.id.clone());
                    if items.len() <= 1 {
                        self.inbox_modal = None;
                    }
                    self.notice = format!("Rejected `{title}` in #{}.", short_session_id(&item.task_id));
                    return vec![RuntimeCommand::Respond {
                        task: item.task_id.clone(),
                        permission: *id,
                        option: reject_opt,
                    }];
                }
            }
            KeyCode::Enter => {
                if let Some(item) = items.get(selected_idx) {
                    let target = item.task_id.clone();
                    self.inbox_modal = None;
                    return self.resume(target);
                }
            }
            _ => {}
        }
        Vec::new()
    }

    pub fn open_compare_modal(&mut self) -> Vec<RuntimeCommand> {
        if self.tasks.is_empty() {
            self.notice = "No local sessions yet — use `/fanout` or start conversations to compare.".into();
            return Vec::new();
        }
        self.compare_modal = Some(CompareModal { selected: 0, cards: Vec::new(), loading: true });
        vec![RuntimeCommand::CompareSessions]
    }

    fn compare_modal_key(&mut self, key: KeyEvent) -> Vec<RuntimeCommand> {
        let Some(modal) = self.compare_modal.as_mut() else {
            return Vec::new();
        };
        let max_idx = modal.cards.len().saturating_sub(1);
        modal.selected = modal.selected.min(max_idx);
        let card = modal.cards.get(modal.selected).cloned();
        match key.code {
            KeyCode::Esc | KeyCode::Char('q') => {
                self.compare_modal = None;
            }
            KeyCode::Up | KeyCode::Char('k') => modal.selected = modal.selected.saturating_sub(1),
            KeyCode::Down | KeyCode::Char('j') => modal.selected = (modal.selected + 1).min(max_idx),
            KeyCode::Enter => {
                if let Some(c) = card {
                    self.compare_modal = None;
                    return self.resume(c.id);
                }
            }
            KeyCode::Char('d') => {
                if let Some(c) = card {
                    self.compare_modal = None;
                    self.notice = format!("Loading diff for #{}…", short_session_id(&c.id));
                    return vec![RuntimeCommand::LoadTaskDiff { task: Some(c.id) }];
                }
            }
            KeyCode::Char('a') | KeyCode::Char('A') => {
                if let Some(c) = card {
                    if !c.worktree {
                        self.notice = "Selected session already runs in local checkout.".into();
                        return Vec::new();
                    }
                    self.compare_modal = None;
                    self.notice =
                        format!("Applying worktree changes from #{} into local checkout…", short_session_id(&c.id));
                    return vec![RuntimeCommand::AcceptChanges { task: c.id, rel_paths: None }];
                }
            }
            KeyCode::Char('x') | KeyCode::Delete => {
                if let Some(c) = card {
                    self.notice = format!("Deleted session #{} and reclaimed its worktree.", short_session_id(&c.id));
                    return vec![RuntimeCommand::DeleteTask { task: c.id, remove_worktree: true }];
                }
            }
            _ => {}
        }
        Vec::new()
    }

    fn handle_spawn_slash(&mut self, argument: &str) -> Vec<RuntimeCommand> {
        let Some((agent_tok, prompt_rest)) = argument.split_once(char::is_whitespace) else {
            self.notice = "Usage: /spawn <codex|cursor|claude|opencode|copilot> <prompt>".into();
            return Vec::new();
        };
        let target = agent_tok.trim().to_ascii_lowercase();
        let prompt = prompt_rest.trim();
        if !supported_provider(&target) || prompt.is_empty() {
            self.notice = "Usage: /spawn <codex|cursor|claude|opencode|copilot> <prompt>".into();
            return Vec::new();
        }
        let isolation = if self.git_branch.is_some() { Isolation::Worktree } else { Isolation::Local };
        let files =
            self.draft_mentions().into_iter().map(|rel| std::path::Path::new(&self.project).join(rel)).collect();
        let images = std::mem::take(&mut self.draft_images);
        self.draft.replace("");
        self.notice = format!(
            "Spawning background {} session ({})…",
            self.provider_display_name(&target),
            if isolation == Isolation::Worktree { "isolated worktree" } else { "local" }
        );
        vec![RuntimeCommand::SpawnParallel {
            specs: vec![crate::runtime::ParallelSpawnSpec {
                provider: target,
                text: prompt.to_owned(),
                files,
                images,
                config: Vec::new(),
                isolation,
            }],
        }]
    }

    fn handle_fanout_slash(&mut self, argument: &str) -> Vec<RuntimeCommand> {
        if argument.is_empty() {
            self.notice = "Usage: /fanout [codex,cursor,claude ::] <prompt>  (runs parallel isolated worktrees)".into();
            return Vec::new();
        }
        let (providers, prompt) = if let Some((lhs, rhs)) = argument.split_once("::") {
            let parsed: Vec<String> =
                lhs.split([',', '+', ' ']).map(|s| s.trim().to_ascii_lowercase()).filter(|s| !s.is_empty()).collect();
            if parsed.is_empty() || parsed.iter().any(|p| !supported_provider(p)) || rhs.trim().is_empty() {
                self.notice = "Usage: /fanout codex,cursor[,claude,opencode,copilot] :: <prompt>".into();
                return Vec::new();
            }
            (parsed, rhs.trim())
        } else {
            let installed: Vec<String> = crate::harness::CORE_PROVIDERS
                .iter()
                .copied()
                .filter(|id| self.providers.iter().any(|p| p.id == *id && p.installed))
                .map(str::to_owned)
                .collect();
            let chosen = if installed.len() >= 2 {
                installed.into_iter().take(3).collect()
            } else {
                vec!["codex".into(), "cursor".into()]
            };
            (chosen, argument)
        };
        if self.git_branch.is_none() && providers.len() > 1 {
            self.notice =
                "Parallel /fanout requires a Git repository so each agent gets its own isolated worktree.".into();
            return Vec::new();
        }
        let isolation = if self.git_branch.is_some() { Isolation::Worktree } else { Isolation::Local };
        let files: Vec<std::path::PathBuf> =
            self.draft_mentions().into_iter().map(|rel| std::path::Path::new(&self.project).join(rel)).collect();
        let images = std::mem::take(&mut self.draft_images);
        let specs = providers
            .iter()
            .map(|p| crate::runtime::ParallelSpawnSpec {
                provider: p.clone(),
                text: prompt.to_owned(),
                files: files.clone(),
                images: images.clone(),
                config: Vec::new(),
                isolation,
            })
            .collect();
        self.draft.replace("");
        self.notice = format!(
            "Fanning out across {} isolated worktrees ({})… Alt+A (/tree) compares progress.",
            providers.len(),
            providers.join(", ")
        );
        vec![RuntimeCommand::SpawnParallel { specs }]
    }

    fn open_mcp_picker(&mut self) {
        let items = self.mcp_picker_items();
        if items.is_empty() {
            self.notice =
                "No MCP servers configured yet (add `.mcp.json`, `.cursor/mcp.json`, or pass `--mcp-config <file>`)."
                    .into();
            return;
        }
        self.picker = Some(Picker {
            kind: PickerKind::McpServers,
            title: "MCP Servers · Enter toggles ON/OFF for session or workspace".into(),
            selected: 0,
            filter: String::new(),
            items,
        });
    }

    fn mcp_picker_items(&self) -> Vec<PickerItem> {
        let session_overrides = self.task().map(|t| &t.mcp_overrides);
        self.mcp_servers
            .iter()
            .map(|srv| {
                let overridden = session_overrides.and_then(|m| m.get(&srv.name)).copied();
                let effective = overridden.unwrap_or(srv.enabled);
                let mark = if effective { "● ON" } else { "○ OFF" };
                let scope_lbl = match srv.scope {
                    McpScope::Workspace => "workspace",
                    McpScope::User => "user",
                };
                let transport_lbl = match srv.transport {
                    McpTransport::Stdio => "stdio",
                    McpTransport::Http => "http",
                    McpTransport::Sse => "sse",
                };
                let override_tag = if overridden.is_some() { " · session override" } else { "" };
                PickerItem {
                    label: format!("{mark}  {}", srv.name),
                    detail: format!("{scope_lbl} · {transport_lbl}{override_tag}"),
                    action: PickerAction::ToggleMcpServer(srv.name.clone()),
                }
            })
            .collect()
    }

    fn toggle_mcp_server(&mut self, name: &str) -> Vec<RuntimeCommand> {
        let Some(srv_enabled) = self.mcp_servers.iter().find(|s| s.name == name).map(|s| s.enabled) else {
            return Vec::new();
        };
        if let Some((task_id, current)) =
            self.task().map(|t| (t.id.clone(), t.mcp_overrides.get(name).copied().unwrap_or(srv_enabled)))
        {
            let next = !current;
            self.notice = format!("MCP `{name}` {} for this session.", if next { "enabled" } else { "disabled" });
            vec![RuntimeCommand::SetMcpSessionOverride { task: task_id, name: name.to_owned(), enabled: Some(next) }]
        } else {
            let next = !srv_enabled;
            self.notice = format!("MCP `{name}` {} globally.", if next { "enabled" } else { "disabled" });
            vec![RuntimeCommand::ToggleMcpGlobal { name: name.to_owned(), enabled: next }]
        }
    }

    fn open_skills_picker(&mut self) {
        let mut items: Vec<PickerItem> = self
            .skills
            .iter()
            .map(|s| PickerItem {
                label: format!("/{}", s.name),
                detail: format!("{} · {}", s.source_label, s.description),
                action: PickerAction::InsertSkill(s.name.clone()),
            })
            .collect();

        let advertised = self
            .task()
            .map(|t| t.commands.as_slice())
            .or_else(|| self.provider_commands.get(&self.provider).map(Vec::as_slice))
            .unwrap_or(&[]);
        for cmd in advertised {
            if items.iter().any(|i| i.label == format!("/{}", cmd.name)) {
                continue;
            }
            items.push(PickerItem {
                label: format!("/{}", cmd.name),
                detail: format!("{} · {}", self.provider_display_name(&self.provider), cmd.description),
                action: PickerAction::InsertSkill(cmd.name.clone()),
            });
        }

        if items.is_empty() {
            self.notice = "No skills found in `.agents/skills`, `.claude/skills`, or active provider.".into();
            return;
        }
        self.picker = Some(Picker {
            kind: PickerKind::Static,
            title: "Skills & Commands · Enter inserts into composer".into(),
            selected: 0,
            filter: String::new(),
            items,
        });
    }

    fn handle_hooks_slash(&mut self, argument: &str) -> Vec<RuntimeCommand> {
        if argument.is_empty() {
            let verify_lbl = self.hooks.post_turn.as_deref().unwrap_or("(none)");
            let pre_lbl = self.hooks.pre_submit.as_deref().unwrap_or("(none)");
            let autofix_lbl = if self.hooks.auto_fix { "ON" } else { "OFF" };
            let mut items = vec![
                PickerItem {
                    label: format!("Auto-fix on verify failure: {autofix_lbl}"),
                    detail: format!("Current post-turn verify hook: {verify_lbl}"),
                    action: PickerAction::HookAction("toggle-autofix".into()),
                },
                PickerItem {
                    label: "Run verify hook now".into(),
                    detail: format!("Executes `{verify_lbl}` in workspace/worktree"),
                    action: PickerAction::HookAction("run-now".into()),
                },
                PickerItem {
                    label: "Set post-turn verify hook…".into(),
                    detail: format!("Current: {verify_lbl}  (/hooks verify <cmd>)"),
                    action: PickerAction::HookAction("draft-verify".into()),
                },
                PickerItem {
                    label: "Set pre-submit gate hook…".into(),
                    detail: format!("Current: {pre_lbl}  (/hooks pre <cmd>)"),
                    action: PickerAction::HookAction("draft-pre".into()),
                },
            ];
            if !self.hooks.is_empty() {
                items.push(PickerItem {
                    label: "Clear all hooks".into(),
                    detail: "Disables pre-submit & post-turn hooks".into(),
                    action: PickerAction::HookAction("clear".into()),
                });
            }
            self.draft.replace("");
            self.picker = Some(Picker {
                kind: PickerKind::Static,
                title: "Lifecycle Hooks (.coldwave/hooks.json)".into(),
                selected: 0,
                filter: String::new(),
                items,
            });
            return Vec::new();
        }
        let (sub, rest) = argument.split_once(char::is_whitespace).unwrap_or((argument, ""));
        let rest = rest.trim();
        match sub {
            "verify" | "post" if !rest.is_empty() => {
                self.hooks.post_turn = Some(rest.to_owned());
                self.persist_hooks();
                self.draft.replace("");
                self.notice = format!(
                    "Set post-turn verify hook: `{rest}` (auto-fix: {}).",
                    if self.hooks.auto_fix { "ON" } else { "OFF" }
                );
            }
            "pre" if !rest.is_empty() => {
                self.hooks.pre_submit = Some(rest.to_owned());
                self.persist_hooks();
                self.draft.replace("");
                self.notice = format!("Set pre-submit gate hook: `{rest}`.");
            }
            "autofix" => {
                self.hooks.auto_fix = match rest {
                    "" => !self.hooks.auto_fix,
                    "on" | "true" | "1" => true,
                    "off" | "false" | "0" => false,
                    _ => {
                        self.notice = "Usage: /hooks autofix [on|off]".into();
                        return Vec::new();
                    }
                };
                self.persist_hooks();
                self.draft.replace("");
                self.notice = format!(
                    "Post-turn hook auto-fix {} (max {} retries).",
                    if self.hooks.auto_fix { "ON" } else { "OFF" },
                    self.hooks.effective_max_retries()
                );
            }
            "clear" => {
                self.hooks = crate::harness::HooksConfig { max_auto_fix_retries: 2, ..Default::default() };
                self.persist_hooks();
                self.draft.replace("");
                self.notice = "Cleared lifecycle hooks.".into();
            }
            _ => {
                self.notice = "Usage: /hooks [verify <cmd> | pre <cmd> | autofix [on|off] | clear]".into();
            }
        }
        Vec::new()
    }

    fn apply_hook_picker_action(&mut self, action: &str) -> Vec<RuntimeCommand> {
        match action {
            "toggle-autofix" => {
                self.hooks.auto_fix = !self.hooks.auto_fix;
                self.persist_hooks();
                self.notice = format!("Hook auto-fix {}.", if self.hooks.auto_fix { "enabled" } else { "disabled" });
            }
            "run-now" => {
                let Some(cmd) = self.hooks.post_turn.clone().filter(|s| !s.trim().is_empty()) else {
                    self.notice = "Configure a verify hook first: /hooks verify <command>".into();
                    return Vec::new();
                };
                let cwd =
                    self.task().map(|t| t.cwd.0.clone()).unwrap_or_else(|| std::path::PathBuf::from(&self.project));
                self.notice = format!("Running verify hook `{cmd}`…");
                return vec![RuntimeCommand::RunHook {
                    task: self.selected.clone(),
                    cwd,
                    command: cmd,
                    auto_fix: false,
                }];
            }
            "draft-verify" => {
                self.draft.replace("/hooks verify ");
            }
            "draft-pre" => {
                self.draft.replace("/hooks pre ");
            }
            "clear" => {
                self.hooks = crate::harness::HooksConfig { max_auto_fix_retries: 2, ..Default::default() };
                self.persist_hooks();
                self.notice = "Cleared lifecycle hooks.".into();
            }
            _ => {}
        }
        Vec::new()
    }

    fn persist_hooks(&self) {
        if let Some(dir) = &self.state_dir {
            let _ = crate::harness::save_hooks(dir, &self.hooks);
        }
    }
}

fn single_line_preview(raw: &str, max_chars: usize) -> String {
    let joined = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_chars(&joined, max_chars)
}

fn supported_provider(provider: &str) -> bool {
    crate::harness::is_supported_provider(provider)
}

fn open_file_in_coldwave_ide(project_root: &str, rel_path: &str, line: Option<u32>) -> Result<(), String> {
    use std::process::{Command, Stdio};
    let clean_rel = rel_path.trim().trim_start_matches("./");
    if clean_rel.is_empty() || clean_rel.contains("..") {
        return Err("Refusing unsafe relative path.".into());
    }
    let root = std::path::Path::new(project_root);
    let full = root.join(clean_rel);
    if let Ok(meta) = std::fs::symlink_metadata(&full)
        && meta.file_type().is_symlink()
    {
        return Err("Refusing to open symlinked path.".into());
    }
    if let Ok(log_path) = std::env::var("COLDWAVE_IDE_OPENER_LOG")
        && !log_path.trim().is_empty()
    {
        let entry = match line {
            Some(ln) => format!("{clean_rel}:{ln}\n"),
            None => format!("{clean_rel}\n"),
        };
        std::fs::write(log_path.trim(), entry).map_err(|e| e.to_string())?;
        return Ok(());
    }

    let mut cmd = if let Ok(exe) = std::env::current_exe()
        && exe
            .file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case("coldwave") || n.eq_ignore_ascii_case("openidea"))
        && std::env::args_os().nth(1).is_some_and(|a| a == "--cli")
    {
        let mut c = Command::new(exe);
        c.arg("--cli");
        c
    } else {
        Command::new("coldwave")
    };
    if let Some(ln) = line {
        cmd.arg("--line").arg(ln.to_string());
    }
    cmd.arg(&full).current_dir(root).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    cmd.spawn().map(|_| ()).map_err(|e| {
        format!("Could not launch `coldwave` IDE CLI ({e}); install it from Tools → Install 'coldwave' Command.")
    })
}

fn open_url_in_browser(url: &str) -> Result<(), String> {
    use std::process::{Command, Stdio};
    let clean = url.trim();
    if !(clean.starts_with("https://") || clean.starts_with("http://"))
        || clean.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("Refusing unsafe or non-http(s) URL.".into());
    }
    if let Ok(log_path) = std::env::var("COLDWAVE_BROWSER_OPENER_LOG")
        && !log_path.trim().is_empty()
    {
        std::fs::write(log_path.trim(), format!("{clean}\n")).map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = Command::new("open");
        c.arg(clean);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = Command::new("xdg-open");
        c.arg(clean);
        c
    };
    #[cfg(windows)]
    let mut cmd = {
        let mut c = Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", clean]);
        c
    };
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not launch browser: {e}"))
}

fn copy_to_clipboard(text: &str) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let candidates: &[(&str, &[&str])] = if cfg!(target_os = "macos") {
        &[("pbcopy", &[])]
    } else {
        &[("wl-copy", &[]), ("xclip", &["-selection", "clipboard"]), ("xsel", &["--clipboard", "--input"])]
    };
    for &(program, args) in candidates {
        if let Ok(mut child) =
            Command::new(program).args(args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                stdin.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
            }
            let status = child.wait().map_err(|e| e.to_string())?;
            if status.success() {
                return Ok(());
            }
        }
    }
    Err("clipboard tool unavailable".into())
}

pub(crate) fn collect_project_files(root: &std::path::Path, limit: usize) -> Vec<String> {
    let mut files = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if files.len() >= limit {
            break;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut children: Vec<_> = entries.flatten().collect();
        children.sort_by_key(|e| e.file_name());
        for entry in children {
            if files.len() >= limit {
                break;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if matches!(
                name_str.as_ref(),
                ".git" | "target" | "node_modules" | "dist" | "build" | ".next" | ".turbo" | ".cache" | ".idea"
            ) {
                continue;
            }
            let path = entry.path();
            if kind.is_dir() {
                stack.push(path);
            } else if kind.is_file()
                && let Ok(rel) = path.strip_prefix(root)
            {
                let display = rel.to_string_lossy().replace('\\', "/");
                files.push(display);
            }
        }
    }
    files.sort();
    files
}

fn detect_git_branch(project: &std::path::Path) -> Option<String> {
    let dot_git = project.join(".git");
    let head_path = if dot_git.is_file() {
        let content = std::fs::read_to_string(&dot_git).ok()?;
        let gitdir = content.trim().strip_prefix("gitdir:")?.trim();
        let dir = std::path::Path::new(gitdir);
        if dir.is_absolute() { dir.join("HEAD") } else { project.join(dir).join("HEAD") }
    } else if dot_git.is_dir() {
        dot_git.join("HEAD")
    } else {
        return None;
    };
    let head = std::fs::read_to_string(head_path).ok()?;
    let trimmed = head.trim();
    if let Some(branch) = trimmed.strip_prefix("ref: refs/heads/") {
        Some(branch.to_owned())
    } else if trimmed.len() >= 7 {
        Some(trimmed[..7].to_owned())
    } else {
        None
    }
}

fn short_session_id(id: &str) -> String {
    let tail = id.rsplit('-').next().unwrap_or(id);
    let source = if tail.len() >= 4 { tail } else { id };
    source.chars().take(6).collect()
}

fn relative_age_now(updated_ms: f64) -> String {
    let now_ms =
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64() * 1000.0);
    relative_age(updated_ms, now_ms)
}

fn relative_age(updated_ms: f64, now_ms: f64) -> String {
    if !updated_ms.is_finite() || updated_ms <= 0.0 || now_ms <= updated_ms {
        return "just now".into();
    }
    let secs = ((now_ms - updated_ms) / 1000.0) as u64;
    if secs < 60 {
        "just now".into()
    } else if secs < 3600 {
        format!("{}m ago", secs / 60)
    } else if secs < 86_400 {
        format!("{}h ago", secs / 3600)
    } else {
        format!("{}d ago", secs / 86_400)
    }
}

fn config_matches(option: &AgentConfigOption, kind: &str) -> bool {
    let category = option.category.as_deref().unwrap_or("");
    match kind {
        "mode" => matches!(category, "mode" | "approval" | "permissions"),
        "workflow" => category == "collaboration_mode",
        "model" => category == "model" || option.id == "model",
        "reasoning" => {
            matches!(category, "thought_level" | "reasoning" | "reasoning_effort")
                || option.id.contains("reasoning")
                || option.id.contains("thought_level")
        }
        _ => false,
    }
}

fn utf16_boundary(text: &str, wanted: u32) -> Option<usize> {
    let mut units = 0;
    for (offset, character) in text.char_indices() {
        if units == wanted {
            return Some(offset);
        }
        units += character.len_utf16() as u32;
        if units > wanted {
            return None;
        }
    }
    (units == wanted).then_some(text.len())
}

fn append_utf16(current: &mut String, from: u32, addition: &str) -> bool {
    let have = current.encode_utf16().count() as u32;
    if have < from || utf16_boundary(current, from).is_none() {
        return false;
    }
    let added = addition.encode_utf16().count() as u32;
    if have >= from.saturating_add(added) {
        return true;
    }
    let Some(boundary) = utf16_boundary(addition, have - from) else {
        return false;
    };
    current.push_str(&addition[boundary..]);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(code: KeyCode) -> KeyEvent {
        KeyEvent::new(code, KeyModifiers::NONE)
    }

    #[test]
    fn unicode_editor_moves_and_deletes_whole_graphemes() {
        let mut draft = Draft::default();
        draft.insert("a👨‍👩‍👧‍👦e\u{301}中");
        draft.left();
        draft.backspace();
        assert_eq!(draft.text, "a👨‍👩‍👧‍👦中");
        draft.backspace();
        assert_eq!(draft.text, "a中");
        draft.delete();
        assert_eq!(draft.text, "a");
    }

    #[test]
    fn paste_keeps_multiline_text_and_never_dispatches_commands() {
        let mut app = App::new("project".into());
        app.paste("/quit\nhello\u{1b}[31m");
        assert_eq!(app.draft.text, "/quit\nhello[31m");
        assert!(!app.should_quit);
        assert!(!app.submitting);
    }

    #[test]
    fn permission_has_no_default_allow_and_resets_for_new_request() {
        let mut app = App::new("project".into());
        app.selected = Some("task".into());
        let permission = |id| AgentEntry::Permission {
            id,
            title: "Run command".into(),
            command: Some("cargo test".into()),
            options: vec![AgentPermissionOption {
                id: "yes".into(),
                name: "Allow once".into(),
                kind: "allow_once".into(),
            }],
            questions: Vec::new(),
            form: None,
            chosen: None,
        };
        app.apply(RuntimeEvent::Entries { task: "task".into(), entries: vec![permission(1)] });
        assert!(app.handle_key(key(KeyCode::Enter)).is_empty());
        app.handle_key(key(KeyCode::Down));
        app.apply(RuntimeEvent::Entries { task: "task".into(), entries: vec![permission(2)] });
        assert!(app.handle_key(key(KeyCode::Enter)).is_empty());
        app.handle_key(key(KeyCode::Down));
        assert!(
            matches!(app.handle_key(key(KeyCode::Enter)).as_slice(), [RuntimeCommand::Respond { permission: 2, option: Some(option), .. }] if option == "yes")
        );
        assert!(app.handle_key(key(KeyCode::Enter)).is_empty());
    }

    #[test]
    fn failed_submit_preserves_draft_success_clears_only_matching_text() {
        let mut app = App::new("project".into());
        app.draft.replace("do work");
        // Without catalog discovery yet, Enter triggers Discover and keeps the draft.
        assert_eq!(app.handle_key(key(KeyCode::Enter)).len(), 1);
        assert_eq!(app.draft.text, "do work");
        app.apply(RuntimeEvent::Catalog(ready_local_catalog()));
        // Once ready, Enter clears the composer optimistically in 0ms; rejection restores it!
        assert_eq!(app.handle_key(key(KeyCode::Enter)).len(), 1);
        assert!(app.draft.text.is_empty());
        app.apply(RuntimeEvent::LocalRejected("agent not installed".into()));
        assert_eq!(app.draft.text, "do work");
        app.handle_key(key(KeyCode::Enter));
        assert!(app.draft.text.is_empty());
        app.paste("typed while starting");
        app.apply(RuntimeEvent::Submitted { task: "one".into(), text: "do work".into() });
        assert_eq!(app.draft.text, "typed while starting");
    }

    #[test]
    fn failed_discovery_keeps_error_draft_and_composer_idle() {
        let mut app = App::new("project".into());
        app.draft.replace("keep this draft");
        app.apply(RuntimeEvent::Catalog(AgentModelCatalog {
            provider: "codex".into(),
            config: Vec::new(),
            thought_levels: Default::default(),
            refreshing: false,
            refreshed_at_ms: None,
            retry_at_ms: None,
            error: Some("Codex executable was not found on PATH".into()),
        }));
        assert!(app.handle_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE)).is_empty());
        assert!(app.notice.contains("not found on PATH"));
        assert!(!app.submitting);
        assert_eq!(app.draft.text, "keep this draft");
        assert!(
            matches!(app.handle_key(KeyEvent::new(KeyCode::Char('r'), KeyModifiers::CONTROL)).as_slice(), [RuntimeCommand::Retry(provider)] if provider == "codex")
        );
        assert_eq!(app.draft.text, "keep this draft");
    }

    #[test]
    fn route_changes_keep_separate_drafts_and_never_send_nonlocal_text_locally() {
        let mut app = App::new("project".into());
        app.draft.replace("local text");
        assert!(matches!(app.switch_route(Route::LocalCrew).as_slice(), [RuntimeCommand::Crew(CrewCommand::Discover)]));
        app.apply(RuntimeEvent::Crew(CrewView::default()));
        assert!(app.draft.text.is_empty());
        app.draft.replace("crew text");
        assert!(app.handle_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE)).is_empty());
        assert_eq!(app.draft.text, "crew text");
        app.switch_route(Route::ThisComputer);
        assert_eq!(app.draft.text, "local text");
        app.switch_route(Route::LocalCrew);
        assert_eq!(app.draft.text, "crew text");
    }

    #[test]
    fn slash_commands_follow_the_destination() {
        let mut app = App::new("project".into());
        app.draft.replace("/");
        assert!(app.completions().iter().any(|(name, _)| name == "workflow"));
        assert!(!app.completions().iter().any(|(name, _)| name == "connect"));
        app.route = Route::LocalCrew;
        assert!(!app.completions().iter().any(|(name, _)| name == "model"));
        assert!(app.completions().iter().any(|(name, _)| name == "connect"));
    }

    #[test]
    fn page_up_stops_live_follow_until_page_down_returns_to_tail() {
        let mut app = App::new("/tmp".into());
        app.follow_transcript = true;
        app.scroll = 0;
        app.handle_key(KeyEvent::new(KeyCode::PageUp, KeyModifiers::NONE));
        assert!(!app.follow_transcript);
        assert_eq!(app.scroll, 10);
        app.handle_key(KeyEvent::new(KeyCode::PageDown, KeyModifiers::NONE));
        assert!(app.follow_transcript);
        assert_eq!(app.scroll, 0);
    }

    #[test]
    fn streaming_offsets_use_utf16_and_detect_invalid_boundaries() {
        let mut text = "A😀n".to_string();
        assert!(append_utf16(&mut text, 3, "new"));
        assert_eq!(text, "A😀new");
        assert!(append_utf16(&mut text, 3, "new"));
        assert!(append_utf16(&mut text, 0, "A😀"));
        assert_eq!(text, "A😀new");
        assert!(!append_utf16(&mut text, 2, "broken"));
        assert!(!append_utf16(&mut text, 100, "gap"));
        assert_eq!(text, "A😀new");
    }

    #[test]
    fn streaming_gap_requests_authoritative_history() {
        let mut app = App::new("project".into());
        let effects = app.apply(RuntimeEvent::Agent(AgentEvent::Append {
            task: "task".into(),
            subagent: None,
            index: 1,
            from: 2,
            text: "tail".into(),
        }));
        assert!(matches!(effects.as_slice(), [RuntimeCommand::RefreshEntries(task)] if task == "task"));
    }

    #[test]
    fn streaming_append_before_entry_line_arrives_updates_transcript_incrementally() {
        let mut app = App::new("project".into());
        app.selected = Some("task".into());
        app.histories.insert(
            "task".into(),
            vec![AgentEntry::User {
                text: "hi".into(),
                attachments: Vec::new(),
                images: Vec::new(),
                sent_ms: None,
                done_ms: None,
                steered: false,
            }],
        );
        let task: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"task", "title":"Test", "provider":"codex", "status":"running", "isolation":"local", "cwd":"/project",
            "createdMs":0, "updatedMs":0, "config":[], "commands":[], "queue":[]
        }))
        .unwrap();
        app.tasks.insert("task".into(), task);
        assert!(
            app.apply(RuntimeEvent::Agent(AgentEvent::Append {
                task: "task".into(),
                subagent: None,
                index: 1,
                from: 0,
                text: "Hel".into(),
            }))
            .is_empty()
        );
        assert!(matches!(app.entries().last(), Some(AgentEntry::Agent { text }) if text == "Hel"));
        assert!(
            app.apply(RuntimeEvent::Agent(AgentEvent::Append {
                task: "task".into(),
                subagent: None,
                index: 1,
                from: 3,
                text: "lo".into(),
            }))
            .is_empty()
        );
        assert!(matches!(app.entries().last(), Some(AgentEntry::Agent { text }) if text == "Hello"));
        app.apply(RuntimeEvent::Agent(AgentEvent::Entry {
            task: "task".into(),
            subagent: None,
            index: 1,
            entry: AgentEntry::Agent { text: "Hello".into() },
        }));
        assert!(matches!(app.entries().last(), Some(AgentEntry::Agent { text }) if text == "Hello"));
    }

    #[test]
    fn draft_cap_preserves_whole_graphemes_and_reports_truncation() {
        let mut draft = Draft::default();
        draft.replace("x".repeat(MAX_DRAFT_BYTES - 1));
        draft.insert("e\u{301}");
        assert_eq!(draft.text.len(), MAX_DRAFT_BYTES - 1);
        assert!(draft.truncated);
        draft.insert("a");
        assert_eq!(draft.text.len(), MAX_DRAFT_BYTES);
        assert!(!draft.truncated);
        draft.insert("b");
        assert!(draft.truncated);
    }

    #[test]
    fn initial_event_discovers_requested_provider_without_resuming() {
        let mut app = App::new("project".into());
        app.set_initial_provider("cursor");
        let effects = app.apply(RuntimeEvent::Initial { providers: Vec::new(), tasks: Vec::new() });
        assert!(matches!(effects.as_slice(), [RuntimeCommand::Discover(provider)] if provider == "cursor"));
        assert!(app.selected.is_none());
    }

    #[test]
    fn shift_and_alt_enter_each_insert_newline() {
        for modifiers in [KeyModifiers::SHIFT, KeyModifiers::ALT] {
            let mut app = App::new("project".into());
            app.draft.replace("hello");
            assert!(app.handle_key(KeyEvent::new(KeyCode::Enter, modifiers)).is_empty());
            assert_eq!(app.draft.text, "hello\n");
        }
    }

    #[test]
    fn events_during_reload_are_replayed_without_duplicate_or_lost_text() {
        let mut app = App::new("project".into());
        app.resume("task".into());
        app.apply(RuntimeEvent::Agent(AgentEvent::Append {
            task: "task".into(),
            subagent: None,
            index: 0,
            from: 1,
            text: "😀!".into(),
        }));
        app.apply(RuntimeEvent::Entries {
            task: "task".into(),
            entries: vec![AgentEntry::Agent { text: "A😀".into() }],
        });
        assert!(matches!(&app.entries()[0], AgentEntry::Agent { text } if text == "A😀!"));
        app.apply(RuntimeEvent::Agent(AgentEvent::Entry {
            task: "task".into(),
            subagent: None,
            index: 0,
            entry: AgentEntry::Agent { text: "A".into() },
        }));
        assert!(matches!(&app.entries()[0], AgentEntry::Agent { text } if text == "A😀!"));
    }

    #[test]
    fn settled_permission_is_not_reopened_by_buffered_older_event() {
        let mut app = App::new("project".into());
        app.resume("task".into());
        let permission = |chosen| AgentEntry::Permission {
            id: 1,
            title: "Run".into(),
            command: None,
            options: Vec::new(),
            questions: Vec::new(),
            form: None,
            chosen,
        };
        app.apply(RuntimeEvent::Agent(AgentEvent::Entry {
            task: "task".into(),
            subagent: None,
            index: 0,
            entry: permission(None),
        }));
        app.apply(RuntimeEvent::Entries { task: "task".into(), entries: vec![permission(Some("Cancelled".into()))] });
        assert!(app.permission.is_none());
    }

    #[test]
    fn command_completion_does_not_send_partial_slash_to_agent() {
        let mut app = App::new("project".into());
        app.draft.replace("/mod");
        assert!(app.handle_key(key(KeyCode::Enter)).is_empty());
        assert_eq!(app.draft.text, "/mode");
        assert!(!app.submitting);
    }

    fn ready_local_catalog() -> AgentModelCatalog {
        AgentModelCatalog {
            provider: "codex".into(),
            config: vec![
                serde_json::from_value(serde_json::json!({
                    "id": "mode", "name": "Permissions", "category": "mode", "current": "ask",
                    "values": [{"value": "ask", "name": "Ask"}, {"value": "auto", "name": "Auto"}], "via": "mode"
                }))
                .unwrap(),
            ],
            thought_levels: BTreeMap::new(),
            refreshing: false,
            refreshed_at_ms: Some(1.0),
            retry_at_ms: None,
            error: None,
        }
    }

    fn crew_scope(account: &str, member_id: &str) -> CrewView {
        let member = crate::crew::CrewMember {
            id: member_id.into(),
            name: member_id.into(),
            can_message: true,
            ..crate::crew::CrewMember::default()
        };
        CrewView {
            status: ide_web::crew_surface::CrewStatus { state: CrewState::Ready, account: Some(account.into()) },
            members: vec![member.clone()],
            selected: Some(member),
            ..CrewView::default()
        }
    }

    #[test]
    fn late_catalog_updates_preserve_local_choices_on_other_routes() {
        let route = Route::LocalCrew;
        let mut app = App::new("project".into());
        app.apply(RuntimeEvent::Catalog(ready_local_catalog()));
        app.choices.push(AgentConfigChoice { id: "mode".into(), value: "auto".into() });
        app.route = route;
        app.notice = "Keep destination notice".into();
        app.apply(RuntimeEvent::Catalog(ready_local_catalog()));
        assert_eq!(app.choices.len(), 1);
        assert_eq!(app.choices[0].value, "auto");
        assert_eq!(app.notice, "Keep destination notice");
    }

    #[test]
    fn unrelated_local_error_does_not_unlock_pending_submit_or_route_switch() {
        let mut app = App::new("project".into());
        app.apply(RuntimeEvent::Catalog(ready_local_catalog()));
        app.draft.replace("keep this local draft");
        assert!(matches!(app.handle_key(key(KeyCode::Enter)).as_slice(), [RuntimeCommand::Submit { .. }]));
        assert!(app.draft.text.is_empty());
        assert_eq!(app.pending_submit.as_ref().map(|(_, p)| p.as_str()), Some("keep this local draft"));
        app.apply(RuntimeEvent::Error("A separate discovery failed".into()));
        assert!(app.submitting);
        assert!(app.busy());
        assert!(app.switch_route(Route::LocalCrew).is_empty());
        assert_eq!(app.route, Route::ThisComputer);
        assert_eq!(app.pending_submit.as_ref().map(|(_, p)| p.as_str()), Some("keep this local draft"));
        app.apply(RuntimeEvent::LocalRejected("This submission was rejected".into()));
        assert!(!app.submitting);
        assert!(!app.busy());
        assert_eq!(app.draft.text, "keep this local draft");
    }

    #[test]
    fn late_local_acknowledgement_cannot_clear_another_routes_matching_draft() {
        let route = Route::LocalCrew;
        let mut app = App::new("project".into());
        app.route = route;
        app.draft.replace("same text");
        app.notice = "Current route status".into();
        let effects = app.apply(RuntimeEvent::Submitted { task: "local-task".into(), text: "same text".into() });
        assert!(effects.is_empty());
        assert_eq!(app.draft.text, "same text");
        assert_eq!(app.notice, "Current route status");
        assert_eq!(app.route, route);
    }

    #[test]
    fn cancelling_pending_local_create_cancels_its_eventual_task_and_keeps_draft() {
        let mut app = App::new("project".into());
        app.apply(RuntimeEvent::Catalog(ready_local_catalog()));
        app.draft.replace("inspect project");
        assert!(matches!(app.handle_key(key(KeyCode::Enter)).as_slice(), [RuntimeCommand::Submit { task: None, .. }]));
        let cancel = app.handle_key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL));
        assert!(cancel.is_empty());
        assert!(app.cancel_on_submitted);
        assert!(app.submitting);
        assert!(!app.should_quit);
        app.apply(RuntimeEvent::Error("Unrelated settings warning".into()));
        assert!(app.cancel_on_submitted);
        let effects =
            app.apply(RuntimeEvent::Submitted { task: "created-task".into(), text: "inspect project".into() });
        assert!(matches!(effects.as_slice(), [RuntimeCommand::Cancel(task)] if task == "created-task"));
        assert_eq!(app.draft.text, "inspect project");
        assert_eq!(app.selected.as_deref(), Some("created-task"));
        assert!(!app.cancel_on_submitted);
        assert!(!app.submitting);
    }

    #[test]
    fn rejected_cancelled_create_does_not_cancel_a_future_submission() {
        let mut app = App::new("project".into());
        app.apply(RuntimeEvent::Catalog(ready_local_catalog()));
        app.draft.replace("inspect project");
        app.handle_key(key(KeyCode::Enter));
        app.handle_key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL));
        app.apply(RuntimeEvent::LocalRejected("Create failed".into()));
        assert!(!app.cancel_on_submitted);
        assert_eq!(app.draft.text, "inspect project");
        app.handle_key(key(KeyCode::Enter));
        let effects = app.apply(RuntimeEvent::Submitted { task: "next-task".into(), text: "inspect project".into() });
        assert!(effects.is_empty());
        assert!(app.draft.text.is_empty());
    }

    #[test]
    fn crew_drafts_follow_verified_account_and_member_without_crossing_destinations() {
        let mut app = App::new("project".into());
        app.route = Route::LocalCrew;
        app.apply(RuntimeEvent::Crew(crew_scope("account-a", "member-a")));
        app.draft.replace("private draft for member A");
        app.apply(RuntimeEvent::Crew(crew_scope("account-a", "member-b")));
        assert!(app.draft.text.is_empty());
        app.draft.replace("draft for member B");
        app.apply(RuntimeEvent::Crew(crew_scope("account-b", "member-b")));
        assert!(app.draft.text.is_empty());
        app.draft.replace("other account draft");
        app.apply(RuntimeEvent::Crew(crew_scope("account-a", "member-b")));
        assert_eq!(app.draft.text, "draft for member B");
        app.apply(RuntimeEvent::Crew(crew_scope("account-a", "member-a")));
        assert_eq!(app.draft.text, "private draft for member A");
        assert!(
            app.switch_route(Route::ThisComputer)
                .iter()
                .all(|effect| !matches!(effect, RuntimeCommand::Crew(CrewCommand::Submit { .. })))
        );
        app.draft.replace("local-only draft");
        app.apply(RuntimeEvent::Crew(crew_scope("account-a", "member-b")));
        assert_eq!(app.draft.text, "local-only draft");
        app.switch_route(Route::LocalCrew);
        assert_eq!(app.draft.text, "draft for member B");
    }

    #[test]
    fn stopping_service_observation_during_send_keeps_admission_locked_until_receipt() {
        let mut app = App::new("project".into());
        app.route = Route::LocalCrew;
        let crew = crew_scope("account-a", "member-a");
        app.apply(RuntimeEvent::Crew(crew.clone()));
        app.crew_busy = true;
        app.crew_observe = true;
        app.draft.replace("crew message");
        app.handle_key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL));
        assert!(app.crew_busy);
        assert!(!app.crew_observe);
        assert!(app.switch_route(Route::ThisComputer).is_empty());
        app.apply(RuntimeEvent::CrewSubmitted { view: crew, text: "crew message".into() });
        assert!(!app.crew_busy);
        assert!(!app.crew_observe);
        assert!(app.draft.text.is_empty());
    }
    #[test]
    fn phase_indicator_tracks_streaming_and_stops_without_invalidating_transcript() {
        let mut app = App::new("project".into());
        assert_eq!(app.activity(), Some(("Discovering".into(), true)));
        app.catalogs.insert("codex".into(), ready_local_catalog());
        assert!(app.activity().is_none());
        app.submitting = true;
        assert_eq!(app.activity(), Some(("Starting agent".into(), true)));
        app.submitting = false;
        let task: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"task", "title":"Test", "provider":"codex", "status":"running", "isolation":"local", "cwd":"/project",
            "createdMs":0, "updatedMs":0, "config":[], "commands":[], "queue":[]
        }))
        .unwrap();
        app.selected = Some("task".into());
        app.tasks.insert("task".into(), task);
        app.histories.insert("task".into(), vec![AgentEntry::Thought { text: "Inspecting".into(), started_ms: None }]);
        assert_eq!(app.activity(), Some(("Thinking".into(), true)));
        app.histories.get_mut("task").unwrap().push(AgentEntry::Agent { text: "Answer".into() });
        let now = std::time::Instant::now();
        let revision = app.transcript_revision;
        assert!(app.tick_activity(now));
        let first = app.activity_indicator().unwrap();
        assert!(first.contains("Streaming · 0s"));
        assert!(app.tick_activity(now + std::time::Duration::from_secs(1)));
        assert!(app.activity_indicator().unwrap().contains("Streaming · 1s"));
        assert_ne!(app.activity_indicator().unwrap(), first);
        assert_eq!(app.transcript_revision, revision);
        app.tasks.get_mut("task").unwrap().status = AgentStatus::NeedsInput;
        assert!(app.tick_activity(now + std::time::Duration::from_secs(2)));
        assert_eq!(app.activity_indicator().as_deref(), Some("◇ Awaiting approval"));
        assert!(!app.tick_activity(now + std::time::Duration::from_secs(3)));
        app.tasks.get_mut("task").unwrap().status = AgentStatus::Ready;
        assert!(app.tick_activity(now + std::time::Duration::from_secs(4)));
        assert!(app.activity_indicator().is_none());
        assert!(!app.tick_activity(now + std::time::Duration::from_secs(5)));
    }

    #[test]
    fn service_indicators_are_explicit_and_stop_when_observation_stops() {
        let mut app = App::new("project".into());
        app.route = Route::LocalCrew;
        app.crew_view.status.state = CrewState::SigningIn;
        app.crew_observe = true;
        assert_eq!(app.activity(), Some(("Signing in".into(), true)));
        app.cancel();
        assert!(app.activity().is_none());
    }
    #[test]
    fn early_sessions_picker_refreshes_on_initial_without_running_or_losing_search() {
        let mut app = App::new("project".into());
        app.draft.replace("/sessions");
        assert!(app.handle_key(key(KeyCode::Enter)).is_empty());
        assert!(app.picker.as_ref().unwrap().items.is_empty());
        app.handle_key(key(KeyCode::Char('r')));
        app.handle_key(key(KeyCode::Char('e')));
        let task: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"restored", "title":"Recovered chat", "provider":"codex", "status":"ready", "isolation":"local", "cwd":"/project",
            "createdMs":0, "updatedMs":0, "config":[], "commands":[], "queue":[]
        })).unwrap();
        let effects = app.apply(RuntimeEvent::Initial { providers: Vec::new(), tasks: vec![task.clone()] });
        assert!(effects.iter().all(|effect| matches!(effect, RuntimeCommand::Discover(_))));
        let picker = app.picker.as_ref().unwrap();
        assert_eq!(picker.filter, "re");
        assert_eq!(picker.visible().len(), 1);
        assert!(matches!(&picker.visible()[picker.selected].action, PickerAction::Session(id) if id == "restored"));
        let mut newer = task.clone();
        newer.id = "newer".into();
        newer.updated_ms = 2.;
        app.apply(RuntimeEvent::Initial { providers: Vec::new(), tasks: vec![task.clone(), newer] });
        let picker = app.picker.as_ref().unwrap();
        assert!(matches!(&picker.visible()[picker.selected].action, PickerAction::Session(id) if id == "restored"));
        app.handle_key(key(KeyCode::Esc));
        app.open_routes();
        let title = app.picker.as_ref().unwrap().title.clone();
        app.apply(RuntimeEvent::Initial { providers: Vec::new(), tasks: vec![task] });
        assert_eq!(app.picker.as_ref().unwrap().title, title);
        assert!(app.picker.as_ref().unwrap().items.iter().all(|item| matches!(item.action, PickerAction::Route(_))));
    }
    #[test]
    fn early_agent_picker_refreshes_initial_and_availability_without_losing_filter() {
        let mut app = App::new("project".into());
        app.open_providers();
        app.handle_key(key(KeyCode::Char('c')));
        let mut provider: AgentProvider = serde_json::from_value(serde_json::json!({
            "id":"codex", "name":"Codex", "command":"codex", "program":"codex", "args":[], "defaultArgs":[],
            "commandOverridden":false, "commandEditable":true, "installed":false, "env":{}, "config":[], "commands":[], "source":{"kind":"builtin"}
        })).unwrap();
        app.apply(RuntimeEvent::Initial { providers: vec![provider.clone()], tasks: Vec::new() });
        assert_eq!(app.picker.as_ref().unwrap().filter, "c");
        assert_eq!(app.picker.as_ref().unwrap().visible().len(), 1);
        assert!(app.picker.as_ref().unwrap().visible()[0].detail.contains("Not installed"));
        provider.installed = true;
        app.apply(RuntimeEvent::Providers(vec![provider]));
        assert_eq!(app.picker.as_ref().unwrap().visible()[0].detail, Route::ThisComputer.label());
        assert!(!app.submitting);
    }

    #[test]
    fn startup_continue_and_parallel_multi_harness_switching_work() {
        let mut app = App::new("project".into());
        app.startup_session = Some(StartupSession::Latest);
        let codex_task: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"session-7f2a", "title":"Audit auth middleware", "provider":"codex", "status":"running",
            "isolation":"local", "cwd":"/project", "createdMs":1000, "updatedMs":5000,
            "config":[{"id":"model","name":"Model","category":"model","current":"gpt-5","values":[{"value":"gpt-5","name":"GPT-5"}],"via":"model"}],
            "commands":[], "queue":[]
        }))
        .unwrap();
        let cursor_task: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"session-9b10", "title":"Fix Ratatui scrollbar", "provider":"cursor", "status":"ready",
            "isolation":"local", "cwd":"/project", "createdMs":2000, "updatedMs":9000,
            "config":[], "commands":[], "queue":[]
        }))
        .unwrap();
        let effects = app.apply(RuntimeEvent::Initial {
            providers: Vec::new(),
            tasks: vec![codex_task.clone(), cursor_task.clone()],
        });
        assert_eq!(app.selected.as_deref(), Some("session-9b10"));
        assert_eq!(app.provider, "cursor");
        assert_eq!(app.background_active_count(), 1);
        assert!(effects.iter().any(|cmd| matches!(cmd, RuntimeCommand::Resume(id) if id == "session-9b10")));

        // Open multi-harness session picker via Ctrl+S while session-7f2a is running in background.
        assert!(app.handle_key(KeyEvent::new(KeyCode::Char('s'), KeyModifiers::CONTROL)).is_empty());
        let picker = app.picker.as_ref().expect("sessions picker");
        assert_eq!(picker.items.len(), 2);
        assert!(picker.items[0].detail.contains("● current"));
        assert!(picker.items[1].detail.contains("GPT-5") && picker.items[1].detail.contains("◌ running"));

        // Switch directly into the running Codex session without cancelling it.
        app.handle_key(key(KeyCode::Down));
        let switched = app.handle_key(key(KeyCode::Enter));
        assert_eq!(app.selected.as_deref(), Some("session-7f2a"));
        assert_eq!(app.provider, "codex");
        assert!(matches!(switched.as_slice(), [RuntimeCommand::Resume(id)] if id == "session-7f2a"));

        // Start a brand-new conversation via Ctrl+N while session-7f2a continues running in background.
        let started_new = app.handle_key(KeyEvent::new(KeyCode::Char('n'), KeyModifiers::CONTROL));
        assert!(app.selected.is_none());
        assert_eq!(app.background_active_count(), 1);
        assert!(app.notice.contains("keeps running in background"));
        assert!(matches!(started_new.as_slice(), [RuntimeCommand::Discover(_)]));

        // /continue <query> jumps back by ID prefix or title.
        app.draft.replace("/continue 7f2a");
        let resumed = app.handle_key(key(KeyCode::Enter));
        assert_eq!(app.selected.as_deref(), Some("session-7f2a"));
        assert!(matches!(resumed.as_slice(), [RuntimeCommand::Resume(id)] if id == "session-7f2a"));
    }

    #[test]
    fn mid_turn_queue_unqueue_context_tokens_fork_rewind_import_handoff_and_palette_work() {
        let mut app = App::new("project".into());
        app.git_branch = Some("feat/terminal".into());

        // 1. #context autocomplete + expansion
        app.draft.replace("explain #br");
        let ctx = app.context_completions();
        assert_eq!(ctx.first().map(|c| c.0), Some("branch"));
        app.handle_key(key(KeyCode::Tab));
        assert_eq!(app.draft.text, "explain #branch ");
        assert_eq!(app.draft_context_tokens(), vec!["branch"]);

        // 2. Mid-turn Enter queues follow-up instead of blocking, and /unqueue pops it back
        let running_task: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"t-run", "title":"Refactor router", "provider":"codex", "status":"running",
            "isolation":"local", "cwd":"/project", "createdMs":1000, "updatedMs":5000,
            "config":[], "commands":[],
            "capabilities":{"fork":true,"rollback":true,"steer":true,"images":false,"backgroundTasks":false},
            "queue":[{"id":"q-1","prompt":{"text":"check edge cases","files":[],"images":[]}}]
        }))
        .unwrap();
        app.tasks.insert("t-run".into(), running_task);
        app.selected = Some("t-run".into());
        let queued_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(
            queued_cmds.as_slice(),
            [RuntimeCommand::Queue { task, text, .. }]
                if task == "t-run" && text == "explain #branch"
        ));
        assert!(app.draft.text.is_empty());

        // Async context expansion helper resolves #branch cleanly off the UI thread
        let expanded = expand_text_with_workspace_context(std::path::Path::new("."), "explain #branch", &["branch"]);
        assert!(expanded.contains("<workspace_context kind=\"branch\">"));

        app.draft.replace("/unqueue");
        let unq = app.handle_key(key(KeyCode::Enter));
        assert!(
            matches!(unq.as_slice(), [RuntimeCommand::Unqueue { task, queued }] if task == "t-run" && queued == "q-1")
        );
        app.apply(RuntimeEvent::Unqueued { restored_prompt: "check edge cases".into(), restored_images: Vec::new() });
        assert_eq!(app.draft.text, "check edge cases");

        // 3. When turn is Ready, /fork and /rewind dispatch capability-checked commands
        app.tasks.get_mut("t-run").unwrap().status = AgentStatus::Ready;
        app.histories.insert(
            "t-run".into(),
            vec![
                AgentEntry::User {
                    text: "first prompt".into(),
                    attachments: Vec::new(),
                    images: Vec::new(),
                    sent_ms: None,
                    done_ms: None,
                    steered: false,
                },
                AgentEntry::Agent { text: "first answer".into() },
                AgentEntry::User {
                    text: "second prompt".into(),
                    attachments: Vec::new(),
                    images: Vec::new(),
                    sent_ms: None,
                    done_ms: None,
                    steered: false,
                },
                AgentEntry::Agent { text: "second answer".into() },
            ],
        );
        app.draft.replace("/fork");
        let fork_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(fork_cmds.as_slice(), [RuntimeCommand::Fork { task, turns: None }] if task == "t-run"));

        app.draft.replace("/rewind");
        let rw_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(
            matches!(rw_cmds.as_slice(), [RuntimeCommand::Rollback { task, turns: 1, restore_code: false }] if task == "t-run")
        );
        app.apply(RuntimeEvent::RolledBack { task: "t-run".into(), restored_prompt: Some("second prompt".into()) });
        assert_eq!(app.draft.text, "second prompt");

        // 4. Cross-harness /handoff prepares reviewed summary in composer without auto-sending
        app.draft.replace("/handoff cursor");
        let handoff_cmds = app.handle_key(key(KeyCode::Enter));
        assert_eq!(app.provider, "cursor");
        assert!(app.selected.is_none());
        assert!(app.draft.text.contains("Continuing from Codex session \"Refactor router\""));
        assert!(app.draft.text.contains("second answer"));
        assert!(matches!(handoff_cmds.as_slice(), [RuntimeCommand::Discover(p)] if p == "cursor"));

        // 5. Ctrl+K (on empty composer) opens Command Palette; /import triggers ExternalSessions discovery
        app.draft.replace("");
        assert!(app.handle_key(KeyEvent::new(KeyCode::Char('k'), KeyModifiers::CONTROL)).is_empty());
        assert!(app.picker.as_ref().is_some_and(|p| p.title.contains("Command palette")));
        app.picker.as_mut().unwrap().filter = "import".into();
        let import_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(import_cmds.as_slice(), [RuntimeCommand::DiscoverExternalSessions]));
        assert!(app.picker.as_ref().is_some_and(|p| p.title.contains("Import external CLI session")));
    }

    #[test]
    fn resilience_guards_queue_failure_symlink_mentions_and_popup_esc() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let real_file = dir.path().join("safe.rs");
        std::fs::write(&real_file, "fn main() {}\n").unwrap();
        let secret_file = outside.path().join("secret.txt");
        std::fs::write(&secret_file, "top-secret").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&secret_file, dir.path().join("escape.txt")).unwrap();

        let mut app = App::new(dir.path().display().to_string());

        // 1. Symlink & traversal @file mentions are strictly rejected
        app.draft.replace("check @safe.rs @escape.txt @../secret.txt");
        assert_eq!(app.draft_mentions(), vec!["safe.rs"]);

        // 2. Escape dismisses inline / or # popup without clearing text, and typing re-enables it
        app.draft.replace("/he");
        assert!(!app.completions().is_empty());
        app.handle_key(key(KeyCode::Esc));
        assert!(app.completions().is_empty());
        assert_eq!(app.draft.text, "/he");
        app.handle_key(key(KeyCode::Char('l')));
        assert_eq!(app.draft.text, "/hel");
        assert!(!app.completions().is_empty());

        // 3. QueueFailed restores unsent prompt without losing any new typing
        app.draft.replace("new thought");
        app.apply(RuntimeEvent::QueueFailed {
            restored_prompt: "queued follow-up".into(),
            restored_images: Vec::new(),
            error: "Turn already finished".into(),
        });
        assert_eq!(app.draft.text, "queued follow-up\nnew thought");
        assert!(app.notice.contains("Turn already finished"));
    }

    #[test]
    fn bang_shell_escape_attach_shift_tab_mode_cycle_compact_recap_find_and_sidebar_work() {
        let mut app = App::new("/project".into());
        app.catalogs.insert(
            "codex".into(),
            serde_json::from_value(serde_json::json!({
                "provider":"codex",
                "config":[
                    {
                        "id":"mode","name":"Mode","category":"mode","current":"ask",
                        "values":[
                            {"value":"ask","name":"Ask"},
                            {"value":"auto","name":"Auto"},
                            {"value":"plan","name":"Plan"}
                        ],
                        "via":"mode"
                    }
                ],
                "thoughtLevels":{},"refreshing":false,"refreshedAtMs":1.0,"retryAtMs":null,"error":null
            }))
            .unwrap(),
        );

        // 1. Shift+Tab (BackTab) cycles Ask -> Auto -> Plan -> Ask before starting a task
        assert_eq!(app.current_value(app.config_for("mode").unwrap()), Some("ask"));
        assert!(app.handle_key(key(KeyCode::BackTab)).is_empty());
        assert_eq!(app.current_value(app.config_for("mode").unwrap()), Some("auto"));
        assert!(app.notice.contains("Mode → Auto"));
        assert!(app.handle_key(key(KeyCode::BackTab)).is_empty());
        assert_eq!(app.current_value(app.config_for("mode").unwrap()), Some("plan"));
        assert!(app.handle_key(key(KeyCode::BackTab)).is_empty());
        assert_eq!(app.current_value(app.config_for("mode").unwrap()), Some("ask"));

        // 2. ! <cmd> dispatches RunShell without locking busy(), and Ctrl+C stops running shell before quitting
        app.draft.replace("! echo INLINE_OK");
        let cmds = app.handle_key(key(KeyCode::Enter));
        assert!(
            matches!(cmds.as_slice(), [RuntimeCommand::RunShell { id: 1, command }] if command == "echo INLINE_OK")
        );
        assert!(app.draft.text.is_empty());
        assert!(!app.busy(), "inline shell must not block agent submission state");
        let stop_cmds = app.handle_key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL));
        assert!(matches!(stop_cmds.as_slice(), [RuntimeCommand::CancelShell(1)]));
        assert!(!app.should_quit, "Ctrl+C during running ! shell cancels the shell instead of quitting");

        // Complete a second shell run and verify /attach injects fenced snippet into composer
        app.draft.replace("! git status -s");
        let cmds2 = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(cmds2.as_slice(), [RuntimeCommand::RunShell { id: 2, .. }]));
        app.apply(RuntimeEvent::ShellOutput {
            id: 2,
            command: "git status -s".into(),
            output: " M src/app.rs\n".into(),
            exit_code: Some(0),
            duration_ms: 18,
            timed_out: false,
        });
        app.draft.replace("/attach");
        assert!(app.handle_key(key(KeyCode::Enter)).is_empty());
        assert!(app.draft.text.contains("```sh\n$ git status -s\n M src/app.rs\n```"));
        app.draft.replace("");

        // 3. Seed two local tasks + one Crew member; verify /compact recap, /find interactive bar, and Alt+1..9 sidebar jump
        let t1: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"t-1", "title":"Optimize parser", "provider":"codex", "status":"ready",
            "isolation":"local", "cwd":"/project", "createdMs":1000, "updatedMs":9000,
            "config":[{"id":"mode","name":"Mode","category":"mode","current":"ask","values":[{"value":"ask","name":"Ask"},{"value":"auto","name":"Auto"}],"via":"mode"}],
            "commands":[],
            "capabilities":{"fork":false,"rollback":false,"steer":false,"images":false,"backgroundTasks":false},
            "queue":[]
        }))
        .unwrap();
        let t2: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"t-2", "title":"Audit auth", "provider":"cursor", "status":"ready",
            "isolation":"local", "cwd":"/project", "createdMs":1000, "updatedMs":5000,
            "config":[], "commands":[],
            "capabilities":{"fork":false,"rollback":false,"steer":false,"images":false,"backgroundTasks":false},
            "queue":[]
        }))
        .unwrap();
        app.tasks.insert("t-1".into(), t1);
        app.tasks.insert("t-2".into(), t2);
        app.selected = Some("t-1".into());
        app.histories.insert(
            "t-1".into(),
            vec![
                AgentEntry::User {
                    text: "Make parser zero-copy".into(),
                    attachments: Vec::new(),
                    images: Vec::new(),
                    sent_ms: Some(1000.0),
                    done_ms: Some(3400.0),
                    steered: false,
                },
                AgentEntry::Agent { text: "Parser now slices borrowed spans.".into() },
            ],
        );

        // Shift+Tab on an active task dispatches SetConfig
        let set_cfg = app.handle_key(key(KeyCode::BackTab));
        assert!(matches!(
            set_cfg.as_slice(),
            [RuntimeCommand::SetConfig { task, option, value }]
                if task == "t-1" && option == "mode" && value == "auto"
        ));

        // /compact builds deterministic recap and /compact clear dismisses it
        app.draft.replace("/compact");
        app.handle_key(key(KeyCode::Enter));
        let recap = app.session_recap.as_deref().expect("recap created");
        assert!(recap.contains("Make parser zero-copy") && recap.contains("Parser now slices borrowed spans."));
        app.draft.replace("/compact clear");
        app.handle_key(key(KeyCode::Enter));
        assert!(app.session_recap.is_none());

        // Ctrl+F opens interactive find, typing updates find_query without polluting draft, Enter keeps highlight, Esc clears
        app.handle_key(KeyEvent::new(KeyCode::Char('f'), KeyModifiers::CONTROL));
        assert!(app.find_editing);
        for c in ['z', 'e', 'r', 'o'] {
            app.handle_key(key(KeyCode::Char(c)));
        }
        assert_eq!(app.find_query.as_deref(), Some("zero"));
        assert!(app.draft.text.is_empty());
        app.handle_key(key(KeyCode::Enter));
        assert!(!app.find_editing);
        assert_eq!(app.find_query.as_deref(), Some("zero"));
        app.handle_key(key(KeyCode::Esc));
        assert!(app.find_query.is_none());

        // Alt+2 jumps to second sidebar slot ("Audit auth")
        let targets = app.sidebar_targets();
        assert_eq!(targets.len(), 2);
        assert_eq!(targets[0].title, "Optimize parser");
        assert_eq!(targets[1].title, "Audit auth");
        let jump_cmds = app.handle_key(KeyEvent::new(KeyCode::Char('2'), KeyModifiers::ALT));
        assert!(matches!(jump_cmds.as_slice(), [RuntimeCommand::Resume(id)] if id == "t-2"));
        assert_eq!(app.selected.as_deref(), Some("t-2"));
    }

    #[test]
    fn external_editor_and_image_attachments_handle_validation_caps_and_rollback_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let png_bytes: [u8; 69] = [
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00,
            0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xDE, 0x00, 0x00, 0x00,
            0x0C, 0x49, 0x44, 0x41, 0x54, 0x08, 0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18,
            0xDD, 0x8D, 0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
        ];
        std::fs::write(dir.path().join("mock.png"), png_bytes).unwrap();
        std::fs::write(dir.path().join("fake.png"), b"not an image").unwrap();
        std::fs::write(outside.path().join("secret.png"), png_bytes).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path().join("secret.png"), dir.path().join("escape.png")).unwrap();

        let mut app = App::new(dir.path().display().to_string());
        app.route = Route::ThisComputer;
        app.catalogs.insert(
            "codex".into(),
            serde_json::from_value(serde_json::json!({
                "provider":"codex",
                "config":[
                    {
                        "id":"mode","name":"Mode","category":"mode","current":"ask",
                        "values":[{"value":"ask","name":"Ask"}],
                        "via":"mode"
                    }
                ],
                "thoughtLevels":{},"refreshing":false,"refreshedAtMs":1.0,"retryAtMs":null,"error":null
            }))
            .unwrap(),
        );

        // 1. Ctrl+X and /edit request external editor launch without sending a prompt
        assert!(app.handle_key(KeyEvent::new(KeyCode::Char('x'), KeyModifiers::CONTROL)).is_empty());
        assert!(app.request_external_editor);
        app.request_external_editor = false;
        app.draft.replace("/edit");
        assert!(app.handle_key(key(KeyCode::Enter)).is_empty());
        assert!(app.request_external_editor);
        assert!(app.draft.text.is_empty());
        app.request_external_editor = false;

        // 2. Non-local route (`LocalCrew`) also supports Ctrl+V and `/image` seamlessly!
        app.route = Route::LocalCrew;
        assert!(matches!(
            app.handle_key(KeyEvent::new(KeyCode::Char('v'), KeyModifiers::CONTROL)).as_slice(),
            [RuntimeCommand::PasteClipboardImage]
        ));
        assert!(app.route_commands().iter().any(|c| c.0 == "image"));
        app.route = Route::ThisComputer;
        assert!(app.route_commands().iter().any(|c| c.0 == "image"));

        // 3. Invalid magic bytes and workspace symlink escape are rejected
        app.draft.replace("/image fake.png");
        app.handle_key(key(KeyCode::Enter));
        assert!(app.draft_images.is_empty());
        assert!(app.notice.contains("Unsupported image format"), "notice: {}", app.notice);

        #[cfg(unix)]
        {
            app.draft.replace("/image escape.png");
            app.handle_key(key(KeyCode::Enter));
            assert!(app.draft_images.is_empty());
            assert!(app.notice.contains("Refusing symlinked image path"), "notice: {}", app.notice);
        }

        // 4. Valid workspace PNG attaches up to 6 max, and /image clear resets
        for _ in 0..7 {
            app.draft.replace("/image mock.png");
            app.handle_key(key(KeyCode::Enter));
        }
        assert_eq!(app.draft_images.len(), 6);
        assert!(app.notice.contains("Up to 6 images"));
        app.draft.replace("/image clear");
        app.handle_key(key(KeyCode::Enter));
        assert!(app.draft_images.is_empty());

        // 5. Ctrl+V dispatches PasteClipboardImage, attaches image, submits image-only prompt, and rolls back on LocalRejected
        let cmds = app.handle_key(KeyEvent::new(KeyCode::Char('v'), KeyModifiers::CONTROL));
        assert!(matches!(cmds.as_slice(), [RuntimeCommand::PasteClipboardImage]));
        let img = crate::runtime::encode_image_bytes(&png_bytes, Some("clip.png".into())).unwrap();
        app.apply(RuntimeEvent::ClipboardImage(Ok(img.clone())));
        assert_eq!(app.draft_images.len(), 1);
        assert!(app.draft.text.is_empty());

        let submit_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(
            submit_cmds.as_slice(),
            [RuntimeCommand::Submit { text, images, .. }] if text.is_empty() && images.len() == 1
        ));
        assert!(app.draft_images.is_empty());

        // Rollback on LocalRejected restores image without loss!
        app.apply(RuntimeEvent::LocalRejected("This agent can't read images.".into()));
        assert_eq!(app.draft_images.len(), 1);
        assert_eq!(app.draft_images[0].name.as_deref(), Some("clip.png"));

        // Rollback on Unqueued and QueueFailed also restores images cleanly
        app.draft_images.clear();
        app.apply(RuntimeEvent::Unqueued { restored_prompt: "fix layout".into(), restored_images: vec![img.clone()] });
        assert_eq!(app.draft.text, "fix layout");
        assert_eq!(app.draft_images.len(), 1);

        app.draft_images.clear();
        app.draft.replace("");
        app.apply(RuntimeEvent::QueueFailed {
            restored_prompt: "retry screenshot".into(),
            restored_images: vec![img],
            error: "Turn ended".into(),
        });
        assert_eq!(app.draft.text, "retry screenshot");
        assert_eq!(app.draft_images.len(), 1);
    }

    #[test]
    fn cursor_strip_glyphs_shift_tab_sidebar_focus_mouse_clicks_and_links_work() {
        let dir = tempfile::tempdir().unwrap();
        let src_dir = dir.path().join("src");
        std::fs::create_dir_all(&src_dir).unwrap();
        std::fs::write(src_dir.join("main.rs"), "fn main() {}\n").unwrap();

        let mut app = App::new(dir.path().display().to_string());
        app.route = Route::ThisComputer;
        app.provider = "cursor".into();
        app.catalogs.insert(
            "cursor".into(),
            serde_json::from_value(serde_json::json!({
                "provider":"cursor",
                "config":[
                    {
                        "id":"openidea.cursor.approval","name":"Permissions","category":"approval","current":"ask",
                        "values":[
                            {"value":"ask","name":"Ask for approval"},
                            {"value":"bypass","name":"Bypass approvals"}
                        ],
                        "via":"option"
                    },
                    {
                        "id":"mode","name":"Mode","category":"mode","current":"agent",
                        "values":[
                            {"value":"agent","name":"Agent"},
                            {"value":"plan","name":"Plan"},
                            {"value":"ask","name":"Ask"}
                        ],
                        "via":"mode"
                    },
                    {
                        "id":"model","name":"Model","category":"model","current":"grok-4-7",
                        "values":[
                            {"value":"auto","name":"Auto"},
                            {"value":"grok-4-7","name":"Grok  4.7"}
                        ],
                        "via":"model"
                    },
                    {
                        "id":"effort","name":"Reasoning","category":"thought_level","current":"high",
                        "values":[
                            {"value":"low","name":"Low"},
                            {"value":"high","name":"High"}
                        ],
                        "via":"option"
                    }
                ],
                "thoughtLevels":{},"refreshing":false,"refreshedAtMs":1.0,"retryAtMs":null,"error":null
            }))
            .unwrap(),
        );

        // 1. Strip glyphs clearly distinguish approval, model, reasoning, and execution mode
        assert_eq!(app.strip_option_label("mode", app.config_for("mode").unwrap()), "⛨ Ask for approval");
        assert_eq!(app.strip_option_label("model", app.config_for("model").unwrap()), "✦ Grok 4.7");
        assert_eq!(app.strip_option_label("reasoning", app.config_for("reasoning").unwrap()), "◕ High");
        assert_eq!(app.strip_option_label("workflow", app.config_for("workflow").unwrap()), "▸ Agent");

        // 2. Shift+Tab on Cursor cycles execution Mode (Agent -> Plan -> Ask), NEVER toggling Bypass approvals!
        app.handle_key(KeyEvent::new(KeyCode::BackTab, KeyModifiers::SHIFT));
        assert_eq!(app.strip_option_label("workflow", app.config_for("workflow").unwrap()), "☰ Plan");
        assert_eq!(app.strip_option_label("mode", app.config_for("mode").unwrap()), "⛨ Ask for approval");
        app.handle_key(KeyEvent::new(KeyCode::BackTab, KeyModifiers::SHIFT));
        assert_eq!(app.strip_option_label("workflow", app.config_for("workflow").unwrap()), "◎ Ask");

        // 3. Alt+M opens the Model picker pre-selected on current index 1 ("Grok 4.7") instead of 0
        app.handle_key(KeyEvent::new(KeyCode::Char('m'), KeyModifiers::ALT));
        let picker = app.picker.as_ref().expect("model picker opened");
        assert_eq!(picker.selected, 1);
        assert!(picker.items[1].label.contains("✦ Grok  4.7 · current"));
        app.picker = None;

        // 4. Populate two local sessions and verify Ctrl+B tri-state focus + Up/Down/Enter navigation
        for (id, title, updated) in [("c-1", "First Session", 10.0), ("c-2", "Second Session", 20.0)] {
            app.tasks.insert(
                id.into(),
                serde_json::from_value(serde_json::json!({
                    "id":id,"provider":"cursor","title":title,"status":"ready","isolation":"local",
                    "cwd":dir.path(),"createdMs":1.0,"updatedMs":updated,"config":[],
                    "commands":[],"capabilities":{"fork":false,"rollback":false,"steer":false,"images":false,"backgroundTasks":false},
                    "queue":[]
                }))
                .unwrap(),
            );
        }
        app.selected = Some("c-2".into());
        assert!(app.show_sidebar && !app.sidebar_focused);
        app.handle_key(KeyEvent::new(KeyCode::Char('b'), KeyModifiers::CONTROL));
        assert!(app.show_sidebar && app.sidebar_focused);
        assert_eq!(app.sidebar_selected, 0);
        app.handle_key(key(KeyCode::Down));
        assert_eq!(app.sidebar_selected, 1);
        let resume_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(!app.sidebar_focused);
        assert!(matches!(resume_cmds.as_slice(), [RuntimeCommand::Resume(id)] if id == "c-1"));
        assert_eq!(app.selected.as_deref(), Some("c-1"));

        // 5. /links (Ctrl+L) extracts https:// URLs and verified workspace file:line refs without allowing outside paths
        app.histories.insert(
            "c-1".into(),
            vec![AgentEntry::Agent {
                text: "Check https://docs.example.com/guide, `src/main.rs:1`, and `/etc/passwd:1`.".into(),
            }],
        );
        app.handle_key(KeyEvent::new(KeyCode::Char('l'), KeyModifiers::CONTROL));
        let links_picker = app.picker.as_ref().expect("links picker");
        assert_eq!(links_picker.items.len(), 2);
        assert!(links_picker.items.iter().any(|i| i.label == "↗ https://docs.example.com/guide"));
        assert!(links_picker.items.iter().any(|i| i.label == "≡ src/main.rs:1"));
        assert!(!links_picker.items.iter().any(|i| i.label.contains("passwd")));
    }

    #[test]
    fn subagent_tree_drilldown_worktree_changes_fanout_mcp_skills_and_hooks_work() {
        let dir = tempfile::tempdir().unwrap();
        let skill_dir = dir.path().join(".agents/skills/audit");
        std::fs::create_dir_all(&skill_dir).unwrap();
        std::fs::write(
            skill_dir.join("SKILL.md"),
            "---\nname: audit\ndescription: Run security audit\n---\nCheck auth tokens and permissions.",
        )
        .unwrap();

        let mut app = App::new(dir.path().display().to_string());
        app.git_branch = Some("main".into());
        app.route = Route::ThisComputer;
        app.provider = "claude".into();
        app.providers = vec![
            serde_json::from_value(serde_json::json!({
                "id":"claude","name":"Claude Code","command":"claude","program":"claude","source":{"kind":"builtin"},
                "installed":true,"args":[],"defaultArgs":[],"env":{},"config":[],"commandEditable":true,"commandOverridden":false,"commands":[]
            }))
            .unwrap(),
            serde_json::from_value(serde_json::json!({
                "id":"codex","name":"Codex","command":"codex","program":"codex","source":{"kind":"builtin"},
                "installed":true,"args":[],"defaultArgs":[],"env":{},"config":[],"commandEditable":true,"commandOverridden":false,"commands":[]
            }))
            .unwrap(),
            serde_json::from_value(serde_json::json!({
                "id":"copilot","name":"GitHub Copilot","command":"copilot","program":"copilot","source":{"kind":"builtin"},
                "installed":true,"args":[],"defaultArgs":[],"env":{},"config":[],"commandEditable":true,"commandOverridden":false,"commands":[]
            }))
            .unwrap(),
        ];

        // 1. Skills discovered from .agents/skills appear in `/` completions and `/skills` picker
        app.draft.replace("/aud");
        let comps = app.completions();
        assert!(comps.iter().any(|(name, desc)| name == "audit" && desc.contains("Run security audit")));
        app.draft.replace("/skills");
        let _ = app.handle_key(key(KeyCode::Enter));
        assert!(app.picker.as_ref().unwrap().items.iter().any(|i| i.label == "/audit"));
        app.picker = None;

        // 2. Populate active worktree task + nested subagents (c1 -> c1-nested) + background task + sibling session
        app.tasks.insert(
            "t-root".into(),
            serde_json::from_value(serde_json::json!({
                "id":"t-root","provider":"claude","title":"Auth Refactor","status":"running",
                "isolation":"worktree","branch":"agent/auth-refactor","base":"main","baseCommit":"abc1234",
                "cwd":dir.path(),"createdMs":1.0,"updatedMs":20.0,"config":[],
                "commands":[],"capabilities":{"fork":true,"rollback":true,"steer":true,"images":true,"backgroundTasks":true},
                "background":[{"id":"bg-1","kind":"local_bash","description":"cargo watch","startedMs":2.0}],
                "queue":[]
            }))
            .unwrap(),
        );
        app.tasks.insert(
            "t-peer".into(),
            serde_json::from_value(serde_json::json!({
                "id":"t-peer","provider":"codex","title":"Parallel Benchmarks","status":"ready",
                "isolation":"worktree","branch":"agent/bench","cwd":dir.path(),"createdMs":1.0,"updatedMs":15.0,"config":[],
                "commands":[],"capabilities":{"fork":false,"rollback":false,"steer":false,"images":false,"backgroundTasks":false},
                "queue":[]
            }))
            .unwrap(),
        );
        app.selected = Some("t-root".into());
        app.histories.insert(
            "t-root".into(),
            vec![
                AgentEntry::User {
                    text: "Audit auth".into(),
                    attachments: vec![],
                    images: vec![],
                    sent_ms: None,
                    done_ms: None,
                    steered: false,
                },
                AgentEntry::Subagent {
                    id: "c1".into(),
                    title: Some("Explore Codebase".into()),
                    description: Some("Scan routes".into()),
                    status: AgentSubagentStatus::Running,
                    tools: 3,
                    activity: Some("Reading router.rs".into()),
                    prompt: Some("Find all auth middleware".into()),
                    reply: None,
                    error: None,
                    started_ms: 10.0,
                    ended_ms: None,
                    cancellable: true,
                },
            ],
        );
        app.subagent_histories.insert(
            ("t-root".into(), "c1".into()),
            vec![
                AgentEntry::Message { incoming: true, text: "Find all auth middleware".into() },
                AgentEntry::Subagent {
                    id: "c1-nested".into(),
                    title: Some("Verify JWT".into()),
                    description: None,
                    status: AgentSubagentStatus::Done,
                    tools: 1,
                    activity: None,
                    prompt: None,
                    reply: Some("JWT signature check ok".into()),
                    error: None,
                    started_ms: 11.0,
                    ended_ms: Some(15.0),
                    cancellable: false,
                },
            ],
        );
        app.subagent_histories.insert(
            ("t-root".into(), "c1-nested".into()),
            vec![
                AgentEntry::Message { incoming: true, text: "Inspect jwt.rs".into() },
                AgentEntry::Agent { text: "DEEP_NESTED_JWT_VERIFIED".into() },
            ],
        );

        // Live working subagents strip reports `c1`
        assert_eq!(app.working_subagents().len(), 1);

        // 3. Alt+A opens Subagent & Multi-Agent Tree with root, c1, nested c1-nested, background bg-1, and sibling t-peer
        app.handle_key(KeyEvent::new(KeyCode::Char('a'), KeyModifiers::ALT));
        let rows = app.subagent_tree_rows();
        assert_eq!(rows.len(), 5);
        assert!(rows[1].title.contains("Explore Codebase"));
        assert!(rows[2].prefix.contains("└─ ") && rows[2].title.contains("Verify JWT"));
        assert!(rows[3].title.contains("Background · local_bash"));
        assert!(rows[4].title.contains("[Codex] Parallel Benchmarks"));

        // Select `c1` (row 1) and press `x` -> cancels only that subagent
        app.handle_key(key(KeyCode::Down));
        let stop_sub = app.handle_key(key(KeyCode::Char('x')));
        assert!(
            matches!(stop_sub.as_slice(), [RuntimeCommand::CancelSubagent { task, subagent }] if task == "t-root" && subagent == "c1")
        );

        // Move down to `c1-nested` (row 2) and press Enter -> drills 2 levels deep!
        app.handle_key(key(KeyCode::Down));
        let drill_cmds = app.handle_key(key(KeyCode::Enter));
        assert_eq!(app.subagent_path, vec!["c1".to_string(), "c1-nested".to_string()]);
        assert!(
            matches!(drill_cmds.as_slice(), [RuntimeCommand::LoadSubagentEntries { subagent, .. }] if subagent == "c1-nested")
        );
        assert!(matches!(&app.entries()[1], AgentEntry::Agent { text } if text == "DEEP_NESTED_JWT_VERIFIED"));

        // Sending text while viewing a subagent is blocked read-only; Esc pops c1-nested -> c1 -> root
        app.draft.replace("accidental prompt");
        assert!(app.handle_key(key(KeyCode::Enter)).is_empty());
        assert!(app.notice.contains("read-only"));
        app.draft.replace("");
        app.handle_key(key(KeyCode::Esc));
        assert_eq!(app.subagent_path, vec!["c1".to_string()]);
        app.handle_key(key(KeyCode::Esc));
        assert!(app.subagent_path.is_empty());

        // 4. Alt+G opens Changes modal; `A` applies all worktree changes; `/checkpoint` restores code + chat
        let chg_cmds = app.handle_key(KeyEvent::new(KeyCode::Char('g'), KeyModifiers::ALT));
        assert!(matches!(chg_cmds.as_slice(), [RuntimeCommand::LoadChanges { task }] if task == "t-root"));
        app.apply(RuntimeEvent::TaskChanges {
            task: "t-root".into(),
            changes: vec![ide_agent::AgentChange {
                path: dir.path().join("auth.rs").into(),
                rel_path: "auth.rs".into(),
                kind: ide_vcs::ChangeKind::Modified,
                added: 12,
                removed: 3,
                old_path: None,
                repo: None,
            }],
            uncommitted_count: 1,
            commit_count: 0,
        });
        let apply_cmds = app.handle_key(key(KeyCode::Char('A')));
        assert!(
            matches!(apply_cmds.as_slice(), [RuntimeCommand::AcceptChanges { task, rel_paths: None }] if task == "t-root")
        );
        app.handle_key(key(KeyCode::Esc));

        // 5. `/fanout codex,copilot :: build parser` dispatches parallel isolated worktrees
        app.draft.replace("/fanout codex,copilot :: build parser");
        let fanout_cmds = app.handle_key(key(KeyCode::Enter));
        match fanout_cmds.as_slice() {
            [RuntimeCommand::SpawnParallel { specs }] => {
                assert_eq!(specs.len(), 2);
                assert_eq!(specs[0].provider, "codex");
                assert_eq!(specs[1].provider, "copilot");
                assert_eq!(specs[0].isolation, Isolation::Worktree);
            }
            other => panic!("expected SpawnParallel, got {other:?}"),
        }

        // 6. `/mcp` toggles session override & `/hooks verify` + `autofix` runs bounded auto-repair on turn completion
        app.apply(RuntimeEvent::McpServers(vec![McpServer {
            id: "workspace::playwright".into(),
            name: "playwright".into(),
            scope: McpScope::Workspace,
            transport: McpTransport::Stdio,
            enabled: true,
            command: Some("npx".into()),
            args: vec![],
            env: vec![],
            url: None,
            headers: vec![],
            agents: vec![],
            unapproved: false,
        }]));
        app.draft.replace("/mcp");
        app.handle_key(key(KeyCode::Enter));
        let mcp_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(
            mcp_cmds.as_slice(),
            [RuntimeCommand::SetMcpSessionOverride { task, name, enabled: Some(false) }]
                if task == "t-root" && name == "playwright"
        ));

        app.draft.replace("/hooks verify cargo check");
        app.handle_key(key(KeyCode::Enter));
        app.draft.replace("/hooks autofix on");
        app.handle_key(key(KeyCode::Enter));
        assert!(app.hooks.auto_fix);

        // Transitioning `t-root` from Running -> Ready triggers RunHook automatically, and failure submits auto-fix!
        let mut ready_task = app.tasks.get("t-root").unwrap().clone();
        ready_task.status = AgentStatus::Ready;
        let hook_effects = app.apply(RuntimeEvent::Agent(AgentEvent::Task { task: Box::new(ready_task) }));
        assert!(
            matches!(hook_effects.as_slice(), [RuntimeCommand::RunHook { command, auto_fix: true, .. }] if command == "cargo check")
        );

        let autofix_effects = app.apply(RuntimeEvent::HookFinished {
            task: Some("t-root".into()),
            outcome: crate::harness::HookOutcome {
                command: "cargo check".into(),
                passed: false,
                exit_code: Some(101),
                duration_ms: 42,
                output: "error[E0308]: mismatched types".into(),
            },
            auto_fix: true,
        });
        assert!(matches!(
            autofix_effects.as_slice(),
            [RuntimeCommand::Submit { task: Some(t), text, .. }]
                if t == "t-root" && text.contains("error[E0308]: mismatched types")
        ));

        // 7. Subagent streaming gap self-heals via LoadSubagentEntries, newer chunks resist stale Entry,
        //    max_auto_fix_retries caps bounded retries, and Forked/ImportedSession clear subagent_path!
        let gap_effects = app.apply(RuntimeEvent::Agent(AgentEvent::Append {
            task: "t-root".into(),
            subagent: Some("c1".into()),
            index: 99,
            from: 0,
            text: "out-of-order".into(),
        }));
        assert!(matches!(
            gap_effects.as_slice(),
            [RuntimeCommand::LoadSubagentEntries { task, subagent }] if task == "t-root" && subagent == "c1"
        ));

        // Exhaust second retry (attempt 2/2), then prove attempt 3/2 stops and yields control to human
        let _ = app.apply(RuntimeEvent::HookFinished {
            task: Some("t-root".into()),
            outcome: crate::harness::HookOutcome {
                command: "cargo check".into(),
                passed: false,
                exit_code: Some(101),
                duration_ms: 30,
                output: "still failing".into(),
            },
            auto_fix: true,
        });
        let capped = app.apply(RuntimeEvent::HookFinished {
            task: Some("t-root".into()),
            outcome: crate::harness::HookOutcome {
                command: "cargo check".into(),
                passed: false,
                exit_code: Some(101),
                duration_ms: 30,
                output: "third failure".into(),
            },
            auto_fix: true,
        });
        assert!(capped.is_empty(), "auto_fix must stop once max_auto_fix_retries (2) is reached");

        // Enter subagent view, then receive Forked -> subagent_path must reset cleanly to root
        app.subagent_path = vec!["c1".into()];
        let forked_task: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"t-fork","provider":"claude","title":"Forked Auth","status":"ready",
            "isolation":"local","cwd":dir.path(),"createdMs":1.0,"updatedMs":25.0,"config":[],
            "commands":[],"capabilities":{"fork":true,"rollback":true,"steer":true,"images":true,"backgroundTasks":true},
            "queue":[]
        }))
        .unwrap();
        app.apply(RuntimeEvent::Forked(forked_task));
        assert!(app.subagent_path.is_empty());
        assert_eq!(app.selected.as_deref(), Some("t-fork"));
    }

    #[test]
    fn onboarding_wizard_smart_drag_drop_and_finder_clipboard_paste_flow() {
        let ws = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(ws.path().join("src")).unwrap();
        std::fs::write(ws.path().join("src/main.rs"), "fn main() {}\n").unwrap();
        std::fs::write(ws.path().join("Cargo.toml"), "[package]\nname = \"demo\"\nversion = \"0.1.0\"\n").unwrap();

        let ext = tempfile::tempdir().unwrap();
        let shot = ext.path().join("Desktop Shot.png");
        std::fs::write(&shot, [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]).unwrap();
        let log_path = ext.path().join("server.log");
        std::fs::write(&log_path, "ERROR: connection reset\n").unwrap();

        let prefs_dir = tempfile::tempdir().unwrap();
        let mut app = App::new(ws.path().display().to_string());
        app.prefs_root = Some(prefs_dir.path().to_path_buf());
        app.pending_auto_onboard = true;

        // 1. Initial event on empty workspace opens OnboardingWizard automatically + dispatches RunDoctor
        let claude_prov: AgentProvider = serde_json::from_value(serde_json::json!({
            "id":"claude", "name":"Claude Code", "command":"claude", "program":"claude", "args":[], "defaultArgs":[],
            "commandOverridden":false, "commandEditable":true, "installed":true, "env":{}, "config":[], "commands":[], "source":{"kind":"builtin"}
        }))
        .unwrap();
        let init_cmds = app.apply(RuntimeEvent::Initial { providers: vec![claude_prov], tasks: vec![] });
        assert!(app.onboarding.is_some());
        assert!(init_cmds.iter().any(|c| matches!(c, RuntimeCommand::RunDoctor)));

        // Step 1 -> Step 2 -> toggle Light theme + Worktree + Seatbelt Sandbox -> Step 3
        app.handle_key(key(KeyCode::Enter));
        assert_eq!(app.onboarding.as_ref().unwrap().step, 1);
        app.handle_key(key(KeyCode::Char(' '))); // Theme -> Light
        assert_eq!(app.theme, ThemeMode::Light);
        app.handle_key(key(KeyCode::Down));
        app.handle_key(key(KeyCode::Char(' '))); // Worktree -> true
        assert_eq!(app.new_task_isolation, Isolation::Worktree);
        app.handle_key(key(KeyCode::Down));
        app.handle_key(key(KeyCode::Char(' '))); // Sandbox -> WorkspaceWrite
        assert_eq!(app.sandbox_mode, crate::workflow::SandboxMode::WorkspaceWrite);
        app.handle_key(key(KeyCode::Enter));
        assert_eq!(app.onboarding.as_ref().unwrap().step, 2);

        // 2. Dragging a PNG + workspace file + external log onto Step 3 verifies multimodal live!
        let dropped_paste =
            format!("'{}' '{}' '{}'", shot.display(), ws.path().join("src/main.rs").display(), log_path.display());
        let paste_cmds = app.paste(&dropped_paste);
        assert!(
            paste_cmds
                .iter()
                .any(|c| matches!(c, RuntimeCommand::AttachImageFromPath(p) if p.ends_with("Desktop Shot.png")))
        );
        assert!(app.draft.text.contains("@src/main.rs"));
        assert_eq!(app.draft_files.len(), 1);
        assert_eq!(app.draft_files[0].display_name, "server.log");
        assert!(app.onboarding.as_ref().unwrap().multimodal_verified);

        // 3. Pressing Enter on Step 3 finishes onboarding, writes preferences.json, and bootstraps AGENTS.md!
        app.handle_key(key(KeyCode::Enter));
        assert!(app.onboarding.is_none());
        assert!(ws.path().join("AGENTS.md").is_file());
        let saved_prefs = crate::storage::Storage::load_global_preferences(Some(prefs_dir.path().to_path_buf()));
        assert_eq!(saved_prefs.onboarded_version.as_deref(), Some(crate::version::TERMINAL_VERSION));
        assert_eq!(saved_prefs.theme.as_deref(), Some("light"));
        assert!(saved_prefs.default_worktree);
        assert_eq!(saved_prefs.default_sandbox.as_deref(), Some("workspace"));

        // 4. Empty bracketed paste (`Cmd+V` with image on clipboard) triggers PasteClipboardImage
        let empty_paste_cmds = app.paste("");
        assert!(matches!(empty_paste_cmds.as_slice(), [RuntimeCommand::PasteClipboardImage]));

        // 5. Starter Mission `/1` populates the @codebase architectural tour prompt cleanly
        app.draft.replace("/1");
        app.handle_key(key(KeyCode::Enter));
        assert!(app.draft.text.contains("@codebase"));
    }

    #[test]
    fn cli05_interactive_plan_card_and_gitlab_issue_mr_autopilot_flow() {
        let ws = tempfile::tempdir().unwrap();
        let mut app = App::new(ws.path().to_string_lossy().into_owned());
        app.apply(RuntimeEvent::Catalog(ready_local_catalog()));

        // 1. `/plan <goal>` dispatches a read-only planning turn and enters Drafting phase!
        app.draft.replace("/plan Add OAuth PKCE refresh & token rotation");
        let draft_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(draft_cmds.as_slice(), [RuntimeCommand::Submit { text, .. }] if text.contains("read-only")));
        assert!(matches!(
            app.interactive_plan.as_ref().map(|p| &p.phase),
            Some(crate::workflow::PlanPhase::Drafting { .. })
        ));

        // Simulate Submitted + assistant numbered plan + Ready transition -> auto-opens Plan Card modal!
        app.apply(RuntimeEvent::Submitted {
            task: "plan-sess-1".into(),
            text: "Create a concise, concrete implementation plan".into(),
        });
        app.apply(RuntimeEvent::Entries {
            task: "plan-sess-1".into(),
            entries: vec![AgentEntry::Agent {
                text: "1. Add PKCE verifier in `src/oauth.rs`\n2. Update legacy v1 docs\n3. Add rotation tests in `tests/oauth.rs`\n"
                    .into(),
            }],
        });
        let plan_task: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"plan-sess-1","provider":"codex","title":"PKCE Plan","status":"ready",
            "isolation":"local","cwd":ws.path(),"createdMs":1.0,"updatedMs":2.0,"config":[],
            "commands":[],"capabilities":{"fork":true,"rollback":true,"steer":true,"images":true,"backgroundTasks":true},
            "queue":[]
        }))
        .unwrap();
        let post_draft_cmds = app.apply(RuntimeEvent::Agent(AgentEvent::Task { task: Box::new(plan_task.clone()) }));
        assert!(post_draft_cmds.is_empty());
        assert!(app.show_plan_modal, "Plan Card modal must open automatically once drafting turn completes");
        assert_eq!(app.interactive_plan.as_ref().unwrap().steps.len(), 3);

        // 2. Navigate down to step #2 ("Update legacy v1 docs"), press Space to skip it, then Enter to execute!
        app.handle_key(key(KeyCode::Down));
        app.handle_key(key(KeyCode::Char(' ')));
        assert_eq!(app.interactive_plan.as_ref().unwrap().steps[1].status, crate::workflow::PlanStepStatus::Skipped);
        let step1_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(!app.show_plan_modal);
        assert!(
            matches!(step1_cmds.as_slice(), [RuntimeCommand::Submit { text, .. }] if text.contains("Execute Step 1 of 2") && text.contains("src/oauth.rs"))
        );

        // Complete step #1 -> automatically skips `[–]` step #2 and dispatches step #3!
        app.apply(RuntimeEvent::Submitted { task: "plan-sess-1".into(), text: "step 1".into() });
        let mut running = plan_task.clone();
        running.status = AgentStatus::Running;
        app.apply(RuntimeEvent::Agent(AgentEvent::Task { task: Box::new(running) }));
        let step3_cmds = app.apply(RuntimeEvent::Agent(AgentEvent::Task { task: Box::new(plan_task.clone()) }));
        assert!(
            matches!(step3_cmds.as_slice(), [RuntimeCommand::Submit { text, .. }] if text.contains("Execute Step 2 of 2") && text.contains("tests/oauth.rs"))
        );

        // Complete step #3 -> plan reaches PlanPhase::Completed!
        app.apply(RuntimeEvent::Submitted { task: "plan-sess-1".into(), text: "step 3".into() });
        let done_cmds = app.apply(RuntimeEvent::Agent(AgentEvent::Task { task: Box::new(plan_task) }));
        assert!(done_cmds.is_empty());
        assert_eq!(app.interactive_plan.as_ref().unwrap().phase, crate::workflow::PlanPhase::Completed);

        // 3. `/issue`, `/review-mr`, and `/mr` dispatch typed Forge commands cleanly!
        app.draft.replace("/issue #108");
        let issue_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(issue_cmds.as_slice(), [RuntimeCommand::FetchIssue { issue_ref, .. }] if issue_ref == "#108"));

        app.draft.replace("/review-mr !42");
        let rev_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(rev_cmds.as_slice(), [RuntimeCommand::FetchMrReview { mr_ref: Some(r), .. }] if r == "!42"));

        app.draft.replace("/mr --draft Ship PKCE rotation");
        let mr_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(
            mr_cmds.as_slice(),
            [RuntimeCommand::CreatePullRequest {
                prefer_forge: Some(crate::workflow::ForgeKind::GitLab),
                title: Some(t),
                ..
            }] if t == "--draft Ship PKCE rotation"
        ));

        // 4. `/debug`, `/themes`, 1-Enter `/co` -> `/connect`, and `saved_local_session` auto-restore!
        app.draft.replace("/debug src/main.py @src/main.py:12 total");
        let dbg_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(
            matches!(dbg_cmds.as_slice(), [RuntimeCommand::RunDebug { spec, .. }] if spec == "src/main.py @src/main.py:12 total")
        );

        app.draft.replace("/themes");
        let _ = app.handle_key(key(KeyCode::Enter));
        assert!(app.picker.as_ref().is_some_and(|p| p.title.contains("Theme")), "expected Theme picker modal");
        let _ = app.handle_key(key(KeyCode::Esc));

        app.route = Route::LocalCrew;
        app.draft.replace("/co");
        let co_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(
            matches!(co_cmds.as_slice(), [RuntimeCommand::Crew(crate::runtime::CrewCommand::Connect)]),
            "1-Enter on `/co` must immediately execute `/connect`, got: {co_cmds:?}"
        );

        let mut restored_app = App::new("/tmp/project".into());
        restored_app.theme = ThemeMode::parse("harbor-night").unwrap();
        restored_app.saved_local_session = Some("saved-sess-42".into());
        assert_eq!(restored_app.theme, ThemeMode::HarborNight);
        let s1: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"other-sess","provider":"codex","title":"Other","status":"ready",
            "isolation":"local","cwd":"/tmp/project","createdMs":100.0,"updatedMs":500.0,"config":[],"commands":[],"queue":[]
        }))
        .unwrap();
        let s2: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"saved-sess-42","provider":"codex","title":"Saved","status":"ready",
            "isolation":"local","cwd":"/tmp/project","createdMs":50.0,"updatedMs":100.0,"config":[],"commands":[],"queue":[]
        }))
        .unwrap();
        let _ = restored_app.apply(RuntimeEvent::Initial { providers: Vec::new(), tasks: vec![s1, s2] });
        assert_eq!(
            restored_app.selected.as_deref(),
            Some("saved-sess-42"),
            "saved local session must auto-restore across restarts even if older"
        );
    }

    #[test]
    fn dragged_macos_screenshot_on_crew_and_local_snaps_to_inline_image_pill_and_never_says_unknown_command() {
        use base64::Engine as _;
        let ws = tempfile::tempdir().unwrap();
        let shot_dir = tempfile::tempdir().unwrap();
        let png_bytes = base64::engine::general_purpose::STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNg+M/A8B8ABQoB/62s204AAAAASUVORK5CYII=")
            .unwrap();
        let shot_path = shot_dir.path().join("Screenshot 2026-11-22 at 09.11.56.png");
        std::fs::write(&shot_path, &png_bytes).unwrap();
        let escaped_path = shot_path.to_string_lossy().replace(' ', "\\ ");

        // 1. Reproduce Screenshot #2 on `Route::LocalCrew` (`Hal`) via raw keystroke-streamed drag-drop!
        let mut app = App::new(ws.path().to_string_lossy().into_owned());
        app.route = Route::LocalCrew;
        let hal = crate::crew::CrewMember {
            id: "crw_01hal".into(),
            name: "Hal".into(),
            handle: Some("hal".into()),
            title: Some("Builder".into()),
            team: Some("builder".into()),
            avatar_url: None,
            avatar_png_b64: None,
            can_message: true,
            archived: false,
            status: Some("active".into()),
            shift_task_id: None,
        };
        app.crew_view.status.state = CrewState::Ready;
        app.crew_view.status.account = Some("crew.member".into());
        app.crew_view.members = vec![hal.clone()];
        app.crew_view.selected = Some(hal);

        // Stream raw characters `/var/folders/.../Screenshot\ 2026-11-22\ at\ 09.11.56.png ` + `whats this`
        let mut drop_effects = Vec::new();
        for ch in format!("{escaped_path} whats this").chars() {
            drop_effects.extend(app.handle_key(key(KeyCode::Char(ch))));
        }
        assert_eq!(app.draft.text, "[Image #1] whats this");
        let canon_shot = dunce::canonicalize(&shot_path).unwrap_or_else(|_| shot_path.clone());
        assert!(
            drop_effects.iter().any(|c| matches!(c, RuntimeCommand::AttachImageFromPath(p) if p == &canon_shot)),
            "expected AttachImageFromPath on trailing space, got: {drop_effects:?}"
        );
        let loaded_img = crate::runtime::load_image_file_any_format(&shot_path).unwrap();
        app.apply(RuntimeEvent::ClipboardImage(Ok(loaded_img)));
        assert_eq!(app.draft_images.len(), 1);
        assert!(app.completions().is_empty());

        // Hit Enter on LocalCrew -> NEVER says "Unknown command", sends rich `[Image #1: ...]` to Hal!
        let crew_submit = app.handle_key(key(KeyCode::Enter));
        assert!(!app.notice.contains("Unknown command"), "unexpected notice: {}", app.notice);
        match crew_submit.as_slice() {
            [RuntimeCommand::Crew(CrewCommand::Submit { member, text, .. })] => {
                assert_eq!(member, "crw_01hal");
                assert!(
                    text.contains("[Image #1: Screenshot 2026-11-22 at 09.11.56.png · 2×2] whats this"),
                    "unexpected Crew payload: {text}"
                );
            }
            other => panic!("expected Crew Submit, got: {other:?}"),
        }

        // 2. Even a nonexistent Unix path starting with `/` (`/var/log/missing.log why failed`) NEVER triggers Unknown command!
        app.crew_busy = false;
        app.draft.replace("/var/log/missing.log why failed");
        assert!(app.completions().is_empty());
        let plain_path_submit = app.handle_key(key(KeyCode::Enter));
        assert!(!app.notice.contains("Unknown command"), "unexpected notice: {}", app.notice);
        assert!(matches!(
            plain_path_submit.as_slice(),
            [RuntimeCommand::Crew(CrewCommand::Submit { text, .. })] if text == "/var/log/missing.log why failed"
        ));

        // 3. On `Route::ThisComputer`: bracketed paste of `escaped_path` inserts `[Image #1] `, Backspace pops when empty, and Enter sends multimodal!
        let mut local_app = App::new(ws.path().to_string_lossy().into_owned());
        local_app.apply(RuntimeEvent::Catalog(ready_local_catalog()));
        let paste_cmds = local_app.paste(&escaped_path);
        assert_eq!(local_app.draft.text, "[Image #1] ");
        assert!(matches!(paste_cmds.as_slice(), [RuntimeCommand::AttachImageFromPath(_)]));
        let img = crate::runtime::load_image_file_any_format(&shot_path).unwrap();
        local_app.apply(RuntimeEvent::ClipboardImage(Ok(img)));
        for ch in "whats this".chars() {
            local_app.handle_key(key(KeyCode::Char(ch)));
        }
        assert_eq!(local_app.draft.text, "[Image #1] whats this");
        let local_submit = local_app.handle_key(key(KeyCode::Enter));
        match local_submit.as_slice() {
            [RuntimeCommand::Submit { text, images, .. }] => {
                assert_eq!(text, "[Image #1] whats this");
                assert_eq!(images.len(), 1);
            }
            other => panic!("expected local multimodal Submit, got: {other:?}"),
        }
    }

    #[test]
    fn cli06_bus_graph_locks_watch_circuit_breaker_repomap_and_cross_model_critique_flow() {
        let ws = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(ws.path().join("src")).unwrap();
        std::fs::write(ws.path().join("src/hub.rs"), "pub struct CoreHub;\n").unwrap();

        let mut app = App::new(ws.path().to_string_lossy().into_owned());
        app.apply(RuntimeEvent::Catalog(ready_local_catalog()));

        // 1. `#repomap` and `#logs` autocomplete + resolve cleanly
        app.draft.replace("inspect #repo");
        assert_eq!(app.context_completions().first().map(|c| c.0), Some("repomap"));
        let expanded = expand_text_with_workspace_context(ws.path(), "check #repomap", &["repomap"]);
        assert!(expanded.contains("src/hub.rs"), "expected PageRank RepoMap in expanded context: {expanded}");

        // 2. `/bus`, `/graph`, `/locks`, and `/watch` dispatch clean non-blocking RuntimeCommands
        app.draft.replace("/bus @frontend Updated DTO field");
        let bus_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(
            bus_cmds.as_slice(),
            [RuntimeCommand::SendPeerBus { to, body, .. }] if to == "frontend" && body == "Updated DTO field"
        ));

        app.draft.replace("/locks claim src/hub.rs");
        let lock_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(lock_cmds.as_slice(), [RuntimeCommand::ManageFileLeases { claim: Some(_), .. }]));

        app.draft.replace("/graph src/hub.rs");
        let graph_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(app.graph_modal.is_some());
        assert!(
            graph_cmds
                .iter()
                .any(|c| matches!(c, RuntimeCommand::LoadRepoGraph { focus_file: Some(f) } if f == "src/hub.rs"))
        );
        // Tab toggles Repo <-> Agents inside `/graph`, Esc closes
        app.handle_key(key(KeyCode::Tab));
        assert_eq!(app.graph_modal.as_ref().unwrap().tab, GraphModalTab::Agents);
        app.handle_key(key(KeyCode::Esc));
        assert!(app.graph_modal.is_none());

        // 3. `/watch auto` panic auto-nudge dispatches fix prompt and honors cooldown / circuit breaker!
        app.draft.replace("/watch auto");
        app.handle_key(key(KeyCode::Enter));
        assert!(app.watch_auto_nudge);
        let nudge_cmds = app.apply(RuntimeEvent::DevWatchUpdated {
            snapshot: crate::collab::DevWatchSnapshot {
                command: "cargo test".into(),
                running: true,
                pid: Some(99),
                exit_code: None,
                error_count: 1,
                updated_ms: 1_000,
                lines: vec!["thread 'main' panicked at src/hub.rs:4".into()],
            },
            latest_error: Some("thread 'main' panicked at src/hub.rs:4".into()),
        });
        assert!(
            nudge_cmds.iter().any(|c| matches!(c, RuntimeCommand::Submit { text, .. } if text.contains("@logs"))),
            "expected auto-nudge Submit with @logs, got: {nudge_cmds:?}"
        );
        // Immediate second panic within 45s cooldown must NOT spam another Submit!
        app.submitting = false;
        let throttled = app.apply(RuntimeEvent::DevWatchUpdated {
            snapshot: app.dev_watch.clone(),
            latest_error: Some("thread 'main' panicked again".into()),
        });
        assert!(throttled.is_empty(), "45s cooldown circuit breaker must block burst spam");

        // 4. `/critique` end-to-end state flow: `CritiqueStarted` -> critic turn Ready -> auto-opens `/diff` with `CritiqueReport`!
        app.draft.replace("/critique claude");
        let crit_cmds = app.handle_key(key(KeyCode::Enter));
        assert!(matches!(
            crit_cmds.as_slice(),
            [RuntimeCommand::RunCritique { requested_critic: Some(c), .. }] if c == "claude"
        ));
        app.apply(RuntimeEvent::CritiqueStarted {
            critic_task_id: "critic-99".into(),
            target_task_id: None,
            author_provider: "codex".into(),
            critic_provider: "claude".into(),
            cross_model: true,
            diff_text:
                "diff --git a/src/hub.rs b/src/hub.rs\n--- a/src/hub.rs\n+++ b/src/hub.rs\n@@ -1 +1 @@\n-old\n+new\n"
                    .into(),
        });
        app.apply(RuntimeEvent::Entries {
            task: "critic-99".into(),
            entries: vec![AgentEntry::Agent {
                text: "- [BLOCKER src/hub.rs:1] Missing visibility modifier\nVERDICT: HOLD\n".into(),
            }],
        });
        let critic_ready: AgentTask = serde_json::from_value(serde_json::json!({
            "id":"critic-99","provider":"claude","title":"Critique","status":"ready",
            "isolation":"local","cwd":ws.path(),"createdMs":1,"updatedMs":2,"config":[],"commands":[],"queue":[]
        }))
        .unwrap();
        app.apply(RuntimeEvent::Agent(AgentEvent::Task { task: Box::new(critic_ready) }));
        assert!(app.diff_viewer.is_some(), "completed critique must open /diff automatically");
        let report = app.critique_report.as_ref().expect("parsed critique report");
        assert_eq!(report.verdict, "HOLD");
        assert_eq!(report.blocker_count(), 1);
    }

    #[test]
    fn macos_option_delete_command_delete_smart_word_nav_and_undo_redo_work_across_all_inputs() {
        let mut app = App::new("project".into());

        // 1. Smart sub-path / identifier Option+Delete (`Alt+Backspace`) & Option+Fn+Delete (`Alt+Delete`)
        app.draft.replace("edit crates/ide-tui/src/ui.rs   ");
        app.handle_key(KeyEvent::new(KeyCode::Backspace, KeyModifiers::ALT));
        assert_eq!(app.draft.text, "edit crates/ide-tui/src/ui.");
        app.handle_key(KeyEvent::new(KeyCode::Backspace, KeyModifiers::ALT));
        assert_eq!(app.draft.text, "edit crates/ide-tui/src/ui");
        app.handle_key(KeyEvent::new(KeyCode::Backspace, KeyModifiers::CONTROL));
        assert_eq!(app.draft.text, "edit crates/ide-tui/src/");

        // Undo (`Cmd+Z` / `Ctrl+Z`) & Redo (`Cmd+Shift+Z` / `Ctrl+Y`) restore exact text & cursor!
        app.handle_key(KeyEvent::new(KeyCode::Char('z'), KeyModifiers::SUPER));
        assert_eq!(app.draft.text, "edit crates/ide-tui/src/ui");
        app.handle_key(KeyEvent::new(KeyCode::Char('Z'), KeyModifiers::SUPER | KeyModifiers::SHIFT));
        assert_eq!(app.draft.text, "edit crates/ide-tui/src/");

        // 2. Command+Delete via Kitty CSI-u (`Super+Backspace`) kills from cursor to start of current line,
        //    and pressing Command+Delete again at column 0 joins onto the previous line!
        app.draft.replace("first line\nsecond line with words");
        app.handle_key(KeyEvent::new(KeyCode::Left, KeyModifiers::ALT)); // before "words"
        app.handle_key(KeyEvent::new(KeyCode::Backspace, KeyModifiers::SUPER));
        assert_eq!(app.draft.text, "first line\nwords");
        assert_eq!(app.draft.cursor, "first line\n".len());
        app.handle_key(KeyEvent::new(KeyCode::Backspace, KeyModifiers::SUPER));
        assert_eq!(app.draft.text, "first linewords");

        // 3. Command+Delete via classic macOS terminal hex (`Ctrl+U`) kills to line start when composer is non-empty,
        //    and scrolls transcript when composer is empty!
        app.draft.replace("keep prefix\ndelete me with ctrl-u");
        app.handle_key(KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL));
        assert_eq!(app.draft.text, "keep prefix\n");
        app.handle_key(KeyEvent::new(KeyCode::Char('z'), KeyModifiers::CONTROL));
        assert_eq!(app.draft.text, "keep prefix\ndelete me with ctrl-u");

        // Command+Left / Command+Right + Command+Fn+Delete (`Super+Delete`)
        app.handle_key(KeyEvent::new(KeyCode::Left, KeyModifiers::SUPER));
        assert_eq!(app.draft.cursor, "keep prefix\n".len());
        app.handle_key(KeyEvent::new(KeyCode::Delete, KeyModifiers::ALT));
        assert_eq!(app.draft.text, "keep prefix\n me with ctrl-u");
        app.handle_key(KeyEvent::new(KeyCode::Delete, KeyModifiers::SUPER));
        assert_eq!(app.draft.text, "keep prefix\n");

        // 4. Picker (`Ctrl+K`) and Find (`Ctrl+F`) also honor Option+Delete & Command+Delete!
        app.draft.replace("");
        app.open_palette();
        for ch in "graph modal".chars() {
            app.handle_key(KeyEvent::new(KeyCode::Char(ch), KeyModifiers::NONE));
        }
        assert_eq!(app.picker.as_ref().unwrap().filter, "graph modal");
        app.handle_key(KeyEvent::new(KeyCode::Backspace, KeyModifiers::ALT));
        assert_eq!(app.picker.as_ref().unwrap().filter, "graph ");
        app.handle_key(KeyEvent::new(KeyCode::Backspace, KeyModifiers::SUPER));
        assert_eq!(app.picker.as_ref().unwrap().filter, "");
        app.handle_key(key(KeyCode::Esc));

        app.handle_key(KeyEvent::new(KeyCode::Char('f'), KeyModifiers::CONTROL));
        for ch in "hello world".chars() {
            app.handle_key(KeyEvent::new(KeyCode::Char(ch), KeyModifiers::NONE));
        }
        app.handle_key(KeyEvent::new(KeyCode::Backspace, KeyModifiers::ALT));
        assert_eq!(app.find_query.as_deref(), Some("hello "));
        app.handle_key(KeyEvent::new(KeyCode::Char('u'), KeyModifiers::CONTROL));
        assert_eq!(app.find_query.as_deref(), Some(""));

        // 5. Undo/Redo memory footprint stays strictly <= MAX_UNDO_TOTAL_BYTES (512 KiB) under repeated
        //    32 KiB pastes, and single Backspace in picker/find cleanly removes whole ZWJ emoji graphemes!
        let mut heavy = Draft::default();
        let chunk = "x".repeat(32 * 1024);
        for i in 0..30 {
            heavy.replace(format!("{chunk}-{i}"));
        }
        let total_hist_bytes: usize = heavy.undo_stack.iter().map(|(s, _)| s.len()).sum::<usize>()
            + heavy.redo_stack.iter().map(|(s, _)| s.len()).sum::<usize>();
        assert!(
            total_hist_bytes <= MAX_UNDO_TOTAL_BYTES,
            "undo+redo stack must stay <= {MAX_UNDO_TOTAL_BYTES} bytes, got {total_hist_bytes}"
        );
        assert!(heavy.undo());
        assert!(heavy.text.is_char_boundary(heavy.cursor));

        app.open_palette();
        app.picker.as_mut().unwrap().filter = "fix 👨‍👩‍👧‍👦".into();
        app.handle_key(key(KeyCode::Backspace));
        assert_eq!(app.picker.as_ref().unwrap().filter, "fix ");
    }
}
