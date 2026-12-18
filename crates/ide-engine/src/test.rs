//! The game's own test: `frost test` plays every recorded run of the game ([`game_runs`]: the
//! folder's for game.toml, the one file for another project file) and says of each
//! whether the game still comes to what that file records. When one does not, and the
//! engine could play the game as committed beside it, it names the first step that
//! differs, the first value that differs there and the line of the script that wrote it.
use std::path::{Component, Path};
use std::process::{Command, Stdio};

use ide_core::{IdeError, IdeResult};

use crate::test_result::{EngineTest, EngineTestAccepted, EngineTestRun, EngineTestStretch};
use crate::trial::Wrote;
use crate::types::EngineProblem;

/// Runs `frost test` on the folder of `project` (its `game.toml`): every recorded run of the
/// game. With `write`, the change is meant: what the game comes to now is written into each
/// project file as what it is held to from then on (`frost test --write`), and the pictures
/// of a run whose pictures changed are kept as they are now (`frost check --shots
/// --write-shots`); the answer is then of the game tested again.
pub fn test_files(frost: &Path, project: &Path, write: bool) -> IdeResult<EngineTest> {
    let own = project.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    if write {
        return accept_files(frost, project, &own, true).map(|accepted| accepted.tested);
    }
    let folder = project.parent().unwrap_or(Path::new(""));
    Ok(test_once(frost, folder, &own, &game_runs(&own))?.tested)
}

/// The game's test as the editor asks for it. With `write` it is the person's Accept, and the
/// kept copy of the game in `kept` takes what the engine says that wrote (`trial::keep_written`),
/// so none of it is on trial; whatever else changed stays there. `take` is the person's second
/// word: the run's kept pictures that changed are written over too ([`accept_files`]).
pub fn test_game(frost: &Path, project: &Path, accept: Option<&str>, take: bool, kept: &Path) -> IdeResult<EngineTest> {
    let Some(run) = accept else { return test_files(frost, project, false) };
    let root = project.parent().unwrap_or(Path::new(""));
    let accepted = accept_files(frost, project, run, take)?;
    // Beside a kept picture stand the frame now and what changed: the engine's files, never on trial.
    let mut shots = accepted.shots.clone();
    let pictures = accepted.shots.iter().map(|w| w.path.as_str()).filter(|path| !path.ends_with(".diff.png"));
    for picture in accepted.held.iter().map(String::as_str).chain(pictures.clone()) {
        for path in ["new.png", "diff.png"].map(|end| format!("{}{end}", picture.trim_end_matches("png"))) {
            if root.join(&path).is_file() {
                shots.push(Wrote { path, sha256: None });
            } else {
                let _ = std::fs::remove_file(kept.join(&path));
            }
        }
    }
    crate::trial::keep_written(root, kept, &accepted.runs, &shots, crate::accepted_lines)?;
    let wrote = u32::try_from(pictures.count()).unwrap_or(u32::MAX);
    let said = EngineTestAccepted { run: run.to_owned(), shots: wrote, held: accepted.held.clone() };
    Ok(EngineTest { accepted: Some(said), ..accepted.tested })
}

/// What the engine is asked to test for the game opened with the project file `own`. The
/// game opened with game.toml is tested as the engine tests a folder: game.toml and every
/// other project file there with a `replay`, its recorded runs (`frost test .`). A game opened
/// with another project file (game3d.toml) is that file alone, by name: the folder's runs are
/// game.toml's, and a project file names none of its own yet (a key debug2 is adding).
pub fn game_runs(own: &str) -> Vec<String> {
    vec![if own == "game.toml" { ".".to_owned() } else { own.to_owned() }]
}

/// The person's Accept: the game as it plays now becomes its test (`frost test --write`, then
/// the pictures that changed), with the files the engine says it wrote.
pub struct Accepted {
    pub tested: EngineTest,
    /// The runs' project files whose `replay` line and checkpoints it wrote, relative to the
    /// game's folder ("game.toml").
    pub runs: Vec<Wrote>,
    /// The pictures it wrote ("shots/title.png").
    pub shots: Vec<Wrote>,
    /// The run's kept pictures that changed and were left as they are (r375 on).
    pub held: Vec<String>,
}

/// Accepts the one run `run` (its project file, relative to the game's folder) as the game
/// plays it now, and says which files that wrote with the engine's hash of each (`wrote`, r146
/// on; an older engine's words name them without one). The test it answers is the whole
/// game's again, every run of it.
///
/// An engine that keeps a run's pictures until told otherwise (r375: "HELD") leaves those that
/// changed as they are and names them (`held`), until `take` says the person wants them written
/// over. An engine from before writes them with the run, whatever `take` says.
pub fn accept_files(frost: &Path, project: &Path, run: &str, take: bool) -> IdeResult<Accepted> {
    if !run.ends_with(".toml") || !Path::new(run).components().all(|part| matches!(part, Component::Normal(_))) {
        return Err(IdeError::invalid(format!("{run} is not a run of this game")));
    }
    let folder = project.parent().unwrap_or(Path::new(""));
    let own = project.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    let holds = crate::join::help_says(frost, |help| help.contains("--accept-shots"));
    let write: &[&str] = if take && holds { &["--write", "--accept-shots"] } else { &["--write"] };
    let once = test_with(frost, folder, &own, write, &[run.to_owned()])?;
    // An engine whose `test --write` also writes the pictures that changed (with their
    // `.diff.png`) names them in the same `wrote`: they are the run's shots, not its files.
    let (shots, runs): (Vec<Wrote>, Vec<Wrote>) = once.written.into_iter().partition(|w| w.path.starts_with("shots/"));
    let held = held_pictures(&once.tested.said);
    let mut accepted = Accepted { tested: once.tested, runs, shots, held };
    // "1 of 3 shots changed or new": the engine's words for pictures that are no longer the same.
    for name in once.changed.iter().filter(|_| !holds && !accepted.tested.passed) {
        let asked = self::run(frost, folder, &["check", "--json", "--shots", "--write-shots", name]);
        match asked.ok().and_then(|(printed, _)| wrote_json(&printed)) {
            Some(wrote) => accepted.shots.extend(wrote),
            // An engine that does not take `--json` with `--shots` says them in words.
            None => {
                if let Ok((printed, _)) = self::run(frost, folder, &["check", "--shots", "--write-shots", name]) {
                    accepted.shots.extend(shots_written(&printed));
                }
            }
        }
    }
    accepted.tested = test_once(frost, folder, &own, &game_runs(&own))?.tested;
    Ok(accepted)
}

