mod app;
mod backend;
mod bento;
mod collab;
mod control;
mod crew;
mod harness;
mod intel;
mod onboard;
mod routes;
mod runtime;
mod storage;
mod transcript;
mod ui;
mod version;
mod workflow;

use std::{
    ffi::OsString,
    io::{self, IsTerminal},
    path::PathBuf,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, bail};
use crossterm::{
    event::{
        self, DisableBracketedPaste, DisableMouseCapture, EnableBracketedPaste, EnableMouseCapture, Event,
        KeyboardEnhancementFlags, MouseEventKind, PopKeyboardEnhancementFlags, PushKeyboardEnhancementFlags,
    },
    execute,
    terminal::{BeginSynchronizedUpdate, EndSynchronizedUpdate},
};
use runtime::RuntimeCommand;
use storage::{ComposerState, Storage};

use version::TERMINAL_VERSION;

const HELP: &str = "Coldwave terminal — local agent sessions, with or without the IDE\n\nUsage: coldwave-agent [PROJECT] [--agent codex|cursor|claude|opencode|copilot|gemini] [--bento|--classic] [--onboard] [-w|--worktree] [-c|--continue] [-r|--resume [ID_OR_QUERY]] [-l|--list] [-p|--print PROMPT] [--bg] [--serve] [--attach|--host-status] [--send [SESSION] PROMPT [--steer]] [--takeover] [--watch-pr] [--max-cost USD] [--max-turns N] [--timeout SECS] [--export FILE] [--sandbox [workspace|readonly|off]] [--mcp-code-intel] [--mcp-config FILE] [--verify CMD] [--json] [--theme dark|light] [--data-dir DIR]\n       coldwave agent [PROJECT] [options...]\n       coldwave-agent --help | --version\n\nThe project defaults to the current directory. Sessions use private CLI storage.\nOpens Bento Studio (Agent + Git Changes + Live Truecolor PTY) by default; pass --classic (/bento off) for single-pane Zen mode or --bento to force Studio.\nUse --onboard (/onboard, /doctor) for the interactive setup wizard & multimodal drag/paste tour.\nUse -w / --worktree to isolate new tasks in dedicated `agent/<slug>` git worktrees (/changes & /apply merge back).\nUse -c / --continue to reopen the latest session, -r / --resume (Ctrl+S / /sessions) to pick across harnesses, or -l / --list [--json] to inspect saved sessions.\nUse --serve [--bg] for a persistent workspace host daemon, --attach (-a) to open a live TUI over control.sock (/detach leaves daemon running), --host-status [--json] to inspect, or --send [SESSION] PROMPT [--steer] to message a live session.\nUse --max-cost / --max-turns / --timeout for session guardrails, --export <path.md|path.html> for secret-redacted replays, --sandbox for Seatbelt workspace isolation, or --watch-pr to repair failing CI.\nUse -p / --print PROMPT (add --bg to detach in background, --json for JSON) for non-interactive runs; non-TTY approvals fail closed.\nEmits OSC 7501 program status in supported terminals (Rex, Kitty, Ghostty, Herdr, cmux, Fut); set COLDWAVE_OSC7501=0 to disable.\nOpening history never sends a prompt; interrupted submissions are never replayed.\n";

fn osc7501_enabled() -> bool {
    !matches!(std::env::var("COLDWAVE_OSC7501").ok().as_deref(), Some("0" | "false" | "off"))
}

fn sanitize_osc7501_msg(raw: &str) -> Option<String> {
    let mut out = String::with_capacity(raw.len().min(120));
    for ch in raw.chars() {
        if ch == '\n' || ch == '\r' || ch == '\t' {
            if !out.ends_with(' ') && !out.is_empty() {
                out.push(' ');
            }
            continue;
        }
        if ch.is_control() {
            continue;
        }
        if out.len() + ch.len_utf8() > 120 {
            break;
        }
        out.push(ch);
    }
    let trimmed = out.trim();
    if trimmed.is_empty() { None } else { Some(trimmed.to_owned()) }
}

fn encode_osc7501(status: &app::ProgramStatus) -> String {
    use base64::{Engine as _, engine::general_purpose::STANDARD};
    let (state, kind) = match status.state {
        app::ProgramState::Idle => ("idle", None),
        app::ProgramState::Working => ("working", None),
        app::ProgramState::BlockedPermission => ("blocked", Some("permission")),
        app::ProgramState::BlockedQuestion => ("blocked", Some("question")),
        app::ProgramState::BlockedAuth => ("blocked", Some("auth")),
        app::ProgramState::Done => ("done", None),
        app::ProgramState::Error => ("error", None),
    };
    let mut payload = format!("state={state}");
    if let Some(kind) = kind {
        payload.push_str(":kind=");
        payload.push_str(kind);
    }
    payload.push_str(":app=coldwave");
    if let Some(msg) = status.msg.as_deref().and_then(sanitize_osc7501_msg) {
        payload.push_str(":msg=");
        payload.push_str(&STANDARD.encode(msg.as_bytes()));
    }
    format!("\x1b]7501;{payload}\x1b\\")
}

const OSC7501_CLEAR: &str = "\x1b]7501;state=clear\x1b\\";

struct Osc7501Emitter {
    enabled: bool,
    last: Option<app::ProgramStatus>,
}

impl Osc7501Emitter {
    fn new(enabled: bool) -> Self {
        Self { enabled, last: None }
    }

    fn emit(&mut self, status: app::ProgramStatus) {
        if !self.enabled || self.last.as_ref() == Some(&status) {
            return;
        }
        let seq = encode_osc7501(&status);
        let _ = io::Write::write_all(&mut io::stdout(), seq.as_bytes());
        let _ = io::Write::flush(&mut io::stdout());
        self.last = Some(status);
    }

    fn clear(&mut self) {
        if !self.enabled || self.last.is_none() {
            return;
        }
        let _ = io::Write::write_all(&mut io::stdout(), OSC7501_CLEAR.as_bytes());
        let _ = io::Write::flush(&mut io::stdout());
        self.last = None;
    }
}

fn install_panic_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if osc7501_enabled() && io::stdout().is_terminal() {
            let _ = io::Write::write_all(&mut io::stdout(), OSC7501_CLEAR.as_bytes());
        }
        let _ = execute!(io::stdout(), EndSynchronizedUpdate, DisableMouseCapture, DisableBracketedPaste);
        ratatui::restore();
        default(info);
    }));
}

#[derive(Debug, PartialEq, Default)]
struct Options {
    project: PathBuf,
    provider: Option<String>,
    data_dir: Option<PathBuf>,
    theme: Option<app::ThemeMode>,
    startup: Option<app::StartupSession>,
    print_prompt: Option<String>,
    list_sessions: bool,
    json: bool,
    worktree: bool,
    background: bool,
    mcp_config: Option<PathBuf>,
    verify_hook: Option<String>,
    mcp_code_intel: bool,
    serve: bool,
    attach: bool,
    host_status: bool,
    send_request: Option<(Option<String>, String)>,
    steer: bool,
    takeover: bool,
    prune_worktrees: bool,
    force: bool,
    max_cost_usd: Option<f64>,
    max_turns: Option<u32>,
    timeout_secs: Option<u64>,
    export_path: Option<PathBuf>,
    sandbox: Option<workflow::SandboxMode>,
    watch_pr: bool,
    onboard: bool,
    bento: bool,
    classic: bool,
}

fn options(mut args: impl Iterator<Item = OsString>) -> Result<Option<Options>> {
    let Some(command) = args.next() else {
        print!("{HELP}");
        return Ok(None);
    };
    if command == "--help" || command == "-h" {
        print!("{HELP}");
        return Ok(None);
    }
    if command == "--version" || command == "-V" {
        println!("coldwave terminal {TERMINAL_VERSION}");
        return Ok(None);
    }
    if command != "agent" {
        bail!("Unknown command {}. Use coldwave agent or --help.", command.to_string_lossy())
    }
    let mut result = Options { project: PathBuf::from("."), ..Default::default() };
    let mut project_set = false;
    let mut peekable = args.peekable();
    while let Some(arg) = peekable.next() {
        if arg == "--help" || arg == "-h" {
            print!("{HELP}");
            return Ok(None);
        }
        if arg == "--version" || arg == "-V" {
            println!("coldwave terminal {TERMINAL_VERSION}");
            return Ok(None);
        }
        if arg == "--agent" {
            let value = peekable
                .next()
                .context("--agent needs codex, cursor, claude, opencode, copilot or gemini")?
                .into_string()
                .map_err(|_| anyhow::anyhow!("Agent name must be valid text"))?;
            if !harness::is_supported_provider(&value) {
                bail!("Unsupported agent {value}; choose codex, cursor, claude, opencode, copilot or gemini")
            }
            result.provider = Some(value);
        } else if arg == "--worktree" || arg == "-w" {
            result.worktree = true;
        } else if arg == "--bg" || arg == "--background" {
            result.background = true;
        } else if arg == "--mcp-code-intel" {
            result.mcp_code_intel = true;
        } else if arg == "--serve" {
            result.serve = true;
        } else if arg == "--attach" || arg == "-a" {
            result.attach = true;
        } else if arg == "--host-status" {
            result.host_status = true;
        } else if arg == "--steer" {
            result.steer = true;
        } else if arg == "--takeover" {
            result.takeover = true;
        } else if arg == "--prune-worktrees" {
            result.prune_worktrees = true;
        } else if arg == "--force" {
            result.force = true;
        } else if arg == "--watch-pr" {
            result.watch_pr = true;
        } else if arg == "--onboard" {
            result.onboard = true;
        } else if arg == "--bento" {
            result.bento = true;
            result.classic = false;
        } else if arg == "--classic" || arg == "--no-bento" {
            result.classic = true;
            result.bento = false;
        } else if arg == "--max-cost" {
            let raw = peekable
                .next()
                .context("--max-cost needs a positive USD amount (e.g. 2.50)")?
                .into_string()
                .map_err(|_| anyhow::anyhow!("--max-cost must be UTF-8"))?;
            let clean = raw.trim().trim_start_matches('$');
            let val: f64 = clean.parse().map_err(|_| anyhow::anyhow!("Invalid --max-cost amount: {raw}"))?;
            if !val.is_finite() || val <= 0.0 {
                bail!("--max-cost must be > 0");
            }
            result.max_cost_usd = Some(val);
        } else if arg == "--max-turns" {
            let raw = peekable
                .next()
                .context("--max-turns needs a positive integer")?
                .into_string()
                .map_err(|_| anyhow::anyhow!("--max-turns must be UTF-8"))?;
            let val: u32 = raw.trim().parse().map_err(|_| anyhow::anyhow!("Invalid --max-turns: {raw}"))?;
            if val == 0 {
                bail!("--max-turns must be >= 1");
            }
            result.max_turns = Some(val);
        } else if arg == "--timeout" {
            let raw = peekable
                .next()
                .context("--timeout needs seconds or duration (e.g. 300, 10m, 1h)")?
                .into_string()
                .map_err(|_| anyhow::anyhow!("--timeout must be UTF-8"))?;
            let secs = workflow::parse_duration_secs(&raw).map_err(|e| anyhow::anyhow!("{e}"))?;
            result.timeout_secs = Some(secs);
        } else if arg == "--export" {
            result.export_path = Some(peekable.next().context("--export needs an output .md or .html path")?.into());
        } else if arg == "--sandbox" {
            let maybe_mode = peekable
                .peek()
                .and_then(|next| next.to_str())
                .filter(|next| !next.starts_with('-'))
                .and_then(workflow::SandboxMode::parse);
            if let Some(m) = maybe_mode {
                let _ = peekable.next();
                result.sandbox = Some(m);
            } else {
                result.sandbox = Some(workflow::SandboxMode::WorkspaceWrite);
            }
        } else if let Some(mode_str) = arg.to_str().and_then(|s| s.strip_prefix("--sandbox=")) {
            let Some(m) = workflow::SandboxMode::parse(mode_str) else {
                bail!("Unsupported --sandbox mode `{mode_str}`; choose workspace, readonly, or off");
            };
            result.sandbox = Some(m);
        } else if arg == "--send" {
            let first = peekable
                .next()
                .context("--send needs [SESSION] <PROMPT>")?
                .into_string()
                .map_err(|_| anyhow::anyhow!("--send argument must be valid UTF-8 text"))?;
            let maybe_second =
                peekable.peek().and_then(|next| next.to_str()).filter(|next| !next.starts_with('-')).map(str::to_owned);
            if let Some(second) = maybe_second {
                let _ = peekable.next();
                result.send_request = Some((Some(first), second));
            } else {
                result.send_request = Some((None, first));
            }
        } else if arg == "--mcp-config" {
            result.mcp_config = Some(peekable.next().context("--mcp-config needs a JSON file path")?.into());
        } else if arg == "--verify" {
            let value = peekable
                .next()
                .context("--verify needs a shell command")?
                .into_string()
                .map_err(|_| anyhow::anyhow!("Verify command must be valid UTF-8 text"))?;
            result.verify_hook = Some(value);
        } else if arg == "--continue" || arg == "-c" {
            result.startup = Some(app::StartupSession::Latest);
        } else if arg == "--resume" || arg == "-r" {
            let maybe_query = peekable
                .peek()
                .and_then(|next| next.to_str())
                .filter(|next| !next.starts_with('-') && (project_set || !std::path::Path::new(next).is_dir()))
                .map(str::to_owned);
            if let Some(query) = maybe_query {
                let _ = peekable.next();
                result.startup = Some(app::StartupSession::Match(query));
            } else {
                result.startup = Some(app::StartupSession::Picker);
            }
        } else if let Some(query) = arg.to_str().and_then(|s| s.strip_prefix("--resume=")) {
            if query.trim().is_empty() {
                result.startup = Some(app::StartupSession::Picker);
            } else {
                result.startup = Some(app::StartupSession::Match(query.to_owned()));
            }
        } else if arg == "--print" || arg == "-p" {
            let value = peekable
                .next()
                .context("--print needs a prompt string")?
                .into_string()
                .map_err(|_| anyhow::anyhow!("Prompt must be valid UTF-8 text"))?;
            result.print_prompt = Some(value);
        } else if arg == "--list" || arg == "-l" {
            result.list_sessions = true;
        } else if arg == "--json" {
            result.json = true;
        } else if arg == "--theme" {
            let value = peekable
                .next()
                .context(
                    "--theme needs a theme name (dark, light, harbor-night, solarized-dark, solarized-light, dark-hc)",
                )?
                .into_string()
                .map_err(|_| anyhow::anyhow!("Theme must be valid text"))?;
            let Some(theme) = app::ThemeMode::parse(&value) else {
                bail!(
                    "Unsupported theme {value}; choose dark, light, harbor-night, solarized-dark, solarized-light, or dark-hc"
                );
            };
            result.theme = Some(theme);
        } else if arg == "--data-dir" {
            result.data_dir = Some(peekable.next().context("--data-dir needs a directory")?.into());
        } else if arg.to_string_lossy().starts_with('-') {
            bail!("Unknown option {}; use --help", arg.to_string_lossy());
        } else if project_set {
            bail!("Only one project can be opened at a time");
        } else {
            result.project = arg.into();
            project_set = true;
        }
    }
    Ok(Some(result))
}

