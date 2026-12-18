use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::crew::{CrewService, CrewView};
use ide_agent::{
    AgentAcceptOutcome, AgentCatalogs, AgentChange, AgentChangesView, AgentCommand, AgentConfigChoice,
    AgentConfigOption, AgentEntry, AgentEvent, AgentImage, AgentManager, AgentModelCatalog, AgentPaths, AgentPrompt,
    AgentProvider, AgentStatus, AgentTask, ExternalSession, Isolation, McpServer, NewAgentTask,
};

use ide_core::IpcPath;
use ide_core::settings::{AgentSecuritySettings, NewTaskApprovals};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio::task::{JoinHandle, JoinSet};

#[derive(Clone, Debug)]
pub struct ParallelSpawnSpec {
    pub provider: String,
    pub text: String,
    pub files: Vec<PathBuf>,
    pub images: Vec<AgentImage>,
    pub config: Vec<AgentConfigChoice>,
    pub isolation: Isolation,
}

#[derive(Debug)]
pub enum RuntimeCommand {
    StopCrewObservation,
    Crew(CrewCommand),
    Discover(String),
    Retry(String),
    Submit {
        task: Option<String>,
        provider: String,
        text: String,
        files: Vec<PathBuf>,
        images: Vec<AgentImage>,
        config: Vec<AgentConfigChoice>,
        isolation: Isolation,
    },
    SpawnParallel {
        specs: Vec<ParallelSpawnSpec>,
    },
    Queue {
        task: String,
        text: String,
        files: Vec<PathBuf>,
        images: Vec<AgentImage>,
    },
    Unqueue {
        task: String,
        queued: String,
    },
    Steer {
        task: String,
        text: String,
        files: Vec<PathBuf>,
        images: Vec<AgentImage>,
    },
    Fork {
        task: String,
        turns: Option<u32>,
    },
    Rollback {
        task: String,
        turns: u32,
        restore_code: bool,
    },
    LoadSubagentEntries {
        task: String,
        subagent: String,
    },
    CancelSubagent {
        task: String,
        subagent: String,
    },
    StopBackground {
        task: String,
        background: String,
    },
    LoadChanges {
        task: String,
    },
    AcceptChanges {
        task: String,
        rel_paths: Option<Vec<String>>,
    },
    RevertChanges {
        task: String,
        rel_paths: Option<Vec<String>>,
        since_start: bool,
    },
    ToggleMcpGlobal {
        name: String,
        enabled: bool,
    },
    SetMcpSessionOverride {
        task: String,
        name: String,
        enabled: Option<bool>,
    },
    DiscoverCommands {
        provider: String,
        task: Option<String>,
    },
    RunHook {
        task: Option<String>,
        cwd: PathBuf,
        command: String,
        auto_fix: bool,
    },
    DiscoverExternalSessions,
    ImportExternalSession {
        provider: String,
        session_id: String,
    },
    SetConfig {
        task: String,
        option: String,
        value: String,
    },
    Respond {
        task: String,
        permission: u32,
        option: Option<String>,
    },
    AnswerQuestion {
        task: String,
        question: String,
        answer: Option<String>,
    },
    Cancel(String),
    Resume(String),
    RefreshEntries(String),
    LoadDiff,
    LoadTaskDiff {
        task: Option<String>,
    },
    ApplyHunk {
        task: Option<String>,
        patch: String,
        reverse: bool,
    },
    SearchSymbols {
        query: String,
    },
    SearchCodebase {
        query: String,
    },
    InspectCiFailures {
        auto_repair: bool,
    },
    SetSandboxMode(crate::workflow::SandboxMode),
    CompareSessions,
    CreatePullRequest {
        task: Option<String>,
        title: Option<String>,
        prefer_forge: Option<crate::workflow::ForgeKind>,
    },
    FetchIssue {
        task: Option<String>,
        issue_ref: String,
    },
    FetchMrReview {
        task: Option<String>,
        mr_ref: Option<String>,
    },
    RunDebug {
        task: Option<String>,
        spec: String,
    },
    LoadRepoGraph {
        focus_file: Option<String>,
    },
    RefreshCollabState,
    SendPeerBus {
        from: String,
        to: String,
        kind: Option<String>,
        body: String,
    },
    ManageFileLeases {
        claim: Option<(String, Vec<String>, Option<String>)>,
        release_owner: Option<String>,
    },
    StartDevWatch {
        command: String,
    },
    StopDevWatch,
    ClearDevWatch,
    RunCritique {
        task: Option<String>,
        requested_critic: Option<String>,
    },
    PruneWorktrees {
        force: bool,
    },
    DeleteTask {
        task: String,
        remove_worktree: bool,
    },
    IndexProjectFiles,
    PasteClipboardImage,
    AttachImageFromPath(PathBuf),
    RunDoctor,
    RunShell {
        id: u64,
        command: String,
    },
    CancelShell(u64),
    Shutdown,
}

#[derive(Debug)]
pub enum CrewCommand {
    Discover,
    Connect,
    Disconnect,
    Select(String),
    Submit { account: String, member: String, text: String },
    AnswerAsk { account: String, member: String, ask_id: String, answer: Option<String> },
    Poll,
    Acknowledge(String),
}

#[derive(Debug)]
pub enum RuntimeEvent {
    Crew(CrewView),
    CrewSubmitted {
        view: CrewView,
        text: String,
    },
    CrewError {
        view: CrewView,
        message: String,
    },
    CrewRejected(String),
    Initial {
        providers: Vec<AgentProvider>,
        tasks: Vec<AgentTask>,
    },
    Providers(Vec<AgentProvider>),
    Agent(AgentEvent),
    Catalog(AgentModelCatalog),
    Entries {
        task: String,
        entries: Vec<AgentEntry>,
    },
    SubagentEntries {
        task: String,
        subagent: String,
        entries: Vec<AgentEntry>,
    },
    TaskChanges {
        task: String,
        changes: Vec<AgentChange>,
        uncommitted_count: usize,
        commit_count: usize,
    },
    ChangesAccepted {
        task: String,
        outcome: AgentAcceptOutcome,
    },
    ChangesReverted {
        task: String,
    },
    McpServers(Vec<McpServer>),
    ProviderCommands {
        provider: String,
        commands: Vec<AgentCommand>,
    },
    HookFinished {
        task: Option<String>,
        outcome: crate::harness::HookOutcome,
        auto_fix: bool,
    },
    ParallelSpawned {
        tasks: Vec<AgentTask>,
        errors: Vec<String>,
    },
    Diff(String),
    HunkApplied {
        reverse: bool,
        message: String,
    },
    Symbols(Vec<crate::intel::WorkspaceSymbol>),
    CodebaseResults {
        query: String,
        hits: Vec<crate::intel::CodebaseChunk>,
    },
    CiReport {
        report: Result<crate::workflow::CiFailureReport, String>,
        auto_repair: bool,
    },
    SessionComparisons(Vec<SessionScorecard>),
    PullRequestCreated(Result<String, String>),
    IssueFetched(Result<crate::workflow::IssueAutopilotSpec, String>),
    MrReviewFetched(Result<crate::workflow::MrReviewSpec, String>),
    DebugCompleted(Result<crate::intel::DebugSlashOutcome, String>),
    RepoGraphLoaded(Result<crate::collab::RepoGraphReport, String>),
    CollabStateUpdated {
        bus_messages: Vec<crate::collab::PeerBusMessage>,
        conflict_radar: crate::collab::ConflictRadarSnapshot,
    },
    PeerBusDelivered {
        message: crate::collab::PeerBusMessage,
        routed_task: Option<String>,
    },
    FileLeasesUpdated(Result<String, String>),
    DevWatchUpdated {
        snapshot: crate::collab::DevWatchSnapshot,
        latest_error: Option<String>,
    },
    CritiqueStarted {
        critic_task_id: String,
        target_task_id: Option<String>,
        author_provider: String,
        critic_provider: String,
        cross_model: bool,
        diff_text: String,
    },
    WorktreesPruned(ide_agent::WorktreePruneReport),
    ProjectFiles(Vec<String>),
    ClipboardImage(Result<AgentImage, String>),
    ClipboardFile(PathBuf),
    DoctorCompleted(crate::onboard::DoctorReport),
    ShellOutput {
        id: u64,
        command: String,
        output: String,
        exit_code: Option<i32>,
        duration_ms: u64,
        timed_out: bool,
    },
    ExternalSessions(Vec<ExternalSession>),
    ImportedSession(AgentTask),
    Forked(AgentTask),
    RolledBack {
        task: String,
        restored_prompt: Option<String>,
    },
    Unqueued {
        restored_prompt: String,
        restored_images: Vec<AgentImage>,
    },
    Queued {
        text: String,
    },
    QueueFailed {
        restored_prompt: String,
        restored_images: Vec<AgentImage>,
        error: String,
    },
    Submitted {
        task: String,
        text: String,
    },
    LocalRejected(String),
    Error(String),
}

#[derive(Clone, Debug)]
pub struct SessionScorecard {
    pub id: String,
    pub provider: String,
    pub title: String,
    pub status: AgentStatus,
    pub branch: Option<String>,
    pub worktree: bool,
    pub files_changed: usize,
    pub added: u32,
    pub removed: u32,
    pub commits: usize,
}

#[derive(Clone, Copy)]
enum Operation {
    Other,
    Local,
    Crew,
}
impl Operation {
    fn of(command: &RuntimeCommand) -> Self {
        match command {
            RuntimeCommand::Submit { .. } => Self::Local,
            RuntimeCommand::Crew(_) => Self::Crew,
            _ => Self::Other,
        }
    }
    fn failed(self, message: String) -> RuntimeEvent {
        match self {
            Self::Local => RuntimeEvent::LocalRejected(message),
            Self::Crew => RuntimeEvent::CrewRejected(message),
            Self::Other => RuntimeEvent::Error(message),
        }
    }
}

#[derive(Default)]
struct State {
    tasks: HashMap<String, AgentTask>,
    catalogs: HashMap<String, AgentModelCatalog>,
    catalog_revisions: HashMap<String, u64>,
    pending: HashSet<String>,
    backend_dir: PathBuf,
    mcp_config_override: Option<PathBuf>,
    sandbox_mode: crate::workflow::SandboxMode,
}

struct ShutdownGuard(Arc<AgentManager>);

impl Drop for ShutdownGuard {
    fn drop(&mut self) {
        self.0.shutdown();
    }
}

/// `state_dir` is private to this workspace and locked by the executable for this task's lifetime.
#[cfg_attr(not(test), allow(dead_code))]
pub fn spawn(
    project_root: PathBuf,
    state_dir: PathBuf,
) -> (UnboundedSender<RuntimeCommand>, UnboundedReceiver<RuntimeEvent>, JoinHandle<()>) {
    spawn_with_options(project_root, state_dir, None)
}

