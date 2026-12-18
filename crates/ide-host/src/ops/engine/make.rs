//! Make, with the editor's own stub (no service, no model, no socket): the ask answered with N
//! tries (the stub's files of the kind, by seed), and one try kept into the game: the file copied
//! into the game's folder and its source note written beside it (`by = "stub"`, what was asked,
//! the try and its seed, the cost "stub · no cost", what the person showed with the ask), so the
//! engine reads where it came from (`assets.from`). The step that holds both, so Undo takes them
//! away, is noted by the window first (`engine_files_step`). And the game's credits, a line a file
//! from the engine's own sources and notes, shown, then written into the export folder.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::EngineMadeNote;
use serde::{Deserialize, Serialize};
use specta::Type;

use super::connections::stub::{self, StubAnswer};
use super::with;
use crate::Host;

/// Asks the stub for one try a seed, of `kind`. What the person showed with the ask is not the
/// stub's to read: it answers by seed alone, and the note of a kept try records the ask.
#[command(trust = always)]
pub async fn make_tries(host: &Host, kind: String, seeds: Vec<u32>) -> IdeResult<Vec<StubAnswer>> {
    let dir = stub::fixture_dir();
    host.blocking(move || seeds.into_iter().map(|seed| stub::answer(dir.as_deref(), &kind, seed)).collect()).await
}

/// A try kept: where it is in the game, its note, and the file as it came.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct MadeKept {
    pub path: String,
    pub note_file: String,
    pub came: String,
}

/// The stub's file `from` (one of its own), kept at `path` in the window's game with its note.
pub(crate) fn keep(
    root: &Path,
    stub_dir: Option<&Path>,
    from: &Path,
    path: &str,
    note: &EngineMadeNote,
    replace: bool,
) -> IdeResult<MadeKept> {
    if !from_stub(stub_dir, from) {
        return Err(IdeError::invalid("Only a try the stub answered with is kept"));
    }
    if path.contains("..") || Path::new(path).is_absolute() {
        return Err(IdeError::invalid(format!("{path} is not a file of the game's folder")));
    }
    let to = root.join(path);
    // A file already there is replaced only when asked: the picture a thing names, which the
    // tries were seen in place of. The step noted before holds what it was, so Undo brings it back.
    let was = if to.exists() {
        if !replace {
            return Err(IdeError::invalid(format!("{path} is there already")));
        }
        Some(std::fs::read(&to)?)
    } else {
        None
    };
    if let Some(dir) = to.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::copy(from, &to)?;
    let came = ide_engine::file_hash(&to)?;
    let note_file = ide_engine::write_made_note(root, path, note, &came).inspect_err(|_| {
        let _ = match &was {
            Some(bytes) => std::fs::write(&to, bytes),
            None => std::fs::remove_file(&to),
        };
    })?;
    Ok(MadeKept { path: path.to_owned(), note_file, came })
}

/// Keeps the try `from` at `path` in the window's game, with its note. Undo takes both away by
/// the step the window noted before. `replace`: the file at `path` (the picture the picked thing
/// names, which the tries were seen in place of) is replaced; else a file there is refused.
#[command(trust = trusted)]
pub async fn make_keep(
    host: &Host,
    window: &str,
    from: String,
    path: String,
    note: EngineMadeNote,
    replace: Option<bool>,
) -> IdeResult<MadeKept> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let dir = stub::fixture_dir();
    // Kept, the try is the game's own: no copy of it is live any more.
    host.engine.stop_seen(host.owner_window(window));
    host.blocking(move || keep(&root, dir.as_deref(), Path::new(&from), &path, &note, replace.unwrap_or(false))).await
}

/// How many pictures each try is seen in: frame 8's "a few frames so the walk moves", the six
/// cells of its sheets (walk 4, spit 2).
pub const SEEN_FRAMES: u32 = 6;

/// The steps between two of a try's pictures: six pictures span 24 steps, 0.4 s at 60 a second,
/// so a walk is seen to move. The window shows each for these steps at the game's rate.
pub const SEEN_EVERY: u32 = 4;

/// A try seen in the game: its pictures, from the running game's step on, every `every` steps;
/// and what making them took, from the copy made to the last picture.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct TrySeen {
    pub frames: Vec<ide_engine::EngineFrame>,
    pub every: u32,
    pub ms: f64,
}

