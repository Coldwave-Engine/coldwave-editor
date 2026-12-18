//! One game for the person and the agent: the game on screen is served on a port of this
//! machine too, and the agent's MCP server joins it there instead of starting its own.
//!
//! `frost serve --port 0 --stdio GAME.toml` keeps the editor's protocol on standard streams and
//! says on standard error where others can join: `listening on 127.0.0.1:PORT token TOKEN`.
//! The token is written to a file only this user can read; the agent's server is given
//! `frost mcp --join 127.0.0.1:PORT --token-file FILE`, never the token on a command line.
//!
//! An engine that writes its own join files (`frost serve GAME --join-file S --read-join-file P`)
//! is given two paths: S joins with the right to change the game, P only to read it.
//!
//! S is the editor's own and is handed to no agent, where the engine gives each hand a token
//! of its own (`session.token`, asked on the game's own streams): each conversation is given
//! the join file the engine writes for its hand alone. Whoever joins by it is that hand, and
//! the engine holds every connection that came by it, the ones open and the ones made later,
//! to reads while the editor has the hand in "plan" (`session.mode`). A token read before the
//! person picked Plans only writes nothing after. The server an agent is offered before its
//! conversation is known joins by P, so it reads and changes nothing.
//!
//! With such an engine S is not left on the disk either: the editor talks to the game on its
//! own streams and never reads S, so it deletes S as soon as the engine says it listens, and
//! each hand's file (`S.handN`) once it is copied to the conversation's path. The session's
//! token is then in the engine's memory alone; its path stays in the engine's command line and
//! names nothing.
//!
//! An engine from before `session.token` has only S and P: a conversation then joins by a copy
//! of one of them, as it did, and one that plans could still reach S as this user.

mod copies;
mod folder;
pub(crate) use copies::{copy_dropped, copy_given, copy_hand_file};
pub use folder::clear_join_folder;
use folder::token_folder;

use ide_core::IdeResult;
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, OnceLock};

/// Where the game on screen can be joined.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Join {
    /// `127.0.0.1:PORT`; empty when the engine writes its own join files.
    pub address: String,
    /// The file that holds the session's token, readable by this user only.
    pub token_file: PathBuf,
    /// The engine's own join files, when it writes them.
    pub files: Option<JoinFiles>,
    /// The engine gives each hand a token of its own (`session.token`): the session's file is
    /// then the editor's alone.
    pub hands: bool,
}

/// The files an engine writes for its game to be joined: the session's, and a read-only one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JoinFiles {
    /// Joins with the right to change the game (`--join-file`): the editor's own, in a folder
    /// of its own, beside which the engine writes each hand's file.
    pub session: PathBuf,
    /// Joins to read it only, whatever the joiner says it is (`--read-join-file`).
    pub plans: PathBuf,
}

/// The served game's own line about where it can be joined, as `(address, token)`.
pub fn listening(line: &str) -> Option<(String, String)> {
    let rest = line.trim().strip_prefix("listening on ")?;
    let (address, token) = rest.split_once(" token ")?;
    let (host, port) = address.rsplit_once(':')?;
    // Only this machine: the engine binds 127.0.0.1, and nothing else is offered to an agent.
    if host != "127.0.0.1" || port.parse::<u16>().is_err() || token.trim().is_empty() || token.contains(' ') {
        return None;
    }
    Some((address.to_owned(), token.trim().to_owned()))
}

fn joins() -> &'static Mutex<HashMap<PathBuf, Join>> {
    static JOINS: OnceLock<Mutex<HashMap<PathBuf, Join>>> = OnceLock::new();
    JOINS.get_or_init(Mutex::default)
}

/// Writes `token` to a new file only this user can read.
fn write_token(token: &str) -> std::io::Result<PathBuf> {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    let file = token_folder()?.join(format!("{}.token", NEXT.fetch_add(1, Ordering::Relaxed)));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    use std::io::Write;
    options.open(&file)?.write_all(token.as_bytes())?;
    Ok(file)
}

/// The game of `project` (its `game.toml`) can be joined at `address` with `token`.
pub(crate) fn open(project: &Path, address: &str, token: &str) -> std::io::Result<Join> {
    let join = Join { address: address.to_owned(), token_file: write_token(token)?, files: None, hands: false };
    if let Some(old) = joins().lock().insert(project.to_path_buf(), join.clone()) {
        let _ = std::fs::remove_file(old.token_file);
    }
    Ok(join)
}

/// Where an engine that writes its own join files is told to write them for a new session.
/// One that gives each hand a token (`hands`) writes the session's in a folder of its own, the
/// hands' files beside it, apart from the files an agent's server is started with; one from
/// before writes both where the conversations' copies are, as it did.
pub(crate) fn files_for(hands: bool) -> std::io::Result<JoinFiles> {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    let (dir, n) = (token_folder()?, NEXT.fetch_add(1, Ordering::Relaxed));
    let own = if hands { dir.join("own") } else { dir.clone() };
    std::fs::create_dir_all(&own)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&own, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(JoinFiles { session: own.join(format!("{n}-session.json")), plans: dir.join(format!("{n}-plans.json")) })
}

