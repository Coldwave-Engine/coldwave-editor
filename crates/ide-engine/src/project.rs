//! Finding the `frost` tool, recognising a game project, and creating one from a template.

use crate::{EngineNewGame, EngineTemplate};
use ide_core::settings::AgentMcpServer;
use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::{Path, PathBuf};

/// One project file a game's folder holds, and what it is: its space and how many scenes it
/// names (`scene` and the `scenes` after it), as the project file writes them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectFile {
    /// Its name in the folder: `game.toml`, `game3d.toml`.
    pub file: String,
    /// "2d" or "3d" (the reference: left out, "2d").
    pub space: String,
    pub scenes: u32,
}

/// The project files a game's folder holds, `game.toml` first, then by name. A project file is
/// a TOML file at the folder's top whose `scene` is a string (the engine's own rule: a file
/// whose `scene` key is not a table is a project; any other file is a bare scene). A saved test
/// (`NAME.toml` beside `tests/NAME.run`) is a run of the game, not
/// another way to open it, and is left out. An empty list: the folder is not a game. The one
/// answer to "is this a game", for the editor and its start screen alike.
pub fn project_files(root: &Path) -> Vec<EngineProjectFile> {
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    let mut found: Vec<EngineProjectFile> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .filter_map(|entry| {
            let file = entry.file_name().to_string_lossy().into_owned();
            let stem = file.strip_suffix(".toml")?;
            if file.starts_with('.')
                || crate::test::test_files_of(root, stem).0.is_file()
                || crate::run_file::saved_test_file(root, &entry.path())
            {
                return None;
            }
            read_project(&entry.path()).map(|(space, scenes)| EngineProjectFile { file, space, scenes })
        })
        .collect();
    found.sort_by(|a, b| (a.file != "game.toml", &a.file).cmp(&(b.file != "game.toml", &b.file)));
    found
}

/// A project file the folder holds that is not valid TOML: the game is there, but cannot be
/// read. Its name, the line the reading stopped at (from 1), and the reader's own words.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineBrokenProject {
    pub file: String,
    /// The file's whole path, as the host writes it.
    pub path: String,
    pub line: u32,
    pub message: String,
}

/// The project file in `root` that is not valid TOML, when it holds no readable one: `game.toml`
/// or `game3d.toml`, or another file at its top that names a `scene` as a project file does.
/// A folder with a readable project file, or with no such file, has none.
pub fn broken_project(root: &Path) -> Option<EngineBrokenProject> {
    if !project_files(root).is_empty() {
        return None;
    }
    let mut names: Vec<String> = std::fs::read_dir(root)
        .ok()?
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".toml") && !name.starts_with('.'))
        .collect();
    names.sort_by(|a, b| (!a.starts_with("game"), a).cmp(&(!b.starts_with("game"), b)));
    names.into_iter().find_map(|file| {
        let text = std::fs::read_to_string(root.join(&file)).ok()?;
        let named = file == "game.toml" || file == "game3d.toml";
        if !named && !text.lines().any(|line| line.trim_start().starts_with("scene")) {
            return None;
        }
        let error = toml::from_str::<toml::Table>(&text).err()?;
        let at = error.span().map_or(0, |span| span.start.min(text.len()));
        let line = u32::try_from(text[..at].matches('\n').count() + 1).unwrap_or(u32::MAX);
        let path = root.join(&file).to_string_lossy().into_owned();
        Some(EngineBrokenProject { file, path, line, message: error.message().trim().to_owned() })
    })
}

/// Folders one level down that are never a game's: what a tool writes, what is downloaded.
const NOT_GAMES: [&str; 4] = ["node_modules", "target", "build", "downloads"];

/// The folders right inside `root` that hold a project file, by name, when `root` holds none
/// itself (a folder that is a game opens as it is). Hidden folders (`.git`) and the folders a
/// tool or a download fills (`NOT_GAMES`, in any case of letters) are not looked in, and
/// nothing deeper than one level is: what the start screen offers for a folder whose game is
/// one level down (`harbor/harbor.toml`).
pub fn games_below(root: &Path) -> Vec<String> {
    if !project_files(root).is_empty() {
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(root) else { return Vec::new() };
    let mut found: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let skipped = name.starts_with('.') || NOT_GAMES.iter().any(|not| name.eq_ignore_ascii_case(not));
            (!skipped && !project_files(&entry.path()).is_empty()).then_some(name)
        })
        .collect();
    found.sort();
    found
}

/// A folder right inside another that holds a project file: its name, and its whole path as
/// the platform writes one (joined by the host, so the editor never joins it itself).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFolderBelow {
    /// `harbor`.
    pub name: String,
    /// `/Users/me/coldwave-world/harbor`, `C:\Users\me\coldwave-world\harbor`.
    pub path: String,
}

impl EngineFolderBelow {
    /// The folders below `root` that hold a project file (`games_below`), each with its path.
    pub fn of(root: &Path) -> Vec<Self> {
        games_below(root)
            .into_iter()
            .map(|name| Self { path: root.join(&name).to_string_lossy().into_owned(), name })
            .collect()
    }
}

