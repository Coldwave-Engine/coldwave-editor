//! A script that fails on a value that has none names it, against the real engine: the
//! expression as written, how it was used and the key, so that the editor can say it in a
//! person's words (frame M7). Skipped when the engine's tool is not at hand.

use ide_engine::{EngineNil, EngineWrote, Session};

mod common;
use common::{frost, rectangle_game};

#[test]
fn a_step_that_indexes_a_value_with_none_names_it_in_the_refusal() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let script = dir.path().join("demo.luau");
    let good = std::fs::read_to_string(&script).unwrap();
    // From its 11th step the script reads a field of a table it never made.
    let failing = good.replacen(
        "function step(dt)\n",
        "function step(dt)\n    state.n = (state.n or 0) + 1\n    if state.n > 10 then local hp = state.boss.hp end\n",
        1,
    );
    std::fs::write(&script, &failing).unwrap();
    // Not attached: a failing step is refused, and the refusal is the problem the Game card says.
    let session = Session::start(&frost, &project).unwrap();
    let refused = session.step(30).unwrap_err();
    assert!(refused.message.starts_with("E0302"), "{}", refused.message);
    let problem = session.refusal().expect("the engine names where the script stopped");
    let nil = problem.nil.expect("the engine names the value that had none");
    assert_eq!(
        nil,
        EngineNil {
            name: "state.boss".into(),
            how: "index".into(),
            key: Some("hp".into()),
            op: None,
            also: Vec::new(),
            // Never given a value: no value since step 0, and no line took one away.
            since: Some(0),
            last_written: None,
        }
    );
}

/// The engine names a value an operator was given, and the line that last wrote it, since
/// r417 (the first this ran against). The frame's game: a lever, in a
/// library, lets the speed go at one step, and the hero multiplies by it at a later one.
#[test]
fn a_step_that_fails_on_arithmetic_names_the_value_its_operator_and_the_line_that_last_wrote_it() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let write = |name: &str, text: &str| std::fs::write(dir.path().join(name), text).unwrap();
    write("game.toml", "scene = \"s.toml\"\nscripts = [\"hero.luau\"]\nlibraries = [\"lever.luau\"]\n");
    write("s.toml", "[ball]\nTransform = { x = 0, y = 0 }\n");
    write("lever.luau", "local lever = {}\nfunction lever.pull(kept)\n    kept.speed = nil\nend\nreturn lever\n");
    write(
        "hero.luau",
        "local lever = library(\"lever.luau\")
function step(dt)
    state.n = (state.n or 0) + 1
    if state.n == 1 then state.speed = 4 end
    if state.n == 5 then lever.pull(state) end
    local move = 2
    if state.n == 9 then
        local vx = move * state.speed
    end
end
",
    );
    let session = Session::start(&frost, &dir.path().join("game.toml")).unwrap();
    let refused = session.step(30).unwrap_err();
    // The engine's sentence now ends with the name: it is matched by its start, never whole.
    assert!(
        refused.message.starts_with("E0302 hero.luau line 8: attempt to perform arithmetic (mul) on number and nil"),
        "{}",
        refused.message
    );
    let problem = session.refusal().expect("the engine names where the script stopped");
    assert_eq!(problem.line, Some(7));
    let lever = dir.path().join("lever.luau").to_string_lossy().into_owned();
    assert_eq!(
        problem.nil,
        Some(EngineNil {
            name: "state.speed".into(),
            how: "arithmetic".into(),
            key: None,
            op: Some("mul".into()),
            also: Vec::new(),
            since: Some(5),
            // The library's line the script called, 0-based as the editor counts lines.
            last_written: Some(EngineWrote { name: "lever.luau".into(), file: lever, line: 2, step: 5 }),
        })
    );
}

/// A comparison names its value, and a value that never was there has
/// no line that wrote it.
#[test]
fn a_comparison_names_its_value_and_one_never_written_has_no_writer() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = rectangle_game(dir.path());
    let script = dir.path().join("demo.luau");
    let good = std::fs::read_to_string(&script).unwrap();
    let failing = good.replacen(
        "function step(dt)\n",
        "function step(dt)\n    state.n = (state.n or 0) + 1\n    if state.n > 10 then\n        if state.best > 0 then print(1) end\n    end\n",
        1,
    );
    std::fs::write(&script, &failing).unwrap();
    let session = Session::start(&frost, &project).unwrap();
    assert!(session.step(30).is_err());
    let nil = session.refusal().expect("a refusal").nil.expect("the value is named");
    assert_eq!(
        (nil.name.as_str(), nil.how.as_str(), nil.op.as_deref(), nil.since, nil.last_written),
        ("state.best", "compare", Some(">"), Some(0), None)
    );
    assert!(nil.also.is_empty());
    // Two comparisons on one line: the engine names the first and lists the other as one it
    // may have been (it is the other here: state.n has a value). The editor then says both,
    // and keeps no step for the one named.
    let either = good.replacen(
        "function step(dt)\n",
        "function step(dt)\n    state.n = (state.n or 0) + 1\n    if state.n > 10 and state.best > 0 then print(1) end\n",
        1,
    );
    std::fs::write(&script, &either).unwrap();
    let session = Session::start(&frost, &project).unwrap();
    assert!(session.step(30).is_err());
    let nil = session.refusal().expect("a refusal").nil.expect("a value is named");
    assert_eq!((nil.name.as_str(), nil.also, nil.since), ("state.n", vec!["state.best".to_owned()], None));
}
