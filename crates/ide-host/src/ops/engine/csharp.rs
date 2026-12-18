//! A game's C# scripts read by the C# language server the way the engine compiles them. The
//! engine writes the project it compiles a game's scripts with, and a solution over it, in its
//! own cache (`game.check`'s `csharp.solution`): the engine's API comes from its generator and
//! analyzers there, and the game's folder holds neither. So `csharp-ls` is started on that
//! solution, which gives the list, the hover and the declarations of `World`, `Input` and the
//! rest as the engine's compiler sees them. A folder that is no Coldwave game, or a game with no
//! C# script, starts the server as its definition says.

use std::path::{Path, PathBuf};

use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::{EngineFusionCode, EngineFusionSaid};
use ide_language::LanguageServerConfig;

use crate::Host;

/// The server this applies to, as `languages/csharp.toml` names it.
const SERVER: &str = "csharp-ls";

/// The engine's solution of the game in `root`: as its last check said, else as a check now
/// says (the check writes it). `None` for a folder that is not a game, or a game with no C#.
fn solution(root: &Path) -> Option<PathBuf> {
    if let Some(known) = ide_engine::csharp_solution(root) {
        return Some(known);
    }
    let project = ide_engine::project_file(root)?;
    let scripts = std::fs::read_to_string(&project).ok()?;
    // Only a game that names a C# script has a solution: no check is run for any other.
    if !scripts.contains(".cs\"") {
        return None;
    }
    let frost = super::session::find_frost(None).ok()?;
    ide_engine::check_files(&frost, &project).ok()?;
    ide_engine::csharp_solution(root)
}

/// Starts `csharp-ls` on the engine's solution of the game in `root`, unless the person's own
/// settings already name one.
pub fn configure_server(cfg: &mut LanguageServerConfig, root: &Path) {
    if cfg.name != SERVER || cfg.args.iter().any(|a| a == "--solution" || a == "-s") {
        return;
    }
    if let Some(solution) = solution(root) {
        with_solution(cfg, &solution);
    }
}

fn with_solution(cfg: &mut LanguageServerConfig, solution: &Path) {
    cfg.args.push("--solution".into());
    cfg.args.push(solution.to_string_lossy().into_owned());
}

/// What Fusion, the engine's C# compiler, makes of the game's scripts marked `[FusionCompile]`
/// (`frost fusion inspect`): the module and each loop, four rows at a time or one, none when a
/// line is refused or the engine has no inspector; and which way an export takes each script
/// (`frost check --json`'s `routes`), none from an engine that does not say. Asked of the engine
/// that plays the game, which has C#.
#[command(trust = trusted)]
pub async fn engine_fusion(host: &Host, window: &str, frost_path: Option<String>) -> IdeResult<EngineFusionSaid> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let playing = host.engine.get(host.owner_window(window)).map(|session| session.frost.clone());
    host.blocking(move || {
        let project = ide_engine::project_file(&root)
            .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))?;
        let frost = match playing.filter(|frost| !frost.as_os_str().is_empty()) {
            Some(frost) => frost,
            None => super::find_frost(frost_path.as_deref())?,
        };
        ide_engine::fusion_said(&frost, &project)
    })
    .await
}

/// The code Fusion made of the game's C#, method by method (`frost fusion inspect --functions
/// --json`): each method's WebAssembly as text and the machine code an export makes of it on this
/// computer, with which engine said it. Asked of the engine that plays the game, as
/// [`engine_fusion`] is; it compiles the game's C# again, which takes seconds.
#[command(trust = trusted)]
pub async fn engine_fusion_code(host: &Host, window: &str, frost_path: Option<String>) -> IdeResult<EngineFusionCode> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let playing = host.engine.get(host.owner_window(window)).map(|session| session.frost.clone());
    host.blocking(move || {
        let project = ide_engine::project_file(&root)
            .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))?;
        let frost = match playing.filter(|frost| !frost.as_os_str().is_empty()) {
            Some(frost) => frost,
            None => super::find_frost(frost_path.as_deref())?,
        };
        ide_engine::fusion_code(&frost, &project)
    })
    .await
}

ide_command::domain!(engine_csharp: engine_fusion, engine_fusion_code);

#[cfg(test)]
mod tests {
    use super::*;

    fn server(name: &str, args: &[&str]) -> LanguageServerConfig {
        let mut cfg: LanguageServerConfig =
            toml::from_str(&format!("name = \"{name}\"\ncommand = \"{name}\"")).expect("a server's definition");
        cfg.args = args.iter().map(|a| a.to_string()).collect();
        cfg
    }

    #[test]
    fn csharp_ls_is_started_on_the_solution_the_engine_wrote() {
        let mut cfg = server(SERVER, &[]);
        with_solution(&mut cfg, Path::new("/tmp/frost-csharp/editor/vigil-1/game.slnx"));
        assert_eq!(cfg.args, ["--solution", "/tmp/frost-csharp/editor/vigil-1/game.slnx"]);
    }

    #[test]
    fn another_server_and_a_solution_the_person_named_are_left_as_they_are() {
        let folder = Path::new("/nowhere/a-game-that-is-not-there");
        let mut other = server("rust-analyzer", &[]);
        configure_server(&mut other, folder);
        assert!(other.args.is_empty());
        let mut named = server(SERVER, &["-s", "mine.sln"]);
        configure_server(&mut named, folder);
        assert_eq!(named.args, ["-s", "mine.sln"]);
        // A folder that is no game starts the server as its definition says.
        let mut plain = server(SERVER, &[]);
        configure_server(&mut plain, folder);
        assert!(plain.args.is_empty());
    }
}
