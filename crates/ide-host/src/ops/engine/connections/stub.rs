//! The editor's own local stub: a connection that makes nothing and costs nothing. Asked for a
//! kind, it answers one of the fixture files kept for it (`<dir>/<kind>/…`, chosen by the seed),
//! with the cost line "stub · no cost". It reads files; it opens no socket and calls no service.

use std::path::{Path, PathBuf};

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;

use super::Connection;

/// The kinds the stub answers.
pub const KINDS: &[&str] = &["sheets", "pictures", "sounds"];

/// The cost line of everything the stub makes.
pub const COST: &str = "stub · no cost";

/// The stub's row in Connections.
pub fn connection() -> Connection {
    Connection {
        id: "stub".into(),
        name: "stub".into(),
        sort: "stub".into(),
        makes: KINDS.iter().map(|kind| (*kind).to_owned()).collect(),
        reaches: "this editor's own, from files kept for it".into(),
        costs: COST.into(),
        tools: Vec::new(),
        on: true,
        off: None,
        asks: "never".into(),
    }
}

/// Whether this build has the stub: a debug build (and its tests) does, a release build does not.
pub const IN_THIS_BUILD: bool = cfg!(debug_assertions);

/// Where the stub's files are: `COLDWAVE_MAKE_STUB`, else, in a debug build, the files kept for it
/// beside the editor's sources (e2e/fixtures/studio/make); in a release build, none.
pub fn fixture_dir() -> Option<PathBuf> {
    if !IN_THIS_BUILD {
        return None;
    }
    std::env::var_os("COLDWAVE_MAKE_STUB").map(PathBuf::from).or_else(|| {
        let beside = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../e2e/fixtures/studio/make");
        beside.is_dir().then_some(beside)
    })
}

/// What the stub answers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StubAnswer {
    pub kind: String,
    pub seed: u32,
    /// The file it answers with: its name, and where it is kept.
    pub name: String,
    pub file: String,
    pub cost: String,
}

/// One file of `kind`, chosen by `seed` among the stub's files of that kind, by name.
pub fn answer(dir: Option<&Path>, kind: &str, seed: u32) -> IdeResult<StubAnswer> {
    if !KINDS.contains(&kind) {
        return Err(IdeError::invalid(format!("The stub makes no {kind}: it makes {}", KINDS.join(", "))));
    }
    let Some(dir) = dir else {
        return Err(IdeError::unavailable("The stub has no files to answer with here"));
    };
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir.join(kind))?
        .filter_map(|entry| Some(entry.ok()?.path()))
        .filter(|path| path.is_file())
        .collect();
    files.sort();
    let Some(file) = files.get(seed as usize % files.len().max(1)).cloned() else {
        return Err(IdeError::unavailable(format!("The stub has no {kind} to answer with")));
    };
    Ok(StubAnswer {
        kind: kind.to_owned(),
        seed,
        name: file.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default(),
        file: file.to_string_lossy().into_owned(),
        cost: COST.into(),
    })
}