pub fn spawn_with_options(
    project_root: PathBuf,
    state_dir: PathBuf,
    mcp_config_override: Option<PathBuf>,
) -> (UnboundedSender<RuntimeCommand>, UnboundedReceiver<RuntimeEvent>, JoinHandle<()>) {
    let (commands, mut incoming) = unbounded_channel();
    let (events, outgoing) = unbounded_channel();
    let join = tokio::spawn(async move {
        let crew = Arc::new(tokio::sync::Mutex::new(CrewService::new(project_root.clone(), state_dir.clone())));
        let diff_project_root = project_root.clone();
        let mcp_root = project_root.clone();
        let mcp_state_dir = state_dir.clone();
        let mcp_extra = mcp_config_override.clone();
        let manager = Arc::new(AgentManager::new(
            AgentPaths {
                project_root,
                store_dir: state_dir.join("tasks"),
                worktrees_dir: state_dir.join("worktrees"),
                models_file: state_dir.join("models.json"),
                catalogs: Arc::<AgentCatalogs>::default(),
                custom_agents_dir: Some(state_dir.join("agents")),
                home_dir: std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from),
                env_secrets: None,
            },
            tokio::runtime::Handle::current(),
        ));
        let _shutdown = ShutdownGuard(manager.clone());
        manager.set_new_task_approvals_hook(Arc::new(|| NewTaskApprovals::Ask));
        manager.set_security_hook(Arc::new(AgentSecuritySettings::default));
        manager.set_strict_config(true);
        let hook_root = mcp_root.clone();
        let hook_state = mcp_state_dir.clone();
        let hook_extra = mcp_extra.clone();
        manager.set_mcp_servers_hook(Box::new(move || {
            crate::harness::resolve_mcp_server_secrets(crate::harness::load_mcp_servers(
                &hook_root,
                &hook_state,
                hook_extra.as_deref(),
            ))
        }));
        let setup_error = crate::backend::configure(&manager, &state_dir).err();
        let state =
            Arc::new(Mutex::new(State { backend_dir: state_dir.clone(), mcp_config_override, ..Default::default() }));
        let callback_state = state.clone();
        let callback_events = events.clone();
        let tasks = manager.subscribe_as(
            "",
            Arc::new(move |event| {
                if let AgentEvent::ModelCatalog { catalog } = event {
                    publish_catalog(&callback_state, &callback_events, catalog, None);
                    return;
                }
                {
                    let mut state = callback_state.lock().unwrap_or_else(|e| e.into_inner());
                    match &event {
                        AgentEvent::Task { task } => {
                            if !matches!(
                                task.status,
                                AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput
                            ) {
                                state.pending.remove(&task.id);
                            }
                            state.tasks.insert(task.id.clone(), *task.clone());
                        }
                        AgentEvent::Removed { id } => {
                            state.tasks.remove(id);
                        }
                        _ => {}
                    }
                }
                let _ = callback_events.send(RuntimeEvent::Agent(event));
            }),
        );
        state.lock().unwrap_or_else(|e| e.into_inner()).tasks =
            tasks.iter().map(|task| (task.id.clone(), task.clone())).collect();
        let providers: Vec<_> = manager.providers().into_iter().filter(|p| supported(&p.id)).collect();
        let restored: HashSet<_> = tasks.iter().map(|task| task.id.as_str()).collect();
        let skipped: Vec<_> = std::fs::read_dir(state_dir.join("tasks"))
            .into_iter()
            .flatten()
            .flatten()
            .map(|file| file.path())
            .filter(|path| path.extension().is_some_and(|extension| extension == "json"))
            .filter(|path| path.file_stem().and_then(|name| name.to_str()).is_none_or(|id| !restored.contains(id)))
            .collect();
        let _ = events.send(RuntimeEvent::Initial { providers, tasks });
        if let Some(error) = setup_error {
            let _ = events.send(RuntimeEvent::Error(error));
        }
        if !skipped.is_empty() {
            let _ = events.send(RuntimeEvent::Error(format!(
                "{} saved session file(s) could not be restored. Original files were preserved in {}.",
                skipped.len(),
                state_dir.join("tasks").display()
            )));
        }
        let initial_mcp = crate::harness::load_mcp_servers(&mcp_root, &mcp_state_dir, mcp_extra.as_deref());
        let _ = events.send(RuntimeEvent::McpServers(initial_mcp));
        let mut jobs = JoinSet::new();
        {
            let startup_mgr = manager.clone();
            jobs.spawn(async move {
                let _ = startup_mgr.prune_worktrees(true, false).await;
                Vec::new()
            });
        }
        let mut active = HashMap::new();
        let mut mutation = None;
        let shell_cancels: Arc<Mutex<HashMap<u64, tokio::sync::oneshot::Sender<()>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let mut dev_watcher: Option<crate::collab::DevWatcherHandle> = None;
        let project_root_for_diff = diff_project_root;
        let mut last_collab_sig = crate::collab::collab_disk_signature(&project_root_for_diff);
        if last_collab_sig.is_some_and(|(bl, _, ll, _)| bl > 0 || ll > 0) {
            let init_root = project_root_for_diff.clone();
            let init_events = events.clone();
            jobs.spawn(async move {
                let (bus_messages, conflict_radar) = tokio::task::spawn_blocking(move || {
                    let msgs = crate::collab::read_peer_inbox(&init_root, "", false, false, 80).unwrap_or_default();
                    let radar = crate::collab::scan_worktree_conflicts(&init_root, &[]);
                    (msgs, radar)
                })
                .await
                .unwrap_or_default();
                let _ = init_events.send(RuntimeEvent::CollabStateUpdated { bus_messages, conflict_radar });
                Vec::new()
            });
        }
        let mut collab_tick = tokio::time::interval(std::time::Duration::from_millis(1200));
        collab_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                biased;
                result = jobs.join_next_with_id(), if !jobs.is_empty() => {
                    match result {
                        Some(Ok((id, updates))) => {
                            active.remove(&id);
                            if mutation == Some(id) { mutation = None; }
                            for update in updates { let _ = events.send(update); }
                        }
                        Some(Err(error)) => {
                            let id = error.id();
                            if mutation == Some(id) { mutation = None; }
                            let operation = active.remove(&id).unwrap_or(Operation::Other);
                            let _ = events.send(operation.failed(format!("Agent operation failed: {error}")));
                        }
                        _ => {}
                    }
                }
                command = incoming.recv() => {
                    let Some(command) = command else { break };
                    if matches!(command, RuntimeCommand::Shutdown) { break; }
                    if let RuntimeCommand::CancelShell(shell_id) = command {
                        if let Some(cancel) = shell_cancels.lock().unwrap_or_else(|e| e.into_inner()).remove(&shell_id) {
                            let _ = cancel.send(());
                        }
                        continue;
                    }
                    if let RuntimeCommand::StartDevWatch { command: watch_cmd } = command {
                        dev_watcher.take();
                        let sandbox_mode = state.lock().unwrap_or_else(|e| e.into_inner()).sandbox_mode;
                        let watch_events = events.clone();
                        match crate::collab::spawn_dev_watcher(
                            &project_root_for_diff,
                            &watch_cmd,
                            sandbox_mode,
                            move |snapshot, latest_error| {
                                let _ = watch_events.send(RuntimeEvent::DevWatchUpdated { snapshot, latest_error });
                            },
                        ) {
                            Ok(handle) => {
                                dev_watcher = Some(handle);
                            }
                            Err(err) => {
                                let _ = events.send(RuntimeEvent::Error(err));
                            }
                        }
                        continue;
                    }
                    if matches!(command, RuntimeCommand::StopDevWatch) {
                        dev_watcher.take();
                        let mut stopped_snap =
                            crate::collab::read_dev_logs(&project_root_for_diff, 80, false).unwrap_or_default();
                        stopped_snap.running = false;
                        let _ = events.send(RuntimeEvent::DevWatchUpdated {
                            snapshot: stopped_snap,
                            latest_error: None,
                        });
                        continue;
                    }
                    if matches!(command, RuntimeCommand::ClearDevWatch) {
                        dev_watcher.take();
                        if let Ok(dir) = crate::collab::collab_dir(&project_root_for_diff) {
                            let _ = std::fs::remove_file(dir.join("dev-watch.json"));
                        }
                        let _ = events.send(RuntimeEvent::DevWatchUpdated {
                            snapshot: crate::collab::DevWatchSnapshot::default(),
                            latest_error: None,
                        });
                        continue;
                    }
                    let mutates = matches!(
                        &command,
                        RuntimeCommand::Submit { .. }
                            | RuntimeCommand::SetConfig { .. }
                            | RuntimeCommand::Crew(
                                CrewCommand::Submit { .. }
                                    | CrewCommand::AnswerAsk { .. }
                                    | CrewCommand::Connect
                                    | CrewCommand::Disconnect
                                    | CrewCommand::Select(_)
                                    | CrewCommand::Acknowledge(_)
                            )
                    );
                    let operation = Operation::of(&command);
                    if mutates && mutation.is_some() {
                        let _ = events.send(operation.failed("An agent operation is pending. Wait for its result before sending or changing settings.".into()));
                        continue;
                    }
                    let manager = manager.clone();
                    let crew = crew.clone();
                    let state = state.clone();
                    let events = events.clone();
                    let diff_root = project_root_for_diff.clone();
                    let shell_cancels = shell_cancels.clone();
                    let job = jobs.spawn(async move {
                        let (buffered, mut updates) = unbounded_channel();
                        let sink = if mutates { &buffered } else { &events };
                        match command {
                            RuntimeCommand::Crew(command) => handle_crew(command, &crew, sink).await,
                            RuntimeCommand::StopCrewObservation => { if let Ok(service) = crew.lock().await.as_mut() { service.stop_observing().await; } },
                            RuntimeCommand::LoadDiff => {
                                let text = load_workspace_diff(diff_root, None).await;
                                let _ = sink.send(RuntimeEvent::Diff(text));
                            }
                            RuntimeCommand::SearchSymbols { query } => {
                                let syms = tokio::task::spawn_blocking(move || {
                                    crate::intel::workspace_symbols(&diff_root, &query, 120)
                                })
                                .await
                                .unwrap_or_default();
                                let _ = sink.send(RuntimeEvent::Symbols(syms));
                            }
                            RuntimeCommand::SearchCodebase { query } => {
                                let st_dir = state.lock().unwrap_or_else(|e| e.into_inner()).backend_dir.clone();
                                let q_clone = query.clone();
                                let hits = tokio::task::spawn_blocking(move || {
                                    crate::intel::semantic_search(&diff_root, Some(&st_dir), &q_clone, 20)
                                })
                                .await
                                .unwrap_or_default();
                                let _ = sink.send(RuntimeEvent::CodebaseResults { query, hits });
                            }
                            RuntimeCommand::InspectCiFailures { auto_repair } => {
                                let report = tokio::task::spawn_blocking(move || {
                                    crate::workflow::inspect_branch_ci_failures(&diff_root)
                                })
                                .await
                                .unwrap_or_else(|e| Err(format!("CI inspector panicked: {e}")));
                                let _ = sink.send(RuntimeEvent::CiReport { report, auto_repair });
                            }
                            RuntimeCommand::SetSandboxMode(mode) => {
                                state.lock().unwrap_or_else(|e| e.into_inner()).sandbox_mode = mode;
                            }
                            RuntimeCommand::IndexProjectFiles => {
                                let files = tokio::task::spawn_blocking(move || {
                                    crate::app::collect_project_files(&diff_root, 1500)
                                })
                                .await
                                .unwrap_or_default();
                                let _ = sink.send(RuntimeEvent::ProjectFiles(files));
                            }
                            RuntimeCommand::PasteClipboardImage => {
                                let outcome = tokio::task::spawn_blocking(read_clipboard_payload)
                                    .await
                                    .unwrap_or_else(|_| {
                                        ClipboardOutcome::Image(Err("Could not inspect system clipboard.".into()))
                                    });
                                match outcome {
                                    ClipboardOutcome::Image(image) => {
                                        let _ = sink.send(RuntimeEvent::ClipboardImage(image));
                                    }
                                    ClipboardOutcome::File(path) => {
                                        let _ = sink.send(RuntimeEvent::ClipboardFile(path));
                                    }
                                }
                            }
                            RuntimeCommand::AttachImageFromPath(path) => {
                                let image = tokio::task::spawn_blocking(move || load_image_file_any_format(&path))
                                    .await
                                    .unwrap_or_else(|_| Err("Could not load dropped image.".into()));
                                let _ = sink.send(RuntimeEvent::ClipboardImage(image));
                            }
                            RuntimeCommand::RunDoctor => {
                                let providers = manager.providers();
                                let report = tokio::task::spawn_blocking(move || {
                                    crate::onboard::run_doctor_probe(&diff_root, &providers)
                                })
                                .await
                                .unwrap_or_default();
                                let _ = sink.send(RuntimeEvent::DoctorCompleted(report));
                            }
                            RuntimeCommand::RunShell { id, command } => {
                                let (sandbox_mode, st_dir) = {
                                    let st = state.lock().unwrap_or_else(|e| e.into_inner());
                                    (st.sandbox_mode, st.backend_dir.clone())
                                };
                                let (tx, rx) = tokio::sync::oneshot::channel();
                                shell_cancels.lock().unwrap_or_else(|e| e.into_inner()).insert(id, tx);
                                let event = run_inline_shell(diff_root, st_dir, sandbox_mode, id, command, rx).await;
                                shell_cancels.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                                let _ = sink.send(event);
                            }
                            RuntimeCommand::RunHook { task, cwd, command, auto_fix } => {
                                let (sandbox_mode, st_dir) = {
                                    let st = state.lock().unwrap_or_else(|e| e.into_inner());
                                    (st.sandbox_mode, st.backend_dir.clone())
                                };
                                let cmd_for_worker = command.clone();
                                let outcome = tokio::task::spawn_blocking(move || {
                                    crate::harness::execute_hook_with_sandbox(
                                        &cmd_for_worker,
                                        &cwd,
                                        std::time::Duration::from_secs(45),
                                        sandbox_mode,
                                        &diff_root,
                                        Some(&st_dir),
                                    )
                                })
                                .await
                                .unwrap_or_else(|_| crate::harness::HookOutcome {
                                    command,
                                    passed: false,
                                    exit_code: None,
                                    duration_ms: 0,
                                    output: "Hook worker panicked.".into(),
                                });
                                let _ = sink.send(RuntimeEvent::HookFinished { task, outcome, auto_fix });
                            }
                            command => if let Err(error) = handle(command, &manager, &state, &diff_root, sink).await {
                                let _ = sink.send(operation.failed(error));
                            },
                        }
                        let mut completed = Vec::new();
                        while let Ok(update) = updates.try_recv() { completed.push(update); }
                        completed
                    });
                    active.insert(job.id(), operation);
                    if mutates { mutation = Some(job.id()); }
                }
                _ = collab_tick.tick() => {
                    if dev_watcher.as_ref().is_some_and(crate::collab::DevWatcherHandle::has_exited) {
                        dev_watcher.take();
                    }
                    let next_sig = crate::collab::collab_disk_signature(&project_root_for_diff);
                    if next_sig != last_collab_sig {
                        last_collab_sig = next_sig;
                        let worktrees: Vec<(String, String, PathBuf)> = {
                            let st = state.lock().unwrap_or_else(|e| e.into_inner());
                            st.tasks
                                .values()
                                .map(|t| {
                                    let short = t.id.chars().take(6).collect::<String>();
                                    (format!("{short} · {}", t.title), t.id.clone(), t.cwd.0.clone())
                                })
                                .collect()
                        };
                        let root = project_root_for_diff.clone();
                        let poll_events = events.clone();
                        jobs.spawn(async move {
                            let (bus_messages, conflict_radar) = tokio::task::spawn_blocking(move || {
                                let msgs = crate::collab::read_peer_inbox(&root, "", false, false, 80).unwrap_or_default();
                                let radar = crate::collab::scan_worktree_conflicts(&root, &worktrees);
                                (msgs, radar)
                            })
                            .await
                            .unwrap_or_default();
                            let _ = poll_events.send(RuntimeEvent::CollabStateUpdated { bus_messages, conflict_radar });
                            Vec::new()
                        });
                    }
                }
            }
        }
        jobs.abort_all();
        while jobs.join_next().await.is_some() {}
        manager.shutdown();
        let _ = manager.prune_worktrees(true, false).await;
        if let Ok(service) = crew.lock().await.as_mut() {
            service.shutdown().await;
        }
    });
    (commands, outgoing, join)
}

