use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
pub type Result<T> = std::result::Result<T, Failure>;
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Authentication {
    Required,
    Optional,
}
pub fn authentication(method: &str, value: &Value) -> Authentication {
    let fields: &[&str] = match method {
        "projects" => return Authentication::Optional,
        "preview" => &[
            "projectKey",
            "context",
            "summary",
            "pageContext",
            "images",
            "language",
            "issueType",
            "currentDraft",
            "comments",
            "questioning",
            "clarifications",
            "askedStages",
            "instruction",
        ],
        "refine" => {
            &["projectKey", "summary", "pageContext", "images", "language", "issueType", "draft", "comment", "history"]
        }
        _ => return Authentication::Required,
    };
    // Only known basic drafting fields may omit identity; future options fail closed.
    if value.as_object().is_some_and(|object| object.keys().all(|key| fields.contains(&key.as_str()))) {
        Authentication::Optional
    } else {
        Authentication::Required
    }
}
#[derive(Debug, Serialize)]
pub struct Failure {
    pub code: &'static str,
    pub message: &'static str,
    pub uncertain: bool,
}
impl Failure {
    pub fn validation() -> Self {
        Self::new("validation", "Check the required fields and try again.", false)
    }
    pub fn new(code: &'static str, message: &'static str, uncertain: bool) -> Self {
        Self { code, message, uncertain }
    }
}
pub fn field<'a>(v: &'a Value, key: &str, max: usize) -> Result<&'a str> {
    v[key].as_str().filter(|s| !s.trim().is_empty() && s.len() <= max).ok_or_else(Failure::validation)
}
pub fn key(s: &str, issue: bool) -> Result<()> {
    let valid = !s.is_empty()
        && s.len() <= 100
        && s.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_' || (issue && b == b'-'));
    if !valid
        || (issue
            && !s
                .rsplit_once('-')
                .is_some_and(|(a, b)| !a.is_empty() && !b.is_empty() && b.bytes().all(|c| c.is_ascii_digit())))
    {
        return Err(Failure::validation());
    }
    Ok(())
}
pub fn digest(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
pub fn validate(method: &str, v: &Value) -> Result<(String, Option<Value>, bool)> {
    if !v.is_object() || v.to_string().len() > 128 * 1024 {
        return Err(Failure::validation());
    }
    match method {
        "projects" if v.as_object().is_some_and(serde_json::Map::is_empty) => Ok(("/api/projects".into(), None, false)),
        "preview" => {
            key(field(v, "projectKey", 100)?, false)?;
            if field(v, "context", 60000).is_err()
                && field(v, "summary", 60000).is_err()
                && field(v, "issueKey", 100).is_err()
            {
                return Err(Failure::validation());
            }
            Ok(("/api/tickets/preview".into(), Some(v.clone()), false))
        }
        "refine" => {
            key(field(v, "projectKey", 100)?, false)?;
            if v.get("issueKey").is_some() {
                key(field(v, "issueKey", 100)?, true)?;
            } else {
                field(v, "summary", 40000)?;
            }
            field(&v["issueType"], "id", 100)?;
            field(&v["issueType"], "name", 100)?;
            field(&v["draft"], "title", 300)?;
            field(&v["draft"], "description", 100000)?;
            field(v, "comment", 40000)?;
            Ok(("/api/tickets/refine".into(), Some(v.clone()), false))
        }
        "create" => {
            if v["confirmed"] != true {
                return Err(Failure::validation());
            }
            let t = &v["ticket"];
            key(field(t, "projectKey", 100)?, false)?;
            field(t, "title", 300)?;
            field(t, "description", 100000)?;
            field(&t["issueType"], "name", 100)?;
            Ok(("/api/tickets/".into(), Some(t.clone()), true))
        }
        "agentRepos" | "handoff" => {
            let issue = field(v, "issueKey", 100)?;
            key(issue, true)?;
            if method == "agentRepos" {
                return Ok((format!("/api/tickets/{issue}/agent-repos"), None, false));
            }
            if v["confirmed"] != true || !matches!(v["action"].as_str(), Some("Start" | "Plan")) {
                return Err(Failure::validation());
            }
            let repos = v["repositories"]
                .as_array()
                .filter(|a| !a.is_empty() && a.len() <= 50)
                .ok_or_else(Failure::validation)?;
            if repos.iter().any(|r| {
                !r.as_str().is_some_and(|s| {
                    s.starts_with("https://") && s.len() <= 2048 && !s.chars().any(char::is_whitespace)
                })
            }) {
                return Err(Failure::validation());
            }
            Ok((
                format!("/api/tickets/{issue}/agent"),
                Some(serde_json::json!({"action":v["action"],"repositories":repos})),
                true,
            ))
        }
        _ => Err(Failure::validation()),
    }
}
