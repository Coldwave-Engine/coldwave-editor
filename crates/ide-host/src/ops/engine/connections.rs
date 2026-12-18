//! Connections: what the editor and its agents may ask to make pictures, sheets, sounds and the
//! rest: the editor's own local stub (`stub`: fixture files chosen by seed, "stub · no cost"; in a
//! debug build only), tools on this computer reached over MCP on their standard streams
//! (`mcp_client`), the real services a person named (their rows only: off behind the real-service
//! switch, which only the owner turns on, and with no client in this version), and Blender (asks
//! every time; not called). Nothing here opens a socket or calls a service (`tests` proves it,
//! the switch off and a real service named); no key is read or kept.
//!
//! Where the connections are kept: one file, `connections.toml`, in the editor's own settings
//! folder (`Host::config_dir`, beside its other settings), behind `connections_file`.

pub mod config;
pub mod mcp_client;
pub mod stub;

use ide_command::command;
use ide_core::IdeResult;
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::Host;

/// One connection, as Settings › Connections lists it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub id: String,
    pub name: String,
    /// "stub" (the editor's own), or "mcp" (a tool on this computer over MCP).
    pub sort: String,
    /// The kinds it makes: "sheets", "pictures", "sounds", …
    pub makes: Vec<String>,
    /// How it reaches the editor, in words.
    pub reaches: String,
    /// What a request costs, as its line says it.
    pub costs: String,
    /// The tools it offers, as `tools/list` answered when it was added (MCP).
    pub tools: Vec<String>,
    /// Whether it can be asked now.
    pub on: bool,
    /// Why it cannot, in words, when it is off.
    pub off: Option<String>,
    /// When it asks the person first: "never", "every time".
    pub asks: String,
}

/// Every connection, and where they are kept.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Connections {
    /// The connections file: in the editor's own settings folder.
    pub file: String,
    pub connections: Vec<Connection>,
    /// Whether the real-service switch is on. Off unless the owner turned it on.
    pub real: bool,
    /// What the window's game has spent through real services.
    pub spent: String,
    /// Whether this build has the editor's own stub (a debug build), and it has its files.
    pub stub: bool,
}

/// Why a real service cannot be asked: the switch off, or (on) no client in this version.
pub fn real_refusal(real: bool, name: &str) -> String {
    if real {
        format!("No client for {name} is built in this version of the editor: nothing is sent.")
    } else {
        "Off: the real-service switch is off, and nothing is sent until the owner turns it on.".into()
    }
}

/// Blender: a tool on this computer the editor would reach over MCP. It asks every time, and is
/// not called in this version.
pub fn blender() -> Connection {
    Connection {
        id: "blender".into(),
        name: "Blender".into(),
        sort: "local".into(),
        makes: vec!["models".into(), "rigs".into()],
        reaches: "a tool on this computer, over MCP".into(),
        costs: "free".into(),
        tools: Vec::new(),
        on: false,
        off: Some("Off: Blender asks every time, and this version of the editor does not call it.".into()),
        asks: "every time".into(),
    }
}

/// The services the editor names as connectors, with what each makes. Their rows only: no client
/// for any of them is built in this version, and no key is read or kept.
pub const SERVICES: &[(&str, &[&str])] =
    &[("fal", &["sheets", "pictures", "sounds"]), ("OpenRouter", &["pictures"]), ("Meshy", &["models"])];

/// A real service's price line when the person has not written the service's own.
pub const PRICE_UNREAD: &str = "the service's own price, said before each ask";

/// The rows of the connections kept in `kept`: the stub when its files are there (`stub_dir`),
/// the services the editor names and those the person named, each MCP server, and Blender.
pub fn rows(kept: &config::Kept, stub_dir: Option<&std::path::Path>) -> Vec<Connection> {
    let mut all = Vec::new();
    if stub_dir.is_some() {
        all.push(stub::connection());
    }
    let named = SERVICES
        .iter()
        .filter(|(name, _)| !kept.service.iter().any(|s| s.name.eq_ignore_ascii_case(name)))
        .map(|(name, makes)| config::Service {
            name: (*name).into(),
            makes: makes.iter().map(|m| (*m).into()).collect(),
            price: String::new(),
        });
    let services: Vec<config::Service> = named.chain(kept.service.iter().cloned()).collect();
    all.extend(services.iter().map(|service| Connection {
        id: format!("service:{}", service.name),
        name: service.name.clone(),
        sort: "service".into(),
        makes: service.makes.clone(),
        reaches: "a service on the network".into(),
        costs: if service.price.is_empty() { PRICE_UNREAD.into() } else { service.price.clone() },
        tools: Vec::new(),
        on: false,
        off: Some(real_refusal(kept.real.on, &service.name)),
        asks: "every time".into(),
    }));
    all.extend(kept.mcp.iter().map(|server| Connection {
        id: format!("mcp:{}", server.name),
        name: server.name.clone(),
        sort: "mcp".into(),
        makes: server.makes.clone(),
        reaches: "an MCP server you added".into(),
        costs: "free".into(),
        tools: server.tools.clone(),
        on: true,
        off: None,
        asks: "never".into(),
    }));
    all.push(blender());
    all
}

