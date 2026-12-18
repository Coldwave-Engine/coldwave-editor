//! The engine door's commands for the game's copies (r195 on), each one command of the engine
//! with its answer as the engine gives it: the copies listed, a copy made (for a conversation,
//! its hand joins by a file of its own, whose path no answer carries), a copy's change tested
//! against the game as it runs, landed in the person's game, put on what has landed, the
//! landing log, and a copy dropped. A landing is taken back by `engine_project_undo`, as a
//! rename is: one change of the engine's journal, every file byte for byte.
//!
//! A landing is the person's own decision: the kept copy takes every file it wrote, so what
//! landed is never a change on trial (`engine_trial_changes`).

use ide_command::command;
use ide_core::IdeResult;
use ide_engine::{
    EngineChangeTested, EngineCopies, EngineCopyDiff, EngineCopyDropped, EngineCopyGiven, EngineCopyLanded,
    EngineCopyMade, EngineCopyParked, EngineCopyRebased, EngineLandings,
};

use super::{kept_copy, with};
use crate::Host;

/// The copies of the window's game that are live, and the last landing (`copy.list`).
#[command(trust = always)]
pub async fn engine_copies(host: &Host, window: &str) -> IdeResult<EngineCopies> {
    with(host, window, |session| session.copy_list()).await
}

/// Makes a copy of the window's game in `.frost/copies/NAME/` (`copy.make`): `name` made up by
/// the engine when left out, `about` what it is for. With `task`, the conversation of that id
/// is its hand: it joins the copy, and only the copy, by a file of its own.
#[command(trust = trusted)]
pub async fn engine_copy_make(
    host: &Host,
    window: &str,
    name: Option<String>,
    about: Option<String>,
    task: Option<String>,
) -> IdeResult<EngineCopyMade> {
    host.require_trust(window)?;
    with(host, window, move |session| {
        session.copy_make(name.as_deref(), about.as_deref(), task.as_deref(), task.as_ref().map(|_| "trial"))
    })
    .await
}

/// Tests the copy `copy`'s change against the game as it runs, held to `says` (parts as
/// `world.checksum` names them), on top of the changes of the copies `with` (`change.test`).
/// Plays the recorded run twice and changes nothing.
#[command(trust = always)]
pub async fn engine_copy_test(
    host: &Host,
    window: &str,
    copy: String,
    says: Vec<String>,
    with_copies: Vec<String>,
) -> IdeResult<EngineChangeTested> {
    with(host, window, move |session| session.copy_test(&copy, &says, &with_copies)).await
}

/// Lands the copy `copy`'s change in the person's game, held to `says` (its own last said when
/// empty) (`copy.land`). Landed, the game is loaded again from its files and the kept copy takes
/// what was written; held or refused, nothing is written and the engine says why.
#[command(trust = trusted)]
pub async fn engine_copy_land(
    host: &Host,
    window: &str,
    copy: String,
    says: Vec<String>,
) -> IdeResult<EngineCopyLanded> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    with(host, window, move |session| {
        super::unwritable::check_folder(&root)?;
        let landed = session.copy_land(&copy, &says)?;
        if landed.landed && kept.is_dir() {
            let paths: Vec<String> = landed.wrote.iter().map(|one| one.path.clone()).collect();
            ide_engine::trial_keep(&root, &kept, Some(&paths))?;
        }
        Ok(landed)
    })
    .await
}

/// Puts the copy `copy` on what has landed: its changes merged onto the game's files as they
/// are now, in its own folder (`copy.rebase`). The person's files are not touched.
#[command(trust = trusted)]
pub async fn engine_copy_rebase(host: &Host, window: &str, copy: String) -> IdeResult<EngineCopyRebased> {
    host.require_trust(window)?;
    with(host, window, move |session| session.copy_rebase(&copy)).await
}

/// The landing log of the game's session, each landing and each one held, oldest first
/// (`copy.landed`), after the entry `after` when given.
#[command(trust = always)]
pub async fn engine_copy_landed(host: &Host, window: &str, after: Option<u32>) -> IdeResult<EngineLandings> {
    with(host, window, move |session| session.copy_landed(after)).await
}

/// Drops the copy `copy`: its game stops and its folder is removed (`copy.drop`). A
/// conversation that was in it joins nothing any more.
#[command(trust = trusted)]
pub async fn engine_copy_drop(host: &Host, window: &str, copy: String) -> IdeResult<EngineCopyDropped> {
    host.require_trust(window)?;
    with(host, window, move |session| session.copy_drop(&copy)).await
}

