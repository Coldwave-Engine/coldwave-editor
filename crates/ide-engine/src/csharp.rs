//! A game in C# on an engine built without it: the engine refuses it (E0482) and says to take
//! its download with C#. The editor looks for that engine where a person who has it keeps it,
//! and plays that one game with it, only when it is the same engine (its `frost --version` is the
//! pinned one's word for word: another revision is another game, its checksums its own).

use crate::Session;
use ide_core::IdeResult;
use std::path::{Path, PathBuf};

/// The engine's word for a game whose scripts are C# on a build without it.
pub const NO_CSHARP: &str = "E0482";

/// The places an engine with C# may be, the likeliest first, none of them `frost` itself: the
/// `FROST_BIN` a developer names; `bin/frost-cs` in the game's folder or a folder above it (a game's
/// repository that carries its engine); the release with C# beside this one
/// (`coldwave-…-csharp/frost` next to `coldwave-…/frost`); `frost-cs` on PATH. Only files that are there.
pub fn csharp_candidates(frost: &Path, project: &Path, env_frost: Option<&str>, path: Option<&str>) -> Vec<PathBuf> {
    let name = |stem: &str| if cfg!(windows) { format!("{stem}.exe") } else { stem.to_owned() };
    let mut found: Vec<PathBuf> = Vec::new();
    if let Some(named) = env_frost.map(str::trim).filter(|v| !v.is_empty()) {
        found.push(PathBuf::from(named));
    }
    for dir in project.ancestors().skip(1) {
        found.push(dir.join("bin").join(name("frost-cs")));
    }
    if let (Some(folder), Some(release)) = (frost.parent(), frost.parent().and_then(Path::parent))
        && let Some(stem) = folder.file_name().and_then(|n| n.to_str())
    {
        found.push(release.join(format!("{stem}-csharp")).join(name("frost")));
    }
    if let Some(path) = path {
        for dir in std::env::split_paths(path) {
            found.push(dir.join(name("frost-cs")));
        }
    }
    let mut seen = Vec::new();
    found
        .into_iter()
        .filter(|file| file.is_file() && file.as_path() != frost)
        .filter(|file| {
            let key = std::fs::canonicalize(file).unwrap_or_else(|_| file.clone());
            let fresh = !seen.contains(&key);
            seen.push(key);
            fresh
        })
        .collect()
}

/// The candidates that are the same engine as `frost`: its version line, word for word, but
/// for the words that say what a build has (`+csharp +dotnet` at the line's end), which are
/// the very thing the two differ in.
pub fn same_engine(frost: &Path, candidates: &[PathBuf], version: impl Fn(&Path) -> Option<String>) -> Vec<PathBuf> {
    let Some(pinned) = version(frost) else { return Vec::new() };
    let pinned = without_features(&pinned).to_owned();
    candidates
        .iter()
        .filter(|c| version(c).as_deref().map(without_features) == Some(pinned.as_str()))
        .cloned()
        .collect()
}

/// A version line without the features a build names after it: `frost 0.0.1 r422 (commit …,
/// source …) +csharp +dotnet` is `frost 0.0.1 r422 (commit …, source …)`.
fn without_features(line: &str) -> &str {
    let mut kept = line.trim_end();
    while let Some((before, last)) = kept.rsplit_once(' ') {
        let named = last.strip_prefix('+').is_some_and(|word| {
            !word.is_empty() && word.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        });
        if !named {
            break;
        }
        kept = before.trim_end();
    }
    kept
}

/// Starts the game with `frost`; a game in C# that `frost` was built without (E0482) is started
/// with the same engine built with C#, where one is found (`csharp_candidates`), and that game
/// is then played by it, as the session says (its `frost`). Without one, the engine's refusal
/// stands, and the window says what plays the game.
pub fn start_game(frost: &Path, project: &Path) -> IdeResult<Session> {
    match Session::start(frost, project) {
        Err(refused) if refused.message.contains(NO_CSHARP) => {
            let path = std::env::var("PATH").ok();
            let env_frost = std::env::var("FROST_BIN").ok();
            let candidates = csharp_candidates(frost, project, env_frost.as_deref(), path.as_deref());
            for other in same_engine(frost, &candidates, crate::frost_version) {
                if let Ok(session) = Session::start(&other, project) {
                    return Ok(session);
                }
            }
            Err(refused)
        }
        started => started,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(file: &Path) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, b"").unwrap();
    }

    #[test]
    fn looks_in_the_games_repository_beside_the_release_and_on_path_in_that_order() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let frost = root.join("engines/coldwave-r289-macos/frost");
        touch(&frost);
        let beside = root.join("engines/coldwave-r289-macos-csharp/frost");
        touch(&beside);
        let repo = root.join("world");
        let carried = repo.join("bin/frost-cs");
        touch(&carried);
        let project = repo.join("harbor/harbor.toml");
        touch(&project);
        let on_path = root.join("tools/frost-cs");
        touch(&on_path);
        let named = root.join("dev/frost");
        touch(&named);
        let path = std::env::join_paths([root.join("tools")]).unwrap();
        let found = csharp_candidates(&frost, &project, Some(named.to_str().unwrap()), path.to_str());
        assert_eq!(found, vec![named, carried, beside, on_path]);
    }

    #[test]
    fn leaves_out_what_is_not_there_and_frost_itself() {
        let dir = tempfile::tempdir().unwrap();
        let frost = dir.path().join("bin/frost-cs");
        touch(&frost);
        let project = dir.path().join("game/game.toml");
        touch(&project);
        // FROST_BIN names this very engine; nothing else is there.
        assert!(csharp_candidates(&frost, &project, Some(frost.to_str().unwrap()), None).is_empty());
    }

    #[test]
    fn plays_a_game_only_with_the_same_engine_never_another_revision() {
        let [frost, same, older] = ["frost", "same", "older"].map(PathBuf::from);
        let version = |file: &Path| {
            Some(match file.to_str().unwrap() {
                "older" => "0.0.1 r281 (commit 1111, source 2222)".to_owned(),
                _ => "0.0.1 r289 (commit 81e5253ccd10, source 386173fd22c5102c)".to_owned(),
            })
        };
        assert_eq!(same_engine(&frost, &[older, same.clone()], version), vec![same]);
    }

    #[test]
    fn the_release_with_csharp_is_the_same_engine_though_its_version_names_what_it_has() {
        let plain = "frost 0.0.1 r422 (commit 96108b31ad18, source eb3c4f4356ab8ec3)";
        let version = |file: &Path| match file.to_str() {
            Some("plain") => Some(plain.to_owned()),
            Some("csharp") => Some(format!("{plain} +csharp +dotnet")),
            Some("older") => {
                Some("frost 0.0.1 r414 (commit 79078e79de8f, source e3ae1c9428fc8d0d) +csharp +dotnet".to_owned())
            }
            _ => None,
        };
        let candidates = [PathBuf::from("older"), PathBuf::from("csharp"), PathBuf::from("gone")];
        assert_eq!(same_engine(Path::new("plain"), &candidates, version), vec![PathBuf::from("csharp")]);
        assert_eq!(without_features("frost 0.0.1 r422 (a +b)"), "frost 0.0.1 r422 (a +b)");
    }
}
