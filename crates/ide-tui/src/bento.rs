use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::num::NonZeroU16;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};

use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::{Deserialize, Serialize};

use crate::collab::{
    acquire_collab_lock, atomic_write_private, collab_dir, normalize_rel_workspace_path, now_epoch_ms,
    read_private_string, strip_ansi_and_controls,
};

const MAX_PTY_TABS: usize = 8;
const DEFAULT_PTY_ROWS: u16 = 26;
const DEFAULT_PTY_COLS: u16 = 72;
const PTY_SCROLLBACK_ROWS: usize = 1_000;
const PTY_HOST_STALE_MS: u64 = 4_500;
const MAX_CHUNKS_PER_POLL: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BentoFocus {
    Agent,
    Git,
    Pty,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BentoZoom {
    None,
    Agent,
    Git,
    Pty,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PtyScreenSnapshot {
    pub session_id: String,
    pub title: String,
    pub command: String,
    pub rows: u16,
    pub cols: u16,
    pub running: bool,
    pub exit_code: Option<u32>,
    pub cursor_row: u16,
    pub cursor_col: u16,
    pub screen_text: String,
    pub non_empty_lines: Vec<String>,
    pub updated_ms: u64,
    #[serde(default)]
    pub last_req_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct PtyHostHeartbeat {
    pid: u32,
    updated_ms: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum PtyIpcCommand {
    Open { req_id: String, command: Option<String>, title: Option<String>, rows: Option<u16>, cols: Option<u16> },
    SendKeys { req_id: String, session_id: Option<String>, keys: String },
}

pub struct PtySession {
    pub id: String,
    pub icon: &'static str,
    pub title: String,
    pub command: String,
    pub cwd_display: String,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    pid: Option<u32>,
    rx: Receiver<Vec<u8>>,
    pub parser: vt100::Parser,
    pub rows: u16,
    pub cols: u16,
    pub running: bool,
    pub exit_code: Option<u32>,
    last_mirror: Instant,
}

impl Drop for PtySession {
    fn drop(&mut self) {
        #[cfg(unix)]
        if let Some(pid) = self.pid.filter(|&p| p > 0) {
            unsafe {
                let _ = libc::kill(-(pid as i32), libc::SIGHUP);
                let _ = libc::kill(-(pid as i32), libc::SIGKILL);
                if self.running {
                    let _ = libc::kill(pid as i32, libc::SIGKILL);
                }
            }
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub fn pty_icon_and_label(command: Option<&str>) -> (&'static str, String) {
    let raw = command.unwrap_or("").trim();
    if raw.is_empty() {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        let base = Path::new(&shell).file_name().and_then(|s| s.to_str()).unwrap_or("shell").to_owned();
        return ("▸", base);
    }
    let first = raw.split_whitespace().next().unwrap_or(raw);
    let stem = Path::new(first).file_name().and_then(|s| s.to_str()).unwrap_or(first);
    let lower = stem.to_ascii_lowercase();
    let icon = if lower == "node" || raw.contains(".mjs") || raw.contains(".js") {
        "⬢"
    } else if lower == "bun" || lower == "deno" || lower == "pnpm" || lower == "npm" {
        "⬡"
    } else if lower == "cargo" || lower == "rustc" || lower == "make" {
        "◈"
    } else if lower.starts_with("python") || lower == "uv" || lower == "pytest" {
        "λ"
    } else if lower == "git" || lower == "lazygit" {
        "⊕"
    } else {
        "▸"
    };
    let short_label = if raw.chars().count() <= 24 {
        raw.to_owned()
    } else {
        let mut s: String = raw.chars().take(23).collect();
        s.push('…');
        s
    };
    (icon, short_label)
}

pub fn compact_home_path(path: &Path) -> String {
    if let Some(home) = dirs::home_dir()
        && let Ok(rel) = path.strip_prefix(&home)
    {
        let s = rel.display().to_string();
        return if s.is_empty() { "~".into() } else { format!("~/{s}") };
    }
    path.display().to_string()
}

impl PtySession {
    pub fn spawn(
        project_root: &Path,
        command: Option<&str>,
        custom_title: Option<&str>,
        rows: u16,
        cols: u16,
        seq: usize,
    ) -> Result<Self, String> {
        let clamped_rows = rows.max(4);
        let clamped_cols = cols.max(12);
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize { rows: clamped_rows, cols: clamped_cols, pixel_width: 0, pixel_height: 0 })
            .map_err(|e| format!("Failed to allocate PTY: {e}"))?;

        let clean_cmd = command.map(str::trim).filter(|s| !s.is_empty());
        let (icon, auto_label) = pty_icon_and_label(clean_cmd);
        let title = custom_title
            .map(|t| strip_ansi_and_controls(t, false))
            .filter(|t| !t.trim().is_empty())
            .unwrap_or(auto_label);

        let shell_prog = std::env::var("SHELL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| if Path::new("/bin/zsh").is_file() { "/bin/zsh".into() } else { "/bin/sh".into() });

        let mut cmd = if let Some(c) = clean_cmd {
            let mut b = CommandBuilder::new("/bin/sh");
            b.args(["-c", c]);
            b
        } else {
            let mut b = CommandBuilder::new(&shell_prog);
            b.arg("-i");
            b
        };
        cmd.cwd(project_root);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("FORCE_COLOR", "1");
        cmd.env("PATH", enriched_system_path());

        let child = pair.slave.spawn_command(cmd).map_err(|e| format!("Failed to spawn PTY process: {e}"))?;
        let pid = child.process_id();
        drop(pair.slave);

        let writer = pair.master.take_writer().map_err(|e| format!("Failed to open PTY stdin writer: {e}"))?;
        let mut reader = pair.master.try_clone_reader().map_err(|e| format!("Failed to clone PTY reader: {e}"))?;

        let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(512);
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                    break;
                }
            }
        });

        let nz_rows = NonZeroU16::new(clamped_rows).unwrap_or(NonZeroU16::MIN);
        let nz_cols = NonZeroU16::new(clamped_cols).unwrap_or(NonZeroU16::MIN);
        Ok(Self {
            id: format!("pty-{seq}"),
            icon,
            title,
            command: clean_cmd.unwrap_or(&shell_prog).to_owned(),
            cwd_display: compact_home_path(project_root),
            master: pair.master,
            writer,
            child,
            pid,
            rx,
            parser: vt100::Parser::new(nz_rows, nz_cols, PTY_SCROLLBACK_ROWS),
            rows: clamped_rows,
            cols: clamped_cols,
            running: true,
            exit_code: None,
            last_mirror: Instant::now() - Duration::from_secs(2),
        })
    }

    pub fn resize(&mut self, rows: u16, cols: u16) {
        let r = rows.max(4);
        let c = cols.max(12);
        if self.rows == r && self.cols == c {
            return;
        }
        self.rows = r;
        self.cols = c;
        let _ = self.master.resize(PtySize { rows: r, cols: c, pixel_width: 0, pixel_height: 0 });
        if let (Some(nz_r), Some(nz_c)) = (NonZeroU16::new(r), NonZeroU16::new(c)) {
            self.parser.set_size(nz_r, nz_c);
        }
    }

    pub fn write_bytes(&mut self, bytes: &[u8]) -> Result<(), String> {
        if bytes.is_empty() {
            return Ok(());
        }
        // Reset scrollback to live bottom whenever user or agent types into the terminal.
        if self.parser.screen().scrollback() > 0 {
            self.parser.screen_mut().set_scrollback(0);
        }
        self.writer.write_all(bytes).map_err(|e| format!("PTY write failed: {e}"))?;
        self.writer.flush().map_err(|e| format!("PTY flush failed: {e}"))
    }

    pub fn scroll(&mut self, up: bool, lines: usize) {
        let cur = self.parser.screen().scrollback();
        let max_len = self.parser.screen().scrollback_len();
        let next = if up { cur.saturating_add(lines).min(max_len) } else { cur.saturating_sub(lines) };
        self.parser.screen_mut().set_scrollback(next);
    }

    pub fn poll(&mut self) -> bool {
        let mut changed = false;
        for _ in 0..MAX_CHUNKS_PER_POLL {
            match self.rx.try_recv() {
                Ok(chunk) => {
                    self.parser.process(&chunk);
                    changed = true;
                }
                Err(TryRecvError::Empty | TryRecvError::Disconnected) => break,
            }
        }
        if self.running
            && let Ok(Some(status)) = self.child.try_wait()
        {
            self.running = false;
            self.exit_code = Some(status.exit_code());
            // Drain any trailing buffered chunks after natural process exit.
            while let Ok(chunk) = self.rx.try_recv() {
                self.parser.process(&chunk);
            }
            changed = true;
        }
        changed
    }

    pub fn snapshot(&self, last_req_id: Option<String>, last_error: Option<String>) -> PtyScreenSnapshot {
        let scr = self.parser.screen();
        let (cursor_row, cursor_col) = scr.cursor_position();
        let screen_text = scr.contents();
        let non_empty_lines =
            screen_text.lines().map(str::trim_end).filter(|l| !l.trim().is_empty()).map(str::to_owned).collect();
        PtyScreenSnapshot {
            session_id: self.id.clone(),
            title: self.title.clone(),
            command: self.command.clone(),
            rows: self.rows,
            cols: self.cols,
            running: self.running,
            exit_code: self.exit_code,
            cursor_row,
            cursor_col,
            screen_text,
            non_empty_lines,
            updated_ms: now_epoch_ms(),
            last_req_id,
            last_error,
        }
    }
}

pub fn encode_key_for_pty(key: KeyEvent, app_cursor: bool) -> Option<Vec<u8>> {
    let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
    let alt = key.modifiers.contains(KeyModifiers::ALT);
    let shift = key.modifiers.contains(KeyModifiers::SHIFT);

    let seq: Vec<u8> = match key.code {
        KeyCode::Enter => vec![b'\r'],
        KeyCode::Backspace => {
            if alt {
                vec![0x1b, 0x7f]
            } else {
                vec![0x7f]
            }
        }
        KeyCode::Tab => {
            if shift {
                b"\x1b[Z".to_vec()
            } else {
                vec![b'\t']
            }
        }
        KeyCode::BackTab => b"\x1b[Z".to_vec(),
        KeyCode::Esc => vec![0x1b],
        KeyCode::Up => arrow_bytes(b'A', app_cursor, ctrl, alt, shift),
        KeyCode::Down => arrow_bytes(b'B', app_cursor, ctrl, alt, shift),
        KeyCode::Right => arrow_bytes(b'C', app_cursor, ctrl, alt, shift),
        KeyCode::Left => arrow_bytes(b'D', app_cursor, ctrl, alt, shift),
        KeyCode::Home => b"\x1b[H".to_vec(),
        KeyCode::End => b"\x1b[F".to_vec(),
        KeyCode::PageUp => b"\x1b[5~".to_vec(),
        KeyCode::PageDown => b"\x1b[6~".to_vec(),
        KeyCode::Delete => b"\x1b[3~".to_vec(),
        KeyCode::Insert => b"\x1b[2~".to_vec(),
        KeyCode::Char(c) => {
            if ctrl {
                let lower = c.to_ascii_lowercase();
                if lower.is_ascii_lowercase() {
                    let ctrl_byte = (lower as u8) - b'a' + 1;
                    if alt { vec![0x1b, ctrl_byte] } else { vec![ctrl_byte] }
                } else if c == ' ' || c == '@' {
                    vec![0x00]
                } else {
                    return None;
                }
            } else {
                let mut out = Vec::with_capacity(6);
                if alt {
                    out.push(0x1b);
                }
                let mut utf8 = [0u8; 4];
                out.extend_from_slice(c.encode_utf8(&mut utf8).as_bytes());
                out
            }
        }
        _ => return None,
    };
    Some(seq)
}

fn arrow_bytes(letter: u8, app_cursor: bool, ctrl: bool, alt: bool, shift: bool) -> Vec<u8> {
    let modifier = 1 + u8::from(shift) + (u8::from(alt) * 2) + (u8::from(ctrl) * 4);
    if modifier > 1 {
        format!("\x1b[1;{modifier}{}", letter as char).into_bytes()
    } else if app_cursor {
        vec![0x1b, b'O', letter]
    } else {
        vec![0x1b, b'[', letter]
    }
}

/// Parses human/agent-friendly key specs like `"<Up><Right><Space>r<Enter><Ctrl+C>"` or `"ls -la\n"`
/// into raw terminal input bytes.
pub fn parse_symbolic_keys(spec: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(spec.len());
    let bytes = spec.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<'
            && let Some(rel_end) = spec[i..].find('>')
            && rel_end <= 18
        {
            let token = &spec[i + 1..i + rel_end];
            let lower = token.to_ascii_lowercase();
            let mapped: Option<&[u8]> = match lower.as_str() {
                "up" => Some(b"\x1b[A"),
                "down" => Some(b"\x1b[B"),
                "right" => Some(b"\x1b[C"),
                "left" => Some(b"\x1b[D"),
                "enter" | "return" | "cr" => Some(b"\r"),
                "space" => Some(b" "),
                "tab" => Some(b"\t"),
                "esc" | "escape" => Some(b"\x1b"),
                "bs" | "backspace" => Some(b"\x7f"),
                "del" | "delete" => Some(b"\x1b[3~"),
                "home" => Some(b"\x1b[H"),
                "end" => Some(b"\x1b[F"),
                "pageup" | "pgup" => Some(b"\x1b[5~"),
                "pagedown" | "pgdn" => Some(b"\x1b[6~"),
                "ctrl+c" | "c-c" => Some(b"\x03"),
                "ctrl+d" | "c-d" => Some(b"\x04"),
                "ctrl+l" | "c-l" => Some(b"\x0c"),
                "ctrl+u" | "c-u" => Some(b"\x15"),
                "ctrl+w" | "c-w" => Some(b"\x17"),
                "ctrl+z" | "c-z" => Some(b"\x1a"),
                _ => None,
            };
            if let Some(seq) = mapped {
                out.extend_from_slice(seq);
                i += rel_end + 1;
                continue;
            }
        }
        let ch = spec[i..].chars().next().unwrap_or('\0');
        if ch == '\n' {
            out.push(b'\r');
        } else {
            let mut utf8 = [0u8; 4];
            out.extend_from_slice(ch.encode_utf8(&mut utf8).as_bytes());
        }
        i += ch.len_utf8().max(1);
    }
    out
}

// ============================================================================
// Live Git Worktree Dock (`⊕ Git Changes`)
// ============================================================================

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GitDockFile {
    pub path: String,
    pub index_code: char,
    pub worktree_code: char,
}

impl GitDockFile {
    pub fn is_staged(&self) -> bool {
        self.index_code != ' ' && self.index_code != '?'
    }

    pub fn is_untracked(&self) -> bool {
        self.index_code == '?' && self.worktree_code == '?'
    }

    pub fn badge(&self) -> char {
        if self.is_untracked() {
            '?'
        } else if self.worktree_code != ' ' {
            self.worktree_code
        } else {
            self.index_code
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct GitCommitRow {
    pub hash: String,
    pub rel_time: String,
    pub author: String,
    pub subject: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BentoDragAxis {
    VerticalCol,
    HorizontalRow,
}

pub const DEFAULT_SPLIT_COL_PCT: u16 = 52;
pub const DEFAULT_SPLIT_ROW_PCT: u16 = 62;
pub const MIN_SPLIT_COL_PCT: u16 = 26;
pub const MAX_SPLIT_COL_PCT: u16 = 76;
pub const MIN_SPLIT_ROW_PCT: u16 = 28;
pub const MAX_SPLIT_ROW_PCT: u16 = 82;

#[derive(Clone, Debug, Default)]
pub struct GitDockState {
    pub is_repo: bool,
    pub branch: String,
    pub ahead_behind: String,
    pub files: Vec<GitDockFile>,
    pub selected: usize,
    pub view_tab: u8,
    pub diff_title: String,
    pub diff_lines: Vec<String>,
    pub diff_scroll: u16,
    pub recent_commits: Vec<GitCommitRow>,
    pub stash_count: usize,
    pub last_command: String,
    last_porcelain: String,
    last_selected_stat: (u64, u64),
}

/// Self-contained interactive 24-bit Truecolor Neon Snake demo for `/bento demo` & `✦ Demo`.
/// Dynamically adapts its arena size (`shutil.get_terminal_size`) on every frame so dragging
/// the resizable Bento Studio splitter expands and contracts the live arcade board in real time!
pub fn studio_snake_demo_command() -> &'static str {
    r#"python3 -u -c '
import sys, os, shutil, time, random, select, tty, termios
fd = sys.stdin.fileno()
old = termios.tcgetattr(fd)
def dims():
    sz = shutil.get_terminal_size((72, 24))
    w = max(12, min(42, (sz.columns - 6) // 2))
    h = max(8, min(28, sz.lines - 6))
    return w, h, sz.columns, sz.lines
W, H, last_c, last_l = dims()
def reset(w, h):
    cx, cy = w // 2, h // 2
    return [(cx,cy),(cx-1,cy),(cx-2,cy),(cx-3,cy)], (1,0), (min(w-2, cx+4), cy), 12, False, True
snake, d, food, score, paused, auto = reset(W, H)
best = 43
try:
    tty.setraw(fd)
    sys.stdout.write("\x1b[?25l\x1b[2J")
    while True:
        r, _, _ = select.select([sys.stdin], [], [], 0.10)
        if r:
            ch = os.read(fd, 8)
            if ch in (b"q", b"Q", b"\x03"): break
            if ch == b" ": paused = not paused; auto = False
            elif ch in (b"r", b"R"): snake, d, food, score, paused, auto = reset(W, H); auto = False
            elif ch in (b"\x1b[A", b"\x1bOA", b"w", b"W") and d != (0,1): d = (0,-1); auto = False
            elif ch in (b"\x1b[B", b"\x1bOB", b"s", b"S") and d != (0,-1): d = (0,1); auto = False
            elif ch in (b"\x1b[C", b"\x1bOC", b"d", b"D") and d != (-1,0): d = (1,0); auto = False
            elif ch in (b"\x1b[D", b"\x1bOD", b"a", b"A") and d != (1,0): d = (-1,0); auto = False
        nw, nh, cols, lines = dims()
        if (nw, nh, cols, lines) != (W, H, last_c, last_l):
            W, H, last_c, last_l = nw, nh, cols, lines
            snake = [(x % W, y % H) for (x, y) in snake]
            food = (food[0] % W, food[1] % H)
            sys.stdout.write("\x1b[2J")
        if not paused:
            hx, hy = snake[0]
            if auto:
                fx, fy = food
                cand = [(1,0),(-1,0),(0,1),(0,-1)]
                cand.sort(key=lambda v: abs(((hx+v[0])%W)-fx)+abs(((hy+v[1])%H)-fy))
                for v in cand:
                    nx, ny = (hx+v[0])%W, (hy+v[1])%H
                    if v != (-d[0],-d[1]) and (nx,ny) not in snake[:-1]:
                        d = v; break
            nx, ny = (hx + d[0]) % W, (hy + d[1]) % H
            if (nx, ny) in snake[:-1]:
                if auto: snake, d, food, score, paused, auto = reset(W, H)
                else: paused = True
            else:
                snake.insert(0, (nx, ny))
                if (nx, ny) == food:
                    score += 1; best = max(best, score)
                    free = [(x,y) for x in range(W) for y in range(H) if (x,y) not in snake]
                    food = random.choice(free) if free else (0,0)
                else:
                    snake.pop()
        pad = " " * max(1, (cols - (W * 2 + 2)) // 2)
        vpad = "\r\n" * max(0, (lines - (H + 5)) // 2)
        out = ["\x1b[H", vpad]
        mode = "\x1b[38;2;242;122;26mAUTO-PILOT\x1b[0m" if auto else ("\x1b[38;2;222;164;82mPAUSED\x1b[0m" if paused else "\x1b[38;2;109;176;131mLIVE\x1b[0m")
        out.append(f"{pad}\x1b[1;38;2;223;225;229m◈ NEON SNAKE\x1b[0m  \x1b[38;2;109;176;131mScore {score}\x1b[0m  \x1b[38;2;140;143;149mBest {best}\x1b[0m  \x1b[38;2;115;118;124m{W*2}×{H}\x1b[0m  {mode}    \r\n")
        out.append(f"{pad}\x1b[38;2;64;67;74m╭" + "──"*W + "╮\x1b[0m\r\n")
        sset = {pos: idx for idx, pos in enumerate(snake)}
        for y in range(H):
            row = [f"{pad}\x1b[38;2;64;67;74m│\x1b[48;2;22;24;28m"]
            for x in range(W):
                if (x, y) in sset:
                    i = sset[(x, y)]
                    if i == 0: row.append("\x1b[38;2;134;239;172m██")
                    elif i < 4: row.append("\x1b[38;2;109;176;131m██")
                    else: row.append("\x1b[38;2;68;138;96m▓▓")
                elif (x, y) == food:
                    row.append("\x1b[38;2;242;122;26m● ")
                else:
                    row.append("\x1b[38;2;42;45;52m· ")
            row.append("\x1b[0m\x1b[38;2;64;67;74m│\x1b[0m\r\n")
            out.append("".join(row))
        out.append(f"{pad}\x1b[38;2;64;67;74m╰" + "──"*W + "╯\x1b[0m\r\n")
        out.append(f"{pad}\x1b[38;2;140;143;149mWASD / Arrows steer  ·  Space pause  ·  R restart  ·  Drag ┃ to resize\x1b[0m\r\n")
        sys.stdout.write("".join(out)); sys.stdout.flush()
finally:
    termios.tcsetattr(fd, termios.TCSADRAIN, old)
    sys.stdout.write("\x1b[?25h\x1b[0m\r\n")
'"#
}

fn enriched_system_path() -> String {
    let current = std::env::var("PATH").unwrap_or_default();
    #[cfg(unix)]
    {
        let mut parts: Vec<String> = current.split(':').filter(|s| !s.is_empty()).map(ToOwned::to_owned).collect();
        for std_dir in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
            if !parts.iter().any(|p| p == std_dir) {
                parts.push(std_dir.to_owned());
            }
        }
        parts.join(":")
    }
    #[cfg(not(unix))]
    {
        current
    }
}

fn run_git(project_root: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .args(args)
        .current_dir(project_root)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("PATH", enriched_system_path())
        .output()
        .map_err(|e| format!("Failed to run git: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        return Err(if stderr.is_empty() { format!("git {:?} exited with {}", args, out.status) } else { stderr });
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn resolve_git_dir(project_root: &Path) -> PathBuf {
    let dot_git = project_root.join(".git");
    if let Ok(meta) = fs::symlink_metadata(&dot_git)
        && meta.is_file()
        && meta.len() <= 4096
        && let Ok(raw) = fs::read_to_string(&dot_git)
        && let Some(rel_or_abs) = raw.lines().next().and_then(|l| l.strip_prefix("gitdir:"))
    {
        let p = PathBuf::from(rel_or_abs.trim());
        return if p.is_absolute() { p } else { project_root.join(p) };
    }
    dot_git
}

fn file_len_mtime_ns(path: &Path) -> (u64, u64) {
    match fs::symlink_metadata(path) {
        Ok(m) if !m.file_type().is_symlink() => {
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
}

pub fn git_quick_signature(project_root: &Path) -> (u64, u64) {
    let git_dir = resolve_git_dir(project_root);
    (file_len_mtime_ns(&git_dir.join("index")).1, file_len_mtime_ns(&git_dir.join("HEAD")).1)
}

impl GitDockState {
    pub fn staged_count(&self) -> usize {
        self.files.iter().filter(|f| f.is_staged()).count()
    }

    fn selected_worktree_stat(&self, project_root: &Path) -> (u64, u64) {
        self.files
            .get(self.selected)
            .and_then(|f| normalize_rel_workspace_path(&f.path).ok())
            .map(|rel| file_len_mtime_ns(&project_root.join(rel)))
            .unwrap_or((0, 0))
    }

    /// Lightweight worktree-aware delta check: detects unstaged file edits, new untracked files,
    /// staged index changes, and linked `.git` worktree updates without spawning `git log` / `git diff`
    /// when nothing changed.
    pub fn refresh_if_changed(&mut self, project_root: &Path, head_or_index_changed: bool) -> bool {
        let Ok(porcelain) = run_git(project_root, &["status", "--porcelain=v1", "-b", "-uall"]) else {
            let was_repo = self.is_repo;
            self.is_repo = false;
            self.branch = "no-git".into();
            self.files.clear();
            self.last_porcelain.clear();
            self.diff_lines = vec!["Not a Git repository.".into()];
            return was_repo;
        };
        let sel_stat = self.selected_worktree_stat(project_root);
        if self.is_repo
            && !head_or_index_changed
            && porcelain == self.last_porcelain
            && sel_stat == self.last_selected_stat
        {
            return false;
        }
        self.apply_porcelain(project_root, porcelain);
        true
    }

    pub fn refresh(&mut self, project_root: &Path) {
        let Ok(porcelain) = run_git(project_root, &["status", "--porcelain=v1", "-b", "-uall"]) else {
            self.is_repo = false;
            self.branch = "no-git".into();
            self.files.clear();
            self.last_porcelain.clear();
            self.diff_lines = vec!["Not a Git repository.".into()];
            return;
        };
        self.apply_porcelain(project_root, porcelain);
    }

    fn apply_porcelain(&mut self, project_root: &Path, porcelain: String) {
        self.is_repo = true;
        let prev_selected_path = self.files.get(self.selected).map(|f| f.path.clone());
        self.files.clear();
        self.branch = "HEAD".into();
        self.ahead_behind.clear();

        for (idx, line) in porcelain.lines().enumerate() {
            if idx == 0
                && let Some(rest) = line.strip_prefix("## ")
            {
                if let Some((br, meta)) = rest.split_once("...") {
                    self.branch = br.trim().to_owned();
                    if let Some(bracket_start) = meta.find('[')
                        && let Some(bracket_end) = meta.rfind(']')
                    {
                        self.ahead_behind = meta[bracket_start + 1..bracket_end].trim().to_owned();
                    }
                } else {
                    self.branch = rest.strip_prefix("No commits yet on ").unwrap_or(rest).trim().to_owned();
                }
                continue;
            }
            let mut chars = line.chars();
            let Some(x) = chars.next() else { continue };
            let Some(y) = chars.next() else { continue };
            let Some(_sep) = chars.next() else { continue };
            let raw_path = chars.as_str().trim();
            let clean_path = raw_path.rsplit_once(" -> ").map_or(raw_path, |(_, dst)| dst).trim_matches('"').to_owned();
            if !clean_path.is_empty() {
                self.files.push(GitDockFile { path: clean_path, index_code: x, worktree_code: y });
            }
        }
        self.last_porcelain = porcelain;

        if let Some(prev) = prev_selected_path
            && let Some(pos) = self.files.iter().position(|f| f.path == prev)
        {
            self.selected = pos;
        } else if self.selected >= self.files.len() {
            self.selected = self.files.len().saturating_sub(1);
        }

        self.recent_commits = run_git(project_root, &["log", "-n", "18", "--pretty=format:%h%x1f%cr%x1f%an%x1f%s"])
            .map(|s| {
                s.lines()
                    .filter(|l| !l.trim().is_empty())
                    .map(|l| {
                        let mut parts = l.splitn(4, '\x1f');
                        let hash = strip_ansi_and_controls(parts.next().unwrap_or(""), false);
                        let rel_raw = strip_ansi_and_controls(parts.next().unwrap_or(""), false);
                        let author = strip_ansi_and_controls(parts.next().unwrap_or(""), false);
                        let subject = strip_ansi_and_controls(parts.next().unwrap_or(""), false);
                        GitCommitRow {
                            hash: hash.trim().to_owned(),
                            rel_time: compact_rel_time(rel_raw.trim()),
                            author: author.trim().to_owned(),
                            subject: subject.trim().to_owned(),
                        }
                    })
                    .filter(|c| !c.hash.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        self.stash_count = run_git(project_root, &["stash", "list"])
            .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
            .unwrap_or(0);

        self.refresh_selected_diff(project_root);
        self.last_selected_stat = self.selected_worktree_stat(project_root);
    }

    pub fn select_index(&mut self, project_root: &Path, idx: usize) {
        if self.files.is_empty() {
            self.selected = 0;
            return;
        }
        let clamped = idx.min(self.files.len().saturating_sub(1));
        if clamped != self.selected {
            self.selected = clamped;
            self.diff_scroll = 0;
            self.refresh_selected_diff(project_root);
        }
    }

    pub fn refresh_selected_diff(&mut self, project_root: &Path) {
        let Some(file) = self.files.get(self.selected).cloned() else {
            self.diff_title = "Working tree clean".into();
            self.diff_lines = vec!["No unstaged or staged changes in worktree.".into()];
            self.diff_scroll = 0;
            return;
        };
        let Ok(rel) = normalize_rel_workspace_path(&file.path) else {
            self.diff_title = file.path;
            self.diff_lines = vec!["Skipped unsafe path preview.".into()];
            return;
        };

        if file.is_untracked() {
            self.diff_title = format!("Untracked · {rel}");
            let full = project_root.join(&rel);
            match fs::symlink_metadata(&full) {
                Ok(m) if !m.file_type().is_symlink() && m.is_file() && m.len() <= 256 * 1024 => {
                    let body = fs::read_to_string(&full).unwrap_or_default();
                    let mut lines = vec!["--- /dev/null".to_string(), format!("+++ b/{rel}"), "@@ +1 @@".into()];
                    for l in body.lines().take(240) {
                        lines.push(format!("+{}", strip_ansi_and_controls(l, false)));
                    }
                    self.diff_lines = lines;
                }
                _ => {
                    self.diff_lines = vec![format!("New untracked file: {rel}")];
                }
            }
            return;
        }

        let unstaged = if file.worktree_code != ' ' {
            run_git(project_root, &["diff", "--", &rel]).unwrap_or_default()
        } else {
            String::new()
        };
        let staged = if file.is_staged() {
            run_git(project_root, &["diff", "--cached", "--", &rel]).unwrap_or_default()
        } else {
            String::new()
        };

        let (label, raw) = if !unstaged.trim().is_empty() {
            ("Unstaged changes", unstaged)
        } else if !staged.trim().is_empty() {
            ("Staged changes", staged)
        } else {
            ("Changes", format!("Modified: {rel}"))
        };
        self.diff_title = label.into();
        self.diff_lines = raw.lines().take(400).map(|l| strip_ansi_and_controls(l, false)).collect();
        if self.diff_lines.is_empty() {
            self.diff_lines.push(format!("No textual diff for {rel}"));
        }
    }

    pub fn toggle_stage_selected(&mut self, project_root: &Path) -> Result<String, String> {
        let Some(file) = self.files.get(self.selected).cloned() else {
            return Err("No changed file selected.".into());
        };
        let rel = normalize_rel_workspace_path(&file.path)?;
        let msg = if file.worktree_code != ' ' || file.is_untracked() {
            run_git(project_root, &["add", "--", &rel])?;
            self.last_command = format!("git add -- {rel}");
            format!("Staged `{rel}`")
        } else {
            // Unstage cleanly (works on both unborn HEAD and normal commits).
            if run_git(project_root, &["restore", "--staged", "--", &rel]).is_err() {
                run_git(project_root, &["rm", "--cached", "-f", "--", &rel])?;
            }
            self.last_command = format!("git restore --staged -- {rel}");
            format!("Unstaged `{rel}`")
        };
        self.refresh(project_root);
        Ok(msg)
    }

    pub fn stage_all(&mut self, project_root: &Path) -> Result<String, String> {
        let all_staged =
            !self.files.is_empty() && self.files.iter().all(|f| f.worktree_code == ' ' && !f.is_untracked());
        let msg = if all_staged {
            run_git(project_root, &["reset"])?;
            self.last_command = "git reset".into();
            "Unstaged all files.".into()
        } else {
            run_git(project_root, &["add", "-A"])?;
            self.last_command = "git add -A".into();
            "Staged all worktree changes.".into()
        };
        self.refresh(project_root);
        Ok(msg)
    }

    pub fn commit(&mut self, project_root: &Path, message: &str) -> Result<String, String> {
        let clean = message.trim();
        if clean.is_empty() {
            return Err("Commit message cannot be empty.".into());
        }
        // If nothing is staged yet, stage tracked/untracked selection only when user already staged;
        // otherwise if zero files are staged, auto-stage tracked modifications (`git add -u`) only if any staged exists?
        // Safer & clearer: if nothing is staged, tell user to press Space or `a` first, OR if all unstaged, stage `-A`?
        // In lazygit, `c` commits staged changes (or if nothing staged, stages all if user hasn't staged subsets).
        let any_staged = self.files.iter().any(GitDockFile::is_staged);
        if !any_staged {
            if self.files.is_empty() {
                return Err("Nothing to commit (working tree clean).".into());
            }
            run_git(project_root, &["add", "-A"])?;
        }
        run_git(project_root, &["commit", "-m", clean])?;
        self.last_command = format!("git commit -m {:?}", clean);
        self.refresh(project_root);
        Ok(format!("Committed on `{}`: {clean}", self.branch))
    }

    pub fn stash_push(&mut self, project_root: &Path) -> Result<String, String> {
        if self.files.is_empty() {
            return Err("Nothing to stash (working tree clean).".into());
        }
        run_git(project_root, &["stash", "push", "-u", "-m", "coldwave bento stash"])?;
        self.last_command = "git stash push -u".into();
        self.refresh(project_root);
        Ok("Stashed worktree changes (`S` to pop).".into())
    }

    pub fn stash_pop(&mut self, project_root: &Path) -> Result<String, String> {
        if self.stash_count == 0 {
            return Err("Stash list is empty.".into());
        }
        run_git(project_root, &["stash", "pop"])?;
        self.last_command = "git stash pop".into();
        self.refresh(project_root);
        Ok("Popped latest git stash.".into())
    }
}

fn compact_rel_time(raw: &str) -> String {
    let s = raw
        .replace(" seconds ago", "s")
        .replace(" second ago", "s")
        .replace(" minutes ago", "m")
        .replace(" minute ago", "m")
        .replace(" hours ago", "h")
        .replace(" hour ago", "h")
        .replace(" days ago", "d")
        .replace(" day ago", "d")
        .replace(" weeks ago", "w")
        .replace(" week ago", "w")
        .replace(" months ago", "mo")
        .replace(" month ago", "mo")
        .replace(" years ago", "y")
        .replace(" year ago", "y");
    s.trim().to_owned()
}

// ============================================================================
// Bento Workspace Coordinator & Agent <-> PTY Live Bridge
// ============================================================================

pub struct BentoWorkspace {
    pub enabled: bool,
    pub show_git_dock: bool,
    pub show_pty_pane: bool,
    pub focus: BentoFocus,
    pub zoom: BentoZoom,
    pub split_col_pct: u16,
    pub split_row_pct: u16,
    pub active_drag: Option<BentoDragAxis>,
    pub hover_sash: Option<BentoDragAxis>,
    /// Cached `(workspace_x, workspace_w, left_y, left_h)` recorded on each frame for 60fps mouse drag math.
    pub layout_geom: std::cell::Cell<(u16, u16, u16, u16)>,
    pub pty_tabs: Vec<PtySession>,
    pub active_pty: usize,
    pub git: GitDockState,
    pub desired_pty_size: std::cell::Cell<(u16, u16)>,
    pub last_pty_esc: Option<Instant>,
    last_sash_click: Option<(BentoDragAxis, Instant)>,
    transition_started: Instant,
    next_seq: usize,
    processed_ipc_lines: usize,
    last_ipc_poll: Instant,
    last_ipc_stat: (u64, u64),
    cached_collab_dir: Option<(PathBuf, PathBuf)>,
    last_host_heartbeat: Instant,
    last_git_check: Instant,
    last_git_sig: (u64, u64),
    last_ack_req_id: Option<String>,
    last_ipc_error: Option<String>,
}

impl Default for BentoWorkspace {
    fn default() -> Self {
        Self::new()
    }
}

impl BentoWorkspace {
    pub fn new() -> Self {
        let past = Instant::now() - Duration::from_secs(10);
        Self {
            enabled: false,
            show_git_dock: true,
            show_pty_pane: true,
            focus: BentoFocus::Agent,
            zoom: BentoZoom::None,
            split_col_pct: DEFAULT_SPLIT_COL_PCT,
            split_row_pct: DEFAULT_SPLIT_ROW_PCT,
            active_drag: None,
            hover_sash: None,
            layout_geom: std::cell::Cell::new((0, 0, 0, 0)),
            pty_tabs: Vec::new(),
            active_pty: 0,
            git: GitDockState::default(),
            desired_pty_size: std::cell::Cell::new((DEFAULT_PTY_ROWS, DEFAULT_PTY_COLS)),
            last_pty_esc: None,
            last_sash_click: None,
            transition_started: past,
            next_seq: 1,
            processed_ipc_lines: 0,
            last_ipc_poll: past,
            last_ipc_stat: (0, 0),
            cached_collab_dir: None,
            last_host_heartbeat: past,
            last_git_check: past,
            last_git_sig: (0, 0),
            last_ack_req_id: None,
            last_ipc_error: None,
        }
    }

    pub fn begin_sash_drag(&mut self, axis: BentoDragAxis) -> bool {
        let now = Instant::now();
        if let Some((prev_axis, prev_t)) = self.last_sash_click
            && prev_axis == axis
            && now.saturating_duration_since(prev_t) <= Duration::from_millis(360)
        {
            self.last_sash_click = None;
            self.active_drag = None;
            match axis {
                BentoDragAxis::VerticalCol => self.split_col_pct = DEFAULT_SPLIT_COL_PCT,
                BentoDragAxis::HorizontalRow => self.split_row_pct = DEFAULT_SPLIT_ROW_PCT,
            }
            return true;
        }
        self.last_sash_click = Some((axis, now));
        self.active_drag = Some(axis);
        self.hover_sash = Some(axis);
        false
    }

    pub fn update_sash_drag(&mut self, col: u16, row: u16) -> bool {
        let Some(axis) = self.active_drag else {
            return false;
        };
        let (ws_x, ws_w, left_y, left_h) = self.layout_geom.get();
        match axis {
            BentoDragAxis::VerticalCol => {
                if ws_w < 36 {
                    return false;
                }
                let rel = col.saturating_sub(ws_x);
                let pct = ((u32::from(rel) * 100) / u32::from(ws_w)) as u16;
                let clamped = pct.clamp(MIN_SPLIT_COL_PCT, MAX_SPLIT_COL_PCT);
                if clamped != self.split_col_pct {
                    self.split_col_pct = clamped;
                    return true;
                }
            }
            BentoDragAxis::HorizontalRow => {
                if left_h < 14 {
                    return false;
                }
                let rel = row.saturating_sub(left_y);
                let pct = ((u32::from(rel) * 100) / u32::from(left_h)) as u16;
                let clamped = pct.clamp(MIN_SPLIT_ROW_PCT, MAX_SPLIT_ROW_PCT);
                if clamped != self.split_row_pct {
                    self.split_row_pct = clamped;
                    return true;
                }
            }
        }
        false
    }

    pub fn end_sash_drag(&mut self) -> bool {
        self.active_drag.take().is_some()
    }

    pub fn nudge_col_split(&mut self, delta: i16) {
        let next = (i32::from(self.split_col_pct) + i32::from(delta))
            .clamp(i32::from(MIN_SPLIT_COL_PCT), i32::from(MAX_SPLIT_COL_PCT)) as u16;
        self.split_col_pct = next;
    }

    pub fn nudge_row_split(&mut self, delta: i16) {
        let next = (i32::from(self.split_row_pct) + i32::from(delta))
            .clamp(i32::from(MIN_SPLIT_ROW_PCT), i32::from(MAX_SPLIT_ROW_PCT)) as u16;
        self.split_row_pct = next;
    }

    pub fn reset_splits(&mut self) {
        self.split_col_pct = DEFAULT_SPLIT_COL_PCT;
        self.split_row_pct = DEFAULT_SPLIT_ROW_PCT;
        self.zoom = BentoZoom::None;
    }

    fn resolve_collab_dir(&mut self, project_root: &Path) -> Result<PathBuf, String> {
        if let Some((ref cached_root, ref dir)) = self.cached_collab_dir
            && cached_root == project_root
            && dir.is_dir()
        {
            return Ok(dir.clone());
        }
        let dir = collab_dir(project_root)?;
        self.cached_collab_dir = Some((project_root.to_path_buf(), dir.clone()));
        Ok(dir)
    }

    pub fn note_transition(&mut self) {
        self.transition_started = Instant::now();
    }

    /// Smooth `0.0..=1.0` ease-out progress over a `160ms` window (`None` once settled -> `0%` idle CPU).
    pub fn transition_progress(&self) -> Option<f32> {
        let elapsed = self.transition_started.elapsed().as_millis();
        if elapsed >= 160 {
            None
        } else {
            let t = (elapsed as f32 / 160.0).clamp(0.0, 1.0);
            Some(1.0 - (1.0 - t) * (1.0 - t))
        }
    }

    pub fn is_active(&self) -> bool {
        self.enabled && (self.show_git_dock || (self.show_pty_pane && !self.pty_tabs.is_empty()))
    }

    pub fn activate_full(&mut self, project_root: &Path) -> Result<(), String> {
        self.enabled = true;
        self.show_git_dock = true;
        self.show_pty_pane = true;
        self.zoom = BentoZoom::None;
        self.focus = BentoFocus::Agent;
        self.note_transition();
        self.git.refresh(project_root);
        self.last_git_sig = git_quick_signature(project_root);
        if self.pty_tabs.is_empty() {
            self.open_pty_tab(project_root, None, None, DEFAULT_PTY_ROWS, DEFAULT_PTY_COLS)?;
        }
        self.sync_ipc_cursor(project_root);
        self.write_host_heartbeat(project_root);
        self.persist_active_screen(project_root, true);
        Ok(())
    }

    pub fn open_pty_tab(
        &mut self,
        project_root: &Path,
        command: Option<&str>,
        title: Option<&str>,
        rows: u16,
        cols: u16,
    ) -> Result<String, String> {
        if self.pty_tabs.len() >= MAX_PTY_TABS {
            // Reap first exited tab if at capacity; otherwise reject cleanly.
            if let Some(dead_idx) = self.pty_tabs.iter().position(|t| !t.running) {
                self.pty_tabs.remove(dead_idx);
            } else {
                return Err(format!("Maximum of {MAX_PTY_TABS} live terminal tabs open; close one with `✕` first."));
            }
        }
        let seq = self.next_seq;
        self.next_seq += 1;
        let session = PtySession::spawn(project_root, command, title, rows, cols, seq)?;
        let id = session.id.clone();
        self.pty_tabs.push(session);
        self.active_pty = self.pty_tabs.len().saturating_sub(1);
        self.enabled = true;
        self.show_pty_pane = true;
        self.note_transition();
        if self.git.branch.is_empty() {
            self.git.refresh(project_root);
        }
        self.persist_active_screen(project_root, true);
        Ok(id)
    }

    pub fn close_active_pty(&mut self) {
        if self.active_pty < self.pty_tabs.len() {
            self.pty_tabs.remove(self.active_pty);
            if self.active_pty >= self.pty_tabs.len() {
                self.active_pty = self.pty_tabs.len().saturating_sub(1);
            }
        }
        if self.pty_tabs.is_empty() {
            self.show_pty_pane = false;
            if self.focus == BentoFocus::Pty {
                self.focus = BentoFocus::Agent;
            }
            if self.zoom == BentoZoom::Pty {
                self.zoom = BentoZoom::None;
            }
        }
    }

    pub fn active_pty_session(&self) -> Option<&PtySession> {
        self.pty_tabs.get(self.active_pty)
    }

    pub fn active_pty_session_mut(&mut self) -> Option<&mut PtySession> {
        self.pty_tabs.get_mut(self.active_pty)
    }

    pub fn cycle_focus(&mut self) {
        if !self.is_active() {
            self.focus = BentoFocus::Agent;
            return;
        }
        self.focus = match self.focus {
            BentoFocus::Agent => {
                if self.show_pty_pane && !self.pty_tabs.is_empty() {
                    BentoFocus::Pty
                } else if self.show_git_dock {
                    BentoFocus::Git
                } else {
                    BentoFocus::Agent
                }
            }
            BentoFocus::Pty => {
                if self.show_git_dock {
                    BentoFocus::Git
                } else {
                    BentoFocus::Agent
                }
            }
            BentoFocus::Git => BentoFocus::Agent,
        };
        self.note_transition();
    }

    pub fn toggle_zoom(&mut self, target: BentoZoom) {
        if self.zoom == target {
            self.zoom = BentoZoom::None;
        } else {
            self.zoom = target;
        }
        self.note_transition();
    }

    pub fn sync_ipc_cursor(&mut self, project_root: &Path) {
        if let Ok(dir) = self.resolve_collab_dir(project_root) {
            let cmd_path = dir.join("pty-commands.jsonl");
            self.last_ipc_stat = file_len_mtime_ns(&cmd_path);
            if let Ok(Some(raw)) = read_private_string(&dir, "pty-commands.jsonl") {
                self.processed_ipc_lines = raw.lines().count();
            }
        }
    }

    fn write_host_heartbeat(&mut self, project_root: &Path) {
        if let Ok(dir) = self.resolve_collab_dir(project_root) {
            let hb = PtyHostHeartbeat { pid: std::process::id(), updated_ms: now_epoch_ms() };
            if let Ok(bytes) = serde_json::to_vec(&hb) {
                let _ = atomic_write_private(&dir, "pty-host.json", &bytes);
            }
        }
        self.last_host_heartbeat = Instant::now();
    }

    fn persist_active_screen(&mut self, project_root: &Path, force: bool) {
        let req_ack = self.last_ack_req_id.clone();
        let last_err = self.last_ipc_error.clone();
        let Ok(dir) = self.resolve_collab_dir(project_root) else {
            return;
        };
        let Some(sess) = self.pty_tabs.get_mut(self.active_pty) else {
            if force && (req_ack.is_some() || last_err.is_some()) {
                let empty_snap = PtyScreenSnapshot {
                    session_id: String::new(),
                    title: String::new(),
                    command: String::new(),
                    rows: 0,
                    cols: 0,
                    running: false,
                    exit_code: None,
                    cursor_row: 0,
                    cursor_col: 0,
                    screen_text: String::new(),
                    non_empty_lines: Vec::new(),
                    updated_ms: now_epoch_ms(),
                    last_req_id: req_ack,
                    last_error: last_err,
                };
                if let Ok(bytes) = serde_json::to_vec(&empty_snap) {
                    let _ = atomic_write_private(&dir, "pty-screen.json", &bytes);
                }
            }
            return;
        };
        if !force && sess.last_mirror.elapsed() < Duration::from_millis(120) {
            return;
        }
        sess.last_mirror = Instant::now();
        let snap = sess.snapshot(req_ack, last_err);
        if let Ok(bytes) = serde_json::to_vec(&snap) {
            let _ = atomic_write_private(&dir, "pty-screen.json", &bytes);
        }
    }

    pub fn sync_pty_viewport(&mut self) -> bool {
        let (want_rows, want_cols) = self.desired_pty_size.get();
        if let Some(active) = self.pty_tabs.get_mut(self.active_pty)
            && (active.rows != want_rows.max(4) || active.cols != want_cols.max(12))
        {
            active.resize(want_rows, want_cols);
            return true;
        }
        false
    }

    /// Polls embedded PTY output, incoming MCP `pty-commands.jsonl` requests, host heartbeat,
    /// and worktree-aware Git changes with zero idle file reads. Returns `true` when UI needs redraw.
    pub fn tick(&mut self, project_root: &Path) -> bool {
        let mut dirty = false;
        let mut ack_dirty = false;

        if self.last_host_heartbeat.elapsed() >= Duration::from_millis(1500) {
            self.write_host_heartbeat(project_root);
        }

        // 1. Stat-gated MCP Agent -> TUI PTY command check (zero file reads when idle!).
        if self.last_ipc_poll.elapsed() >= Duration::from_millis(100) {
            self.last_ipc_poll = Instant::now();
            if let Ok(dir) = self.resolve_collab_dir(project_root) {
                let stat = file_len_mtime_ns(&dir.join("pty-commands.jsonl"));
                if stat != self.last_ipc_stat {
                    self.last_ipc_stat = stat;
                    if let Ok(Some(raw)) = read_private_string(&dir, "pty-commands.jsonl") {
                        let lines: Vec<&str> = raw.lines().collect();
                        if lines.len() < self.processed_ipc_lines {
                            self.processed_ipc_lines = 0;
                        }
                        while self.processed_ipc_lines < lines.len() {
                            let line = lines[self.processed_ipc_lines];
                            self.processed_ipc_lines += 1;
                            if let Ok(cmd) = serde_json::from_str::<PtyIpcCommand>(line) {
                                match cmd {
                                    PtyIpcCommand::Open { req_id, command, title, rows, cols } => {
                                        let r = rows.unwrap_or(DEFAULT_PTY_ROWS);
                                        let c = cols.unwrap_or(DEFAULT_PTY_COLS);
                                        match self.open_pty_tab(
                                            project_root,
                                            command.as_deref(),
                                            title.as_deref(),
                                            r,
                                            c,
                                        ) {
                                            Ok(_) => self.last_ipc_error = None,
                                            Err(e) => self.last_ipc_error = Some(e),
                                        }
                                        self.last_ack_req_id = Some(req_id);
                                        ack_dirty = true;
                                        dirty = true;
                                    }
                                    PtyIpcCommand::SendKeys { req_id, session_id, keys } => {
                                        if let Some(ref sid) = session_id
                                            && let Some(pos) = self.pty_tabs.iter().position(|t| &t.id == sid)
                                        {
                                            self.active_pty = pos;
                                        }
                                        let bytes = parse_symbolic_keys(&keys);
                                        if let Some(sess) = self.active_pty_session_mut() {
                                            self.last_ipc_error = sess.write_bytes(&bytes).err();
                                        } else {
                                            self.last_ipc_error =
                                                Some("No open PTY session; call `open_pty_pane` first.".into());
                                        }
                                        self.last_ack_req_id = Some(req_id);
                                        ack_dirty = true;
                                        dirty = true;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // 2. Sync desired viewport dimensions (`TIOCSWINSZ`) & poll all live PTY tabs.
        if self.sync_pty_viewport() {
            dirty = true;
        }
        for sess in &mut self.pty_tabs {
            if sess.poll() {
                dirty = true;
            }
        }
        if self.transition_progress().is_some() {
            dirty = true;
        }
        if dirty || ack_dirty {
            self.persist_active_screen(project_root, ack_dirty);
        }

        // 3. Worktree-aware Git status & unstaged edit check every 2.0s when Git Dock is visible.
        if self.enabled && self.show_git_dock && self.last_git_check.elapsed() >= Duration::from_millis(2000) {
            self.last_git_check = Instant::now();
            let sig = git_quick_signature(project_root);
            let head_or_index_changed = sig != self.last_git_sig;
            self.last_git_sig = sig;
            if self.git.refresh_if_changed(project_root, head_or_index_changed) {
                dirty = true;
            }
        }

        dirty
    }
}

// ============================================================================
// MCP v0.7.0 Agent <-> PTY Bridge Functions (Live TUI + Headless Pool Fallback)
// ============================================================================

fn headless_pty_pool() -> &'static Mutex<HashMap<PathBuf, BentoWorkspace>> {
    static POOL: OnceLock<Mutex<HashMap<PathBuf, BentoWorkspace>>> = OnceLock::new();
    POOL.get_or_init(|| Mutex::new(HashMap::new()))
}

fn live_tui_host_active(dir: &Path) -> bool {
    let Ok(Some(raw)) = read_private_string(dir, "pty-host.json") else {
        return false;
    };
    let Ok(hb) = serde_json::from_str::<PtyHostHeartbeat>(&raw) else {
        return false;
    };
    if hb.pid == std::process::id() || now_epoch_ms().saturating_sub(hb.updated_ms) > PTY_HOST_STALE_MS {
        return false;
    }
    #[cfg(unix)]
    unsafe {
        libc::kill(hb.pid as i32, 0) == 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn append_ipc_command_and_wait(
    project_root: &Path,
    cmd: &PtyIpcCommand,
    req_id: &str,
    settle_ms: u64,
) -> Result<PtyScreenSnapshot, String> {
    let dir = collab_dir(project_root)?;
    {
        let _guard = acquire_collab_lock(&dir)?;
        let path = dir.join("pty-commands.jsonl");
        let mut opts = OpenOptions::new();
        opts.create(true).append(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let mut file = opts.open(&path).map_err(|e| format!("Cannot open pty-commands.jsonl: {e}"))?;
        let mut encoded = serde_json::to_vec(cmd).map_err(|e| e.to_string())?;
        encoded.push(b'\n');
        file.write_all(&encoded).map_err(|e| format!("Cannot write pty command: {e}"))?;
        file.sync_data().ok();

        // Compact command log once > 128 lines.
        if let Ok(f) = fs::File::open(&path) {
            let all: Vec<String> = BufReader::new(f).lines().map_while(Result::ok).collect();
            if all.len() > 160 {
                let tail = all[all.len() - 64..].join("\n") + "\n";
                let _ = atomic_write_private(&dir, "pty-commands.jsonl", tail.as_bytes());
            }
        }
    }

    let deadline = Instant::now() + Duration::from_millis(1_500);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(30));
        if let Ok(Some(raw)) = read_private_string(&dir, "pty-screen.json")
            && let Ok(snap) = serde_json::from_str::<PtyScreenSnapshot>(&raw)
            && snap.last_req_id.as_deref() == Some(req_id)
        {
            if let Some(err) = snap.last_error {
                return Err(err);
            }
            if settle_ms > 0 {
                std::thread::sleep(Duration::from_millis(settle_ms.min(1_000)));
                if let Ok(Some(raw2)) = read_private_string(&dir, "pty-screen.json")
                    && let Ok(snap2) = serde_json::from_str::<PtyScreenSnapshot>(&raw2)
                {
                    return Ok(snap2);
                }
            }
            return Ok(snap);
        }
    }
    mcp_read_pty_screen(project_root)
}

pub fn mcp_open_pty_pane(
    project_root: &Path,
    command: Option<&str>,
    title: Option<&str>,
    rows: Option<u16>,
    cols: Option<u16>,
    settle_ms: u64,
) -> Result<PtyScreenSnapshot, String> {
    let dir = collab_dir(project_root)?;
    if live_tui_host_active(&dir) {
        let req_id = format!("req-{}", uuid::Uuid::new_v4().simple());
        let cmd = PtyIpcCommand::Open {
            req_id: req_id.clone(),
            command: command.map(str::to_owned),
            title: title.map(str::to_owned),
            rows,
            cols,
        };
        return append_ipc_command_and_wait(project_root, &cmd, &req_id, settle_ms);
    }

    let canon = dunce::canonicalize(project_root).unwrap_or_else(|_| project_root.to_path_buf());
    let mut guard = headless_pty_pool().lock().unwrap_or_else(|e| e.into_inner());
    let ws = guard.entry(canon.clone()).or_default();
    ws.open_pty_tab(&canon, command, title, rows.unwrap_or(DEFAULT_PTY_ROWS), cols.unwrap_or(DEFAULT_PTY_COLS))?;
    let wait_until = Instant::now() + Duration::from_millis(settle_ms.clamp(40, 2_000));
    while Instant::now() < wait_until {
        std::thread::sleep(Duration::from_millis(25));
        if let Some(sess) = ws.active_pty_session_mut() {
            sess.poll();
            if !sess.running {
                break;
            }
        }
    }
    ws.persist_active_screen(&canon, true);
    ws.active_pty_session().map(|s| s.snapshot(None, None)).ok_or_else(|| "No active PTY session".into())
}

pub fn mcp_send_pty_keys(
    project_root: &Path,
    keys: &str,
    session_id: Option<&str>,
    settle_ms: u64,
) -> Result<PtyScreenSnapshot, String> {
    let dir = collab_dir(project_root)?;
    if live_tui_host_active(&dir) {
        let req_id = format!("req-{}", uuid::Uuid::new_v4().simple());
        let cmd = PtyIpcCommand::SendKeys {
            req_id: req_id.clone(),
            session_id: session_id.map(str::to_owned),
            keys: keys.to_owned(),
        };
        return append_ipc_command_and_wait(project_root, &cmd, &req_id, settle_ms);
    }

    let canon = dunce::canonicalize(project_root).unwrap_or_else(|_| project_root.to_path_buf());
    let mut guard = headless_pty_pool().lock().unwrap_or_else(|e| e.into_inner());
    let ws = guard
        .get_mut(&canon)
        .ok_or_else(|| "No open PTY pane in this workspace; call `open_pty_pane` first.".to_owned())?;
    if let Some(sid) = session_id
        && let Some(pos) = ws.pty_tabs.iter().position(|t| t.id == sid)
    {
        ws.active_pty = pos;
    }
    let bytes = parse_symbolic_keys(keys);
    let sess = ws.active_pty_session_mut().ok_or_else(|| "No active PTY session".to_owned())?;
    sess.write_bytes(&bytes)?;
    let wait_until = Instant::now() + Duration::from_millis(settle_ms.clamp(40, 2_000));
    while Instant::now() < wait_until {
        std::thread::sleep(Duration::from_millis(25));
        sess.poll();
    }
    ws.persist_active_screen(&canon, true);
    ws.active_pty_session().map(|s| s.snapshot(None, None)).ok_or_else(|| "No active PTY session".into())
}

pub fn mcp_read_pty_screen(project_root: &Path) -> Result<PtyScreenSnapshot, String> {
    let dir = collab_dir(project_root)?;
    if live_tui_host_active(&dir)
        && let Ok(Some(raw)) = read_private_string(&dir, "pty-screen.json")
        && let Ok(snap) = serde_json::from_str::<PtyScreenSnapshot>(&raw)
        && !snap.session_id.is_empty()
    {
        return Ok(snap);
    }
    let canon = dunce::canonicalize(project_root).unwrap_or_else(|_| project_root.to_path_buf());
    if let Ok(mut guard) = headless_pty_pool().lock()
        && let Some(ws) = guard.get_mut(&canon)
        && let Some(sess) = ws.active_pty_session_mut()
    {
        sess.poll();
        let snap = sess.snapshot(None, None);
        ws.persist_active_screen(&canon, true);
        return Ok(snap);
    }
    let Some(raw) = read_private_string(&dir, "pty-screen.json")? else {
        return Err("No active PTY pane yet. Call `open_pty_pane` or run `/term` in Coldwave.".into());
    };
    let snap: PtyScreenSnapshot = serde_json::from_str(&raw).map_err(|e| format!("Corrupt pty-screen.json: {e}"))?;
    if snap.session_id.is_empty() {
        return Err("No active PTY pane yet. Call `open_pty_pane` or run `/term` in Coldwave.".into());
    }
    Ok(snap)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn symbolic_keys_and_ansi_truecolor_pty_session_roundtrip() {
        let parsed = parse_symbolic_keys("<Up><Right><Space>r<Enter><Ctrl+C>");
        assert_eq!(parsed, b"\x1b[A\x1b[C r\r\x03");

        let tmp = tempfile::tempdir().unwrap();
        // Interactive mini-game loop in Python: prints RGB banner, reads 1 key, prints score!
        let cmd = "python3 -u -c 'import sys, tty; tty.setraw(sys.stdin.fileno()); sys.stdout.write(\"\\x1b[38;2;86;194;255mS N A K E\\x1b[0m Score: 42\\r\\n\"); sys.stdout.flush(); ch = sys.stdin.read(1); sys.stdout.write(\"PAUSED_OK Score: 43\\r\\n\" if ch == \" \" else \"OTHER\\r\\n\"); sys.stdout.flush()'";
        let snap1 = mcp_open_pty_pane(tmp.path(), Some(cmd), Some("Snake Demo"), Some(20), Some(60), 250).unwrap();
        assert!(snap1.screen_text.contains("S N A K E"), "got: {}", snap1.screen_text);
        assert!(snap1.screen_text.contains("Score: 42"));

        let snap2 = mcp_send_pty_keys(tmp.path(), "<Space>", Some(&snap1.session_id), 250).unwrap();
        assert!(snap2.screen_text.contains("PAUSED_OK Score: 43"), "got: {}", snap2.screen_text);

        let snap3 = mcp_read_pty_screen(tmp.path()).unwrap();
        assert!(snap3.screen_text.contains("PAUSED_OK Score: 43"));
    }

    #[test]
    fn git_worktree_dock_stages_commits_and_stashes_cleanly() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        Command::new("git").args(["init", "-b", "main"]).current_dir(root).output().unwrap();
        Command::new("git").args(["config", "user.email", "z@example.com"]).current_dir(root).output().unwrap();
        Command::new("git").args(["config", "user.name", "Tester"]).current_dir(root).output().unwrap();

        fs::create_dir_all(root.join("demo")).unwrap();
        fs::write(root.join("demo/snake.mjs"), "const WIDTH = 24;\n").unwrap();
        Command::new("git").args(["add", "."]).current_dir(root).output().unwrap();
        Command::new("git").args(["commit", "-m", "Initial commit"]).current_dir(root).output().unwrap();

        fs::write(root.join("demo/snake.mjs"), "let WIDTH = 24;\nlet HEIGHT = 14;\n").unwrap();

        let mut dock = GitDockState::default();
        dock.refresh(root);
        assert!(dock.is_repo);
        assert_eq!(dock.branch, "main");
        assert_eq!(dock.files.len(), 1);
        assert_eq!(dock.files[0].path, "demo/snake.mjs");
        assert!(dock.diff_lines.iter().any(|l| l.contains("+let WIDTH = 24;")));

        // Stage via Space (`toggle_stage_selected`), then unstage, then stash & pop, then commit!
        let msg = dock.toggle_stage_selected(root).unwrap();
        assert!(msg.contains("Staged"));
        assert!(dock.files[0].is_staged());

        let msg_unstage = dock.toggle_stage_selected(root).unwrap();
        assert!(msg_unstage.contains("Unstaged"));
        assert!(!dock.files[0].is_staged());

        dock.stash_push(root).unwrap();
        assert!(dock.files.is_empty());
        assert_eq!(dock.stash_count, 1);

        dock.stash_pop(root).unwrap();
        assert_eq!(dock.files.len(), 1);

        let commit_msg = dock.commit(root, "Update snake dimensions").unwrap();
        assert!(commit_msg.contains("Update snake dimensions"));
        assert!(dock.files.is_empty());
        assert_eq!(dock.recent_commits[0].subject, "Update snake dimensions");
        assert!(!dock.recent_commits[0].hash.is_empty());

        // Linked git worktree (`git worktree add`) + unstaged edit auto-detection via `refresh_if_changed`
        let wt_parent = tempfile::tempdir().unwrap();
        let wt_path = wt_parent.path().join("linked-wt");
        Command::new("git")
            .args(["worktree", "add", "-b", "feat/wt-test", wt_path.to_str().unwrap()])
            .current_dir(root)
            .output()
            .unwrap();
        let mut wt_dock = GitDockState::default();
        assert!(wt_dock.refresh_if_changed(&wt_path, true));
        assert!(wt_dock.is_repo);
        assert_eq!(wt_dock.branch, "feat/wt-test");
        assert!(wt_dock.files.is_empty());
        assert!(!wt_dock.refresh_if_changed(&wt_path, false), "unchanged worktree must skip redundant refresh");

        // Unstaged edit (no `git add`!) must be picked up by `refresh_if_changed`
        fs::write(wt_path.join("demo/snake.mjs"), "let WIDTH = 32;\n").unwrap();
        assert!(wt_dock.refresh_if_changed(&wt_path, false), "unstaged edit in linked worktree must be detected");
        assert_eq!(wt_dock.files.len(), 1);
        assert!(wt_dock.diff_lines.iter().any(|l| l.contains("+let WIDTH = 32;")));

        // Strict single-cell non-emoji glyph invariant for all PTY tab icons
        for sample in
            [None, Some("node app.mjs"), Some("pnpm dev"), Some("cargo test"), Some("python3 x.py"), Some("git status")]
        {
            let (icon, _) = pty_icon_and_label(sample);
            assert_eq!(unicode_width::UnicodeWidthStr::width(icon), 1, "icon {icon:?} must be 1 cell");
            assert_ne!(icon, "⚙", "must never use ambiguous-width gear glyph");
        }
    }
}