/// A project file's space and scene count; nothing when the file is not a project file.
fn read_project(file: &Path) -> Option<(String, u32)> {
    let text = std::fs::read_to_string(file).ok()?;
    if !may_set(&text, "scene") {
        return None;
    }
    let table: toml::Table = toml::from_str(&text).ok()?;
    let scene = table.get("scene")?.as_str()?;
    let space = table.get("space").and_then(toml::Value::as_str).unwrap_or("2d").to_owned();
    let mut names = vec![scene];
    for more in table.get("scenes").and_then(toml::Value::as_array).into_iter().flatten() {
        if let Some(name) = more.as_str().filter(|name| !names.contains(name)) {
            names.push(name);
        }
    }
    Some((space, u32::try_from(names.len()).unwrap_or(u32::MAX)))
}

/// Whether a line of `text` may set `key` at its start: bare, quoted, dotted or as a table's
/// header. A file with no such line has no such key at its top, and is not parsed whole to find
/// out: the folder is asked whether it is a game many times as it opens, and each time every
/// TOML file at its top was parsed, twice, a scene of 100,000 things (13 MB) among them.
pub(crate) fn may_set(text: &str, key: &str) -> bool {
    text.lines().any(|line| line.trim_start().trim_start_matches(['[', '"', '\'']).starts_with(key))
}

/// Where the folder keeps which of its project files the game opens with: the editor's own
/// note, beside the editor's other settings of the folder.
fn chosen_note(root: &Path) -> PathBuf {
    ide_core::project_dir::path(root, "project-file")
}

/// The project file of the game in `root`: the one chosen for it, else `game.toml`, else the
/// first it holds; nothing when the folder holds none (it is not a game). A choice naming a
/// file that is gone (renamed, deleted) is no error: the game opens with the first again.
pub fn project_file(root: &Path) -> Option<PathBuf> {
    let files = project_files(root);
    let chosen = std::fs::read_to_string(chosen_note(root)).ok();
    let name = chosen
        .as_deref()
        .map(str::trim)
        .and_then(|name| files.iter().find(|f| f.file == name))
        .or_else(|| files.first())?;
    Some(root.join(&name.file))
}

/// The project file in `dir` named as the game in `like` opens with (a copy of a game, which
/// keeps no note of its own); nothing when `dir` has no such project file.
pub fn project_file_like(dir: &Path, like: &Path) -> Option<PathBuf> {
    let name = project_file(like)?.file_name()?.to_owned();
    let file = dir.join(name);
    read_project(&file).map(|_| file)
}

/// The game in `root` opens with `file` from now on, here and from the start screen; a name
/// the folder holds no project file of is refused.
pub fn choose_project_file(root: &Path, file: &str) -> IdeResult<()> {
    if !project_files(root).iter().any(|f| f.file == file) {
        return Err(IdeError::not_found(format!("{file} is not a project file of this game")));
    }
    let note = chosen_note(root);
    if let Some(parent) = note.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(note, format!("{file}\n"))?;
    Ok(())
}

/// Where the engine in use was found.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ColdwaveFrom {
    /// The path set in Settings.
    Settings,
    /// The engine shipped inside the app.
    App,
    /// The one a development checkout names (`FROST_BIN`, `git config verify.frost`).
    Dev,
    /// The first `frost` on PATH.
    Path,
}

/// The engine's tool and where it was found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Coldwave {
    pub file: PathBuf,
    pub from: ColdwaveFrom,
}

/// Where an engine may be, besides the path set in Settings; looked through in this order.
#[derive(Clone, Debug, Default)]
pub struct ColdwavePlaces {
    /// The engine shipped inside the app ([`bundled_frost`]).
    pub app: Option<PathBuf>,
    /// The engine a development build is told of ([`dev_frost`]).
    pub dev: Option<PathBuf>,
    /// The value of `PATH`.
    pub path: Option<std::ffi::OsString>,
}

impl ColdwavePlaces {
    /// The places of the running program.
    pub fn here() -> Self {
        Self { app: bundled_frost(), dev: dev_frost(), path: std::env::var_os("PATH") }
    }
}

fn frost_name() -> &'static str {
    if cfg!(windows) { "frost.exe" } else { "frost" }
}

/// The engine an installed app carries: the engine's release folder (`frost`, with
/// `players/` and `templates/` beside it) in the app's resources, or a bare `frost` beside
/// the program. `None` in a development build, which carries none.
pub fn bundled_frost() -> Option<PathBuf> {
    let program = std::env::current_exe().ok()?;
    let program = program.canonicalize().unwrap_or(program);
    shipped_with(program.parent()?)
}

/// The engine shipped with a program in `folder`: in the resources of a macOS bundle
/// (`../Resources/engine`), in an `engine` folder beside the program (where the other
/// systems put resources), or beside the program itself.
fn shipped_with(folder: &Path) -> Option<PathBuf> {
    let resources = folder.parent().map(|contents| contents.join("Resources").join("engine"));
    resources.into_iter().chain([folder.join("engine"), folder.to_owned()]).find_map(|folder| frost_in(&folder))
}

