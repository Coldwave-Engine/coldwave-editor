//! A recorded run opened from Assets, against the real engine when its tool is at hand
//! (`FROST_BIN`, a `frost` on `PATH`, or the engine's checkout built beside this one). Nothing is
//! recorded here: the run is the one the engine's Breaker template ships (`run.toml`), put
//! where the editor keeps a run (`tests/NAME.run`) with the test project that plays it.

mod common;
use common::{frost, made, skip, started};
use serde_json::Value;

#[test]
fn a_run_recorded_before_is_read_and_played_to_its_end_and_comes_to_what_the_game_records() {
    let Some(frost) = frost() else {
        return skip("no `frost` tool found (set FROST_BIN)");
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "breaker", &dir.path().join("game"));
    let folder = project.parent().unwrap();
    let text = std::fs::read_to_string(&project).unwrap();
    assert!(text.contains("recording = \"run.toml\""), "the template keeps its run in run.toml");
    let recorded: toml::Table = text.parse().unwrap();
    let steps = recorded["replay"]["steps"].as_integer().unwrap() as u32;
    // Where the engine itself comes to, replaying the run the project records: the world at its end.
    let engine = started(&frost, &project).unwrap();
    assert_eq!(engine.seek_recorded(steps).unwrap().step, steps);
    let world = |session: &ide_engine::Session| -> String {
        let info: Value = serde_json::from_str(&session.read("game.info", "{}").unwrap()).unwrap();
        info["checksum"].as_str().unwrap().to_owned()
    };
    let checksum = world(&engine);
    assert!(ide_engine::test_files(&frost, &project, false).unwrap().passed);
    drop(engine);
    std::fs::create_dir(folder.join("tests")).unwrap();
    std::fs::copy(folder.join("run.toml"), folder.join("tests/whole.run")).unwrap();
    // A run nothing plays yet: read all the same, and said to be nobody's.
    let session = started(&frost, &project).unwrap();
    let read: Value = serde_json::from_str(&session.run_file("tests/whole.run", "read").unwrap()).unwrap();
    assert_eq!((read["steps"].as_u64(), read["rate"].as_u64()), (Some(u64::from(steps)), Some(60)), "{read}");
    assert_eq!(read["projects"], serde_json::json!([]));
    let held: Vec<&str> = read["inputs"].as_array().unwrap().iter().filter_map(|run| run["action"].as_str()).collect();
    assert!(held.contains(&"launch") && held.contains(&"move"), "{held:?}");
    // Reading moved nothing.
    assert_eq!(session.info().unwrap().step, 0);
    // The test project that plays it, as Save the test writes one: the game's own, its run in tests.
    std::fs::write(
        folder.join("whole.toml"),
        text.replace("recording = \"run.toml\"", "recording = \"tests/whole.run\""),
    )
    .unwrap();
    let read: Value = serde_json::from_str(&session.run_file("tests/whole.run", "read").unwrap()).unwrap();
    assert_eq!(read["projects"], serde_json::json!(["whole.toml"]));
    // The test is not another game of the folder.
    assert!(ide_engine::project_files(folder).iter().all(|p| p.file != "whole.toml"));

    // Played somewhere else first: Play this run starts from step 0 all the same.
    session.step(40).unwrap();
    let played: Value = serde_json::from_str(&session.run_file("tests/whole.run", "play").unwrap()).unwrap();
    assert_eq!(
        (played["frame"]["step"].as_u64(), played["frame"]["keptTo"].as_u64()),
        (Some(0), Some(u64::from(steps)))
    );
    // The Input lane is the whole run before a step of it is played.
    let lane = session.input_runs().unwrap();
    assert!(lane.iter().any(|run| run.action == "launch") && lane.iter().all(|run| run.to.is_some()), "{}", lane.len());
    // Stepped past its end in strides, as Play does: it stops exactly there, with the run's world.
    let mut at = session.step(1000).unwrap();
    assert_eq!(at.step, 1000);
    while at.step < steps {
        let before = at.step;
        at = session.step(1000).unwrap();
        assert!(at.step > before, "the run goes on: {before}");
    }
    assert_eq!((at.step, at.checksum.as_str()), (steps, checksum.as_str()));
    assert_eq!(session.input_runs().unwrap().len(), lane.len());
    // From its end the game is the person's again: a step more plays on, live.
    assert_eq!(session.step(5).unwrap().step, steps + 5);

    // The engine's own refusal, in its words: a run of a game that no longer loads.
    let script = folder.join("main.luau");
    let source = std::fs::read_to_string(&script).unwrap();
    std::fs::write(&script, format!("{source}\nlocal broken = = 1\n")).unwrap();
    let refused = session.run_file("tests/whole.run", "play").unwrap_err();
    assert!(refused.message.contains("main.luau"), "{}", refused.message);
    // Refused, the game stands where it stood.
    assert_eq!(session.info().unwrap().step, steps + 5);
    // Not a run: refused without reading anything outside tests.
    assert!(session.run_file("run.toml", "read").is_err());
    assert!(session.run_file("tests/../game.toml", "read").is_err());
}
