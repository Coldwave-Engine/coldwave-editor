use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::process::Stdio;
use std::time::Duration;

use ide_web::crew_connector::{Command, MAX_REPLY_BYTES, MAX_REQUEST_BYTES, Reply, Request, Response, VERSION};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout};

pub(super) type Pending<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;
pub(super) trait Transport: Send {
    fn request(&mut self, command: Command) -> Pending<'_, Result<Reply, String>>;
    fn shutdown(&mut self) -> Pending<'_, ()>;
}

pub(super) struct Native {
    root: PathBuf,
    state_dir: PathBuf,
    child: Option<Child>,
    input: Option<ChildStdin>,
    output: Option<BufReader<ChildStdout>>,
    next: u64,
}
impl Native {
    pub fn new(root: PathBuf, state_dir: PathBuf) -> Self {
        Self { root, state_dir, child: None, input: None, output: None, next: 0 }
    }
    fn start(&mut self) -> Result<(), String> {
        if self.child.is_some() {
            return Ok(());
        }
        // No configured server: the connector is never started, so nothing reaches the network.
        if ide_web::crew_surface::origin().is_empty() {
            return Err(not_connected());
        }
        let program = connector_program()?;
        let mut command = tokio::process::Command::new(program);
        command
            .arg("--state-dir")
            .arg(&self.state_dir)
            .arg("--project")
            .arg(&self.root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        ide_core::process::own_group(command.as_std_mut());
        let mut child = command.spawn().map_err(|_| "Could not start the Crew connector. Check its installation.")?;
        self.input = child.stdin.take();
        self.output = child.stdout.take().map(BufReader::new);
        self.child = Some(child);
        Ok(())
    }
    async fn exchange(&mut self, command: Command) -> Result<Reply, String> {
        self.next = self.next.checked_add(1).ok_or("Crew request identifiers were exhausted.")?;
        let request = Request { version: VERSION, id: self.next, command };
        request.validate().map_err(str::to_owned)?;
        let mut bytes = serde_json::to_vec(&request).map_err(|_| "Could not encode the Crew request.")?;
        if bytes.len() + 1 > MAX_REQUEST_BYTES {
            return Err("Crew request exceeded its size limit.".into());
        }
        bytes.push(b'\n');
        self.start()?;
        let input = self.input.as_mut().ok_or("Crew connector input closed.")?;
        input.write_all(&bytes).await.map_err(|_| "Crew connector disconnected before confirming the request.")?;
        input.flush().await.map_err(|_| "Crew connector disconnected before confirming the request.")?;
        let output = self.output.as_mut().ok_or("Crew connector output closed.")?;
        let bytes = line(output).await?;
        parse_response(&bytes, request.id)
    }
    fn stop(&mut self) {
        self.input = None;
        self.output = None;
        if let Some(mut child) = self.child.take() {
            if let Some(pid) = child.id() {
                ide_core::process::kill_tree_of(pid);
            }
            let _ = child.start_kill();
        }
    }
}
impl Transport for Native {
    fn request(&mut self, command: Command) -> Pending<'_, Result<Reply, String>> {
        Box::pin(async move {
            let result = tokio::time::timeout(Duration::from_secs(40), self.exchange(command))
                .await
                .map_err(|_| "Crew connector did not confirm the request in time.".to_owned())
                .and_then(|result| result);
            if result.is_err() {
                self.stop();
            }
            result
        })
    }
    fn shutdown(&mut self) -> Pending<'_, ()> {
        Box::pin(async move {
            if self.child.is_some() {
                let _ = tokio::time::timeout(Duration::from_secs(2), self.exchange(Command::Shutdown)).await;
            }
            self.stop();
        })
    }
}
impl Drop for Native {
    fn drop(&mut self) {
        self.stop();
    }
}