/// The engine a development build uses when it carries none: the file `FROST_BIN` names,
/// else the one `git config verify.frost` names in this checkout (the same two the gate
/// reads). A build made for release never looks here.
pub fn dev_frost() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    static FOUND: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();
    FOUND
        .get_or_init(|| {
            let named = std::env::var_os("FROST_BIN").map(PathBuf::from).or_else(|| {
                let out = std::process::Command::new("git")
                    .args(["config", "verify.frost"])
                    .current_dir(env!("CARGO_MANIFEST_DIR"))
                    .output()
                    .ok()?;
                let line = String::from_utf8(out.stdout).ok()?;
                (out.status.success() && !line.trim().is_empty()).then(|| PathBuf::from(line.trim()))
            });
            named.filter(|file| file.is_file())
        })
        .clone()
}

fn frost_in(folder: &Path) -> Option<PathBuf> {
    let file = folder.join(frost_name());
    file.is_file().then_some(file)
}

/// The engine: the path set in Settings (`configured`) when there is one (it must exist),
/// else the one shipped inside the app, else the one a development checkout names, else
/// the first `frost` on PATH. When there is none, the error says where it looked.
pub fn find_frost(configured: Option<&str>, places: &ColdwavePlaces) -> IdeResult<Coldwave> {
    if let Some(configured) = configured.map(str::trim).filter(|c| !c.is_empty()) {
        let file = PathBuf::from(configured);
        return if file.is_file() {
            Ok(Coldwave { file, from: ColdwaveFrom::Settings })
        } else {
            Err(IdeError::not_found(format!("The engine set in Settings is not there: {configured}")))
        };
    }
    // The engine inside the app, damaged, runs no game: the person is told, nothing else is tried.
    if let Some(damage) = places.app.as_deref().and_then(crate::frost_damage) {
        return Err(IdeError::invalid(crate::damage_words(&damage)));
    }
    let found = |file: &Option<PathBuf>, from| file.clone().map(|file| Coldwave { file, from });
    found(&places.app, ColdwaveFrom::App)
        .or_else(|| found(&places.dev, ColdwaveFrom::Dev))
        .or_else(|| {
            let on_path = places.path.iter().flat_map(std::env::split_paths).find_map(|dir| frost_in(&dir));
            found(&on_path, ColdwaveFrom::Path)
        })
        .ok_or_else(|| {
            IdeError::not_found(
                "The engine was not found: none is set in Settings, none came with this app, and none is on PATH",
            )
        })
}

/// What `frost --version` says after the name, such as `0.0.1 r59 (commit …, source …)`.
/// The one reader of it: asked once for a file as it is (its size and time of change),
/// and `None` when the file does not answer.
pub fn frost_version(frost: &Path) -> Option<String> {
    frost_version_within(frost, std::time::Duration::from_secs(3))
}

/// [`frost_version`], waiting `limit` for the answer. An answer the engine gave is kept; one it
/// did not finish within `limit` is not, and the engine is asked again next time: the system
/// looks a program over before its first run, which for an engine just downloaded with the app
/// can take longer than the limit once and never again.
fn frost_version_within(frost: &Path, limit: std::time::Duration) -> Option<String> {
    type Asked = std::collections::HashMap<(PathBuf, u64, Option<std::time::SystemTime>), Option<String>>;
    static ASKED: std::sync::Mutex<Option<Asked>> = std::sync::Mutex::new(None);
    let meta = std::fs::metadata(frost).ok()?;
    let key = (frost.to_owned(), meta.len(), meta.modified().ok());
    if let Some(known) = ASKED.lock().ok()?.get_or_insert_with(Asked::new).get(&key) {
        return known.clone();
    }
    let said = said_version(frost, limit)?;
    ASKED.lock().ok()?.get_or_insert_with(Asked::new).insert(key, said.clone());
    said
}

/// Runs `frost --version` and reads its first line: `Some` of what it said (`None` in it when the
/// file does not run or says no version), or `None` when it had not ended within `limit`. The
/// setting can name any program, so one that has not ended by then is stopped.
fn said_version(frost: &Path, limit: std::time::Duration) -> Option<Option<String>> {
    use std::io::Read;
    let Ok(mut child) = spawn_written(
        std::process::Command::new(frost)
            .arg("--version")
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null()),
    ) else {
        return Some(None);
    };
    let started = std::time::Instant::now();
    let ended = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if started.elapsed() < limit => std::thread::sleep(std::time::Duration::from_millis(10)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Err(_) => break false,
        }
    };
    let mut text = String::new();
    let read = child.stdout.take().is_some_and(|mut out| out.read_to_string(&mut text).is_ok());
    let line = text.lines().next().unwrap_or("").trim();
    let line = match line.strip_prefix("frost") {
        Some(rest) if rest.is_empty() || rest.starts_with(char::is_whitespace) => rest.trim(),
        _ => line,
    };
    Some((ended && read && !line.is_empty()).then(|| line.to_owned()))
}