async fn handle_crew(
    command: CrewCommand,
    service: &tokio::sync::Mutex<Result<CrewService, String>>,
    events: &UnboundedSender<RuntimeEvent>,
) {
    let mut service = service.lock().await;
    let service = match service.as_mut() {
        Ok(service) => service,
        Err(message) => {
            let _ = events.send(RuntimeEvent::CrewError { view: CrewView::default(), message: message.clone() });
            return;
        }
    };
    let submitted = if let CrewCommand::Submit { text, .. } = &command { Some(text.clone()) } else { None };
    let result = match command {
        CrewCommand::Discover => service.discover().await,
        CrewCommand::Connect => service.connect().await,
        CrewCommand::Disconnect => service.disconnect().await,
        CrewCommand::Select(member) => service.select(&member).await,
        CrewCommand::Submit { account, member, text } => service.submit(&account, &member, &text).await,
        CrewCommand::AnswerAsk { account, member, ask_id, answer } => {
            service.answer_ask(&account, &member, &ask_id, answer).await
        }
        CrewCommand::Poll => service.poll().await,
        CrewCommand::Acknowledge(record) => service.acknowledge(&record),
    };
    let event = match result {
        Ok(view) => match submitted {
            Some(text) => RuntimeEvent::CrewSubmitted { view, text },
            None => RuntimeEvent::Crew(view),
        },
        Err(message) => RuntimeEvent::CrewError { view: service.snapshot(), message },
    };
    let _ = events.send(event);
}

fn supported(provider: &str) -> bool {
    crate::harness::is_supported_provider(provider)
}

fn publish_catalog(
    state: &Mutex<State>,
    events: &UnboundedSender<RuntimeEvent>,
    catalog: AgentModelCatalog,
    expected_revision: Option<u64>,
) -> bool {
    let catalog = safe_catalog(catalog);
    let mut state = state.lock().unwrap_or_else(|e| e.into_inner());
    let revision = state.catalog_revisions.get(&catalog.provider).copied().unwrap_or_default();
    if expected_revision.is_some_and(|expected| expected != revision) {
        return false;
    }
    if let Some(error) = &catalog.error
        && state.catalogs.get(&catalog.provider).and_then(|previous| previous.error.as_ref()) != Some(error)
    {
        tracing::warn!(provider = %catalog.provider, %error, "agent settings discovery failed");
    }
    state.catalog_revisions.insert(catalog.provider.clone(), revision.wrapping_add(1));
    state.catalogs.insert(catalog.provider.clone(), catalog.clone());
    let _ = events.send(RuntimeEvent::Catalog(catalog));
    true
}

fn discover(
    manager: &AgentManager,
    state: &Mutex<State>,
    events: &UnboundedSender<RuntimeEvent>,
    provider: &str,
    force: bool,
) {
    if !supported(provider) {
        let _ = events.send(RuntimeEvent::Error("This agent is not included in the local MVP.".into()));
        return;
    }
    let backend_dir = state.lock().unwrap_or_else(|e| e.into_inner()).backend_dir.clone();
    if force && let Err(error) = crate::backend::configure(manager, &backend_dir) {
        let _ = events.send(RuntimeEvent::Error(error));
    }
    let providers = manager.providers().into_iter().filter(|p| supported(&p.id)).collect();
    let _ = events.send(RuntimeEvent::Providers(providers));
    let revision =
        state.lock().unwrap_or_else(|e| e.into_inner()).catalog_revisions.get(provider).copied().unwrap_or_default();
    match manager.refresh_models(provider, force, None) {
        Ok(catalog) => {
            // Discovery can complete on another worker before refresh_models returns its initial snapshot.
            publish_catalog(state, events, catalog, Some(revision));
        }
        Err(error) => {
            tracing::warn!(%provider, error = %error.message, "agent settings discovery failed");
            let _ = events.send(RuntimeEvent::Error(format!(
                "{provider} settings unavailable: {}. Use /retry after resolving this.",
                error.message
            )));
        }
    }
}

pub fn catalog_problem(catalog: &AgentModelCatalog) -> Option<String> {
    let provider = crate::harness::provider_display_name(&catalog.provider);
    if let Some(error) = &catalog.error {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0.0, |elapsed| elapsed.as_millis() as f64);
        let wait =
            catalog.retry_at_ms.filter(|at| at.is_finite() && *at > now).map(|at| ((at - now) / 1000.0).ceil() as u64);
        let retry = wait.map_or_else(
            || "Use /retry after resolving this.".into(),
            |seconds| format!("Use /retry in {seconds}s after resolving this."),
        );
        return Some(format!("{provider} settings unavailable: {error}. {retry}"));
    }
    if catalog.refreshing && (catalog.refreshed_at_ms.is_none() || catalog.config.is_empty()) {
        return Some(format!("Discovering {provider} settings… Your draft is kept; send it when settings appear."));
    }
    if catalog.refreshed_at_ms.is_none() {
        return Some(format!("{provider} settings need discovery. Use /retry; your draft is kept."));
    }
    if catalog.config.is_empty() {
        return Some(format!("{provider} returned no selectable settings. Use /retry to discover them again."));
    }
    None
}

fn permission_setting(option: &AgentConfigOption) -> bool {
    matches!(option.category.as_deref(), Some("mode" | "approval" | "permissions"))
}

fn safe_default(provider: &str, option: &AgentConfigOption, value: &str) -> bool {
    match option.category.as_deref() {
        Some("mode") if provider == "codex" => matches!(value, "ask" | "read-only"),
        Some("approval") => matches!(value, "ask" | "default"),
        Some("permissions") => matches!(value, "off" | "false"),
        Some("mode") => {
            let lower = value.to_ascii_lowercase();
            let tail: String =
                lower.rsplit(['#', '/']).next().unwrap_or_default().chars().filter(char::is_ascii_lowercase).collect();
            !tail.contains("bypass") && !tail.contains("fullaccess") && !matches!(tail.as_str(), "yolo" | "dangerous")
        }
        _ => true,
    }
}

fn safe_catalog(mut catalog: AgentModelCatalog) -> AgentModelCatalog {
    let has_dedicated_approval =
        catalog.config.iter().any(|opt| matches!(opt.category.as_deref(), Some("approval" | "permissions")));
    for option in &mut catalog.config {
        if !permission_setting(option) {
            continue;
        }
        let prefer_current = has_dedicated_approval && option.category.as_deref() == Some("mode");
        let safe = if prefer_current {
            option
                .current
                .as_ref()
                .and_then(|current| {
                    option
                        .values
                        .iter()
                        .find(|v| &v.value == current && safe_default(&catalog.provider, option, &v.value))
                })
                .or_else(|| {
                    ["agent", "ask", "read-only", "default", "off", "false"].iter().find_map(|value| {
                        option
                            .values
                            .iter()
                            .find(|v| v.value == *value && safe_default(&catalog.provider, option, &v.value))
                    })
                })
                .or_else(|| option.values.iter().find(|v| safe_default(&catalog.provider, option, &v.value)))
        } else {
            ["ask", "read-only", "default", "off", "false"]
                .iter()
                .find_map(|value| {
                    option
                        .values
                        .iter()
                        .find(|v| v.value == *value && safe_default(&catalog.provider, option, &v.value))
                })
                .or_else(|| {
                    option.current.as_ref().and_then(|current| {
                        option
                            .values
                            .iter()
                            .find(|v| &v.value == current && safe_default(&catalog.provider, option, &v.value))
                    })
                })
                .or_else(|| option.values.iter().find(|v| safe_default(&catalog.provider, option, &v.value)))
        };
        option.current = safe.map(|safe| safe.value.clone());
    }
    catalog
}

fn choices(catalog: &AgentModelCatalog, requested: Vec<AgentConfigChoice>) -> Result<Vec<AgentConfigChoice>, String> {
    if let Some(problem) = catalog_problem(catalog) {
        return Err(problem);
    }
    for option in catalog.config.iter().filter(|option| permission_setting(option)) {
        if !requested.iter().any(|choice| choice.id == option.id)
            && option.current.as_deref().is_none_or(|current| !safe_default(&catalog.provider, option, current))
        {
            return Err(format!(
                "The agent did not advertise a safe default for {}; choose explicitly before sending.",
                option.name
            ));
        }
    }
    let mut options = catalog.config.clone();
    let model = requested
        .iter()
        .find(|c| catalog.config.iter().any(|o| o.id == c.id && o.category.as_deref() == Some("model")))
        .map(|c| c.value.as_str())
        .or_else(|| {
            catalog.config.iter().find(|o| o.category.as_deref() == Some("model")).and_then(|o| o.current.as_deref())
        });
    if let Some(levels) = model.and_then(|model| catalog.thought_levels.get(model)) {
        options.extend(levels.iter().cloned());
    }
    let mut seen = HashSet::new();
    for choice in &requested {
        if !seen.insert(choice.id.as_str()) {
            return Err(format!("Duplicate agent setting: {}", choice.id));
        }
        validate_choice(&options, &choice.id, &choice.value)?;
    }
    let mut selected: Vec<_> = options
        .iter()
        .filter_map(|option| {
            requested.iter().find(|c| c.id == option.id).cloned().or_else(|| {
                option
                    .current
                    .as_ref()
                    .filter(|current| option.values.iter().any(|v| &v.value == *current))
                    .map(|current| AgentConfigChoice { id: option.id.clone(), value: current.clone() })
            })
        })
        .collect();
    if catalog.provider == "codex" && !selected.iter().any(|c| c.id == "mode") {
        return Err("Codex did not advertise a permission mode; no prompt was sent.".into());
    }
    selected.sort_by(|a, b| a.id.cmp(&b.id));
    selected.dedup_by(|a, b| a.id == b.id);
    Ok(selected)
}

fn validate_choice(options: &[AgentConfigOption], id: &str, value: &str) -> Result<(), String> {
    if options.iter().any(|o| o.id == id && o.values.iter().any(|v| v.value == value)) {
        Ok(())
    } else {
        Err(format!("The agent does not advertise {id}={value}. Refresh its settings."))
    }
}

fn validate_answer(entries: &[AgentEntry], permission: u32, answer: Option<&str>) -> Result<(), String> {
    let Some(AgentEntry::Permission { options, questions, form, .. }) = entries
        .iter()
        .find(|entry| matches!(entry, AgentEntry::Permission { id, chosen: None, .. } if *id == permission))
    else {
        return Err("This permission request is no longer pending.".into());
    };
    if let Some(answer) = answer {
        if !questions.is_empty() || form.is_some() {
            return Err("This request needs a structured answer. Cancel it in this MVP.".into());
        }
        if !options.iter().any(|option| option.id == answer) {
            return Err("Choose an option offered by this permission request.".into());
        }
    }
    Ok(())
}

