//! The connections file: `connections.toml` in the editor's own settings folder. It names the MCP
//! servers a person added, with the tools each answered when it was added. It never holds a key.

use std::path::{Path, PathBuf};

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};

/// Where the connections are kept: in the editor's own settings folder, beside its other settings.
pub fn connections_file(config_dir: &Path) -> PathBuf {
    config_dir.join("connections.toml")
}

/// An MCP server a person added.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct McpServer {
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// As `tools/list` answered when it was added.
    #[serde(default)]
    pub tools: Vec<String>,
    #[serde(default)]
    pub makes: Vec<String>,
}

/// A real service a person named (its row only: this version has no client for any service, and
/// reads and keeps no key).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Service {
    pub name: String,
    #[serde(default)]
    pub makes: Vec<String>,
    /// Its price line, as the person wrote it from the service's own words.
    #[serde(default)]
    pub price: String,
}

/// The real-service switch: off unless the owner turned it on.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Real {
    #[serde(default)]
    pub on: bool,
}

/// The file as kept.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Kept {
    #[serde(default)]
    pub real: Real,
    #[serde(default)]
    pub mcp: Vec<McpServer>,
    #[serde(default)]
    pub service: Vec<Service>,
    /// What each game has spent through real services, by its folder: nothing, in this version.
    #[serde(default)]
    pub spent: std::collections::BTreeMap<String, String>,
}

/// Writes the file as kept.
pub fn write(file: &Path, kept: &Kept) -> IdeResult<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let text = toml::to_string_pretty(kept).map_err(|e| IdeError::internal(e.to_string()))?;
    std::fs::write(file, format!("# The editor's connections. Keys are never kept here.\n{text}"))?;
    Ok(())
}

pub fn read(file: &Path) -> IdeResult<Kept> {
    match std::fs::read_to_string(file) {
        Ok(text) => toml::from_str(&text)
            .map_err(|e| IdeError::invalid(format!("{} is not a connections file: {e}", file.display()))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Kept::default()),
        Err(e) => Err(e.into()),
    }
}

/// Adds a server, or puts it in place of one of the same name.
pub fn add(file: &Path, server: McpServer) -> IdeResult<()> {
    let mut kept = read(file)?;
    kept.mcp.retain(|one| one.name != server.name);
    kept.mcp.push(server);
    write(file, &kept)
}
