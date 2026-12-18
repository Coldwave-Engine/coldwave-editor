//! A change's lines (`copy.diff`, the party engine's, after r198): for a copy, its files against
//! its base; for a landing, what it wrote against the files just before it, with `undone` when
//! `project.undo` took it back. Each file with its lines added and taken out (bytes, for one that
//! is not text) and its hunks, each where it starts on both sides and its lines, a line the
//! engine shortened marked `cut`; bounded (400 lines in all, 400 characters a line), `truncated`
//! when anything was left out. An engine without it (r198) refuses the command (E0412): that is
//! said as no answer, never as an error, so the landing card says it waits. A landing whose texts
//! are not kept any more is the engine's refusal (E0551), passed on as such.

use ide_core::IdeResult;
use serde::{Deserialize, Serialize};
use serde_json::json;
use specta::Type;

use super::{Session, parse};

/// The engine's answer for a change's lines.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyDiff {
    #[serde(default)]
    pub files: Vec<EngineDiffFile>,
    /// Lines, or the end of a line, were left out to keep the answer small.
    #[serde(default)]
    pub truncated: bool,
    /// The copy, or the copy whose landing it was.
    #[serde(default)]
    pub copy: Option<String>,
    /// For a landing: its number.
    #[serde(default)]
    pub landing: Option<u32>,
    /// For a landing: whether `project.undo` took it back; none for one of an earlier session.
    #[serde(default)]
    pub undone: Option<bool>,
}

/// One file of a change: its counts, and its hunks unless it is not text.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineDiffFile {
    pub path: String,
    /// Lines added; bytes after, for a file that is not text (none when it was taken away).
    #[serde(default)]
    pub added: Option<u64>,
    /// Lines taken out; bytes before, for a file that is not text (none when it is new).
    #[serde(default)]
    pub removed: Option<u64>,
    #[serde(default)]
    pub binary: bool,
    #[serde(default)]
    pub hunks: Vec<EngineDiffHunk>,
}

/// One hunk: the line it starts at before and after the change (from 1), and its lines.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineDiffHunk {
    pub old_from: u32,
    pub new_from: u32,
    #[serde(default)]
    pub lines: Vec<EngineDiffLine>,
}

/// One line of a hunk: "+" added, "-" taken out, " " around them; `cut` when the engine shortened it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineDiffLine {
    pub op: String,
    pub text: String,
    #[serde(default)]
    pub cut: bool,
}

impl Session {
    /// A copy's change against its base, or a landing's against the files before it (`copy.diff`).
    /// None from an engine that does not answer it (r198 and before).
    pub fn copy_diff(&self, copy: Option<&str>, landing: Option<u32>) -> IdeResult<Option<EngineCopyDiff>> {
        let mut params = json!({});
        if let Some(copy) = copy {
            params["copy"] = json!(copy);
        }
        if let Some(landing) = landing {
            params["landing"] = json!(landing);
        }
        match self.call("copy.diff", params) {
            Ok(said) => parse(said).map(Some),
            Err(refused) if refused.message.contains("E0412") => Ok(None),
            Err(other) => Err(other),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The answer as the party engine's protocol writes it: one file, one hunk, a line taken out
    /// and two added, the last cut; and a file that is not text, by its sizes, new.
    #[test]
    fn a_diff_reads_as_the_ask_writes_it() {
        let said = json!({
            "copy": "lip", "landing": 1, "undone": false,
            "files": [{ "path": "ball.luau", "added": 2, "removed": 1, "binary": false, "hunks": [{
                "old_from": 14, "new_from": 14, "lines": [
                    { "op": "-", "text": "set(ball, \"Transform\", \"x\", x + state.vx * dt)" },
                    { "op": "+", "text": "if x <= RADIUS then state.vx = -state.vx end" },
                    { "op": "+", "text": "set(ball, \"Transform\", \"x\", x)", "cut": true }
                ]
            }]}],
            "truncated": false
        });
        let diff: EngineCopyDiff = parse(said).unwrap();
        let file = &diff.files[0];
        assert_eq!((file.path.as_str(), file.added, file.removed, file.binary), ("ball.luau", Some(2), Some(1), false));
        assert_eq!((diff.copy.as_deref(), diff.landing, diff.undone), (Some("lip"), Some(1), Some(false)));
        let ops: Vec<&str> = file.hunks[0].lines.iter().map(|line| line.op.as_str()).collect();
        assert_eq!(ops, ["-", "+", "+"]);
        assert!(file.hunks[0].lines[2].cut && !diff.truncated);
        let picture: EngineDiffFile =
            parse(json!({"path": "art/a.png", "added": 812, "removed": null, "binary": true, "hunks": []})).unwrap();
        assert_eq!((picture.added, picture.removed, picture.binary), (Some(812), None, true));
    }
}
