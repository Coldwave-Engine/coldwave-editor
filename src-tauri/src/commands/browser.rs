//! Typed IPC adapters for host-owned browser and preview targets.
use crate::state::AppState;
use ide_core::{IdeResult, RequestId, RunId};
use ide_host::ops::browser::{self, BrowserArtifactContent, BrowserRunReservation};
use ide_web::browser::*;
use tauri::{State, Window};

#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_capabilities(window: Window, state: State<'_, AppState>) -> IdeResult<BrowserCapabilities> {
    browser::capabilities(&state.host, window.label())
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_targets(window: Window, state: State<'_, AppState>) -> IdeResult<Vec<BrowserTarget>> {
    browser::list(&state.host, window.label())
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_status(window: Window, state: State<'_, AppState>, target_id: String) -> IdeResult<BrowserTarget> {
    browser::status(&state.host, window.label(), &target_id)
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_open(
    window: Window,
    state: State<'_, AppState>,
    url: String,
    bounds: BrowserBounds,
    mode: Option<BrowserProfileMode>,
) -> IdeResult<BrowserTarget> {
    browser::open_with_mode(&state.host, window.label(), url, bounds, mode.unwrap_or(BrowserProfileMode::Private)).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_history(
    window: Window,
    state: State<'_, AppState>,
    query: String,
    limit: u32,
) -> IdeResult<Vec<BrowserHistoryEntry>> {
    browser::history(&state.host, window.label(), query, limit).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_delete_history(window: Window, state: State<'_, AppState>, entry_id: String) -> IdeResult<()> {
    browser::delete_history(&state.host, window.label(), entry_id).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_clear_history(window: Window, state: State<'_, AppState>) -> IdeResult<()> {
    browser::clear_history(&state.host, window.label()).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_clear_site_data(window: Window, state: State<'_, AppState>) -> IdeResult<BrowserClearResult> {
    browser::clear_site_data(&state.host, window.label()).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_navigate(
    window: Window,
    state: State<'_, AppState>,
    handle: BrowserHandle,
    navigation: BrowserNavigation,
    request_id: RequestId,
) -> IdeResult<BrowserTarget> {
    let cancel = state.begin_project_request(window.label(), request_id);
    let result = browser::navigate(&state.host, window.label(), handle, navigation, false, cancel).await;
    state.end_request(request_id);
    result
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_set_bounds(
    window: Window,
    state: State<'_, AppState>,
    target_id: String,
    bounds: BrowserBounds,
) -> IdeResult<BrowserTarget> {
    browser::set_bounds(&state.host, window.label(), &target_id, bounds).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_focus(window: Window, state: State<'_, AppState>, target_id: String) -> IdeResult<()> {
    browser::focus(&state.host, window.label(), &target_id).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_set_zoom(
    window: Window,
    state: State<'_, AppState>,
    handle: BrowserHandle,
    scale: f64,
) -> IdeResult<BrowserTarget> {
    browser::set_zoom(&state.host, window.label(), handle, scale).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_inspect(
    window: Window,
    state: State<'_, AppState>,
    handle: BrowserHandle,
    request_id: RequestId,
) -> IdeResult<BrowserSnapshot> {
    let cancel = state.begin_project_request(window.label(), request_id);
    let result = browser::inspect(&state.host, window.label(), handle, cancel).await;
    state.end_request(request_id);
    result
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_capture(
    window: Window,
    state: State<'_, AppState>,
    handle: BrowserHandle,
    snapshot_id: String,
    request_id: RequestId,
) -> IdeResult<BrowserArtifact> {
    let cancel = state.begin_project_request(window.label(), request_id);
    let result = browser::capture(&state.host, window.label(), handle, &snapshot_id, cancel).await;
    state.end_request(request_id);
    result
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_artifact(
    window: Window,
    state: State<'_, AppState>,
    target_id: String,
    artifact_id: String,
) -> IdeResult<BrowserArtifactContent> {
    browser::artifact(&state.host, window.label(), &target_id, &artifact_id)
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_takeover(window: Window, state: State<'_, AppState>, target_id: String) -> IdeResult<BrowserTarget> {
    browser::takeover(&state.host, window.label(), &target_id)
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_resume(window: Window, state: State<'_, AppState>, target_id: String) -> IdeResult<BrowserTarget> {
    browser::resume(&state.host, window.label(), &target_id)
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_annotate(
    window: Window,
    state: State<'_, AppState>,
    handle: BrowserHandle,
    snapshot_id: String,
    element_ref: String,
    note: String,
) -> IdeResult<BrowserAnnotation> {
    browser::annotate(&state.host, window.label(), handle, &snapshot_id, &element_ref, note).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_close(window: Window, state: State<'_, AppState>, target_id: String) -> IdeResult<()> {
    browser::close(&state.host, window.label(), &target_id)
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_prepare_run(
    window: Window,
    state: State<'_, AppState>,
    config_id: String,
) -> IdeResult<BrowserRunReservation> {
    browser::prepare_run(&state.host, window.label(), config_id)
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_claim_run(
    window: Window,
    state: State<'_, AppState>,
    target_id: String,
    reservation_id: String,
    expected_run_id: RunId,
) -> IdeResult<BrowserTarget> {
    browser::claim_run(&state.host, window.label(), &target_id, &reservation_id, expected_run_id)
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn browser_stop_preview(
    window: Window,
    state: State<'_, AppState>,
    target_id: String,
    expected_run_id: RunId,
) -> IdeResult<()> {
    browser::stop_preview(&state.host, window.label(), &target_id, expected_run_id)
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn browser_readiness(
    window: Window,
    state: State<'_, AppState>,
    handle: BrowserHandle,
    request_id: RequestId,
) -> IdeResult<BrowserTarget> {
    let cancel = state.begin_project_request(window.label(), request_id);
    let result = browser::readiness(&state.host, window.label(), handle, cancel).await;
    state.end_request(request_id);
    result
}

#[cfg(debug_assertions)]
#[ide_command::desktop_command(trust = trusted, bindings = none)]
#[tauri::command]
pub async fn browser_native_diagnostics(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> IdeResult<serde_json::Value> {
    #[cfg(target_os = "macos")]
    {
        let state = crate::browser_surface::debug_native_state(app, window.label().to_owned()).await?;
        serde_json::to_value(state).map_err(|error| ide_core::IdeError::internal(error.to_string()))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, window);
        Err(ide_core::IdeError::unavailable("Native browser diagnostics require macOS"))
    }
}

ide_command::desktop_domain!(
    browser_capabilities,
    browser_targets,
    browser_status,
    browser_open,
    browser_history,
    browser_delete_history,
    browser_clear_history,
    browser_clear_site_data,
    browser_navigate,
    browser_set_bounds,
    browser_focus,
    browser_set_zoom,
    browser_inspect,
    browser_capture,
    browser_artifact,
    browser_takeover,
    browser_resume,
    browser_annotate,
    browser_close,
    browser_prepare_run,
    browser_claim_run,
    browser_stop_preview,
    browser_readiness,
);