/// A copy of the game in `root` at `copy` with the try `from` in place at `path`, served.
fn serve_try(
    frost: &Path,
    root: &Path,
    copy: &Path,
    stub_dir: Option<&Path>,
    from: &Path,
    path: &str,
) -> IdeResult<ide_engine::Session> {
    ide_engine::copy_game(root, copy)?;
    put_try(copy, stub_dir, from, path)?;
    let project = ide_engine::project_file_like(copy, root)
        .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))?;
    ide_engine::Session::start(frost, &project)
}

/// Each try seen in the game: a copy of the window's game a try, the try's file put in place at
/// `path` in it, served by an engine of its own, brought to the running game's step by its record
/// (as Compare brings the kept game), drawn `SEEN_FRAMES` times `SEEN_EVERY` steps apart (the
/// record's held keys still held), and stopped. In the order of `files`. Nothing in the game's
/// folder changes.
#[command(trust = trusted)]
pub async fn make_tries_seen(
    host: &Host,
    window: &str,
    frost_path: Option<String>,
    path: String,
    files: Vec<String>,
) -> IdeResult<Vec<TrySeen>> {
    host.require_trust(window)?;
    let owner = host.owner_window(window).to_owned();
    let running = host.engine.require(&owner)?;
    let root = host.project(window)?.root.clone();
    let copies = super::kept_copy(host, &root).with_extension("tries");
    let dir = stub::fixture_dir();
    host.blocking(move || {
        let history = running.history()?;
        let frost = super::find_frost(frost_path.as_deref())?;
        files
            .iter()
            .enumerate()
            .map(|(i, from)| {
                let began = std::time::Instant::now();
                let session =
                    serve_try(&frost, &root, &copies.join(i.to_string()), dir.as_deref(), Path::new(from), &path)?;
                let mut followed = ide_engine::Followed::default();
                let mut later = history.clone();
                let frames = (0..SEEN_FRAMES)
                    .map(|k| {
                        later.step = history.step + u64::from(k * SEEN_EVERY);
                        session.follow(&later, &mut followed)
                    })
                    .collect::<IdeResult<Vec<_>>>()?;
                Ok(TrySeen { frames, every: SEEN_EVERY, ms: began.elapsed().as_secs_f64() * 1000.0 })
            })
            .collect()
    })
    .await
}

/// The picked try, live: a copy of the window's game with it in place, served and kept, following
/// the window's game (`make_seen_follow`) until Keep, Not these, leaving Make or the game's end
/// stops it. Its first picture, at the game's step.
#[command(trust = trusted)]
pub async fn make_seen_live(
    host: &Host,
    window: &str,
    frost_path: Option<String>,
    path: String,
    file: String,
) -> IdeResult<ide_engine::EngineFrame> {
    host.require_trust(window)?;
    let owner = host.owner_window(window).to_owned();
    let running = host.engine.require(&owner)?;
    let root = host.project(window)?.root.clone();
    let copy = super::kept_copy(host, &root).with_extension("tries").join("live");
    let dir = stub::fixture_dir();
    host.engine.stop_seen(&owner);
    let session = host
        .blocking(move || {
            let frost = super::find_frost(frost_path.as_deref())?;
            serve_try(&frost, &root, &copy, dir.as_deref(), Path::new(&file), &path)
        })
        .await?;
    host.project(window)?;
    let seen = host.engine.insert_seen(&owner, session);
    host.blocking(move || seen.session.follow(&running.history()?, &mut seen.followed.lock())).await
}

/// Brings the live try to where the window's game stands now, and returns its picture.
#[command(trust = trusted)]
pub async fn make_seen_follow(host: &Host, window: &str) -> IdeResult<ide_engine::EngineFrame> {
    let owner = host.owner_window(window);
    let (running, seen) = (host.engine.require(owner)?, host.engine.seen(owner)?);
    host.blocking(move || seen.session.follow(&running.history()?, &mut seen.followed.lock())).await
}

/// Stops the live try (Not these, leaving Make). Returns whether one was served.
#[command(trust = always)]
pub async fn make_seen_stop(host: &Host, window: &str) -> IdeResult<bool> {
    Ok(host.engine.stop_seen(host.owner_window(window)))
}

