use crate::*;
pub(crate) struct Native;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(not(target_os = "macos"))]
impl Platform for Native {
    fn permissions(&self) -> DisplayPermissions {
        DisplayPermissions { supported: false, capture: false, input: false }
    }
    fn request(&self, _: DisplayPermission) -> IdeResult<DisplayPermissions> {
        Err(unavailable())
    }
    fn windows(&self) -> IdeResult<Vec<Target>> {
        Err(unavailable())
    }
    fn capture(&self, _: &Target, _: &Authority) -> IdeResult<Captured> {
        Err(unavailable())
    }
    fn input(&self, _: &Target, _: &DisplayInput, _: &Authority) -> IdeResult<()> {
        Err(unavailable())
    }
}
