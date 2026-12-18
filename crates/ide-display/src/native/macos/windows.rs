use super::*;
use block2::RcBlock;
use objc2::{msg_send, rc::Retained, runtime::AnyObject};
use objc2_app_kit::NSRunningApplication;
use objc2_core_foundation::CGRect;
use objc2_foundation::{NSArray, NSError, NSString};
use std::sync::mpsc;
use std::time::Duration;

pub(super) fn shareable(callback: impl Fn(*mut AnyObject) + 'static) -> IdeResult<()> {
    if !CGPreflightScreenCaptureAccess() {
        return Err(IdeError::unavailable("Allow Screen Recording in System Settings to preview app windows."));
    }
    let class = AnyClass::get(c"SCShareableContent").ok_or_else(unavailable)?;
    let block = RcBlock::new(move |content: *mut AnyObject, _: *mut NSError| callback(content));
    unsafe {
        let _: () = msg_send![class, getShareableContentExcludingDesktopWindows: true, onScreenWindowsOnly: true, completionHandler: &*block];
    }
    Ok(())
}
pub(super) unsafe fn items(content: *mut AnyObject) -> IdeResult<Retained<NSArray<AnyObject>>> {
    if content.is_null() {
        return Err(IdeError::unavailable(
            "Could not read app windows. Check Screen Recording permission and try again.",
        ));
    }
    Ok(unsafe { msg_send![content, windows] })
}
pub(super) unsafe fn describe(window: &AnyObject) -> Option<Target> {
    let app: Option<Retained<AnyObject>> = unsafe { msg_send![window, owningApplication] };
    let app = app?;
    let pid: i32 = unsafe { msg_send![&*app, processID] };
    let layer: isize = unsafe { msg_send![window, windowLayer] };
    let rect: CGRect = unsafe { msg_send![window, frame] };
    let shown: bool = unsafe { msg_send![window, isOnScreen] };
    if pid == std::process::id() as i32
        || pid <= 0
        || layer != 0
        || !shown
        || rect.size.width < 80.0
        || rect.size.height < 80.0
        || ![rect.origin.x, rect.origin.y, rect.size.width, rect.size.height].iter().all(|v| v.is_finite())
    {
        return None;
    }
    let running = NSRunningApplication::runningApplicationWithProcessIdentifier(pid)?;
    let started = running.launchDate()?.timeIntervalSince1970();
    let id: u32 = unsafe { msg_send![window, windowID] };
    let name: Option<Retained<NSString>> = unsafe { msg_send![&*app, applicationName] };
    let title: Option<Retained<NSString>> = unsafe { msg_send![window, title] };
    Some(Target {
        window: DisplayWindow {
            id,
            app: name.map(|s| s.to_string()).unwrap_or_default(),
            title: title.map(|s| s.to_string()).unwrap_or_default(),
            width: rect.size.width.round() as u32,
            height: rect.size.height.round() as u32,
        },
        pid,
        process_started: started,
        bounds: [rect.origin.x, rect.origin.y, rect.size.width, rect.size.height],
        simulator: None,
        orientation: None,
    })
}
pub(super) fn list() -> IdeResult<Vec<Target>> {
    let (tx, rx) = mpsc::sync_channel(1);
    shareable(move |content| {
        let result = unsafe { items(content) }
            .map(|windows| windows.iter().filter_map(|window| unsafe { describe(&window) }).take(100).collect());
        let _ = tx.send(result);
    })?;
    rx.recv_timeout(Duration::from_secs(3))
        .map_err(|_| IdeError::unavailable("App-window discovery timed out. Try again."))?
}
pub(super) fn current(target: &Target) -> IdeResult<Target> {
    list()?
        .into_iter()
        .find(|w| w.window.id == target.window.id && w.pid == target.pid && w.process_started == target.process_started)
        .ok_or_else(|| IdeError::unavailable("The selected app window has closed or is no longer on screen."))
}