/// The kept pictures an engine says it left as they were: "HELD: 2 kept pictures changed and
/// were not written over: shots/title.png (step 30; …), shots/won.png (step 60; …)"; from r538,
/// "2 kept pictures changed and were NOT replaced; …", then a line a picture:
/// "  shots/title.png (step 30): new frame …".
fn held_pictures(said: &str) -> Vec<String> {
    let Some((_, held)) = said.split_once("HELD: ").or_else(|| said.split_once(" NOT replaced")) else {
        return Vec::new();
    };
    let named = held.split(" (step ").filter_map(|part| part.split_whitespace().last());
    named.filter(|path| path.ends_with(".png")).map(|path| path.trim_start_matches("./").to_owned()).collect()
}

/// The pictures `frost check --write-shots` says it wrote, in words of an engine before r146:
/// "shots/title.png: written (step 30)".
fn shots_written(printed: &str) -> Vec<Wrote> {
    printed
        .lines()
        .filter_map(|line| line.split_once(": written"))
        .map(|(path, _)| Wrote { path: path.trim().trim_start_matches("./").to_owned(), sha256: None })
        .filter(|wrote| !wrote.path.is_empty())
        .collect()
}

/// A `wrote` list of the engine's JSON, `[{path, sha256}]`; none when the answer has none.
fn wrote_list(said: &serde_json::Value) -> Option<Vec<Wrote>> {
    let wrote = said["wrote"].as_array()?;
    Some(
        wrote
            .iter()
            .filter_map(|file| {
                let path = file["path"].as_str()?.trim_start_matches("./").to_owned();
                Some(Wrote { path, sha256: file["sha256"].as_str().map(str::to_owned) })
            })
            .collect(),
    )
}

/// What a `frost check --json --shots --write-shots` line says it wrote.
fn wrote_json(printed: &str) -> Option<Vec<Wrote>> {
    let said: serde_json::Value = printed.lines().find_map(|line| serde_json::from_str(line.trim()).ok())?;
    wrote_list(&said)
}

/// A run's checksum the engine says it wrote: "2009 steps to run checksum d665…: written (it was c60d…)".
fn written(said: &str) -> bool {
    said.contains(": written")
}

/// What one `frost test` said: the test, the runs whose pictures changed, and the runs whose
/// checksums it wrote.
struct Once {
    tested: EngineTest,
    changed: Vec<String>,
    written: Vec<Wrote>,
}

/// One `frost test` of the folder that writes nothing.
fn test_once(frost: &Path, folder: &Path, own: &str, targets: &[String]) -> IdeResult<Once> {
    test_with(frost, folder, own, &[], targets)
}

/// One `frost test` of the folder with `options` (`--write`), read from its JSON (`--json`) or,
/// from an engine that does not write JSON, from its lines.
fn test_with(frost: &Path, folder: &Path, own: &str, options: &[&str], targets: &[String]) -> IdeResult<Once> {
    let named: Vec<&str> = targets.iter().map(String::as_str).collect();
    let printed = run(frost, folder, &[&["test"], options, &["--json"], &named].concat())?;
    if let Some((tested, changed)) = read_json(&printed.0, folder, own) {
        return Ok(Once { tested, changed, written: written_json(&printed.0) });
    }
    let printed = run(frost, folder, &[&["test"], options, &named].concat())?;
    let tested = read_test(&printed.0, folder, own).ok_or_else(|| untested(&printed.1))?;
    let all = runs(&printed.0);
    let named = |keep: &dyn Fn(bool, &str) -> bool| -> Vec<String> {
        all.iter().filter(|(_, passed, said)| keep(*passed, said)).map(|(name, _, _)| (*name).to_owned()).collect()
    };
    let changed = named(&|passed, said| !passed && said.contains("changed or new"));
    let written = named(&|_, said| written(said)).into_iter().map(|path| Wrote { path, sha256: None }).collect();
    Ok(Once { tested, changed, written })
}

/// What `frost test --write --json` says it wrote: each run's `wrote` with the engine's hashes
/// (r146 on), else the runs whose checksum its words say were written.
fn written_json(printed: &str) -> Vec<Wrote> {
    let Some(said) = printed.lines().find_map(|line| serde_json::from_str::<serde_json::Value>(line.trim()).ok())
    else {
        return Vec::new();
    };
    let Some(runs) = said["runs"].as_array() else { return Vec::new() };
    runs.iter()
        .flat_map(|run| match wrote_list(run) {
            Some(wrote) => wrote,
            None => run["said"]
                .as_str()
                .is_some_and(written)
                .then(|| run["run"].as_str())
                .flatten()
                .map(|name| vec![Wrote { path: name.trim_start_matches("./").to_owned(), sha256: None }])
                .unwrap_or_default(),
        })
        .collect()
}