/// How `frost serve` is asked to let others join (`command` gains it): an engine that writes its own
/// join files is told where, the session's and a read-only one (a planning agent's); one from
/// before serves on a port of this machine and says where on standard error. Whether the game
/// can be joined at all, and the files when it writes them.
pub(crate) fn serve_args(frost: &Path, command: &mut std::process::Command) -> (Option<JoinFiles>, bool) {
    // The session's file is named to the engine alone, here; no agent is started with it where
    // the engine gives each hand a token (mcp_join_args, hand_join).
    let files = can_join_files(frost).then(|| files_for(can_token_hands(frost))).and_then(Result::ok);
    let joining = files.is_some() || can_join(frost);
    if let Some(files) = &files {
        command.arg("--join-file").arg(&files.session).arg("--read-join-file").arg(&files.plans);
    } else if joining {
        command.args(["--port", "0", "--stdio"]);
    }
    (files, joining)
}

/// The server said where it listens: the game is joined there, unless its join files already
/// are the way in (the line then only says the port).
pub(crate) fn told(join: &Mutex<Option<Join>>, project: &Path, address: &str, token: &str) {
    let mut held = join.lock();
    match held.as_ref() {
        None => *held = open(project, address, token).ok(),
        // It listens, so its files are written: the session's is the editor's, which needs it
        // no more, and it goes at once.
        Some(Join { files: Some(files), hands: true, .. }) => take_off_disk(project, &files.session),
        Some(_) => {}
    }
}

/// Takes the session's own join file off the disk, where the engine gives each hand a token:
/// nobody joins by it, the editor least of all, and what is not there cannot be read by a
/// program running as this person. Checked, and said in the log when it could not be done; the
/// game goes on either way. Deleting one already gone is no failure.
fn take_off_disk(project: &Path, session: &Path) {
    keep_for_tests(project, session);
    let failed = match std::fs::remove_file(session) {
        Err(why) if why.kind() != std::io::ErrorKind::NotFound => Some(why.to_string()),
        _ => None,
    };
    if session.try_exists().unwrap_or(true) {
        let why = failed.unwrap_or_else(|| "it is still there".to_owned());
        tracing::warn!(file = %session.display(), %why, "the session's own join file could not be deleted");
    }
}

/// The session's token of each game, read before its file went: kept only once a test asked.
fn kept_for_tests() -> &'static Mutex<HashMap<PathBuf, String>> {
    static KEPT: OnceLock<Mutex<HashMap<PathBuf, String>>> = OnceLock::new();
    KEPT.get_or_init(Mutex::default)
}

static KEEPING_FOR_TESTS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn keep_for_tests(project: &Path, session: &Path) {
    if !KEEPING_FOR_TESTS.load(Ordering::Relaxed) {
        return;
    }
    let said = std::fs::read_to_string(session).ok().and_then(|said| serde_json::from_str::<Value>(&said).ok());
    if let Some(token) = said.and_then(|said| said["token"].as_str().map(str::to_owned)) {
        kept_for_tests().lock().insert(project.to_path_buf(), token);
    }
}

/// For tests only: from now on the session's token is read from its file before the file is
/// deleted, so a test can look for it on the disk. The editor never calls this, and so never
/// reads the token.
#[doc(hidden)]
pub fn keep_session_tokens_for_tests() {
    KEEPING_FOR_TESTS.store(true, Ordering::Relaxed);
}

/// For tests only: the token of the session of `project` running now, when
/// [`keep_session_tokens_for_tests`] was called before it started.
#[doc(hidden)]
pub fn session_token_for_tests(project: &Path) -> Option<String> {
    kept_for_tests().lock().get(project).cloned()
}

/// The game of `project` can be joined through the files its engine writes; `hands` when the
/// engine gives each hand a token of its own, which are asked once it serves ([`serving`]).
pub(crate) fn open_files(project: &Path, files: JoinFiles, hands: bool) -> Join {
    let join = Join { address: String::new(), token_file: PathBuf::new(), files: Some(files.clone()), hands };
    joins().lock().insert(project.to_path_buf(), join.clone());
    if !hands {
        rejoin_conversations(project, files);
    }
    join
}

/// How the editor asks the engine of a game on the game's own streams.
pub(crate) type Ask = Arc<dyn Fn(&str, Value) -> IdeResult<Value> + Send + Sync>;

fn askers() -> &'static Mutex<HashMap<PathBuf, Ask>> {
    static ASKERS: OnceLock<Mutex<HashMap<PathBuf, Ask>>> = OnceLock::new();
    ASKERS.get_or_init(Mutex::default)
}

/// The hand each conversation is in the game running now, by its game and its tag, as the
/// engine numbered it when it gave the hand its token.
fn hands() -> &'static Mutex<HashMap<(PathBuf, String), i64>> {
    static HANDS: OnceLock<Mutex<HashMap<(PathBuf, String), i64>>> = OnceLock::new();
    HANDS.get_or_init(Mutex::default)
}

