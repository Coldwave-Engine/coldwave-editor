//! The script debugger of a served game, over the connection the session already holds:
//! breakpoints, where a script stopped, the functions it is in and their values, and going
//! on. The engine stops a script part way through a step; until it goes on, the game
//! refuses to step (`E0441`) and answers everything that only reads.

use std::path::Path;

use ide_core::IdeResult;
use serde_json::{Value, json};

use crate::session::Session;
use crate::types::{
    EngineDebugEvaluated, EngineDebugFrame, EngineDebugLine, EngineDebugScope, EngineDebugState, EngineDebugValue,
    EngineSaid, EngineSaidLine,
};

fn text(value: &Value) -> Option<String> {
    value.as_str().map(str::to_owned)
}

fn number(value: &Value) -> Option<u32> {
    value.as_u64().and_then(|n| u32::try_from(n).ok())
}

/// One value of a scope or a table, as the engine writes it.
fn value(of: &Value) -> EngineDebugValue {
    EngineDebugValue {
        name: text(&of["name"]).unwrap_or_default(),
        kind: text(&of["type"]).unwrap_or_default(),
        value: text(&of["value"]).unwrap_or_default(),
        reference: number(&of["ref"]),
        entity: text(&of["entity"]),
        entity_name: text(&of["entity_name"]),
    }
}

fn values(of: &Value) -> Vec<EngineDebugValue> {
    of.as_array().into_iter().flatten().map(value).collect()
}

impl Session {
    fn folder(&self) -> &Path {
        self.project.parent().unwrap_or(Path::new(""))
    }

    fn debug_said(&self, reply: &Value) -> EngineDebugState {
        let name = text(&reply["file"]);
        EngineDebugState {
            attached: reply["attached"].as_bool().unwrap_or(false),
            named: reply["named"].as_bool().unwrap_or(false),
            paused: reply["state"].as_str() == Some("paused"),
            step: number(&reply["step"]).unwrap_or(0),
            reason: text(&reply["reason"]),
            file: name.as_deref().map(|name| self.folder().join(name).to_string_lossy().into_owned()),
            name,
            line: number(&reply["line"]),
            error: text(&reply["error"]),
            entity: text(&reply["last_entity"]),
            stops: number(&reply["stops"]).unwrap_or(0),
            waiting: reply["pending_reload"].as_array().into_iter().flatten().filter_map(text).collect(),
        }
    }

    /// Attaches the debugger, so that breakpoints and script errors stop a script at its
    /// line. At step 0 the game is loaded again with the names of its locals.
    pub fn debug_attach(&self) -> IdeResult<EngineDebugState> {
        let said = self.call("debug.attach", json!({ "errors": "stop" }))?;
        self.debugging.store(true, std::sync::atomic::Ordering::Relaxed);
        Ok(self.debug_said(&said))
    }

    /// Whether a script is stopped, and where.
    pub fn debug_state(&self) -> IdeResult<EngineDebugState> {
        Ok(self.debug_said(&self.call("debug.state", json!({}))?))
    }

    /// Makes `lines` (counted from 1) the breakpoints of `file`, a path inside the game's
    /// folder, and says where the engine put each: that line, or the next that has code.
    pub fn debug_breakpoints(&self, file: &Path, lines: &[u32]) -> IdeResult<Vec<EngineDebugLine>> {
        let name = file.strip_prefix(self.folder()).unwrap_or(file).to_string_lossy().replace('\\', "/");
        let reply = self.call("debug.breakpoints", json!({ "file": name.clone(), "lines": lines }))?;
        // Any breakpoint set: the game is played live from now on, so that it stops there.
        let mut set = self.breakpoints.lock();
        set.insert(name, lines.len());
        self.breaking.store(set.values().any(|n| *n > 0), std::sync::atomic::Ordering::Relaxed);
        drop(set);
        let placed = reply["breakpoints"].as_array().into_iter().flatten();
        Ok(placed
            .filter_map(|b| Some(EngineDebugLine { asked: number(&b["asked"])?, line: number(&b["line"]) }))
            .collect())
    }