/// A change's lines (`copy.diff`): the copy `copy`'s against its base, or the landing
/// `landing`'s against the files before it. None from an engine that does not answer it (r198).
#[command(trust = always)]
pub async fn engine_copy_diff(
    host: &Host,
    window: &str,
    copy: Option<String>,
    landing: Option<u32>,
) -> IdeResult<Option<EngineCopyDiff>> {
    with(host, window, move |session| session.copy_diff(copy.as_deref(), landing)).await
}

/// Parks the copy `copy`: its game let go, its folder, base and one moment kept (`copy.park`, r196 on).
#[command(trust = trusted)]
pub async fn engine_copy_park(host: &Host, window: &str, copy: String) -> IdeResult<EngineCopyParked> {
    host.require_trust(window)?;
    with(host, window, move |session| session.copy_park(&copy)).await
}

/// Wakes the parked copy `copy`: its game loaded again from its folder and put at the moment kept.
/// The step it stands at.
#[command(trust = trusted)]
pub async fn engine_copy_wake(host: &Host, window: &str, copy: String) -> IdeResult<u32> {
    host.require_trust(window)?;
    with(host, window, move |session| session.copy_wake(&copy)).await
}

/// Hands the copy `copy` to the conversation of the id `task` (`copy.give`, r196 on), in trial:
/// it joins the copy by a file of its own from its next session; the conversation the copy had
/// joins nothing from then on.
#[command(trust = trusted)]
pub async fn engine_copy_give(host: &Host, window: &str, copy: String, task: String) -> IdeResult<EngineCopyGiven> {
    host.require_trust(window)?;
    with(host, window, move |session| session.copy_give(&copy, &task, Some("trial"))).await
}

/// Draws the copy `copy`'s game as it stands: a picture of "Each one's copy". Changes nothing,
/// but wakes a parked copy (the window asks only for live ones).
#[command(trust = always)]
pub async fn engine_copy_frame(host: &Host, window: &str, copy: String) -> IdeResult<ide_engine::EngineFrame> {
    with(host, window, move |session| session.copy_frame(&copy)).await
}

