//! Crew persistent identity and sign-in navigation policy: the sign-in window stays on the configured server.
use url::Url;

pub fn storage_id(app_identity: &str, origin: &str) -> [u8; 16] {
    let hash = blake3::hash(format!("coldwave-crew-session-v1\0{app_identity}\0{origin}").as_bytes());
    let mut id = [0; 16];
    id.copy_from_slice(&hash.as_bytes()[..16]);
    id[6] = (id[6] & 0x0f) | 0x80;
    id[8] = (id[8] & 0x3f) | 0x80;
    id
}

pub fn navigation_allowed(origin: &str, value: &str) -> bool {
    Url::parse(value).is_ok_and(|url| {
        url.username().is_empty() && url.password().is_none() && url.origin().ascii_serialization() == origin
    })
}

pub fn auth_window_size(work_width: f64, work_height: f64) -> (f64, f64) {
    let width = if work_width.is_finite() && work_width > 0.0 { work_width } else { 1080.0 };
    let height = if work_height.is_finite() && work_height > 0.0 { work_height } else { 1080.0 };
    ((width * 0.9).min(980.0), (height * 0.9).min(1000.0))
}

pub fn is_auth_window(label: &str) -> bool {
    label.starts_with("crew-auth-")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn session_storage_is_stable_and_isolated() {
        let origin = "https://crew.example.test";
        let id = storage_id("app.worktree-one", origin);
        assert_eq!(id, storage_id("app.worktree-one", origin));
        assert_ne!(id, storage_id("app.worktree-two", origin));
        assert_ne!(id, storage_id("app.worktree-one", "https://other.example"));
        assert_ne!(id, [0; 16]);
    }
    #[test]
    fn sign_in_navigation_stays_on_the_configured_server() {
        let origin = "https://crew.example.test";
        assert!(navigation_allowed(origin, "https://crew.example.test/login"));
        for url in ["https://other.example/login", "http://crew.example.test/login", "https://u@crew.example.test/"] {
            assert!(!navigation_allowed(origin, url), "{url}");
        }
    }
    #[test]
    fn remote_labels_never_match_local_capabilities() {
        assert!(is_auth_window("crew-auth-1"));
        assert!(!is_auth_window("main"));
        assert!(!is_auth_window("project-1"));
    }
    #[test]
    fn sign_in_window_fits_the_monitor() {
        assert_eq!(auth_window_size(1800.0, 1200.0), (980.0, 1000.0));
        assert_eq!(auth_window_size(800.0, 600.0), (720.0, 540.0));
        assert!(auth_window_size(f64::NAN, 0.0).1.is_finite());
    }
}
