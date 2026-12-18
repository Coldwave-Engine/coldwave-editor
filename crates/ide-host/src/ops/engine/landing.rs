//! The landing's side of the engine door: the moment a game was left (kept at close, come back
//! to by Continue), what the shelf says of each game, and the pictures the landing scrubs
//! through: a session's tape, a template's recorded run.
use super::{find_frost, with};
use crate::Host;
use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::{
    EngineFrame, EngineMadeCheck, EngineMomentNotes, EnginePlayTemplate, EngineRunStrip, EngineShelfGame,
    EngineStripPicture, EngineTemplateLook, Session,
};
use std::path::{Path, PathBuf};

/// Where the moment a game in `folder` was left is kept, in the app's data folder.
fn moment_file(data_dir: &Path, folder: &Path) -> PathBuf {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    folder.components().as_path().hash(&mut hasher);
    data_dir.join("engine-moments").join(format!("{:016x}.json", hasher.finish()))
}

/// Keeps the moment the window's game stands at, so it can be come back to: its step and
/// checksum, and what was played to get there (`input.history`).
#[command(trust = always)]
pub async fn engine_keep_moment(host: &Host, window: &str, notes: EngineMomentNotes) -> IdeResult<()> {
    let data = host.data_dir.clone();
    with(host, window, move |session| {
        let now =
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        let kept = session.moment(now, notes)?;
        let folder = session.project.parent().unwrap_or(Path::new("")).to_path_buf();
        kept.write(&moment_file(&data, &folder))
    })
    .await
}

/// The project files of the game in `folder` by name (`ide_engine::project_files`, the one
/// answer to what a game's folder holds), the one it opens with first.
fn projects_of(folder: &Path) -> Vec<String> {
    let open =
        ide_engine::project_file(folder).and_then(|file| file.file_name().map(|n| n.to_string_lossy().into_owned()));
    let mut names: Vec<String> = ide_engine::project_files(folder).into_iter().map(|file| file.file).collect();
    names.sort_by_key(|name| Some(name) != open.as_ref());
    names
}

/// What the start screen shows of each game in `paths` (folders) besides its picture: the
/// moment it was left, when one is kept, and how long the run its project file records is.
#[command(trust = always)]
pub async fn engine_shelf(host: &Host, paths: Vec<String>) -> IdeResult<Vec<EngineShelfGame>> {
    let data = host.data_dir.clone();
    host.blocking(move || {
        Ok(paths
            .iter()
            .map(|path| {
                let folder = Path::new(path);
                EngineShelfGame {
                    moment: ide_engine::KeptMoment::read(&moment_file(&data, folder)).map(|kept| kept.shown()),
                    run_steps: ide_engine::project_file(folder)
                        .and_then(|project| ide_engine::recorded_run(&project))
                        .map(|(steps, _)| steps),
                    projects: projects_of(folder),
                }
            })
            .collect())
    })
    .await
}

/// Puts the window's game back at the moment it was left: what was played then is played
/// again from its start. The picture there, or none when the game did not come to the same
/// world (its files changed since), and then it stands at its start.
#[command(trust = always)]
pub async fn engine_come_back(host: &Host, window: &str, step: Option<u32>) -> IdeResult<Option<EngineFrame>> {
    let data = host.data_dir.clone();
    with(host, window, move |session| {
        let folder = session.project.parent().unwrap_or(Path::new("")).to_path_buf();
        let kept = ide_engine::KeptMoment::read(&moment_file(&data, &folder))
            .ok_or_else(|| IdeError::not_found("No moment of this game is kept"))?;
        // A moment before the kept one is the same run only when the whole tape was found to
        // come to the world that was left: the landing drew its pictures only then.
        let strip = strip_dir(&data, &folder, &kept);
        let sure = step.is_some()
            && !strip.join("changed").exists()
            && ide_engine::strip_in(&strip).is_ok_and(|drawn| !drawn.is_empty());
        session.come_back(&kept, step, sure)
    })
    .await
}

