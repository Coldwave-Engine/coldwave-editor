use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

use ide_agent::{AgentManager, AgentProvider};
use serde::{Deserialize, Serialize};

const AUTO_FILE: &str = "backend-auto.json";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AutoCommand {
    version: u8,
    program: String,
    args: Vec<String>,
}

impl AutoCommand {
    fn owns(&self, provider: &AgentProvider) -> bool {
        self.version == 1
            && provider.program == self.program
            && provider.args == self.args
            && self.args == provider.default_args
            && provider.command_editable
    }
}

/// Prefer an installed CLI or explicit user override. A tagged app-bundle fallback is
/// reconsidered on every start/retry, so it never becomes an accidental permanent override.
pub fn configure(manager: &AgentManager, state_dir: &Path) -> Result<(), String> {
    let path_only = std::env::var_os("COLDWAVE_AGENT_PATH_ONLY").is_some();
    configure_with(manager, state_dir, app_candidates(), path_only, |provider| provider.installed)?;
    if !path_only {
        configure_provider_fallback(manager, "cursor", cursor_candidates())?;
        configure_provider_fallback(manager, "claude", claude_candidates())?;
        configure_provider_fallback(manager, "opencode", opencode_candidates())?;
        configure_provider_fallback(manager, "copilot", copilot_candidates())?;
        configure_provider_fallback(manager, "gemini", gemini_candidates())?;
    }
    Ok(())
}

fn configure_provider_fallback(manager: &AgentManager, id: &str, candidates: Vec<PathBuf>) -> Result<(), String> {
    let providers = manager.providers();
    let Some(provider) = providers.iter().find(|provider| provider.id == id) else {
        return Ok(());
    };
    let customized =
        provider.command_overridden || provider.args != provider.default_args || !provider.command_editable;
    let Some(program) = fallback(provider.installed, customized, candidates) else {
        return Ok(());
    };
    manager.set_builtin_command(id, Some(program.to_string_lossy().into_owned())).map_err(|error| error.message)?;
    Ok(())
}

fn cursor_candidates() -> Vec<PathBuf> {
    let mut candidates =
        vec![PathBuf::from("/opt/homebrew/bin/cursor-agent"), PathBuf::from("/usr/local/bin/cursor-agent")];
    if let Some(home) = dirs::home_dir() {
        candidates.insert(0, home.join(".local/bin/cursor-agent"));
        candidates.push(home.join(".local/bin/agent"));
    }
    candidates
}

fn claude_candidates() -> Vec<PathBuf> {
    let mut candidates = vec![PathBuf::from("/opt/homebrew/bin/claude"), PathBuf::from("/usr/local/bin/claude")];
    if let Some(home) = dirs::home_dir() {
        candidates.insert(0, home.join(".local/bin/claude"));
        candidates.push(home.join(".claude/local/claude"));
        candidates.push(home.join(".npm-global/bin/claude"));
    }
    candidates
}

fn opencode_candidates() -> Vec<PathBuf> {
    let mut candidates = vec![
        PathBuf::from("/opt/homebrew/bin/opencode"),
        PathBuf::from("/opt/homebrew/bin/opencode-v2"),
        PathBuf::from("/usr/local/bin/opencode"),
        PathBuf::from("/usr/local/bin/opencode-v2"),
    ];
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".opencode/bin/opencode"));
        candidates.push(home.join(".local/bin/opencode"));
        candidates.push(home.join(".bun/bin/opencode"));
    }
    candidates
}

fn copilot_candidates() -> Vec<PathBuf> {
    let mut candidates = vec![PathBuf::from("/opt/homebrew/bin/copilot"), PathBuf::from("/usr/local/bin/copilot")];
    if let Some(home) = dirs::home_dir() {
        candidates.insert(0, home.join(".local/bin/copilot"));
        candidates.push(home.join(".npm-global/bin/copilot"));
    }
    candidates
}

fn gemini_candidates() -> Vec<PathBuf> {
    let mut candidates = vec![PathBuf::from("/opt/homebrew/bin/gemini"), PathBuf::from("/usr/local/bin/gemini")];
    if let Some(home) = dirs::home_dir() {
        candidates.insert(0, home.join(".local/bin/gemini"));
        candidates.push(home.join(".npm-global/bin/gemini"));
    }
    candidates
}

