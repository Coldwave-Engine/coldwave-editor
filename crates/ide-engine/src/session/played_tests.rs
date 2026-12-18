use super::*;
use crate::capture::Asks;
use std::io::{Cursor, Write};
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

impl Requests {
    /// Each request sent, as its method and parameters.
    fn sent(&self) -> Vec<(String, Value)> {
        String::from_utf8(self.0.lock().unwrap().clone())
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .map(|v| (v["method"].as_str().unwrap().to_owned(), v["params"].clone()))
            .collect()
    }
}

/// A connection whose engine answers `replies` in turn and lists what `asks` says.
fn connection(asks: Asks, replies: &[Value]) -> (Connection, Requests) {
    let text: String = replies
        .iter()
        .enumerate()
        .map(|(i, reply)| format!("{}\n", json!({"jsonrpc": "2.0", "id": i + 1, "result": reply})))
        .collect();
    let requests = Requests::default();
    let mut conn = Connection::new(Cursor::new(text), requests.clone());
    conn.asks = asks;
    (conn, requests)
}

const DOORFAST: Asks = Asks { fast: true, times: false, behind: true, unless: true, checksum: true, show: false };

#[test]
fn a_playing_games_picture_is_the_one_made_while_it_stepped_and_shows_the_step_the_engine_says() {
    let (mut conn, requests) = connection(
        DOORFAST,
        &[
            json!({"step": 121, "checksum": null}),
            json!({"step": 117, "behind": 4, "late": false, "png": "AAAA", "id": "p1", "same": false,
                   "width": 480, "height": 270, "view": {"left": 0, "bottom": 0, "right": 480, "top": 270}}),
        ],
    );
    let (frame, said) = capture(&mut conn, 4, false).unwrap();
    assert_eq!((frame.step, frame.png.as_str(), frame.same), (117, "AAAA", None));
    assert_eq!(said.unwrap()["step"], 121);
    assert_eq!(
        requests.sent(),
        [
            ("game.step".to_owned(), json!({"steps": 4, "checksum": false})),
            ("frame.capture".to_owned(), json!({"fast": true, "behind": true, "unless": ""})),
        ]
    );
    assert_eq!(conn.shown.as_deref(), Some("p1"));
}

#[test]
fn the_picture_shown_already_comes_without_a_png_and_says_so() {
    let (mut conn, requests) = connection(
        DOORFAST,
        &[
            json!({"step": 61, "checksum": "00ff00ff00ff00ff"}),
            json!({"step": 60, "png": null, "id": "p1", "same": true, "width": 480, "height": 270}),
        ],
    );
    conn.shown = Some("p1".to_owned());
    let (frame, _) = capture(&mut conn, 1, true).unwrap();
    assert_eq!((frame.step, frame.png.as_str(), frame.same), (60, "", Some(true)));
    let sent = requests.sent();
    // The step that passes a second keeps its checksum, for going back to check against.
    assert_eq!(sent[0].1, json!({"steps": 1}));
    assert_eq!(sent[1].1["unless"], "p1");
}

#[test]
fn an_engine_without_behind_and_an_eye_of_the_editors_own_are_asked_plainly() {
    let r384 = Asks { fast: true, ..Asks::default() };
    let (mut conn, requests) = connection(
        r384,
        &[
            json!({"step": 5, "checksum": "0"}),
            json!({"png": "BBBB", "width": 2, "height": 2, "view": {"left": 0, "bottom": 0, "right": 2, "top": 2}}),
        ],
    );
    let (frame, _) = capture(&mut conn, 5, false).unwrap();
    assert_eq!((frame.step, frame.png.as_str()), (5, "BBBB"));
    assert_eq!(requests.sent()[0].1, json!({"steps": 5}));
    assert_eq!(requests.sent()[1].1, json!({"fast": true}));

    let (mut conn, requests) = connection(
        DOORFAST,
        &[
            json!({"step": 5}),
            json!({"png": "CCCC", "width": 2, "height": 2, "view": {"left": 0, "bottom": 0, "right": 2, "top": 2}}),
        ],
    );
    conn.wide = Some(crate::types::EngineView { left: 0.0, bottom: 0.0, right: 9.0, top: 9.0 });
    capture(&mut conn, 5, false).unwrap();
    assert!(requests.sent()[1].1.get("behind").is_none());
}

#[test]
fn any_other_picture_forgets_the_one_a_playing_game_showed() {
    let (mut conn, _) = connection(DOORFAST, &[json!({"png": "DDDD"})]);
    conn.shown = Some("p1".to_owned());
    conn.call("frame.capture", json!({"fast": true})).unwrap();
    assert_eq!(conn.shown, None);
}

#[test]
fn the_checksum_is_kept_once_a_second() {
    assert!(!summed(0, 15));
    assert!(summed(50, 65));
    assert!(!summed(61, 119));
    assert!(summed(119, 120));
}