async fn handle(
    command: RuntimeCommand,
    manager: &AgentManager,
    state: &Mutex<State>,
    project_root: &std::path::Path,
    events: &UnboundedSender<RuntimeEvent>,
) -> Result<(), String> {
    let task = |id: &str| {
        state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .tasks
            .get(id)
            .cloned()
            .filter(|t| supported(&t.provider))
            .ok_or_else(|| "Unknown local session.".to_owned())
    };
    match command {
        RuntimeCommand::Discover(provider) => discover(manager, state, events, &provider, false),
        RuntimeCommand::Retry(provider) => discover(manager, state, events, &provider, true),
        RuntimeCommand::Submit { task: id, provider, text, files, images, config, isolation } => {
            if text.trim().is_empty() && images.is_empty() {
                return Err("Write a prompt first.".into());
            }
            let (backend_dir, sandbox_mode) = {
                let st = state.lock().unwrap_or_else(|e| e.into_inner());
                (st.backend_dir.clone(), st.sandbox_mode)
            };
            if !text.starts_with("Post-turn verification hook ") {
                let hooks = crate::harness::load_hooks(project_root, &backend_dir, None);
                if let Some(pre_cmd) = hooks.pre_submit.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()) {
                    let pre_cwd = id
                        .as_deref()
                        .and_then(|tid| task(tid).ok().map(|t| t.cwd.0))
                        .unwrap_or_else(|| project_root.to_path_buf());
                    let cmd_clone = pre_cmd.clone();
                    let proj_clone = project_root.to_path_buf();
                    let st_clone = backend_dir.clone();
                    let outcome = tokio::task::spawn_blocking(move || {
                        crate::harness::execute_hook_with_sandbox(
                            &cmd_clone,
                            &pre_cwd,
                            std::time::Duration::from_secs(15),
                            sandbox_mode,
                            &proj_clone,
                            Some(&st_clone),
                        )
                    })
                    .await
                    .map_err(|e| format!("Pre-submit hook worker failed: {e}"))?;
                    if !outcome.passed {
                        let detail = if outcome.output.is_empty() {
                            format!("exit {:?}", outcome.exit_code)
                        } else {
                            outcome.output
                        };
                        return Err(format!("Blocked by pre-submit hook (`{pre_cmd}`): {detail}"));
                    }
                }
            }
            let rel_files: Vec<String> = files
                .iter()
                .filter_map(|p| p.strip_prefix(project_root).ok().and_then(|r| r.to_str()).map(str::to_owned))
                .collect();
            let effective_text =
                if text.trim().is_empty() { "See attached image(s).".to_owned() } else { text.clone() };
            let with_peers = expand_peer_session_mentions(manager, state, &effective_text);
            let mut expanded =
                expand_workspace_context(project_root.to_path_buf(), Some(backend_dir.clone()), with_peers).await;
            if id.is_none() {
                let rules_ctx =
                    crate::harness::compose_cross_harness_context(project_root, &backend_dir, &provider, &rel_files);
                if !rules_ctx.is_empty() {
                    // Keep the user's prompt on line 1 so `ide-agent::title_of` names the session
                    // after what the user actually typed, not `<rule source="AGENTS.md">`.
                    expanded = format!("{expanded}\n\n{rules_ctx}");
                }
            }
            let files = files.into_iter().map(IpcPath::from).collect();
            let prompt = AgentPrompt { text: expanded, files, images };
            let id = if let Some(id) = id {
                let current = task(&id)?;
                if matches!(current.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput)
                    || state.lock().unwrap_or_else(|e| e.into_inner()).pending.contains(&id)
                {
                    return Err("Wait for this turn, or cancel it before sending another prompt.".into());
                }
                if !current.queue.is_empty() {
                    return Err("This recovered session contains unsent queued prompts. Start a new session to avoid replaying them.".into());
                }
                let next_turn = manager
                    .entries(&id, None)
                    .map(|entries| entries.iter().filter(|e| matches!(e, AgentEntry::User { .. })).count() as u32 + 1)
                    .unwrap_or(1);
                let _ = crate::harness::record_turn_checkpoint(&backend_dir, &id, &current.cwd.0, next_turn, &text);
                state.lock().unwrap_or_else(|e| e.into_inner()).pending.insert(id.clone());
                if let Err(error) = manager.prompt(&id, prompt, false).await {
                    state.lock().unwrap_or_else(|e| e.into_inner()).pending.remove(&id);
                    return Err(error.message);
                }
                id
            } else {
                if !supported(&provider) {
                    return Err(format!("Unsupported agent {provider}."));
                }
                let catalog = state
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .catalogs
                    .get(&provider)
                    .cloned()
                    .ok_or("Agent settings have not been discovered. Use /retry; your draft is kept.")?;
                let config = choices(&catalog, config)?;
                let pre_local_snapshot = (isolation == Isolation::Local)
                    .then(|| crate::harness::capture_git_snapshot(project_root))
                    .flatten();
                let created = manager
                    .create(NewAgentTask { provider, prompt, config, isolation, ..Default::default() })
                    .await
                    .map_err(|e| e.message)?;
                if let Some(snap) = pre_local_snapshot {
                    let _ = crate::harness::save_turn_checkpoint(&backend_dir, &created.id, 1, &text, snap);
                } else {
                    let _ = crate::harness::record_turn_checkpoint(&backend_dir, &created.id, &created.cwd.0, 1, &text);
                }
                created.id
            };
            let _ = events.send(RuntimeEvent::Submitted { task: id, text });
        }
        RuntimeCommand::SpawnParallel { specs } => {
            let mut spawned = Vec::new();
            let mut errors = Vec::new();
            let backend_dir = state.lock().unwrap_or_else(|e| e.into_inner()).backend_dir.clone();
            for spec in specs {
                if !supported(&spec.provider) {
                    errors.push(format!("{}: unsupported agent", spec.provider));
                    continue;
                }
                let mut maybe_catalog =
                    state.lock().unwrap_or_else(|e| e.into_inner()).catalogs.get(&spec.provider).cloned();
                if maybe_catalog.as_ref().is_none_or(|c| c.refreshed_at_ms.is_none() || c.error.is_some())
                    && let Ok(fresh) = manager.refresh_models(&spec.provider, false, None)
                {
                    publish_catalog(state, events, fresh, None);
                    maybe_catalog =
                        state.lock().unwrap_or_else(|e| e.into_inner()).catalogs.get(&spec.provider).cloned();
                }
                let Some(catalog) = maybe_catalog else {
                    errors.push(format!(
                        "{}: settings not yet discovered (run /retry on {})",
                        spec.provider, spec.provider
                    ));
                    continue;
                };
                let resolved_choices = match choices(&catalog, spec.config) {
                    Ok(c) => c,
                    Err(err) => {
                        errors.push(format!("{}: {err}", spec.provider));
                        continue;
                    }
                };
                let rel_files: Vec<String> = spec
                    .files
                    .iter()
                    .filter_map(|p| p.strip_prefix(project_root).ok().and_then(|r| r.to_str()).map(str::to_owned))
                    .collect();
                let with_peers = expand_peer_session_mentions(manager, state, &spec.text);
                let mut expanded =
                    expand_workspace_context(project_root.to_path_buf(), Some(backend_dir.clone()), with_peers).await;
                let rules_ctx = crate::harness::compose_cross_harness_context(
                    project_root,
                    &backend_dir,
                    &spec.provider,
                    &rel_files,
                );
                if !rules_ctx.is_empty() {
                    expanded = format!("{expanded}\n\n{rules_ctx}");
                }
                let prompt = AgentPrompt {
                    text: expanded,
                    files: spec.files.into_iter().map(IpcPath::from).collect(),
                    images: spec.images,
                };
                match manager
                    .create(NewAgentTask {
                        provider: spec.provider.clone(),
                        prompt,
                        config: resolved_choices,
                        isolation: spec.isolation,
                        ..Default::default()
                    })
                    .await
                {
                    Ok(created) => {
                        let _ = crate::harness::record_turn_checkpoint(
                            &backend_dir,
                            &created.id,
                            &created.cwd.0,
                            1,
                            &spec.text,
                        );
                        spawned.push(created);
                    }
                    Err(err) => errors.push(format!("{}: {}", spec.provider, err.message)),
                }
            }
            let _ = events.send(RuntimeEvent::ParallelSpawned { tasks: spawned, errors });
        }
        RuntimeCommand::Steer { task: id, text, files, images } => {
            let current = task(&id)?;
            if !matches!(current.status, AgentStatus::Running) {
                return Err("Steer is only available while a local turn is running.".into());
            }
            let backend_dir = state.lock().unwrap_or_else(|e| e.into_inner()).backend_dir.clone();
            let expanded = expand_workspace_context(project_root.to_path_buf(), Some(backend_dir), text).await;
            let files = files.into_iter().map(IpcPath::from).collect();
            let prompt = AgentPrompt { text: expanded, files, images };
            manager.prompt(&id, prompt, true).await.map_err(|e| e.message)?;
        }
        RuntimeCommand::Queue { task: id, text, files, images } => {
            let current = match task(&id) {
                Ok(current) => current,
                Err(error) => {
                    let _ = events.send(RuntimeEvent::QueueFailed {
                        restored_prompt: text,
                        restored_images: images,
                        error,
                    });
                    return Ok(());
                }
            };
            if !matches!(current.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput) {
                let _ = events.send(RuntimeEvent::QueueFailed {
                    restored_prompt: text,
                    restored_images: images,
                    error: "Turn already finished — your draft is restored; press Enter to send.".into(),
                });
                return Ok(());
            }
            let effective_text =
                if text.trim().is_empty() { "See attached image(s).".to_owned() } else { text.clone() };
            let backend_dir = state.lock().unwrap_or_else(|e| e.into_inner()).backend_dir.clone();
            let expanded =
                expand_workspace_context(project_root.to_path_buf(), Some(backend_dir), effective_text).await;
            let files = files.into_iter().map(IpcPath::from).collect();
            let prompt = AgentPrompt { text: expanded, files, images: images.clone() };
            if let Err(err) = manager.prompt(&id, prompt, false).await {
                let _ = events.send(RuntimeEvent::QueueFailed {
                    restored_prompt: text,
                    restored_images: images,
                    error: err.message,
                });
                return Ok(());
            }
            let _ = events.send(RuntimeEvent::Queued { text });
        }
        RuntimeCommand::Unqueue { task: id, queued } => {
            task(&id)?;
            let item = manager.unqueue(&id, &queued).map_err(|e| e.message)?;
            let _ = events.send(RuntimeEvent::Unqueued {
                restored_prompt: item.prompt.text,
                restored_images: item.prompt.images,
            });
        }
        RuntimeCommand::Fork { task: id, turns } => {
            task(&id)?;
            let forked = manager.fork(&id, turns).await.map_err(|e| e.message)?;
            let entries = manager.entries(&forked.id, None).unwrap_or_default();
            emit_subagent_tree(manager, &forked.id, &entries, events);
            let _ = events.send(RuntimeEvent::Entries { task: forked.id.clone(), entries });
            let _ = events.send(RuntimeEvent::Forked(forked));
        }
        RuntimeCommand::Rollback { task: id, turns, restore_code } => {
            let current = task(&id)?;
            let dropped = manager.rollback(&id, turns, false).await.map_err(|e| e.message)?;
            if restore_code {
                let backend_dir = state.lock().unwrap_or_else(|e| e.into_inner()).backend_dir.clone();
                // `turns` is the number of kept user turns (`0` = before turn #1, `1` = before turn #2, ...).
                let target_turn = turns.saturating_add(1);
                if crate::harness::restore_turn_checkpoint(&backend_dir, &id, &current.cwd.0, target_turn).is_err()
                    && target_turn <= 1
                {
                    let _ = manager.rollback_changes(&id, None, AgentChangesView::SinceStart).await;
                }
            }
            let entries = manager.entries(&id, None).unwrap_or_default();
            emit_subagent_tree(manager, &id, &entries, events);
            let _ = events.send(RuntimeEvent::Entries { task: id.clone(), entries });
            let _ = events.send(RuntimeEvent::RolledBack { task: id, restored_prompt: dropped.map(|p| p.text) });
        }
        RuntimeCommand::LoadSubagentEntries { task: id, subagent } => {
            task(&id)?;
            let entries = manager.entries(&id, Some(subagent.clone())).map_err(|e| e.message)?;
            let _ = events.send(RuntimeEvent::SubagentEntries { task: id, subagent, entries });
        }
        RuntimeCommand::CancelSubagent { task: id, subagent } => {
            task(&id)?;
            manager.cancel(&id, Some(subagent)).map_err(|e| e.message)?;
        }
        RuntimeCommand::StopBackground { task: id, background } => {
            task(&id)?;
            manager.stop_background(&id, &background).await.map_err(|e| e.message)?;
        }
        RuntimeCommand::LoadChanges { task: id } => {
            task(&id)?;
            let changes = manager.changes(&id).await.map_err(|e| e.message)?;
            let grouped = manager.grouped_changes(&id).await.unwrap_or_default();
            let _ = events.send(RuntimeEvent::TaskChanges {
                task: id,
                changes,
                uncommitted_count: grouped.uncommitted.len(),
                commit_count: grouped.commits.len(),
            });
        }
        RuntimeCommand::AcceptChanges { task: id, rel_paths } => {
            let full_accept = rel_paths.is_none();
            task(&id)?;
            let outcome = manager.accept_changes(&id, rel_paths).await.map_err(|e| e.message)?;
            // Automatically reclaim the isolated worktree once all changes have been merged cleanly into checkout!
            if full_accept
                && outcome.skipped.is_empty()
                && let Ok(_freed) = manager.release_worktree(&id, true).await
                && let Ok(updated) = task(&id)
            {
                state.lock().unwrap_or_else(|e| e.into_inner()).tasks.insert(id.clone(), updated);
            }
            let changes = manager.changes(&id).await.unwrap_or_default();
            let grouped = manager.grouped_changes(&id).await.unwrap_or_default();
            let _ = events.send(RuntimeEvent::ChangesAccepted { task: id.clone(), outcome });
            let _ = events.send(RuntimeEvent::TaskChanges {
                task: id,
                changes,
                uncommitted_count: grouped.uncommitted.len(),
                commit_count: grouped.commits.len(),
            });
        }
        RuntimeCommand::PruneWorktrees { force } => {
            let report = manager.prune_worktrees(true, force).await.map_err(|e| e.message)?;
            let _ = events.send(RuntimeEvent::WorktreesPruned(report));
        }
        RuntimeCommand::DeleteTask { task: id, remove_worktree } => {
            manager.delete(&id, remove_worktree).await.map_err(|e| e.message)?;
            state.lock().unwrap_or_else(|e| e.into_inner()).tasks.remove(&id);
        }
        RuntimeCommand::RevertChanges { task: id, rel_paths, since_start } => {
            task(&id)?;
            let view = if since_start { AgentChangesView::SinceStart } else { AgentChangesView::Group };
            manager.rollback_changes(&id, rel_paths, view).await.map_err(|e| e.message)?;
            let changes = manager.changes(&id).await.unwrap_or_default();
            let grouped = manager.grouped_changes(&id).await.unwrap_or_default();
            let _ = events.send(RuntimeEvent::ChangesReverted { task: id.clone() });
            let _ = events.send(RuntimeEvent::TaskChanges {
                task: id,
                changes,
                uncommitted_count: grouped.uncommitted.len(),
                commit_count: grouped.commits.len(),
            });
        }
        RuntimeCommand::ToggleMcpGlobal { name, enabled } => {
            let (backend_dir, extra) = {
                let st = state.lock().unwrap_or_else(|e| e.into_inner());
                (st.backend_dir.clone(), st.mcp_config_override.clone())
            };
            crate::harness::save_mcp_toggle(&backend_dir, &name, enabled)?;
            manager.notify_mcp_servers_changed();
            let refreshed = crate::harness::load_mcp_servers(project_root, &backend_dir, extra.as_deref());
            let _ = events.send(RuntimeEvent::McpServers(refreshed));
        }
        RuntimeCommand::SetMcpSessionOverride { task: id, name, enabled } => {
            let current = task(&id)?;
            let mut overrides = current.mcp_overrides.clone();
            match enabled {
                Some(v) => {
                    overrides.insert(name, v);
                }
                None => {
                    overrides.remove(&name);
                }
            }
            manager.set_mcp_overrides(&id, overrides).map_err(|e| e.message)?;
        }
        RuntimeCommand::DiscoverCommands { provider, task: id } => {
            if !supported(&provider) {
                return Ok(());
            }
            if let Ok(commands) = manager.commands(&provider, id.as_deref()).await {
                let _ = events.send(RuntimeEvent::ProviderCommands { provider, commands });
            }
        }
        RuntimeCommand::DiscoverExternalSessions => {
            let found = manager.external_sessions().await.map_err(|e| e.message)?;
            let filtered: Vec<_> = found.sessions.into_iter().filter(|s| supported(&s.provider)).collect();
            let _ = events.send(RuntimeEvent::ExternalSessions(filtered));
        }
        RuntimeCommand::ImportExternalSession { provider, session_id } => {
            if !supported(&provider) {
                return Err("That provider is not enabled in this terminal.".into());
            }
            let imported = manager.import_session(&provider, &session_id).await.map_err(|e| e.message)?;
            let entries = manager.entries(&imported.id, None).unwrap_or_default();
            emit_subagent_tree(manager, &imported.id, &entries, events);
            let _ = events.send(RuntimeEvent::Entries { task: imported.id.clone(), entries });
            let _ = events.send(RuntimeEvent::ImportedSession(imported));
        }
        RuntimeCommand::SetConfig { task: id, option, value } => {
            let current = task(&id)?;
            if matches!(current.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput)
                || state.lock().unwrap_or_else(|e| e.into_inner()).pending.contains(&id)
            {
                return Err("Change settings between turns.".into());
            }
            validate_choice(&current.config, &option, &value)?;
            manager.set_config(&id, &option, value).await.map_err(|e| e.message)?;
        }
        RuntimeCommand::Respond { task: id, permission, option } => {
            task(&id)?;
            let entries = manager.entries(&id, None).map_err(|e| e.message)?;
            validate_answer(&entries, permission, option.as_deref())?;
            manager.respond(&id, permission, option).map_err(|e| e.message)?;
        }
        RuntimeCommand::AnswerQuestion { task: id, question, answer } => {
            task(&id)?;
            manager.answer_question(&id, &question, answer).await.map_err(|e| e.message)?;
        }
        RuntimeCommand::Cancel(id) => {
            task(&id)?;
            manager.cancel(&id, None).map_err(|e| e.message)?;
        }
        RuntimeCommand::Resume(id) | RuntimeCommand::RefreshEntries(id) => {
            task(&id)?;
            let entries = manager.entries(&id, None).map_err(|e| e.message)?;
            emit_subagent_tree(manager, &id, &entries, events);
            let _ = events.send(RuntimeEvent::Entries { task: id, entries });
        }
        RuntimeCommand::LoadTaskDiff { task: maybe_id } => {
            let (target_dir, base_commit) = if let Some(ref id) = maybe_id
                && let Ok(t) = task(id)
            {
                let base = (t.isolation == Isolation::Worktree).then(|| t.base_commit.clone()).flatten();
                (t.cwd.0, base)
            } else {
                (project_root.to_path_buf(), None)
            };
            let text = load_workspace_diff(target_dir, base_commit).await;
            let _ = events.send(RuntimeEvent::Diff(text));
        }
        RuntimeCommand::ApplyHunk { task: maybe_id, patch, reverse } => {
            let maybe_task = maybe_id.as_deref().and_then(|id| task(id).ok());
            let (apply_dir, diff_dir, base_commit) = match &maybe_task {
                Some(t) if t.isolation == Isolation::Worktree => {
                    // Forward (`a`): cherry-apply single hunk from worktree into `project_root`!
                    // Reverse (`x`): discard single hunk inside the worktree (`t.cwd`)!
                    let target = if reverse { t.cwd.0.clone() } else { project_root.to_path_buf() };
                    (target, t.cwd.0.clone(), t.base_commit.clone())
                }
                Some(t) => (t.cwd.0.clone(), t.cwd.0.clone(), None),
                None => (project_root.to_path_buf(), project_root.to_path_buf(), None),
            };
            let patch_clone = patch.clone();
            tokio::task::spawn_blocking(move || crate::intel::apply_single_hunk(&apply_dir, &patch_clone, reverse))
                .await
                .map_err(|e| format!("Hunk worker failed: {e}"))??;
            let msg = if reverse {
                "Reverted selected diff hunk.".to_owned()
            } else {
                "Applied selected diff hunk into local checkout.".to_owned()
            };
            let _ = events.send(RuntimeEvent::HunkApplied { reverse, message: msg });
            let refreshed = load_workspace_diff(diff_dir, base_commit).await;
            let _ = events.send(RuntimeEvent::Diff(refreshed));
            if let Some(t) = maybe_task {
                let changes = manager.changes(&t.id).await.unwrap_or_default();
                let grouped = manager.grouped_changes(&t.id).await.unwrap_or_default();
                let _ = events.send(RuntimeEvent::TaskChanges {
                    task: t.id,
                    changes,
                    uncommitted_count: grouped.uncommitted.len(),
                    commit_count: grouped.commits.len(),
                });
            }
        }
        RuntimeCommand::CompareSessions => {
            let mut tasks_vec: Vec<AgentTask> = state
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .tasks
                .values()
                .filter(|t| supported(&t.provider))
                .cloned()
                .collect();
            tasks_vec.sort_by(|a, b| b.updated_ms.total_cmp(&a.updated_ms));
            let mut cards = Vec::new();
            for t in tasks_vec.into_iter().take(12) {
                let changes = manager.changes(&t.id).await.unwrap_or_default();
                let grouped = manager.grouped_changes(&t.id).await.unwrap_or_default();
                let added: u32 = changes.iter().map(|c| c.added).sum();
                let removed: u32 = changes.iter().map(|c| c.removed).sum();
                cards.push(SessionScorecard {
                    id: t.id,
                    provider: t.provider,
                    title: t.title,
                    status: t.status,
                    branch: t.branch,
                    worktree: t.isolation == Isolation::Worktree,
                    files_changed: changes.len(),
                    added,
                    removed,
                    commits: grouped.commits.len(),
                });
            }
            let _ = events.send(RuntimeEvent::SessionComparisons(cards));
        }
        RuntimeCommand::CreatePullRequest { task: maybe_id, title, prefer_forge } => {
            let cwd = maybe_id
                .as_deref()
                .and_then(|id| task(id).ok().map(|t| t.cwd.0))
                .unwrap_or_else(|| project_root.to_path_buf());
            let res = tokio::task::spawn_blocking(move || {
                crate::workflow::create_or_update_mr_or_pr(&cwd, title.as_deref(), prefer_forge)
            })
            .await
            .unwrap_or_else(|e| Err(format!("MR/PR worker failed: {e}")));
            let _ = events.send(RuntimeEvent::PullRequestCreated(res));
        }
        RuntimeCommand::FetchIssue { task: maybe_id, issue_ref } => {
            let cwd = maybe_id
                .as_deref()
                .and_then(|id| task(id).ok().map(|t| t.cwd.0))
                .unwrap_or_else(|| project_root.to_path_buf());
            let res = tokio::task::spawn_blocking(move || crate::workflow::fetch_forge_issue(&cwd, &issue_ref))
                .await
                .unwrap_or_else(|e| Err(format!("Issue worker failed: {e}")));
            let _ = events.send(RuntimeEvent::IssueFetched(res));
        }
        RuntimeCommand::FetchMrReview { task: maybe_id, mr_ref } => {
            let cwd = maybe_id
                .as_deref()
                .and_then(|id| task(id).ok().map(|t| t.cwd.0))
                .unwrap_or_else(|| project_root.to_path_buf());
            let res =
                tokio::task::spawn_blocking(move || crate::workflow::fetch_forge_mr_review(&cwd, mr_ref.as_deref()))
                    .await
                    .unwrap_or_else(|e| Err(format!("MR review worker failed: {e}")));
            let _ = events.send(RuntimeEvent::MrReviewFetched(res));
        }
        RuntimeCommand::RunDebug { task: maybe_id, spec } => {
            let cwd = maybe_id
                .as_deref()
                .and_then(|id| task(id).ok().map(|t| t.cwd.0))
                .unwrap_or_else(|| project_root.to_path_buf());
            let res = tokio::task::spawn_blocking(move || crate::intel::run_debug_slash(&cwd, &spec))
                .await
                .unwrap_or_else(|e| Err(format!("Debug worker failed: {e}")));
            let _ = events.send(RuntimeEvent::DebugCompleted(res));
        }
        RuntimeCommand::LoadRepoGraph { focus_file } => {
            let root = project_root.to_path_buf();
            let res =
                tokio::task::spawn_blocking(move || crate::collab::build_repo_graph(&root, focus_file.as_deref(), 30))
                    .await
                    .unwrap_or_else(|e| Err(format!("Repo graph worker failed: {e}")));
            let _ = events.send(RuntimeEvent::RepoGraphLoaded(res));
        }
        RuntimeCommand::RefreshCollabState => {
            let worktrees: Vec<(String, String, PathBuf)> = {
                let st = state.lock().unwrap_or_else(|e| e.into_inner());
                st.tasks
                    .values()
                    .map(|t| {
                        let short = t.id.chars().take(6).collect::<String>();
                        (format!("{short} · {}", t.title), t.id.clone(), t.cwd.0.clone())
                    })
                    .collect()
            };
            let root = project_root.to_path_buf();
            let (bus_messages, conflict_radar) = tokio::task::spawn_blocking(move || {
                let msgs = crate::collab::read_peer_inbox(&root, "", false, false, 80).unwrap_or_default();
                let radar = crate::collab::scan_worktree_conflicts(&root, &worktrees);
                (msgs, radar)
            })
            .await
            .unwrap_or_default();
            let _ = events.send(RuntimeEvent::CollabStateUpdated { bus_messages, conflict_radar });
        }
        RuntimeCommand::SendPeerBus { from, to, kind, body } => {
            let root = project_root.to_path_buf();
            let from_c = from.clone();
            let to_c = to.clone();
            let kind_c = kind.clone();
            let body_c = body.clone();
            let msg = tokio::task::spawn_blocking(move || {
                crate::collab::send_peer_message(&root, &from_c, &to_c, kind_c.as_deref(), None, &body_c, None)
            })
            .await
            .map_err(|e| format!("Peer bus worker failed: {e}"))??;

            // If `to` matches a local session id prefix or title, route it live (steer if running, prompt if ready)!
            let target_task = {
                let st = state.lock().unwrap_or_else(|e| e.into_inner());
                let needle = to.trim().trim_start_matches('@').to_ascii_lowercase();
                st.tasks
                    .values()
                    .find(|t| {
                        !needle.is_empty()
                            && needle != "*"
                            && needle != "all"
                            && (t.id.to_ascii_lowercase().starts_with(&needle)
                                || t.title.to_ascii_lowercase().contains(&needle)
                                || t.provider.eq_ignore_ascii_case(&needle))
                    })
                    .cloned()
            };
            let mut routed_task = None;
            if let Some(target) = target_task {
                let envelope = format!("[Peer Message `{}` from `{}`]:\n{}", msg.id, msg.from, msg.body);
                let prompt = AgentPrompt { text: envelope, files: Vec::new(), images: Vec::new() };
                let steer =
                    matches!(target.status, AgentStatus::Starting | AgentStatus::Running | AgentStatus::NeedsInput);
                if manager.prompt(&target.id, prompt, steer).await.is_ok() {
                    routed_task = Some(target.id);
                }
            }
            let _ = events.send(RuntimeEvent::PeerBusDelivered { message: msg, routed_task });

            // Refresh bus + radar snapshot
            let root2 = project_root.to_path_buf();
            let worktrees: Vec<(String, String, PathBuf)> = {
                let st = state.lock().unwrap_or_else(|e| e.into_inner());
                st.tasks
                    .values()
                    .map(|t| (format!("{} · {}", &t.id[..t.id.len().min(6)], t.title), t.id.clone(), t.cwd.0.clone()))
                    .collect()
            };
            let (bus_messages, conflict_radar) = tokio::task::spawn_blocking(move || {
                let msgs = crate::collab::read_peer_inbox(&root2, "", false, false, 80).unwrap_or_default();
                let radar = crate::collab::scan_worktree_conflicts(&root2, &worktrees);
                (msgs, radar)
            })
            .await
            .unwrap_or_default();
            let _ = events.send(RuntimeEvent::CollabStateUpdated { bus_messages, conflict_radar });
        }
        RuntimeCommand::ManageFileLeases { claim, release_owner } => {
            let root = project_root.to_path_buf();
            let worktrees: Vec<(String, String, PathBuf)> = {
                let st = state.lock().unwrap_or_else(|e| e.into_inner());
                st.tasks
                    .values()
                    .map(|t| (format!("{} · {}", &t.id[..t.id.len().min(6)], t.title), t.id.clone(), t.cwd.0.clone()))
                    .collect()
            };
            let res = tokio::task::spawn_blocking(move || -> Result<(String, Vec<crate::collab::PeerBusMessage>, crate::collab::ConflictRadarSnapshot), String> {
                let msg = if let Some((owner, paths, reason)) = claim {
                    let out = crate::collab::claim_files(&root, &owner, &paths, reason.as_deref(), None)?;
                    if out.granted {
                        format!("✓ Claimed {} file lease(s) for `{}` (TTL 30m).", out.claimed_paths.len(), out.owner)
                    } else {
                        let details: Vec<String> = out
                            .conflicts
                            .iter()
                            .map(|c| format!("`{}` held by `{}` ({}s left)", c.path, c.holder, c.expires_in_secs))
                            .collect();
                        return Err(format!("Lease conflict: {}", details.join(", ")));
                    }
                } else if let Some(owner) = release_owner {
                    let owner_opt = (!owner.eq_ignore_ascii_case("all") && !owner.is_empty()).then_some(owner.as_str());
                    let n = crate::collab::release_files(&root, owner_opt, None)?;
                    format!("Released {n} file lease(s).")
                } else {
                    let active = crate::collab::list_active_leases(&root)?;
                    format!("{} active file lease(s).", active.len())
                };
                let msgs = crate::collab::read_peer_inbox(&root, "", false, false, 80).unwrap_or_default();
                let radar = crate::collab::scan_worktree_conflicts(&root, &worktrees);
                Ok((msg, msgs, radar))
            })
            .await
            .map_err(|e| format!("Lease worker failed: {e}"))?;
            match res {
                Ok((summary, bus_messages, conflict_radar)) => {
                    let _ = events.send(RuntimeEvent::FileLeasesUpdated(Ok(summary)));
                    let _ = events.send(RuntimeEvent::CollabStateUpdated { bus_messages, conflict_radar });
                }
                Err(err) => {
                    let _ = events.send(RuntimeEvent::FileLeasesUpdated(Err(err)));
                }
            }
        }
        RuntimeCommand::RunCritique { task: target_id, requested_critic } => {
            let (author_provider, target_cwd) = match target_id.as_deref().and_then(|id| task(id).ok()) {
                Some(t) => (t.provider, t.cwd.0),
                None => ("local".to_owned(), project_root.to_path_buf()),
            };
            let providers = manager.providers();
            let ready_ids: Vec<String> =
                providers.iter().filter(|p| p.installed && supported(&p.id)).map(|p| p.id.clone()).collect();
            let (critic_provider, cross_model) =
                crate::collab::select_critic_provider(&author_provider, requested_critic.as_deref(), &ready_ids)?;

            let diff_text = load_workspace_diff(target_cwd.clone(), None).await;
            if diff_text.trim().is_empty() {
                return Err("Working tree has no git diff to critique yet.".into());
            }

            let cwd_for_ctx = target_cwd.clone();
            let diff_for_ctx = diff_text.clone();
            let author_for_ctx = author_provider.clone();
            let prompt_text = tokio::task::spawn_blocking(move || {
                let diags = crate::intel::syntax_diagnostics(&cwd_for_ctx, None, 12);
                let diag_summary = if diags.is_empty() {
                    "<diagnostics>0 syntax errors in modified files.</diagnostics>".to_owned()
                } else {
                    let lines: Vec<String> =
                        diags.iter().map(|d| format!("- {}:{} {}", d.rel_path, d.line, d.message)).collect();
                    format!("<diagnostics>\n{}\n</diagnostics>", lines.join("\n"))
                };
                let hunks = crate::intel::parse_unified_diff_hunks(&diff_for_ctx);
                let first_file = hunks.first().map(|h| h.rel_path.clone());
                let blast = crate::collab::build_repo_graph(&cwd_for_ctx, first_file.as_deref(), 8)
                    .map(|g| format!("<repo_graph>\n{}\n</repo_graph>", g.repomap_markdown))
                    .unwrap_or_default();
                crate::collab::build_critique_prompt(&author_for_ctx, &diff_for_ctx, &diag_summary, &blast)
            })
            .await
            .map_err(|e| format!("Critique preparation failed: {e}"))?;

            let mut maybe_catalog =
                state.lock().unwrap_or_else(|e| e.into_inner()).catalogs.get(&critic_provider).cloned();
            if maybe_catalog.as_ref().is_none_or(|c| c.refreshed_at_ms.is_none() || c.error.is_some())
                && let Ok(fresh) = manager.refresh_models(&critic_provider, false, None)
            {
                publish_catalog(state, events, fresh, None);
                maybe_catalog = state.lock().unwrap_or_else(|e| e.into_inner()).catalogs.get(&critic_provider).cloned();
            }
            let catalog = maybe_catalog
                .ok_or_else(|| format!("Could not discover model settings for critic `{critic_provider}`."))?;
            let config = choices(&catalog, Vec::new())?;
            let created = manager
                .create(NewAgentTask {
                    provider: critic_provider.clone(),
                    prompt: AgentPrompt { text: prompt_text, files: Vec::new(), images: Vec::new() },
                    config,
                    isolation: Isolation::Local,
                    ..Default::default()
                })
                .await
                .map_err(|e| e.message)?;

            let _ = events.send(RuntimeEvent::CritiqueStarted {
                critic_task_id: created.id,
                target_task_id: target_id,
                author_provider,
                critic_provider,
                cross_model,
                diff_text,
            });
        }
        RuntimeCommand::StartDevWatch { .. }
        | RuntimeCommand::StopDevWatch
        | RuntimeCommand::ClearDevWatch
        | RuntimeCommand::Shutdown
        | RuntimeCommand::LoadDiff
        | RuntimeCommand::SearchSymbols { .. }
        | RuntimeCommand::SearchCodebase { .. }
        | RuntimeCommand::InspectCiFailures { .. }
        | RuntimeCommand::SetSandboxMode(_)
        | RuntimeCommand::IndexProjectFiles
        | RuntimeCommand::PasteClipboardImage
        | RuntimeCommand::AttachImageFromPath(_)
        | RuntimeCommand::RunDoctor
        | RuntimeCommand::RunHook { .. }
        | RuntimeCommand::RunShell { .. }
        | RuntimeCommand::CancelShell(_)
        | RuntimeCommand::Crew(_)
        | RuntimeCommand::StopCrewObservation => {}
    }
    Ok(())
}

