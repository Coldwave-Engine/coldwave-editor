//! A window is restored inside the screen it opens on. The window-state plugin puts back the
//! size a window had when it was closed, which can be a larger screen's (or a size that grew
//! while it was maximized there); this runs right after it and fits such a window into the
//! work area of the screen it is on, keeping it maximized when it was.
//!
//! On macOS the restored size can land after the window is ready, and come out twice as large
//! on a 2x screen (a frame saved as 2884 px came back 5768 px wide on a 4112 px work
//! area, three launches running, wider than the screen and with no way to grab its edge). So a
//! window that becomes larger than its screen's work area at any time, by a restore, a change
//! of screen or of scale, or a resize asked for from outside, is fitted again when it happens.

use tauri::{PhysicalPosition, PhysicalSize, Runtime, Window};

/// A box in physical pixels: where it starts and how big it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Where the window should be to lie inside `area`, when it does not already: no larger than
/// the area, and moved no further than it has to be to fit. `None` when it fits as it is.
pub fn fitted(window: Bounds, area: Bounds) -> Option<Bounds> {
    let width = window.width.min(area.width);
    let height = window.height.min(area.height);
    let right = area.x + area.width as i32 - width as i32;
    let bottom = area.y + area.height as i32 - height as i32;
    let fit = Bounds { x: window.x.clamp(area.x, right), y: window.y.clamp(area.y, bottom), width, height };
    (fit != window).then_some(fit)
}

/// Whether the window is wider or taller than the area: what no person can make by dragging an
/// edge, and what is fitted whenever it happens (a window only moved past an edge is left there).
pub fn too_big(window: Bounds, area: Bounds) -> bool {
    window.width > area.width || window.height > area.height
}

/// Fits the window when it is larger than its screen's work area; nothing otherwise.
fn fit_if_too_big<R: Runtime>(window: &Window<R>) -> tauri::Result<()> {
    if window.is_fullscreen()? {
        return Ok(());
    }
    let Some(monitor) = window.current_monitor()?.or(window.primary_monitor()?) else {
        return Ok(());
    };
    let area = monitor.work_area();
    let area = Bounds { x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height };
    let size = window.outer_size()?;
    let at = window.outer_position()?;
    if too_big(Bounds { x: at.x, y: at.y, width: size.width, height: size.height }, area) {
        fit(window)?;
    }
    Ok(())
}

fn fit<R: Runtime>(window: &Window<R>) -> tauri::Result<()> {
    let Some(monitor) = window.current_monitor()?.or(window.primary_monitor()?) else {
        return Ok(());
    };
    let area = monitor.work_area();
    let area = Bounds { x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height };
    let (at, size) = (window.outer_position()?, window.outer_size()?);
    let now = Bounds { x: at.x, y: at.y, width: size.width, height: size.height };
    let Some(to) = fitted(now, area) else { return Ok(()) };
    tracing::info!(label = window.label(), ?now, ?area, "the restored window is larger than its screen: fitted");
    let maximized = window.is_maximized()?;
    if maximized {
        window.unmaximize()?;
    }
    window.set_size(PhysicalSize::new(to.width, to.height))?;
    window.set_position(PhysicalPosition::new(to.x, to.y))?;
    if maximized {
        window.maximize()?;
    }
    Ok(())
}

/// A size change this large between two resize events is a jump, not the next step of an edge
/// being dragged (a drag moves a few pixels an event).
const JUMP: u32 = 64;

/// Whether a window going from `from` to `to` (width, height) jumped.
pub fn jumped(from: (u32, u32), to: (u32, u32)) -> bool {
    from.0.abs_diff(to.0) >= JUMP || from.1.abs_diff(to.1) >= JUMP
}

/// The size each window had at its last resize event, by label.
fn sizes() -> &'static std::sync::Mutex<std::collections::HashMap<String, (u32, u32)>> {
    static SIZES: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, (u32, u32)>>> =
        std::sync::OnceLock::new();
    SIZES.get_or_init(Default::default)
}