/// Where the pictures of a kept moment's tape are kept: by the game's folder and the moment.
fn strip_dir(data_dir: &Path, folder: &Path, kept: &ide_engine::KeptMoment) -> PathBuf {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    (folder.components().as_path(), &kept.checksum, kept.step, kept.kept_at_ms).hash(&mut hasher);
    data_dir.join("engine-strips").join(format!("{:016x}", hasher.finish()))
}

/// The newest file of a game's folder written after `since` (ms), by name, with when.
fn written_since(folder: &Path, since: u64) -> Option<(String, u64)> {
    fn walk(dir: &Path, since: u64, best: &mut Option<(String, u64)>, root: &Path) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || name == "saves" || name == "stills" {
                continue;
            }
            let path = entry.path();
            if path.is_dir() {
                walk(&path, since, best, root);
                continue;
            }
            let Ok(at) = entry.metadata().and_then(|m| m.modified()) else { continue };
            let at = at.duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
            if at > since && best.as_ref().is_none_or(|(_, b)| at > *b) {
                let shown = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                *best = Some((shown, at));
            }
        }
    }
    let mut best = None;
    walk(folder, since, &mut best, folder);
    best
}

/// What Continue would replay of the game in the folder `path`, as pictures: the session's tape
/// kept with the moment it was left, played by the engine with no window from the game's start
/// to that moment, [`ide_engine::STRIP_PICTURES`] pictures spread over it, as `data:` URLs.
/// When that tape no longer comes to the world that was left (the game's files changed since),
/// there are no pictures and it says so, with the newest file written since. Kept in the app's
/// data folder by the moment, so it is drawn once. Nothing for a game with no moment kept, or a
/// folder that is not trusted (its scripts run to draw it).
#[command(trust = always)]
pub async fn engine_run_strip(host: &Host, frost_path: Option<String>, path: String) -> IdeResult<EngineRunStrip> {
    use base64::Engine as _;
    let root = PathBuf::from(path);
    let none = EngineRunStrip { pictures: Vec::new(), changed: false, changed_file: None, changed_at_ms: None };
    if !host.trust.trusted(&root).unwrap_or(false) {
        return Ok(none);
    }
    let data = host.data_dir.clone();
    host.blocking(move || {
        let Some(project) = ide_engine::project_file(&root) else { return Ok(none) };
        let Some(kept) = ide_engine::KeptMoment::read(&moment_file(&data, &root)) else { return Ok(none) };
        if kept.step == 0 {
            return Ok(none);
        }
        let dir = strip_dir(&data, &root, &kept);
        let changed_mark = dir.join("changed");
        let mut pictures = ide_engine::strip_in(&dir).unwrap_or_default();
        let mut changed = changed_mark.exists();
        if pictures.is_empty() && !changed {
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir)?;
            let tape = dir.join("tape.toml");
            std::fs::write(&tape, &kept.recording)?;
            let (drawn, came_to) =
                ide_engine::draw_run(&find_frost(frost_path.as_deref())?, &project, &dir, kept.step, Some(&tape))?;
            if came_to.as_deref() != Some(kept.checksum.as_str()) {
                for (_, file) in drawn {
                    let _ = std::fs::remove_file(file);
                }
                std::fs::write(&changed_mark, "")?;
                changed = true;
            } else {
                pictures = drawn;
            }
        }
        if changed {
            let since = written_since(&root, kept.kept_at_ms);
            return Ok(EngineRunStrip {
                pictures: Vec::new(),
                changed: true,
                changed_file: since.as_ref().map(|(name, _)| name.clone()),
                changed_at_ms: since.map(|(_, at)| at),
            });
        }
        let pictures = pictures
            .into_iter()
            .map(|(step, file)| {
                let bytes = std::fs::read(file)?;
                Ok(EngineStripPicture {
                    step,
                    url: format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)),
                })
            })
            .collect::<IdeResult<Vec<_>>>()?;
        Ok(EngineRunStrip { pictures, changed: false, changed_file: None, changed_at_ms: None })
    })
    .await
}

