//! Dedicated WebKit session owner. Only this private pipe accepts commands.
use ide_web::crew_connector::{self as wire, Reply, Request, Response};
use std::{
    fs,
    io::{self, BufRead, Write},
    path::PathBuf,
    sync::mpsc,
};
#[cfg(any(target_os = "macos", test))]
mod lifecycle;
#[cfg(target_os = "macos")]
mod macos;

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
struct Config {
    root: PathBuf,
    state: PathBuf,
    _lock: fs::File,
}
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
enum Input {
    Request(Box<Request>),
    Closed,
}
fn read_request(reader: &mut impl BufRead) -> io::Result<Option<Request>> {
    let mut bytes = Vec::new();
    loop {
        let chunk = reader.fill_buf()?;
        if chunk.is_empty() {
            return if bytes.is_empty() { Ok(None) } else { Err(io::Error::other("Incomplete connector request.")) };
        }
        let end = chunk.iter().position(|byte| *byte == b'\n').map(|n| n + 1);
        let count = end.unwrap_or(chunk.len());
        if bytes.len() + count > wire::MAX_REQUEST_BYTES {
            return Err(io::Error::other("Connector request is too large."));
        }
        bytes.extend_from_slice(&chunk[..count]);
        reader.consume(count);
        if end.is_some() {
            break;
        }
    }
    serde_json::from_slice(&bytes).map(Some).map_err(|_| io::Error::other("Invalid connector request."))
}
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn respond(id: u64, result: Reply) -> bool {
    let response = Response { version: wire::VERSION, id, result };
    let Ok(mut bytes) = serde_json::to_vec(&response) else { return false };
    if bytes.len() > wire::MAX_REPLY_BYTES {
        return false;
    }
    bytes.push(b'\n');
    let mut output = io::stdout().lock();
    output.write_all(&bytes).and_then(|()| output.flush()).is_ok()
}
fn config() -> Result<Config, &'static str> {
    // No configured server: stop before any window, profile or network use.
    if ide_web::crew_surface::origin().is_empty() {
        return Err("Not connected: set a server in Settings (COLDWAVE_CREW_SERVER for this connector).");
    }
    let mut args = std::env::args_os().skip(1);
    let mut root = None;
    let mut state = None;
    while let Some(arg) = args.next() {
        match arg.to_str() {
            Some("--project") if root.is_none() => root = args.next().map(PathBuf::from),
            Some("--state-dir") if state.is_none() => state = args.next().map(PathBuf::from),
            _ => return Err("Expected --project and --state-dir."),
        }
    }
    let root = root.filter(|p| p.is_absolute()).ok_or("An absolute project directory is required.")?;
    let state = state.filter(|p| p.is_absolute()).ok_or("An absolute state directory is required.")?;
    let root = dunce::canonicalize(root).map_err(|_| "The project directory is unavailable.")?;
    let state = dunce::canonicalize(state).map_err(|_| "The state directory is unavailable.")?;
    if !root.is_dir() || !state.is_dir() {
        return Err("Project and state must be directories.");
    }
    let path = state.join("crew-connector.lock");
    if fs::symlink_metadata(&path).is_ok_and(|m| !m.is_file() || m.file_type().is_symlink()) {
        return Err("The Crew connector lock is not a regular file.");
    }
    let mut options = fs::OpenOptions::new();
    options.create(true).read(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let lock = options.open(path).map_err(|_| "Could not open the Crew connector lock.")?;
    lock.try_lock().map_err(|_| "Another connector owns this Crew session.")?;
    Ok(Config { root, state, _lock: lock })
}
fn main() {
    if std::env::args().any(|arg| arg == "--help") {
        eprintln!(
            "coldwave-crew-connector --project <absolute directory> --state-dir <absolute directory>\nThe server comes from COLDWAVE_CREW_SERVER; without it the connector exits.\nPrivate Crew WebKit pipe protocol; macOS 14+."
        );
        return;
    }
    let result = (|| {
        let config = config()?;
        let (tx, rx) = mpsc::sync_channel(8);
        std::thread::spawn(move || {
            let mut input = io::stdin().lock();
            while let Ok(Some(request)) = read_request(&mut input) {
                if tx.send(Input::Request(Box::new(request))).is_err() {
                    return;
                }
            }
            let _ = tx.send(Input::Closed);
        });
        #[cfg(target_os = "macos")]
        return macos::run(config, rx);
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (config, rx);
            Err::<(), &'static str>("Crew's native connector requires macOS 14 or later.")
        }
    })();
    if let Err(error) = result {
        eprintln!("{error}");
        std::process::exit(1);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pipe_rejects_partial_oversized_and_untyped_frames() {
        assert!(read_request(&mut io::Cursor::new(b"{}" as &[u8])).is_err());
        assert!(read_request(&mut io::Cursor::new(vec![b'a'; wire::MAX_REQUEST_BYTES + 1])).is_err());
        assert!(read_request(&mut io::Cursor::new(b"{\"url\":\"https://other.example\"}\n" as &[u8])).is_err());
        assert!(read_request(&mut io::Cursor::new(b"" as &[u8])).unwrap().is_none());
    }
}
