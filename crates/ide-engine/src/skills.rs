//! The engine's own skills for agents, in a game: its catalog (`frost skills --list --json`) and
//! one added or removed (`frost skills add|remove NAME --json`). The engine decides what is new,
//! newer or edited, and writes or removes only files still as it wrote them. It has two families:
//! the reference skills, and the ones that port a game from another engine (`--port`); here they
//! are one list, every file named from the game's folder.

use std::path::Path;
use std::process::{Command, Stdio};

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;

/// Where the engine writes skills when it is given no folder.
const FOLDER: &str = ".claude/skills/";

/// How a skill stands in this game: not here, as the engine has it, behind it, or edited here.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EngineSkillStatus {
    New,
    Same,
    Newer,
    Edited,
}

/// A skill the engine offers: its name, what it is for, its files from the game's folder.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineSkill {
    pub name: String,
    pub description: String,
    pub files: Vec<String>,
    pub status: EngineSkillStatus,
}

/// What an add or a remove did: the files written (or removed), and those kept because they were
/// edited here.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineSkillFiles {
    pub written: Vec<String>,
    pub kept: Vec<String>,
}

/// The engine's skills as they stand in the game's folder `root`, both families.
pub fn skills(frost: &Path, root: &Path) -> IdeResult<Vec<EngineSkill>> {
    Ok(families(frost, root)?.into_iter().map(|(_, skill)| skill).collect())
}

/// Adds the skill `name` to the game, or writes the engine's newer files for it.
pub fn add_skill(frost: &Path, root: &Path, name: &str) -> IdeResult<EngineSkillFiles> {
    change(frost, root, "add", name)
}

/// Removes the files the engine wrote for the skill `name`; an edited one is kept.
pub fn remove_skill(frost: &Path, root: &Path, name: &str) -> IdeResult<EngineSkillFiles> {
    change(frost, root, "remove", name)
}

/// Each skill, with whether it is one of the port family.
fn families(frost: &Path, root: &Path) -> IdeResult<Vec<(bool, EngineSkill)>> {
    let mut all = Vec::new();
    for port in [false, true] {
        let mut args = vec!["--list", "--json"];
        if port {
            args.push("--port");
        }
        let mut family: Vec<EngineSkill> = read(&run(frost, root, &args)?)?;
        for skill in &mut family {
            skill.files = skill.files.iter().map(|file| from_game(file)).collect();
        }
        all.extend(family.into_iter().map(|skill| (port, skill)));
    }
    Ok(all)
}

fn change(frost: &Path, root: &Path, what: &str, name: &str) -> IdeResult<EngineSkillFiles> {
    // Only a name the catalog has is ever given to the tool.
    let port = families(frost, root)?
        .into_iter()
        .find_map(|(port, skill)| (skill.name == name).then_some(port))
        .ok_or_else(|| IdeError::not_found(format!("The engine has no skill named {name}")))?;
    let mut args = vec![what, name, "--json"];
    if port {
        args.push("--port");
    }
    let mut done: EngineSkillFiles = read(&run(frost, root, &args)?)?;
    for files in [&mut done.written, &mut done.kept] {
        *files = files.iter().map(|file| from_game(file)).collect();
    }
    Ok(done)
}

/// A file as the game's folder names it: the engine names some from its own folder of skills.
fn from_game(file: &str) -> String {
    if file.starts_with(FOLDER) { file.to_owned() } else { format!("{FOLDER}{file}") }
}

fn read<T: for<'de> Deserialize<'de>>(text: &str) -> IdeResult<T> {
    // CLI diagnostics belong on stderr. Accept the final JSON answer as well when a tool
    // reports progress on stdout before its result; never combine stderr with the answer.
    serde_json::from_str(text)
        .or_else(|_| serde_json::from_str(text.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or("")))
        .map_err(|e| {
            IdeError::new(ide_core::error::ErrorKind::Protocol, format!("The engine's skills do not read: {e}"))
        })
}

fn run(frost: &Path, root: &Path, args: &[&str]) -> IdeResult<String> {
    let mut command = Command::new(frost);
    let said = crate::children::limit_env(&mut command)
        .arg("skills")
        .args(args)
        .current_dir(root)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display())))?;
    if said.status.success() {
        return Ok(String::from_utf8_lossy(&said.stdout).into_owned());
    }
    let refused = String::from_utf8_lossy(&said.stderr);
    let line = refused.lines().next().unwrap_or("The engine refused").trim_start_matches("frost skills: ");
    Err(IdeError::unavailable(line.to_owned()))
}

#[cfg(test)]
#[path = "skills/tests.rs"]
mod tests;
