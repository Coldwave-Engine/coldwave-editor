//! The engine's skills in the window's game: its catalog, and one added, updated or removed
//! (`ide_engine::skills`). The engine in use may be one the project's settings name, so none of
//! it is run in a folder that is not trusted.

use std::path::PathBuf;

use ide_command::command;
use ide_core::IdeResult;
use ide_engine::{EngineSkill, EngineSkillFiles};

use super::session::find_frost;
use crate::Host;

/// The engine the settings name, else the first found, and the game's folder.
fn game(host: &Host, window: &str) -> IdeResult<(Option<String>, PathBuf)> {
    host.require_trust(window)?;
    let project = host.project(window)?;
    super::game_project(&project.root)?;
    let settings = project.settings.effective();
    let configured = settings.plugins.get("coldwave-engine").and_then(|own| own.get("frostPath")?.as_str());
    Ok((configured.map(str::to_owned), project.root.clone()))
}

/// The skills the engine has for agents, each with how it stands in this game.
#[command(trust = trusted)]
pub async fn engine_skills_list(host: &Host, window: &str) -> IdeResult<Vec<EngineSkill>> {
    let (configured, root) = game(host, window)?;
    host.blocking(move || ide_engine::skills(&find_frost(configured.as_deref())?, &root)).await
}

/// Adds these skills to the game, or writes the engine's newer files for them. A file edited here
/// is kept and named.
#[command(trust = trusted)]
pub async fn engine_skills_install(host: &Host, window: &str, names: Vec<String>) -> IdeResult<EngineSkillFiles> {
    let (configured, root) = game(host, window)?;
    host.blocking(move || {
        let frost = find_frost(configured.as_deref())?;
        let mut done = EngineSkillFiles::default();
        for name in &names {
            let one = ide_engine::add_skill(&frost, &root, name)?;
            done.written.extend(one.written);
            done.kept.extend(one.kept);
        }
        Ok(done)
    })
    .await
}

/// Removes the files the engine wrote for a skill; a file edited here is kept and named.
#[command(trust = trusted)]
pub async fn engine_skills_remove(host: &Host, window: &str, name: String) -> IdeResult<EngineSkillFiles> {
    let (configured, root) = game(host, window)?;
    host.blocking(move || ide_engine::remove_skill(&find_frost(configured.as_deref())?, &root, &name)).await
}

ide_command::domain!(engine_skills: engine_skills_list, engine_skills_install, engine_skills_remove);