/// How a game made from `template` looks, as `data:` URLs: its first picture, and pictures of
/// the run it records, when it records one. The app's own engine has them drawn beside it when
/// the app is built (`ide_engine::shipped_look`), so the start screen shows them at once; for
/// another engine the engine makes the game in a folder of the editor's own and runs it with
/// no window, and they are kept in the app's data folder by the engine's version and the
/// template, so each is drawn once per engine.
#[command(trust = always)]
pub async fn engine_template_look(
    host: &Host,
    frost_path: Option<String>,
    template: String,
) -> IdeResult<EngineTemplateLook> {
    use base64::Engine as _;
    use std::hash::{Hash, Hasher};
    // A template's name is one word of the engine's (it names a folder here); the engine
    // says whether it has it.
    if template.is_empty() || !template.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err(IdeError::not_found(format!("No game template is named {template}")));
    }
    let looks = host.data_dir.join("engine-template");
    host.blocking(move || {
        let frost = find_frost(frost_path.as_deref())?;
        let version = ide_engine::frost_version(&frost);
        // The app's own engine has each template's look drawn already, beside it.
        let kept = match ide_engine::shipped_look(&frost, version.as_deref(), &template) {
            Some(shipped) => shipped,
            None => {
                let mut hasher = std::collections::hash_map::DefaultHasher::new();
                (&version, &frost, &template).hash(&mut hasher);
                looks.join(format!("{template}-{:016x}", hasher.finish()))
            }
        };
        let (first, strip) = (kept.join("first.png"), kept.join("strip"));
        if !first.is_file() {
            ide_engine::draw_template_look(&frost, &template, &kept)?;
        }
        let url = |bytes: Vec<u8>| {
            format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
        };
        let strip = ide_engine::strip_in(&strip)
            .unwrap_or_default()
            .into_iter()
            .map(|(step, file)| Ok(EngineStripPicture { step, url: url(std::fs::read(file)?) }))
            .collect::<IdeResult<Vec<_>>>()?;
        let run_steps = std::fs::read_to_string(kept.join("run")).ok().and_then(|steps| steps.trim().parse().ok());
        Ok(EngineTemplateLook { picture: url(std::fs::read(&first)?), strip, run_steps })
    })
    .await
}

/// One copy of a finished game is made at a time: the landing can ask twice close together
/// (left and shown again), both copies go to one folder, and the engine refuses a folder that
/// is there (E0514) or whose first commit another is writing (E0523).
static MAKING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Plays a finished game on the landing before anything is made: the engine makes a copy of
/// `template` in a folder of the editor's own and serves it for the window, as it serves a
/// game that is open (the window's game is then this one: `engine_step`, `engine_set_input`,
/// `engine_capture` and `engine_keys` reach it). Opening a game, or another of these, stops it.
/// What the engine says of it, with how many pictures its folder holds.
#[command(trust = always)]
pub async fn engine_play_template(
    host: &Host,
    window: &str,
    frost_path: Option<String>,
    template: String,
) -> IdeResult<EnginePlayTemplate> {
    if template.is_empty() || !template.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err(IdeError::not_found(format!("No game template is named {template}")));
    }
    host.engine.attach(&host.data_dir);
    let owner = host.owner_window(window).to_owned();
    host.engine.stop(&owner);
    let folder = host.data_dir.join("engine-play").join(&owner).join(&template);
    let (session, played) = host
        .blocking(move || {
            let frost = find_frost(frost_path.as_deref())?;
            let _one = MAKING.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            let _ = std::fs::remove_dir_all(&folder);
            if let Some(parent) = folder.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let started = std::time::Instant::now();
            let made = ide_engine::create_project(&frost, &template, &folder)?;
            let made_ms = started.elapsed().as_secs_f64() * 1000.0;
            let project = Path::new(&made.folder).join("game.toml");
            let session = Session::start(&frost, &project)?;
            let info = session.info()?;
            let pictures = count_files(&folder, &["png", "jpg", "jpeg", "gif", "webp", "aseprite"]);
            let run_steps = ide_engine::recorded_run(&project).map(|(steps, _)| steps);
            let game = session.project.to_string_lossy().into_owned();
            Ok((session, EnginePlayTemplate { info, pictures, run_steps, made_ms, game }))
        })
        .await?;
    // A game opened in this window while the copy was made comes first.
    if host.project(window).is_ok() {
        return Err(IdeError::unavailable("A game is open in this window"));
    }
    host.engine.insert(&owner, session);
    Ok(played)
}