/// The test in the one line `frost test --json` prints: `{runs: [{run, passed, steps, against,
/// differs, said}], failed}`, each `differs` `{step, until, thing, part, field, now, was,
/// more, written: {kind, file, line, function}, what}`. None when it is not that line (an
/// engine that has no `--json`).
pub fn read_json(printed: &str, folder: &Path, own: &str) -> Option<(EngineTest, Vec<String>)> {
    let said: serde_json::Value = printed.lines().find_map(|line| serde_json::from_str(line.trim()).ok())?;
    let runs = said["runs"].as_array()?;
    let name = |run: &serde_json::Value| run["run"].as_str().unwrap_or_default().trim_start_matches("./").to_owned();
    let failed = runs.iter().filter(|run| run["passed"] != true).count();
    let shown =
        runs.iter().filter(|run| (run["passed"] == true) == (failed == 0)).min_by_key(|run| name(run) != own)?;
    let line_of = |run: &serde_json::Value| -> String {
        let said = run["said"].as_str().unwrap_or_default();
        match (run["passed"] == true, run["differs"].as_object()) {
            (true, _) => said.split_once(" to run checksum").map_or(said, |(steps, _)| steps).to_owned(),
            (false, Some(differs)) => {
                format!("at step {}: {}", differs["step"].as_u64().unwrap_or(0), differs["what"].as_str().unwrap_or(""))
            }
            (false, None) => first_sentence(said),
        }
    };
    let each = runs
        .iter()
        .map(|run| {
            let passed = run["passed"] == true;
            let found = (!passed).then(|| failure(run, folder));
            EngineTestRun {
                run: name(run),
                passed,
                no_replay: no_replay(run),
                line: line_of(run),
                steps: number(&run["steps"]),
                against: run["against"].as_str().map(str::to_owned),
                ..found.map(|found| found.run).unwrap_or_default()
            }
        })
        .collect();
    let changed = runs
        .iter()
        .filter(|run| run["passed"] != true && run["said"].as_str().is_some_and(|said| said.contains("changed or new")))
        .map(name)
        .collect();
    let run = name(shown);
    let passed = shown["passed"] == true;
    let said_text = shown["said"].as_str().unwrap_or_default().to_owned();
    let mut tested = EngineTest {
        passed,
        runs: runs.len() as u32,
        failed: failed as u32,
        no_replay: runs.iter().filter(|run| no_replay(run)).count() as u32,
        own: run == own,
        line: String::new(),
        said: said_text.clone(),
        step: None,
        problem: None,
        each,
        steps: number(&shown["steps"]),
        until: None,
        against: shown["against"].as_str().map(str::to_owned),
        stretch: None,
        reason: None,
        accepted: None,
        took_ms: number(&said["took_ms"]),
        run,
    };
    if passed {
        tested.line = line_of(shown);
        return Some((tested, changed));
    }
    let Failure { words, run: found } = failure(shown, folder);
    let problem = found.problem.map(|problem| match tested.own {
        true => problem,
        false => EngineProblem {
            message: problem.message.replacen("The test fails", &format!("The test of {} fails", tested.run), 1),
            ..problem
        },
    });
    tested.line = words;
    (tested.step, tested.until, tested.stretch, tested.reason) = (found.step, found.until, found.stretch, found.reason);
    tested.problem = problem;
    Some((tested, changed))
}

/// The engine's words for a project file with no recorded run, at the start of what it says of it.
const NOTHING_TO_REPLAY: &str = "nothing to replay";

/// Whether a run of `frost test --json` played nothing: its state says so (`no_replay`, r182 on),
/// or, from an engine before, it passed with the engine's "nothing to replay".
fn no_replay(run: &serde_json::Value) -> bool {
    match run["state"].as_str() {
        Some(state) => state == "no_replay",
        None => run["passed"] == true && run["said"].as_str().is_some_and(|said| said.starts_with(NOTHING_TO_REPLAY)),
    }
}

fn number(value: &serde_json::Value) -> Option<u32> {
    value.as_u64().and_then(|n| u32::try_from(n).ok())
}

/// Where a failing run first differs, read from its line of `frost test --json`: the words to
/// show and the run's step, end, stretch, reason and row.
struct Failure {
    words: String,
    run: EngineTestRun,
}

fn failure(run: &serde_json::Value, folder: &Path) -> Failure {
    let said = run["said"].as_str().unwrap_or_default();
    let differs = &run["differs"];
    let Some(step) = differs["step"].as_u64() else {
        // No step named: the stretch it lies in and why, as fields from an engine that gives them
        // (r144 on), else in its words.
        let stretch = serde_json::from_value(run["stretch"].clone()).ok().or_else(|| self::stretch(said));
        let reason = run["reason"].as_str().map(str::to_owned).or_else(|| reason(said));
        let first = first_sentence(said);
        let message = format!("The test fails: {first}");
        let problem =
            EngineProblem { file: None, line: None, message, code: None, error: true, entity: None, nil: None };
        return Failure {
            words: first,
            run: EngineTestRun { stretch, reason, problem: Some(problem), ..Default::default() },
        };
    };
    let what = differs["what"].as_str().unwrap_or_default().replace("the entity ", "the thing ");
    // A line of a script is the place to go; a scene line or a system is the project's.
    let written = &differs["written"];
    let place = (written["kind"] == "script")
        .then(|| Some((folder.join(written["file"].as_str()?), number(&written["line"])?.saturating_sub(1))))
        .flatten();
    let (file, line) = place.map(|(file, line)| (file.to_string_lossy().into_owned(), line)).unzip();
    let message = format!("The test fails at step {step}: {what}");
    let problem = EngineProblem { file, line, message, code: None, error: true, entity: None, nil: None };
    let run = EngineTestRun {
        step: u32::try_from(step).ok(),
        until: number(&differs["until"]),
        problem: Some(problem),
        ..Default::default()
    };
    Failure { words: what, run }
}

/// The stretch "between step 0 and step 256" a failure with no step named lies in.
fn stretch(said: &str) -> Option<EngineTestStretch> {
    let rest = &said[said.find("between step ")? + "between step ".len()..];
    let number = |text: &str| -> Option<(u32, usize)> {
        let digits = text.find(|c: char| !c.is_ascii_digit()).unwrap_or(text.len());
        Some((text[..digits].parse().ok()?, digits))
    };
    let (from, used) = number(rest)?;
    let rest = rest[used..].strip_prefix(" and step ")?;
    let (to, _) = number(rest)?;
    Some(EngineTestStretch { from, to })
}

/// Why the engine named no step, when it says: "The game as accepted cannot say where: its
/// step 0 fails", without how the game was accepted or the error's advice.
fn reason(said: &str) -> Option<String> {
    let start = said.find("The game as accepted")?;
    let sentence = &said[start..];
    let sentence = sentence.split_once(". ").map_or(sentence, |(first, _)| first).trim_end_matches('.');
    Some(sentence.replace(" (by `frost test --write`)", ""))
}

/// The engine's first sentence of a failure, without the advice for a command line after it
/// nor the checksums it compared, which say nothing to a person.
fn first_sentence(said: &str) -> String {
    let first = said.split_once(". ").map_or(said, |(first, _)| first).trim_end_matches('.');
    let first = first.split_once(": `").map_or(first, |(first, _)| first);
    first.split_once(": the run checksum").map_or(first, |(first, _)| first).to_owned()
}

/// What the tool printed, and what it said on its error stream, run in `folder`.
fn run(frost: &Path, folder: &Path, args: &[&str]) -> IdeResult<(String, String)> {
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command).args(args.iter().filter(|arg| !arg.is_empty()));
    command.current_dir(folder).stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let cannot =
        |e: std::io::Error| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display()));
    let child = command.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(cannot)?;
    // The test plays every recorded run beside the game on screen: the game comes first.
    crate::children::behind_the_game(&child);
    let output = child.wait_with_output().map_err(cannot)?;
    Ok((String::from_utf8_lossy(&output.stdout).into_owned(), String::from_utf8_lossy(&output.stderr).into_owned()))
}