fn should_push_keyboard_enhancement() -> bool {
    if !io::stdout().is_terminal()
        || matches!(std::env::var("COLDWAVE_NO_KITTY_KBD").ok().as_deref(), Some("1" | "true" | "yes"))
    {
        return false;
    }
    if std::env::var_os("KITTY_WINDOW_ID").is_some() || std::env::var_os("GHOSTTY_RESOURCES_DIR").is_some() {
        return true;
    }
    std::env::var("TERM_PROGRAM").is_ok_and(|tp| {
        matches!(tp.as_str(), "WarpTerminal" | "ghostty" | "WezTerm" | "iTerm.app" | "vscode" | "Cursor")
    })
}

struct TerminalGuard {
    keyboard_enhanced: bool,
}
impl TerminalGuard {
    fn enter() -> Result<(Self, ratatui::DefaultTerminal)> {
        let keyboard_enhanced = should_push_keyboard_enhancement();
        let guard = Self { keyboard_enhanced };
        let terminal = ratatui::try_init().context("Cannot initialize terminal")?;
        execute!(io::stdout(), EnableBracketedPaste, EnableMouseCapture)?;
        if keyboard_enhanced {
            let _ = execute!(
                io::stdout(),
                PushKeyboardEnhancementFlags(KeyboardEnhancementFlags::DISAMBIGUATE_ESCAPE_CODES)
            );
        }
        Ok((guard, terminal))
    }
}
impl Drop for TerminalGuard {
    fn drop(&mut self) {
        if self.keyboard_enhanced {
            let _ = execute!(io::stdout(), PopKeyboardEnhancementFlags);
        }
        let _ = execute!(io::stdout(), EndSynchronizedUpdate, DisableMouseCapture, DisableBracketedPaste);
        ratatui::restore();
    }
}

fn run_list_sessions(
    project: &std::path::Path,
    data_dir: Option<PathBuf>,
    provider_filter: Option<&str>,
    json_mode: bool,
) -> Result<()> {
    let sessions = Storage::list_sessions(project, data_dir, provider_filter)?;
    if json_mode {
        println!("{}", serde_json::to_string_pretty(&sessions)?);
        return Ok(());
    }
    if sessions.is_empty() {
        println!("No saved sessions for {}.", project.display());
        return Ok(());
    }
    println!("{:<12} {:<10} {:<10} {:>7}  TITLE", "ID", "AGENT", "STATUS", "ENTRIES");
    for s in sessions {
        let short_id: String = s.id.chars().take(10).collect();
        let clean_title: String = s.title.chars().map(|c| if c.is_control() { ' ' } else { c }).take(64).collect();
        println!("{:<12} {:<10} {:<10} {:>7}  {}", short_id, s.provider, s.status, s.entries, clean_title);
    }
    Ok(())
}

fn normalize_standalone_argv<I, S>(argv: I) -> Vec<OsString>
where
    I: IntoIterator<Item = S>,
    S: Into<OsString>,
{
    let mut iter = argv.into_iter().map(Into::into);
    let program = iter.next().unwrap_or_default();
    let mut rest: Vec<OsString> = iter.collect();
    if rest.first().and_then(|a| a.to_str()) == Some("--cli") {
        rest.remove(0);
    }
    let is_agent_binary = PathBuf::from(&program)
        .file_stem()
        .and_then(|s| s.to_str())
        .is_some_and(|stem| stem.eq_ignore_ascii_case("coldwave-agent") || stem.ends_with("-agent"));

    match rest.first().and_then(|a| a.to_str()) {
        Some("--help" | "-h" | "--version" | "-V" | "agent") => rest,
        None if is_agent_binary => vec![OsString::from("agent")],
        Some(_) if is_agent_binary => {
            let mut out = Vec::with_capacity(rest.len() + 1);
            out.push(OsString::from("agent"));
            out.extend(rest);
            out
        }
        Some(flag) if flag.starts_with('-') => {
            let mut out = Vec::with_capacity(rest.len() + 1);
            out.push(OsString::from("agent"));
            out.extend(rest);
            out
        }
        _ => rest,
    }
}

pub fn run_from_argv<I, S>(argv: I) -> Result<()>
where
    I: IntoIterator<Item = S>,
    S: Into<OsString>,
{
    run_from_args(normalize_standalone_argv(argv))
}

pub fn run_from_args<I, S>(args: I) -> Result<()>
where
    I: IntoIterator<Item = S>,
    S: Into<OsString>,
{
    install_panic_hook();
    let Some(options) = options(args.into_iter().map(Into::into))? else { return Ok(()) };
    collab::set_process_data_root(options.data_dir.clone());
    let project = dunce::canonicalize(&options.project).context("Project does not exist")?;
    if !project.is_dir() {
        bail!("Project must be a directory")
    }
    if options.mcp_code_intel {
        return intel::run_stdio_mcp_server(&project);
    }
    if options.list_sessions {
        return run_list_sessions(&project, options.data_dir, options.provider.as_deref(), options.json);
    }
    if options.host_status {
        return run_host_status(&project, options.data_dir, options.json);
    }
    if options.takeover {
        return run_control_takeover(&project, options.data_dir, options.json);
    }
    if let Some((session, prompt)) = options.send_request {
        return run_control_send(&project, options.data_dir, session, prompt, options.steer, options.json);
    }
    if options.prune_worktrees {
        return run_prune_worktrees(&project, options.data_dir, options.force, options.json);
    }
    let is_tty = io::stdin().is_terminal() && io::stdout().is_terminal();
    if options.attach {
        if !is_tty || options.json {
            return run_host_status(&project, options.data_dir, options.json);
        }
        let state_dir = Storage::project_dir(&project, options.data_dir)?;
        let theme = options.theme.unwrap_or_else(app::ThemeMode::detect_default);
        let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
        return runtime.block_on(run_attached_tui(project, state_dir, theme));
    }
    if options.background {
        if options.serve {
            return spawn_detached_daemon(&project, &options);
        }
        let Some(ref prompt) = options.print_prompt else {
            bail!("--bg requires -p / --print \"<prompt>\" or --serve to launch a detached background run.");
        };
        return spawn_detached_background(&project, &options, prompt);
    }
    if options.print_prompt.is_none() && !options.serve && !options.watch_pr && !is_tty {
        bail!(
            "An interactive terminal is required (or pass -p / --print \"<prompt>\", --serve, --watch-pr, or -l / --list)."
        );
    }
    let custom_data_dir = options.data_dir.clone();
    let global_prefs = Storage::load_global_preferences(custom_data_dir.clone());
    let storage = if options.serve {
        Storage::open(&project, options.data_dir.clone()).with_context(|| {
            format!(
                "A workspace host or primary terminal is already active for {} · connect with `coldwave agent --attach` or open a normal parallel terminal without `--serve`",
                project.display()
            )
        })?
    } else {
        Storage::open_multi_terminal(&project, options.data_dir.clone())?
    };
    let log = storage.open_log()?;
    let _ = tracing_subscriber::fmt().with_ansi(false).with_max_level(tracing::Level::WARN).with_writer(log).try_init();
    let saved = storage.load_composer()?;
    let provider = options.provider.unwrap_or_else(|| {
        if !saved.provider.is_empty() {
            saved.provider.clone()
        } else if let Some(ref pref_p) = global_prefs.default_provider
            && harness::is_supported_provider(pref_p)
        {
            pref_p.clone()
        } else {
            "codex".into()
        }
    });
    let theme = options
        .theme
        .or_else(|| saved.theme.as_deref().and_then(app::ThemeMode::parse))
        .or_else(|| global_prefs.theme.as_deref().and_then(app::ThemeMode::parse))
        .unwrap_or_else(app::ThemeMode::detect_default);
    let budget = workflow::SessionBudget {
        max_cost_usd: options.max_cost_usd,
        max_turns: options.max_turns,
        timeout_secs: options.timeout_secs,
    };
    let effective_worktree = options.worktree || global_prefs.default_worktree;
    let sandbox = options
        .sandbox
        .or_else(|| global_prefs.default_sandbox.as_deref().and_then(workflow::SandboxMode::parse))
        .unwrap_or(workflow::SandboxMode::Off);
    let no_onboard_env = std::env::var("COLDWAVE_NO_ONBOARD").ok().as_deref() == Some("1");
    let auto_onboard = options.onboard
        || (custom_data_dir.is_none()
            && global_prefs.onboarded_version.is_none()
            && options.startup.is_none()
            && !no_onboard_env);
    // Launch directly into Bento Studio on real interactive runs unless user opted into `--classic` or saved Classic mode!
    let start_bento = if options.classic {
        false
    } else if options.bento {
        true
    } else if custom_data_dir.is_none() {
        global_prefs.bento_studio.unwrap_or(true)
    } else {
        false
    };
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
    let result = if options.serve {
        runtime.block_on(run_daemon(
            project,
            &storage,
            provider,
            effective_worktree,
            options.mcp_config,
            options.verify_hook,
            options.json,
            budget,
            sandbox,
        ))
    } else if options.watch_pr {
        runtime.block_on(run_watch_pr(
            project,
            &storage,
            provider,
            options.json,
            effective_worktree,
            options.mcp_config,
            options.verify_hook,
            budget,
            sandbox,
            options.export_path,
        ))
    } else if let Some(prompt) = options.print_prompt {
        runtime.block_on(run_headless(
            project,
            &storage,
            provider,
            prompt,
            options.json,
            effective_worktree,
            options.mcp_config,
            options.verify_hook,
            budget,
            sandbox,
            options.export_path,
        ))
    } else {
        runtime.block_on(run(
            project,
            &storage,
            saved,
            provider,
            theme,
            options.startup,
            effective_worktree,
            options.mcp_config,
            options.verify_hook,
            budget,
            sandbox,
            options.export_path,
            auto_onboard,
            options.onboard,
            start_bento,
            custom_data_dir,
        ))
    };
    // Retain the store lock until all detached provider jobs have been cancelled.
    drop(runtime);
    intel::shutdown_lsp_pool();
    result
}

