use crate::model::{Authentication, Failure, Result};
use openidea_plugin::{Error, HttpRequest, host};
use serde_json::Value;
use url::Url;
pub const NOT_CONNECTED: &str = "Not connected: set a server in Settings";
pub const TOKEN_REQUIRED: &str = "Add a Brief access token in Settings before continuing.";
/// The configured Brief server origin, or `None` while the `server` setting is empty.
pub fn server() -> Result<Option<String>> {
    let raw = host::setting_string("server").unwrap_or_default();
    let raw = raw.trim().trim_end_matches('/');
    if raw.is_empty() {
        return Ok(None);
    }
    let invalid = || {
        Failure::new(
            "settings",
            "The Brief server setting must be an https:// address without credentials, path or query.",
            false,
        )
    };
    let url = Url::parse(raw).map_err(|_| invalid())?;
    let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if !(url.scheme() == "https" || url.scheme() == "http" && loopback)
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(invalid());
    }
    Ok(Some(url.origin().ascii_serialization()))
}
pub fn not_connected() -> Failure {
    Failure::new("not_connected", NOT_CONNECTED, false)
}
pub fn request(path: &str, body: Option<&Value>, write: bool, authentication: Authentication) -> Result<Value> {
    let origin = server()?.ok_or_else(not_connected)?;
    let has_token = host::secret_is_set("access-token");
    if authentication == Authentication::Required && !has_token {
        return Err(Failure::new("authentication", TOKEN_REQUIRED, false));
    }
    let url = format!("{origin}{path}");
    let mut req = match body {
        Some(v) => HttpRequest::post(&url, v.to_string().into_bytes()),
        None => HttpRequest::get(&url),
    }
    .header("Content-Type", "application/json")
    .no_redirects();
    if has_token {
        req = req.header("Authorization", "Bearer {{secret:access-token}}");
    }
    req.timeout_ms = Some(60000);
    let task = host::begin_task("Brief", true);
    if task.is_cancelled() {
        return Err(Failure::new("cancelled", "The request was cancelled. Your draft is preserved.", false));
    }
    let response = host::fetch(&req).map_err(|error| {
        if matches!(error, Error::Cancelled) && !write {
            return Failure::new("cancelled", "The request was cancelled. Your draft is preserved.", false);
        }
        Failure::new(
            "transport",
            if write {
                "Brief did not return a response. Check the ticket service before retrying a write."
            } else {
                "Could not reach Brief. Check your network or VPN connection and try again."
            },
            write,
        )
    })?;
    let status = response.status;
    if status == 401 || status == 403 {
        return Err(Failure::new(
            "authentication",
            "Your Brief access token is missing access or has expired. Update it in Settings.",
            false,
        ));
    }
    if !(200..300).contains(&status) {
        return Err(Failure::new(
            "service",
            if write {
                "Brief could not complete this request. Check the service before retrying a write."
            } else if matches!(status, 400 | 404 | 422)
                && matches!(path, "/api/tickets/preview" | "/api/tickets/refine")
            {
                "Brief could not prepare the draft. Check the selected Jira project and draft details, then try again."
            } else {
                "Brief could not complete this request. Your draft is preserved; try again."
            },
            write,
        ));
    }
    if response.body.len() > 512 * 1024 {
        return Err(Failure::new("invalid_response", "Brief returned an oversized response.", write));
    }
    serde_json::from_slice(&response.body)
        .map_err(|_| Failure::new("invalid_response", "Brief returned an unreadable response.", write))
}
