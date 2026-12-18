//! Private pipe protocol for the standalone Crew WebKit session owner.
use crate::{
    crew_chat::{CrewChatRequest, CrewChatResponse, CrewChatScope},
    crew_surface::CrewStatus,
};
use serde::{Deserialize, Serialize};

pub const VERSION: u8 = 1;
pub const MAX_REQUEST_BYTES: usize = 65_536;
pub const MAX_REPLY_BYTES: usize = 851_024;
pub const APP_ID: &str = "com.joydle.coldwave.crew-connector";

#[derive(Clone, Debug, Serialize)]
pub struct Request {
    pub version: u8,
    pub id: u64,
    pub command: Command,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum Command {
    Status,
    Connect,
    Disconnect,
    Chat { scope: CrewChatScope, operation: Box<CrewChatRequest> },
    Cancel { request_id: u64 },
    Shutdown,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Response {
    pub version: u8,
    pub id: u64,
    pub result: Reply,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Reply {
    Status { status: CrewStatus },
    Chat { response: CrewChatResponse },
    Done,
    Error { message: String },
}
impl<'de> Deserialize<'de> for Request {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Raw {
            version: u8,
            id: u64,
            command: serde_json::Value,
        }
        let raw = Raw::deserialize(deserializer)?;
        let fields: &[&str] = match raw.command["kind"].as_str() {
            Some("status" | "connect" | "disconnect" | "shutdown") => &["kind"],
            Some("chat") => &["kind", "scope", "operation"],
            Some("cancel") => &["kind", "requestId"],
            _ => return Err(serde::de::Error::custom("Unknown Crew connector command")),
        };
        if !raw.command.as_object().is_some_and(|map| map.keys().all(|key| fields.contains(&key.as_str()))) {
            return Err(serde::de::Error::custom("Unexpected Crew connector field"));
        }
        let command = serde_json::from_value(raw.command).map_err(serde::de::Error::custom)?;
        Ok(Self { version: raw.version, id: raw.id, command })
    }
}
impl Request {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.version != VERSION || self.id == 0 {
            return Err("Unsupported Crew connector request.");
        }
        if let Command::Chat { scope, operation } = &self.command {
            scope.validate().map_err(|_| "Invalid Crew account or project scope.")?;
            operation.validate().map_err(|_| "Invalid Crew chat operation.")?;
            if matches!(operation.as_ref(), CrewChatRequest::Controls { .. } | CrewChatRequest::HandoffComplete { .. })
            {
                return Err("This operation belongs to the desktop Crew panel.");
            }
        }
        Ok(())
    }
}
/// Shared scripts only; no native capability or credentials are exposed to the document.
pub fn initialization() -> String {
    use crate::{crew_chat, crew_surface};
    let origin = crew_surface::origin();
    format!(
        "({})({});({})({},true);({})({});",
        crew_surface::OBSERVER.trim().trim_end_matches(';'),
        serde_json::json!(origin),
        crew_surface::ACCOUNT.trim().trim_end_matches(';'),
        serde_json::json!(origin),
        crew_chat::SCRIPT.trim().trim_end_matches(';'),
        serde_json::json!(origin)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protocol_is_versioned_typed_and_rejects_arbitrary_authority() {
        let request: Request = serde_json::from_str(r#"{"version":1,"id":1,"command":{"kind":"status"}}"#).unwrap();
        assert!(request.validate().is_ok());
        assert!(
            serde_json::from_str::<Request>(
                r#"{"version":1,"id":1,"command":{"kind":"eval","source":"document.cookie"}}"#
            )
            .is_err()
        );
        assert!(
            serde_json::from_str::<Request>(
                r#"{"version":1,"id":1,"command":{"kind":"status","url":"https://other.example"}}"#
            )
            .is_err()
        );
        assert!(Request { version: 2, ..request }.validate().is_err());
    }
}