/// The game of `project` answers on its own streams, `conn`, for as long as its session lives.
pub(crate) fn serving_on(project: &Path, conn: &Arc<crate::line::Line>) {
    let conn = Arc::downgrade(conn);
    serving(
        project,
        Arc::new(move |method, params| match conn.upgrade() {
            Some(conn) => conn.lock().call(method, params),
            None => Err(ide_core::IdeError::unavailable("The game has ended")),
        }),
    );
}

/// The game of `project` answers on its own streams (`ask`). Where its engine gives each hand
/// a token, every conversation that had joined the game before (it started again: a restart,
/// another engine, one that went away) is given its hand's token anew, in the mode the editor
/// last said for it, at the path its agent's server was started with.
pub(crate) fn serving(project: &Path, ask: Ask) {
    if !joinable(project).is_some_and(|join| join.hands) {
        return;
    }
    // The game answered on its own streams: the session's file is gone before any conversation
    // is let in (it went when the engine said it listens; this holds it for an engine that says
    // so late).
    if let Some(files) = joinable(project).and_then(|join| join.files) {
        take_off_disk(project, &files.session);
    }
    askers().lock().insert(project.to_path_buf(), ask);
    let ours: Vec<String> = conversation_files()
        .lock()
        .keys()
        .filter(|(game, _)| game.as_path() == project)
        .map(|(_, tag)| tag.clone())
        .collect();
    for tag in ours {
        if let Some(files) = joinable(project).and_then(|join| join.files) {
            let _ = hand_file(project, &files, &tag);
        }
    }
}

/// Asks the engine for the token of the conversation `tag`'s hand, in the mode the editor last
/// said for it: the hand's number and the join file the engine wrote for it alone. None from
/// an engine that will not give one (it is not asked for the session's instead).
fn ask_token(project: &Path, tag: &str) -> Option<(i64, PathBuf)> {
    let ask = askers().lock().get(project).cloned()?;
    let mut params = json!({ "tag": tag });
    let asked_in = hand_modes().lock().get(tag).cloned();
    if let Some(mode) = &asked_in {
        params["mode"] = json!(mode);
    }
    let said = match ask("session.token", params) {
        Ok(said) => said,
        Err(refused) => {
            tracing::warn!(why = %refused.message, "the engine gave a conversation's hand no token; it joins read-only");
            return None;
        }
    };
    let hand = said["hand"].as_i64()?;
    hands().lock().insert((project.to_path_buf(), tag.to_owned()), hand);
    // The person picked another mode while the engine answered: the hand is told that one.
    let now = hand_modes().lock().get(tag).cloned();
    if let Some(mode) = now.filter(|now| Some(now) != asked_in.as_ref()) {
        let _ = ask("session.mode", json!({ "hand": hand, "mode": mode }));
    }
    Some((hand, PathBuf::from(said["file"].as_str()?)))
}

/// The conversation `tag`'s own join file where the engine gives each hand a token: what the
/// engine wrote for its hand, put at the conversation's own path (the one its agent's server
/// keeps across the game's restarts). It never holds the session's token. The engine's own
/// copy (`S.handN`) is deleted once it is copied: the engine keeps the token and writes the
/// file anew when asked again, so one conversation is asked for at a time.
fn hand_file(project: &Path, files: &JoinFiles, tag: &str) -> Option<PathBuf> {
    static ONE_AT_A_TIME: Mutex<()> = parking_lot::const_mutex(());
    let _one = ONE_AT_A_TIME.lock();
    take_off_disk(project, &files.session);
    // A conversation started in a copy joins its copy, or nothing: never the person's game.
    if copies::in_copy(project, tag) {
        return copies::copy_file(project, tag);
    }
    let (_, written) = ask_token(project, tag)?;
    // A hand's file, never the session's own, whatever was answered.
    if written == files.session {
        return None;
    }
    let file = conversation_path(project, &files.plans, files, tag)?;
    let copied = write_conversation_file(&file, &written);
    // Only what the engine wrote beside the session's file is ours to delete.
    if written.parent() == files.session.parent()
        && let Err(why) = std::fs::remove_file(&written)
    {
        tracing::warn!(file = %written.display(), %why, "a hand's join file could not be deleted once copied");
    }
    copied.ok()?;
    conversation_files().lock().insert((project.to_path_buf(), tag.to_owned()), file.clone());
    Some(file)
}