fn configure_with(
    manager: &AgentManager,
    state_dir: &Path,
    candidates: Vec<PathBuf>,
    path_only: bool,
    installed: impl Fn(&AgentProvider) -> bool,
) -> Result<(), String> {
    let record_path = state_dir.join(AUTO_FILE);
    if let Some(record) = read_record(&record_path)? {
        if manager
            .providers()
            .iter()
            .find(|provider| provider.id == "codex")
            .is_some_and(|provider| record.owns(provider))
        {
            manager.set_builtin_command("codex", None).map_err(|error| error.message)?;
        }
        fs::remove_file(&record_path).map_err(|_| metadata_error())?;
    }
    if path_only {
        return Ok(());
    }
    let providers = manager.providers();
    let Some(codex) = providers.iter().find(|provider| provider.id == "codex") else {
        return Ok(());
    };
    let customized = codex.command_overridden || codex.args != codex.default_args || !codex.command_editable;
    let Some(program) = fallback(installed(codex), customized, candidates) else {
        return Ok(());
    };
    let record =
        AutoCommand { version: 1, program: program.to_string_lossy().into_owned(), args: codex.default_args.clone() };
    // Record ownership first. After an interruption, a record can only clear an exact match;
    // a record whose command was never installed is simply discarded.
    write_record(state_dir, &record)?;
    if let Err(error) = manager.set_builtin_command("codex", Some(record.program)) {
        let _ = fs::remove_file(&record_path);
        return Err(error.message);
    }
    Ok(())
}

fn read_record(path: &Path) -> Result<Option<AutoCommand>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(metadata_error()),
    };
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > 65536 {
        return Err(metadata_error());
    }
    let bytes = fs::read(path).map_err(|_| metadata_error())?;
    let record: AutoCommand = serde_json::from_slice(&bytes).map_err(|_| metadata_error())?;
    if record.version != 1 || !Path::new(&record.program).is_absolute() || record.args.len() > 64 {
        return Err(metadata_error());
    }
    Ok(Some(record))
}

fn write_record(state_dir: &Path, record: &AutoCommand) -> Result<(), String> {
    let mut file = tempfile::NamedTempFile::new_in(state_dir).map_err(|_| metadata_error())?;
    serde_json::to_writer(&mut file, record).map_err(|_| metadata_error())?;
    file.write_all(b"\n").map_err(|_| metadata_error())?;
    file.as_file().sync_all().map_err(|_| metadata_error())?;
    file.persist(state_dir.join(AUTO_FILE)).map_err(|_| metadata_error())?;
    #[cfg(unix)]
    fs::File::open(state_dir).and_then(|directory| directory.sync_all()).map_err(|_| metadata_error())?;
    Ok(())
}

fn metadata_error() -> String {
    "Automatic backend discovery could not update backend-auto.json. Inspect the CLI state directory.".into()
}

fn fallback(installed: bool, overridden: bool, candidates: Vec<PathBuf>) -> Option<PathBuf> {
    if installed || overridden {
        return None;
    }
    candidates.into_iter().find(|path| executable(path))
}