/// Puts the stub's try `from` at `path` in the copy of a game in `copy`, over what is there.
fn put_try(copy: &Path, stub_dir: Option<&Path>, from: &Path, path: &str) -> IdeResult<()> {
    if !from_stub(stub_dir, from) {
        return Err(IdeError::invalid("Only a try the stub answered with is seen in the game"));
    }
    if path.contains("..") || Path::new(path).is_absolute() {
        return Err(IdeError::invalid(format!("{path} is not a file of the game's folder")));
    }
    let to = copy.join(path);
    if let Some(dir) = to.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::copy(from, &to)?;
    Ok(())
}

fn from_stub(stub_dir: Option<&Path>, from: &Path) -> bool {
    stub_dir
        .and_then(|dir| dunce::canonicalize(dir).ok())
        .zip(dunce::canonicalize(from).ok())
        .is_some_and(|(dir, file)| file.starts_with(dir))
}

/// The game's credits as they would be written: a line a file, from the engine's own answers.
#[command(trust = always)]
pub async fn engine_credits(host: &Host, window: &str) -> IdeResult<String> {
    with(host, window, |session| {
        let sources: serde_json::Value = serde_json::from_str(&session.read("assets.sources", "{}")?)
            .map_err(|e| IdeError::internal(e.to_string()))?;
        let mut notes = HashMap::new();
        for file in sources["files"].as_array().into_iter().flatten() {
            if file["noted"] != true {
                continue;
            }
            let path = file["path"].as_str().unwrap_or_default();
            let asked = serde_json::json!({ "path": path }).to_string();
            if let Ok(said) = session.read("assets.from", &asked)
                && let Ok(from) = serde_json::from_str(&said)
            {
                notes.insert(path.to_owned(), from);
            }
        }
        Ok(ide_engine::credits_text(&sources, &notes))
    })
    .await
}

/// Writes `text` (the credits shown) as `credits.txt` in the game's export folder; its path.
#[command(trust = trusted)]
pub async fn engine_credits_write(host: &Host, window: &str, text: String) -> IdeResult<String> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    host.blocking(move || {
        let folder: PathBuf = root.join(ide_engine::EXPORTS);
        std::fs::create_dir_all(&folder)?;
        let file = folder.join("credits.txt");
        std::fs::write(&file, text)?;
        Ok(file.to_string_lossy().into_owned())
    })
    .await
}