/// The game of `project` started again (a restart, another engine): each conversation that had
/// joined it gets its own file back, at the path its agent's server was started with, written
/// from the new engine files as soon as the engine has written them (in a few milliseconds), so
/// a session that spans the restart joins the new game without reloading.
fn rejoin_conversations(project: &Path, files: JoinFiles) {
    let ours: Vec<(String, PathBuf)> = conversation_files()
        .lock()
        .iter()
        .filter(|((game, _), _)| game.as_path() == project)
        .map(|((_, tag), file)| (tag.clone(), file.clone()))
        .collect();
    if ours.is_empty() {
        return;
    }
    std::thread::spawn(move || {
        let until = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while !(files.session.exists() && files.plans.exists()) {
            if std::time::Instant::now() > until {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        for (tag, file) in ours {
            let planning = hand_modes().lock().get(&tag).is_some_and(|mode| mode == "plan");
            let _ = write_conversation_file(&file, if planning { &files.plans } else { &files.session });
        }
    });
}

/// The game of `project` has ended: it can be joined no more, and its token is gone.
pub(crate) fn close(project: &Path, join: &Join) {
    let mut all = joins().lock();
    if all.get(project) == Some(join) {
        all.remove(project);
        // Its hands and its streams go with it: the game started again numbers its hands anew.
        askers().lock().remove(project);
        hands().lock().retain(|(game, _), _| game.as_path() != project);
        kept_for_tests().lock().remove(project);
    }
    drop(all);
    match &join.files {
        // The engine removes its files as it ends; one it left (a killed session) goes too.
        Some(files) => {
            let _ = std::fs::remove_file(&files.session);
            let _ = std::fs::remove_file(&files.plans);
            // And each conversation's own file; its path is kept, so the game started again
            // writes it there anew (serving, or rejoin_conversations for an engine from before).
            for ((game, _), file) in conversation_files().lock().iter() {
                if game.as_path() == project {
                    let _ = std::fs::remove_file(file);
                }
            }
        }
        None => {
            let _ = std::fs::remove_file(&join.token_file);
        }
    }
}

/// The modes the engine's hands take (`frost mcp --mode`, `session.mode`).
pub const HAND_MODES: &[&str] = &["plan", "ask", "trial", "free"];

/// The mode each conversation's hand is to hold, by its tag, as the editor last said it.
fn hand_modes() -> &'static Mutex<HashMap<String, String>> {
    static MODES: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    MODES.get_or_init(Mutex::default)
}

/// The editor says the mode the conversation `tag`'s hand holds. Where the engine gave the hand
/// a token of its own, the engine is told at once on the game's own streams (`session.mode`):
/// in "plan" it holds every connection that came by that token, open or made later, to reads,
/// and any other mode lets them write again. With an engine from before, its agent's server
/// joins in it from then on, also one that joins again by the arguments it was started with,
/// since the conversation's own join file is rewritten to the token its mode joins by. A mode
/// the engine has not is not kept. Whether it was kept.
pub fn set_hand_mode(tag: &str, mode: &str) -> bool {
    if !HAND_MODES.contains(&mode) {
        return false;
    }
    hand_modes().lock().insert(tag.to_owned(), mode.to_owned());
    let copies: Vec<(PathBuf, PathBuf)> = conversation_files()
        .lock()
        .iter()
        .filter(|((_, of), _)| of == tag)
        .map(|((game, _), file)| (game.clone(), file.clone()))
        .collect();
    for (game, file) in copies {
        let Some(join) = joinable(&game) else { continue };
        let Some(files) = join.files else { continue };
        if !join.hands {
            let _ = write_conversation_file(&file, if mode == "plan" { &files.plans } else { &files.session });
            continue;
        }
        let hand = hands().lock().get(&(game.clone(), tag.to_owned())).copied();
        let ask = askers().lock().get(&game).cloned();
        if let (Some(hand), Some(ask)) = (hand, ask)
            && let Err(refused) = ask("session.mode", json!({ "hand": hand, "mode": mode }))
        {
            tracing::warn!(why = %refused.message, "the engine did not take a hand's mode");
        }
    }
    true
}

/// The name each conversation's hand says in the game (`frost mcp --who`), by its tag, as the
/// editor last said it.
fn hand_names() -> &'static Mutex<HashMap<String, String>> {
    static NAMES: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    NAMES.get_or_init(Mutex::default)
}

/// Whether `who` is a name the engine takes for a hand and a command line carries as one word:
/// 1 to 64 characters, no control character, not starting with a dash.
pub fn hand_name_fits(who: &str) -> bool {
    let count = who.chars().count();
    (1..=64).contains(&count) && who.trim() == who && !who.starts_with('-') && !who.chars().any(char::is_control)
}

/// The editor says the name the conversation `tag`'s hand joins by, from its agent's next start.
/// A name the engine would not take is not kept. Whether it was kept.
pub fn set_hand_name(tag: &str, who: &str) -> bool {
    if !hand_name_fits(who) {
        return false;
    }
    hand_names().lock().insert(tag.to_owned(), who.to_owned());
    true
}

/// The name the conversation `tag`'s hand joins the game of `project` by, as the editor said it;
/// None where the engine does not give each hand a token of its own, since an engine from before
/// takes one name on two connections as one hand.
pub fn hand_name(project: &Path, tag: &str) -> Option<String> {
    if !hands_have_tokens(project) {
        return None;
    }
    hand_names().lock().get(tag).cloned()
}

/// Each conversation's own join file, by its game and its tag.
fn conversation_files() -> &'static Mutex<HashMap<(PathBuf, String), PathBuf>> {
    static FILES: OnceLock<Mutex<HashMap<(PathBuf, String), PathBuf>>> = OnceLock::new();
    FILES.get_or_init(Mutex::default)
}