/// What making a game from a template does after copying it, played against the copy the
/// window plays (`engine_play_template`): `frost check`, and `frost test` when it records a run.
/// Nothing is written. How long they took, so the landing can say what Make it will take.
#[command(trust = always)]
pub async fn engine_play_template_test(
    host: &Host,
    window: &str,
    frost_path: Option<String>,
    template: String,
) -> IdeResult<EngineMadeCheck> {
    if template.is_empty() || !template.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err(IdeError::not_found(format!("No game template is named {template}")));
    }
    let folder = host.data_dir.join("engine-play").join(host.owner_window(window)).join(&template);
    host.blocking(move || {
        let project = ide_engine::project_file(&folder)
            .ok_or_else(|| IdeError::not_found(format!("{template} is not playing here")))?;
        check_made(&find_frost(frost_path.as_deref())?, &project)
    })
    .await
}

/// Checks a game just made from a template in `path`, as Make it does before the game opens:
/// `frost check`, and `frost test` when it records a run. Only a folder the editor trusts (it
/// trusts what it made).
#[command(trust = always)]
pub async fn engine_check_made(host: &Host, frost_path: Option<String>, path: String) -> IdeResult<EngineMadeCheck> {
    let root = PathBuf::from(path);
    if !host.trust.trusted(&root).unwrap_or(false) {
        return Err(IdeError::unavailable("This folder is not trusted: its scripts are not run"));
    }
    host.blocking(move || {
        let project = ide_engine::project_file(&root)
            .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))?;
        check_made(&find_frost(frost_path.as_deref())?, &project)
    })
    .await
}

fn check_made(frost: &Path, project: &Path) -> IdeResult<EngineMadeCheck> {
    let started = std::time::Instant::now();
    let check = ide_engine::check_files(frost, project)?;
    let test = match ide_engine::recorded_run(project) {
        Some(_) => Some(ide_engine::test_files(frost, project, false)?),
        None => None,
    };
    Ok(EngineMadeCheck { errors: check.errors, test, ms: started.elapsed().as_secs_f64() * 1000.0 })
}

/// How many files under `dir` end in one of `kinds`, not counting the editor's own folders.
fn count_files(dir: &Path, kinds: &[&str]) -> u32 {
    let mut count = 0;
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        if path.is_dir() {
            count += count_files(&path, kinds);
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| kinds.contains(&e.to_ascii_lowercase().as_str()))
        {
            count += 1;
        }
    }
    count
}

/// The coding agents set up on this computer, as a game's window lists them (`agent_providers`),
/// asked with no game open: the landing says which agent a described game goes to, and never
/// that none is set up while one works inside the games (#8 of the walk). Read from the
/// editor's own folder, as a window of no project; nothing is started.
#[command(trust = always)]
pub async fn engine_agents_installed(host: &Host) -> IdeResult<Vec<ide_agent::AgentProvider>> {
    let here = host.data_dir.join("engine-play");
    let paths = ide_agent::AgentPaths {
        project_root: here.clone(),
        store_dir: host.data_dir.join("agents").join("landing"),
        worktrees_dir: here.join("worktrees"),
        models_file: host.data_dir.join("agents").join("models.json"),
        catalogs: host.agent_catalogs.clone(),
        custom_agents_dir: Some(host.config_dir.join("agents")),
        home_dir: dirs::home_dir(),
        env_secrets: None,
    };
    let runtime = host.runtime.clone();
    host.blocking(move || {
        let agents = ide_agent::AgentManager::new(paths, runtime);
        Ok(agents.providers().into_iter().filter(|agent| agent.installed).collect())
    })
    .await
}