fn untested(said: &str) -> IdeError {
    IdeError::unavailable(format!("The engine tool did not test the game. {}", crate::check::last_words(said)))
}

/// Each run in what the tool printed: its project file relative to the folder, whether it
/// passed, and what the engine said of it. A file with no recorded run (r182's
/// `./game.toml: no recorded run: nothing to replay …`) is one of them, not failed, and said to
/// have nothing to replay.
fn runs(printed: &str) -> Vec<(&str, bool, &str)> {
    printed
        .lines()
        .filter_map(|line| {
            let (at, ok) = [(": FAILED: ", false), (": ok: ", true), (": no recorded run: ", true)]
                .into_iter()
                .filter_map(|(word, ok)| line.find(word).map(|at| (at, (word, ok))))
                .min_by_key(|(at, _)| *at)?;
            let (name, said) = (&line[..at], &line[at + ok.0.len()..]);
            Some((name.trim_start_matches("./"), ok.1, said))
        })
        .collect()
}

/// The test in what the tool printed for the game's folder: one line a run,
/// `./game.toml: ok: …` or `./game-pad.toml: FAILED: …`. `own` is the name of the project
/// file the editor plays, beside the others in `folder`. The run shown is the first that
/// failed, the editor's own first; with none failed, the editor's own.
pub fn read_test(printed: &str, folder: &Path, own: &str) -> Option<EngineTest> {
    let runs = runs(printed);
    let failed = runs.iter().filter(|(_, passed, _)| !passed).count();
    let is_own = |name: &str| name == own;
    let shown =
        runs.iter().filter(|(_, passed, _)| *passed == (failed == 0)).min_by_key(|(name, _, _)| !is_own(name))?;
    let (name, passed, said) = *shown;
    let base = EngineTest {
        passed,
        runs: runs.len() as u32,
        failed: failed as u32,
        no_replay: runs.iter().filter(|(_, passed, said)| *passed && said.starts_with(NOTHING_TO_REPLAY)).count()
            as u32,
        run: name.to_owned(),
        own: is_own(name),
        line: said.to_owned(),
        said: said.to_owned(),
        step: None,
        problem: None,
        each: runs
            .iter()
            .map(|(name, passed, said)| EngineTestRun {
                run: (*name).to_owned(),
                passed: *passed,
                no_replay: *passed && said.starts_with(NOTHING_TO_REPLAY),
                // A passing run in its steps: its checksum is for a command line.
                line: if *passed {
                    said.split_once(" to run checksum").map_or(*said, |(steps, _)| steps).to_owned()
                } else {
                    run_line(said, folder)
                },
                stretch: if *passed { None } else { stretch(said) },
                ..Default::default()
            })
            .collect(),
        steps: None,
        until: None,
        against: None,
        stretch: None,
        reason: None,
        accepted: None,
        took_ms: None,
    };
    if passed {
        return Some(base);
    }
    let (mut stretch_found, mut reason_found) = (None, None);
    let (step, line, problem) = match finding(said, folder) {
        Some((step, what, problem)) => (Some(step), what, problem),
        None => {
            // The first sentence says what differs; the rest is advice for a command line.
            let first = first_sentence(said);
            stretch_found = stretch(said);
            reason_found = reason(said);
            let problem = EngineProblem {
                file: None,
                line: None,
                message: format!("The test fails: {first}"),
                code: None,
                error: true,
                entity: None,
                nil: None,
            };
            (None, first, problem)
        }
    };
    // Another recording of the game: its row says which.
    let problem = match base.own {
        true => problem,
        false => EngineProblem {
            message: problem.message.replacen("The test fails", &format!("The test of {name} fails"), 1),
            ..problem
        },
    };
    Some(EngineTest { line, step, problem: Some(problem), stretch: stretch_found, reason: reason_found, ..base })
}

/// A failed run in one line: the step it first differs at and what differs there, else the
/// engine's first sentence.
fn run_line(said: &str, folder: &Path) -> String {
    match finding(said, folder) {
        Some((step, what, _)) => format!("at step {step}: {what}"),
        None => first_sentence(said),
    }
}

/// The step the run first differs at, what differs there, and the row to show for it, from either wording:
/// "… the run first differs at step 109: hero.Hero.vx is 90.0 and was 100.0 (3 more values
/// differ there); last written by script main.luau:486 in draw, called from …." and
/// "at step 109 hero.Hero.vx is 90.0 and was 100.0; last written by script main.luau:486 in step. …".
fn finding(said: &str, folder: &Path) -> Option<(u32, String, EngineProblem)> {
    const AT: &str = "at step ";
    let rest = &said[said.find(AT)? + AT.len()..];
    let digits = rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len());
    let step: u32 = rest[..digits].parse().ok()?;
    let rest = rest[digits..].trim_start_matches(':').trim_start();
    const BY: &str = "; last written by ";
    let (what, writer) = match rest.split_once(BY) {
        Some((what, writer)) => (what, Some(writer)),
        // No writer: the sentence ends at the first full stop that ends a word.
        None => (rest.split_once(". ").map_or(rest.trim_end_matches('.'), |(what, _)| what), None),
    };
    if what.is_empty() {
        return None;
    }
    // "script main.luau:486 in draw, …": the file is all before the first colon with a number after it.
    let place = writer.and_then(|writer| writer.strip_prefix("script ")).and_then(|place| {
        place.match_indices(':').find_map(|(colon, _)| {
            let after = &place[colon + 1..];
            let digits = after.find(|c: char| !c.is_ascii_digit()).unwrap_or(after.len());
            let line: u32 = after[..digits].parse().ok()?;
            Some((folder.join(&place[..colon]).to_string_lossy().into_owned(), line.saturating_sub(1)))
        })
    });
    // In the editor a game is made of things.
    let what = what.replace("the entity ", "the thing ");
    let message = format!("The test fails at step {step}: {what}");
    let (file, line) = place.unzip();
    Some((step, what, EngineProblem { file, line, message, code: None, error: true, entity: None, nil: None }))
}