    /// The functions the stopped script is in, the innermost first.
    pub fn debug_stack(&self) -> IdeResult<Vec<EngineDebugFrame>> {
        let reply = self.call("debug.stack", json!({}))?;
        let frames = reply["frames"].as_array().into_iter().flatten();
        Ok(frames
            .map(|frame| {
                let name = text(&frame["file"]).unwrap_or_default();
                EngineDebugFrame {
                    file: self.folder().join(&name).to_string_lossy().into_owned(),
                    name,
                    function: text(&frame["function"]).unwrap_or_default(),
                    line: number(&frame["line"]).unwrap_or(0),
                }
            })
            .collect())
    }

    /// The values one function of the stopped script can see: its own, then those of the
    /// functions around it.
    pub fn debug_scope(&self, frame: u32) -> IdeResult<EngineDebugScope> {
        let reply = self.call("debug.scope", json!({ "frame": frame }))?;
        Ok(EngineDebugScope { locals: values(&reply["locals"]), upvalues: values(&reply["upvalues"]) })
    }

    /// Runs `text` (an expression, or statements whose `return` gives the value) where the
    /// stopped script stands, in the function `frame` of its stack: it sees that function's
    /// locals and upvalues and the script API, and may change the game as a script can.
    pub fn debug_evaluate(&self, text_: &str, frame: u32) -> IdeResult<EngineDebugEvaluated> {
        let reply = self.call("debug.evaluate", json!({ "text": text_, "frame": frame }))?;
        Ok(EngineDebugEvaluated {
            value: EngineDebugValue {
                name: text_.to_owned(),
                kind: text(&reply["type"]).unwrap_or_default(),
                value: text(&reply["value"]).unwrap_or_default(),
                reference: number(&reply["ref"]),
                entity: text(&reply["entity"]),
                entity_name: text(&reply["entity_name"]),
            },
            thing: text(&reply["entity_name"]).or_else(|| text(&reply["entity"])),
            entity: text(&reply["entity"]),
            note: text(&reply["note"]),
        })
    }

    /// The entries of a table a value named by `reference`.
    pub fn debug_expand(&self, reference: u32) -> IdeResult<Vec<EngineDebugValue>> {
        Ok(values(&self.call("debug.expand", json!({ "ref": reference }))?["entries"]))
    }

    /// Runs the stopped script to its next line: `over` a call, `into` it, or `out` of the
    /// function it is in. A script that ends first lets the game's step finish.
    pub fn debug_step(&self, kind: &str) -> IdeResult<EngineDebugState> {
        Ok(self.debug_said(&self.call("debug.step", json!({ "kind": kind }))?))
    }

    /// What the game said after line number `after` (0 for all the engine keeps): what its
    /// scripts printed, each with the place of the `print`, and its warnings. `made` is the
    /// number of the newest line; one smaller than the last answer's means the game was
    /// loaded again and counts from 0.
    pub fn said(&self, after: u32) -> IdeResult<EngineSaid> {
        let reply = self.call("log.since", json!({ "after": after }))?;
        let lines = reply["lines"].as_array().into_iter().flatten();
        Ok(EngineSaid {
            made: number(&reply["made"]).unwrap_or(0),
            lines: lines
                .map(|line| {
                    let name = text(&line["file"]);
                    EngineSaidLine {
                        number: number(&line["n"]).unwrap_or(0),
                        step: number(&line["step"]).unwrap_or(0),
                        warning: line["kind"].as_str() == Some("warning"),
                        file: name.as_deref().map(|name| self.folder().join(name).to_string_lossy().into_owned()),
                        name,
                        line: number(&line["line"]),
                        text: text(&line["text"]).unwrap_or_default(),
                    }
                })
                .collect(),
        })
    }

    /// Lets the stopped step finish. It may stop again, at another breakpoint.
    pub fn debug_continue(&self) -> IdeResult<EngineDebugState> {
        Ok(self.debug_said(&self.call("debug.continue", json!({}))?))
    }
}
