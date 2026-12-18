//! Local authority survives failed network logout without persisting account data.
use ide_web::crew_surface::{CrewState, CrewStatus};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

pub(super) struct Authority {
    pub status: CrewStatus,
    pub epoch: u64,
    pub disconnected: bool,
    marker: PathBuf,
}
impl Authority {
    pub fn load(directory: &Path) -> Result<Self, &'static str> {
        let marker = directory.join("crew-disconnected");
        let disconnected = marked(&marker)?;
        Ok(Self {
            status: CrewStatus {
                state: if disconnected { CrewState::SignedOut } else { CrewState::Loading },
                account: None,
            },
            epoch: 0,
            disconnected,
            marker,
        })
    }
    pub fn invalidate(&mut self, state: CrewState) {
        self.epoch = self.epoch.wrapping_add(1);
        self.status = CrewStatus { state, account: None };
    }
    pub fn begin_connect(&mut self) {
        self.disconnected = false;
        self.invalidate(CrewState::SigningIn);
    }
    pub fn cancel_connect(&mut self) {
        self.disconnected = true;
        self.invalidate(CrewState::SignInCancelled);
    }
    pub fn connected(&mut self) -> Result<(), &'static str> {
        self.disconnected = true;
        if marked(&self.marker)? {
            fs::remove_file(&self.marker).map_err(|_| "Could not unlock Crew's disconnected profile.")?;
            sync_parent(&self.marker)?;
        }
        self.disconnected = false;
        self.invalidate(CrewState::Loading);
        Ok(())
    }
    pub fn disconnect(&mut self) -> Result<(), &'static str> {
        self.disconnected = true;
        self.invalidate(CrewState::SignedOut);
        marked(&self.marker)?;
        let parent = self.marker.parent().ok_or("Invalid Crew authority directory.")?;
        let mut file =
            tempfile::NamedTempFile::new_in(parent).map_err(|_| "Could not save Crew's disconnected state.")?;
        file.write_all(b"disconnected\n")
            .and_then(|()| file.as_file().sync_all())
            .map_err(|_| "Could not save Crew's disconnected state.")?;
        file.persist(&self.marker).map_err(|_| "Could not commit Crew's disconnected state.")?;
        sync_parent(&self.marker)
    }
    pub fn observe(&mut self, epoch: u64, mut status: CrewStatus) -> bool {
        if self.disconnected || epoch != self.epoch {
            return false;
        }
        if status.state != CrewState::Ready {
            status.account = None;
        }
        if status.account != self.status.account {
            self.epoch = self.epoch.wrapping_add(1);
        }
        self.status = status;
        true
    }
}
fn marked(path: &Path) -> Result<bool, &'static str> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() && !metadata.file_type().is_symlink() && metadata.len() <= 64 => Ok(true),
        Ok(_) => Err("Crew's disconnected marker is invalid; the profile remains closed."),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err("Could not verify Crew's disconnected state."),
    }
}
fn sync_parent(path: &Path) -> Result<(), &'static str> {
    #[cfg(unix)]
    fs::File::open(path.parent().ok_or("Invalid Crew authority directory.")?)
        .and_then(|dir| dir.sync_all())
        .map_err(|_| "Could not sync Crew's disconnected state.")?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn ready() -> CrewStatus {
        CrewStatus { state: CrewState::Ready, account: Some("fixture-account".into()) }
    }
    #[test]
    fn restored_profile_never_restores_authority_without_a_fresh_probe() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = Authority::load(dir.path()).unwrap();
        assert_eq!(state.status.state, CrewState::Loading);
        assert!(state.status.account.is_none());
        assert!(state.observe(state.epoch, ready()));
        assert!(Authority::load(dir.path()).unwrap().status.account.is_none());
    }
    #[test]
    fn failed_logout_stays_disconnected_after_process_restart_and_cancelled_reconnect() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = Authority::load(dir.path()).unwrap();
        state.observe(state.epoch, ready());
        state.disconnect().unwrap();
        // No successful network response is required to revoke this connector's authority.
        let mut restored = Authority::load(dir.path()).unwrap();
        assert!(restored.disconnected);
        assert_eq!(restored.status.state, CrewState::SignedOut);
        assert!(!restored.observe(restored.epoch, ready()));
        restored.begin_connect();
        let pending = restored.epoch;
        restored.cancel_connect();
        assert!(!restored.observe(pending, ready()));
        assert_eq!(restored.status.state, CrewState::SignInCancelled);
        assert!(Authority::load(dir.path()).unwrap().disconnected);
        restored.begin_connect();
        restored.connected().unwrap();
        let reopened = Authority::load(dir.path()).unwrap();
        assert!(!reopened.disconnected);
        assert_eq!(reopened.status.state, CrewState::Loading);
        assert!(reopened.status.account.is_none());
    }
    #[test]
    fn cancelled_login_rejects_pending_and_late_account_results() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = Authority::load(dir.path()).unwrap();
        state.begin_connect();
        let earlier = state.epoch;
        state.cancel_connect();
        assert!(!state.observe(earlier, ready()));
        state.begin_connect();
        assert!(!state.observe(earlier, ready()));
        assert!(state.status.account.is_none());
        assert!(state.observe(state.epoch, ready()));
    }
    #[cfg(unix)]
    #[test]
    fn disconnected_marker_is_private_and_does_not_follow_symlinks() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let dir = tempfile::tempdir().unwrap();
        let mut state = Authority::load(dir.path()).unwrap();
        state.disconnect().unwrap();
        assert_eq!(fs::metadata(&state.marker).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_file(&state.marker).unwrap();
        let elsewhere = dir.path().join("untouched");
        fs::write(&elsewhere, "untouched").unwrap();
        symlink(&elsewhere, &state.marker).unwrap();
        assert!(Authority::load(dir.path()).is_err());
        assert!(state.disconnect().is_err());
        assert_eq!(fs::read_to_string(elsewhere).unwrap(), "untouched");
    }
}