ide_command::domain!(
    engine_landing: engine_agents_installed,
    engine_keep_moment,
    engine_shelf,
    engine_come_back,
    engine_run_strip,
    engine_template_look,
    engine_play_template,
    engine_play_template_test,
    engine_check_made
);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use std::path::{Path, PathBuf};

    /// The landing left and shown again asks for the same finished game twice at once: both are
    /// made, one after the other, and neither finds the other's folder in its way.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_finished_game_asked_for_twice_at_once_plays() {
        let Some(frost) = std::env::var("FROST_BIN").ok().filter(|f| Path::new(f).is_file()) else {
            eprintln!("SKIPPED: no `frost` tool named (set FROST_BIN)");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let (host, _, _) = open(tmp.path());
        host.close_project("main");
        let play = || super::engine_play_template(&host, "main", Some(frost.clone()), "pong".into());
        let (a, b, c) = tokio::join!(play(), play(), play());
        for played in [a, b, c] {
            assert_eq!(played.unwrap().info.step, 0);
        }
    }

    /// The walk's path, against the real engine (`FROST_BIN`, or a `frost` where the editor looks):
    /// a game played and its window closed; the landing shows the moment it was left and the
    /// session's pictures; Enter opens it again and it comes back to that moment, and a moment
    /// pressed on those pictures comes back too.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_closed_window_opens_again_where_it_was_left() {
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
        ide_engine::create_project(&frost, "pong", &root).unwrap();
        let frost = Some(frost.to_string_lossy().into_owned());
        set_frost(&host, frost.as_deref().unwrap());

        super::super::engine_start(&host, "main", frost.clone()).await.unwrap();
        super::super::engine_set_input(&host, "main", 0, "move".into(), 1.0).await.unwrap();
        super::super::engine_step(&host, "main", 40).await.unwrap();
        super::super::engine_set_input(&host, "main", 0, "move".into(), 0.0).await.unwrap();
        super::super::engine_step(&host, "main", 77).await.unwrap();
        let left = super::super::engine_info(&host, "main").await.unwrap();
        super::engine_keep_moment(&host, "main", Default::default()).await.unwrap();
        host.close_project("main");

        // The landing: the moment it was left, and the session up to it in pictures.
        let path = root.to_string_lossy().into_owned();
        let shelf = super::engine_shelf(&host, vec![path.clone()]).await.unwrap();
        assert_eq!(shelf[0].moment.as_ref().map(|m| m.step), Some(117));
        let strip = super::engine_run_strip(&host, frost.clone(), path.clone()).await.unwrap();
        assert!(!strip.changed);
        assert!(strip.pictures.len() >= 20, "{}", strip.pictures.len());
        assert!(strip.pictures.iter().all(|p| p.step <= 117));

        // Enter: the game opens again, runs, and comes back where it was left.
        host.open_project("main", &root).unwrap();
        super::super::engine_start(&host, "main", frost.clone()).await.unwrap();
        let frame = super::engine_come_back(&host, "main", None).await.unwrap().expect("it comes back");
        assert_eq!(frame.step, 117);
        assert_eq!(super::super::engine_info(&host, "main").await.unwrap().checksum, left.checksum);

        // A moment of that session pressed on the landing.
        let at = strip.pictures[5].step;
        let frame = super::engine_come_back(&host, "main", Some(at)).await.unwrap().expect("it comes back there");
        assert_eq!(frame.step, at);
        host.close_project("main");
    }

    /// A finished game plays on the landing before anything is made, against the real engine:
    /// it is the window's game until a game is opened there, and nothing is written where the
    /// person's games are.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_finished_game_plays_on_the_landing_before_anything_is_made() {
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
        let frost = Some(frost.to_string_lossy().into_owned());
        host.close_project("main");

        let played = super::engine_play_template(&host, "main", frost.clone(), "shooter".into()).await.unwrap();
        assert!(!played.info.scripts.is_empty(), "{:?}", played.info.scripts);
        assert!(played.pictures > 0);
        assert!(played.run_steps.is_some_and(|steps| steps > 0));
        let keys = super::super::engine_keys(&host, "main").await.unwrap();
        assert!(!keys.keys.is_empty());
        let action = played.info.actions[0].clone();
        super::super::engine_set_input(&host, "main", 0, action, 1.0).await.unwrap();
        super::super::engine_step(&host, "main", 30).await.unwrap();
        let frame = super::super::engine_capture(&host, "main", None).await.unwrap();
        assert_eq!(frame.step, 30);
        let checked = super::engine_play_template_test(&host, "main", frost.clone(), "shooter".into()).await.unwrap();
        assert_eq!(checked.errors, 0);
        let test = checked.test.expect("shooter records a run");
        assert!(test.passed, "{}", test.said);
        assert!(played.made_ms > 0.0 && checked.ms > 0.0);
        assert!(std::fs::read_dir(&root).unwrap().next().is_none(), "nothing is made in the games folder");

        // A game opened in the window takes its place.
        host.open_project("main", &root).unwrap();
        ide_engine::create_project(frost.as_deref().map(Path::new).unwrap(), "pong", &root).unwrap();
        set_frost(&host, frost.as_deref().unwrap());
        super::super::engine_start(&host, "main", frost.clone()).await.unwrap();
        assert_eq!(super::super::engine_info(&host, "main").await.unwrap().step, 0);
        host.close_project("main");
    }

    /// "Make it and play" on a fresh folder, as the button does it, against the real engine:
    /// make (`frost new`), trust, check and test, open the folder, read its status, start, play.
    /// Every report of the folder's watcher and every step read is logged with its time. The
    /// watcher reports every file of the made folder "created" about a tenth of a second after
    /// Play, with the text the game started from: the window must take that for no change
    /// (reload.ts), or it loads the game again and the game stands stopped at step 0.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn make_it_and_play_keeps_playing() {
        use ide_core::{EventSink, IdeEvent};
        use parking_lot::Mutex;
        use std::sync::Arc;
        use std::time::{Duration, Instant};
        let found = std::env::var("FROST_BIN").ok().map(PathBuf::from);
        let Some(frost) = found else {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
            return;
        };
        struct Heard(Instant, Mutex<Vec<(u128, IdeEvent)>>);
        impl EventSink for Heard {
            fn emit(&self, e: IdeEvent) {
                self.1.lock().push((self.0.elapsed().as_millis(), e));
            }
        }
        let t0 = Instant::now();
        let heard = Arc::new(Heard(t0, Mutex::new(Vec::new())));
        let tmp = tempfile::tempdir().unwrap();
        let base = dunce::canonicalize(tmp.path()).unwrap();
        let sink = heard.clone();
        let host = Arc::new(crate::Host::new(crate::HostConfig {
            sink_for: Box::new(move |_| sink.clone()),
            ..crate::HostConfig::for_test(&base)
        }));
        let frost = Some(frost.to_string_lossy().into_owned());
        set_frost(&host, frost.as_deref().unwrap());
        let ms = || t0.elapsed().as_millis();
        let folder = base.join("games").join("vigil");
        let made =
            super::super::engine_create_project(&host, frost.clone(), "arena".into(), folder.clone()).await.unwrap();
        let root = PathBuf::from(&made.folder);
        eprintln!("{} made {}", ms(), root.display());
        host.trust.decide(&root, true, false).unwrap();
        let check = super::engine_check_made(&host, frost.clone(), made.folder.clone()).await.unwrap();
        eprintln!("{} checked: errors {} test {:?}", ms(), check.errors, check.test.map(|t| t.passed));
        host.open_project("main", &root).unwrap();
        eprintln!("{} opened", ms());
        let status = super::super::engine_status(&host, "main", frost.clone()).await.unwrap();
        eprintln!("{} status running {}", ms(), status.running);
        super::super::engine_start(&host, "main", frost.clone()).await.unwrap();
        eprintln!("{} started", ms());
        let started: Vec<(PathBuf, String)> = ["game.toml", "arena.toml", "main.luau", "kit.luau"]
            .iter()
            .map(|name| (root.join(name), std::fs::read_to_string(root.join(name)).unwrap()))
            .collect();
        super::super::engine_show(&host, "main", true).await.unwrap();
        super::super::engine_play(&host, "main", 60, None, crate::ops::Channel::new(|_| {})).await.unwrap();
        eprintln!("{} playing", ms());
        let played = Instant::now();
        let mut steps = Vec::new();
        while played.elapsed() < Duration::from_secs(3) {
            tokio::time::sleep(Duration::from_millis(250)).await;
            steps.push((ms(), super::super::engine_info(&host, "main").await.unwrap().step));
        }
        eprintln!("steps: {steps:?}");
        let mut reported = Vec::new();
        for (at, e) in heard.1.lock().iter() {
            if let IdeEvent::FsChanged { created, modified, removed, .. } = e {
                eprintln!("{at} ms fsChanged created {created:?} modified {modified:?} removed {removed:?}");
                reported.extend(created.iter().chain(modified).map(|p| p.to_path_buf()));
            }
        }
        assert!(steps.windows(2).all(|w| w[1].1 > w[0].1), "the step stood still: {steps:?}");
        // Whatever the watcher reports of the game's own files holds the text the game started with.
        for (path, text) in &started {
            if reported.contains(path) {
                assert_eq!(&std::fs::read_to_string(path).unwrap(), text, "{} changed", path.display());
            }
        }
        host.close_project("main");
    }

    /// The shelf names a folder's project files as the engine lists them, the one the game
    /// opens with first: `game.toml` until another is chosen.
    #[test]
    fn the_shelf_names_the_project_file_the_game_opens_with_first() {
        let dir = tempfile::tempdir().unwrap();
        assert!(super::projects_of(dir.path()).is_empty());
        std::fs::write(dir.path().join("game3d.toml"), "scene = \"yard.toml\"\nspace = \"3d\"\n").unwrap();
        std::fs::write(dir.path().join("game.toml"), "scene = \"court.toml\"\n").unwrap();
        std::fs::write(dir.path().join("court.toml"), "[ball]\nTransform = {}\n").unwrap();
        assert_eq!(super::projects_of(dir.path()), ["game.toml", "game3d.toml"]);
        ide_engine::choose_project_file(dir.path(), "game3d.toml").unwrap();
        assert_eq!(super::projects_of(dir.path()), ["game3d.toml", "game.toml"]);
    }

    /// The landing plays its finished game with no project open in the window: every
    /// command it plays it by runs there, and a project in Restricted Mode is still refused.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_landings_game_plays_with_no_project_open() {
        use crate::ops::engine as door;
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _frost) = open(tmp.path());
        let landing = [
            door::__cmd_engine_play::COMMAND.trust,
            door::__cmd_engine_set_input::COMMAND.trust,
            door::__cmd_engine_keys::COMMAND.trust,
            door::__cmd_engine_show::COMMAND.trust,
            door::__cmd_engine_stop::COMMAND.trust,
            super::__cmd_engine_play_template::COMMAND.trust,
            super::__cmd_engine_play_template_test::COMMAND.trust,
        ];
        host.close_project("main");
        for trust in landing {
            assert!(host.authorize("main", trust).is_ok(), "{trust:?} refused with no project open");
        }
        host.trust.decide(&root, false, false).unwrap();
        host.open_project("main", &root).unwrap();
        assert!(host.authorize("main", door::__cmd_engine_play::COMMAND.trust).is_err());
        host.close_project("main");
    }
}
