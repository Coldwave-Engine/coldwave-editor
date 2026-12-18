//! The person's Accept against the real engine, when its tool is at hand: `FROST_BIN`, a `frost`
//! on `PATH`, or a checkout of the engine built beside this repository. Skipped otherwise.

use ide_engine::{create_project, find_frost};
use std::path::{Path, PathBuf};

fn frost() -> Option<PathBuf> {
    let beside = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../coldwave/target/release/frost");
    std::env::var("FROST_BIN")
        .ok()
        .map(PathBuf::from)
        .or_else(|| find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file))
        .or_else(|| beside.is_file().then_some(beside))
}

/// A game the engine made from `template` in `dir`; its project file.
fn made(frost: &Path, template: &str, dir: &Path) -> PathBuf {
    let game = create_project(frost, template, dir).unwrap_or_else(|e| panic!("{template}: {}", e.message));
    Path::new(&game.folder).join("game.toml")
}

#[test]
fn the_persons_accept_is_theirs_and_an_agents_write_stays_on_trial_whenever_it_came() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "platformer", &dir.path().join("runs"));
    let folder = project.parent().unwrap();
    std::fs::copy(&project, folder.join("walk_hop.toml")).unwrap();
    assert!(ide_engine::test_files(&frost, &project, false).unwrap().passed);
    // The game as last kept; then an agent's change is on trial.
    let kept = dir.path().join("kept");
    ide_engine::copy_game(folder, &kept).unwrap();
    let script = folder.join("main.luau");
    let text = std::fs::read_to_string(&script).unwrap();
    assert!(text.contains("FRICTION = 110,"));
    std::fs::write(&script, text.replace("FRICTION = 110,", "FRICTION = 90,")).unwrap();
    assert!(!ide_engine::test_files(&frost, &project, false).unwrap().passed);

    // The person accepts, as the editor does.
    // One card's Accept is that run's alone; the other is accepted by its own card after.
    let before_accept = std::fs::read_to_string(&project).unwrap();
    let first = ide_engine::accept_files(&frost, &project, "game.toml", true).unwrap();
    let paths = |wrote: &[ide_engine::Wrote]| wrote.iter().map(|w| w.path.clone()).collect::<Vec<_>>();
    // From r146 on the engine says what it wrote with the hash of each file.
    assert_eq!(paths(&first.runs), ["game.toml"], "{}", first.tested.said);
    assert!(first.runs.iter().all(|w| w.sha256.as_ref().is_some_and(|h| h.len() == 64)), "{:?}", first.runs);
    assert_eq!((first.tested.failed, first.tested.run.as_str()), (1, "walk_hop.toml"), "{}", first.tested.said);
    let accepted = ide_engine::accept_files(&frost, &project, "walk_hop.toml", true).unwrap();
    assert!(accepted.tested.passed, "{}", accepted.tested.said);
    assert_eq!(paths(&accepted.runs), ["walk_hop.toml"], "{}", accepted.tested.said);
    let (runs, shots) = ([first.runs, accepted.runs.clone()].concat(), [first.shots, accepted.shots.clone()].concat());
    // While it writes, the agent writes again: the script, and another line of game.toml, the
    // file the engine has just written. game.toml's bytes are then no longer the engine's.
    std::fs::write(&script, text.replace("FRICTION = 110,", "FRICTION = 80,")).unwrap();
    let own = std::fs::read_to_string(&project).unwrap();
    std::fs::write(&project, format!("# the agent's note\n{own}")).unwrap();
    let taken = ide_engine::trial_keep_written(folder, &kept, &runs, &shots, ide_engine::accepted_lines).unwrap();
    // walk_hop.toml is as the engine wrote it, and the person's; game.toml was written over
    // after the engine, so what is the Accept's in it cannot be told from the agent's, and it
    // stays on trial whole. Pictures only as the engine named them, with their hashes.
    let runs: Vec<&String> = taken.iter().filter(|path| !path.starts_with("shots/")).collect();
    assert_eq!(runs, ["walk_hop.toml"]);
    assert!(
        taken.iter().filter(|path| path.starts_with("shots/")).all(|path| paths(&shots).contains(path)),
        "{taken:?}"
    );
    // On trial: the agent's, game.toml whole among them; walk_hop's accept is not.
    let on_trial: Vec<String> = ide_engine::trial_changes(folder, &kept).into_iter().map(|c| c.path).collect();
    assert_eq!(on_trial, ["game.toml", "main.luau"]);

    // Not these: the agent's changes go, and game.toml with them as it was before the Accept;
    // walk_hop's accept stays.
    let accepted_run = std::fs::read_to_string(folder.join("walk_hop.toml")).unwrap();
    ide_engine::trial_put_back(folder, &kept, &dir.path().join("rejected")).unwrap();
    assert_eq!(std::fs::read_to_string(folder.join("walk_hop.toml")).unwrap(), accepted_run);
    let own_now = std::fs::read_to_string(&project).unwrap();
    assert!(!own_now.contains("the agent's note"));
    assert_eq!(own_now, before_accept);
    assert!(std::fs::read_to_string(&script).unwrap().contains("FRICTION = 110,"));
}

/// A run whose kept pictures changed: an engine that holds them (r375 on) leaves them as they
/// are on Accept and names them, and takes them only on the person's second word; an engine from
/// before writes them with the run.
#[test]
fn a_kept_picture_that_changed_is_taken_only_when_the_person_says_so() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "platformer", &dir.path().join("game"));
    let (folder, kept) = (project.parent().unwrap(), dir.path().join("kept"));
    let script = folder.join("main.luau");
    let text = std::fs::read_to_string(&script).unwrap();
    std::fs::write(&script, text.replace("FRICTION = 110,", "FRICTION = 90,")).unwrap();
    ide_engine::copy_game(folder, &kept).unwrap();
    let picture = folder.join("shots/beacon.png");
    let before = std::fs::read(&picture).unwrap();

    let first = ide_engine::test_game(&frost, &project, Some("game.toml"), false, &kept).unwrap();
    let said = first.accepted.clone().unwrap();
    if said.held.is_empty() {
        assert!(first.passed && std::fs::read(&picture).unwrap() != before, "{}", first.said);
        return;
    }
    assert!(!first.passed);
    assert_eq!(
        (said.held.as_slice(), said.shots),
        (&["shots/mid-level.png".to_owned(), "shots/beacon.png".into()][..], 0)
    );
    assert_eq!(std::fs::read(&picture).unwrap(), before, "kept as it was");
    assert!(ide_engine::trial_changes(folder, &kept).is_empty(), "{:?}", ide_engine::trial_changes(folder, &kept));

    let taken = ide_engine::test_game(&frost, &project, Some("game.toml"), true, &kept).unwrap();
    let said = taken.accepted.clone().unwrap();
    assert!(taken.passed, "{}", taken.said);
    assert_eq!((said.held.len(), said.shots), (0, 2));
    assert_ne!(std::fs::read(&picture).unwrap(), before);
    assert!(ide_engine::trial_changes(folder, &kept).is_empty(), "{:?}", ide_engine::trial_changes(folder, &kept));
}