ide_command::domain!(engine_make: make_tries, make_keep, engine_credits, engine_credits_write, make_tries_seen, make_seen_live, make_seen_follow, make_seen_stop);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::*;

    fn note() -> EngineMadeNote {
        EngineMadeNote {
            service: "stub".into(),
            asked: "a spiky snail that spits".into(),
            seed: 1,
            r#try: 2,
            cost: "stub · no cost".into(),
            like: vec!["demo.toml".into()],
            cell: Some([16, 12]),
            frames: vec!["walk 4".into()],
            colours: vec!["#7fd6a4".into()],
            kept: "2026-11-27T10:00:00".into(),
            ..Default::default()
        }
    }

    /// Against the pinned engine (`FROST_BIN`): a try the stub answered, kept into the game, is a
    /// file the engine reads once the game names it, and `assets.from` answers its note: by the
    /// stub, what was asked, the try and seed, unchanged since it came. The credits say it. A file
    /// not the stub's, or a path taken, is refused with nothing written. Kept as the window keeps
    /// it, it is on trial, and one Undo takes the file and its note away.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_kept_try_is_read_by_the_engine_with_its_note() {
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
        let game = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/first-2d");
        for name in ["game.toml", "demo.toml", "demo.luau"] {
            std::fs::copy(game.join(name), root.join(name)).unwrap();
        }
        let stub_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../e2e/fixtures/studio/make");
        let tries: Vec<StubAnswer> =
            [0, 1, 2].iter().map(|seed| stub::answer(Some(&stub_dir), "sheets", *seed).unwrap()).collect();
        assert_eq!(
            tries.iter().map(|t| t.name.as_str()).collect::<Vec<_>>(),
            ["spitter-1.png", "spitter-2.png", "spitter-3.png"]
        );

        let kept = keep(&root, Some(&stub_dir), Path::new(&tries[1].file), "art/spitter.png", &note(), false).unwrap();
        assert_eq!(kept.note_file, "art/spitter.png.from.toml");
        assert!(
            keep(&root, Some(&stub_dir), Path::new(&tries[1].file), "art/spitter.png", &note(), false).is_err(),
            "a path taken"
        );
        assert!(
            keep(&root, Some(&stub_dir), &root.join("demo.luau"), "art/x.png", &note(), false).is_err(),
            "not the stub's"
        );
        assert!(!root.join("art/x.png").exists());

        // The game names the file, as a scene or the project does once it is used.
        let project = std::fs::read_to_string(root.join("game.toml")).unwrap();
        std::fs::write(root.join("game.toml"), format!("images = [\"art/spitter.png\"]\n{project}")).unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        super::super::engine_start(&host, "main", Some(frost)).await.unwrap();
        let session = host.engine.require("main").unwrap();
        let said: serde_json::Value =
            serde_json::from_str(&session.read("assets.from", r#"{"path":"art/spitter.png"}"#).unwrap()).unwrap();
        assert_eq!(said["by"], "stub");
        assert_eq!(said["note"]["asked"], "a spiky snail that spits");
        assert_eq!((said["note"]["seed"].as_u64(), said["note"]["try"].as_u64()), (Some(1), Some(2)));
        assert_eq!(said["note"]["cost"], "stub · no cost");
        assert_eq!(said["came"], kept.came.as_str());
        assert_eq!(said["changed"], false);
        let credits = engine_credits(&host, "main").await.unwrap();
        assert!(credits.contains("art/spitter.png — made by stub, asked “a spiky snail that spits”"), "{credits}");
        let written = engine_credits_write(&host, "main", credits.clone()).await.unwrap();
        assert_eq!(std::fs::read_to_string(&written).unwrap(), credits);
        assert!(written.ends_with("export/credits.txt"), "{written}");

        // Kept as the window keeps it: one step noted first for the file and its note; it is on
        // trial; one Undo takes both away.
        let second = ["art/second.png".to_owned(), "art/second.png.from.toml".to_owned()];
        super::super::files::engine_files_step(&host, "main", second.to_vec()).await.unwrap();
        keep(&root, Some(&stub_dir), Path::new(&tries[2].file), "art/second.png", &note(), false).unwrap();
        let on_trial: Vec<String> =
            super::super::engine_trial_changes(&host, "main").await.unwrap().into_iter().map(|c| c.path).collect();
        assert!(on_trial.contains(&"art/second.png".to_owned()), "{on_trial:?}");
        super::super::engine_trial_undo(&host, "main").await.unwrap();
        assert!(!root.join("art/second.png").exists() && !root.join("art/second.png.from.toml").exists());
        host.close_project("main");
    }

    /// Against the pinned engine (`FROST_BIN`): each try seen in the game is drawn by an engine of
    /// its own, on a copy of the game with that try's file in place of the picture the game names,
    /// at the running game's step; the pictures differ as the tries do, and the game's own folder
    /// is untouched. Kept in place (replacing the picture), it is on trial, and Undo brings the
    /// picture that was there back. (A game naming a picture that is not there does not start
    /// with r198: E0401; so the thing has a stand-in picture.)
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn each_try_is_drawn_by_its_own_copy_of_the_game() {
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
        let game = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/first-2d");
        for name in ["game.toml", "demo.toml", "demo.luau"] {
            std::fs::copy(game.join(name), root.join(name)).unwrap();
        }
        // An agent added the spitter with a stand-in picture, which the tries are to replace.
        let stand_in: Vec<u8> = std::fs::read(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../e2e/fixtures/studio/make/pictures/crate-1.png"),
        )
        .unwrap();
        std::fs::create_dir_all(root.join("art")).unwrap();
        std::fs::write(root.join("art/spitter.png"), &stand_in).unwrap();
        let scene = std::fs::read_to_string(root.join("demo.toml")).unwrap();
        std::fs::write(
            root.join("demo.toml"),
            format!("{scene}\n[spitter]\nTransform = {{ x = 480, y = 300 }}\nSprite = {{ image = \"art/spitter.png\", w = 320, h = 60, layer = 3 }}\n"),
        )
        .unwrap();
        let stub_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../e2e/fixtures/studio/make");
        let files: Vec<String> =
            [0, 1, 2].iter().map(|seed| stub::answer(Some(&stub_dir), "sheets", *seed).unwrap().file).collect();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        super::super::engine_start(&host, "main", Some(frost.clone())).await.unwrap();
        // The person plays: right held, the player runs, and goes on running in the pictures after.
        let running = host.engine.require("main").unwrap();
        running.set_input(0, "move_x", 1.0).unwrap();
        running.step(20).unwrap();
        let step = running.history().unwrap().step;

        let seen =
            make_tries_seen(&host, "main", Some(frost.clone()), "art/spitter.png".into(), files.clone()).await.unwrap();
        assert_eq!(seen.len(), 3);
        // Six pictures a try, four steps apart from the running game's step on.
        for one in &seen {
            let steps: Vec<u64> = one.frames.iter().map(|frame| u64::from(frame.step)).collect();
            assert_eq!(steps, (0..6).map(|k| step + 4 * k).collect::<Vec<_>>());
            assert_eq!(one.every, 4);
            eprintln!("a try seen in 6 pictures took {:.0} ms", one.ms);
        }
        let pngs: std::collections::HashSet<&str> = seen.iter().map(|one| one.frames[0].png.as_str()).collect();
        assert_eq!(pngs.len(), 3, "each try's picture is its own");
        let moving: std::collections::HashSet<&str> = seen[0].frames.iter().map(|frame| frame.png.as_str()).collect();
        assert_eq!(moving.len(), 6, "the held key goes on: each of a try's pictures is its own");
        // Kept for the browser's stub of this command (e2e/fixtures/studio/make/seen), when asked.
        if let Some(out) = std::env::var_os("COLDWAVE_SEEN_OUT") {
            for (i, one) in seen.iter().enumerate() {
                for (k, frame) in one.frames.iter().enumerate() {
                    std::fs::write(Path::new(&out).join(format!("{}-{k}.png.b64", i + 1)), &frame.png).unwrap();
                }
            }
        }
        assert_eq!(std::fs::read(root.join("art/spitter.png")).unwrap(), stand_in, "the game's folder is untouched");
        // Kept in place of the stand-in: refused without `replace`; with it, on trial, and one
        // Undo brings the stand-in back.
        assert!(keep(&root, Some(&stub_dir), Path::new(&files[1]), "art/spitter.png", &note(), false).is_err());
        let both = ["art/spitter.png".to_owned(), "art/spitter.png.from.toml".to_owned()];
        super::super::files::engine_files_step(&host, "main", both.to_vec()).await.unwrap();
        keep(&root, Some(&stub_dir), Path::new(&files[1]), "art/spitter.png", &note(), true).unwrap();
        assert_eq!(std::fs::read(root.join("art/spitter.png")).unwrap(), std::fs::read(&files[1]).unwrap());
        let on_trial: Vec<String> =
            super::super::engine_trial_changes(&host, "main").await.unwrap().into_iter().map(|c| c.path).collect();
        assert!(on_trial.contains(&"art/spitter.png".to_owned()), "{on_trial:?}");
        super::super::engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!(std::fs::read(root.join("art/spitter.png")).unwrap(), stand_in, "Undo brings the stand-in back");
        assert!(!root.join("art/spitter.png.from.toml").exists());
        // Only the stub's files are put in a copy.
        let refused = make_tries_seen(
            &host,
            "main",
            Some(frost),
            "art/spitter.png".into(),
            vec![root.join("demo.luau").to_string_lossy().into_owned()],
        )
        .await;
        assert!(refused.is_err());
        host.close_project("main");
    }

    /// Against the pinned engine (`FROST_BIN`), the agent's turn "add an enemy and make its
    /// picture", through the editor's tools as an agent calls them: the enemy written into the
    /// scene, tries asked of the stub, try B kept; it ends with the picture and its note on trial,
    /// the engine reading the note, and the credits saying it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_agent_adds_an_enemy_and_makes_its_picture_in_one_turn() {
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
        let game = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/first-2d");
        for name in ["game.toml", "demo.toml", "demo.luau"] {
            std::fs::copy(game.join(name), root.join(name)).unwrap();
        }
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        super::super::engine_start(&host, "main", Some(frost.clone())).await.unwrap();
        let tool = |name: &'static str, args: serde_json::Value| {
            let host = host.clone();
            async move { crate::mcp::make::call_tool(&host, "main", name, args).await }
        };

        // The enemy, written into the scene by the agent's edit, naming a picture not made yet.
        let scene = std::fs::read_to_string(root.join("demo.toml")).unwrap();
        let enemy = "\n[spitter]\nTransform = { x = 480, y = 300 }\nSprite = { image = \"art/spitter.png\", w = 64, h = 12, layer = 3 }\n";
        tool(
            "create_new_file",
            serde_json::json!({ "pathInProject": "demo.toml", "text": format!("{scene}{enemy}"), "overwrite": true }),
        )
        .await
        .unwrap();
        let tries: serde_json::Value = serde_json::from_str(
            &tool(
                "make_tries",
                serde_json::json!({ "kind": "sheets", "words": "a spiky snail that spits", "tries": 3 }),
            )
            .await
            .unwrap(),
        )
        .unwrap();
        let letters: Vec<&str> =
            tries["tries"].as_array().unwrap().iter().map(|t| t["letter"].as_str().unwrap()).collect();
        assert_eq!(letters, ["A", "B", "C"]);
        assert_eq!(tries["tries"][1]["cost"], "stub · no cost");
        assert!(!root.join("art/spitter.png").exists(), "nothing is written by asking");
        let kept: serde_json::Value = serde_json::from_str(
            &tool("make_keep", serde_json::json!({ "letter": "B", "path": "art/spitter.png" })).await.unwrap(),
        )
        .unwrap();
        assert_eq!(
            (kept["path"].as_str(), kept["note"].as_str()),
            (Some("art/spitter.png"), Some("art/spitter.png.from.toml"))
        );

        let on_trial: Vec<String> =
            super::super::engine_trial_changes(&host, "main").await.unwrap().into_iter().map(|c| c.path).collect();
        for path in ["demo.toml", "art/spitter.png", "art/spitter.png.from.toml"] {
            assert!(on_trial.contains(&path.to_owned()), "{path} on trial: {on_trial:?}");
        }
        // The game as the person plays it next: started again, it reads the enemy and its picture.
        super::super::engine_start(&host, "main", Some(frost)).await.unwrap();
        let session = host.engine.require("main").unwrap();
        let said: serde_json::Value =
            serde_json::from_str(&session.read("assets.from", r#"{"path":"art/spitter.png"}"#).unwrap()).unwrap();
        assert_eq!((said["by"].as_str(), said["note"]["try"].as_u64()), (Some("stub"), Some(2)));
        let credits = tool("make_credits", serde_json::json!({})).await.unwrap();
        assert!(credits.contains("art/spitter.png — made by stub"), "{credits}");
        // One Undo takes the picture and its note away; the enemy stays.
        super::super::engine_trial_undo(&host, "main").await.unwrap();
        assert!(!root.join("art/spitter.png").exists() && !root.join("art/spitter.png.from.toml").exists());
        assert!(std::fs::read_to_string(root.join("demo.toml")).unwrap().contains("[spitter]"));
        host.close_project("main");
    }

    /// Whether the process `pid` is gone, waited for up to five seconds.
    fn gone(pid: u32) -> bool {
        (0..50).any(|_| {
            let alive = std::process::Command::new("ps")
                .args(["-p", &pid.to_string()])
                .output()
                .is_ok_and(|out| out.status.success());
            if alive {
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            !alive
        })
    }

    /// Against the pinned engine (`FROST_BIN`): the picked try live, served from its own copy and
    /// following the window's game step for step; and no engine process left after each of the
    /// four ends: Keep, Not these, leaving Make (both the window's stop), the game closed.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_picked_try_is_live_until_kept_let_go_left_or_closed_and_no_engine_is_left() {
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
        let game = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/first-2d");
        for name in ["game.toml", "demo.toml", "demo.luau"] {
            std::fs::copy(game.join(name), root.join(name)).unwrap();
        }
        let stub_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../e2e/fixtures/studio/make");
        std::fs::create_dir_all(root.join("art")).unwrap();
        std::fs::copy(stub_dir.join("pictures/crate-1.png"), root.join("art/spitter.png")).unwrap();
        let scene = std::fs::read_to_string(root.join("demo.toml")).unwrap();
        std::fs::write(
            root.join("demo.toml"),
            format!("{scene}\n[spitter]\nTransform = {{ x = 480, y = 300 }}\nSprite = {{ image = \"art/spitter.png\", w = 320, h = 60, layer = 3 }}\n"),
        )
        .unwrap();
        let file = stub::answer(Some(&stub_dir), "sheets", 1).unwrap().file;
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        super::super::engine_start(&host, "main", Some(frost.clone())).await.unwrap();
        let live = |host: std::sync::Arc<Host>| {
            let (frost, file) = (frost.clone(), file.clone());
            async move {
                make_seen_live(&host, "main", Some(frost), "art/spitter.png".into(), file).await.unwrap();
                host.engine.seen("main").unwrap().session.pid().expect("a process behind the live try")
            }
        };

        // Live, it follows the window's game step for step.
        let pid = live(host.clone()).await;
        let session = host.engine.require("main").unwrap();
        session.step(10).unwrap();
        let followed = make_seen_follow(&host, "main").await.unwrap();
        assert_eq!(u64::from(followed.step), session.history().unwrap().step);
        // Keep: the try is the game's own, the live copy goes.
        let both = ["art/spitter.png".to_owned(), "art/spitter.png.from.toml".to_owned()];
        super::super::files::engine_files_step(&host, "main", both.to_vec()).await.unwrap();
        make_keep(&host, "main", file.clone(), "art/spitter.png".into(), note(), Some(true)).await.unwrap();
        assert!(host.engine.seen("main").is_err() && gone(pid), "Keep left the live try's engine");
        // Not these, and leaving Make: the window stops it.
        for end in ["Not these", "leaving Make"] {
            let pid = live(host.clone()).await;
            assert!(make_seen_stop(&host, "main").await.unwrap());
            assert!(gone(pid), "{end} left the live try's engine");
        }
        // The game stopped, and the game's window closed.
        let pid = live(host.clone()).await;
        super::super::engine_stop(&host, "main", crate::ops::engine::session::serving(&host)).await.unwrap();
        assert!(gone(pid), "stopping the game left the live try's engine");
        super::super::engine_start(&host, "main", Some(frost.clone())).await.unwrap();
        let pid = live(host.clone()).await;
        host.close_project("main");
        assert!(gone(pid), "closing the game left the live try's engine");
    }

    /// Against the pinned engine (`FROST_BIN`), two tries kept as a chain, the second made
    /// like the first; the engine reads each note as a map, so `assets.from` answers the chain
    /// they share, each one's step, and the earlier step's file the second was made from.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_chain_of_kept_steps_is_in_the_notes_the_engine_answers() {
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
        let game = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/first-2d");
        for name in ["game.toml", "demo.toml", "demo.luau"] {
            std::fs::copy(game.join(name), root.join(name)).unwrap();
        }
        let stub_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../e2e/fixtures/studio/make");
        let reference = stub::answer(Some(&stub_dir), "pictures", 0).unwrap();
        let sheet = stub::answer(Some(&stub_dir), "sheets", 1).unwrap();
        let step = |step: u32, made_in: Vec<String>| EngineMadeNote {
            chain: Some("spitter".into()),
            step: Some(step),
            r#in: made_in,
            ..note()
        };
        keep(&root, Some(&stub_dir), Path::new(&reference.file), "art/spitter_ref.png", &step(1, vec![]), false)
            .unwrap();
        keep(
            &root,
            Some(&stub_dir),
            Path::new(&sheet.file),
            "art/spitter.png",
            &step(2, vec!["art/spitter_ref.png".into()]),
            false,
        )
        .unwrap();
        // The game names both, as a scene does once they are used.
        let project = std::fs::read_to_string(root.join("game.toml")).unwrap();
        std::fs::write(
            root.join("game.toml"),
            format!("images = [\"art/spitter_ref.png\", \"art/spitter.png\"]\n{project}"),
        )
        .unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        super::super::engine_start(&host, "main", Some(frost)).await.unwrap();
        let session = host.engine.require("main").unwrap();
        let from = |path: &str| -> serde_json::Value {
            serde_json::from_str(
                &session.read("assets.from", &serde_json::json!({ "path": path }).to_string()).unwrap(),
            )
            .unwrap()
        };
        let first = from("art/spitter_ref.png");
        assert_eq!((first["note"]["chain"].as_str(), first["note"]["step"].as_u64()), (Some("spitter"), Some(1)));
        assert!(first["note"].get("in").is_none(), "step 1 is made from words alone");
        let second = from("art/spitter.png");
        assert_eq!((second["note"]["chain"].as_str(), second["note"]["step"].as_u64()), (Some("spitter"), Some(2)));
        assert_eq!(second["note"]["in"], serde_json::json!(["art/spitter_ref.png"]));
        // How many steps is counted where the chain is read: no note says it.
        assert!(second["note"].get("of").is_none());
        host.close_project("main");
    }
}