/// Writes the conversation's own join file as a copy of `from` (the file the engine wrote for
/// its hand; with an engine from before, the session's file, or the read-only one while it
/// plans): this user's alone, put in place whole (a server reading it never sees half).
fn write_conversation_file(file: &Path, from: &Path) -> std::io::Result<()> {
    let said = std::fs::read(from)?;
    let next = file.with_extension("next");
    let _ = std::fs::remove_file(&next);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    use std::io::Write;
    options.open(&next)?.write_all(&said)?;
    std::fs::rename(&next, file)
}

/// Where the conversation `tag`'s own join file is: beside `base`, the file the agent's server
/// is offered with (it takes another only from that folder).
fn conversation_path(project: &Path, base: &Path, files: &JoinFiles, tag: &str) -> Option<PathBuf> {
    let name: String =
        tag.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    // The path it was first given, kept across the game's restarts: its agent's server has it.
    let kept = conversation_files().lock().get(&(project.to_path_buf(), tag.to_owned())).cloned();
    let stem = files.session.file_stem()?.to_string_lossy().into_owned();
    Some(kept.unwrap_or_else(|| base.with_file_name(format!("{stem}-{name}.json"))))
}

/// With an engine from before a token per hand: the conversation `tag`'s own join file for the
/// game of `project`, beside the session's, written as its mode is now; None while the engine
/// has not written its files.
fn conversation_file(project: &Path, files: &JoinFiles, tag: &str, planning: bool) -> Option<PathBuf> {
    let file = conversation_path(project, &files.session, files, tag)?;
    write_conversation_file(&file, if planning { &files.plans } else { &files.session }).ok()?;
    conversation_files().lock().insert((project.to_path_buf(), tag.to_owned()), file.clone());
    Some(file)
}

/// How the conversation `tag`'s hand joins the game of `project`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct HandJoin {
    /// The mode it starts in, when the editor has said one.
    pub mode: Option<String>,
    /// The join file it uses instead of the one its server is offered with: its own.
    pub join_file: Option<PathBuf>,
}

/// How the conversation `tag`'s hand joins the game of `project`: in the mode the editor last
/// said, by the conversation's own join file. Where the engine gives each hand a token, that
/// file holds its hand's token and nothing of the session's: the engine refuses its writes
/// while it plans, from its first call and on every connection, until the editor lifts its
/// mode; if the engine gives it none, it joins by the read-only file its server is offered
/// with. With an engine from before, its file holds the read-only token while it plans and
/// the session's otherwise; before that engine has written its files, a planning hand joins
/// by the read-only file itself.
pub fn hand_join(project: &Path, tag: &str) -> HandJoin {
    let mode = hand_modes().lock().get(tag).cloned();
    let planning = mode.as_deref() == Some("plan");
    let join_file = joinable(project).and_then(|join| {
        let files = join.files?;
        if join.hands {
            return hand_file(project, &files, tag);
        }
        conversation_file(project, &files, tag, planning).or_else(|| planning.then(|| files.plans.clone()))
    });
    HandJoin { mode, join_file }
}

/// Whether the hands of the game of `project` are each held by a token of their own; false
/// for a game that is not running, or one whose engine has only the session's file to give.
pub fn hands_have_tokens(project: &Path) -> bool {
    joinable(project).is_some_and(|join| join.hands)
}

/// Where the game on screen for `project` can be joined, while it runs.
pub fn joinable(project: &Path) -> Option<Join> {
    joins().lock().get(project).cloned()
}

/// What an agent's MCP server is offered with to join `join`, before its conversation gives it
/// a file of its own ([`hand_join`]). Where the engine gives each hand a token, this is the
/// read-only file, never the session's: a server started with nothing more reads the game and
/// changes nothing. With an engine from before, it is the session's file, as it was.
pub fn mcp_join_args(join: &Join) -> Vec<String> {
    if let Some(files) = &join.files {
        let file = if join.hands { &files.plans } else { &files.session };
        return vec!["mcp".into(), "--join-file".into(), file.to_string_lossy().into_owned()];
    }
    vec![
        "mcp".into(),
        "--join".into(),
        join.address.clone(),
        "--token-file".into(),
        join.token_file.to_string_lossy().into_owned(),
    ]
}

/// Whether `frost help` offers an agent's MCP server that joins a served game: a `frost mcp` line
/// with `--join`, written `frost mcp --join …` or, as r132 writes it, `frost mcp (--join-file PATH |
/// --join ADDRESS …)`.
fn helps_join(help: &str) -> bool {
    help.lines().any(|line| line.trim_start().starts_with("frost mcp") && line.contains("--join"))
}

/// Whether `frost` can serve a game for others to join (its help offers `frost mcp` with `--join`): an
/// engine from before serves the editor alone, as it did. Asked once per engine file.
pub fn can_join(frost: &Path) -> bool {
    help_says(frost, helps_join)
}