fn spawn_detached_background(project: &std::path::Path, options: &Options, prompt: &str) -> Result<()> {
    use std::process::{Command, Stdio};
    let exe = std::env::current_exe().context("Cannot locate current executable for detached run")?;
    let logs_dir = options.data_dir.clone().unwrap_or_else(|| std::env::temp_dir().join("coldwave-bg"));
    std::fs::create_dir_all(&logs_dir).context("Cannot create background log directory")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&logs_dir, std::fs::Permissions::from_mode(0o700));
    }
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let log_path = logs_dir.join(format!("bg-{ts}.log"));
    let log_file = std::fs::File::create(&log_path).context("Cannot create detached log file")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = log_file.set_permissions(std::fs::Permissions::from_mode(0o600));
    }
    let err_file = log_file.try_clone().context("Cannot clone detached log handle")?;

    let mut cmd = Command::new(exe);
    if std::env::args_os().nth(1).is_some_and(|a| a == "--cli") {
        cmd.arg("--cli");
    }
    cmd.arg("agent").arg(project).arg("-p").arg(prompt);
    if let Some(ref p) = options.provider {
        cmd.arg("--agent").arg(p);
    }
    if options.worktree {
        cmd.arg("--worktree");
    }
    if let Some(ref d) = options.data_dir {
        cmd.arg("--data-dir").arg(d);
    }
    if let Some(ref m) = options.mcp_config {
        cmd.arg("--mcp-config").arg(m);
    }
    if let Some(ref v) = options.verify_hook {
        cmd.arg("--verify").arg(v);
    }
    if let Some(cost) = options.max_cost_usd {
        cmd.arg("--max-cost").arg(format!("{cost:.4}"));
    }
    if let Some(turns) = options.max_turns {
        cmd.arg("--max-turns").arg(turns.to_string());
    }
    if let Some(secs) = options.timeout_secs {
        cmd.arg("--timeout").arg(secs.to_string());
    }
    if let Some(ref exp) = options.export_path {
        cmd.arg("--export").arg(exp);
    }
    if let Some(sb) = options.sandbox {
        cmd.arg("--sandbox").arg(sb.label());
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::from(log_file)).stderr(Stdio::from(err_file));
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }
    let child = cmd.spawn().context("Failed to spawn detached background agent")?;
    let pid = child.id();
    if options.json {
        println!(
            "{}",
            serde_json::json!({
                "status": "detached",
                "pid": pid,
                "log": log_path,
                "project": project,
            })
        );
    } else {
        println!("Detached background agent started (PID {pid})");
        println!("  Log:     {}", log_path.display());
        println!("  Inspect: coldwave agent {} --list", project.display());
        println!("  Reopen:  coldwave agent {} -c", project.display());
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run_watch_pr(
    project: PathBuf,
    storage: &Storage,
    provider: String,
    json_mode: bool,
    worktree: bool,
    mcp_config: Option<PathBuf>,
    verify_hook: Option<String>,
    budget: workflow::SessionBudget,
    sandbox: workflow::SandboxMode,
    export_path: Option<PathBuf>,
) -> Result<()> {
    let max_attempts = budget.max_turns.unwrap_or(3).clamp(1, 8);
    for attempt in 1..=max_attempts {
        let proj_clone = project.clone();
        let report = tokio::task::spawn_blocking(move || workflow::inspect_branch_ci_failures(&proj_clone))
            .await
            .map_err(|e| anyhow::anyhow!("CI inspector worker failed: {e}"))?
            .map_err(|e| anyhow::anyhow!("{e}"))?;
        if report.all_green {
            if json_mode {
                println!(
                    "{}",
                    serde_json::json!({ "type": "watch_pr", "ok": true, "branch": report.branch, "provider": report.provider, "attempt": attempt })
                );
            } else {
                println!("✓ CI is green on branch `{}` ({}).", report.branch, report.provider);
            }
            return Ok(());
        }
        if report.failed_jobs.is_empty() && report.pending {
            if !json_mode {
                println!(
                    "CI still running on `{}` — polling again in 15s (attempt {attempt}/{max_attempts})…",
                    report.branch
                );
            }
            tokio::time::sleep(Duration::from_secs(15)).await;
            continue;
        }
        let repair_prompt = workflow::build_ci_repair_prompt(&report);
        if !json_mode {
            println!(
                "✕ CI failing on `{}` ({}) — running automated repair attempt {attempt}/{max_attempts}…",
                report.branch,
                report.failed_jobs.join(", ")
            );
        }
        run_headless(
            project.clone(),
            storage,
            provider.clone(),
            repair_prompt,
            json_mode,
            worktree,
            mcp_config.clone(),
            verify_hook.clone(),
            budget.clone(),
            sandbox,
            export_path.clone(),
        )
        .await?;
        return Ok(());
    }
    bail!("--watch-pr reached maximum attempts ({max_attempts}) without green CI.")
}

#[allow(clippy::too_many_arguments)]
async fn run_headless(
    project: PathBuf,
    storage: &Storage,
    provider: String,
    prompt: String,
    json_mode: bool,
    worktree: bool,
    mcp_config: Option<PathBuf>,
    verify_hook: Option<String>,
    budget: workflow::SessionBudget,
    sandbox: workflow::SandboxMode,
    export_path: Option<PathBuf>,
) -> Result<()> {
    use ide_agent::{AgentEntry, AgentEvent, AgentStatus};
    use io::Write;

    if prompt.trim().is_empty() {
        bail!("Headless --print prompt must not be empty");
    }
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);
    let expanded_prompt = if let Some(rest) = prompt.trim().strip_prefix('/') {
        let (name, args) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
        let skills = harness::discover_skills(&project, home.as_deref());
        skills
            .iter()
            .find(|s| s.name == name && provider != "claude")
            .map(|s| s.expand_prompt(args))
            .unwrap_or_else(|| prompt.clone())
    } else {
        prompt.clone()
    };
    let mut temp_app = app::App::new(project.display().to_string());
    temp_app.draft.replace(expanded_prompt.clone());
    let prompt_files: Vec<PathBuf> = temp_app.draft_mentions().into_iter().map(|rel| project.join(rel)).collect();
    drop(temp_app);

    let mut osc = Osc7501Emitter::new(!json_mode && osc7501_enabled() && io::stdout().is_terminal());
    osc.emit(app::ProgramStatus { state: app::ProgramState::Working, msg: Some(prompt.clone()) });
    let headless_project = project.clone();
    let started_at = Instant::now();
    let (commands, mut events, runtime) = runtime::spawn_with_options(project, storage.dir.clone(), mcp_config);
    if sandbox != workflow::SandboxMode::Off {
        let _ = commands.send(RuntimeCommand::SetSandboxMode(sandbox));
    }
    let mut submitted = false;
    let mut active_task: Option<String> = None;
    let mut active_task_snapshot: Option<ide_agent::AgentTask> = None;
    let mut active_entries: Vec<ide_agent::AgentEntry> = Vec::new();
    let mut active_cwd: Option<PathBuf> = None;
    let mut printed_chars = 0usize;
    let mut final_reply = String::new();
    let mut entry_kinds: std::collections::HashMap<u32, &'static str> = std::collections::HashMap::new();
    let mut exit_error: Option<String> = None;

    let (sig_tx, mut sig_rx) = tokio::sync::oneshot::channel::<()>();
    let signals = tokio::spawn(async move {
        #[cfg(unix)]
        {
            if let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
                tokio::select! { _ = term.recv() => (), _ = tokio::signal::ctrl_c() => () }
            } else {
                let _ = tokio::signal::ctrl_c().await;
            }
        }
        #[cfg(not(unix))]
        {
            let _ = tokio::signal::ctrl_c().await;
        }
        let _ = sig_tx.send(());
    });

    let mut budget_tick = tokio::time::interval(Duration::from_millis(250));
    budget_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    loop {
        let update = tokio::select! {
            biased;
            _ = &mut sig_rx => {
                if let Some(ref task) = active_task {
                    let _ = commands.send(RuntimeCommand::Cancel(task.clone()));
                }
                exit_error = Some("Interrupted by signal.".into());
                break;
            }
            _ = budget_tick.tick(), if budget.timeout_secs.is_some() => {
                if let Some(violation) = budget.evaluate(None, 0, started_at.elapsed()) {
                    if let Some(ref task) = active_task {
                        let _ = commands.send(RuntimeCommand::Cancel(task.clone()));
                    }
                    exit_error = Some(violation.message());
                    break;
                }
                continue;
            }
            maybe = events.recv() => match maybe {
                Some(ev) => ev,
                None => break,
            },
        };
        match update {
            runtime::RuntimeEvent::Initial { .. } => {
                let _ = commands.send(RuntimeCommand::Discover(provider.clone()));
            }
            runtime::RuntimeEvent::Catalog(catalog) if catalog.provider == provider && !submitted => {
                if let Some(problem) = runtime::catalog_problem(&catalog) {
                    if catalog.refreshing {
                        continue;
                    }
                    exit_error = Some(problem);
                    break;
                }
                submitted = true;
                let _ = commands.send(RuntimeCommand::Submit {
                    task: None,
                    provider: provider.clone(),
                    text: expanded_prompt.clone(),
                    files: prompt_files.clone(),
                    images: Vec::new(),
                    config: Vec::new(),
                    isolation: if worktree { ide_agent::Isolation::Worktree } else { ide_agent::Isolation::Local },
                });
            }
            runtime::RuntimeEvent::Submitted { task, .. } => {
                active_task = Some(task);
            }
            runtime::RuntimeEvent::LocalRejected(err) | runtime::RuntimeEvent::Error(err) => {
                exit_error = Some(err);
                break;
            }
            runtime::RuntimeEvent::Agent(event) => match event {
                AgentEvent::Task { task } => {
                    if active_task.is_none() && submitted && task.provider == provider {
                        active_task = Some(task.id.clone());
                    }
                    if active_task.as_deref() == Some(task.id.as_str()) {
                        active_cwd = Some(task.cwd.0.clone());
                        if let Some(cost_lim) = budget.max_cost_usd
                            && let Some(spent) = workflow::task_cost_usd(&task)
                            && spent >= cost_lim
                        {
                            let _ = commands.send(RuntimeCommand::Cancel(task.id.clone()));
                            exit_error = Some(
                                workflow::BudgetViolation::CostExceeded { spent_usd: spent, limit_usd: cost_lim }
                                    .message(),
                            );
                            active_task_snapshot = Some(*task);
                            break;
                        }
                        let st = task.status;
                        let err_msg = task.error.clone();
                        active_task_snapshot = Some(*task);
                        match st {
                            AgentStatus::Ready => break,
                            AgentStatus::Failed | AgentStatus::Limited => {
                                exit_error = Some(err_msg.unwrap_or_else(|| format!("Agent stopped ({st:?})")));
                                break;
                            }
                            _ => {}
                        }
                    }
                }
                AgentEvent::Entry { task, subagent: None, index, entry }
                    if active_task.as_deref() == Some(task.as_str()) =>
                {
                    if (index as usize) < active_entries.len() {
                        active_entries[index as usize] = entry.clone();
                    } else {
                        active_entries.push(entry.clone());
                    }
                    match entry {
                        AgentEntry::Agent { text } => {
                            entry_kinds.insert(index, "agent");
                            if json_mode {
                                println!("{}", serde_json::json!({ "type": "message", "text": text }));
                            } else if text.len() > printed_chars && text.starts_with(&final_reply) {
                                print!("{}", &text[printed_chars..]);
                                let _ = io::stdout().flush();
                                printed_chars = text.len();
                            }
                            final_reply = text;
                        }
                        AgentEntry::Thought { text, .. } => {
                            entry_kinds.insert(index, "thought");
                            if json_mode && !text.is_empty() {
                                println!("{}", serde_json::json!({ "type": "thought", "text": text }));
                            }
                        }
                        AgentEntry::Tool { title, kind, status, .. } => {
                            entry_kinds.insert(index, "tool");
                            if json_mode {
                                println!(
                                    "{}",
                                    serde_json::json!({ "type": "tool", "kind": kind, "title": title, "status": status })
                                );
                            }
                        }
                        AgentEntry::Permission { id, title, chosen: None, .. } if exit_error.is_none() => {
                            entry_kinds.insert(index, "permission");
                            // Fail-closed in non-TTY / piped mode: never auto-approve!
                            let _ = commands.send(RuntimeCommand::Respond {
                                task: task.clone(),
                                permission: id,
                                option: None,
                            });
                            exit_error = Some(format!(
                                "Permission required in non-interactive mode (cancelled fail-closed): {title}"
                            ));
                        }
                        AgentEntry::Question { id, title, chosen: None, .. } if exit_error.is_none() => {
                            entry_kinds.insert(index, "question");
                            let _ = commands.send(RuntimeCommand::AnswerQuestion {
                                task: task.clone(),
                                question: id,
                                answer: None,
                            });
                            let _ = commands.send(RuntimeCommand::Cancel(task.clone()));
                            exit_error = Some(format!(
                                "Interactive question requested in non-interactive mode (skipped fail-closed): {title}"
                            ));
                        }
                        _ => {
                            entry_kinds.insert(index, "other");
                        }
                    }
                }
                AgentEvent::Append { task, subagent: None, index, text, .. }
                    if active_task.as_deref() == Some(task.as_str()) =>
                {
                    let kind = entry_kinds.get(&index).copied().unwrap_or("agent");
                    if kind == "thought" {
                        if json_mode {
                            println!("{}", serde_json::json!({ "type": "thought_delta", "text": text }));
                        }
                    } else if kind == "agent" {
                        if json_mode {
                            println!("{}", serde_json::json!({ "type": "delta", "text": text }));
                        } else {
                            print!("{text}");
                            let _ = io::stdout().flush();
                            final_reply.push_str(&text);
                            printed_chars = final_reply.len();
                        }
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }

    signals.abort();
    let _ = commands.send(RuntimeCommand::Shutdown);
    let _ = runtime.await;
    if exit_error.is_none() {
        let hooks = harness::load_hooks(&headless_project, &storage.dir, verify_hook.as_deref());
        if let Some(ref post_cmd) = hooks.post_turn {
            let cwd = active_cwd.as_deref().unwrap_or(&headless_project);
            let outcome = harness::execute_hook_with_sandbox(
                post_cmd,
                cwd,
                Duration::from_secs(45),
                sandbox,
                &headless_project,
                Some(&storage.dir),
            );
            if json_mode {
                println!(
                    "{}",
                    serde_json::json!({
                        "type": "hook",
                        "command": outcome.command,
                        "passed": outcome.passed,
                        "exitCode": outcome.exit_code,
                        "durationMs": outcome.duration_ms,
                        "output": outcome.output,
                    })
                );
            }
            if !outcome.passed {
                exit_error = Some(format!(
                    "Post-turn verify hook `{post_cmd}` failed (exit {:?}): {}",
                    outcome.exit_code, outcome.output
                ));
            }
        }
    }
    if let Some(ref exp_path) = export_path {
        let out_path = if exp_path.is_absolute() { exp_path.clone() } else { headless_project.join(exp_path) };
        let _ = workflow::export_session_to_file(
            &out_path,
            &headless_project.display().to_string(),
            active_task_snapshot.as_ref(),
            &active_entries,
            &[],
        );
    }
    if !json_mode && printed_chars == 0 && !final_reply.is_empty() {
        print!("{final_reply}");
    }
    if !json_mode && !final_reply.ends_with('\n') && !final_reply.is_empty() {
        println!();
    }
    if json_mode {
        println!(
            "{}",
            serde_json::json!({
                "type": "result",
                "ok": exit_error.is_none(),
                "task": active_task,
                "error": exit_error,
            })
        );
    }
    if let Some(ref err) = exit_error {
        osc.emit(app::ProgramStatus { state: app::ProgramState::Error, msg: Some(err.clone()) });
    } else {
        osc.emit(app::ProgramStatus { state: app::ProgramState::Done, msg: Some(prompt) });
    }
    if let Some(err) = exit_error {
        bail!("{err}");
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run(
    project: PathBuf,
    storage: &Storage,
    saved: ComposerState,
    provider: String,
    theme: app::ThemeMode,
    startup: Option<app::StartupSession>,
    worktree: bool,
    mcp_config: Option<PathBuf>,
    verify_hook: Option<String>,
    budget: workflow::SessionBudget,
    sandbox: workflow::SandboxMode,
    export_path: Option<PathBuf>,
    auto_onboard: bool,
    force_onboard: bool,
    start_bento: bool,
    prefs_root: Option<PathBuf>,
) -> Result<()> {
    let mut app = app::App::new(project.display().to_string());
    app.configure_state_dir(storage.dir.clone(), verify_hook.as_deref());
    app.terminal_slot = storage.slot;
    app.budget = budget;
    app.sandbox_mode = sandbox;
    app.pending_auto_onboard = auto_onboard;
    app.force_onboard = force_onboard;
    app.prefs_root = prefs_root;
    let saved_prefs = Storage::load_global_preferences(app.prefs_root.clone());
    if let Some(col_pct) = saved_prefs.bento_split_col {
        app.bento.split_col_pct = col_pct.clamp(bento::MIN_SPLIT_COL_PCT, bento::MAX_SPLIT_COL_PCT);
    }
    if let Some(row_pct) = saved_prefs.bento_split_row {
        app.bento.split_row_pct = row_pct.clamp(bento::MIN_SPLIT_ROW_PCT, bento::MAX_SPLIT_ROW_PCT);
    }
    app.bento.sync_ipc_cursor(&project);
    if start_bento {
        match app.bento.activate_full(&project) {
            Ok(()) => {
                // Keep composer focused on startup so typing a prompt works immediately!
                app.bento.focus = bento::BentoFocus::Agent;
            }
            Err(err) => app.notice = err,
        }
    }
    if worktree {
        app.new_task_isolation = ide_agent::Isolation::Worktree;
    }
    app.theme = theme;
    app.startup_session = startup;
    app.set_initial_provider(&provider);
    app.route = saved.route;
    app.crew_drafts = saved.crew_drafts.clone();
    app.crew_draft_scope = saved.crew_draft_scope.clone();
    app.crew_selected_member = saved.crew_selected_member.clone();
    app.saved_local_session = saved.selected_local_session.clone();
    app.route_drafts = saved.route_drafts.clone();
    app.draft.replace(saved.draft.clone());
    if !saved.draft.is_empty() {
        app.notice = "Draft restored. Nothing has been sent.".into();
    } else if storage.slot > 0 {
        app.notice = format!(
            "Parallel terminal #{} ready  ·  run with --attach (-a) to co-view Terminal #1, or Alt+W for an isolated worktree.",
            storage.slot + 1
        );
    }

    let host_holder_id = format!("tui-{}", std::process::id());
    let host_holder_label = format!("Terminal TUI (PID {})", std::process::id());
    let host_state = control::SharedHostState::new(
        "tui",
        &project.display().to_string(),
        control::WriterLease::new(host_holder_id.clone(), host_holder_label.clone()),
    );
    let (ctrl_tx, mut ctrl_rx) = tokio::sync::mpsc::unbounded_channel::<control::ControlRequest>();
    let _ctrl_guard = control::spawn_control_listener(&storage.dir, host_state.clone(), ctrl_tx);

    let (commands, mut events, runtime) = runtime::spawn_with_options(project.clone(), storage.dir.clone(), mcp_config);
    if sandbox != workflow::SandboxMode::Off {
        let _ = commands.send(RuntimeCommand::SetSandboxMode(sandbox));
    }
    let (guard, mut terminal) = match TerminalGuard::enter() {
        Ok(terminal) => terminal,
        Err(e) => {
            let _ = commands.send(RuntimeCommand::Shutdown);
            let _ = runtime.await;
            return Err(e);
        }
    };
    let terminated = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let signal_flag = terminated.clone();
    let signals = tokio::spawn(async move {
        #[cfg(unix)]
        {
            if let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
                tokio::select! { _ = term.recv() => (), _ = tokio::signal::ctrl_c() => () }
            } else {
                let _ = tokio::signal::ctrl_c().await;
            }
        }
        #[cfg(not(unix))]
        {
            let _ = tokio::signal::ctrl_c().await;
        }
        signal_flag.store(true, std::sync::atomic::Ordering::Release);
    });
    let input_stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let input_paused = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let input_stop_thread = input_stop.clone();
    let input_paused_thread = input_paused.clone();
    let (input_tx, mut input_rx) = tokio::sync::mpsc::unbounded_channel::<std::io::Result<Event>>();
    let input_reader = std::thread::spawn(move || {
        while !input_stop_thread.load(std::sync::atomic::Ordering::Acquire) {
            if input_paused_thread.load(std::sync::atomic::Ordering::Acquire) {
                std::thread::sleep(Duration::from_millis(20));
                continue;
            }
            match event::poll(Duration::from_millis(20)) {
                Ok(true) => match event::read() {
                    Ok(ev) => {
                        if input_tx.send(Ok(ev)).is_err() {
                            break;
                        }
                    }
                    Err(err) => {
                        let _ = input_tx.send(Err(err));
                        break;
                    }
                },
                Ok(false) => {}
                Err(err) => {
                    let _ = input_tx.send(Err(err));
                    break;
                }
            }
        }
    });

    let mut osc = Osc7501Emitter::new(osc7501_enabled() && io::stdout().is_terminal());
    let mut last_saved = saved;
    let mut save_at = Instant::now();
    let mut result: Result<()> = Ok(());
    let mut dirty = true;
    let mut crew_poll = Instant::now();
    let mut tick_timer = tokio::time::interval(Duration::from_millis(32));
    tick_timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    while !app.should_quit && !terminated.load(std::sync::atomic::Ordering::Acquire) {
        loop {
            match events.try_recv() {
                Ok(update) => {
                    dirty = true;
                    if let runtime::RuntimeEvent::Agent(ref ev) = update {
                        host_state.push_agent_event(ev.clone());
                    } else if let runtime::RuntimeEvent::Catalog(ref cat) = update {
                        host_state.push_agent_event(ide_agent::AgentEvent::ModelCatalog { catalog: cat.clone() });
                    }
                    for command in app.apply(update) {
                        app.note_command(&command);
                        let _ = commands.send(command);
                    }
                }
                Err(tokio::sync::mpsc::error::TryRecvError::Empty) => break,
                Err(tokio::sync::mpsc::error::TryRecvError::Disconnected) => {
                    result = Err(anyhow::anyhow!("Agent runtime disconnected; your draft has been kept"));
                    app.should_quit = true;
                    break;
                }
            }
        }
        if result.is_err() {
            break;
        }
        let crew_live = app.crew_live_progress().is_some();
        let crew_interval = if app.crew_view.status.state == ide_web::crew_surface::CrewState::Loading {
            Duration::from_millis(300)
        } else if app.crew_view.status.state == ide_web::crew_surface::CrewState::SigningIn {
            Duration::from_millis(900)
        } else if app.crew_view.stream_stats.active_task.is_some() && crew_live {
            Duration::from_millis(240)
        } else if app.crew_view.stream_stats.active_task.is_some() {
            Duration::from_millis(450)
        } else if crew_live {
            Duration::from_millis(650)
        } else {
            Duration::from_millis(2500)
        };
        if app.crew_observe && !app.crew_busy && !app.crew_polling && crew_poll.elapsed() >= crew_interval {
            for command in app.poll_crew() {
                app.note_command(&command);
                let _ = commands.send(command);
            }
            crew_poll = Instant::now();
        }
        dirty |= app.tick_activity(Instant::now());
        dirty |= app.bento.tick(&project);
        for cmd in app.enforce_budget_guardrails() {
            app.note_command(&cmd);
            let _ = commands.send(cmd);
        }
        if std::mem::take(&mut app.request_desktop_handoff) {
            app.notice = launch_desktop_ide_for_project(&project);
            dirty = true;
        }
        let lease_reclaimed = std::mem::take(&mut app.reclaim_writer_lease);
        if lease_reclaimed {
            host_state.set_lease(control::WriterLease::new(host_holder_id.clone(), host_holder_label.clone()));
        }
        if dirty || lease_reclaimed {
            sync_host_state_from_app(&app, &host_state);
        }
        osc.emit(app.program_status());
        if dirty {
            if let Err(e) = execute!(io::stdout(), BeginSynchronizedUpdate) {
                result = Err(e.into());
                break;
            }
            let drawn = terminal.draw(|frame| ui::draw(frame, &app));
            let ended = execute!(io::stdout(), EndSynchronizedUpdate);
            if let Err(e) = drawn.and(ended) {
                result = Err(e.into());
                break;
            }
            let _ = app.bento.sync_pty_viewport();
            dirty = false;
        }
        if save_at.elapsed() >= Duration::from_millis(300) {
            let state = ComposerState {
                draft: app.draft.text.clone(),
                provider: app.provider.clone(),
                route: app.route,
                route_drafts: app.route_drafts.clone(),
                crew_drafts: app.crew_drafts.clone(),
                crew_draft_scope: app.crew_draft_scope.clone(),
                crew_selected_member: app.crew_selected_member.clone(),
                selected_local_session: app.selected.clone(),
                theme: Some(app.theme.as_str().into()),
            };
            if state != last_saved {
                if let Err(e) = storage.save_composer(&state) {
                    // Stop before another prompt can be accepted without recoverable local state.
                    result = Err(e);
                    break;
                }
                last_saved = state;
            }
            save_at = Instant::now();
        }

        let mut inputs = Vec::new();
        tokio::select! {
            biased;
            maybe_input = input_rx.recv() => {
                match maybe_input {
                    Some(Ok(first)) => {
                        inputs.push(first);
                        for _ in 0..63 {
                            match input_rx.try_recv() {
                                Ok(Ok(next)) => inputs.push(next),
                                Ok(Err(err)) => {
                                    result = Err(err.into());
                                    break;
                                }
                                Err(_) => break,
                            }
                        }
                    }
                    Some(Err(err)) => {
                        result = Err(err.into());
                    }
                    None => {}
                }
            }
            maybe_event = events.recv() => {
                match maybe_event {
                    Some(update) => {
                        dirty = true;
                        if let runtime::RuntimeEvent::Agent(ref ev) = update {
                            host_state.push_agent_event(ev.clone());
                        }
                        for command in app.apply(update) {
                            app.note_command(&command);
                            let _ = commands.send(command);
                        }
                        flush_pending_ipc_submits(&mut app, &commands);
                    }
                    None => {
                        result = Err(anyhow::anyhow!("Agent runtime disconnected; your draft has been kept"));
                        app.should_quit = true;
                    }
                }
            }
            maybe_ctrl = ctrl_rx.recv() => {
                if let Some(req) = maybe_ctrl {
                    dirty = true;
                    handle_incoming_control_request(
                        req,
                        &mut app,
                        &project,
                        &host_holder_id,
                        &host_state,
                        &commands,
                    );
                }
            }
            _ = tick_timer.tick() => {}
        }
        if result.is_err() {
            break;
        }
        // Apply bursts in order, then repaint once. Pure idle mouse moves do not dirty the frame.
        for input in inputs {
            match input {
                Event::Key(key) => {
                    dirty = true;
                    let visible = terminal.size().is_ok_and(|size| size.width >= 20 && size.height >= 8);
                    let stop = key.modifiers.contains(event::KeyModifiers::CONTROL)
                        && matches!(key.code, event::KeyCode::Char('c' | 'q'));
                    if visible || stop {
                        for command in app.handle_key(key) {
                            app.note_command(&command);
                            let _ = commands.send(command);
                        }
                    }
                }
                Event::Mouse(mouse) => match mouse.kind {
                    MouseEventKind::ScrollUp => {
                        dirty = true;
                        app.mouse_scroll_at(true, mouse.column, mouse.row);
                    }
                    MouseEventKind::ScrollDown => {
                        dirty = true;
                        app.mouse_scroll_at(false, mouse.column, mouse.row);
                    }
                    MouseEventKind::Down(event::MouseButton::Left) => {
                        dirty = true;
                        for command in app.mouse_click(mouse.column, mouse.row) {
                            app.note_command(&command);
                            let _ = commands.send(command);
                        }
                    }
                    MouseEventKind::Drag(event::MouseButton::Left) => {
                        dirty |= app.mouse_drag(mouse.column, mouse.row);
                    }
                    MouseEventKind::Up(event::MouseButton::Left) => {
                        dirty |= app.mouse_up();
                    }
                    MouseEventKind::Moved => {
                        dirty |= app.mouse_move(mouse.column, mouse.row);
                    }
                    _ => {}
                },
                Event::Paste(text) => {
                    dirty = true;
                    for command in app.paste(&text) {
                        app.note_command(&command);
                        let _ = commands.send(command);
                    }
                }
                Event::Resize(_, _) => dirty = true,
                _ => (),
            }
            if app.should_quit {
                break;
            }
        }
        if std::mem::take(&mut app.request_external_editor) {
            input_paused.store(true, std::sync::atomic::Ordering::Release);
            // Wait up to 35ms for any in-flight 20ms event::poll on the reader thread to finish.
            std::thread::sleep(Duration::from_millis(35));
            if guard.keyboard_enhanced {
                let _ = execute!(io::stdout(), PopKeyboardEnhancementFlags);
            }
            let _ = execute!(io::stdout(), EndSynchronizedUpdate, DisableMouseCapture, DisableBracketedPaste);
            ratatui::restore();
            let edited = open_external_editor(&storage.dir, &app.draft.text);
            terminal = match ratatui::try_init().context("Cannot reinitialize terminal after editor") {
                Ok(t) => t,
                Err(e) => {
                    result = Err(e);
                    break;
                }
            };
            let _ = execute!(io::stdout(), EnableBracketedPaste, EnableMouseCapture);
            if guard.keyboard_enhanced {
                let _ = execute!(
                    io::stdout(),
                    PushKeyboardEnhancementFlags(KeyboardEnhancementFlags::DISAMBIGUATE_ESCAPE_CODES)
                );
            }
            let _ = terminal.clear();
            while input_rx.try_recv().is_ok() {}
            input_paused.store(false, std::sync::atomic::Ordering::Release);
            match edited {
                Ok(Some(updated)) => {
                    let chars = updated.chars().count();
                    app.draft.replace(updated);
                    app.notice = format!("Updated prompt from external editor ({chars} chars).");
                }
                Ok(None) => {
                    app.notice = "External editor closed with no changes.".into();
                }
                Err(err) => {
                    app.notice = err;
                }
            }
            dirty = true;
        }
    }
    input_stop.store(true, std::sync::atomic::Ordering::Release);
    let _ = input_reader.join();
    signals.abort();
    if let Some(ref exp) = export_path {
        let arg = exp.display().to_string();
        let _ = app.export_current_session(&arg);
    }
    host_state.notify_closing();
    let final_save = storage.save_composer(&ComposerState {
        draft: app.draft.text,
        provider: app.provider,
        route: app.route,
        route_drafts: app.route_drafts,
        crew_drafts: app.crew_drafts,
        crew_draft_scope: app.crew_draft_scope,
        crew_selected_member: app.crew_selected_member,
        selected_local_session: app.selected,
        theme: Some(app.theme.as_str().into()),
    });
    let _ = commands.send(RuntimeCommand::Shutdown);
    osc.clear();
    drop(guard);
    runtime.await.context("Agent runtime stopped unexpectedly")?;
    result?;
    final_save?;
    Ok(())
}

fn sync_host_state_from_app(app: &app::App, host_state: &control::SharedHostState) {
    let inbox = app.global_pending_inbox();
    let mut tasks_vec: Vec<&ide_agent::AgentTask> = app.tasks.values().collect();
    tasks_vec.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
    let briefs: Vec<control::LiveSessionBrief> = tasks_vec
        .into_iter()
        .map(|t| {
            let pending_approval = inbox.iter().find(|i| i.task_id == t.id).map(|i| match &i.payload {
                app::InboxPayload::Permission { title, .. } => format!("Permission: {title}"),
                app::InboxPayload::Question { title, .. } => format!("Question: {title}"),
            });
            control::LiveSessionBrief {
                id: t.id.clone(),
                provider: t.provider.clone(),
                title: t.title.clone(),
                status: format!("{:?}", t.status).to_ascii_lowercase(),
                branch: t.branch.clone(),
                worktree: t.isolation == ide_agent::Isolation::Worktree,
                pending_approval,
            }
        })
        .collect();
    host_state.update(app.selected.clone(), inbox.len(), briefs);
    host_state.update_hydration(
        app.provider.clone(),
        app.providers.clone(),
        app.catalogs.values().cloned().collect(),
        app.tasks.values().cloned().collect(),
        app.histories.clone(),
    );
}

fn handle_incoming_control_request(
    req: control::ControlRequest,
    app: &mut app::App,
    project: &std::path::Path,
    local_holder_id: &str,
    host_state: &control::SharedHostState,
    commands: &tokio::sync::mpsc::UnboundedSender<RuntimeCommand>,
) {
    match req {
        control::ControlRequest::TakeLease { holder_id, holder_label } => {
            if holder_id == local_holder_id {
                app.writer_lease_holder = None;
            } else {
                app.writer_lease_holder = Some(holder_label.clone());
                app.notice = format!("Writer lease acquired by {holder_label} · run /takeover to reclaim.");
            }
            sync_host_state_from_app(app, host_state);
        }
        control::ControlRequest::Send { session, text, steer } => {
            let snap = host_state.snapshot();
            let target_id = control::resolve_session_id(&snap, session.as_deref());
            let mut temp = app::App::new(project.display().to_string());
            temp.draft.replace(text.clone());
            let files: Vec<PathBuf> = temp.draft_mentions().into_iter().map(|rel| project.join(rel)).collect();
            drop(temp);

            if let Some(id) = target_id
                && let Some(t) = app.tasks.get(&id).cloned()
            {
                let running = matches!(
                    t.status,
                    ide_agent::AgentStatus::Starting
                        | ide_agent::AgentStatus::Running
                        | ide_agent::AgentStatus::NeedsInput
                );
                let cmd = if running && steer {
                    RuntimeCommand::Steer { task: id.clone(), text, files, images: Vec::new() }
                } else if running {
                    RuntimeCommand::Queue { task: id.clone(), text, files, images: Vec::new() }
                } else {
                    RuntimeCommand::Submit {
                        task: Some(id.clone()),
                        provider: t.provider,
                        text,
                        files,
                        images: Vec::new(),
                        config: app.choices.clone(),
                        isolation: t.isolation,
                    }
                };
                app.notice = format!("IPC prompt dispatched to session #{}.", &id[..id.len().min(8)]);
                let _ = commands.send(cmd);
            } else if app
                .catalogs
                .get(&app.provider)
                .is_some_and(|c| !c.refreshing && runtime::catalog_problem(c).is_none())
            {
                let cmd = RuntimeCommand::Submit {
                    task: None,
                    provider: app.provider.clone(),
                    text,
                    files,
                    images: Vec::new(),
                    config: app.choices.clone(),
                    isolation: app.new_task_isolation,
                };
                app.notice = "IPC prompt started a new session.".into();
                let _ = commands.send(cmd);
            } else {
                app.pending_ipc_submits.push((text, files));
                app.notice = "IPC prompt queued while agent settings finish discovering…".into();
                let _ = commands.send(RuntimeCommand::Discover(app.provider.clone()));
            }
        }
        control::ControlRequest::Spawn { provider, text, worktree } => {
            let mut temp = app::App::new(project.display().to_string());
            temp.draft.replace(text.clone());
            let files: Vec<PathBuf> = temp.draft_mentions().into_iter().map(|rel| project.join(rel)).collect();
            drop(temp);
            let isolation = if worktree { ide_agent::Isolation::Worktree } else { ide_agent::Isolation::Local };
            let _ = commands.send(RuntimeCommand::SpawnParallel {
                specs: vec![runtime::ParallelSpawnSpec {
                    provider,
                    text,
                    files,
                    images: Vec::new(),
                    config: Vec::new(),
                    isolation,
                }],
            });
        }
        control::ControlRequest::Cancel { task } => {
            let snap = host_state.snapshot();
            if let Some(id) = control::resolve_session_id(&snap, Some(&task)).or_else(|| app.selected.clone()) {
                let _ = commands.send(RuntimeCommand::Cancel(id));
            }
        }
        control::ControlRequest::RespondPermission { task, permission, option } => {
            let _ = commands.send(RuntimeCommand::Respond { task, permission, option });
        }
        control::ControlRequest::AnswerQuestion { task, question, answer } => {
            let _ = commands.send(RuntimeCommand::AnswerQuestion { task, question, answer });
        }
        control::ControlRequest::DesktopHandoff { .. } => {
            app.notice = launch_desktop_ide_for_project(project);
        }
        control::ControlRequest::Shutdown => {
            app.should_quit = true;
        }
        control::ControlRequest::Ping
        | control::ControlRequest::Status
        | control::ControlRequest::Hydrate
        | control::ControlRequest::Subscribe { .. } => {}
    }
}

fn flush_pending_ipc_submits(app: &mut app::App, commands: &tokio::sync::mpsc::UnboundedSender<RuntimeCommand>) {
    if app.pending_ipc_submits.is_empty() {
        return;
    }
    let ready = app.catalogs.get(&app.provider).is_some_and(|c| !c.refreshing && runtime::catalog_problem(c).is_none());
    if !ready {
        return;
    }
    let pending = std::mem::take(&mut app.pending_ipc_submits);
    for (idx, (text, files)) in pending.into_iter().enumerate() {
        let cmd = if idx == 0 && app.selected.is_none() {
            RuntimeCommand::Submit {
                task: None,
                provider: app.provider.clone(),
                text,
                files,
                images: Vec::new(),
                config: app.choices.clone(),
                isolation: app.new_task_isolation,
            }
        } else if let Some(ref id) = app.selected {
            RuntimeCommand::Queue { task: id.clone(), text, files, images: Vec::new() }
        } else {
            RuntimeCommand::SpawnParallel {
                specs: vec![runtime::ParallelSpawnSpec {
                    provider: app.provider.clone(),
                    text,
                    files,
                    images: Vec::new(),
                    config: app.choices.clone(),
                    isolation: app.new_task_isolation,
                }],
            }
        };
        let _ = commands.send(cmd);
    }
}

fn run_host_status(project: &std::path::Path, data_dir: Option<PathBuf>, json_mode: bool) -> Result<()> {
    let state_dir = Storage::project_dir(project, data_dir)?;
    let resp = control::send_control_request(&state_dir, &control::ControlRequest::Status)
        .map_err(|e| anyhow::anyhow!("{e}"))?;
    let Some(status) = resp.status else {
        bail!("{}", resp.message.unwrap_or_else(|| "Workspace host returned no status.".into()));
    };
    if json_mode {
        println!("{}", serde_json::to_string_pretty(&status)?);
        return Ok(());
    }
    println!("Live Workspace Host · PID {} ({}) · {}", status.pid, status.mode, status.project);
    println!("  Writer Lease: {} ({})", status.writer_lease.holder_label, status.writer_lease.holder_id);
    println!("  Pending Approvals: {}", status.pending_approvals);
    if status.sessions.is_empty() {
        println!("  Sessions: (none yet)");
    } else {
        for s in status.sessions {
            let short_id: String = s.id.chars().take(10).collect();
            let wt = s.branch.as_deref().map_or_else(String::new, |b| format!(" [⎇ {b}]"));
            let wait = s.pending_approval.as_deref().map_or_else(String::new, |w| format!(" ▲ {w}"));
            println!("  - {short_id:<10} {:<9} {:<10} {}{wt}{wait}", s.provider, s.status, s.title);
        }
    }
    Ok(())
}

fn run_control_takeover(project: &std::path::Path, data_dir: Option<PathBuf>, json_mode: bool) -> Result<()> {
    let state_dir = Storage::project_dir(project, data_dir)?;
    let req = control::ControlRequest::TakeLease {
        holder_id: format!("cli-{}", std::process::id()),
        holder_label: format!("External CLI (PID {})", std::process::id()),
    };
    let resp = control::send_control_request(&state_dir, &req).map_err(|e| anyhow::anyhow!("{e}"))?;
    if !resp.ok {
        bail!("{}", resp.message.unwrap_or_else(|| "Failed to acquire writer lease.".into()));
    }
    if json_mode {
        println!("{}", serde_json::to_string_pretty(&resp)?);
    } else {
        println!("{}", resp.message.as_deref().unwrap_or("Writer lease acquired."));
    }
    Ok(())
}

fn run_control_send(
    project: &std::path::Path,
    data_dir: Option<PathBuf>,
    session: Option<String>,
    prompt: String,
    steer: bool,
    json_mode: bool,
) -> Result<()> {
    if prompt.trim().is_empty() {
        bail!("--send prompt must not be empty");
    }
    let state_dir = Storage::project_dir(project, data_dir)?;
    let req = control::ControlRequest::Send { session, text: prompt, steer };
    let resp = control::send_control_request(&state_dir, &req).map_err(|e| anyhow::anyhow!("{e}"))?;
    if !resp.ok {
        bail!("{}", resp.message.unwrap_or_else(|| "Workspace host rejected --send request.".into()));
    }
    if json_mode {
        println!("{}", serde_json::to_string_pretty(&resp)?);
    } else {
        let task_note =
            resp.task_id.as_deref().map_or_else(String::new, |id| format!(" (session #{})", &id[..id.len().min(10)]));
        println!("{}{task_note}", resp.message.as_deref().unwrap_or("Sent."));
    }
    Ok(())
}

fn run_prune_worktrees(
    project: &std::path::Path,
    data_dir: Option<PathBuf>,
    force: bool,
    json_mode: bool,
) -> Result<()> {
    let storage = Storage::open_multi_terminal(project, data_dir)?;
    let primary_dir = storage.primary_dir.clone();
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
    let report = runtime.block_on(async {
        let manager = ide_agent::AgentManager::new(
            ide_agent::AgentPaths {
                project_root: project.to_path_buf(),
                store_dir: primary_dir.join("tasks"),
                worktrees_dir: primary_dir.join("worktrees"),
                models_file: primary_dir.join("models.json"),
                catalogs: std::sync::Arc::<ide_agent::AgentCatalogs>::default(),
                custom_agents_dir: Some(primary_dir.join("agents")),
                home_dir: std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from),
                env_secrets: None,
            },
            tokio::runtime::Handle::current(),
        );
        let rep = manager.prune_worktrees(true, force).await.map_err(|e| anyhow::anyhow!("{}", e.message))?;
        manager.shutdown();
        Ok::<_, anyhow::Error>(rep)
    })?;
    if json_mode {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        let mb = report.bytes_freed as f64 / (1024.0 * 1024.0);
        println!(
            "Pruned {} worktree(s) ({mb:.1} MiB freed, {} dirty kept).",
            report.removed_dirs, report.skipped_dirty
        );
    }
    Ok(())
}

fn spawn_detached_daemon(project: &std::path::Path, options: &Options) -> Result<()> {
    use std::process::{Command, Stdio};
    let exe = std::env::current_exe().context("Cannot locate current executable for detached daemon")?;
    let logs_dir = options.data_dir.clone().unwrap_or_else(|| std::env::temp_dir().join("coldwave-bg"));
    std::fs::create_dir_all(&logs_dir).context("Cannot create background log directory")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&logs_dir, std::fs::Permissions::from_mode(0o700));
    }
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let log_path = logs_dir.join(format!("daemon-{ts}.log"));
    let log_file = std::fs::File::create(&log_path).context("Cannot create daemon log file")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = log_file.set_permissions(std::fs::Permissions::from_mode(0o600));
    }
    let err_file = log_file.try_clone().context("Cannot clone daemon log handle")?;

    let mut cmd = Command::new(exe);
    if std::env::args_os().nth(1).is_some_and(|a| a == "--cli") {
        cmd.arg("--cli");
    }
    cmd.arg("agent").arg(project).arg("--serve");
    if let Some(ref p) = options.provider {
        cmd.arg("--agent").arg(p);
    }
    if options.worktree {
        cmd.arg("--worktree");
    }
    if let Some(ref d) = options.data_dir {
        cmd.arg("--data-dir").arg(d);
    }
    if let Some(ref m) = options.mcp_config {
        cmd.arg("--mcp-config").arg(m);
    }
    if let Some(ref v) = options.verify_hook {
        cmd.arg("--verify").arg(v);
    }
    if let Some(cost) = options.max_cost_usd {
        cmd.arg("--max-cost").arg(format!("{cost:.4}"));
    }
    if let Some(turns) = options.max_turns {
        cmd.arg("--max-turns").arg(turns.to_string());
    }
    if let Some(secs) = options.timeout_secs {
        cmd.arg("--timeout").arg(secs.to_string());
    }
    if let Some(ref exp) = options.export_path {
        cmd.arg("--export").arg(exp);
    }
    if let Some(sb) = options.sandbox {
        cmd.arg("--sandbox").arg(sb.label());
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::from(log_file)).stderr(Stdio::from(err_file));
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }
    let child = cmd.spawn().context("Failed to spawn detached workspace host daemon")?;
    let pid = child.id();
    if options.json {
        println!(
            "{}",
            serde_json::json!({
                "status": "serving",
                "pid": pid,
                "log": log_path,
                "project": project,
            })
        );
    } else {
        println!("Workspace host daemon started (PID {pid})");
        println!("  Log:    {}", log_path.display());
        println!("  Status: coldwave agent {} --host-status", project.display());
        println!("  Send:   coldwave agent {} --send latest \"<prompt>\"", project.display());
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run_daemon(
    project: PathBuf,
    storage: &Storage,
    provider: String,
    worktree: bool,
    mcp_config: Option<PathBuf>,
    verify_hook: Option<String>,
    json_mode: bool,
    budget: workflow::SessionBudget,
    sandbox: workflow::SandboxMode,
) -> Result<()> {
    let mut app = app::App::new(project.display().to_string());
    app.configure_state_dir(storage.dir.clone(), verify_hook.as_deref());
    app.budget = budget;
    app.sandbox_mode = sandbox;
    if worktree {
        app.new_task_isolation = ide_agent::Isolation::Worktree;
    }
    app.set_initial_provider(&provider);

    let host_holder_id = format!("daemon-{}", std::process::id());
    let host_holder_label = format!("Workspace Daemon (PID {})", std::process::id());
    let host_state = control::SharedHostState::new(
        "daemon",
        &project.display().to_string(),
        control::WriterLease::new(host_holder_id.clone(), host_holder_label.clone()),
    );
    let (ctrl_tx, mut ctrl_rx) = tokio::sync::mpsc::unbounded_channel::<control::ControlRequest>();
    let Some(_ctrl_guard) = control::spawn_control_listener(&storage.dir, host_state.clone(), ctrl_tx) else {
        bail!("Could not bind workspace control socket in {}", storage.dir.display());
    };
    let (commands, mut events, runtime) = runtime::spawn_with_options(project.clone(), storage.dir.clone(), mcp_config);
    if sandbox != workflow::SandboxMode::Off {
        let _ = commands.send(RuntimeCommand::SetSandboxMode(sandbox));
    }

    if json_mode {
        println!(
            "{}",
            serde_json::json!({
                "event": "ready",
                "pid": std::process::id(),
                "mode": "daemon",
                "project": project,
                "socket": control::control_socket_path(&storage.dir),
            })
        );
    } else {
        println!(
            "Coldwave workspace host listening (PID {}) · {}",
            std::process::id(),
            control::control_socket_path(&storage.dir).display()
        );
    }

    let (sig_tx, mut sig_rx) = tokio::sync::oneshot::channel::<()>();
    let signals = tokio::spawn(async move {
        #[cfg(unix)]
        {
            if let Ok(mut term) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
                tokio::select! { _ = term.recv() => (), _ = tokio::signal::ctrl_c() => () }
            } else {
                let _ = tokio::signal::ctrl_c().await;
            }
        }
        #[cfg(not(unix))]
        {
            let _ = tokio::signal::ctrl_c().await;
        }
        let _ = sig_tx.send(());
    });

    let mut budget_tick = tokio::time::interval(Duration::from_millis(250));
    budget_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    while !app.should_quit {
        sync_host_state_from_app(&app, &host_state);
        for cmd in app.enforce_budget_guardrails() {
            let _ = commands.send(cmd);
        }
        tokio::select! {
            biased;
            _ = &mut sig_rx => {
                break;
            }
            _ = budget_tick.tick(), if !app.budget.is_empty() => {}
            maybe_ctrl = ctrl_rx.recv() => {
                match maybe_ctrl {
                    Some(req) => handle_incoming_control_request(
                        req,
                        &mut app,
                        &project,
                        &host_holder_id,
                        &host_state,
                        &commands,
                    ),
                    None => break,
                }
            }
            maybe_ev = events.recv() => {
                match maybe_ev {
                    Some(ev) => {
                        if let runtime::RuntimeEvent::Agent(ref agent_ev) = ev {
                            host_state.push_agent_event(agent_ev.clone());
                        } else if let runtime::RuntimeEvent::Catalog(ref cat) = ev {
                            host_state.push_agent_event(ide_agent::AgentEvent::ModelCatalog { catalog: cat.clone() });
                        }
                        for cmd in app.apply(ev) {
                            let _ = commands.send(cmd);
                        }
                        flush_pending_ipc_submits(&mut app, &commands);
                    }
                    None => break,
                }
            }
        }
    }

    host_state.notify_closing();
    signals.abort();
    let _ = commands.send(RuntimeCommand::Shutdown);
    runtime.await.context("Workspace host runtime stopped unexpectedly")?;
    Ok(())
}

