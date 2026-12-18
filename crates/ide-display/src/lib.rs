//! Live app-window previews. Capture and input are owned by an explicit, revocable local session.
mod agent;
mod agent_directory;
pub mod agent_wire;
pub use agent::*;
pub use agent_directory::*;
#[cfg(test)]
mod agent_service_tests;
mod model;
mod native;
mod service;
mod simulators;
#[cfg(test)]
mod tests;
use ide_core::{IdeError, IdeResult};
pub use model::*;
pub use service::{Authority, DisplayService};
use std::sync::Arc;

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Target {
    pub window: DisplayWindow,
    pub pid: i32,
    pub process_started: f64,
    pub bounds: [f64; 4],
    pub simulator: Option<simulators::Identity>,
    pub orientation: Option<u8>,
}
pub(crate) struct Captured {
    pub target: Target,
    pub width: u32,
    pub height: u32,
    pub jpeg: Vec<u8>,
}
pub(crate) trait Platform: Send + Sync {
    fn permissions(&self) -> DisplayPermissions;
    fn request(&self, permission: DisplayPermission) -> IdeResult<DisplayPermissions>;
    fn windows(&self) -> IdeResult<Vec<Target>>;
    fn capture(&self, target: &Target, authority: &Authority) -> IdeResult<Captured>;
    fn input(&self, target: &Target, input: &DisplayInput, authority: &Authority) -> IdeResult<()>;
    fn simulators(&self, _guard: &Authority) -> IdeResult<DisplaySimulatorDiscovery> {
        Err(IdeError::unavailable("Simulator discovery is unavailable."))
    }
    fn open_simulator(&self, _id: &str, _guard: &Authority) -> IdeResult<Target> {
        Err(IdeError::unavailable("Simulator capture is unavailable."))
    }
    fn rotate(&self, _target: &Target, _guard: &Authority) -> IdeResult<()> {
        Err(IdeError::unavailable("Rotation is unavailable for this target."))
    }
}
fn unavailable() -> IdeError {
    IdeError::unavailable("App-window display requires macOS 14 or newer.")
}
fn native_platform() -> Arc<dyn Platform> {
    Arc::new(simulators::Router)
}
