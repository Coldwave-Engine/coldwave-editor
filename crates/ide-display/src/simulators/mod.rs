mod android;
mod ios;
mod model;
mod process;
use crate::*;
pub(crate) use model::Identity;
pub(crate) struct Router;
impl Platform for Router {
    fn permissions(&self) -> DisplayPermissions {
        native::Native.permissions()
    }
    fn request(&self, p: DisplayPermission) -> IdeResult<DisplayPermissions> {
        native::Native.request(p)
    }
    fn windows(&self) -> IdeResult<Vec<Target>> {
        native::Native.windows()
    }
    fn simulators(&self, guard: &Authority) -> IdeResult<DisplaySimulatorDiscovery> {
        guard()?;
        let android = android::discover(guard);
        guard()?;
        let ios = ios::discover(guard);
        guard()?;
        let mut targets = Vec::new();
        let android_error = match android {
            Ok(items) => {
                targets.extend(items);
                None
            }
            Err(e) => Some(e.to_string()),
        };
        let ios_error = match ios {
            Ok(items) => {
                targets.extend(items);
                None
            }
            Err(e) => Some(e.to_string()),
        };
        Ok(DisplaySimulatorDiscovery { targets, android_error, ios_error })
    }
    fn open_simulator(&self, id: &str, guard: &Authority) -> IdeResult<Target> {
        if id.starts_with("android:") {
            android::open(id, guard)
        } else if id.starts_with("ios:") {
            ios::open(id, guard)
        } else {
            Err(IdeError::invalid("Unknown simulator provider."))
        }
    }
    fn capture(&self, target: &Target, guard: &Authority) -> IdeResult<Captured> {
        match &target.simulator {
            Some(Identity::Android { .. }) => android::capture(target, guard),
            Some(Identity::Ios { .. }) => ios::capture(target, guard),
            None => native::Native.capture(target, guard),
        }
    }
    fn input(&self, target: &Target, input: &DisplayInput, guard: &Authority) -> IdeResult<()> {
        match &target.simulator {
            Some(Identity::Android { .. }) => android::input(target, input, guard),
            Some(Identity::Ios { .. }) => Err(IdeError::unavailable("This iOS provider supports capture only.")),
            None => native::Native.input(target, input, guard),
        }
    }
    fn rotate(&self, target: &Target, guard: &Authority) -> IdeResult<()> {
        match &target.simulator {
            Some(Identity::Android { .. }) => android::rotate(target, guard),
            _ => Err(IdeError::unavailable("Rotation is not available for this target.")),
        }
    }
}