ide_command::domain!(
    engine_copies: engine_copies,
    engine_copy_frame,
    engine_copy_make,
    engine_copy_test,
    engine_copy_land,
    engine_copy_rebase,
    engine_copy_landed,
    engine_copy_diff,
    engine_copy_drop,
    engine_copy_park,
    engine_copy_wake,
    engine_copy_give
);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::super::{engine_start, engine_trial_changes};
    use super::*;
    use std::path::{Path, PathBuf};

    /// Every file under `folder`, however deep, that holds `token`.
    fn holding(folder: &Path, token: &str) -> Vec<PathBuf> {
        let mut found = Vec::new();
        for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.is_dir() {
                found.extend(holding(&path, token));
            } else if std::fs::read(&path).is_ok_and(|said| String::from_utf8_lossy(&said).contains(token)) {
                found.push(path);
            }
        }
        found
    }

    fn edit(file: &Path, from: &str, to: &str) {
        let text = std::fs::read_to_string(file).unwrap();
        assert!(text.contains(from), "{} has no {from:?}", file.display());
        std::fs::write(file, text.replacen(from, to, 1)).unwrap();
    }

    /// Against the real engine (`FROST_BIN`, r195 on): a copy made for a conversation through the
    /// door, its change changed in its folder, tested, and landed; the kept copy takes the
    /// landing, so nothing is on trial; one undo takes it back byte for byte; and its hand's
    /// token is in no answer and no file of the editor's or the game's own, only in the join
    /// folder at the conversation's path. Dropped, the conversation joins nothing.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_copy_made_for_a_conversation_lands_through_the_door_and_its_token_stays_in_the_join_folder() {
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
        // The run recorded, as `frost test --write` writes it: a change is tested on it.
        edit(
            &root.join("game.toml"),
            "scripts = [\"demo.luau\"]\n",
            "scripts = [\"demo.luau\"]\nreplay = { steps = 360, checksum = \"0000000000000000\" }\n",
        );
        let wrote =
            std::process::Command::new(&frost).arg("test").arg("--write").arg(root.join("game.toml")).output().unwrap();
        assert!(wrote.status.success(), "{}", String::from_utf8_lossy(&wrote.stdout));
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        if !host.engine.require("main").unwrap().has_copies() {
            panic!("the pinned engine makes copies (r195 on)");
        }
        let project = root.join("game.toml");
        let files = ide_engine::joinable(&project).and_then(|join| join.files).expect("the game's join files");
        while !files.plans.exists() {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }

        let task = "copies-door-task";
        let made =
            engine_copy_make(&host, "main", Some("lip".into()), Some("Paint the platform".into()), Some(task.into()))
                .await
                .unwrap();
        let own = ide_engine::hand_join(&project, task).join_file.expect("the conversation's own join file");
        let said: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&own).unwrap()).unwrap();
        let token = said["token"].as_str().unwrap().to_owned();
        edit(&Path::new(&made.folder).join("demo.toml"), "color = 0x5d616b", "color = 0x7d816b");

        let listed = engine_copies(&host, "main").await.unwrap();
        let copy = &listed.copies[0];
        assert_eq!((copy.copy.as_str(), copy.who.as_deref(), copy.mode.as_deref()), ("lip", Some(task), Some("trial")));
        let tested = engine_copy_test(&host, "main", "lip".into(), vec!["Rect".into()], vec![]).await.unwrap();
        assert_eq!(tested.passes, Some(true), "{}", tested.line);
        let before = std::fs::read(root.join("demo.toml")).unwrap();
        let landed = engine_copy_land(&host, "main", "lip".into(), vec!["Rect".into()]).await.unwrap();
        assert!(landed.landed, "{}", landed.line);
        assert!(std::fs::read_to_string(root.join("demo.toml")).unwrap().contains("0x7d816b"));
        // The person landed it: nothing is on trial.
        assert!(engine_trial_changes(&host, "main").await.unwrap().is_empty());
        let log = engine_copy_landed(&host, "main", None).await.unwrap();
        assert_eq!((log.landing, log.entries.len(), log.entries[0].by.as_deref()), (1, 1, Some("the person")));
        super::super::project_files::engine_project_undo(&host, "main", landed.change).await.unwrap();
        assert_eq!(std::fs::read(root.join("demo.toml")).unwrap(), before);
        assert!(engine_trial_changes(&host, "main").await.unwrap().is_empty(), "the undo is the person's too");

        // The token: in no answer the door gave, in no file of the editor's data or settings,
        // and in no file of the game's but the engine's own place.
        let answers = [
            serde_json::to_string(&made).unwrap(),
            serde_json::to_string(&listed).unwrap(),
            serde_json::to_string(&tested).unwrap(),
            serde_json::to_string(&landed).unwrap(),
            serde_json::to_string(&log).unwrap(),
        ];
        assert!(answers.iter().all(|answer| !answer.contains(&token) && !answer.contains("coldwave-join-")));
        for folder in [tmp.path().join("data"), tmp.path().join("config")] {
            assert_eq!(holding(&folder, &token), Vec::<PathBuf>::new(), "{}", folder.display());
        }
        let in_game: Vec<PathBuf> =
            holding(&root, &token).into_iter().filter(|path| !path.starts_with(root.join(".frost"))).collect();
        assert_eq!(in_game, Vec::<PathBuf>::new());
        assert!(own.starts_with(files.plans.parent().unwrap()), "{} beside the game's join files", own.display());

        let dropped = engine_copy_drop(&host, "main", "lip".into()).await.unwrap();
        assert_eq!((dropped.dropped.as_str(), dropped.copies), ("lip", 0));
        assert_eq!(ide_engine::hand_join(&project, task).join_file, None);
        assert!(!own.exists(), "the conversation's file goes with its copy");
        host.close_project("main");
    }

    /// Against the pinned engine (`FROST_BIN`): each copy's game is drawn by the engine, sent to
    /// the copy: two copies made, each drawn at the step it stands at, as the game it copied is.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn each_copy_is_drawn_by_the_engine_as_it_stands() {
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
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        engine_start(&host, "main", Some(frost)).await.unwrap();
        for name in ["lip", "paint"] {
            engine_copy_make(&host, "main", Some(name.into()), None, None).await.unwrap();
        }
        let game = host.engine.require("main").unwrap().capture().unwrap();
        for name in ["lip", "paint"] {
            let drawn = engine_copy_frame(&host, "main", name.into()).await.unwrap();
            assert_eq!((drawn.width, drawn.height, drawn.step), (game.width, game.height, 0), "{name}");
            assert!(!drawn.png.is_empty());
        }
        assert!(engine_copy_frame(&host, "main", "none".into()).await.is_err(), "a copy that is not there");
        host.close_project("main");
    }
}