/// Starts `command`, again a few times while the system says its program is busy being written
/// (ETXTBSY, 26 on macOS and Linux). A program written a moment ago can be: while one thread
/// writes it, another thread's fork takes a copy of the open file into a child that holds it
/// until that child runs its own program. Under load that lasts long enough to refuse a start,
/// and a refused start would be no version at all, kept for that file.
fn spawn_written(command: &mut std::process::Command) -> std::io::Result<std::process::Child> {
    let mut tries = 0;
    loop {
        match command.spawn() {
            Err(e) if e.raw_os_error() == Some(26) && tries < 20 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            started => return started,
        }
    }
}

/// The name agents see the engine's MCP server under.
pub const MCP_SERVER_NAME: &str = "coldwave";

/// The engine's MCP server for the game in `root`. While the game is on screen and its
/// engine can be joined, the server joins that game (`frost mcp --join`), so the person and the
/// agent play one game; an engine that can be joined but has no game on screen offers none,
/// since its own game would not be the person's. An engine from before joining starts its own
/// game, `frost mcp GAME.toml`, as it always did. `None` when `root` is not a game or `frost`
/// cannot be found.
pub fn mcp_server(root: &Path, configured: Option<&str>, places: &ColdwavePlaces) -> Option<AgentMcpServer> {
    let project = project_file(root)?;
    let frost = find_frost(configured, places).ok()?.file;
    let args = match crate::join::joinable(&project) {
        Some(join) => crate::join_link::mcp_join_args_kept(&project, &join),
        None if crate::join::can_join(&frost) => return None,
        None => vec!["mcp".into(), project.to_string_lossy().into_owned()],
    };
    Some(AgentMcpServer { command: Some(frost.to_string_lossy().into_owned()), args, ..AgentMcpServer::default() })
}

/// The templates of an engine from before `frost new --list`, which has no way to say them:
/// what such an engine's `frost new` takes.
const TEMPLATES_BEFORE_LIST: &[&str] = &["arena", "ballast", "blank", "breaker", "platformer", "pong", "shooter"];

/// The templates this engine makes a game from, as it lists them (`frost new --list`): each one's
/// name and its line about it. An engine from before the list is taken to have the seven it
/// had then, with no line about them.
pub fn templates(frost: &Path) -> IdeResult<Vec<EngineTemplate>> {
    let mut command = std::process::Command::new(frost);
    crate::children::limit_env(&mut command).args(["new", "--list"]).stdin(std::process::Stdio::null());
    let said = command
        .output()
        .map_err(|e| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display())))?;
    if said.status.success() {
        return Ok(listed(&String::from_utf8_lossy(&said.stdout)));
    }
    let refused = String::from_utf8_lossy(&said.stderr);
    // An engine that does not know `--list` refuses it as an option it does not have.
    if refused.contains("E0501") {
        return Ok(TEMPLATES_BEFORE_LIST
            .iter()
            .map(|&name| EngineTemplate { name: name.to_owned(), about: None })
            .collect());
    }
    let line = refused.lines().next().unwrap_or("The engine lists no templates").trim_start_matches("frost new: ");
    Err(IdeError::new(ide_core::error::ErrorKind::NotFound, line.to_owned()))
}

/// The lines of `frost new --list`: `NAME<TAB>ABOUT`, one a template.
fn listed(text: &str) -> Vec<EngineTemplate> {
    text.lines()
        .filter_map(|line| {
            let (name, about) = line.split_once('\t').unwrap_or((line, ""));
            let name = name.trim();
            (!name.is_empty()).then(|| EngineTemplate {
                name: name.to_owned(),
                about: Some(about.trim()).filter(|about| !about.is_empty()).map(str::to_owned),
            })
        })
        .collect()
}

