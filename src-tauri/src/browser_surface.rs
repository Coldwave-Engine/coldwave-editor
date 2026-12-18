//! Unprivileged native browser surfaces. Domain state remains in `ide-web`.

pub const LABEL_PREFIX: &str = "browser-surface-";

pub fn is_untrusted_label(label: &str) -> bool {
    label.starts_with(LABEL_PREFIX)
}

#[cfg(target_os = "macos")]
mod macos;
#[cfg(any(target_os = "macos", test))]
mod popup_state;
#[cfg(any(target_os = "macos", test))]
mod profile_id;
#[cfg(all(debug_assertions, target_os = "macos"))]
pub use macos::debug_native_state;
#[cfg(target_os = "macos")]
pub use macos::{NativeBrowserEngine, content_process_terminated};

#[cfg(not(target_os = "macos"))]
mod unsupported {
    use ide_core::IdeError;
    use ide_web::browser::*;
    use std::sync::Arc;

    pub struct NativeBrowserEngine;
    impl NativeBrowserEngine {
        pub fn new(_: tauri::AppHandle) -> Self {
            Self
        }
    }
    fn unavailable<T: Send + 'static>() -> EngineFuture<T> {
        Box::pin(async { Err(IdeError::unavailable("Native browser preview is available on macOS only")) })
    }
    impl BrowserEngine for NativeBrowserEngine {
        fn capabilities(&self) -> BrowserCapabilities {
            BrowserCapabilities {
                available: false,
                engine: "native-webview".into(),
                platform: std::env::consts::OS.into(),
                local_only: true,
                persistent_profiles: false,
                capture: false,
                inspect: false,
                annotation: false,
                reason: Some("Native browser preview is available on macOS only".into()),
            }
        }
        fn open(&self, _: EngineOpen, _: Arc<dyn BrowserEvents>) -> EngineFuture<()> {
            unavailable()
        }
        fn navigate(&self, _: String, _: BrowserNavigation) -> EngineFuture<()> {
            unavailable()
        }
        fn set_bounds(&self, _: String, _: BrowserBounds) -> EngineFuture<()> {
            unavailable()
        }
        fn focus(&self, _: String) -> EngineFuture<()> {
            unavailable()
        }
        fn set_zoom(&self, _: String, _: f64) -> EngineFuture<()> {
            unavailable()
        }
        fn inspect(&self, _: String) -> EngineFuture<EngineInspection> {
            unavailable()
        }
        fn capture(&self, _: String) -> EngineFuture<EngineCapture> {
            unavailable()
        }
        fn annotate(&self, _: String, _: String) -> EngineFuture<()> {
            unavailable()
        }
        fn close_profile(&self, _: String) -> EngineFuture<()> {
            unavailable()
        }
        fn clear_data(&self, _: String) -> EngineFuture<()> {
            unavailable()
        }
        fn close(&self, _: &str) {}
    }
    pub fn content_process_terminated(_: &str) -> bool {
        false
    }
}
#[cfg(not(target_os = "macos"))]
pub use unsupported::{NativeBrowserEngine, content_process_terminated};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_labels_are_distinct_from_privileged_windows() {
        assert!(is_untrusted_label("browser-surface-target-1"));
        for trusted in ["main", "project-1", "settings-main", "crew-auth-1", "browser"] {
            assert!(!is_untrusted_label(trusted));
        }
    }
}
