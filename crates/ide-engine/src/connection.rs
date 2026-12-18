//! One protocol connection: a request line out, its reply line in.

use ide_core::error::ErrorKind;
use ide_core::{IdeError, IdeResult};
use serde_json::{Value, json};
use std::io::{BufRead, Write};

/// The engine's protocol over any pair of streams (the child's pipes, or a socket in tests).
pub struct Connection {
    reader: Box<dyn BufRead + Send>,
    writer: Box<dyn Write + Send>,
    next_id: u64,
    /// The fields of the engine's last refusal (`data`: code, file, line) with its message;
    /// none when the last error named no place.
    refusal: Option<Value>,
    /// The engine answered no `frame.view` (an engine from before it): it is not asked again.
    pub(crate) no_view: bool,
    /// A part of the world wider than the camera's that paused pictures, picks and boxes are
    /// asked in (`frame.capture`'s `view`); none: the camera's own.
    pub(crate) wide: Option<crate::types::EngineView>,
    /// An eye of the editor's own that paused pictures, picks and boxes of a 3D game are asked
    /// from (`eye`); none: the game's camera.
    pub(crate) eye: Option<crate::eye::EngineEye>,
    /// What a picture is asked for besides itself (made fast, timed), as this engine lists it.
    pub(crate) asks: crate::capture::Asks,
    /// Every command asked so far, counted (`asked.rs`).
    pub(crate) asked: crate::asked::Tally,
    /// The id of the picture a playing game last showed (`frame.capture`'s `id`): the next is
    /// asked `unless` it is that one. Any other picture asked forgets it.
    pub(crate) shown: Option<String>,
    /// The commands run in the present hold of the line (`line.rs`), the first few by name.
    pub(crate) ran: Vec<String>,
    pub(crate) ran_count: u32,
}

impl Connection {
    /// Closes the way in: the server reads its input until it ends, and stops there.
    pub fn close_input(&mut self) {
        self.writer = Box::new(std::io::sink());
    }

    /// What the engine last refused, as it named it: `code`, `file`, `line`, `message`.
    pub fn refusal(&self) -> Option<&Value> {
        self.refusal.as_ref()
    }

    /// Asks for something the engine may not have or may not give now: a "no" is not the
    /// game's refusal, so the last one stays as it was. The error is the engine's code, when it gave one.
    pub fn ask(&mut self, method: &str, params: Value) -> Result<Value, Option<String>> {
        let before = self.refusal.clone();
        self.call(method, params).map_err(|error| {
            let code = self.refusal.as_ref().and_then(|fields| fields["code"].as_str().map(str::to_owned));
            self.refusal = before;
            // Without fields the code is what the message starts with.
            code.or_else(|| error.message.split(':').next().filter(|c| c.len() == 5).map(str::to_owned))
        })
    }

    pub fn new(reader: impl BufRead + Send + 'static, writer: impl Write + Send + 'static) -> Self {
        Self {
            reader: Box::new(reader),
            writer: Box::new(writer),
            next_id: 0,
            refusal: None,
            no_view: false,
            wide: None,
            eye: None,
            asks: crate::capture::Asks::default(),
            asked: crate::asked::Tally::new(),
            shown: None,
            ran: Vec::new(),
            ran_count: 0,
        }
    }

    /// Runs one command and returns its result object. An engine error keeps its message,
    /// which starts with the engine's stable code (`E0414: …`).
    pub fn call(&mut self, method: &str, params: Value) -> IdeResult<Value> {
        self.next_id += 1;
        let id = self.next_id;
        self.asked.asking(method, &params);
        crate::line::ran(self, method);
        if method == "frame.capture" {
            self.shown = None;
        }
        let request = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        let began = std::time::Instant::now();
        writeln!(self.writer, "{request}").and_then(|()| self.writer.flush()).map_err(gone)?;
        loop {
            let mut line = String::new();
            if self.reader.read_line(&mut line).map_err(gone)? == 0 {
                return Err(gone("it closed the connection"));
            }
            let mut reply: Value = serde_json::from_str(line.trim()).map_err(|e| {
                IdeError::new(ErrorKind::Protocol, format!("The engine sent a line that is not JSON: {e}"))
            })?;
            // A reply to an earlier request that was abandoned is skipped.
            if reply.get("id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            self.asked.answered(method, line.len(), began.elapsed());
            if let Some(error) = reply.get("error") {
                let message = error.get("message").and_then(Value::as_str).unwrap_or("the engine refused the command");
                let kind = match error.get("code").and_then(Value::as_i64) {
                    Some(1) => ErrorKind::InvalidInput,
                    _ => ErrorKind::Protocol,
                };
                self.refusal = error.get("data").filter(|data| data.is_object()).map(|data| {
                    let mut fields = data.clone();
                    fields["message"] = json!(message);
                    fields
                });
                return Err(IdeError::new(kind, message));
            }
            // Taken, not copied: an answer may be a whole world's list or a picture.
            return Ok(reply.get_mut("result").map(Value::take).unwrap_or(Value::Null));
        }
    }
}

fn gone(why: impl std::fmt::Display) -> IdeError {
    IdeError::unavailable(format!("The game server stopped: {why}"))
}