/// Whether `name` can name a test: letters, digits, `-` and `_`, as the engine names a shot.
pub fn test_name_ok(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The files a test named `name` is kept in, in the game's folder: the keys of its run
/// (`tests/NAME.run`) and the project file that plays them and holds what they come to (`NAME.toml`).
pub fn test_files_of(folder: &Path, name: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    (folder.join("tests").join(format!("{name}.run")), folder.join(format!("{name}.toml")))
}

/// A run played from the game's start, as a test: what [`save_test`] keeps.
pub struct NewTest<'a> {
    pub name: &'a str,
    /// The keys of every step, as `input.history` writes them (`recording = [...]`).
    pub recording: &'a str,
    pub steps: u32,
    /// The scene the run started in when it is not the project's own.
    pub scene: Option<&'a str>,
    /// Steps to keep a picture of, besides the end.
    pub shots: &'a [u32],
}

/// Keeps the run as a test of the game named `name`: its keys in `tests/NAME.run`, and beside
/// the game's project file `NAME.toml`, the same game playing them, which `frost test` finds with
/// the others and holds to what the run comes to now (`frost test --write`), with a picture at
/// each step of `shots` and at the end (`frost check --shots --write-shots`). A name already
/// taken is refused, and nothing is written. Answers the game's tests run again.
pub fn save_test(frost: &Path, project: &Path, test: &NewTest) -> IdeResult<EngineTest> {
    save_test_from(frost, project, test, None)
}