/// Has the engine make a game from `template` in `dir`, which must be empty or not there
/// yet: nothing is ever written over. The engine copies its own template (`frost new`).
pub fn create_project(frost: &Path, template: &str, dir: &Path) -> IdeResult<EngineNewGame> {
    if dir.exists() {
        let full = std::fs::read_dir(dir)?.next().is_some();
        if full {
            return Err(IdeError::new(
                ide_core::error::ErrorKind::AlreadyExists,
                format!("{} already has files in it; choose an empty folder", dir.display()),
            ));
        }
        // The engine writes only a folder that is not there: an empty one is made again by it.
        std::fs::remove_dir(dir)?;
    }
    let mut command = std::process::Command::new(frost);
    crate::children::limit_env(&mut command)
        .arg("new")
        .arg(dir)
        .args(["--template", template])
        .stdin(std::process::Stdio::null());
    let made = command
        .output()
        .map_err(|e| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display())))?;
    if !made.status.success() {
        let said = String::from_utf8_lossy(&made.stderr);
        let said = said.trim().trim_start_matches("frost new: ");
        return Err(IdeError::new(
            ide_core::error::ErrorKind::Protocol,
            said.lines().next().unwrap_or("The engine made no game").to_owned(),
        ));
    }
    let project = dir.join("game.toml");
    let table: toml::Table = toml::from_str(&std::fs::read_to_string(&project)?).map_err(|e| {
        IdeError::new(ide_core::error::ErrorKind::Protocol, format!("The new game's project file does not read: {e}"))
    })?;
    let script = table.get("scripts").and_then(|s| s.as_array()).and_then(|s| s.first()).and_then(|s| s.as_str());
    // The folder as the window opens it, resolved as `Host::open_project` resolves a project: a game
    // made under a linked folder (`~/Games` kept on another disk) is then the game the start screen
    // trusts and asks to play, not a second name of it that matches nothing.
    let folder = dunce::canonicalize(dir).unwrap_or_else(|_| dir.to_owned());
    Ok(EngineNewGame {
        folder: folder.to_string_lossy().into_owned(),
        scene: table.get("scene").and_then(|s| s.as_str()).map(str::to_owned),
        script: script.map(str::to_owned),
    })
}