/// Walks nested `AgentEntry::Subagent` cards breadth-first and publishes each child's persisted entries.
fn emit_subagent_tree(
    manager: &AgentManager,
    task_id: &str,
    root_entries: &[AgentEntry],
    events: &UnboundedSender<RuntimeEvent>,
) {
    let mut visited = HashSet::new();
    let mut queue = std::collections::VecDeque::new();
    for entry in root_entries {
        if let AgentEntry::Subagent { id, .. } = entry
            && visited.insert(id.clone())
        {
            queue.push_back(id.clone());
        }
    }
    while let Some(sub_id) = queue.pop_front() {
        if let Ok(sub_entries) = manager.entries(task_id, Some(sub_id.clone())) {
            for child in &sub_entries {
                if let AgentEntry::Subagent { id, .. } = child
                    && visited.insert(id.clone())
                {
                    queue.push_back(id.clone());
                }
            }
            let _ = events.send(RuntimeEvent::SubagentEntries {
                task: task_id.to_owned(),
                subagent: sub_id,
                entries: sub_entries,
            });
        }
    }
}

/// Expands `@session:<id_or_prefix>` mentions into bounded context blocks from peer local sessions.
fn expand_peer_session_mentions(manager: &AgentManager, state: &Mutex<State>, text: &str) -> String {
    if !text.contains("@session:") {
        return text.to_owned();
    }
    let tasks_snapshot: Vec<AgentTask> =
        state.lock().unwrap_or_else(|e| e.into_inner()).tasks.values().cloned().collect();
    let mut blocks = Vec::new();
    let mut seen = HashSet::new();
    for raw_word in text.split_whitespace() {
        let trimmed = raw_word.trim_matches(|c: char| matches!(c, ',' | '.' | ';' | ')' | '(' | '"' | '\''));
        let Some(query) = trimmed.strip_prefix("@session:") else { continue };
        if query.is_empty() {
            continue;
        }
        let matched = tasks_snapshot
            .iter()
            .find(|t| t.id == query)
            .or_else(|| tasks_snapshot.iter().find(|t| t.id.starts_with(query)));
        let Some(peer) = matched else { continue };
        if !seen.insert(peer.id.clone()) {
            continue;
        }
        let entries = manager.entries(&peer.id, None).unwrap_or_default();
        let last_reply = entries
            .iter()
            .rev()
            .find_map(|e| match e {
                AgentEntry::Agent { text, .. } if !text.trim().is_empty() => Some(text.trim()),
                _ => None,
            })
            .unwrap_or("(no assistant reply yet)");
        let capped_reply: String = last_reply.chars().take(2400).collect();
        let branch_attr = peer.branch.as_deref().unwrap_or("local");
        blocks.push(format!(
            "<peer_session id=\"{}\" provider=\"{}\" title=\"{}\" branch=\"{}\">\n{}\n</peer_session>",
            peer.id, peer.provider, peer.title, branch_attr, capped_reply
        ));
    }
    if blocks.is_empty() { text.to_owned() } else { format!("{text}\n\n{}", blocks.join("\n\n")) }
}