/// An existing recording stays where it is; only its new test project is written.
pub(crate) fn save_test_from(
    frost: &Path,
    project: &Path,
    test: &NewTest,
    source: Option<&str>,
) -> IdeResult<EngineTest> {
    let name = test.name;
    if !test_name_ok(name) {
        return Err(IdeError::invalid("A test's name is letters, digits, - and _, with no spaces."));
    }
    if test.steps == 0 {
        return Err(IdeError::invalid("Nothing was played: a test needs at least one step."));
    }
    let folder = project.parent().unwrap_or(Path::new(""));
    let (run_file, test_file) = test_files_of(folder, name);
    if (source.is_none() && run_file.exists()) || test_file.exists() || name == "game" {
        return Err(IdeError::invalid(format!("There is a test named {name} already.")));
    }
    if let Some(source) = source {
        let path = crate::run_file::run_path(folder, source)?;
        if std::fs::read_to_string(path)? != test.recording {
            return Err(IdeError::invalid("The recorded run changed while it was being named. Open it again."));
        }
    }
    let text = std::fs::read_to_string(project)
        .map_err(|e| IdeError::not_found(format!("Cannot read {}: {e}", project.display())))?;
    let mut table: toml::Table =
        toml::from_str(&text).map_err(|e| IdeError::invalid(format!("Cannot read the project file: {e}")))?;
    if let Some(scene) = test.scene {
        table.insert("scene".into(), toml::Value::String(scene.to_owned()));
    }
    // Held to what it comes to once `frost test --write` has played it: never by hand. The
    // engine writes it into a `replay = { … }` line at the top, as its reference has it.
    for key in ["replay", "checkpoints", "work", "shots"] {
        table.remove(key);
    }
    let mut steps: Vec<u32> = test.shots.iter().copied().filter(|step| *step > 0 && *step < test.steps).collect();
    steps.sort_unstable();
    steps.dedup();
    let shots: Vec<String> = steps
        .iter()
        .enumerate()
        .map(|(i, step)| format!("{{ name = \"{name}-{}\", step = {step} }}", i + 1))
        .chain(std::iter::once(format!("{{ name = \"{name}-end\", step = {} }}", test.steps)))
        .collect();
    let head = format!(
        "replay = {{ steps = {}, checksum = \"{}\" }}\nshots = [{}]\n",
        test.steps,
        "0".repeat(16),
        shots.join(", ")
    );
    let input = table.entry("input").or_insert_with(|| toml::Value::Table(toml::Table::new()));
    let Some(input) = input.as_table_mut() else {
        return Err(IdeError::invalid("The project file's [input] is not a table."));
    };
    // The run's keys, and the saves it starts from, are the run file's.
    input.remove("saves");
    let recording_path = source.map(str::to_owned).unwrap_or_else(|| format!("tests/{name}.run"));
    input.insert("recording".into(), toml::Value::String(recording_path.clone()));
    let project_text = format!(
        "# The test {name}: the game playing the run kept in {recording_path}, held to what it comes to.\n{head}{}",
        toml::to_string(&table).map_err(|e| IdeError::internal(format!("Cannot write the test: {e}")))?
    );
    std::fs::create_dir_all(folder.join("tests")).map_err(|e| IdeError::permission_denied(e.to_string()))?;
    if source.is_none() {
        std::fs::write(&run_file, test.recording).map_err(|e| IdeError::permission_denied(e.to_string()))?;
    }
    let written = std::fs::write(&test_file, project_text).map_err(|e| IdeError::permission_denied(e.to_string()));
    let file = format!("{name}.toml");
    // The checksum first, then the pictures, then the test as `frost test` will run it: it passes.
    let held = written
        .and_then(|()| run(frost, folder, &["test", "--write", &file]))
        .and_then(|_| run(frost, folder, &["check", "--shots", "--write-shots", &file]))
        .and_then(|_| run(frost, folder, &["test", &file]))
        .and_then(|(printed, said)| {
            runs(&printed).into_iter().any(|(run, passed, _)| run == file && passed).then_some(()).ok_or_else(|| {
                IdeError::invalid(format!(
                    "The engine could not hold the test to its run. {}",
                    crate::check::last_words(&format!("{printed}\n{said}"))
                ))
            })
        });
    if let Err(e) = held {
        // Nothing half made is left behind.
        drop(std::fs::remove_file(&test_file));
        if source.is_none() {
            drop(std::fs::remove_file(&run_file));
        }
        return Err(e);
    }
    test_files(frost, project, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The game's test runs behind the game on screen: lower than the editor, which the game is not.
    #[cfg(unix)]
    #[test]
    fn the_test_runs_at_a_lower_priority_than_the_editor() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let tool = dir.path().join("frost");
        let own = rustix::process::getpriority_process(None).unwrap();
        let behind = (own + crate::children::BEHIND).min(20);
        // It says its priority once that is the one asked for, or as it is after five seconds.
        let says = format!(
            "#!/bin/sh\nfor i in $(seq 50); do now=$(ps -o nice= -p $$); [ $now -eq {behind} ] && break; sleep 0.1; done\necho $now\n"
        );
        std::fs::write(&tool, says).unwrap();
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (said, _) = run(&tool, dir.path(), &["test", "--json", "."]).unwrap();
        let nice: i32 = said.trim().parse().unwrap();
        assert_eq!(nice, behind);
    }

    #[test]
    fn the_pictures_an_engine_held_are_read_from_its_words() {
        let said = "3509 steps to run checksum 45ec: written (it was a1c8). HELD: 2 kept pictures changed and were not written over: shots/mid-level.png (step 1960; the frame now: shots/mid-level.new.png; what changed: shots/mid-level.diff.png), shots/beacon.png (step 3509; the frame now: shots/beacon.new.png). A kept picture is the owner's";
        assert_eq!(held_pictures(said), ["shots/mid-level.png", "shots/beacon.png"]);
        assert!(held_pictures("2009 steps to run checksum d665: written (it was c60d)").is_empty());
        // r538, word for word.
        let said = "2 kept pictures changed and were NOT replaced; the run was written\n  3509 steps to run checksum 45ecc14607d18092: written (it was a1c8d2c55f03d320), kept as accepted in ./.frost/accepted/game\n  shots/mid-level.png (step 1960): new frame shots/mid-level.new.png, difference shots/mid-level.diff.png\n  shots/beacon.png (step 3509): new frame shots/beacon.new.png, difference shots/beacon.diff.png\n  look at them; if the change is meant, accept them: frost test --write --accept-shots game.toml";
        assert_eq!(held_pictures(said), ["shots/mid-level.png", "shots/beacon.png"]);
    }

    #[test]
    fn a_file_with_no_recorded_run_is_neither_passed_nor_failed_in_either_form() {
        // r182, word for word: the state names it, and the counts keep it out of `passed`.
        let json = r#"{"failed":0,"no_replay":1,"passed":1,"runs":[{"passed":true,"run":"./game.toml","said":"nothing to replay (no `replay` in the project)","state":"no_replay","steps":null},{"passed":true,"run":"./pad.toml","said":"120 steps to run checksum ab","state":"passed","steps":120}],"took_ms":0}"#;
        let (tested, _) = read_json(json, Path::new("/g"), "game.toml").unwrap();
        assert_eq!((tested.runs, tested.failed, tested.no_replay), (2, 0, 1));
        assert_eq!(tested.each.iter().map(|run| run.no_replay).collect::<Vec<_>>(), [true, false]);
        // An engine before the state: its words say it.
        let before = json.replace(r#""state":"no_replay","#, "").replace(r#""state":"passed","#, "");
        let (tested, _) = read_json(&before, Path::new("/g"), "game.toml").unwrap();
        assert_eq!((tested.no_replay, tested.each[0].no_replay, tested.each[1].no_replay), (1, true, false));
        // Its lines, r182's and the one before.
        for printed in [
            "./game.toml: no recorded run: nothing to replay (no `replay` in the project)\ntested 1 game: 1 has no recorded run\n",
            "./game.toml: ok: nothing to replay (no `replay` in the project)\ntested 1 game: all passed\n",
        ] {
            let tested = read_test(printed, Path::new("/g"), "game.toml").expect(printed);
            assert_eq!((tested.runs, tested.failed, tested.no_replay), (1, 0, 1), "{printed}");
            assert!(tested.each[0].no_replay && tested.line.starts_with("nothing to replay"), "{tested:?}");
        }
    }

    #[test]
    fn the_time_the_test_took_is_the_engines_own_when_it_says() {
        let line = r#"{"failed":0,"runs":[{"passed":true,"run":"game.toml","said":"2124 steps to run checksum ac03, 2 shots the same","steps":2124}],"took_ms":131}"#;
        let (tested, _) = read_json(line, Path::new("/g"), "game.toml").unwrap();
        assert_eq!(tested.took_ms, Some(131));
        let older = line.replace(r#","took_ms":131"#, "");
        assert_eq!(read_json(&older, Path::new("/g"), "game.toml").unwrap().0.took_ms, None);
    }

    #[test]
    fn the_folders_runs_are_game_tomls_and_another_project_file_is_tested_alone() {
        assert_eq!(game_runs("game.toml"), ["."]);
        assert_eq!(game_runs("game3d.toml"), ["game3d.toml"]);
    }

    const OLD: &str = "./game.toml: FAILED: the game first goes another way between step 0 and step 256: the run checksum there is f9c9de22780b7cc2, and `checkpoints` says 3bc3443af7e4ed70. If the change is meant, `frost test --write` writes the new ones. Beside the game as committed (git HEAD), the run first differs at step 109: hero.Hero.vx is 90.0 and was 100.00001 (3 more values differ there); last written by script main.luau:486 in draw, called from main.luau:571 in step.\ntested 1 game: 1 failed\n";
    const NEW: &str = "./game.toml: FAILED: at step 131 ball.Transform.x is 131.5 and was 131.0; last written by script lib/go.luau:5 in step. That is the first step that differs from the game as committed (git HEAD 1a2b3c4). If the change is meant, `frost test --write` writes the new checksums.\n";

    #[test]
    fn a_failure_names_the_step_the_value_and_the_line_in_both_wordings() {
        let folder = Path::new("/g");
        let old = read_test(OLD, folder, "game.toml").unwrap();
        assert!(!old.passed && old.own);
        assert_eq!((old.runs, old.failed, old.run.as_str()), (1, 1, "game.toml"));
        assert_eq!(old.step, Some(109));
        let row = old.problem.unwrap();
        assert_eq!(row.file.as_deref(), Some(folder.join("main.luau").to_str().unwrap()));
        assert_eq!(row.line, Some(485));
        assert_eq!(
            row.message,
            "The test fails at step 109: hero.Hero.vx is 90.0 and was 100.00001 (3 more values differ there)"
        );
        assert_eq!(old.line, "hero.Hero.vx is 90.0 and was 100.00001 (3 more values differ there)");

        let new = read_test(NEW, folder, "game.toml").unwrap();
        assert_eq!(new.step, Some(131));
        let row = new.problem.unwrap();
        assert_eq!(row.file.as_deref(), Some(folder.join("lib/go.luau").to_str().unwrap()));
        assert_eq!(row.line, Some(4));
        assert_eq!(row.message, "The test fails at step 131: ball.Transform.x is 131.5 and was 131.0");
    }

    #[test]
    fn a_finding_with_no_script_and_a_failure_with_no_finding_are_rows_of_the_project() {
        let folder = Path::new("/g");
        let scene = "./game.toml: FAILED: at step 4 the entity coin (e9.0) is there and was not; last written by scene level.toml:12. That is the first step.";
        let got = read_test(scene, folder, "game.toml").unwrap();
        assert_eq!(got.step, Some(4));
        let row = got.problem.unwrap();
        assert_eq!((row.file, row.line), (None, None));
        assert_eq!(row.message, "The test fails at step 4: the thing coin (e9.0) is there and was not");

        let bare = "./game.toml: FAILED: step 2124 has world checksum 0a1b, and `replay` says 5361. If the change is meant, `frost test --write` writes the new one.";
        let got = read_test(bare, folder, "game.toml").unwrap();
        assert_eq!(got.step, None);
        assert_eq!(got.line, "step 2124 has world checksum 0a1b, and `replay` says 5361");
        assert_eq!(
            got.problem.unwrap().message,
            "The test fails: step 2124 has world checksum 0a1b, and `replay` says 5361"
        );

        // What to type at a command line is not said in the editor.
        let shots = "./game.toml: FAILED: 3509 steps to run checksum 17ad, 1 of 3 shots changed or new: `frost check --shots ./game.toml` lists them. The world is the same.";
        let got = read_test(shots, folder, "game.toml").unwrap();
        assert_eq!(got.line, "3509 steps to run checksum 17ad, 1 of 3 shots changed or new");
    }

    #[test]
    fn of_several_runs_the_one_shown_is_the_editors_own_when_it_fails_and_the_count_is_of_all() {
        let folder = Path::new("/g");
        let printed = "./a.toml: ok: 60 steps to run checksum aa\n./game-pad.toml: FAILED: at step 7 x.T.x is 1.0 and was 2.0; last written by script go.luau:3 in step.\n  printed: hello\n./game.toml: FAILED: at step 131 ball.Transform.x is 131.5 and was 131.0; last written by script go.luau:5 in step.\n./sub/game.toml: ok: 9 steps\ntested 4 games: 2 failed\n";
        let got = read_test(printed, folder, "game.toml").unwrap();
        assert_eq!((got.runs, got.failed, got.passed), (4, 2, false));
        assert_eq!((got.run.as_str(), got.own, got.step), ("game.toml", true, Some(131)));
        // Every run, in the engine's order, in one line each.
        let each: Vec<_> = got.each.iter().map(|r| (r.run.as_str(), r.passed, r.line.as_str())).collect();
        assert_eq!(
            each,
            [
                ("a.toml", true, "60 steps"),
                ("game-pad.toml", false, "at step 7: x.T.x is 1.0 and was 2.0"),
                ("game.toml", false, "at step 131: ball.Transform.x is 131.5 and was 131.0"),
                ("sub/game.toml", true, "9 steps"),
            ]
        );

        // Only another run fails: it is shown, and it is not the one the editor plays.
        let printed = printed.replace("./game.toml: FAILED: at step 131", "./game.toml: ok: at step 131");
        let got = read_test(&printed, folder, "game.toml").unwrap();
        assert_eq!((got.runs, got.failed), (4, 1));
        assert_eq!((got.run.as_str(), got.own, got.step), ("game-pad.toml", false, Some(7)));
        assert_eq!(got.problem.unwrap().message, "The test of game-pad.toml fails at step 7: x.T.x is 1.0 and was 2.0");
    }

    #[test]
    fn the_engines_json_names_the_runs_length_the_step_and_where_the_difference_ends() {
        let folder = Path::new("/g");
        let printed = r#"{"failed":2,"runs":[{"against":"accepted","differs":{"field":"vx","more":3,"now":70.0,"part":"Hero","step":108,"thing":"hero","until":null,"was":80.00001,"what":"hero.Hero.vx is 70.0 and was 80.00001","written":{"file":"main.luau","function":"draw","kind":"script","line":505}},"passed":false,"run":"./game-pad.toml","said":"at step 108 hero.Hero.vx is 70.0 ...","steps":3509},{"against":"accepted","differs":{"field":"vx","more":0,"now":70.0,"part":"Hero","step":112,"thing":"hero","until":400,"was":80.0,"what":"hero.Hero.vx is 70.0 and was 80.0","written":{"file":"main.luau","function":"draw","kind":"script","line":505}},"passed":false,"run":"./game.toml","said":"at step 112 ... 1 of 3 shots changed or new","steps":3509}]}"#;
        let (got, changed) = read_json(printed, folder, "game.toml").unwrap();
        // The run the editor plays is the one told of, though another failed first.
        assert_eq!((got.run.as_str(), got.own, got.runs, got.failed), ("game.toml", true, 2, 2));
        assert_eq!(
            (got.step, got.until, got.steps, got.against.as_deref()),
            (Some(112), Some(400), Some(3509), Some("accepted"))
        );
        assert_eq!(got.line, "hero.Hero.vx is 70.0 and was 80.0");
        let row = got.problem.unwrap();
        assert_eq!((row.file.as_deref(), row.line), (Some("/g/main.luau"), Some(504)));
        assert_eq!(row.message, "The test fails at step 112: hero.Hero.vx is 70.0 and was 80.0");
        assert_eq!(got.each[0].line, "at step 108: hero.Hero.vx is 70.0 and was 80.00001");
        assert_eq!((got.each[0].step, got.each[1].step), (Some(108), Some(112)));
        assert_eq!(changed, ["game.toml"]);

        // Passing: the steps, and the run's line without its checksum.
        let passed = r#"{"failed":0,"runs":[{"against":null,"differs":null,"passed":true,"run":"./game.toml","said":"3509 steps to run checksum 17ad, 3 shots the same","steps":3509}]}"#;
        let (got, _) = read_json(passed, folder, "game.toml").unwrap();
        assert!(got.passed && got.problem.is_none() && got.steps == Some(3509));
        assert_eq!(got.line, "3509 steps");
        // Not the JSON line: an engine that has no `--json`.
        assert!(read_json("./game.toml: ok: 3509 steps\ntested 1 game: all passed\n", folder, "game.toml").is_none());
    }

    /// What r124 printed for Ballast with three saved runs failing after a change, whose
    /// accepted copy cannot be played (recorded, not written by hand): no step anywhere, only
    /// the stretch the checkpoints bound, so the editor has no step to go to and says the
    /// engine's first sentence.
    #[test]
    fn three_runs_failing_with_no_step_named_are_told_in_the_engines_first_sentence() {
        let printed = include_str!("../tests/fixtures/frost-test-r124-three-fail.json");
        let (got, _) = read_json(printed, Path::new("/g"), "game.toml").unwrap();
        assert_eq!((got.runs, got.failed, got.passed, got.own), (4, 3, false, true));
        assert_eq!(
            (got.step, got.until, got.against.as_deref(), got.steps),
            (None, None, Some("checkpoints"), Some(2009))
        );
        assert_eq!(got.line, "the game first goes another way between step 0 and step 256");
        let row = got.problem.unwrap();
        assert_eq!((row.file, row.line), (None, None));
        // Where it lies, and why the engine could not say more, for the card and the Differs row.
        assert_eq!(got.stretch, Some(EngineTestStretch { from: 0, to: 256 }));
        assert_eq!(got.reason.as_deref(), Some("The game as accepted cannot say where: its step 0 fails"));
        // Each failing run, as its own row, with where it differs.
        assert!(
            got.each
                .iter()
                .filter(|run| !run.passed)
                .all(|run| run.stretch == Some(EngineTestStretch { from: 0, to: 256 }) && run.step.is_none())
        );
        assert_eq!(row.message, "The test fails: the game first goes another way between step 0 and step 256");
        // Each run in one line: the failing ones in that sentence, the passing one in its steps.
        let each: Vec<_> = got.each.iter().map(|r| (r.run.as_str(), r.passed)).collect();
        assert_eq!(each, [("game.toml", false), ("glow.toml", true), ("t1.toml", false), ("t2.toml", false)]);
        assert_eq!(got.each[1].line, "30 steps");
    }

    #[test]
    fn an_accepted_copy_from_an_older_engine_is_a_stretch_with_the_engines_reason() {
        // r132 on a copy r124 accepted (kept with no run.toml): still only the stretch, and why.
        let printed = include_str!("../tests/fixtures/frost-test-r132-old-copy.json");
        let (got, _) = read_json(printed, Path::new("/g"), "game.toml").unwrap();
        assert_eq!((got.step, got.stretch), (None, Some(EngineTestStretch { from: 0, to: 256 })));
        assert_eq!(
            got.reason.as_deref(),
            Some(
                "The game as accepted was kept without run.toml, which it reads (an older `frost` kept no recording), so it cannot be played again to say where"
            )
        );
        assert_eq!(got.line, "the game first goes another way between step 0 and step 256");
    }

    #[test]
    fn once_accepted_again_each_failing_run_names_its_step_and_the_line_that_wrote_it() {
        // The same game and change after `frost test --write` with r132 (the copy keeps run.toml).
        let printed = include_str!("../tests/fixtures/frost-test-r132-after.json");
        let (got, _) = read_json(printed, Path::new("/g"), "game.toml").unwrap();
        assert_eq!((got.runs, got.failed), (4, 3));
        assert_eq!((got.step, got.until, got.against.as_deref()), (Some(32), None, Some("accepted")));
        assert_eq!((got.stretch.as_ref(), got.reason.as_deref()), (None, None));
        assert_eq!(got.line, "hero.Mover.vx is -90.0 and was -80.0");
        let row = got.problem.unwrap();
        assert_eq!((row.file.as_deref(), row.line), (Some("/g/main.luau"), Some(391)));
        assert_eq!(row.message, "The test fails at step 32: hero.Mover.vx is -90.0 and was -80.0");
        let failing: Vec<_> =
            got.each.iter().filter(|run| !run.passed).map(|run| (run.run.as_str(), run.step)).collect();
        assert_eq!(failing, [("game.toml", Some(32)), ("t1.toml", Some(32)), ("t2.toml", Some(32))]);
    }

    #[test]
    fn an_accept_names_the_runs_and_pictures_it_wrote_in_the_engines_words() {
        // r132's `frost test --write --json` on the three-run game: three checksums written, one as it was.
        let paths = |wrote: Vec<Wrote>| wrote.into_iter().map(|w| (w.path, w.sha256)).collect::<Vec<_>>();
        let printed = include_str!("../tests/fixtures/frost-test-r132-write.json");
        let none = |path: &str| (path.to_owned(), None);
        assert_eq!(paths(written_json(printed)), [none("game.toml"), none("t1.toml"), none("t2.toml")]);
        let shots = "checked 27 files: no problems\nshots/title.png: written (step 30)\nshots/out.png: written (step 2009)\nwrote 2 shots\n";
        assert_eq!(paths(shots_written(shots)), [none("shots/title.png"), none("shots/out.png")]);
    }

    #[test]
    fn an_accept_names_what_it_wrote_with_the_engines_hash_of_each() {
        // r151's `frost test --write --json ./t1.toml` and `frost check --json --shots --write-shots`.
        let printed = include_str!("../tests/fixtures/frost-test-r151-write.json");
        let run = written_json(printed);
        assert_eq!(run.len(), 1);
        assert_eq!(run[0].path, "t1.toml");
        assert_eq!(run[0].sha256.as_deref(), Some("09d1e82bd4a393628af4bff4c49be4687dc25bd243bab41912b4c93847f62546"));
        let shots = wrote_json(include_str!("../tests/fixtures/frost-check-r151-write-shots.json")).unwrap();
        assert_eq!(shots.len(), 10);
        assert_eq!(shots[0].path, "shots/title.png");
        assert!(shots.iter().all(|w| w.sha256.as_ref().is_some_and(|h| h.len() == 64)));
        // An answer with no `wrote` (an older engine) says nothing here, and its words are read instead.
        assert_eq!(wrote_json(r#"{"errors":0,"problems":[]}"#), None);
    }

    #[test]
    fn a_game_that_passes_says_so_and_no_line_of_the_game_is_no_answer() {
        let got = read_test(
            "./game.toml: ok: 3509 steps to run checksum b7cc\ntested 1 game: all passed\n",
            Path::new("/g"),
            "game.toml",
        )
        .unwrap();
        assert!(got.passed && got.problem.is_none() && got.own);
        assert_eq!((got.runs, got.failed), (1, 0));
        assert_eq!(got.line, "3509 steps to run checksum b7cc");
        assert!(read_test("tested 0 games\n", Path::new("/g"), "game.toml").is_none());
    }
}