fn launch_desktop_ide_for_project(project: &std::path::Path) -> String {
    #[cfg(target_os = "macos")]
    {
        for app_name in ["Coldwave", "OpenIDEA"] {
            if let Ok(status) = std::process::Command::new("open")
                .args(["-a", app_name])
                .arg(project)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                && status.success()
            {
                return format!("Opened {app_name} Desktop on {} (live sessions co-viewable).", project.display());
            }
        }
    }
    if let Ok(exe) = std::env::current_exe()
        && exe.file_stem().and_then(|s| s.to_str()) == Some("Coldwave")
        && std::process::Command::new(&exe)
            .arg(project)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .is_ok()
    {
        return format!("Launched Coldwave Desktop on {}.", project.display());
    }
    format!(
        "Coldwave Desktop app not found in /Applications — open {} in Desktop to co-view sessions.",
        project.display()
    )
}

fn forward_attached_command(sock: &std::path::Path, cmd: RuntimeCommand, app: &mut app::App) {
    let req = match cmd {
        RuntimeCommand::Submit { task, text, .. } => {
            Some(control::ControlRequest::Send { session: task, text, steer: false })
        }
        RuntimeCommand::Queue { task, text, .. } => {
            Some(control::ControlRequest::Send { session: Some(task), text, steer: false })
        }
        RuntimeCommand::Steer { task, text, .. } => {
            Some(control::ControlRequest::Send { session: Some(task), text, steer: true })
        }
        RuntimeCommand::SpawnParallel { specs } => {
            for spec in specs {
                let _ = control::send_control_request_at_socket(
                    sock,
                    &control::ControlRequest::Spawn {
                        provider: spec.provider,
                        text: spec.text,
                        worktree: spec.isolation == ide_agent::Isolation::Worktree,
                    },
                );
            }
            None
        }
        RuntimeCommand::Cancel(task) => Some(control::ControlRequest::Cancel { task }),
        RuntimeCommand::Respond { task, permission, option } => {
            Some(control::ControlRequest::RespondPermission { task, permission, option })
        }
        RuntimeCommand::AnswerQuestion { task, question, answer } => {
            Some(control::ControlRequest::AnswerQuestion { task, question, answer })
        }
        _ => None,
    };
    if let Some(req) = req {
        match control::send_control_request_at_socket(sock, &req) {
            Ok(resp) => {
                app.submitting = false;
                app.pending_submit = None;
                if resp.ok {
                    app.draft.replace("");
                    if let Some(tid) = resp.task_id
                        && app.selected.is_none()
                    {
                        app.selected = Some(tid);
                    }
                    if let Some(msg) = resp.message {
                        app.notice = msg;
                    }
                } else if let Some(msg) = resp.message {
                    app.notice = msg;
                }
            }
            Err(err) => {
                app.submitting = false;
                app.notice = err;
            }
        }
    }
}