async fn load_workspace_diff(root: PathBuf, base_commit: Option<String>) -> String {
    tokio::task::spawn_blocking(move || {
        let mut cmd = std::process::Command::new("git");
        cmd.arg("diff").arg("--no-color").arg("--no-ext-diff");
        if let Some(ref rev) = base_commit {
            cmd.arg(rev);
        }
        let output = cmd.current_dir(&root).output();
        match output {
            Ok(out) if out.status.success() => {
                let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
                if text.trim().is_empty() {
                    let cached = std::process::Command::new("git")
                        .args(["diff", "--cached", "--no-color", "--no-ext-diff"])
                        .current_dir(&root)
                        .output();
                    if let Ok(staged) = cached
                        && staged.status.success()
                    {
                        text = String::from_utf8_lossy(&staged.stdout).into_owned();
                    }
                }
                // Include untracked non-ignored text files (< 64 KiB) as synthetic unified diffs
                // so brand-new files created in worktrees also show up in `/diff` & per-hunk review!
                if let Ok(untracked) = std::process::Command::new("git")
                    .args(["ls-files", "--others", "--exclude-standard", "-z"])
                    .current_dir(&root)
                    .output()
                    && untracked.status.success()
                {
                    for raw in untracked.stdout.split(|&b| b == 0).filter(|s| !s.is_empty()).take(16) {
                        let Ok(rel) = std::str::from_utf8(raw) else {
                            continue;
                        };
                        let full = root.join(rel);
                        let Ok(meta) = std::fs::symlink_metadata(&full) else {
                            continue;
                        };
                        if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > 64 * 1024 {
                            continue;
                        }
                        let Ok(content) = std::fs::read_to_string(&full) else {
                            continue;
                        };
                        let lines: Vec<&str> = content.lines().collect();
                        if !text.is_empty() && !text.ends_with('\n') {
                            text.push('\n');
                        }
                        text.push_str(&format!(
                            "diff --git a/{rel} b/{rel}\nnew file mode 100644\n--- /dev/null\n+++ b/{rel}\n@@ -0,0 +1,{} @@\n",
                            lines.len()
                        ));
                        for l in lines {
                            text.push('+');
                            text.push_str(l);
                            text.push('\n');
                        }
                    }
                }
                const LIMIT: usize = 256 * 1024;
                if text.len() > LIMIT {
                    let mut end = LIMIT;
                    while !text.is_char_boundary(end) {
                        end -= 1;
                    }
                    text.truncate(end);
                    text.push_str("\n… diff truncated at 256 KiB\n");
                }
                text
            }
            Ok(out) => format!("git diff unavailable: {}", String::from_utf8_lossy(&out.stderr).trim()),
            Err(err) => format!("Could not run git diff: {err}"),
        }
    })
    .await
    .unwrap_or_else(|_| "Could not load git diff.".into())
}

