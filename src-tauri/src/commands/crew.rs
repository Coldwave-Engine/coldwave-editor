//! Thin, owner-scoped adapters for the Crew document.
use crate::state::AppState;
use ide_core::{CancellationToken, IdeResult, RequestId};
use ide_web::crew_chat::{CrewChatRequest, CrewChatResponse, CrewChatScope, CrewChatSelection};
use ide_web::crew_surface::{CrewBounds, CrewStatus};
use std::collections::BTreeMap;
use tauri::{Manager, State, Window};

#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_open(window: Window, path: Option<String>, dark: bool) -> IdeResult<CrewStatus> {
    crate::crew_surface::open(window.app_handle(), window.label(), path, dark).await
}
/// The configured Crew server origin; empty while no server is set in Settings.
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_server(window: Window) -> IdeResult<String> {
    crate::crew_surface::server(window.app_handle(), window.label()).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_theme(window: Window, dark: bool, tokens: Option<BTreeMap<String, String>>) -> IdeResult<()> {
    crate::crew_surface::theme(window.label(), dark, tokens).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_layout(window: Window, bounds: CrewBounds) -> IdeResult<()> {
    crate::crew_surface::layout(window.label(), bounds).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_status(window: Window) -> IdeResult<CrewStatus> {
    crate::crew_surface::status(window.label()).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_sign_in(window: Window) -> IdeResult<()> {
    crate::crew_surface::sign_in(window.label()).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_reload(window: Window) -> IdeResult<()> {
    crate::crew_surface::reload(window.label()).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_focus(window: Window) -> IdeResult<()> {
    crate::crew_surface::focus(window.label()).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_account_controls(window: Window, enabled: bool) -> IdeResult<()> {
    crate::crew_surface::account_controls(window.label(), enabled).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_sign_out(window: Window) -> IdeResult<()> {
    crate::crew_surface::sign_out(window.label()).await
}
#[ide_command::desktop_command(trust = always)]
#[tauri::command]
#[specta::specta]
pub fn crew_close(window: Window) -> IdeResult<()> {
    crate::crew_surface::close(window.label());
    Ok(())
}

struct ChatRequestGuard<'a>(&'a AppState, RequestId, CancellationToken);
impl Drop for ChatRequestGuard<'_> {
    fn drop(&mut self) {
        self.2.cancel();
        self.0.end_request(self.1);
    }
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_chat_request(
    window: Window,
    state: State<'_, AppState>,
    scope: CrewChatScope,
    operation: CrewChatRequest,
    request: RequestId,
) -> IdeResult<CrewChatResponse> {
    let cancel = state.begin_project_request(window.label(), request);
    let _guard = ChatRequestGuard(&state, request, cancel.clone());
    crate::crew_surface::chat_request(window.label(), scope, operation, cancel).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn crew_chat_selection(
    window: Window,
    state: State<'_, AppState>,
    pending: bool,
    request: RequestId,
) -> IdeResult<Option<CrewChatSelection>> {
    let cancel = state.begin_project_request(window.label(), request);
    let _guard = ChatRequestGuard(&state, request, cancel.clone());
    crate::crew_surface::chat_selection(window.label(), pending, cancel).await
}

#[cfg(debug_assertions)]
#[ide_command::desktop_command(trust = trusted, bindings = none)]
#[tauri::command]
pub async fn crew_native_diagnostics(window: Window, capture: Option<bool>) -> IdeResult<serde_json::Value> {
    #[cfg(target_os = "macos")]
    {
        crate::crew_surface::diagnostics(window.label(), capture.unwrap_or(false)).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, capture);
        Err(ide_core::IdeError::unavailable("Crew requires macOS"))
    }
}

ide_command::desktop_domain!(
    crew_chat_request,
    crew_chat_selection,
    crew_open,
    crew_server,
    crew_theme,
    crew_layout,
    crew_status,
    crew_sign_in,
    crew_reload,
    crew_focus,
    crew_account_controls,
    crew_sign_out,
    crew_close,
);
