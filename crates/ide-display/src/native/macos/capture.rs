use super::*;
use block2::RcBlock;
use objc2::{
    AnyThread, msg_send,
    rc::{Allocated, Retained},
    runtime::AnyObject,
};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
use objc2_core_graphics::CGImage;
use objc2_foundation::{NSDictionary, NSError, NSString};
use std::sync::mpsc;
use std::time::{Duration, Instant};

pub(super) fn capture(target: &Target, authority: &Authority) -> IdeResult<Captured> {
    let target = target.clone();
    let authority = authority.clone();
    let wait_authority = authority.clone();
    authority()?;
    let (tx, rx) = mpsc::sync_channel(1);
    windows::shareable(move |content| {
        let result = (|| {
            authority()?;
            let windows = unsafe { windows::items(content)? };
            let (window, actual) = windows
                .iter()
                .find_map(|w| {
                    let actual = unsafe { windows::describe(&w) }?;
                    (actual.window.id == target.window.id
                        && actual.pid == target.pid
                        && actual.process_started == target.process_started)
                        .then_some((w, actual))
                })
                .ok_or_else(|| {
                    IdeError::unavailable("The selected app window has closed or is no longer on screen.")
                })?;
            let filter_class = AnyClass::get(c"SCContentFilter").ok_or_else(unavailable)?;
            let config_class = AnyClass::get(c"SCStreamConfiguration").ok_or_else(unavailable)?;
            let manager = AnyClass::get(c"SCScreenshotManager").ok_or_else(unavailable)?;
            let scale = (1280.0 / actual.bounds[2].max(actual.bounds[3])).min(1.0);
            let width = (actual.bounds[2] * scale).round().max(1.0) as usize;
            let height = (actual.bounds[3] * scale).round().max(1.0) as usize;
            let filter: Allocated<AnyObject> = unsafe { msg_send![filter_class, alloc] };
            let filter: Retained<AnyObject> = unsafe { msg_send![filter, initWithDesktopIndependentWindow: &*window] };
            let config: Retained<AnyObject> = unsafe { msg_send![config_class, new] };
            unsafe {
                let _: () = msg_send![&*config, setWidth: width];
                let _: () = msg_send![&*config, setHeight: height];
                let _: () = msg_send![&*config, setShowsCursor: false];
                let _: () = msg_send![&*config, setIgnoreShadowsSingleWindow: true];
            }
            let tx_image = tx.clone();
            let guard = authority.clone();
            let completion = RcBlock::new(move |image: *mut CGImage, _: *mut NSError| {
                let result = (|| {
                    guard()?;
                    let image = unsafe { image.as_ref() }.ok_or_else(|| {
                        IdeError::unavailable("App-window capture failed. Check Screen Recording permission.")
                    })?;
                    if CGImage::width(Some(image)) > 1280 || CGImage::height(Some(image)) > 1280 {
                        return Err(IdeError::unavailable("Device Preview frame exceeded the capture limit."));
                    }
                    let bitmap = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), image);
                    let properties = NSDictionary::<NSString, AnyObject>::new();
                    let data =
                        unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::JPEG, &properties) }
                            .ok_or_else(|| IdeError::unavailable("Could not encode the app-window frame."))?;
                    if data.len() > 1024 * 1024 {
                        return Err(IdeError::unavailable("Device Preview frame exceeded the capture limit."));
                    }
                    Ok(Captured {
                        target: actual.clone(),
                        width: CGImage::width(Some(image)) as u32,
                        height: CGImage::height(Some(image)) as u32,
                        jpeg: data.to_vec(),
                    })
                })();
                let _ = tx_image.send(result);
            });
            authority()?;
            unsafe {
                let _: () = msg_send![manager, captureImageWithFilter: &*filter, configuration: &*config, completionHandler: &*completion];
            }
            Ok(())
        })();
        if let Err(error) = result {
            let _ = tx.send(Err(error));
        }
    })?;
    receive_capture(rx, &wait_authority, Duration::from_secs(4))
}
fn receive_capture<T>(rx: mpsc::Receiver<IdeResult<T>>, authority: &Authority, timeout: Duration) -> IdeResult<T> {
    let deadline = Instant::now() + timeout;
    loop {
        authority()?;
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(IdeError::unavailable("App-window capture timed out. Try again."));
        }
        match rx.recv_timeout(remaining.min(Duration::from_millis(10))) {
            Ok(result) => {
                authority()?;
                return result;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err(IdeError::unavailable("App-window capture stopped. Try again."));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_capture_wait_observes_request_only_cancellation() {
        let (_tx, rx) = mpsc::sync_channel::<IdeResult<()>>(1);
        let start = Instant::now();
        let guard: Authority =
            Arc::new(
                move || {
                    if start.elapsed() >= Duration::from_millis(40) { Err(IdeError::cancelled()) } else { Ok(()) }
                },
            );
        assert!(receive_capture(rx, &guard, Duration::from_secs(4)).is_err());
        assert!(start.elapsed() < Duration::from_millis(500));
    }
    #[test]
    fn native_capture_rechecks_authority_before_delivering_received_bytes() {
        let (tx, rx) = mpsc::sync_channel(1);
        tx.send(Ok(17u8)).unwrap();
        let calls = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let count = calls.clone();
        let guard: Authority = Arc::new(move || {
            if count.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 {
                Ok(())
            } else {
                Err(IdeError::cancelled())
            }
        });
        assert!(receive_capture(rx, &guard, Duration::from_secs(4)).is_err());
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 2);
    }
}
