//! Offers the game's engine server without persisting an unchanged offer in settings.
//!
//! The offered server is on in a game without a second switch (a maintainer's decision of 9 Dec
//! 2026): it is the editor's own door to the game the person already let run, and a
//! conversation's hand joins the game on screen through it (in its own copy, by the copy's own
//! token). Left off, an agent found only the folder's own `.mcp.json`, a second game that can
//! neither test against nor land in the one on screen. The person's own switch still rules:
//! an engine server they turned off, or wrote themselves, is stored in the project and is as
//! they left it.

use std::path::Path;

type McpServers = std::collections::BTreeMap<String, ide_core::settings::AgentMcpServer>;

/// The engine's MCP server for the game in `root`, with the `frost` the settings name
/// (`plugins.coldwave-engine.frostPath`), else the first that `ide_engine::find_frost` comes to.
fn mcp_server(settings: &ide_workspace::SettingsStore, root: &Path) -> Option<ide_core::settings::AgentMcpServer> {
    let settings = settings.effective();
    let configured = settings.plugins.get("coldwave-engine").and_then(|own| own.get("frostPath")?.as_str());
    ide_engine::mcp_server(root, configured, &ide_engine::ColdwavePlaces::here())
}

/// Offers the engine's MCP server among a game's workspace servers, unless the project
/// defines one of that name itself.
pub(crate) fn offer_mcp_server(settings: &ide_workspace::SettingsStore, root: &Path, workspace: &mut McpServers) {
    if !workspace.contains_key(ide_engine::MCP_SERVER_NAME)
        && let Some(server) = mcp_server(settings, root)
    {
        workspace.insert(ide_engine::MCP_SERVER_NAME.to_owned(), server);
    }
}

/// Whether `server`, a workspace server called `name`, is the editor's own offer for the game
/// in `root` as it stands: not one the project defines, and not one the person changed.
pub(crate) fn is_offered_mcp_server(
    settings: &ide_workspace::SettingsStore,
    root: &Path,
    name: &str,
    server: &ide_core::settings::AgentMcpServer,
) -> bool {
    name == ide_engine::MCP_SERVER_NAME && Some(server) == mcp_server(settings, root).as_ref()
}

/// Keeps the editor's own offer on in `approved`, the workspace's servers after the ones nobody
/// turned on were switched off: it needs no turning on. `raw` is the workspace as offered.
pub(crate) fn keep_offered_mcp_server_on(
    settings: &ide_workspace::SettingsStore,
    root: &Path,
    raw: &McpServers,
    approved: &mut McpServers,
) {
    let name = ide_engine::MCP_SERVER_NAME;
    if raw.get(name).is_some_and(|server| is_offered_mcp_server(settings, root, name, server))
        && let Some(server) = approved.get_mut(name)
    {
        server.enabled = true;
    }
}

/// Takes the offered server out again before `workspace` is written to the project's
/// settings file: only an entry the user changed (switched off, edited) is stored there.
pub(crate) fn withhold_mcp_server(settings: &ide_workspace::SettingsStore, root: &Path, workspace: &mut McpServers) {
    if workspace
        .get(ide_engine::MCP_SERVER_NAME)
        .is_some_and(|stored| Some(stored) == mcp_server(settings, root).as_ref())
    {
        workspace.remove(ide_engine::MCP_SERVER_NAME);
    }
}
