use crate::{IdeError, IdeResult};
use std::path::PathBuf;
const BINARY: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/ios-sentinel"));
pub(super) fn available() -> bool {
    !BINARY.is_empty()
}
pub(super) struct Helper {
    pub path: PathBuf,
    directory: PathBuf,
}
impl Helper {
    pub(super) fn create() -> IdeResult<Self> {
        if !available() {
            return Err(IdeError::unavailable("This build does not include the iOS capture helper."));
        }
        Self::write().map_err(|_| IdeError::unavailable("Could not prepare the bundled iOS capture helper."))
    }
    #[cfg(unix)]
    fn write() -> std::io::Result<Self> {
        use std::{
            fs::{DirBuilder, OpenOptions},
            io::Write,
            os::unix::fs::{DirBuilderExt, OpenOptionsExt},
        };
        let directory = std::env::temp_dir().join(format!("coldwave-ios-{}", uuid::Uuid::new_v4()));
        DirBuilder::new().mode(0o700).create(&directory)?;
        let helper = Self { path: directory.join("sentinel"), directory };
        let mut file = OpenOptions::new().create_new(true).write(true).mode(0o700).open(&helper.path)?;
        file.write_all(BINARY)?;
        file.sync_all()?;
        Ok(helper)
    }
    #[cfg(not(unix))]
    fn write() -> std::io::Result<Self> {
        Err(std::io::Error::other("iOS requires macOS"))
    }
}
impl Drop for Helper {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
        let _ = std::fs::remove_dir(&self.directory);
    }
}

pub(super) struct CaptureFile {
    pub path: PathBuf,
    directory: PathBuf,
}
impl CaptureFile {
    pub(super) fn create() -> IdeResult<Self> {
        let directory = std::env::temp_dir().join(format!("coldwave-ios-frame-{}", uuid::Uuid::new_v4()));
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder
            .create(&directory)
            .map_err(|_| IdeError::unavailable("Could not prepare simulator capture storage."))?;
        Ok(Self { path: directory.join("frame.png"), directory })
    }
    pub(super) fn read(&self) -> IdeResult<Vec<u8>> {
        use std::io::Read;
        let file = std::fs::File::open(&self.path)
            .map_err(|_| IdeError::unavailable("The simulator returned no capture file."))?;
        let mut bytes = Vec::new();
        file.take(4 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| IdeError::unavailable("Could not read simulator capture."))?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err(IdeError::unavailable("The simulator frame exceeded the capture limit."));
        }
        Ok(bytes)
    }
}
impl Drop for CaptureFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
        let _ = std::fs::remove_dir(&self.directory);
    }
}
