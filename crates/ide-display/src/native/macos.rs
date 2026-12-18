use super::*;
use objc2::runtime::AnyClass;
use objc2_core_graphics::{CGPreflightScreenCaptureAccess, CGRequestScreenCaptureAccess};
mod capture;
mod input;
mod windows;

// The host still supports macOS 11. Load this optional macOS 12.3+ framework lazily.
fn supported() -> bool {
    use std::sync::OnceLock;
    static LOADED: OnceLock<bool> = OnceLock::new();
    unsafe extern "C" {
        fn dlopen(path: *const std::ffi::c_char, mode: i32) -> *mut std::ffi::c_void;
    }
    let loaded = *LOADED.get_or_init(|| unsafe {
        // RTLD_LAZY | RTLD_LOCAL; retained for the process lifetime because classes use this image.
        !dlopen(c"/System/Library/Frameworks/ScreenCaptureKit.framework/ScreenCaptureKit".as_ptr(), 0x1 | 0x4).is_null()
    });
    loaded && AnyClass::get(c"SCScreenshotManager").is_some()
}
impl Platform for Native {
    fn permissions(&self) -> DisplayPermissions {
        DisplayPermissions {
            supported: supported(),
            capture: CGPreflightScreenCaptureAccess(),
            input: input::permitted(),
        }
    }
    fn request(&self, permission: DisplayPermission) -> IdeResult<DisplayPermissions> {
        if !self.permissions().supported {
            return Err(unavailable());
        }
        match permission {
            DisplayPermission::Capture => {
                CGRequestScreenCaptureAccess();
            }
            DisplayPermission::Input => input::request(),
        }
        Ok(self.permissions())
    }
    fn windows(&self) -> IdeResult<Vec<Target>> {
        if !supported() {
            return Err(unavailable());
        }
        windows::list()
    }
    fn capture(&self, target: &Target, authority: &Authority) -> IdeResult<Captured> {
        capture::capture(target, authority)
    }
    fn input(&self, target: &Target, event: &DisplayInput, authority: &Authority) -> IdeResult<()> {
        input::send(target, event, authority)
    }
}