async fn run_inline_shell(
    root: PathBuf,
    state_dir: PathBuf,
    sandbox_mode: crate::workflow::SandboxMode,
    id: u64,
    command: String,
    cancel: tokio::sync::oneshot::Receiver<()>,
) -> RuntimeEvent {
    use std::process::Stdio;
    use tokio::io::AsyncReadExt;

    let started = std::time::Instant::now();
    let resolved_cmd = if command.contains("keychain:") {
        crate::workflow::resolve_secret_placeholders(&command)
    } else {
        command.clone()
    };
    let mut cmd = if sandbox_mode != crate::workflow::SandboxMode::Off {
        tokio::process::Command::from(crate::workflow::build_sandboxed_shell_command(
            &resolved_cmd,
            &root,
            sandbox_mode,
            &root,
            Some(&state_dir),
        ))
    } else if cfg!(windows) {
        let mut c = tokio::process::Command::new("cmd");
        c.args(["/C", &resolved_cmd]);
        c
    } else {
        let shell = std::env::var("SHELL").ok().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "/bin/sh".into());
        let mut c = tokio::process::Command::new(shell);
        c.args(["-c", &resolved_cmd]);
        c
    };
    cmd.current_dir(&root).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    #[cfg(unix)]
    cmd.process_group(0);

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(err) => {
            return RuntimeEvent::ShellOutput {
                id,
                command,
                output: format!("Failed to start shell command: {err}"),
                exit_code: Some(127),
                duration_ms: started.elapsed().as_millis() as u64,
                timed_out: false,
            };
        }
    };
    #[cfg(unix)]
    let child_pid = child.id();
    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();

    const STREAM_CAP: usize = 64 * 1024;
    let out_task = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(ref mut r) = stdout {
            let _ = r.take((STREAM_CAP + 1) as u64).read_to_end(&mut buf).await;
        }
        buf
    });
    let err_task = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(ref mut r) = stderr {
            let _ = r.take((STREAM_CAP + 1) as u64).read_to_end(&mut buf).await;
        }
        buf
    });

    let timeout = tokio::time::sleep(std::time::Duration::from_secs(60));
    tokio::pin!(timeout);
    tokio::pin!(cancel);

    let mut timed_out = false;
    let mut cancelled = false;
    let exit_code = tokio::select! {
        status = child.wait() => status.ok().and_then(|s| s.code()),
        _ = &mut cancel => {
            cancelled = true;
            #[cfg(unix)]
            if let Some(pid) = child_pid {
                unsafe { let _ = libc::kill(-(pid as i32), libc::SIGKILL); }
            }
            let _ = child.kill().await;
            None
        }
        _ = &mut timeout => {
            timed_out = true;
            #[cfg(unix)]
            if let Some(pid) = child_pid {
                unsafe { let _ = libc::kill(-(pid as i32), libc::SIGKILL); }
            }
            let _ = child.kill().await;
            None
        }
    };

    let out_bytes = tokio::time::timeout(std::time::Duration::from_millis(250), out_task)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();
    let err_bytes = tokio::time::timeout(std::time::Duration::from_millis(250), err_task)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_default();

    let truncated = out_bytes.len() > STREAM_CAP || err_bytes.len() > STREAM_CAP;
    let out_str = String::from_utf8_lossy(&out_bytes[..out_bytes.len().min(STREAM_CAP)]);
    let err_str = String::from_utf8_lossy(&err_bytes[..err_bytes.len().min(STREAM_CAP)]);

    let mut combined = String::new();
    if !out_str.is_empty() {
        combined.push_str(out_str.trim_end_matches('\n'));
    }
    if !err_str.trim().is_empty() {
        if !combined.is_empty() {
            combined.push('\n');
        }
        combined.push_str(err_str.trim_end_matches('\n'));
    }
    if truncated {
        if !combined.is_empty() {
            combined.push('\n');
        }
        combined.push_str("… output truncated at 64 KiB");
    }
    if cancelled {
        if !combined.is_empty() {
            combined.push('\n');
        }
        combined.push_str("[Cancelled]");
    } else if timed_out {
        if !combined.is_empty() {
            combined.push('\n');
        }
        combined.push_str("[Timed out after 60s]");
    }

    RuntimeEvent::ShellOutput {
        id,
        command,
        output: sanitize_shell_output(&combined),
        exit_code,
        duration_ms: started.elapsed().as_millis() as u64,
        timed_out,
    }
}

fn sanitize_shell_output(raw: &str) -> String {
    // Strip ANSI escape sequences and non-newline control characters so untrusted command output
    // cannot corrupt Ratatui's screen buffer.
    let mut clean = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            if chars.peek() == Some(&'[') {
                chars.next();
                while let Some(&c) = chars.peek() {
                    chars.next();
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            } else if chars.peek() == Some(&']') {
                chars.next();
                while let Some(c) = chars.next() {
                    if c == '\x07' {
                        break;
                    }
                    if c == '\x1b' && chars.peek() == Some(&'\\') {
                        chars.next();
                        break;
                    }
                }
            }
            continue;
        }
        if ch == '\n' || ch == '\t' || !ch.is_control() {
            clean.push(ch);
        }
    }
    clean
}

async fn expand_workspace_context(root: PathBuf, state_dir: Option<PathBuf>, text: String) -> String {
    let tokens = crate::app::extract_context_tokens(&text);
    let has_codebase = text.split_whitespace().any(|w| {
        let clean = w.trim_matches(|c: char| matches!(c, ',' | '.' | ';' | ':' | ')' | '('));
        clean.eq_ignore_ascii_case("@codebase") || clean.eq_ignore_ascii_case("#codebase")
    });
    let has_logs = text.split_whitespace().any(|w| {
        let clean = w.trim_matches(|c: char| matches!(c, ',' | '.' | ';' | ':' | ')' | '('));
        clean.eq_ignore_ascii_case("@logs") || clean.eq_ignore_ascii_case("#logs")
    });
    if tokens.is_empty() && !has_codebase && !has_logs {
        return text;
    }
    let fallback = text.clone();
    tokio::task::spawn_blocking(move || {
        let mut out = crate::app::expand_text_with_workspace_context(&root, &text, &tokens);
        if has_codebase {
            let query: String = text
                .split_whitespace()
                .filter(|w| {
                    let clean = w.trim_matches(|c: char| matches!(c, ',' | '.' | ';' | ':' | ')' | '('));
                    !clean.eq_ignore_ascii_case("@codebase") && !clean.eq_ignore_ascii_case("#codebase")
                })
                .collect::<Vec<_>>()
                .join(" ");
            let effective_q = if query.trim().is_empty() { "main architecture entrypoint" } else { query.as_str() };
            let block = crate::intel::format_codebase_context(&root, state_dir.as_deref(), effective_q, 8);
            if !block.is_empty() {
                out = format!("{out}\n\n{block}");
            }
        }
        if has_logs && !tokens.contains(&"logs") {
            let snap = crate::collab::read_dev_logs(&root, 80, false).unwrap_or_default();
            out = format!("{out}\n\n{}", snap.format_logs_context(80));
        }
        out
    })
    .await
    .unwrap_or(fallback)
}

pub(crate) fn encode_image_bytes(bytes: &[u8], name_hint: Option<String>) -> Result<AgentImage, String> {
    use base64::Engine;
    const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;
    if bytes.is_empty() {
        return Err("No image found in clipboard. Copy a screenshot or pass /image <path>.".into());
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("Image exceeds the 10 MiB attachment limit.".into());
    }
    let mime_type = match bytes {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        _ => return Err("Unsupported image format (PNG, JPEG, GIF, and WebP are supported).".into()),
    };
    Ok(AgentImage {
        mime_type: mime_type.into(),
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
        name: name_hint,
    })
}

#[derive(Debug)]
pub(crate) enum ClipboardOutcome {
    Image(Result<AgentImage, String>),
    File(PathBuf),
}

pub(crate) fn load_image_file_any_format(raw_path: &std::path::Path) -> Result<AgentImage, String> {
    let expanded =
        if let Some(s) = raw_path.to_str() { crate::onboard::expand_tilde_path(s) } else { raw_path.to_path_buf() };
    let name = expanded.file_name().and_then(|n| n.to_str()).map(str::to_owned);
    if crate::onboard::is_sensitive_user_path(&expanded) {
        return Err("Refusing image path inside sensitive credential directory.".into());
    }
    let meta =
        std::fs::symlink_metadata(&expanded).map_err(|_| format!("Image file not found: {}", expanded.display()))?;
    if meta.file_type().is_symlink() {
        return Err("Refusing symlinked image path.".into());
    }
    if !meta.is_file() {
        return Err(format!("Path is not a regular image file: {}", expanded.display()));
    }
    if meta.len() > 25 * 1024 * 1024 {
        return Err("Image file exceeds the 25 MiB raw size limit.".into());
    }
    let canon =
        dunce::canonicalize(&expanded).map_err(|_| format!("Could not resolve image file: {}", expanded.display()))?;
    if crate::onboard::is_sensitive_user_path(&canon) {
        return Err("Refusing image path inside sensitive credential directory.".into());
    }
    let bytes = std::fs::read(&canon).map_err(|e| format!("Could not read image: {e}"))?;
    if let Ok(img) = encode_image_bytes(&bytes, name.clone()) {
        return Ok(img);
    }

    #[cfg(target_os = "macos")]
    {
        let converted = tempfile::Builder::new()
            .prefix("coldwave-img-")
            .suffix(".png")
            .tempfile()
            .map_err(|e| format!("Could not create temporary PNG buffer: {e}"))?;
        let out = std::process::Command::new("/usr/bin/sips")
            .args(["-s", "format", "png"])
            .arg(&canon)
            .arg("--out")
            .arg(converted.path())
            .output()
            .map_err(|e| format!("Could not convert image with sips: {e}"))?;
        if out.status.success()
            && let Ok(png_bytes) = std::fs::read(converted.path())
            && !png_bytes.is_empty()
        {
            return encode_image_bytes(&png_bytes, name);
        }
    }

    Err("Unsupported image format (PNG, JPEG, GIF, WebP, and macOS TIFF/HEIC/BMP are supported).".into())
}