async fn line(reader: &mut BufReader<ChildStdout>) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let bytes = reader.fill_buf().await.map_err(|_| "Could not read the Crew connector reply.")?;
        if bytes.is_empty() {
            return Err("Crew connector closed without confirming the request.".into());
        }
        let end = bytes.iter().position(|byte| *byte == b'\n');
        let count = end.map_or(bytes.len(), |end| end + 1);
        if out.len() + count > MAX_REPLY_BYTES {
            return Err("Crew connector reply exceeded its size limit.".into());
        }
        out.extend_from_slice(&bytes[..count]);
        reader.consume(count);
        if end.is_some() {
            return Ok(out);
        }
    }
}
pub(super) fn not_connected() -> String {
    format!(
        "{} (terminal: export {}=https://your-server)",
        ide_web::crew_surface::NOT_CONNECTED,
        ide_web::crew_surface::SERVER_ENV
    )
}
pub(super) fn preflight(command: Command) -> Result<(), String> {
    let request = Request { version: VERSION, id: u64::MAX, command };
    request.validate().map_err(str::to_owned)?;
    let bytes = serde_json::to_vec(&request).map_err(|_| "Could not encode the Crew request.")?;
    if bytes.len() + 1 > MAX_REQUEST_BYTES {
        return Err("Crew request exceeded its size limit. Shorten the message before sending.".into());
    }
    Ok(())
}
fn parse_response(bytes: &[u8], id: u64) -> Result<Reply, String> {
    if bytes.len() > MAX_REPLY_BYTES {
        return Err("Crew connector reply exceeded its size limit.".into());
    }
    let response: Response = serde_json::from_slice(bytes).map_err(|_| "Crew connector returned an invalid reply.")?;
    if response.version != VERSION || response.id != id {
        return Err("Crew connector reply did not match this request.".into());
    }
    match response.result {
        Reply::Error { message } => {
            if message.len() > 2048 || message.chars().any(char::is_control) {
                return Err("Crew connector could not complete the request.".into());
            }
            Err(message)
        }
        reply => Ok(reply),
    }
}
fn executable(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else { return false };
    if !path.is_absolute() || !metadata.is_file() {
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
const CONNECTOR_BUNDLE_EXE: &str = "Coldwave Crew Connector.app/Contents/MacOS/coldwave-crew-connector";

fn connector_candidates(binary: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    let resolved = dunce::canonicalize(binary).unwrap_or_else(|_| binary.to_path_buf());
    for exe in [resolved.as_path(), binary] {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join(CONNECTOR_BUNDLE_EXE));
            candidates.push(parent.join("coldwave-crew-connector"));
            // When launched via a Cargo target dir or desktop `Coldwave.app/Contents/MacOS/openidea`,
            // also check sibling target dirs, `Contents/Resources/`, and `dist/pilot-cli-macos/`.
            if let Some(contents) = parent.parent() {
                candidates.push(contents.join("Resources").join(CONNECTOR_BUNDLE_EXE));
                candidates.push(contents.join("release/coldwave-crew-connector"));
                candidates.push(contents.join("debug/coldwave-crew-connector"));
                if let Some(repo_or_target) = contents.parent() {
                    candidates.push(repo_or_target.join("dist/pilot-cli-macos").join(CONNECTOR_BUNDLE_EXE));
                    candidates.push(repo_or_target.join("target/release/coldwave-crew-connector"));
                    candidates.push(repo_or_target.join("target/debug/coldwave-crew-connector"));
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = home {
            candidates.push(home.join(".local/share/coldwave").join(CONNECTOR_BUNDLE_EXE));
            candidates.push(home.join(".local/share/coldwave/cli/coldwave-crew-connector"));
            candidates.push(home.join("Applications").join(CONNECTOR_BUNDLE_EXE));
        }
        candidates.push(PathBuf::from("/Applications").join(CONNECTOR_BUNDLE_EXE));
    }
    #[cfg(not(target_os = "macos"))]
    let _ = home;
    candidates
}

fn connector_program() -> Result<PathBuf, String> {
    if let Some(program) = std::env::var_os("COLDWAVE_CREW_CONNECTOR") {
        let program = PathBuf::from(program);
        return executable(&program)
            .then_some(program)
            .ok_or_else(|| "COLDWAVE_CREW_CONNECTOR must name an absolute executable file.".into());
    }
    let binary = std::env::current_exe().map_err(|_| "Could not locate the terminal executable.")?;
    connector_candidates(&binary, dirs::home_dir().as_deref()).into_iter().find(|path| executable(path)).ok_or_else(
        || "Local Crew connector (`coldwave-crew-connector`) was not found next to this CLI or in ~/.local/share/coldwave.".into(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replies_cannot_cross_request_or_protocol_boundaries() {
        assert!(parse_response(br#"{"version":1,"id":4,"result":{"kind":"done"}}"#, 4).is_ok());
        assert!(parse_response(br#"{"version":1,"id":3,"result":{"kind":"done"}}"#, 4).is_err());
        assert!(parse_response(br#"{"version":2,"id":4,"result":{"kind":"done"}}"#, 4).is_err());
        assert!(parse_response(&vec![b' '; MAX_REPLY_BYTES + 1], 4).is_err());
    }

    #[tokio::test]
    async fn without_a_server_the_connector_is_never_started() {
        if std::env::var_os(ide_web::crew_surface::SERVER_ENV).is_some() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let mut native = Native::new(dir.path().into(), dir.path().into());
        let error = native.request(Command::Status).await.unwrap_err();
        assert!(error.starts_with("Not connected: set a server in Settings"), "{error}");
        assert!(native.child.is_none());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn connector_candidates_follow_symlinked_cli_and_home_bundles() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let dist = dir.path().join("dist");
        let bin = dir.path().join("bin");
        let home = dir.path().join("home");
        std::fs::create_dir_all(&dist).unwrap();
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(&home).unwrap();
        let real_cli = dist.join("coldwave");
        std::fs::write(&real_cli, "cli").unwrap();
        let linked_cli = bin.join("coldwave-agent");
        std::os::unix::fs::symlink(&real_cli, &linked_cli).unwrap();
        let bundled = dist.join(CONNECTOR_BUNDLE_EXE);
        std::fs::create_dir_all(bundled.parent().unwrap()).unwrap();
        std::fs::write(&bundled, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&bundled, std::fs::Permissions::from_mode(0o755)).unwrap();

        let found = connector_candidates(&linked_cli, Some(&home)).into_iter().find(|path| executable(path)).unwrap();
        assert_eq!(found, dunce::canonicalize(&bundled).unwrap());
    }
}