async fn run_attached_tui(project: PathBuf, state_dir: PathBuf, theme: app::ThemeMode) -> Result<()> {
    let sock = control::control_socket_path(&state_dir);
    let (hydration, mut stream_rx) = control::connect_attach_stream(&sock).await.map_err(|e| anyhow::anyhow!("{e}"))?;

    let local_holder_id = format!("attach-{}", std::process::id());
    let local_holder_label = format!("Attached TUI (PID {})", std::process::id());

    let mut app = app::App::new(project.display().to_string());
    app.configure_state_dir(state_dir.clone(), None);
    app.theme = theme;
    app.attached_host = true;
    if !hydration.default_provider.is_empty() {
        app.set_initial_provider(&hydration.default_provider);
    }
    app.providers = hydration.providers;
    for cat in hydration.catalogs {
        let _ = app.apply(runtime::RuntimeEvent::Catalog(cat));
    }
    app.tasks = hydration.tasks.into_iter().map(|t| (t.id.clone(), t)).collect();
    app.histories = hydration.histories;
    app.selected = hydration.status.active_session.or_else(|| app.tasks.keys().next().cloned());
    if let Some(sel) = app.selected.as_ref().and_then(|id| app.tasks.get(id)) {
        app.provider = sel.provider.clone();
    }
    // Automatically claim the writer lease when attaching to an unclaimed headless `--serve` daemon,
    // while preserving read-only observer mode if another human TUI / CLI / Desktop holds the lease!
    if hydration.status.writer_lease.holder_id.starts_with("daemon-") {
        let _ = control::send_control_request_at_socket(
            &sock,
            &control::ControlRequest::TakeLease {
                holder_id: local_holder_id.clone(),
                holder_label: local_holder_label.clone(),
            },
        );
        app.writer_lease_holder = None;
    } else if hydration.status.writer_lease.holder_id != local_holder_id {
        app.writer_lease_holder = Some(hydration.status.writer_lease.holder_label.clone());
    }
    app.notice = format!(
        "Attached to live workspace host (PID {}) · /takeover acquires lease · /detach or Ctrl+Q detaches cleanly.",
        hydration.status.pid
    );

    let (guard, mut terminal) = TerminalGuard::enter()?;
    let mut osc = Osc7501Emitter::new(osc7501_enabled() && io::stdout().is_terminal());

    let input_stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let input_stop_thread = input_stop.clone();
    let (input_tx, mut input_rx) = tokio::sync::mpsc::unbounded_channel::<std::io::Result<Event>>();
    let input_reader = std::thread::spawn(move || {
        while !input_stop_thread.load(std::sync::atomic::Ordering::Acquire) {
            match event::poll(Duration::from_millis(20)) {
                Ok(true) => match event::read() {
                    Ok(ev) => {
                        if input_tx.send(Ok(ev)).is_err() {
                            break;
                        }
                    }
                    Err(err) => {
                        let _ = input_tx.send(Err(err));
                        break;
                    }
                },
                Ok(false) => {}
                Err(_) => break,
            }
        }
    });

    let mut dirty = true;
    let mut tick_timer = tokio::time::interval(Duration::from_millis(32));
    tick_timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    while !app.should_quit {
        dirty |= app.tick_activity(Instant::now());
        dirty |= app.bento.tick(&project);
        if std::mem::take(&mut app.reclaim_writer_lease) {
            let _ = control::send_control_request_at_socket(
                &sock,
                &control::ControlRequest::TakeLease {
                    holder_id: local_holder_id.clone(),
                    holder_label: local_holder_label.clone(),
                },
            );
            app.writer_lease_holder = None;
            dirty = true;
        }
        if std::mem::take(&mut app.request_desktop_handoff) {
            let _ = control::send_control_request_at_socket(
                &sock,
                &control::ControlRequest::DesktopHandoff { rel_path: None, line: None },
            );
            app.notice = launch_desktop_ide_for_project(&project);
            dirty = true;
        }
        osc.emit(app.program_status());
        if dirty {
            let _ = execute!(io::stdout(), BeginSynchronizedUpdate);
            let _ = terminal.draw(|frame| ui::draw(frame, &app));
            let _ = execute!(io::stdout(), EndSynchronizedUpdate);
            dirty = false;
        }

        tokio::select! {
            biased;
            maybe_input = input_rx.recv() => {
                if let Some(Ok(ev)) = maybe_input {
                    dirty = true;
                    match ev {
                        Event::Key(key) => {
                            for cmd in app.handle_key(key) {
                                forward_attached_command(&sock, cmd, &mut app);
                            }
                        }
                        Event::Mouse(mouse) => match mouse.kind {
                            MouseEventKind::ScrollUp => app.mouse_scroll_at(true, mouse.column, mouse.row),
                            MouseEventKind::ScrollDown => app.mouse_scroll_at(false, mouse.column, mouse.row),
                            MouseEventKind::Down(event::MouseButton::Left) => {
                                for cmd in app.mouse_click(mouse.column, mouse.row) {
                                    forward_attached_command(&sock, cmd, &mut app);
                                }
                            }
                            MouseEventKind::Drag(event::MouseButton::Left) => {
                                let _ = app.mouse_drag(mouse.column, mouse.row);
                            }
                            MouseEventKind::Up(event::MouseButton::Left) => {
                                let _ = app.mouse_up();
                            }
                            MouseEventKind::Moved => {
                                dirty = app.mouse_move(mouse.column, mouse.row);
                            }
                            _ => {}
                        },
                        Event::Paste(text) => {
                            for cmd in app.paste(&text) {
                                forward_attached_command(&sock, cmd, &mut app);
                            }
                        }
                        Event::Resize(_, _) => {}
                        _ => {}
                    }
                }
            }
            maybe_frame = stream_rx.recv() => {
                match maybe_frame {
                    Some(control::AttachStreamFrame::Event { event, .. }) => {
                        let event = *event;
                        dirty = true;
                        if app.selected.is_none()
                            && let ide_agent::AgentEvent::Task { ref task } = event
                        {
                            app.selected = Some(task.id.clone());
                        }
                        let rt_ev = match event {
                            ide_agent::AgentEvent::ModelCatalog { catalog } => runtime::RuntimeEvent::Catalog(catalog),
                            other => runtime::RuntimeEvent::Agent(other),
                        };
                        for cmd in app.apply(rt_ev) {
                            forward_attached_command(&sock, cmd, &mut app);
                        }
                    }
                    Some(control::AttachStreamFrame::Lease { writer_lease }) => {
                        dirty = true;
                        if writer_lease.holder_id == local_holder_id {
                            app.writer_lease_holder = None;
                        } else {
                            app.writer_lease_holder = Some(writer_lease.holder_label);
                        }
                    }
                    Some(control::AttachStreamFrame::Closing) | None => {
                        app.notice = "Workspace host closed; detaching TUI.".into();
                        break;
                    }
                }
            }
            _ = tick_timer.tick() => {}
        }
    }

    input_stop.store(true, std::sync::atomic::Ordering::Release);
    let _ = input_reader.join();
    drop(stream_rx);
    osc.clear();
    drop(guard);
    Ok(())
}

