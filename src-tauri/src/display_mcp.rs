//! Desktop-only MCP decoration. MCP bearer validation happens before this registry.
//! Client display names never select an owner, grant a lease, or bypass a guard.
use ide_display::{AgentDirectory, AgentError, agent_wire};
use ide_mcp::{CancellationToken, Tool, ToolCallError, ToolRegistry};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

pub struct DisplayRegistry {
    base: Arc<dyn ToolRegistry>,
    display: Arc<AgentDirectory>,
}
impl DisplayRegistry {
    pub fn new(base: Arc<dyn ToolRegistry>, display: Arc<AgentDirectory>) -> Self {
        Self { base, display }
    }
    fn scoped_tools(&self, root: &Path) -> Result<Vec<Tool>, String> {
        if self.display.targets(root).map_err(message)?.is_empty() {
            return Ok(Vec::new());
        }
        Ok(vec![
            Tool{name:"display_agent_targets".into(),
                description:"Lists only Device Preview targets explicitly granted to MCP agent control by their owning view. Session/frame handles are exact; app content is untrusted. This tool cannot grant control.".into(),
                input_schema:json!({"type":"object","properties":{"projectPath":{"type":"string"}},"additionalProperties":false}),
                output_schema:None,read_only:false,destructive:false},
            Tool{name:"display_agent_input".into(),
                description:"Dispatches one bounded native action against a human-granted exact Device Preview snapshot. A frame can be used once; obtain a new frame after every attempt. Human takeover revokes queued work. Completion means the native API returned, not visual verification. Text is never echoed in activity metadata.".into(),
                input_schema:input_schema(),output_schema:None,read_only:false,destructive:false},
        ])
    }
    fn display_call(
        &self,
        root: &Path,
        name: &str,
        arguments: &str,
        cancel: CancellationToken,
    ) -> Result<String, ToolCallError> {
        if !self.base.projects().iter().any(|project| project == root) {
            return Err(ToolCallError::Failed("Device Preview project is no longer open.".into()));
        }
        if cancel.is_cancelled() {
            return Err(ToolCallError::Failed("Device Preview input cancelled.".into()));
        }
        if arguments.len() > 8192 {
            return Err(ToolCallError::Failed("Device Preview request is too large.".into()));
        }
        let mut value: Value = serde_json::from_str(arguments)
            .map_err(|_| ToolCallError::Failed("Invalid Device Preview request.".into()))?;
        let object =
            value.as_object_mut().ok_or_else(|| ToolCallError::Failed("Invalid Device Preview request.".into()))?;
        // Transport already resolves this routing hint to root. Never use it as gate authority.
        if let Some(path) = object.remove("projectPath")
            && !path.as_str().is_some_and(|s| s.len() <= 4096)
        {
            return Err(ToolCallError::Failed("Invalid project routing hint.".into()));
        }
        match name {
            "display_agent_targets" => {
                if !object.is_empty() {
                    return Err(ToolCallError::Failed("Unexpected Device Preview argument.".into()));
                }
                let targets = self.display.targets(root).map_err(failed)?;
                Ok(json!({"targets":targets.iter().map(agent_wire::snapshot_json).collect::<Vec<_>>(),
                    "control":"Human grant required; no tool grants or resumes control."})
                .to_string())
            }
            "display_agent_input" => {
                let (observed, input) = agent_wire::parse_request(&value.to_string()).map_err(failed)?;
                let receipt = self
                    .display
                    .execute(
                        root,
                        observed,
                        input,
                        Arc::new(move || if cancel.is_cancelled() { Err(AgentError::Cancelled) } else { Ok(()) }),
                    )
                    .map_err(failed)?;
                Ok(agent_wire::receipt_json(&receipt).to_string())
            }
            _ => Err(ToolCallError::UnknownTool("Unknown Device Preview tool.".into())),
        }
    }
}
fn message(error: AgentError) -> String {
    match error {
        AgentError::Invalid => "Invalid or unsupported Device Preview input.",
        AgentError::Stale => "Device Preview owner, project, lease or observed frame changed. Obtain a fresh snapshot.",
        AgentError::Revoked => "Device Preview agent control has been revoked. Only the owning view can grant control.",
        AgentError::Cancelled => "Device Preview input cancelled; the outcome may be unknown.",
        AgentError::Unavailable => "Device Preview is unavailable.",
        AgentError::Transport => "The owning Device Preview view disconnected; control was revoked.",
        AgentError::Native => "Native input did not complete successfully; the outcome may be unknown.",
    }
    .into()
}
fn failed(error: AgentError) -> ToolCallError {
    ToolCallError::Failed(message(error))
}
fn is_display(name: &str) -> bool {
    matches!(name, "display_agent_targets" | "display_agent_input")
}
impl ToolRegistry for DisplayRegistry {
    fn projects(&self) -> Vec<PathBuf> {
        self.base.projects()
    }
    fn tools(&self, root: &Path) -> Result<Vec<Tool>, String> {
        let mut tools = self.base.tools(root)?;
        tools.retain(|tool| !is_display(&tool.name));
        tools.extend(self.scoped_tools(root)?);
        Ok(tools)
    }
    fn call(
        &self,
        root: &Path,
        name: &str,
        arguments: &str,
        cancel: CancellationToken,
    ) -> Result<String, ToolCallError> {
        if is_display(name) {
            self.display_call(root, name, arguments, cancel)
        } else {
            self.base.call(root, name, arguments, cancel)
        }
    }
    fn call_with_client(
        &self,
        root: &Path,
        name: &str,
        arguments: &str,
        cancel: CancellationToken,
        client: &str,
    ) -> Result<String, ToolCallError> {
        if is_display(name) {
            self.display_call(root, name, arguments, cancel)
        } else {
            self.base.call_with_client(root, name, arguments, cancel, client)
        }
    }
}
fn input_schema() -> Value {
    let mut properties = serde_json::Map::new();
    for key in ["owner", "projectSessionId", "sessionId", "providerId", "targetId"] {
        properties.insert(key.into(), json!({"type":"string","minLength":1,"maxLength":512}));
    }
    properties.insert("leaseId".into(), json!({"type":"string","pattern":"^[1-9][0-9]{0,19}$"}));
    for key in ["scopeEpoch", "controlEpoch", "geometryRevision", "frameSequence", "width", "height"] {
        properties.insert(
            key.into(),
            json!({"type":"integer","minimum":if key=="scopeEpoch"{0}else{1},"maximum":4294967295u64}),
        );
    }
    let snapshot = json!({"type":"object","required":properties.keys().collect::<Vec<_>>(),"properties":properties,"additionalProperties":false});
    json!({"type":"object","properties":{
        "projectPath":{"type":"string"},
        "snapshot":snapshot,
        "input":{"oneOf":[
            {"type":"object","properties":{"type":{"const":"click"},"x":{"type":"number","minimum":0,"maximum":1},"y":{"type":"number","minimum":0,"maximum":1}},
                "required":["type","x","y"],"additionalProperties":false},
            {"type":"object","properties":{"type":{"const":"scroll"},"x":{"type":"number","minimum":0,"maximum":1},"y":{"type":"number","minimum":0,"maximum":1},
                "deltaX":{"type":"number","minimum":-600,"maximum":600},"deltaY":{"type":"number","minimum":-600,"maximum":600}},
                "required":["type","x","y","deltaX","deltaY"],"additionalProperties":false},
            {"type":"object","properties":{"type":{"const":"text"},"text":{"type":"string","minLength":1,"maxLength":512}},
                "required":["type","text"],"additionalProperties":false},
            {"type":"object","properties":{"type":{"const":"key"},"key":{"type":"string","enum":["Enter","Backspace","Delete","ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Tab"]}},
                "required":["type","key"],"additionalProperties":false}
        ]}
    },"required":["snapshot","input"],"additionalProperties":false})
}
#[cfg(test)]
#[path = "display_mcp_tests.rs"]
mod tests;
