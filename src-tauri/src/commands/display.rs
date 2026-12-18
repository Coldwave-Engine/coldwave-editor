//! Local Display IPC: caller-owned app-window sessions; domain work lives in ide-display.
use crate::state::AppState;
use ide_core::{CancellationToken, IdeError, IdeResult, RequestId};
use ide_display::*;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use tauri::{Manager, State, Window, ipc::Channel};

fn authority(window: &Window, state: &AppState, expected: Option<&str>) -> IdeResult<Authority> {
    let caller = window.label().to_owned();
    let owner = AppState::owner_window(window.label()).to_owned();
    if state.remote_dev.get(&owner).is_some() {
        return Err(IdeError::unavailable("Device Preview requires a local project."));
    }
    let project = state.project(&owner)?;
    project.require_trust()?;
    if !state.trust.window_trusted(&project.root)? {
        return Err(IdeError::unavailable("Project is in Restricted Mode"));
    }
    let info = ide_host::ops::project::info(&project);
    if expected.is_some_and(|expected| info.session_id.as_deref() != Some(expected)) {
        return Err(IdeError::cancelled());
    }
    let project = Arc::downgrade(&project);
    let app = window.app_handle().clone();
    let invalid = AtomicBool::new(false);
    Ok(Arc::new(move || {
        let result = (|| {
            if invalid.load(Ordering::SeqCst) || app.get_window(&caller).is_none() || app.get_window(&owner).is_none() {
                return Err(IdeError::cancelled());
            }
            let state = app.state::<AppState>();
            if state.remote_dev.get(&owner).is_some() {
                return Err(IdeError::cancelled());
            }
            let original = project.upgrade().ok_or_else(IdeError::cancelled)?;
            if !Arc::ptr_eq(&original, &state.project(&owner)?) {
                return Err(IdeError::cancelled());
            }
            original.require_trust()?;
            if !state.trust.window_trusted(&original.root)? {
                return Err(IdeError::unavailable("Project is in Restricted Mode"));
            }
            Ok(())
        })();
        if result.is_err() {
            invalid.store(true, Ordering::SeqCst);
        }
        result
    }))
}
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> IdeResult<T> + Send + 'static) -> IdeResult<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| IdeError::internal(e.to_string()))?
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn display_permissions(window: Window, state: State<'_, AppState>) -> IdeResult<DisplayPermissions> {
    authority(&window, &state, None)?()?;
    Ok(state.display.permissions())
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_request_permission(
    window: Window,
    state: State<'_, AppState>,
    permission: DisplayPermission,
) -> IdeResult<DisplayPermissions> {
    let guard = authority(&window, &state, None)?;
    let service = state.display.clone();
    blocking(move || {
        guard()?;
        let result = service.request_permission(permission)?;
        guard()?;
        Ok(result)
    })
    .await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_windows(window: Window, state: State<'_, AppState>) -> IdeResult<Vec<DisplayWindow>> {
    let guard = authority(&window, &state, None)?;
    let service = state.display.clone();
    blocking(move || {
        guard()?;
        let result = service.windows()?;
        guard()?;
        Ok(result)
    })
    .await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_open(
    window: Window,
    state: State<'_, AppState>,
    window_id: u32,
    expected_session: String,
) -> IdeResult<DisplaySession> {
    let guard = authority(&window, &state, Some(&expected_session))?;
    let service = state.display.clone();
    let owner = AppState::owner_window(window.label()).to_owned();
    blocking(move || service.open(owner, window_id, guard)).await
}
const DISPLAY_FRAME_INTERVAL: std::time::Duration = std::time::Duration::from_millis(250);

async fn wait_for_next_frame(
    capture_started: tokio::time::Instant,
    cancel: &CancellationToken,
    mut frame_ready: impl FnMut() -> IdeResult<bool>,
) -> IdeResult<bool> {
    let ack_deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(3);
    while !frame_ready()? {
        if cancel.is_cancelled() {
            return Ok(false);
        }
        if tokio::time::Instant::now() >= ack_deadline {
            return Err(IdeError::unavailable("Device Preview stopped because its view did not receive the frame."));
        }
        tokio::select! {
            _ = cancel.cancelled() => return Ok(false),
            _ = tokio::time::sleep(std::time::Duration::from_millis(25)) => {}
        }
    }
    // Slow capture or ACK already consumed the interval; never add a second delay or catch-up burst.
    Ok(tokio::select! {
        biased;
        _ = cancel.cancelled() => false,
        _ = tokio::time::sleep_until(capture_started + DISPLAY_FRAME_INTERVAL) => true,
    })
}

#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_stream(
    window: Window,
    state: State<'_, AppState>,
    session_id: String,
    request_id: RequestId,
    on_frame: Channel<DisplayFrame>,
) -> IdeResult<()> {
    let owner = AppState::owner_window(window.label()).to_owned();
    let cancel = state.begin_project_request(&owner, request_id);
    let service = state.display.clone();
    if let Err(error) = service.begin_stream(&owner, &session_id) {
        state.end_request(request_id);
        return Err(error);
    }
    let result = async {
        loop {
            if cancel.is_cancelled() {
                break;
            }
            let capture_started = tokio::time::Instant::now();
            let worker = service.clone();
            let id = session_id.clone();
            let label = owner.clone();
            let frame_cancel = cancel.clone();
            let frame = blocking(move || {
                worker.frame_with_authority(
                    &label,
                    &id,
                    Arc::new(move || if frame_cancel.is_cancelled() { Err(IdeError::cancelled()) } else { Ok(()) }),
                )
            })
            .await?;
            if cancel.is_cancelled() {
                break;
            }
            service.validate(&owner, &session_id)?;
            on_frame.send(frame).map_err(|_| IdeError::cancelled())?;
            if !wait_for_next_frame(capture_started, &cancel, || service.frame_ready(&owner, &session_id)).await? {
                break;
            }
        }
        Ok(())
    }
    .await;
    service.close(&owner, &session_id);
    state.end_request(request_id);
    result
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_mode(
    window: Window,
    state: State<'_, AppState>,
    session_id: String,
    interactive: bool,
    intent: u32,
) -> IdeResult<DisplaySession> {
    let owner = AppState::owner_window(window.label()).to_owned();
    let service = state.display.clone();
    blocking(move || service.mode(&owner, &session_id, interactive, intent)).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_input(
    window: Window,
    state: State<'_, AppState>,
    session_id: String,
    control_epoch: u32,
    geometry_revision: u32,
    input: DisplayInput,
) -> IdeResult<()> {
    let service = state.display.clone();
    let owner = AppState::owner_window(window.label()).to_owned();
    blocking(move || service.input(&owner, &session_id, control_epoch, geometry_revision, input)).await
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn display_close(window: Window, state: State<'_, AppState>, session_id: String) -> IdeResult<()> {
    state.display.close(AppState::owner_window(window.label()), &session_id);
    Ok(())
}

#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub fn display_ack(window: Window, state: State<'_, AppState>, session_id: String, sequence: u32) -> IdeResult<()> {
    state.display.acknowledge(AppState::owner_window(window.label()), &session_id, sequence)
}

#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_simulators(
    window: Window,
    state: State<'_, AppState>,
    request_id: RequestId,
) -> IdeResult<DisplaySimulatorDiscovery> {
    let owner = AppState::owner_window(window.label()).to_owned();
    let base = authority(&window, &state, None)?;
    let cancel = state.begin_project_request(&owner, request_id);
    let guard: Authority = Arc::new(move || {
        if cancel.is_cancelled() {
            return Err(IdeError::cancelled());
        }
        base()
    });
    let service = state.display.clone();
    let result = blocking(move || service.simulators(&guard)).await;
    state.end_request(request_id);
    result
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_open_simulator(
    window: Window,
    state: State<'_, AppState>,
    simulator_id: String,
    expected_session: String,
    request_id: RequestId,
) -> IdeResult<DisplaySession> {
    let owner = AppState::owner_window(window.label()).to_owned();
    let base = authority(&window, &state, Some(&expected_session))?;
    let cancel = state.begin_project_request(&owner, request_id);
    let guard: Authority = Arc::new(move || {
        if cancel.is_cancelled() {
            return Err(IdeError::cancelled());
        }
        base()
    });
    let service = state.display.clone();
    let result = blocking(move || service.open_simulator(owner, &simulator_id, guard)).await;
    state.end_request(request_id);
    result
}
#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_rotate(
    window: Window,
    state: State<'_, AppState>,
    session_id: String,
    control_epoch: u32,
    geometry_revision: u32,
) -> IdeResult<()> {
    let owner = AppState::owner_window(window.label()).to_owned();
    let service = state.display.clone();
    blocking(move || service.rotate(&owner, &session_id, control_epoch, geometry_revision)).await
}

#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_agent_resume(
    window: Window,
    state: State<'_, AppState>,
    session_id: String,
    expected_session: String,
    scope_epoch: u32,
    intent: u32,
    on_event: Channel<String>,
) -> IdeResult<DisplaySession> {
    let guard = authority(&window, &state, Some(&expected_session))?;
    let owner = AppState::owner_window(window.label()).to_owned();
    let root = state.project(&owner)?.root.clone();
    let service = state.display.clone();
    let sink: AgentSink = Arc::new(move |event| {
        on_event.send(ide_display::agent_wire::event_json(&event).to_string()).map_err(|_| AgentError::Transport)
    });
    blocking(move || {
        service.resume_agent(&owner, &session_id, expected_session, root, scope_epoch, intent, sink, guard)
    })
    .await
}

#[ide_command::desktop_command(trust = trusted)]
#[tauri::command]
#[specta::specta]
pub async fn display_agent_revoke(
    window: Window,
    state: State<'_, AppState>,
    session_id: String,
    intent: u32,
) -> IdeResult<()> {
    let owner = AppState::owner_window(window.label()).to_owned();
    let service = state.display.clone();
    blocking(move || service.revoke_agent_intent(&owner, &session_id, intent)).await
}

#[cfg(test)]
mod pacing_tests {
    use super::*;
    use std::time::Duration;
    use tokio::time::{Instant, timeout};

    #[tokio::test]
    async fn slow_capture_does_not_add_another_frame_interval() {
        let cancel = CancellationToken::new();
        let started = Instant::now() - Duration::from_millis(326);
        assert!(
            timeout(Duration::from_millis(150), wait_for_next_frame(started, &cancel, || Ok(true)))
                .await
                .expect("an acknowledged slow frame must not wait another 250ms")
                .unwrap()
        );
    }

    #[tokio::test]
    async fn expired_cadence_still_waits_for_the_previous_frame_ack() {
        let ready = Arc::new(AtomicBool::new(false));
        let observed = ready.clone();
        let cancel = CancellationToken::new();
        let started = Instant::now() - Duration::from_millis(326);
        let wait =
            tokio::spawn(
                async move { wait_for_next_frame(started, &cancel, || Ok(observed.load(Ordering::SeqCst))).await },
            );
        tokio::task::yield_now().await;
        assert!(!wait.is_finished(), "elapsed cadence cannot bypass ACK backpressure");
        ready.store(true, Ordering::SeqCst);
        assert!(timeout(Duration::from_secs(2), wait).await.unwrap().unwrap().unwrap());
    }

    #[tokio::test]
    async fn cancellation_interrupts_ack_wait() {
        let cancel = CancellationToken::new();
        let worker = cancel.clone();
        let started = Instant::now() - Duration::from_millis(326);
        let wait = tokio::spawn(async move { wait_for_next_frame(started, &worker, || Ok(false)).await });
        tokio::task::yield_now().await;
        assert!(!wait.is_finished());
        cancel.cancel();
        assert!(!timeout(Duration::from_secs(2), wait).await.unwrap().unwrap().unwrap());
    }

    #[tokio::test]
    async fn fast_capture_keeps_its_cancellable_remaining_interval() {
        let cancel = CancellationToken::new();
        let wait = wait_for_next_frame(Instant::now(), &cancel, || Ok(true));
        tokio::pin!(wait);
        tokio::select! {
            biased;
            _ = &mut wait => panic!("a fast frame must retain the remaining cadence"),
            _ = tokio::task::yield_now() => {}
        }
        cancel.cancel();
        assert!(!timeout(Duration::from_secs(2), wait).await.unwrap().unwrap());
    }
}

ide_command::desktop_domain!(
    display_permissions,
    display_request_permission,
    display_windows,
    display_open,
    display_stream,
    display_mode,
    display_input,
    display_close,
    display_ack,
    display_simulators,
    display_open_simulator,
    display_rotate,
    display_agent_resume,
    display_agent_revoke,
);