fn executable(path: &Path) -> bool {
    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn app_candidates() -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let roots = [Some(PathBuf::from("/Applications")), dirs::home_dir().map(|home| home.join("Applications"))];
        roots
            .into_iter()
            .flatten()
            .flat_map(|root| {
                [
                    root.join("Codex.app/Contents/Resources/codex"),
                    root.join("ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"),
                ]
            })
            .collect()
    }
    #[cfg(not(target_os = "macos"))]
    {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ide_agent::{AgentCatalogs, AgentPaths};
    use std::sync::Arc;

    fn program(root: &Path, name: &str) -> PathBuf {
        let path = root.join(name);
        fs::write(&path, b"fixture, never executed").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        }
        path
    }

    fn manager(root: &Path) -> AgentManager {
        AgentManager::new(
            AgentPaths {
                project_root: root.into(),
                store_dir: root.join("tasks"),
                worktrees_dir: root.join("worktrees"),
                models_file: root.join("models.json"),
                catalogs: Arc::<AgentCatalogs>::default(),
                custom_agents_dir: Some(root.join("agents")),
                home_dir: None,
                env_secrets: None,
            },
            tokio::runtime::Handle::current(),
        )
    }

    fn codex(manager: &AgentManager) -> AgentProvider {
        manager.providers().into_iter().find(|provider| provider.id == "codex").unwrap()
    }

    #[tokio::test]
    async fn path_install_replaces_only_the_owned_app_fallback() {
        let temp = tempfile::tempdir().unwrap();
        let manager = manager(temp.path());
        let app = program(temp.path(), "bundled-codex");
        configure_with(&manager, temp.path(), vec![app.clone()], false, |_| false).unwrap();
        assert_eq!(codex(&manager).program, app.to_str().unwrap());
        assert!(temp.path().join(AUTO_FILE).is_file());
        configure_with(&manager, temp.path(), vec![app], false, |_| true).unwrap();
        assert_eq!(codex(&manager).program, "codex");
        assert!(!temp.path().join(AUTO_FILE).exists());
    }

    #[tokio::test]
    async fn moved_app_refreshes_fallback_and_path_only_removes_owned_override() {
        let temp = tempfile::tempdir().unwrap();
        let manager = manager(temp.path());
        let old = program(temp.path(), "old-codex");
        let new = program(temp.path(), "new-codex");
        configure_with(&manager, temp.path(), vec![old.clone()], false, |_| false).unwrap();
        fs::remove_file(&old).unwrap();
        configure_with(&manager, temp.path(), vec![old, new.clone()], false, |_| false).unwrap();
        assert_eq!(codex(&manager).program, new.to_str().unwrap());
        configure_with(&manager, temp.path(), vec![new], true, |_| false).unwrap();
        assert_eq!(codex(&manager).program, "codex");
        assert!(!temp.path().join(AUTO_FILE).exists());
    }

    #[tokio::test]
    async fn manual_program_and_argument_changes_are_never_cleared_as_owned() {
        let temp = tempfile::tempdir().unwrap();
        let manager = manager(temp.path());
        let app = program(temp.path(), "bundled-codex");
        let custom = program(temp.path(), "custom-codex");
        configure_with(&manager, temp.path(), vec![app.clone()], false, |_| false).unwrap();
        manager.set_builtin_command("codex", Some(custom.to_string_lossy().into_owned())).unwrap();
        configure_with(&manager, temp.path(), vec![app.clone()], false, |_| true).unwrap();
        assert_eq!(codex(&manager).program, custom.to_str().unwrap());
        assert!(!temp.path().join(AUTO_FILE).exists());

        manager.set_builtin_command("codex", None).unwrap();
        configure_with(&manager, temp.path(), vec![app.clone()], false, |_| false).unwrap();
        let file = temp.path().join("agents/codex.toml");
        let existing = fs::read_to_string(&file).unwrap();
        assert!(existing.contains("app-server"));
        fs::write(&file, existing.replace("app-server", "custom-subcommand")).unwrap();
        configure_with(&manager, temp.path(), vec![], true, |_| false).unwrap();
        assert_eq!(codex(&manager).program, app.to_str().unwrap());
        assert_eq!(codex(&manager).args, ["custom-subcommand"]);
    }

    #[test]
    fn fallback_requires_an_executable_file_and_respects_existing_commands() {
        let temp = tempfile::tempdir().unwrap();
        let candidate = program(temp.path(), "codex");
        assert!(fallback(true, false, vec![candidate.clone()]).is_none());
        assert!(fallback(false, true, vec![candidate.clone()]).is_none());
        assert!(fallback(false, false, vec![temp.path().into()]).is_none());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&candidate, fs::Permissions::from_mode(0o600)).unwrap();
            assert!(fallback(false, false, vec![candidate.clone()]).is_none());
        }
    }

    #[cfg(unix)]
    #[test]
    fn auto_metadata_is_private_and_never_reads_symlinks() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let temp = tempfile::tempdir().unwrap();
        let candidate = program(temp.path(), "codex");
        let record = AutoCommand {
            version: 1,
            program: candidate.to_string_lossy().into_owned(),
            args: vec!["app-server".into()],
        };
        write_record(temp.path(), &record).unwrap();
        let path = temp.path().join(AUTO_FILE);
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(read_record(&path).unwrap().unwrap().program, record.program);
        fs::remove_file(&path).unwrap();
        symlink(&candidate, &path).unwrap();
        assert!(read_record(&path).is_err());
        assert_eq!(fs::read_to_string(candidate).unwrap(), "fixture, never executed");
    }
}