fn read_clipboard_payload() -> ClipboardOutcome {
    if let Ok(override_file) = std::env::var("COLDWAVE_CLIPBOARD_FILE")
        && !override_file.trim().is_empty()
    {
        let p = PathBuf::from(override_file.trim());
        if crate::onboard::is_supported_image_extension(&p) {
            return ClipboardOutcome::Image(load_image_file_any_format(&p));
        }
        return ClipboardOutcome::File(p);
    }
    if let Ok(override_path) = std::env::var("COLDWAVE_CLIPBOARD_IMAGE_FILE")
        && !override_path.trim().is_empty()
    {
        let p = std::path::Path::new(override_path.trim());
        return ClipboardOutcome::Image(load_image_file_any_format(p));
    }

    #[cfg(target_os = "macos")]
    {
        // 1. Check if the user copied a file in Finder (`Cmd+C` -> `«class furl»`).
        let furl_script = r#"try
    set fUrl to the clipboard as «class furl»
    return POSIX path of fUrl
on error
    return ""
end try"#;
        if let Ok(out) = std::process::Command::new("osascript").arg("-e").arg(furl_script).output()
            && out.status.success()
        {
            let path_str = String::from_utf8_lossy(&out.stdout).trim().to_owned();
            if !path_str.is_empty() {
                let p = PathBuf::from(&path_str);
                if crate::onboard::is_supported_image_extension(&p) {
                    return ClipboardOutcome::Image(load_image_file_any_format(&p));
                }
                if std::fs::symlink_metadata(&p).is_ok() {
                    return ClipboardOutcome::File(p);
                }
            }
        }

        // 2. Check native PNG (`«class PNGf»` — screenshots) or TIFF (`«class TIFF»` — browser/Preview Copy Image).
        let temp = match tempfile::Builder::new().prefix("coldwave-clip-").suffix(".img").tempfile() {
            Ok(t) => t,
            Err(e) => return ClipboardOutcome::Image(Err(format!("Could not create temporary clipboard file: {e}"))),
        };
        let script = r#"on run argv
set outPath to item 1 of argv
set fmt to "png"
try
    set imgData to the clipboard as «class PNGf»
on error
    try
        set imgData to the clipboard as «class TIFF»
        set fmt to "tiff"
    on error
        error "no_image"
    end try
end try
set fRef to open for access (POSIX file outPath) with write permission
try
    set eof fRef to 0
    write imgData to fRef
    close access fRef
on error errMsg
    try
        close access fRef
    end try
    error errMsg
end try
return fmt
end run"#;
        let out = match std::process::Command::new("osascript").arg("-e").arg(script).arg(temp.path()).output() {
            Ok(o) => o,
            Err(e) => return ClipboardOutcome::Image(Err(format!("Could not read macOS clipboard: {e}"))),
        };
        if !out.status.success() {
            return ClipboardOutcome::Image(Err(
                "No image or file in clipboard (drag files/screenshots from Finder, copy an image, or use /image <path>)."
                    .into(),
            ));
        }
        let fmt = String::from_utf8_lossy(&out.stdout).trim().to_owned();
        if fmt == "tiff" {
            let png_tmp = match tempfile::Builder::new().prefix("coldwave-clip-png-").suffix(".png").tempfile() {
                Ok(t) => t,
                Err(e) => return ClipboardOutcome::Image(Err(format!("Could not create PNG buffer: {e}"))),
            };
            if let Ok(conv) = std::process::Command::new("/usr/bin/sips")
                .args(["-s", "format", "png"])
                .arg(temp.path())
                .arg("--out")
                .arg(png_tmp.path())
                .output()
                && conv.status.success()
                && let Ok(bytes) = std::fs::read(png_tmp.path())
            {
                return ClipboardOutcome::Image(encode_image_bytes(&bytes, Some("clipboard.png".into())));
            }
        }
        let bytes = match std::fs::read(temp.path()) {
            Ok(b) => b,
            Err(e) => return ClipboardOutcome::Image(Err(format!("Could not read pasted image: {e}"))),
        };
        ClipboardOutcome::Image(encode_image_bytes(&bytes, Some("clipboard.png".into())))
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        for (prog, args, name) in [
            ("wl-paste", &["--no-newline", "--type", "image/png"][..], "clipboard.png"),
            ("wl-paste", &["--no-newline", "--type", "image/jpeg"][..], "clipboard.jpg"),
            ("wl-paste", &["--no-newline", "--type", "image/webp"][..], "clipboard.webp"),
            ("xclip", &["-selection", "clipboard", "-t", "image/png", "-o"][..], "clipboard.png"),
            ("xclip", &["-selection", "clipboard", "-t", "image/jpeg", "-o"][..], "clipboard.jpg"),
        ] {
            if let Ok(out) = std::process::Command::new(prog).args(args).output()
                && out.status.success()
                && !out.stdout.is_empty()
            {
                return ClipboardOutcome::Image(encode_image_bytes(&out.stdout, Some(name.into())));
            }
        }
        for (prog, args) in [
            ("wl-paste", &["--no-newline", "--type", "text/uri-list"][..]),
            ("xclip", &["-selection", "clipboard", "-t", "text/uri-list", "-o"][..]),
        ] {
            if let Ok(out) = std::process::Command::new(prog).args(args).output()
                && out.status.success()
            {
                let text = String::from_utf8_lossy(&out.stdout);
                if let Some(first) = text.lines().map(str::trim).find(|l| l.starts_with("file://"))
                    && let crate::onboard::PasteClassification::SmartDrop(items) =
                        crate::onboard::classify_paste_payload(first, None)
                {
                    match items.into_iter().next() {
                        Some(crate::onboard::DroppedItem::Image(p)) => {
                            return ClipboardOutcome::Image(load_image_file_any_format(&p));
                        }
                        Some(crate::onboard::DroppedItem::ExternalFile(f)) => {
                            return ClipboardOutcome::File(f.path);
                        }
                        _ => {}
                    }
                }
            }
        }
        ClipboardOutcome::Image(Err(
            "No image in clipboard (install wl-paste/xclip, drag files into terminal, or use /image <path>).".into(),
        ))
    }

    #[cfg(windows)]
    {
        let temp = match tempfile::Builder::new().prefix("coldwave-clip-").suffix(".png").tempfile() {
            Ok(t) => t,
            Err(e) => return ClipboardOutcome::Image(Err(format!("Could not create temporary clipboard file: {e}"))),
        };
        let ps_path = temp.path().display().to_string().replace('\'', "''");
        let cmd = format!(
            "Add-Type -AssemblyName System.Windows.Forms; $img = [System.Windows.Forms.Clipboard]::GetImage(); if ($null -eq $img) {{ exit 2 }}; $img.Save('{ps_path}', [System.Drawing.Imaging.ImageFormat]::Png)"
        );
        let out = match std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &cmd])
            .output()
        {
            Ok(o) => o,
            Err(e) => return ClipboardOutcome::Image(Err(format!("Could not read Windows clipboard: {e}"))),
        };
        if !out.status.success() {
            return ClipboardOutcome::Image(Err(
                "No screenshot or image in clipboard (copy an image or use /image <path>).".into(),
            ));
        }
        let bytes = match std::fs::read(temp.path()) {
            Ok(b) => b,
            Err(e) => return ClipboardOutcome::Image(Err(format!("Could not read pasted image: {e}"))),
        };
        ClipboardOutcome::Image(encode_image_bytes(&bytes, Some("clipboard.png".into())))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ide_agent::{AgentConfigValue, AgentConfigVia, AgentPermissionOption};

    fn catalog() -> AgentModelCatalog {
        AgentModelCatalog {
            provider: "codex".into(),
            config: vec![AgentConfigOption {
                id: "mode".into(),
                name: "Mode".into(),
                category: Some("mode".into()),
                current: Some("full-access".into()),
                default_value: None,
                description: None,
                via: AgentConfigVia::Mode,
                values: ["ask", "auto", "full-access"]
                    .into_iter()
                    .map(|value| AgentConfigValue {
                        value: value.into(),
                        name: value.into(),
                        description: None,
                        cost_category: None,
                        usage_multiplier: None,
                        pricing: None,
                    })
                    .collect(),
            }],
            thought_levels: Default::default(),
            refreshing: false,
            refreshed_at_ms: Some(1.0),
            retry_at_ms: None,
            error: None,
        }
    }

    #[test]
    fn discovery_defaults_to_ask_but_preserves_explicit_auto() {
        let catalog = safe_catalog(catalog());
        assert_eq!(choices(&catalog, vec![]).unwrap()[0].value, "ask");
        let explicit = vec![AgentConfigChoice { id: "mode".into(), value: "auto".into() }];
        assert_eq!(choices(&catalog, explicit).unwrap()[0].value, "auto");
        assert!(choices(&catalog, vec![AgentConfigChoice { id: "mode".into(), value: "invented".into() }]).is_err());
    }

    #[test]
    fn permissive_only_catalog_requires_an_explicit_choice() {
        let mut catalog = catalog();
        catalog.config[0].values.retain(|value| value.value == "full-access");
        let catalog = safe_catalog(catalog);
        assert!(catalog.config[0].current.is_none());
        assert!(choices(&catalog, vec![]).is_err());
        assert!(choices(&catalog, vec![AgentConfigChoice { id: "mode".into(), value: "full-access".into() }]).is_ok());
    }

    #[test]
    fn custom_approval_categories_never_inherit_an_implicit_bypass() {
        for (category, value) in [("approval", "bypass"), ("permissions", "true"), ("mode", "yolo")] {
            let mut catalog = catalog();
            catalog.provider = "opencode".into();
            catalog.config[0].category = Some(category.into());
            catalog.config[0].values.truncate(1);
            catalog.config[0].values[0].value = value.into();
            catalog.config[0].current = Some(value.into());
            let catalog = safe_catalog(catalog);
            assert!(catalog.config[0].current.is_none());
            assert!(choices(&catalog, vec![]).is_err());
        }
    }

    #[tokio::test]
    async fn corrupt_recovery_preserves_files_and_reports_without_starting_a_provider() {
        let dir = tempfile::tempdir().unwrap();
        let state = dir.path().join("state");
        std::fs::create_dir_all(state.join("tasks")).unwrap();
        let corrupt = state.join("tasks/broken.json");
        std::fs::write(&corrupt, b"{ incomplete").unwrap();
        let (commands, mut events, join) = spawn(dir.path().to_path_buf(), state);
        let mut reported = false;
        while let Some(event) = tokio::time::timeout(std::time::Duration::from_secs(5), events.recv()).await.unwrap() {
            match event {
                RuntimeEvent::Initial { tasks, .. } => assert!(tasks.is_empty()),
                RuntimeEvent::Error(message) => {
                    assert!(message.contains("could not be restored"));
                    reported = true;
                    break;
                }
                _ => panic!("Unexpected provider activity during recovery"),
            }
        }
        assert!(reported);
        commands.send(RuntimeCommand::Shutdown).unwrap();
        join.await.unwrap();
        assert_eq!(std::fs::read(&corrupt).unwrap(), b"{ incomplete");
    }

    #[test]
    fn failed_discovery_cannot_launch_from_stale_settings() {
        let mut catalog = catalog();
        catalog.error = Some("disconnected".into());
        assert!(choices(&catalog, vec![]).is_err());
    }

    #[test]
    fn discovery_failure_survives_submission_with_retry_guidance() {
        let mut catalog = catalog();
        catalog.error = Some("No such file or directory (os error 2)".into());
        catalog.retry_at_ms = Some(
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as f64 + 30_000.0,
        );
        let problem = choices(&catalog, vec![]).unwrap_err();
        assert!(problem.contains("No such file or directory"));
        assert!(problem.contains("Use /retry in"));
    }

    #[test]
    fn loading_missing_and_empty_catalogs_have_distinct_actionable_states() {
        let mut catalog = catalog();
        catalog.refreshed_at_ms = None;
        catalog.refreshing = true;
        assert!(catalog_problem(&catalog).unwrap().starts_with("Discovering Codex"));
        catalog.refreshing = false;
        assert!(catalog_problem(&catalog).unwrap().contains("Use /retry"));
        catalog.refreshed_at_ms = Some(1.0);
        catalog.config.clear();
        assert!(catalog_problem(&catalog).unwrap().contains("no selectable settings"));
    }

    #[test]
    fn returned_start_snapshot_cannot_replace_newer_discovery_completion() {
        let state = Mutex::new(State::default());
        let (events, mut received) = unbounded_channel();
        let mut starting = catalog();
        starting.config.clear();
        starting.refreshed_at_ms = None;
        starting.refreshing = true;
        assert!(publish_catalog(&state, &events, starting.clone(), None));
        assert!(publish_catalog(&state, &events, catalog(), None));
        assert!(!publish_catalog(&state, &events, starting, Some(0)));
        assert_eq!(state.lock().unwrap().catalogs["codex"].refreshed_at_ms, Some(1.0));
        assert!(!state.lock().unwrap().catalogs["codex"].refreshing);
        assert!(received.try_recv().is_ok());
        assert!(received.try_recv().is_ok());
        assert!(received.try_recv().is_err());
    }

    #[test]
    fn cached_snapshot_is_published_when_only_another_provider_changed() {
        let state = Mutex::new(State::default());
        let (events, _) = unbounded_channel();
        let mut other = catalog();
        other.provider = "cursor".into();
        publish_catalog(&state, &events, other, None);
        assert!(publish_catalog(&state, &events, catalog(), Some(0)));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn missing_executable_can_be_retried_without_losing_its_error_or_starting_a_task() {
        let dir = tempfile::tempdir().unwrap();
        let state = dir.path().join("state");
        std::fs::create_dir_all(state.join("agents")).unwrap();
        let missing = dir.path().join("not-installed-codex");
        std::fs::write(
            state.join("agents/codex.toml"),
            format!(
                "name = \"Missing test Codex\"\ndriver = \"codex\"\ncommand = {}\nargs = [\"app-server\"]\n",
                serde_json::to_string(&missing.to_string_lossy()).unwrap()
            ),
        )
        .unwrap();
        let (commands, mut events, join) = spawn(dir.path().to_path_buf(), state.clone());
        commands.send(RuntimeCommand::Discover("codex".into())).unwrap();
        let failure = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                match events.recv().await.unwrap() {
                    RuntimeEvent::Catalog(catalog) if catalog.error.is_some() => break catalog.error.unwrap(),
                    RuntimeEvent::Agent(AgentEvent::Task { .. }) | RuntimeEvent::Submitted { .. } => {
                        panic!("discovery submitted a prompt")
                    }
                    _ => {}
                }
            }
        })
        .await
        .unwrap();
        commands
            .send(RuntimeCommand::Submit {
                task: None,
                provider: "codex".into(),
                text: "keep this draft".into(),
                files: vec![],
                images: vec![],
                config: vec![],
                isolation: Isolation::Local,
            })
            .unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                match events.recv().await.unwrap() {
                    RuntimeEvent::LocalRejected(message) => {
                        assert!(message.contains(&failure));
                        break;
                    }
                    RuntimeEvent::Submitted { .. } => panic!("failed discovery accepted a prompt"),
                    _ => {}
                }
            }
        })
        .await
        .unwrap();
        commands.send(RuntimeCommand::Retry("codex".into())).unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                if let RuntimeEvent::Catalog(catalog) = events.recv().await.unwrap() {
                    assert_eq!(catalog.error.as_deref(), Some(failure.as_str()));
                    assert!(catalog_problem(&catalog).unwrap().contains("/retry in"));
                    break;
                }
            }
        })
        .await
        .unwrap();
        commands.send(RuntimeCommand::Shutdown).unwrap();
        join.await.unwrap();
        assert!(!state.join("tasks").exists());
    }

    #[test]
    fn permissions_require_a_current_exact_option_and_allow_cancellation() {
        let mut entries = vec![AgentEntry::Permission {
            id: 7,
            title: "Run command".into(),
            command: None,
            options: vec![AgentPermissionOption {
                id: "allow-once".into(),
                name: "Allow once".into(),
                kind: "allow_once".into(),
            }],
            questions: vec![],
            form: None,
            chosen: None,
        }];
        assert!(validate_answer(&entries, 7, Some("allow-once")).is_ok());
        assert!(validate_answer(&entries, 7, None).is_ok());
        assert!(validate_answer(&entries, 7, Some("allow-always")).is_err());
        assert!(validate_answer(&entries, 8, Some("allow-once")).is_err());
        if let AgentEntry::Permission { chosen, .. } = &mut entries[0] {
            *chosen = Some("Allowed".into());
        }
        assert!(validate_answer(&entries, 7, Some("allow-once")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn load_image_file_any_format_loads_png_and_rejects_symlinks_and_ssh() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let png = dir.path().join("screen.png");
        std::fs::write(&png, [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]).unwrap();
        let img = load_image_file_any_format(&png).unwrap();
        assert_eq!(img.mime_type, "image/png");
        assert_eq!(img.name.as_deref(), Some("screen.png"));

        let link = dir.path().join("link.png");
        symlink(&png, &link).unwrap();
        assert!(load_image_file_any_format(&link).is_err());
        assert!(load_image_file_any_format(std::path::Path::new("~/.ssh/id_rsa")).is_err());
    }
}