/// Every connection: the stub (in a debug build), the real services named (off), each MCP server
/// added, and Blender (off); where they are kept, the switch, and what the window's game spent.
#[command(trust = always)]
pub async fn connections_list(host: &Host, window: &str) -> IdeResult<Connections> {
    let file = config::connections_file(&host.config_dir);
    let game = host.project(window).ok().map(|project| project.root.to_string_lossy().into_owned());
    host.blocking(move || {
        let kept = config::read(&file)?;
        let dir = stub::fixture_dir();
        let spent = game.and_then(|game| kept.spent.get(&game).cloned()).unwrap_or_else(|| "0.00".into());
        Ok(Connections {
            file: file.to_string_lossy().into_owned(),
            connections: rows(&kept, dir.as_deref()),
            real: kept.real.on,
            spent,
            stub: dir.is_some(),
        })
    })
    .await
}

/// Turns the real-service switch on or off: the owner's choice. On, a real service still sends
/// nothing in this version: it has no client.
#[command(trust = trusted)]
pub async fn connections_real(host: &Host, window: &str, on: bool) -> IdeResult<bool> {
    host.require_trust(window)?;
    let file = config::connections_file(&host.config_dir);
    host.blocking(move || {
        let mut kept = config::read(&file)?;
        kept.real.on = on;
        config::write(&file, &kept)?;
        Ok(on)
    })
    .await
}

/// Asks a real service: refused in words, always, and nothing sent. With the switch off it says
/// so; on, that no client is built in this version.
#[command(trust = always)]
pub async fn connection_real_ask(host: &Host, name: String) -> IdeResult<()> {
    let file = config::connections_file(&host.config_dir);
    host.blocking(move || {
        let kept = config::read(&file)?;
        Err(ide_core::IdeError::invalid(real_refusal(kept.real.on, &name)))
    })
    .await
}

/// Asks the stub for one file of `kind`, chosen by `seed`: what "Try it" shows. Changes nothing.
#[command(trust = always)]
pub async fn connection_try(host: &Host, kind: String, seed: u32) -> IdeResult<stub::StubAnswer> {
    let dir = stub::fixture_dir();
    host.blocking(move || stub::answer(dir.as_deref(), &kind, seed)).await
}

/// Starts the MCP server `command args` on this computer and asks it `tools/list`: what it would
/// offer. Nothing is added.
#[command(trust = trusted)]
pub async fn connection_mcp_tools(
    host: &Host,
    window: &str,
    command: String,
    args: Vec<String>,
) -> IdeResult<Vec<mcp_client::McpTool>> {
    host.require_trust(window)?;
    mcp_client::tools(&command, &args, &host.config_dir).await
}

/// Adds the MCP server `name`: asked `tools/list` first, and kept with what it answered.
#[command(trust = trusted)]
pub async fn connection_mcp_add(
    host: &Host,
    window: &str,
    name: String,
    command: String,
    args: Vec<String>,
) -> IdeResult<Connection> {
    host.require_trust(window)?;
    let tools = mcp_client::tools(&command, &args, &host.config_dir).await?;
    let file = config::connections_file(&host.config_dir);
    let names: Vec<String> = tools.iter().map(|tool| tool.name.clone()).collect();
    let server = config::McpServer { name: name.clone(), command, args, tools: names.clone(), makes: Vec::new() };
    host.blocking(move || config::add(&file, server)).await?;
    Ok(Connection {
        id: format!("mcp:{name}"),
        name,
        sort: "mcp".into(),
        makes: Vec::new(),
        reaches: "an MCP server you added".into(),
        costs: "free".into(),
        tools: names,
        on: true,
        off: None,
        asks: "never".into(),
    })
}

ide_command::domain!(
    engine_connections: connections_list,
    connection_try,
    connection_mcp_tools,
    connection_mcp_add,
    connections_real,
    connection_real_ask
);

#[cfg(test)]
mod tests;