/// Writes a jump in a window's size to the log, with what the window knows at that moment. On
/// 8 Dec 2026 a game's window went from 1440 by 900 to its whole work area within a minute of an
/// agent's turn ending, and nothing said what had sized it. Our own fit says itself in
/// the line before this one, and upstream's zoom in its own (at debug); a jump with neither
/// came from outside: AppKit, the window-state plugin, or a person.
fn note_jump<R: Runtime>(window: &Window<R>, to: (u32, u32)) {
    let from = sizes().lock().unwrap_or_else(|held| held.into_inner()).insert(window.label().to_owned(), to);
    let Some(from) = from.filter(|from| jumped(*from, to)) else { return };
    let area = window.current_monitor().ok().flatten().map(|monitor| *monitor.work_area());
    tracing::info!(
        label = window.label(),
        ?from,
        ?to,
        ?area,
        scale = window.scale_factor().ok(),
        focused = window.is_focused().ok(),
        maximized = window.is_maximized().ok(),
        fullscreen = window.is_fullscreen().ok(),
        "the window's size jumped"
    );
}

/// The plugin; registered after the window-state plugin, so it sees the restored geometry. A
/// window that later grows past its screen (a restore that lands late, another screen or scale)
/// is fitted when it does.
pub fn init<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("window-fit")
        .on_window_ready(|window| {
            if let Err(error) = fit(&window) {
                tracing::warn!("cannot fit the window to its screen: {error}");
            }
        })
        .on_event(|app, event| {
            use tauri::{Manager, RunEvent, WindowEvent};
            let RunEvent::WindowEvent { label, event, .. } = event else { return };
            if !matches!(event, WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }) {
                return;
            }
            let Some(window) = app.get_window(label) else { return };
            if let WindowEvent::Resized(size) = event {
                note_jump(&window, (size.width, size.height));
            }
            if let Err(error) = fit_if_too_big(&window) {
                tracing::warn!("cannot fit the window to its screen: {error}");
            }
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAPTOP: Bounds = Bounds { x: 0, y: 74, width: 3456, height: 2160 };

    #[test]
    fn a_window_wider_than_its_screen_is_fitted_to_it() {
        // The walk: 5768 wide on a 3456 work area, maximized.
        let wide = Bounds { x: 0, y: 74, width: 5768, height: 2160 };
        assert_eq!(fitted(wide, LAPTOP), Some(LAPTOP));
    }

    #[test]
    fn a_frame_restored_twice_too_large_on_a_2x_screen_is_too_big_and_fitted() {
        // Walk 37: saved 2884 x 1724 (1442 x 862 at 2x), came back 5768 wide on a 4112 x 2462 work area.
        let studio = Bounds { x: 0, y: 78, width: 4112, height: 2462 };
        let doubled = Bounds { x: -100, y: 570, width: 5768, height: 2462 };
        assert!(too_big(doubled, studio));
        assert_eq!(fitted(doubled, studio), Some(studio));
    }

    #[test]
    fn a_window_sized_to_its_work_area_in_one_event_jumped_and_a_dragged_edge_did_not() {
        // 1440 by 900 at 2x became the laptop's work area, 1728 by 1026 at 2x.
        assert!(jumped((2880, 1800), (3456, 2052)));
        assert!(jumped((3456, 2052), (2880, 1800)));
        assert!(jumped((2880, 1800), (2880, 1700)));
        assert!(!jumped((2880, 1800), (2884, 1800)));
        assert!(!jumped((2880, 1800), (2880, 1800)));
    }

    #[test]
    fn a_window_only_moved_past_an_edge_is_not_too_big() {
        let moved = Bounds { x: 3000, y: 100, width: 2884, height: 1724 };
        assert!(!too_big(moved, LAPTOP));
        assert!(!too_big(LAPTOP, LAPTOP));
    }

    #[test]
    fn a_window_that_fits_is_left_where_it_is() {
        let fits = Bounds { x: 200, y: 300, width: 2884, height: 1724 };
        assert_eq!(fitted(fits, LAPTOP), None);
    }

    #[test]
    fn a_window_off_the_edge_is_moved_only_as_far_as_it_must() {
        let off = Bounds { x: 1200, y: 100, width: 2884, height: 1724 };
        assert_eq!(fitted(off, LAPTOP), Some(Bounds { x: 572, y: 100, width: 2884, height: 1724 }));
        let above = Bounds { x: 100, y: 0, width: 1000, height: 800 };
        assert_eq!(fitted(above, LAPTOP), Some(Bounds { x: 100, y: 74, width: 1000, height: 800 }));
    }

    #[test]
    fn a_screen_to_the_left_of_the_main_one_has_negative_places() {
        let left = Bounds { x: -2560, y: 0, width: 2560, height: 1440 };
        let big = Bounds { x: -3000, y: -50, width: 3840, height: 2160 };
        assert_eq!(fitted(big, left), Some(left));
    }
}
