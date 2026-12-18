//! An agent started in its own copy of the game (r195 on). The person chooses it where the
//! agent's mode is chosen (`engine_agent_in_copy`); the next conversation the window starts is
//! then made idle with the copy's folder as its working folder, the copy is made for it
//! (`copy.make {for: its id, mode: "trial"}`: its hand starts in trial), the
//! copy's folder is given a repository of its own, and only then is its first message sent.
//! Its engine server joins by the copy's file (ops/engine/hands.rs, `session_adjust`), so
//! everything it does is in its copy and nothing in the person's game until a landing.
//!
//! The copy's own repository: a game's folder is often a repository, and the copy's folder is
//! inside it (`.frost/copies/NAME`). Without one of its own, the conversation's record of what it
//! changed (`git status` from its working folder) would be the person's repository. So the
//! copy's folder gets a repository of its own (`git init` there, its files committed once as
//! the copy was made, by "Coldwave", with no hooks and no signing): the record is the copy's
//! alone, and the person's repository is never written. The engine leaves every folder whose
//! name starts with a dot out of a copy and of a landing, so `.git` never reaches the game.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use ide_agent::{AgentPrompt, AgentTask, Isolation, NewAgentTask};
use ide_command::command;
use ide_core::{IdeError, IdeResult, IpcPath};
use parking_lot::Mutex;

use crate::Host;

/// Whether the next conversation each window starts is in its own copy, by window.
fn chosen() -> &'static Mutex<HashMap<String, bool>> {
    static CHOSEN: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    CHOSEN.get_or_init(Mutex::default)
}

/// The person chose (or no longer chooses) that the window's next conversation starts in a
/// copy of its game of its own.
#[command(trust = always)]
pub async fn engine_agent_in_copy(host: &Host, window: &str, on: bool) -> IdeResult<()> {
    host.project(window)?;
    chosen().lock().insert(host.owner_window(window).to_owned(), on);
    Ok(())
}

/// Whether the window's next conversation starts in its own copy (`agent_create` asks).
pub(crate) fn in_copy(host: &Host, window: &str) -> bool {
    chosen().lock().get(host.owner_window(window)).copied().unwrap_or(false)
}

/// A name for a new copy: the engine takes letters, digits, `-` and `_`.
fn copy_name() -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    format!("agent-{:x}", now.as_micros() & 0xff_ffff_ffff)
}

/// Every file under `folder` but its dot folders, from `folder`.
fn files_of(folder: &Path, under: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.file_name().is_some_and(|name| name.to_string_lossy().starts_with('.')) {
            continue;
        }
        if path.is_dir() {
            files_of(&path, under, out);
        } else if let Ok(rel) = path.strip_prefix(under) {
            out.push(rel.to_path_buf());
        }
    }
}

/// Gives the copy's folder a repository of its own, its files committed once as made.
pub(crate) fn own_repository(folder: &Path) -> IdeResult<()> {
    ide_vcs::init(folder)?;
    let config = folder.join(".git").join("config");
    let mut text = std::fs::read_to_string(&config)?;
    text.push_str("[user]\n\tname = Coldwave\n\temail = copy@coldwave.invalid\n[commit]\n\tgpgsign = false\n");
    std::fs::write(&config, text)?;
    let repo = ide_vcs::Repo::discover(folder)?
        .filter(|repo| repo.root() == dunce::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf()))
        .ok_or_else(|| IdeError::internal("The copy's folder did not become a repository of its own"))?;
    repo.set_execution_allowed(true);
    let mut files = Vec::new();
    files_of(folder, folder, &mut files);
    repo.stage(&files.iter().map(|rel| folder.join(rel)).collect::<Vec<_>>())?;
    let options = ide_vcs::CommitOptions { run_hooks: false, ..Default::default() };
    repo.commit_with("The copy as it was made", &options, &|_| Ok(encoding_rs::UTF_8))?;
    Ok(())
}

/// Makes the window's new conversation in its own copy of the running game: the task made idle
/// with the copy's folder as its working folder, the copy made for it, the folder given its own
/// repository. The task and its first message, which the caller sends; a copy that cannot be
/// made leaves no task behind.
pub(crate) async fn make_in_copy(
    host: &Host,
    window: &str,
    mut request: NewAgentTask,
) -> IdeResult<(AgentTask, AgentPrompt)> {
    let project = host.project(window)?;
    let session = host.engine.require(host.owner_window(window))?;
    if !session.has_copies() {
        return Err(IdeError::invalid("This engine makes no copies of a game. A newer engine does."));
    }
    let root = project.root.clone();
    let name = copy_name();
    let folder = root.join(".frost").join("copies").join(&name);
    let prompt = request.prompt.clone();
    request.idle = true;
    request.isolation = Isolation::Local;
    request.base = None;
    request.project_root = Some(IpcPath(folder.clone()));
    let task = project.agents.create(request).await?;
    let (id, about) = (task.id.clone(), task.title.clone());
    let made = host
        .blocking(move || {
            session.copy_make(Some(&name), Some(&about), Some(&id), Some("trial"))?;
            own_repository(&folder)
        })
        .await;
    if let Err(why) = made {
        let _ = project.agents.delete(&task.id, false).await;
        return Err(why);
    }
    Ok((task, prompt))
}

