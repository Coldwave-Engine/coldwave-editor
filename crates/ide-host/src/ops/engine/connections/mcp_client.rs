//! A tool on this computer reached over MCP on its standard streams: started, told who the editor
//! is (`initialize`), and asked what it offers (`tools/list`), one JSON message a line over the
//! existing JSON-RPC peer (ide-jsonrpc). No socket: its streams are pipes.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;

/// One tool an MCP server offers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct McpTool {
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
}

const WAIT: Duration = Duration::from_secs(10);

/// Starts `command args` in `cwd` and asks it `tools/list`; it is stopped once it has answered.
pub async fn tools(command: &str, args: &[String], cwd: &Path) -> IdeResult<Vec<McpTool>> {
    let peer = ide_jsonrpc::Peer::spawn_framed(
        command,
        args,
        cwd,
        &[],
        Arc::new(ide_jsonrpc::NoopHandler),
        Box::new(|_| {}),
        ide_jsonrpc::Framing::Lines,
    )
    .map_err(|e| IdeError::invalid(format!("{command} did not start: {e}")))?;
    let asked = async {
        let hello = json!({
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": { "name": "Coldwave", "version": env!("CARGO_PKG_VERSION") },
        });
        let _: Value = peer.request("initialize", hello, None).await?;
        peer.notify("notifications/initialized", json!({}))?;
        let listed: Value = peer.request("tools/list", json!({}), None).await?;
        Ok::<Value, ide_jsonrpc::RpcError>(listed)
    };
    let listed = tokio::time::timeout(WAIT, asked)
        .await
        .map_err(|_| IdeError::unavailable(format!("{command} did not answer tools/list within 10 s")))?
        .map_err(|e| IdeError::invalid(format!("{command} did not answer as an MCP server: {e}")))?;
    peer.kill();
    let tools = listed["tools"].as_array().cloned().unwrap_or_default();
    Ok(tools.into_iter().filter_map(|tool| serde_json::from_value(tool).ok()).collect())
}
