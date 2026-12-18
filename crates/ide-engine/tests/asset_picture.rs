//! A model picture uses the existing read door, over streams without a graphics device.
use ide_engine::{Connection, Session};
use serde_json::{Value, json};
use std::io::{Cursor, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

#[derive(Clone, Default)]
struct Written(Arc<Mutex<Vec<u8>>>);
impl Write for Written {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn session(reply: Value) -> (Session, Written) {
    let written = Written::default();
    let connection = Connection::new(Cursor::new(format!("{reply}\n")), written.clone());
    (Session::over(connection, Path::new("game.toml")), written)
}

#[test]
fn a_model_picture_passes_through_the_read_door_unchanged() {
    let result = json!({ "png": "recorded-by-the-engine", "width": 640, "height": 480,
        "view": {}, "bounds": {}, "clips": [], "bones": [] });
    let (session, written) = session(json!({ "jsonrpc": "2.0", "id": 1, "result": result }));
    let params = json!({ "path": "box.glb", "width": 640, "height": 480, "yaw": 30, "pitch": 20 });
    let said = session.read("assets.picture", &params.to_string()).unwrap();
    assert_eq!(serde_json::from_str::<Value>(&said).unwrap(), result);
    let request: Value = serde_json::from_slice(&written.0.lock().unwrap()).unwrap();
    assert_eq!(request["method"], "assets.picture");
    assert_eq!(request["params"], params);
    assert!(session.read("world.set", "{}").is_err());
}

#[test]
fn an_older_engine_keeps_its_missing_command_answer() {
    let (session, _) = session(json!({ "jsonrpc": "2.0", "id": 1,
        "error": { "code": 1, "message": "E0412: no command has that name" } }));
    assert_eq!(session.read("assets.picture", "{}").unwrap_err().message, "E0412: no command has that name");
}