/// `agent_create`'s way for a conversation started in its own copy: made, then its first
/// message sent, as a conversation that is not idle starts.
pub(crate) async fn create_in_copy(host: &Host, window: &str, request: NewAgentTask) -> IdeResult<AgentTask> {
    let idle = request.idle;
    let (task, prompt) = make_in_copy(host, window, request).await?;
    if !idle {
        host.project(window)?.agents.prompt(&task.id, prompt, false).await?;
    }
    Ok(task)
}

ide_command::domain!(engine_own_copy: engine_agent_in_copy);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::*;
    use std::collections::BTreeMap;
    use std::io::{BufRead, BufReader, Write};

    /// Every file of the game's folder but its dot folders, with its bytes.
    fn person_files(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
        let mut files = Vec::new();
        files_of(root, root, &mut files);
        files.into_iter().map(|rel| (rel.clone(), std::fs::read(root.join(rel)).unwrap())).collect()
    }

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = std::process::Command::new("git").current_dir(dir).args(args).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    /// Steps the game as an agent's engine server joined by `file` does: the answer.
    fn step_as_agent(frost: &Path, file: &Path, steps: u32) -> serde_json::Value {
        call_as_agent(frost, file, "game_step", serde_json::json!({"steps": steps}))
    }

    /// Calls `tool` as an agent's engine server joined by `file` does: the answer.
    fn call_as_agent(frost: &Path, file: &Path, tool: &str, arguments: serde_json::Value) -> serde_json::Value {
        let mut child = std::process::Command::new(frost)
            .args(["mcp", "--join-file"])
            .arg(file)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let (mut to, mut from) = (child.stdin.take().unwrap(), BufReader::new(child.stdout.take().unwrap()));
        let mut call = |id: u64, method: &str, params: serde_json::Value| {
            writeln!(to, "{}", serde_json::json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
                .unwrap();
            loop {
                let mut line = String::new();
                assert!(from.read_line(&mut line).unwrap() > 0, "the agent's server ended");
                let answer: serde_json::Value = serde_json::from_str(&line).unwrap();
                if answer["id"] == id {
                    return answer;
                }
            }
        };
        let hello = serde_json::json!({"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "stub-agent", "version": "test"}});
        call(1, "initialize", hello);
        let answered = call(2, "tools/call", serde_json::json!({"name": tool, "arguments": arguments}));
        let _ = child.kill();
        let _ = child.wait();
        answered
    }

    /// Against the real engine (`FROST_BIN`, r195 on), with no agent run and no model asked: a
    /// conversation started in its own copy, in a game whose folder is a repository, works in the
    /// copy's folder, which is a repository of its own (what the conversation records it changed
    /// is the copy's alone, never the person's repository); its engine server joins by the copy's
    /// file, and a step it sends moves the copy alone; the copy is listed with its hand, in trial;
    /// and the person's files are byte for byte as they were.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_conversation_started_in_its_own_copy_works_there_and_never_in_the_persons_game() {
        let found = std::env::var("FROST_BIN")
            .ok()
            .map(PathBuf::from)
            .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
        let Some(frost) = found else {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/first-2d");
        for name in ["game.toml", "demo.toml", "demo.luau"] {
            std::fs::copy(fixture.join(name), root.join(name)).unwrap();
        }
        // Its run is recorded (as `frost test --write` writes it): a landing is held to it.
        let game = std::fs::read_to_string(root.join("game.toml")).unwrap().replacen(
            "scripts = [\"demo.luau\"]\n",
            "scripts = [\"demo.luau\"]\nreplay = { steps = 360, checksum = \"0000000000000000\" }\n",
            1,
        );
        std::fs::write(root.join("game.toml"), game).unwrap();
        let wrote = std::process::Command::new(&frost).args(["test", "--write"]).arg(root.join("game.toml")).output();
        assert!(wrote.is_ok_and(|ran| ran.status.success()), "the game's run was not recorded");
        // The person's game is a repository, with a file of theirs not committed.
        git(&root, &["init", "-q"]);
        git(&root, &["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "add", "."]);
        git(
            &root,
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-q",
                "--no-verify",
                "-m",
                "game",
            ],
        );
        std::fs::write(root.join("notes.txt"), "the person's own\n").unwrap();
        let frost_text = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost_text);
        super::super::engine_start(&host, "main", Some(frost_text)).await.unwrap();
        let project = root.join("game.toml");
        let files = ide_engine::joinable(&project).and_then(|join| join.files).expect("the game's join files");
        while !files.plans.exists() {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let before = person_files(&root);
        let person_status = git(&root, &["status", "--porcelain", "--untracked-files=all", "--", ".", ":!.frost"]);

        engine_agent_in_copy(&host, "main", true).await.unwrap();
        assert!(in_copy(&host, "main"));
        let request = NewAgentTask {
            project_root: None,
            prompt: AgentPrompt { text: "Make the platform wider".into(), files: vec![], images: vec![] },
            provider: "claude".into(),
            config: vec![],
            isolation: Isolation::Local,
            base: None,
            mcp_overrides: Default::default(),
            skill_overrides: Default::default(),
            idle: false,
            ephemeral: false,
        };
        let (task, prompt) = make_in_copy(&host, "main", request).await.unwrap();
        assert_eq!(prompt.text, "Make the platform wider");
        let folder = root.join(".frost/copies");
        // The copy's folder, beside what the engine keeps of it there (r198: `NAME.json`).
        let copy = std::fs::read_dir(&folder)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            // The engine keeps the base's texts there too, in a folder named with a dot.
            .find(|path| path.is_dir() && !path.file_name().is_some_and(|name| name.to_string_lossy().starts_with('.')))
            .expect("the copy's folder");
        assert_eq!(task.cwd.0, copy, "its working folder is the copy's");
        assert_eq!(task.project_root.as_ref().map(|p| p.0.clone()), Some(copy.clone()));

        // The copy's folder is a repository of its own: what the conversation changed is the copy's alone.
        let repo = ide_vcs::Repo::discover(&task.cwd.0).unwrap().unwrap();
        assert_eq!(repo.root(), dunce::canonicalize(&copy).unwrap());
        assert!(repo.status().unwrap().is_empty(), "the copy starts as it was made");
        let scene = copy.join("demo.toml");
        let text = std::fs::read_to_string(&scene).unwrap().replacen("color = 0x5d616b", "color = 0x7d816b", 1);
        std::fs::write(&scene, text).unwrap();
        let changed: Vec<PathBuf> = repo.status().unwrap().into_iter().map(|s| s.path.0).collect();
        assert_eq!(changed, [dunce::canonicalize(&copy).unwrap().join("demo.toml")], "never the person's notes.txt");

        // Its engine server joins by the copy's file; a step it sends moves the copy alone.
        let adjust = super::super::hands::session_adjust(&root, &task.id);
        let join = adjust[0].join_file.clone().expect("the conversation joins by a file of its own");
        assert_eq!(Some(join.clone()), ide_engine::hand_join(&project, &task.id).join_file);
        let stepped = step_as_agent(&frost, &join, 30);
        assert_eq!(stepped["result"]["isError"], false, "{stepped}");
        let listed = super::super::copies::engine_copies(&host, "main").await.unwrap();
        let mine = listed.copies.iter().find(|c| c.hand.is_some()).expect("its copy");
        assert_eq!((mine.step, mine.mode.as_deref()), (30, Some("trial")));
        assert_eq!(Path::new(&mine.folder), copy);
        assert_eq!(mine.about.as_deref(), Some(task.title.as_str()));
        assert_eq!(mine.files.iter().flatten().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["demo.toml"], "no .git");
        let info = host.engine.require("main").unwrap().info().unwrap();
        assert_eq!(info.step, 0, "the person's game did not move");

        // Its agent has the editor's engine server with no second switch, the one that
        // joins the game on screen: through it, by the copy's own file, it reaches `copy.land`
        // for its copy, saying what it changed. Its hand is in trial, so the landing waits for
        // the person.
        let game = host.project("main").unwrap();
        let servers =
            crate::ops::agent::session_mcp_servers(&game.settings, &host.mcp_approvals, &host.agent_secrets, &root);
        let engine = servers.iter().find(|s| s.name == ide_engine::MCP_SERVER_NAME).expect("the engine's server");
        assert!(engine.enabled && !engine.unapproved, "on for a conversation in a game");
        assert!(engine.args.iter().any(|arg| arg == "--join-file"), "it joins the game on screen: {:?}", engine.args);
        let landing = call_as_agent(&frost, &join, "copy_land", serde_json::json!({"says": ["Rect.color"]}));
        assert_eq!(landing["result"]["isError"], false, "{landing}");
        let said = landing["result"]["content"][0]["text"].as_str().unwrap_or_default();
        assert!(said.contains("\"landed\":false") && said.contains("waits for the person"), "{said}");

        // The person's files and repository are as they were.
        assert_eq!(person_files(&root), before);
        assert_eq!(
            git(&root, &["status", "--porcelain", "--untracked-files=all", "--", ".", ":!.frost"]),
            person_status
        );
        engine_agent_in_copy(&host, "main", false).await.unwrap();
        host.close_project("main");
    }
}
