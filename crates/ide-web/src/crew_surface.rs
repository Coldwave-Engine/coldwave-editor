//! Crew's document surface policy. It never grants the page IDE capabilities.
use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::BTreeMap;
use url::Url;

/// Shown wherever Crew has no server to talk to.
pub const NOT_CONNECTED: &str = "Not connected: set a server in Settings";
/// Standalone clients (the terminal connector) read the server from this variable.
pub const SERVER_ENV: &str = "COLDWAVE_CREW_SERVER";
static SERVER: std::sync::RwLock<Option<String>> = std::sync::RwLock::new(None);

/// The canonical origin of a configured server value: HTTPS, or HTTP on loopback, with no
/// credentials, path, query or fragment.
pub fn server_origin(value: &str) -> Option<String> {
    let url = Url::parse(value.trim()).ok()?;
    let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost"));
    if !(url.scheme() == "https" || url.scheme() == "http" && loopback)
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

/// Sets the server for this process; an empty or invalid value leaves Crew not connected.
pub fn set_server(value: Option<&str>) {
    *SERVER.write().unwrap_or_else(|e| e.into_inner()) = value.and_then(server_origin);
}

/// The configured server origin, or an empty string while Crew is not connected.
pub fn origin() -> String {
    if let Some(origin) = SERVER.read().unwrap_or_else(|e| e.into_inner()).clone() {
        return origin;
    }
    std::env::var(SERVER_ENV).ok().as_deref().and_then(server_origin).unwrap_or_default()
}
pub const OBSERVER: &str = include_str!("crew-surface.js");
pub const THEME: &str = include_str!("crew-theme.js");
pub const STYLE: &str = include_str!("crew-theme.css");
pub const ACCOUNT: &str = include_str!("crew-account.js");

/// A small presentation-only vocabulary; no selectors, URLs or arbitrary CSS enter the document.
pub fn validate_theme_tokens(tokens: &BTreeMap<String, String>) -> IdeResult<()> {
    const NAMES: &[&str] = &[
        "bg",
        "elevated",
        "input",
        "hover",
        "fg",
        "muted",
        "border",
        "border-strong",
        "success",
        "warning",
        "danger",
        "font",
        "font-size",
        "fg-strong",
        "button-bg",
        "button-hover",
        "button-height",
        "control-height",
        "field-height",
        "row-height",
        "radius-control",
        "radius-row",
        "font-size-small",
        "font-size-tiny",
        "space-2",
        "space-3",
        "space-4",
    ];
    if tokens.len() > NAMES.len()
        || tokens.iter().any(|(name, value)| {
            !NAMES.contains(&name.as_str())
                || value.len() > 400
                || value.chars().any(|c| c.is_control() || "<>{};\\".contains(c))
                || value.to_ascii_lowercase().contains("url")
        })
    {
        return Err(IdeError::invalid("Invalid Crew theme tokens"));
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "kebab-case")]
pub enum CrewState {
    #[default]
    Loading,
    Ready,
    SignedOut,
    SessionExpired,
    SignInCancelled,
    SigningIn,
    AccessRequired,
    Error,
    Unsupported,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, Type)]
pub struct CrewStatus {
    pub state: CrewState,
    pub account: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct CrewBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub visible: bool,
}
impl CrewBounds {
    pub fn valid(&self) -> bool {
        [self.x, self.y, self.width, self.height].iter().all(|v| v.is_finite())
            && self.x >= 0.0
            && self.y >= 0.0
            && self.width > 0.0
            && self.height > 0.0
            && self.x + self.width <= 32768.0
            && self.y + self.height <= 32768.0
    }
}

pub fn page(path: &str) -> IdeResult<String> {
    if path.len() > 4096 || !path.starts_with('/') || path.starts_with("//") || path.contains(['\\', '\r', '\n', '\0'])
    {
        return Err(IdeError::invalid("Invalid Crew destination"));
    }
    let origin = origin();
    if origin.is_empty() {
        return Err(IdeError::unavailable(NOT_CONNECTED));
    }
    let url = Url::parse(&format!("{origin}{path}")).map_err(|_| IdeError::invalid("Invalid Crew destination"))?;
    if !internal(url.as_str()) || url.path().starts_with("/api/") || url.path() == "/api" {
        return Err(IdeError::invalid("Invalid Crew destination"));
    }
    Ok(url.into())
}

pub fn internal(value: &str) -> bool {
    let origin = origin();
    !origin.is_empty()
        && Url::parse(value).is_ok_and(|u| {
            u.origin().ascii_serialization() == origin && u.username().is_empty() && u.password().is_none()
        })
}

pub fn external(value: &str) -> bool {
    Url::parse(value).is_ok_and(|u| {
        matches!(u.scheme(), "https" | "http") && u.username().is_empty() && u.password().is_none() && !internal(value)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn destinations_stay_on_crew_and_cannot_invoke_an_api() {
        // One test owns the process-wide server so parallel tests never observe a change.
        set_server(None);
        assert_eq!(origin(), "");
        assert_eq!(page("/").unwrap_err().message, NOT_CONNECTED);
        assert!(!internal("https://crew.example.test/"));
        for value in ["", "ftp://crew.example.test", "http://crew.example.test", "https://u:p@crew.example.test"] {
            assert_eq!(server_origin(value), None, "{value}");
        }
        assert_eq!(server_origin("https://crew.example.test/").as_deref(), Some("https://crew.example.test"));
        assert_eq!(server_origin("http://127.0.0.1:4100").as_deref(), Some("http://127.0.0.1:4100"));
        set_server(Some("https://crew.example.test"));
        for path in ["/", "/tasks/task-1", "/crew/member-1", "/settings"] {
            assert!(page(path).is_ok(), "{path}");
        }
        for path in ["//evil.test", "/\\evil", "/api/logout", "/tasks/../api/logout", "https://evil.test", "/\n"] {
            assert!(page(path).is_err(), "{path}");
        }
        assert!(internal("https://crew.example.test/tasks"));
        assert!(!internal("https://crew.example.test.evil.test/"));
        assert!(!external("file:///etc/passwd"));
        assert!(!external("javascript:alert(1)"));
        assert!(!external("https://user:pass@example.com"));
    }
    #[test]
    fn theme_values_are_bounded_and_cannot_add_css_or_urls() {
        assert!(
            validate_theme_tokens(&BTreeMap::from([
                ("fg".into(), "rgb(200, 210, 220)".into()),
                ("font".into(), "Inter, system-ui".into()),
                ("button-height".into(), "24px".into()),
                ("row-height".into(), "20px".into())
            ]))
            .is_ok()
        );
        for (key, value) in [
            ("unknown", "red"),
            ("bg", "red;display:none"),
            ("bg", "url(https://example.test)"),
            ("font", "</style>"),
            ("fg", "red\n"),
        ] {
            assert!(validate_theme_tokens(&BTreeMap::from([(key.into(), value.into())])).is_err());
        }
        assert!(validate_theme_tokens(&BTreeMap::from([("font".into(), "a".repeat(401))])).is_err());
    }
    #[test]
    fn bounds_reject_invalid_geometry() {
        let mut b = CrewBounds { x: 0.0, y: 20.0, width: 900.0, height: 600.0, visible: true };
        assert!(b.valid());
        b.width = f64::NAN;
        assert!(!b.valid());
        b.width = 0.0;
        assert!(!b.valid());
    }
}