fn open_external_editor(state_dir: &std::path::Path, current: &str) -> std::result::Result<Option<String>, String> {
    let editor_raw = std::env::var("VISUAL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| std::env::var("EDITOR").ok().filter(|s| !s.trim().is_empty()))
        .unwrap_or_else(|| if cfg!(windows) { "notepad".into() } else { "vi".into() });
    let parts: Vec<&str> = editor_raw.split_whitespace().collect();
    let Some((&program, extra_args)) = parts.split_first() else {
        return Err("No external editor configured ($VISUAL or $EDITOR).".into());
    };
    let mut temp = tempfile::Builder::new()
        .prefix("prompt-")
        .suffix(".md")
        .tempfile_in(state_dir)
        .map_err(|e| format!("Could not create editor buffer: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(temp.path(), std::fs::Permissions::from_mode(0o600));
    }
    io::Write::write_all(&mut temp, current.as_bytes()).map_err(|e| format!("Could not write editor buffer: {e}"))?;
    io::Write::flush(&mut temp).map_err(|e| format!("Could not flush editor buffer: {e}"))?;

    let status = std::process::Command::new(program)
        .args(extra_args)
        .arg(temp.path())
        .stdin(std::process::Stdio::inherit())
        .stdout(std::process::Stdio::inherit())
        .stderr(std::process::Stdio::inherit())
        .status()
        .map_err(|e| format!("Could not launch editor `{program}`: {e}"))?;
    if !status.success() {
        return Err(format!("Editor `{program}` exited without saving ({status}). Draft unchanged."));
    }
    let bytes = std::fs::read(temp.path()).map_err(|e| format!("Could not read saved editor buffer: {e}"))?;
    let mut updated = String::from_utf8_lossy(&bytes).replace("\r\n", "\n");
    if updated.ends_with('\n') && !current.ends_with('\n') {
        updated.pop();
    }
    if updated == current { Ok(None) } else { Ok(Some(updated)) }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn parse(args: &[&str]) -> Result<Option<Options>> {
        options(args.iter().map(OsString::from))
    }
    #[test]
    fn parses_explicit_local_cli_without_repurposing_gui_commands() {
        assert_eq!(
            parse(&["agent", "project with spaces", "--agent", "cursor", "--data-dir", "/tmp/terminal"]).unwrap(),
            Some(Options {
                project: "project with spaces".into(),
                provider: Some("cursor".into()),
                data_dir: Some("/tmp/terminal".into()),
                ..Default::default()
            })
        );
        assert_eq!(
            parse(&["agent", "--theme", "light"]).unwrap(),
            Some(Options { project: ".".into(), theme: Some(app::ThemeMode::Light), ..Default::default() })
        );
        assert_eq!(
            parse(&["agent", "-c"]).unwrap(),
            Some(Options { project: ".".into(), startup: Some(app::StartupSession::Latest), ..Default::default() })
        );
        assert_eq!(
            parse(&["agent", ".", "--resume", "7f2a"]).unwrap(),
            Some(Options {
                project: ".".into(),
                startup: Some(app::StartupSession::Match("7f2a".into())),
                ..Default::default()
            })
        );
        assert_eq!(
            parse(&["agent", "-r"]).unwrap(),
            Some(Options { project: ".".into(), startup: Some(app::StartupSession::Picker), ..Default::default() })
        );
        assert_eq!(
            parse(&["agent", ".", "-p", "summarize repo", "--json"]).unwrap(),
            Some(Options {
                project: ".".into(),
                print_prompt: Some("summarize repo".into()),
                json: true,
                ..Default::default()
            })
        );
        assert_eq!(
            parse(&["agent", ".", "--list", "--json"]).unwrap(),
            Some(Options { project: ".".into(), list_sessions: true, json: true, ..Default::default() })
        );
        assert_eq!(
            parse(&[
                "agent",
                ".",
                "--agent",
                "claude",
                "-w",
                "--mcp-config",
                "/tmp/mcp.json",
                "--verify",
                "cargo check",
                "-p",
                "fix",
                "--bg",
            ])
            .unwrap(),
            Some(Options {
                project: ".".into(),
                provider: Some("claude".into()),
                print_prompt: Some("fix".into()),
                worktree: true,
                background: true,
                mcp_config: Some("/tmp/mcp.json".into()),
                verify_hook: Some("cargo check".into()),
                ..Default::default()
            })
        );
        assert!(parse(&["agent", "--agent", "copilot"]).unwrap().is_some());
        assert!(parse(&["agent", "--agent", "gemini"]).unwrap().is_some());
        assert_eq!(
            parse(&[
                "agent",
                ".",
                "--attach",
                "--max-cost",
                "$2.50",
                "--max-turns",
                "6",
                "--timeout",
                "10m",
                "--export",
                "replay.html",
                "--sandbox",
                "readonly",
                "--watch-pr",
            ])
            .unwrap(),
            Some(Options {
                project: ".".into(),
                attach: true,
                max_cost_usd: Some(2.50),
                max_turns: Some(6),
                timeout_secs: Some(600),
                export_path: Some("replay.html".into()),
                sandbox: Some(workflow::SandboxMode::ReadOnly),
                watch_pr: true,
                ..Default::default()
            })
        );
        assert_eq!(
            parse(&["agent", "--onboard"]).unwrap(),
            Some(Options { project: ".".into(), onboard: true, ..Default::default() })
        );
        // `coldwave-agent` symlink / direct standalone flag normalization:
        assert_eq!(
            options(normalize_standalone_argv(["/Users/me/.local/bin/coldwave-agent"]).into_iter()).unwrap(),
            Some(Options { project: ".".into(), ..Default::default() })
        );
        assert_eq!(
            options(normalize_standalone_argv(["/Users/me/.local/bin/coldwave-agent", "--onboard"]).into_iter())
                .unwrap(),
            Some(Options { project: ".".into(), onboard: true, ..Default::default() })
        );
        assert_eq!(
            options(
                normalize_standalone_argv(["/Users/me/.local/bin/coldwave-agent", "agent", "--onboard"]).into_iter()
            )
            .unwrap(),
            Some(Options { project: ".".into(), onboard: true, ..Default::default() })
        );
        assert_eq!(
            options(normalize_standalone_argv(["coldwave-agent", "my-repo", "-w"]).into_iter()).unwrap(),
            Some(Options { project: "my-repo".into(), worktree: true, ..Default::default() })
        );
        assert_eq!(
            options(normalize_standalone_argv(["coldwave", "--onboard"]).into_iter()).unwrap(),
            Some(Options { project: ".".into(), onboard: true, ..Default::default() })
        );
        // `# OpenIDEA command launcher v1` POSIX wrapper passes `--cli "$@"`; handle case-insensitive APFS `Coldwave`/`coldwave` binary seamlessly:
        assert_eq!(
            options(
                normalize_standalone_argv(["/repo/target/debug/ColdwaveStudio", "--cli", "agent", "."]).into_iter()
            )
            .unwrap(),
            Some(Options { project: ".".into(), ..Default::default() })
        );
        assert!(options(normalize_standalone_argv(["coldwave", "diff", "a", "b"]).into_iter()).is_err());
        assert!(parse(&["agent", "--max-cost", "0"]).is_err());
        assert!(parse(&["agent", "--max-turns", "0"]).is_err());
        assert!(parse(&["agent", "--sandbox=invented"]).is_err());
        assert!(parse(&["agent", "--theme", "neon"]).is_err());
        assert!(parse(&["agent", "--agent", "invented-agent"]).is_err());
        assert!(parse(&["agent", "--data-dir"]).is_err());
        assert!(parse(&["agent", "--unknown"]).is_err());
        assert!(parse(&["agent", "a", "b"]).is_err());
        assert!(parse(&["diff"]).is_err());
    }

    #[test]
    fn encodes_and_sanitizes_osc7501_program_status() {
        use base64::{Engine as _, engine::general_purpose::STANDARD};
        assert_eq!(
            encode_osc7501(&app::ProgramStatus { state: app::ProgramState::Idle, msg: None }),
            "\x1b]7501;state=idle:app=coldwave\x1b\\"
        );
        let working = encode_osc7501(&app::ProgramStatus {
            state: app::ProgramState::Working,
            msg: Some("Running cargo\x1b]7501;evil\x07\ntest".into()),
        });
        assert!(working.starts_with("\x1b]7501;state=working:app=coldwave:msg="));
        assert!(working.ends_with("\x1b\\"));
        let b64 =
            working.strip_prefix("\x1b]7501;state=working:app=coldwave:msg=").unwrap().strip_suffix("\x1b\\").unwrap();
        let decoded = String::from_utf8(STANDARD.decode(b64).unwrap()).unwrap();
        assert_eq!(decoded, "Running cargo]7501;evil test");
        assert!(!decoded.chars().any(char::is_control));

        let perm = encode_osc7501(&app::ProgramStatus {
            state: app::ProgramState::BlockedPermission,
            msg: Some("Approve git push".into()),
        });
        assert!(perm.starts_with("\x1b]7501;state=blocked:kind=permission:app=coldwave:msg="));
        assert_eq!(OSC7501_CLEAR, "\x1b]7501;state=clear\x1b\\");
    }

    #[test]
    fn the_terminal_client_has_the_apps_version() {
        // One version by construction: the constant is the package's, the package takes
        // the workspace's, and the app's two manifests say the same number.
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let read = |path: &str| std::fs::read_to_string(root.join(path)).unwrap();
        let json_version = |path: &str| {
            let value: serde_json::Value = serde_json::from_str(&read(path)).unwrap();
            value["version"].as_str().unwrap().to_owned()
        };
        assert_eq!(version::TERMINAL_VERSION, env!("CARGO_PKG_VERSION"));
        assert!(read("crates/ide-tui/Cargo.toml").contains("version.workspace = true"));
        assert_eq!(json_version("package.json"), version::TERMINAL_VERSION);
        assert_eq!(json_version("src-tauri/tauri.conf.json"), version::TERMINAL_VERSION);
    }
}
