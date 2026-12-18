//! A game's folder that holds two project files: the editor lists both, and once the second
//! is chosen every engine command the door starts takes it: the game served (play), its check
//! and its test. Needs the engine's tool (`FROST_BIN`, else skipped).

use ide_engine::{
    EngineExportTarget, Session, ToolRun, check_files, choose_project_file, create_project, export, project_file,
    project_files, test_files,
};
use std::path::PathBuf;

#[test]
fn a_game_opened_with_its_second_project_file_is_played_checked_and_tested_with_it() {
    let Some(frost) = std::env::var("FROST_BIN").ok().map(PathBuf::from).filter(|frost| frost.is_file()) else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("pong");
    create_project(&frost, "pong", &folder).unwrap();
    // A second way to open the same game: its own file, its own window title.
    let text = std::fs::read_to_string(folder.join("game.toml")).unwrap();
    std::fs::write(folder.join("pong2.toml"), text).unwrap();

    let names: Vec<String> = project_files(&folder).into_iter().map(|f| f.file).collect();
    assert_eq!(names, ["game.toml", "pong2.toml"]);
    assert_eq!(project_file(&folder), Some(folder.join("game.toml")));
    choose_project_file(&folder, "pong2.toml").unwrap();
    let project = project_file(&folder).unwrap();
    assert_eq!(project, folder.join("pong2.toml"));

    // Played: the engine serves the game from the chosen file.
    let session = Session::start(&frost, &project).unwrap();
    let info = session.info().unwrap();
    assert!(info.project.ends_with("pong2.toml"), "served from {}", info.project);
    drop(session);

    // Checked: the engine reads the chosen file and finds nothing wrong.
    let checked = check_files(&frost, &project).unwrap();
    assert_eq!(checked.errors, 0, "{checked:?}");

    // Tested: the run told of is the chosen file's.
    let tested = test_files(&frost, &project, false).unwrap();
    assert!(tested.passed, "{tested:?}");
    assert_eq!(tested.run, "pong2.toml", "{tested:?}");
    assert!(tested.own, "the run the editor plays is the chosen file's: {tested:?}");
    // Only the chosen file's runs: game.toml's are another project file's (BREAK 53).
    assert_eq!(tested.runs, 1, "{tested:?}");

    // A third project file with no recorded run: chosen, it has no runs of game.toml's either.
    let text = std::fs::read_to_string(folder.join("game.toml")).unwrap();
    let mut table: toml::Table = text.parse().unwrap();
    // `work` is the replay's too (r375 on): alone it is refused (E0408).
    for key in ["replay", "checkpoints", "work", "shots"] {
        table.remove(key);
    }
    let bare = toml::to_string(&table).unwrap();
    std::fs::write(folder.join("pong3.toml"), bare).unwrap();
    choose_project_file(&folder, "pong3.toml").unwrap();
    let tested = test_files(&frost, &folder.join("pong3.toml"), false).unwrap();
    assert_eq!((tested.runs, tested.run.as_str()), (1, "pong3.toml"), "{tested:?}");
    assert!(tested.said.contains("nothing to replay"), "{tested:?}");
    // The engine counts it as passed; the editor knows it played nothing by these words at the
    // start of the run's line (src/features/studio/testRecorded.ts), so they are held here.
    assert!(tested.passed && tested.line.starts_with("nothing to replay"), "{tested:?}");
    assert!(tested.each.iter().all(|run| run.passed && run.line.starts_with("nothing to replay")), "{tested:?}");
    // And by the engine's own state for it (r182 on), or the same words from one before.
    assert_eq!(tested.no_replay, 1, "{tested:?}");
    assert!(tested.each.iter().all(|run| run.no_replay), "{tested:?}");
    choose_project_file(&folder, "game.toml").unwrap();
    // game.toml's runs are the folder's, as the engine walks it: itself and pong2.toml, which
    // has a `replay`; pong3.toml, which has none, is no run.
    let tested = test_files(&frost, &folder.join("game.toml"), false).unwrap();
    assert_eq!(tested.runs, 2, "{tested:?}");
    choose_project_file(&folder, "pong2.toml").unwrap();

    // Exported: the editor's note of the choice (.coldwave/project-file) does not travel with
    // the game, for either target.
    for target in [EngineExportTarget::Web, EngineExportTarget::Desktop] {
        let out = dir.path().join(format!("out-{target:?}"));
        let ended =
            export(&frost, &project, target, &out, Default::default(), None, &ToolRun::default(), |_| {}).unwrap();
        if !ended.ok() {
            eprintln!("NOTE: {target:?} export refused here ({:?}): nothing to look into", ended.code);
            continue;
        }
        let mut stack = vec![out.clone()];
        while let Some(at) = stack.pop() {
            for entry in std::fs::read_dir(&at).unwrap().flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                assert!(
                    name != ".coldwave" && name != "project-file",
                    "{target:?} export carries {}",
                    entry.path().display()
                );
                if entry.file_type().unwrap().is_dir() {
                    stack.push(entry.path());
                }
            }
        }
    }
}