#[cfg(test)]
mod tests {
    /// A `game.toml` that is not valid TOML is a game that cannot be read, never "no game":
    /// its name, the line the reader stopped at, and the reader's words.
    #[test]
    fn a_project_file_that_is_not_toml_is_said_with_its_line() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(super::broken_project(dir.path()), None);
        std::fs::write(dir.path().join("notes.toml"), "a = = 1\n").unwrap();
        assert_eq!(super::broken_project(dir.path()), None, "a file that names no scene is not a project file");
        std::fs::write(dir.path().join("game.toml"), "scene = \"room1.toml\"\nspace = = \"2d\"\n").unwrap();
        let broken = super::broken_project(dir.path()).unwrap();
        assert_eq!((broken.file.as_str(), broken.line), ("game.toml", 2));
        assert!(!broken.message.is_empty());
        std::fs::write(dir.path().join("game.toml"), "scene = \"room1.toml\"\n").unwrap();
        assert_eq!(super::broken_project(dir.path()), None, "a readable project file is the game");
    }

    use super::*;

    #[test]
    fn a_folder_lists_its_project_files_and_opens_with_the_one_chosen() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join("level.toml"), "[hero]\nTransform = {}\n").unwrap();
        // A saved test is a run of the game, not another way to open it.
        std::fs::create_dir(root.join("tests")).unwrap();
        std::fs::write(root.join("tests").join("jump.run"), "").unwrap();
        std::fs::write(root.join("jump.toml"), "scene = \"room.toml\"\n").unwrap();
        std::fs::write(root.join("game3d.toml"), "scene = \"room.toml\"\nspace = \"3d\"\n").unwrap();
        // A folder with only another project file is a game all the same.
        assert_eq!(project_file(root), Some(root.join("game3d.toml")));
        std::fs::write(
            root.join("game.toml"),
            "scene = \"room1.toml\"\nscenes = [\"room2.toml\", \"room3.toml\", \"room1.toml\"]\n",
        )
        .unwrap();
        let files = project_files(root);
        assert_eq!(
            files,
            vec![
                EngineProjectFile { file: "game.toml".into(), space: "2d".into(), scenes: 3 },
                EngineProjectFile { file: "game3d.toml".into(), space: "3d".into(), scenes: 1 },
            ]
        );
        // game.toml first, until another is chosen; the choice is kept in the folder.
        assert_eq!(project_file(root), Some(root.join("game.toml")));
        choose_project_file(root, "game3d.toml").unwrap();
        assert_eq!(project_file(root), Some(root.join("game3d.toml")));
        assert!(choose_project_file(root, "level.toml").is_err(), "a scene is not a project file");
        // A copy of the game, which keeps no note, is read with the same project file.
        let copy = tempfile::tempdir().unwrap();
        std::fs::copy(root.join("game3d.toml"), copy.path().join("game3d.toml")).unwrap();
        std::fs::copy(root.join("game.toml"), copy.path().join("game.toml")).unwrap();
        assert_eq!(project_file_like(copy.path(), root), Some(copy.path().join("game3d.toml")));
    }

    #[test]
    fn a_choice_naming_a_file_that_is_gone_opens_the_first_and_the_choice_is_no_change_to_the_game() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join("game.toml"), "scene = \"room.toml\"\n").unwrap();
        std::fs::write(root.join("game3d.toml"), "scene = \"room.toml\"\nspace = \"3d\"\n").unwrap();
        // The kept copy the editor compares changes with is taken before the choice.
        let kept = tempfile::tempdir().unwrap();
        crate::copy_game(root, kept.path()).unwrap();
        choose_project_file(root, "game3d.toml").unwrap();
        // The choice is the editor's own, in .coldwave: not a change to the game.
        assert_eq!(crate::trial_changes(root, kept.path()), Vec::new());
        assert_eq!(project_file(root), Some(root.join("game3d.toml")));
        // The chosen file is gone: the game opens with the first, game.toml, with no error.
        std::fs::remove_file(root.join("game3d.toml")).unwrap();
        assert_eq!(project_file(root), Some(root.join("game.toml")));
        // And with game.toml gone too, but another still there, with that one.
        std::fs::write(root.join("other.toml"), "scene = \"room.toml\"\n").unwrap();
        std::fs::remove_file(root.join("game.toml")).unwrap();
        assert_eq!(project_file(root), Some(root.join("other.toml")));
    }

    #[test]
    fn a_folder_with_no_project_file_names_the_folders_one_level_down_that_have_one() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert_eq!(games_below(root), Vec::<String>::new());
        let game = |folder: &str, file: &str| {
            std::fs::create_dir_all(root.join(folder)).unwrap();
            std::fs::write(root.join(folder).join(file), "scene = \"room.toml\"\n").unwrap();
        };
        // Two project files in one folder are one game; a folder of notes is none.
        game("harbor", "harbor.toml");
        game("harbor", "fxlab.toml");
        std::fs::create_dir(root.join("notes")).unwrap();
        std::fs::write(root.join("notes/tuning.toml"), "speed = 3\n").unwrap();
        // Folders nobody opens as a game are not looked in, nor anything deeper than one level.
        for skipped in [".git", ".hidden", "node_modules", "target", "build", "downloads", "Downloads"] {
            game(skipped, "game.toml");
        }
        game("deep/er", "game.toml");
        std::fs::write(root.join("readme.toml"), "speed = 3\n").unwrap();
        assert_eq!(games_below(root), vec!["harbor".to_owned()]);
        // Each with its path joined as the platform joins one (a `\` on Windows), never by hand.
        let below = crate::EngineFolderBelow::of(root);
        let harbor = root.join("harbor").to_string_lossy().into_owned();
        assert_eq!(below, vec![crate::EngineFolderBelow { name: "harbor".into(), path: harbor }]);
        assert_eq!(Path::new(&below[0].path).parent(), Some(root));
        game("arena", "game.toml");
        assert_eq!(games_below(root), vec!["arena".to_owned(), "harbor".to_owned()]);
        // A folder that is a game itself has none below: it opens as it is.
        game(".", "game.toml");
        assert_eq!(games_below(root), Vec::<String>::new());
    }

    #[test]
    fn a_project_is_a_game_toml_whose_scene_is_a_string() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(project_file(dir.path()), None);
        std::fs::write(dir.path().join("game.toml"), "[scene]\nTransform = {}\n").unwrap();
        assert_eq!(project_file(dir.path()), None, "a bare scene is not a project");
        std::fs::write(dir.path().join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
        assert_eq!(project_file(dir.path()), Some(dir.path().join("game.toml")));
        std::fs::write(dir.path().join("game.toml"), "scene = ").unwrap();
        assert_eq!(project_file(dir.path()), None, "a broken file is not a project");
    }

    fn tool(folder: &Path) -> PathBuf {
        std::fs::create_dir_all(folder).unwrap();
        let file = folder.join(frost_name());
        std::fs::write(&file, "").unwrap();
        file
    }

    #[test]
    fn the_engine_is_looked_for_in_settings_then_the_app_then_the_checkout_then_path() {
        let dir = tempfile::tempdir().unwrap();
        let set = tool(&dir.path().join("set"));
        let app = tool(&dir.path().join("app"));
        let dev = tool(&dir.path().join("dev"));
        let on_path = tool(&dir.path().join("path"));
        let path = Some(std::env::join_paths([dir.path().join("empty"), dir.path().join("path")]).unwrap());
        let all = ColdwavePlaces { app: Some(app.clone()), dev: Some(dev.clone()), path: path.clone() };
        let found =
            |configured, places: &ColdwavePlaces| find_frost(configured, places).map(|frost| (frost.file, frost.from));

        assert_eq!(found(set.to_str(), &all).unwrap(), (set.clone(), ColdwaveFrom::Settings));
        assert_eq!(found(None, &all).unwrap(), (app.clone(), ColdwaveFrom::App));
        assert_eq!(found(Some("  "), &all).unwrap(), (app, ColdwaveFrom::App), "an empty setting is no setting");
        let no_app = ColdwavePlaces { app: None, ..all.clone() };
        assert_eq!(found(None, &no_app).unwrap(), (dev, ColdwaveFrom::Dev));
        let only_path = ColdwavePlaces { app: None, dev: None, path };
        assert_eq!(found(None, &only_path).unwrap(), (on_path, ColdwaveFrom::Path));
    }

    #[test]
    fn a_wrong_setting_is_said_and_nothing_else_is_tried() {
        let dir = tempfile::tempdir().unwrap();
        let places = ColdwavePlaces { app: Some(tool(&dir.path().join("app"))), ..ColdwavePlaces::default() };
        let wrong = find_frost(Some("/no/such/frost"), &places).unwrap_err();
        assert_eq!(wrong.message, "The engine set in Settings is not there: /no/such/frost");
    }

    #[test]
    fn with_no_engine_anywhere_the_error_says_where_it_looked_and_never_the_tools_name() {
        let missing = find_frost(None, &ColdwavePlaces::default()).unwrap_err();
        assert_eq!(missing.kind, ide_core::error::ErrorKind::NotFound);
        assert!(missing.message.starts_with("The engine was not found: "), "{}", missing.message);
        for place in ["Settings", "this app", "PATH"] {
            assert!(missing.message.contains(place), "{place} is named in: {}", missing.message);
        }
        assert!(!missing.message.to_lowercase().contains("frost "), "{}", missing.message);
        assert!(!missing.message.contains('\n'), "one line");
    }

    #[test]
    fn the_engine_an_app_ships_is_its_release_folder_in_the_resources() {
        let dir = tempfile::tempdir().unwrap();
        // A macOS bundle: Contents/MacOS/<program>, Contents/Resources/engine/frost.
        let mac = dir.path().join("Coldwave.app/Contents");
        std::fs::create_dir_all(mac.join("MacOS")).unwrap();
        assert_eq!(shipped_with(&mac.join("MacOS")), None, "a bundle without an engine carries none");
        let beside = tool(&mac.join("MacOS"));
        assert_eq!(shipped_with(&mac.join("MacOS")), Some(beside));
        let in_resources = tool(&mac.join("Resources/engine"));
        std::fs::create_dir_all(mac.join("Resources/engine/players")).unwrap();
        assert_eq!(shipped_with(&mac.join("MacOS")), Some(in_resources), "the whole folder is preferred");
        // The other systems: an `engine` folder beside the program.
        let other = dir.path().join("coldwave");
        std::fs::create_dir_all(&other).unwrap();
        let folder = tool(&other.join("engine"));
        assert_eq!(shipped_with(&other), Some(folder));
        // The tests run from a build folder, which holds no engine.
        assert_eq!(bundled_frost(), None);
    }

    #[cfg(unix)]
    #[test]
    fn the_version_is_what_the_tool_says_after_its_name_and_a_silent_file_has_none() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let frost = dir.path().join("frost");
        std::fs::write(&frost, "#!/bin/sh\necho 'frost 0.0.1 r59 (commit abc, source def)'\n").unwrap();
        std::fs::set_permissions(&frost, std::fs::Permissions::from_mode(0o755)).unwrap();
        // Read with the test's own limit, not the three seconds a person waits: the system looks a
        // program written a moment ago over before its first run, on a busy machine for seconds.
        let patient = std::time::Duration::from_secs(600);
        assert_eq!(said_version(&frost, patient).flatten().as_deref(), Some("0.0.1 r59 (commit abc, source def)"));
        let silent = dir.path().join("silent");
        std::fs::write(&silent, "").unwrap();
        assert_eq!(frost_version(&silent), None);
        assert_eq!(frost_version(&dir.path().join("absent")), None);
        // A program that says only its name, and one that never ends (the setting can name any).
        let bare = dir.path().join("bare");
        std::fs::write(&bare, "#!/bin/sh\necho 'frost '\n").unwrap();
        std::fs::set_permissions(&bare, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(said_version(&bare, patient), Some(None));
        let endless = dir.path().join("endless");
        std::fs::write(&endless, "#!/bin/sh\nexec /bin/sleep 30\n").unwrap();
        std::fs::set_permissions(&endless, std::fs::Permissions::from_mode(0o755)).unwrap();
        let started = std::time::Instant::now();
        assert_eq!(said_version(&endless, std::time::Duration::from_millis(200)), None);
        assert!(started.elapsed() < std::time::Duration::from_secs(5), "it is not waited for");
    }

    #[cfg(unix)]
    #[test]
    fn a_game_made_under_a_linked_folder_is_answered_by_the_path_it_opens_at() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        // `frost new DIR --template T`, as the engine makes a game: the folder and its project file.
        let frost = dir.path().join("frost");
        std::fs::write(&frost, "#!/bin/sh\nmkdir -p \"$2\"\nprintf 'scene = \"a.toml\"\\n' > \"$2/game.toml\"\n")
            .unwrap();
        std::fs::set_permissions(&frost, std::fs::Permissions::from_mode(0o755)).unwrap();
        let disk = dir.path().join("disk");
        std::fs::create_dir(&disk).unwrap();
        let linked = dir.path().join("Games");
        std::os::unix::fs::symlink(&disk, &linked).unwrap();
        let made = create_project(&frost, "pong", &linked.join("pong")).unwrap();
        assert_eq!(made.folder, dunce::canonicalize(disk.join("pong")).unwrap().to_string_lossy());
        assert_eq!(made.scene.as_deref(), Some("a.toml"));
    }

    #[cfg(unix)]
    #[test]
    fn an_engine_slow_to_answer_once_is_asked_again_and_its_answer_kept() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        // Slow until the test lets it answer, as the system's first look at a program just
        // downloaded makes it once. Held by a file, not a sleep against the limit: under load the
        // first ask could be stopped before the program wrote a line, and the next ask then waited
        // its sleep out (a gate's run: one line written, in 30 s).
        let answers = dir.path().join("answers");
        let asked = dir.path().join("asked");
        let frost = dir.path().join("frost");
        let script = format!(
            "#!/bin/sh\necho once >> '{asked}'\nuntil [ -e '{answers}' ]; do /bin/sleep 0.01; done\necho 'frost 0.0.1 r9'\n",
            asked = asked.display(),
            answers = answers.display()
        );
        std::fs::write(&frost, script).unwrap();
        std::fs::set_permissions(&frost, std::fs::Permissions::from_mode(0o755)).unwrap();
        let lines = || std::fs::read_to_string(&asked).map_or(0, |text| text.lines().count());
        let patient = std::time::Duration::from_secs(600);
        assert_eq!(frost_version_within(&frost, std::time::Duration::from_millis(300)), None);
        std::fs::write(&answers, "").unwrap();
        // Not kept: asked again, and answered.
        let before = lines();
        assert_eq!(frost_version_within(&frost, patient).as_deref(), Some("0.0.1 r9"));
        assert_eq!(lines(), before + 1, "the engine is asked again after a time it did not answer in");
        // Kept: not asked a third time.
        assert_eq!(frost_version_within(&frost, patient).as_deref(), Some("0.0.1 r9"));
        assert_eq!(lines(), before + 1, "an answer is kept");
    }

    #[test]
    fn a_game_gets_the_engine_mcp_server_and_another_folder_does_not() {
        let dir = tempfile::tempdir().unwrap();
        let frost = dir.path().join("frost-tool");
        std::fs::write(&frost, "").unwrap();
        let configured = frost.to_str().unwrap();
        assert_eq!(mcp_server(dir.path(), Some(configured), &ColdwavePlaces::default()), None, "not a game");
        std::fs::write(dir.path().join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
        let server = mcp_server(dir.path(), Some(configured), &ColdwavePlaces::default()).unwrap();
        assert_eq!(server.transport, ide_core::settings::McpTransport::Stdio);
        assert_eq!(server.command.as_deref(), Some(configured));
        assert_eq!(server.args, ["mcp", dir.path().join("game.toml").to_str().unwrap()]);
        assert!(server.env.is_empty() && server.url.is_none() && server.agents.is_empty());
        assert_eq!(mcp_server(dir.path(), None, &ColdwavePlaces::default()), None, "no engine tool");
    }

    #[test]
    fn the_engines_list_is_a_name_and_a_line_about_it_each() {
        let said = "arena\tVigil: waves of moths.\nblank\t\n\npong\tTwo paddles.\n";
        let names: Vec<_> = listed(said).into_iter().map(|t| (t.name, t.about)).collect();
        assert_eq!(
            names,
            [
                ("arena".to_owned(), Some("Vigil: waves of moths.".to_owned())),
                ("blank".to_owned(), None),
                ("pong".to_owned(), Some("Two paddles.".to_owned())),
            ]
        );
    }

    #[test]
    fn a_new_game_is_never_written_into_a_folder_with_files() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("notes.txt"), "mine").unwrap();
        let refused = create_project(Path::new("/no/such/frost"), "pong", dir.path()).unwrap_err();
        assert_eq!(refused.kind, ide_core::error::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read_to_string(dir.path().join("notes.txt")).unwrap(), "mine");
        // An empty folder is fine: it is the engine that is missing here.
        let empty = dir.path().join("game");
        std::fs::create_dir(&empty).unwrap();
        let missing = create_project(Path::new("/no/such/frost"), "pong", &empty).unwrap_err();
        assert!(missing.message.starts_with("Cannot start the engine tool"), "{}", missing.message);
    }
    /// A file is parsed whole to see whether it is a game only when a line of it may set the
    /// key: a scene's things never do, so a large scene is not parsed each time the folder is asked.
    #[test]
    fn a_file_is_parsed_whole_only_when_a_line_may_set_the_key() {
        use super::may_set;
        assert!(may_set("scene = \"a.toml\"\n", "scene"));
        assert!(may_set("  \"scene\" = \"a.toml\"\n", "scene"));
        assert!(may_set("[replay]\nsteps = 1\n", "replay"));
        assert!(may_set("replay.steps = 1\n", "replay"));
        assert!(!may_set("[hero]\nTransform = { x = 1 }\n[camera]\nCamera = {}\n", "scene"));
        // A project file that sets `scene` quoted is a game still; its scene is not one.
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("game.toml"), "\"scene\" = \"level.toml\"\n").unwrap();
        let things: String = (0..2000).map(|i| format!("[th_{i}]\nTransform = {{ x = {i} }}\n\n")).collect();
        std::fs::write(dir.path().join("level.toml"), things).unwrap();
        let found: Vec<String> = super::project_files(dir.path()).into_iter().map(|f| f.file).collect();
        assert_eq!(found, ["game.toml"]);
    }
}
