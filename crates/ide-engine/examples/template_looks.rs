//! Draws how a game made from each of an engine's templates looks, as the start screen shows
//! it, into a folder the app carries beside its engine (`looks/`): the start screen then shows
//! them at once instead of having the engine draw them the first time it opens.
//!
//!     cargo run --release -p ide-engine --example template_looks -- FROST OUT
//!
//! `scripts/release-build.ts` runs it on the engine it puts inside the app. A template that
//! cannot be drawn is said and left out: the app draws that one itself, as before.

use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1).map(PathBuf::from);
    let (Some(frost), Some(out)) = (args.next(), args.next()) else {
        eprintln!("usage: template_looks FROST OUT");
        return ExitCode::FAILURE;
    };
    let Some(version) = ide_engine::frost_version(&frost) else {
        eprintln!("{}: no version: not an engine for this machine", frost.display());
        return ExitCode::FAILURE;
    };
    let mut names: Vec<String> = match ide_engine::templates(&frost) {
        Ok(listed) => listed.into_iter().map(|t| t.name).collect(),
        Err(e) => {
            eprintln!("the engine lists no templates: {e}");
            return ExitCode::FAILURE;
        }
    };
    // The start screen's empty game is a template of the engine's too.
    if !names.iter().any(|name| name == "blank") {
        names.push("blank".to_owned());
    }
    let _ = std::fs::remove_dir_all(&out);
    let mut drawn = 0;
    for name in &names {
        match ide_engine::draw_template_look(&frost, name, &out.join(name)) {
            Ok(()) => drawn += 1,
            Err(e) => eprintln!("{name}: not drawn, the app draws it itself: {e}"),
        }
    }
    if std::fs::write(out.join(ide_engine::LOOKS_ENGINE), format!("{version}\n")).is_err() {
        return ExitCode::FAILURE;
    }
    println!("{drawn} of {} template looks drawn with {version}", names.len());
    ExitCode::SUCCESS
}
