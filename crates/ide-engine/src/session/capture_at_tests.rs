use super::*;
use crate::Connection;
use std::io::{Cursor, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

#[derive(Clone, Default)]
struct Requests(Arc<Mutex<Vec<u8>>>);
impl Write for Requests {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn session(protocol: &str, reply: Value) -> (Session, Requests) {
    let requests = Requests::default();
    let reader = Cursor::new(format!("{}\n", json!({"jsonrpc": "2.0", "id": 1, "result": reply})));
    let session = Session::over(Connection::new(reader, requests.clone()), Path::new("game.toml"));
    session.listing(protocol);
    (session, requests)
}

#[test]
fn an_older_engine_is_not_asked_to_capture_a_step() {
    let (session, requests) = session("frame.capture {width?: integer} -> {png: png}", Value::Null);
    assert!(session.capture_at(384).unwrap().is_none());
    assert!(requests.0.lock().unwrap().is_empty());
}

#[test]
fn a_step_picture_asks_only_for_capture_and_keeps_the_engines_answer() {
    let (session, requests) = session(
        "frame.capture {step?: integer} -> {png: png, step: integer}",
        json!({"step": 380, "png": "picture", "width": 960, "height": 540}),
    );
    let frame = session.capture_at(384).unwrap().unwrap();
    assert_eq!((frame.step, frame.png.as_str(), frame.width, frame.height), (380, "picture", 960, 540));
    let sent: Value = serde_json::from_slice(&requests.0.lock().unwrap()).unwrap();
    assert_eq!((sent["method"].clone(), sent["params"].clone()), (json!("frame.capture"), json!({"step": 384})));
    assert!(frame.wound.is_none() && frame.kept_to.is_none());
}

#[test]
fn a_capture_that_does_not_echo_the_step_still_answers_the_explicit_request() {
    let (session, _) = session("frame.capture {step?: integer} -> {png: png}", json!({"png": "picture"}));
    assert_eq!(session.capture_at(384).unwrap().unwrap().step, 384);
}

#[test]
fn a_reply_without_a_picture_is_refused() {
    let (session, _) = session("frame.capture {step?: integer} -> {png: png}", json!({"step": 384}));
    assert!(session.capture_at(384).unwrap_err().message.contains("drew no picture"));
}

#[test]
fn an_invalid_returned_step_is_not_replaced_by_the_requested_step() {
    let (session, _) = session("frame.capture {step?: integer} -> {png: png}", json!({"png": "picture", "step": -1}));
    assert!(session.capture_at(384).unwrap_err().message.contains("invalid picture step"));
}
