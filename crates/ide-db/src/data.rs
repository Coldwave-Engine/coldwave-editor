//! Capability-specific key/document browsing, shared by native and remote workspaces.
use crate::{DataSource, DbDriver, DbTxMode};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;

pub const MAX_PAGE: u32 = 200;
pub const MAX_PREVIEW: usize = 64 * 1024;
pub const MAX_RESPONSE: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", rename = "DbDriverCapabilities")]
pub struct DriverCapabilities {
    pub query_language: Option<String>,
    pub table_browser: bool,
    pub key_browser: bool,
    pub document_browser: bool,
    pub transactions: bool,
    pub row_editing: bool,
    pub explain: bool,
}
impl DbDriver {
    pub fn capabilities(self) -> DriverCapabilities {
        let sql = !matches!(self, Self::Redis | Self::Couchbase);
        DriverCapabilities {
            query_language: match self {
                Self::Redis => None,
                Self::Couchbase => Some("sqlpp".into()),
                _ => Some("sql".into()),
            },
            table_browser: sql,
            key_browser: self == Self::Redis,
            document_browser: self == Self::Couchbase,
            transactions: sql && self != Self::Clickhouse,
            row_editing: sql && self != Self::Clickhouse,
            explain: sql,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", rename = "DbNamespace")]
pub struct Namespace {
    pub path: Vec<String>,
    pub name: String,
    pub kind: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", rename = "DbItemSummary")]
pub struct ItemSummary {
    pub id: String,
    pub name: String,
    pub kind: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", rename = "DbBrowsePage")]
pub struct BrowsePage {
    pub items: Vec<ItemSummary>,
    pub next_cursor: Option<String>,
    pub may_repeat: bool,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", rename = "DbValuePreview")]
pub struct ValuePreview {
    pub encoding: String,
    pub text: String,
    pub truncated: bool,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", rename = "DbItemDetail")]
pub struct ItemDetail {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub ttl_ms: Option<f64>,
    pub size: Option<f64>,
    pub value: ValuePreview,
    pub next_cursor: Option<String>,
}

pub(crate) fn page_limit(limit: u32) -> IdeResult<usize> {
    if !(1..=MAX_PAGE).contains(&limit) {
        return Err(IdeError::invalid("Data page size must be between 1 and 200"));
    }
    Ok(limit as usize)
}
pub(crate) fn validate_path(path: &[String]) -> IdeResult<()> {
    if path.len() > 3 || path.iter().any(|s| s.is_empty() || s.len() > 1024 || s.chars().any(char::is_control)) {
        return Err(IdeError::invalid("Invalid data namespace"));
    }
    Ok(())
}
pub(crate) fn encode_id(bytes: &[u8]) -> String {
    format!("k:{}", URL_SAFE_NO_PAD.encode(bytes))
}
pub(crate) fn decode_id(id: &str) -> IdeResult<Vec<u8>> {
    if id.len() > 24 * 1024 {
        return Err(IdeError::invalid("Invalid data item id"));
    }
    URL_SAFE_NO_PAD
        .decode(id.strip_prefix("k:").ok_or_else(|| IdeError::invalid("Invalid data item id"))?)
        .map_err(|_| IdeError::invalid("Invalid data item id"))
}
pub(crate) fn display_bytes(bytes: &[u8]) -> String {
    std::str::from_utf8(bytes)
        .map(str::to_owned)
        .unwrap_or_else(|_| format!("base64:{}", URL_SAFE_NO_PAD.encode(bytes)))
}
pub(crate) fn preview(bytes: &[u8], truncated: bool) -> ValuePreview {
    match std::str::from_utf8(bytes) {
        Ok(text) => ValuePreview { encoding: "utf8".into(), text: text.into(), truncated },
        Err(_) => ValuePreview { encoding: "base64".into(), text: URL_SAFE_NO_PAD.encode(bytes), truncated },
    }
}
pub(crate) fn unsupported() -> IdeError {
    IdeError::invalid("This driver does not support SQL table operations or transactions")
}
pub(crate) fn validate_source(source: &DataSource) -> IdeResult<()> {
    if source.options.transaction == DbTxMode::Manual || !source.options.startup_script.trim().is_empty() {
        return Err(unsupported());
    }
    if source.host.trim().is_empty() || source.host.chars().any(char::is_control) || source.port == Some(0) {
        return Err(IdeError::invalid("Invalid data service endpoint"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn capabilities_preserve_sql_and_expose_only_supported_data_workflows() {
        assert!(DbDriver::Postgres.capabilities().transactions);
        assert!(DbDriver::Clickhouse.capabilities().table_browser);
        assert!(!DbDriver::Clickhouse.capabilities().row_editing);
        assert!(DbDriver::Redis.capabilities().key_browser);
        assert_eq!(DbDriver::Redis.capabilities().query_language, None);
        assert_eq!(DbDriver::Couchbase.capabilities().query_language.as_deref(), Some("sqlpp"));
        assert!(!DbDriver::Couchbase.capabilities().transactions);
    }
    #[test]
    fn opaque_binary_ids_roundtrip_and_bounds_are_enforced() {
        let key = b"a\0\xff";
        assert_eq!(decode_id(&encode_id(key)).unwrap(), key);
        assert_eq!(preview(key, false).encoding, "base64");
        assert!(page_limit(0).is_err());
        assert!(page_limit(201).is_err());
        assert!(decode_id("!").is_err());
    }
}
