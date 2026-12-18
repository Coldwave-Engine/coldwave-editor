//! Project configuration uses `.coldwave`; existing `.openidea` projects stay readable.

use std::path::{Path, PathBuf};

pub const DIR: &str = ".coldwave";
pub const LEGACY_DIR: &str = ".openidea";

/// Keep an existing project's files together; new projects use the branded folder.
pub fn directory(root: &Path) -> PathBuf {
    let preferred = root.join(DIR);
    let legacy = root.join(LEGACY_DIR);
    if !preferred.exists() && legacy.is_dir() { legacy } else { preferred }
}

pub fn path(root: &Path, rel: impl AsRef<Path>) -> PathBuf {
    directory(root).join(rel)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_projects_use_coldwave_without_creating_files() {
        let root = tempfile::tempdir().unwrap();
        assert_eq!(path(root.path(), "settings.toml"), root.path().join(".coldwave/settings.toml"));
        assert!(!root.path().join(DIR).exists());
    }

    #[test]
    fn legacy_projects_keep_their_existing_settings_and_write_location() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join(LEGACY_DIR)).unwrap();
        std::fs::write(root.path().join(LEGACY_DIR).join("settings.toml"), "legacy").unwrap();
        assert_eq!(std::fs::read_to_string(path(root.path(), "settings.toml")).unwrap(), "legacy");
        assert_eq!(path(root.path(), "run.toml"), root.path().join(".openidea/run.toml"));
        assert!(!root.path().join(DIR).exists());
    }

    #[test]
    fn branded_folder_takes_precedence_without_merging_or_deleting_legacy_files() {
        let root = tempfile::tempdir().unwrap();
        for (name, content) in [(DIR, "current"), (LEGACY_DIR, "legacy")] {
            std::fs::create_dir(root.path().join(name)).unwrap();
            std::fs::write(root.path().join(name).join("settings.toml"), content).unwrap();
        }
        assert_eq!(std::fs::read_to_string(path(root.path(), "settings.toml")).unwrap(), "current");
        assert_eq!(std::fs::read_to_string(root.path().join(LEGACY_DIR).join("settings.toml")).unwrap(), "legacy");
    }
}
