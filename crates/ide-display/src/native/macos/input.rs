use super::*;
use objc2::{msg_send, rc::Retained, runtime::AnyObject};
use objc2_foundation::{NSDictionary, NSString};
use std::ffi::c_void;
mod ax;
mod controls;
mod editing;
#[cfg(test)]
mod fixture_tests;
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrusted() -> bool;
    fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
}
pub(super) fn permitted() -> bool {
    unsafe { AXIsProcessTrusted() }
}
pub(super) fn request() {
    let key = NSString::from_str("AXTrustedCheckOptionPrompt");
    let number_class = AnyClass::get(c"NSNumber").expect("NSNumber exists");
    let value: Retained<AnyObject> = unsafe { msg_send![number_class, numberWithBool: true] };
    let options = NSDictionary::from_slices(&[&*key], &[&*value]);
    unsafe {
        AXIsProcessTrustedWithOptions(Retained::as_ptr(&options).cast());
    }
}
pub(super) fn send(target: &Target, input: &DisplayInput, authority: &Authority) -> IdeResult<()> {
    authority()?;
    if !permitted() {
        return Err(IdeError::unavailable(
            "Allow Accessibility in System Settings before interacting with app controls.",
        ));
    }
    let current = windows::current(target)?;
    if current.bounds != target.bounds {
        return Err(IdeError::unavailable("The app window moved or resized. Wait for its next frame."));
    }
    authority()?;
    controls::send(target, input, authority)
}