/// Whether `frost` writes its own join files, a read-only one beside the session's (its help has
/// `--read-join-file`).
pub fn can_join_files(frost: &Path) -> bool {
    help_says(frost, |help| help.contains("--read-join-file"))
}

/// Whether `frost` gives each hand a token of its own (`session.token`, which its help names with
/// the join files it writes): the session's file then stays the editor's.
pub fn can_token_hands(frost: &Path) -> bool {
    can_join_files(frost) && help_says(frost, helps_token)
}

/// Whether `frost help` names `session.token`, as r182 does under `frost serve`.
fn helps_token(help: &str) -> bool {
    help.contains("session.token")
}

/// Whether `frost help` says what `says` looks for: its help is read once per engine file.
/// The whole help: `frost help --all` on an engine whose `frost help` names only the commands
/// a game is made with; an engine from before refuses `--all` and its `frost help` is whole.
pub(crate) fn help_says(frost: &Path, says: impl Fn(&str) -> bool) -> bool {
    type Known = HashMap<(PathBuf, u64, Option<std::time::SystemTime>), String>;
    static HELP: OnceLock<Mutex<Known>> = OnceLock::new();
    let Ok(meta) = std::fs::metadata(frost) else { return false };
    let key = (frost.to_owned(), meta.len(), meta.modified().ok());
    if let Some(help) = HELP.get_or_init(Mutex::default).lock().get(&key) {
        return says(help);
    }
    let read = |args: &[&str]| {
        let mut command = std::process::Command::new(frost);
        crate::children::limit_env(&mut command)
            .args(args)
            .stdin(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        command.output().ok().filter(|o| o.status.success()).map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    };
    let help = read(&["help", "--all"]).or_else(|| read(&["help"])).unwrap_or_default();
    let said = says(&help);
    HELP.get_or_init(Mutex::default).lock().insert(key, help);
    said
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_conversations_own_join_file_holds_the_token_its_mode_joins_by() {
        let dir = tempfile::tempdir().unwrap();
        let files = JoinFiles { session: dir.path().join("3-session.json"), plans: dir.path().join("3-plans.json") };
        std::fs::write(&files.session, "{\"token\":\"writes\"}").unwrap();
        std::fs::write(&files.plans, "{\"token\":\"reads\",\"read_only\":true}").unwrap();
        let project = dir.path().join("game.toml");
        open_files(&project, files.clone(), false);
        let tag = "own-file-test";
        assert!(set_hand_mode(tag, "ask"));
        let file = hand_join(&project, tag).join_file.expect("its own file");
        assert_eq!(file.parent(), files.session.parent());
        assert!(std::fs::read_to_string(&file).unwrap().contains("writes"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // Put into planning after it joined: the same file now joins read-only.
        assert!(set_hand_mode(tag, "plan"));
        assert!(std::fs::read_to_string(&file).unwrap().contains("\"read_only\":true"));
        assert!(set_hand_mode(tag, "trial"));
        assert!(std::fs::read_to_string(&file).unwrap().contains("writes"));
        // The game ends: the conversation's file goes with the engine's.
        close(&project, &joinable(&project).unwrap());
        assert!(!file.exists());
        // It starts again with new files: the same path is written anew from them.
        let again = JoinFiles { session: dir.path().join("4-session.json"), plans: dir.path().join("4-plans.json") };
        std::fs::write(&again.session, "{\"token\":\"writes again\"}").unwrap();
        std::fs::write(&again.plans, "{\"token\":\"reads again\",\"read_only\":true}").unwrap();
        open_files(&project, again, false);
        let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !file.exists() {
            assert!(std::time::Instant::now() < until, "the conversation's file was not written anew");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
        assert!(std::fs::read_to_string(&file).unwrap().contains("writes again"));
        assert_eq!(hand_join(&project, tag).join_file.as_deref(), Some(file.as_path()));
        close(&project, &joinable(&project).unwrap());
    }

    /// An engine that gives each hand a token, as the editor hears it: what it was asked, and
    /// a hand's file written beside the session's for each tag, numbered in the order asked.
    fn token_engine(files: &JoinFiles, said: Arc<Mutex<Vec<String>>>, session: &'static str) -> Ask {
        let (beside, numbered) = (files.session.clone(), Arc::new(Mutex::new(Vec::<String>::new())));
        Arc::new(move |method, params| {
            said.lock().push(format!("{method} {params}"));
            if method != "session.token" {
                return Ok(json!({}));
            }
            let tag = params["tag"].as_str().unwrap().to_owned();
            let mut numbered = numbered.lock();
            if !numbered.contains(&tag) {
                numbered.push(tag.clone());
            }
            let hand = numbered.iter().position(|t| *t == tag).unwrap() + 1;
            let file = PathBuf::from(format!("{}.hand{hand}", beside.display()));
            std::fs::write(&file, format!("{{\"token\":\"hand-{session}-{tag}\"}}")).unwrap();
            Ok(json!({ "tag": tag, "hand": hand, "mode": params["mode"], "file": file }))
        })
    }

    #[test]
    fn a_conversation_is_given_its_hands_own_token_and_never_the_sessions() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("own")).unwrap();
        let files_of = |n: u32| JoinFiles {
            session: dir.path().join(format!("own/{n}-session.json")),
            plans: dir.path().join(format!("{n}-plans.json")),
        };
        let files = files_of(1);
        std::fs::write(&files.session, "{\"token\":\"the-sessions-own\"}").unwrap();
        std::fs::write(&files.plans, "{\"token\":\"reads\",\"read_only\":true}").unwrap();
        let project = dir.path().join("game.toml");
        let join = open_files(&project, files.clone(), true);
        let said = Arc::new(Mutex::new(Vec::new()));
        serving(&project, token_engine(&files, said.clone(), "one"));
        // The server as offered joins by the read-only file: the session's is named to no agent.
        assert_eq!(mcp_join_args(&join)[2], files.plans.to_string_lossy());
        let (a, b) = ("token-test-a", "token-test-b");
        assert!(set_hand_mode(a, "ask") && set_hand_mode(b, "plan"));
        let own_a = hand_join(&project, a).join_file.expect("its own file");
        let own_b = hand_join(&project, b).join_file.expect("its own file");
        // Each beside the offered file (the only place a server takes another from), and its hand's alone.
        assert_eq!(own_a.parent(), files.plans.parent());
        assert_ne!(own_a.parent(), files.session.parent());
        assert_eq!(std::fs::read_to_string(&own_a).unwrap(), "{\"token\":\"hand-one-token-test-a\"}");
        // The session's file went when the game answered, and each hand's once it was copied.
        let left: Vec<_> = std::fs::read_dir(dir.path().join("own")).unwrap().map(|e| e.unwrap().path()).collect();
        assert!(left.is_empty(), "{left:?}");
        assert_eq!(std::fs::read_to_string(&own_b).unwrap(), "{\"token\":\"hand-one-token-test-b\"}");
        assert_eq!(
            *said.lock(),
            [
                format!("session.token {}", json!({"tag": a, "mode": "ask"})),
                format!("session.token {}", json!({"tag": b, "mode": "plan"})),
            ]
        );
        // Plans only is said to the engine for that hand, and lifted the same way; no file is rewritten.
        said.lock().clear();
        assert!(set_hand_mode(a, "plan") && set_hand_mode(a, "trial"));
        assert_eq!(
            *said.lock(),
            [
                format!("session.mode {}", json!({"hand": 1, "mode": "plan"})),
                format!("session.mode {}", json!({"hand": 1, "mode": "trial"})),
            ]
        );
        assert!(std::fs::read_to_string(&own_a).unwrap().contains("hand-one-token-test-a"));
        // The game ends and starts again: each is asked anew in its mode, at the path it had.
        close(&project, &join);
        assert!(!own_a.exists() && !own_b.exists());
        let again = files_of(2);
        std::fs::write(&again.session, "{\"token\":\"the-sessions-own-again\"}").unwrap();
        std::fs::write(&again.plans, "{\"token\":\"reads\",\"read_only\":true}").unwrap();
        let join = open_files(&project, again.clone(), true);
        let said = Arc::new(Mutex::new(Vec::new()));
        serving(&project, token_engine(&again, said.clone(), "two"));
        let mut asked = said.lock().clone();
        asked.sort();
        assert_eq!(
            asked,
            [
                format!("session.token {}", json!({"tag": b, "mode": "plan"})),
                format!("session.token {}", json!({"tag": a, "mode": "trial"})),
            ]
        );
        assert!(std::fs::read_to_string(&own_a).unwrap().contains("hand-two-token-test-a"));
        assert!(std::fs::read_to_string(&own_b).unwrap().contains("hand-two-token-test-b"));
        assert_eq!(hand_join(&project, a).join_file.as_deref(), Some(own_a.as_path()));
        // Nothing an agent is given holds the session's token.
        for file in std::fs::read_dir(dir.path()).unwrap().filter_map(|entry| Some(entry.ok()?.path())) {
            if file.is_file() {
                assert!(!std::fs::read_to_string(&file).unwrap().contains("the-sessions-own"), "{}", file.display());
            }
        }
        // An engine that gives a hand no token: it joins by the read-only file it is offered with.
        serving(&project, Arc::new(|_, _| Err(ide_core::IdeError::invalid("E0413: session.token: no"))));
        assert_eq!(hand_join(&project, "token-test-c").join_file, None);
        assert_eq!(mcp_join_args(&join)[2], again.plans.to_string_lossy());
        close(&project, &join);
    }

    #[test]
    fn an_engine_names_the_token_per_hand_in_its_help_or_has_none() {
        // r182, word for word, under `frost serve`.
        assert!(helps_token(
            "                           editor's session.token {tag} writes PATH.handN, a join file for\n"
        ));
        // r180: join files, and no token per hand.
        assert!(!helps_token(
            "  frost serve GAME.toml [--port N [--stdio]] [--join-file PATH [--read-join-file PATH]]\n"
        ));
    }

    #[test]
    fn a_planning_hand_joins_by_the_read_only_file_and_the_others_by_the_sessions() {
        let project = PathBuf::from("/games/hand-join-test/game.toml");
        let files = JoinFiles { session: "/run/j/9-session.json".into(), plans: "/run/j/9-plans.json".into() };
        open_files(&project, files.clone(), false);
        // Nothing said yet: the session's file, and no mode.
        assert_eq!(hand_join(&project, "task-a"), HandJoin::default());
        assert!(set_hand_mode("task-a", "plan"));
        assert_eq!(
            hand_join(&project, "task-a"),
            HandJoin { mode: Some("plan".into()), join_file: Some(files.plans.clone()) }
        );
        assert!(set_hand_mode("task-a", "trial"));
        assert_eq!(hand_join(&project, "task-a"), HandJoin { mode: Some("trial".into()), join_file: None });
        // A mode the engine has not is not kept.
        assert!(!set_hand_mode("task-a", "everything"));
        assert_eq!(hand_join(&project, "task-a").mode.as_deref(), Some("trial"));
        // A game joined by port has no read-only file: the mode alone.
        assert!(set_hand_mode("task-b", "plan"));
        let other = PathBuf::from("/games/hand-join-test-2/game.toml");
        assert_eq!(hand_join(&other, "task-b"), HandJoin { mode: Some("plan".into()), join_file: None });
        joins().lock().remove(&project);
    }

    #[test]
    fn a_hand_joins_by_its_name_only_where_the_engine_gives_it_a_token_of_its_own() {
        let files = JoinFiles { session: "/run/j/7-session.json".into(), plans: "/run/j/7-plans.json".into() };
        let (tokens, before) =
            (PathBuf::from("/games/hand-name-test/game.toml"), PathBuf::from("/games/hand-name-test-2/game.toml"));
        open_files(&tokens, files.clone(), true);
        open_files(&before, files, false);
        assert!(set_hand_name("name-a", "Frost 2"));
        assert_eq!(hand_name(&tokens, "name-a").as_deref(), Some("Frost 2"));
        // An engine from before would take two conversations of one name as one hand.
        assert_eq!(hand_name(&before, "name-a"), None);
        // Nothing said: no name. A name the engine or a command line would not take is not kept.
        assert_eq!(hand_name(&tokens, "name-b"), None);
        for refused in ["", " Frost", "--mode", "Frost\nfree", &"x".repeat(65)] {
            assert!(!set_hand_name("name-a", refused), "{refused:?}");
        }
        assert_eq!(hand_name(&tokens, "name-a").as_deref(), Some("Frost 2"));
        joins().lock().remove(&tokens);
        joins().lock().remove(&before);
    }

    #[test]
    fn an_engine_that_offers_mcp_join_can_be_joined_however_its_help_writes_it() {
        // Before r132.
        assert!(helps_join("  frost mcp --join 127.0.0.1:PORT --token-file PATH\n"));
        // r132, r144 and r151, each word for word.
        let since_r132 = "  frost mcp GAME.toml [--saves DIR]\n  frost mcp (--join-file PATH | --join 127.0.0.1:PORT --token-file PATH) [--who NAME]\n          [--tag TAG] [--mode plan|ask|trial|free]\n";
        for (release, help) in [("r132", since_r132), ("r144", since_r132), ("r151", since_r132)] {
            assert!(helps_join(help), "{release}");
        }
        assert!(!helps_join("  frost mcp GAME.toml [--saves DIR]\n  frost serve GAME.toml [--join-file PATH]\n"));
    }

    #[test]
    fn reads_where_the_game_can_be_joined_and_nothing_else() {
        assert_eq!(
            listening("listening on 127.0.0.1:53211 token 9f2c1a\n"),
            Some(("127.0.0.1:53211".into(), "9f2c1a".into()))
        );
        for line in [
            "listening on 0.0.0.0:53211 token 9f2c1a",
            "listening on 127.0.0.1:port token 9f2c1a",
            "listening on 127.0.0.1:53211",
            "listening on 127.0.0.1:53211 token ",
            "E0301 demo.luau line 15: the script is not valid Luau",
        ] {
            assert_eq!(listening(line), None, "{line}");
        }
    }

    #[test]
    fn a_joinable_game_has_a_private_token_file_that_goes_with_it() {
        let project = PathBuf::from("/games/joined/game.toml");
        let join = open(&project, "127.0.0.1:53211", "9f2c1a").unwrap();
        assert_eq!(joinable(&project), Some(join.clone()));
        assert_eq!(std::fs::read_to_string(&join.token_file).unwrap(), "9f2c1a");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&join.token_file).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        // The token is handed over by its file, never on the command line.
        let args = mcp_join_args(&join);
        assert_eq!(args[..3], ["mcp", "--join", "127.0.0.1:53211"]);
        assert!(!args.iter().any(|a| a.contains("9f2c1a")));
        close(&project, &join);
        assert_eq!(joinable(&project), None);
        assert!(!join.token_file.exists());
    }
}
