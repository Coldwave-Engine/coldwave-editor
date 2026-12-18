//! The game's copies, each one command of the engine with its answer typed as the engine gives
//! it (r195 on): a copy made (`copy.make`), the copies listed (`copy.list`), a copy's change
//! tested against the game as it runs (`change.test {copy, with}`), landed in the person's
//! game (`copy.land`), put on what has landed (`copy.rebase`), the landing log
//! (`copy.landed`) and a copy dropped (`copy.drop`).
//!
//! A copy is the game's files in a folder of its own (`.frost/copies/NAME/`) and a world of its
//! own in the same engine. Made for a conversation, its hand joins by a file the engine writes
//! for it alone; that file holds the hand's token, and its path never leaves this crate: the
//! answer the editor passes on has no `file`, and the file is moved to the conversation's own
//! join path and deleted where the engine wrote it ([`crate::join`]).
//!
//! The fields keep the engine's own names (`last_change`, `first_differs`), both ways.

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;

use super::{Session, parse};

/// Where a copy was made from: the landing it plays on, and the person's step and checksum then.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyBase {
    #[serde(default)]
    pub landing: u32,
    #[serde(default)]
    pub step: Option<u32>,
    #[serde(default)]
    pub checksum: Option<String>,
}

/// What `copy.make` answers, less the join file: the copy's name, its hand, its folder and base.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyMade {
    pub copy: String,
    #[serde(default)]
    pub hand: Option<u32>,
    pub folder: String,
    #[serde(default)]
    pub base: EngineCopyBase,
    #[serde(default)]
    pub bytes: u64,
    #[serde(default)]
    pub ms: f64,
}

/// A file a copy changed against its base: the first line that differs, lines added and removed.
/// All three are none for a file that is not text (a picture, a sound): the engine answers
/// null there, and a null is never read as a count of 0.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyFile {
    pub path: String,
    #[serde(default)]
    pub line: Option<u32>,
    #[serde(default)]
    pub added: Option<u32>,
    #[serde(default)]
    pub removed: Option<u32>,
}

/// The first step a said part differs at.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyFirst {
    pub part: String,
    #[serde(default)]
    pub step: Option<u32>,
}

/// What a test was played on: the landing, and the copies under it (`with`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineTestOn {
    #[serde(default)]
    pub landing: u32,
    #[serde(default)]
    pub with: Vec<String>,
}

/// A copy's last test, as `copy.list` keeps it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyTest {
    #[serde(default)]
    pub passes: Option<bool>,
    #[serde(default)]
    pub line: String,
    #[serde(default)]
    pub first: Vec<EngineCopyFirst>,
    /// The copy's count when it was tested: older than `last_change.n`, it says nothing of now.
    #[serde(default)]
    pub n: u32,
    #[serde(default)]
    pub on: EngineTestOn,
}

/// How many tests a copy has had, and how many failed.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyTests {
    #[serde(default)]
    pub run: u32,
    #[serde(default)]
    pub failed: u32,
}

/// The last file a copy's hand saved: its name, the first line that differs, at the copy's step.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyChange {
    #[serde(default)]
    pub what: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub line: Option<u32>,
    #[serde(default)]
    pub step: u32,
    #[serde(default)]
    pub n: u32,
    #[serde(default)]
    pub error: Option<String>,
}

/// The last run a copy's hand played: to which step, and the copy's count then.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyRun {
    #[serde(default)]
    pub to_step: u32,
    #[serde(default)]
    pub checksum: Option<String>,
    #[serde(default)]
    pub n: u32,
}

/// One copy, as `copy.list` gives it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopy {
    pub copy: String,
    #[serde(default)]
    pub hand: Option<u32>,
    /// The hand's name, as it said it or as it was made for.
    #[serde(default)]
    pub who: Option<String>,
    /// What it was asked, given at `copy.make`.
    #[serde(default)]
    pub about: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    /// "live" or "parked".
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub step: u32,
    #[serde(default)]
    pub checksum: Option<String>,
    /// Landings it has not picked up (`copy.rebase`); none for a copy found with no record (r196).
    #[serde(default)]
    pub behind: Option<u32>,
    /// A command of its own is running in it now.
    #[serde(default)]
    pub busy: bool,
    /// What it changed against its base; none for a copy found with no record (r196).
    #[serde(default)]
    pub files: Option<Vec<EngineCopyFile>>,
    /// What it said it changes, at its last test or landing.
    #[serde(default)]
    pub says: Vec<String>,
    #[serde(default)]
    pub test: Option<EngineCopyTest>,
    #[serde(default)]
    pub tests: EngineCopyTests,
    #[serde(default)]
    pub last_change: Option<EngineCopyChange>,
    #[serde(default)]
    pub last_run: Option<EngineCopyRun>,
    /// Where it was made from; none for a copy found with no record of it (r196: never woken,
    /// landed or rebased until dropped).
    #[serde(default)]
    pub base: Option<EngineCopyBase>,
    #[serde(default)]
    pub bytes: u64,
    #[serde(default)]
    pub idle_s: f64,
    #[serde(default)]
    pub folder: String,
}

/// What `copy.list` answers: the last landing, and the copies that are live.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopies {
    #[serde(default)]
    pub landing: u32,
    #[serde(default)]
    pub copies: Vec<EngineCopy>,
    /// The editor's own word, not the engine's answer: this engine parks, wakes and hands over a
    /// copy (`copy.park` and `copy.give`, r196 on).
    #[serde(default)]
    pub keeps: bool,
}

/// One stage of a test: loads, plays, said, pictures; `passes` none where it did not get there.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineTestStage {
    pub name: String,
    #[serde(default)]
    pub passes: Option<bool>,
    #[serde(default)]
    pub line: Option<String>,
}

/// A part the change said, and the first step it differs at (none: never).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineTestSaid {
    pub part: String,
    #[serde(default)]
    pub from: u32,
    #[serde(default)]
    pub first_differs: Option<u32>,
}

/// Where a test found the run went another way: the step, the value now and as it was, who
/// wrote it; or, for a thing made or gone, the engine's sentence (`said`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineTestDiffers {
    /// Each change's observed values; absent on older engines.
    #[serde(default)]
    pub comparison: Option<crate::EngineTestComparison>,
    #[serde(default)]
    pub step: Option<u32>,
    #[serde(default)]
    pub entity: Option<String>,
    #[serde(default)]
    pub component: Option<String>,
    #[serde(default)]
    pub field: Option<String>,
    /// The value with this change, as the engine writes it.
    #[serde(default)]
    pub value: Option<String>,
    /// The value without it (alone, for a landing held on top of another).
    #[serde(default)]
    pub was: Option<String>,
    #[serde(default)]
    pub writer: Option<String>,
    #[serde(default)]
    pub said: Option<String>,
}

/// Lines a copy changed in one file, from and to.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineLines {
    pub path: String,
    #[serde(default)]
    pub from: u32,
    #[serde(default)]
    pub to: u32,
    /// Its lines added and taken out, as `copy.diff` counts them; none from an engine before it.
    #[serde(default)]
    pub added: Option<u32>,
    #[serde(default)]
    pub removed: Option<u32>,
}

/// A copy whose change was in a test, with the lines it changed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineTestHand {
    pub copy: String,
    #[serde(default)]
    pub who: Option<String>,
    #[serde(default)]
    pub lines: Vec<EngineLines>,
}

/// What `change.test` answers for a copy's change.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineChangeTested {
    #[serde(default)]
    pub passes: Option<bool>,
    #[serde(default)]
    pub line: String,
    #[serde(default)]
    pub stages: Vec<EngineTestStage>,
    #[serde(default)]
    pub said: Vec<EngineTestSaid>,
    #[serde(default)]
    pub differs: Option<EngineTestDiffers>,
    #[serde(default)]
    pub on: EngineTestOn,
    #[serde(default)]
    pub hands: Vec<EngineTestHand>,
    #[serde(default)]
    pub steps: u32,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub ms: f64,
}

/// A file a landing wrote, with the SHA-256 of what it wrote.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineLandingWrote {
    pub path: String,
    #[serde(default)]
    pub sha256: String,
}

/// What `copy.land` answers: landed or not, in the engine's sentence; the landing's number and
/// its change (which `project.undo` takes back); what was written; and the test it was held to.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyLanded {
    #[serde(default)]
    pub landed: bool,
    #[serde(default)]
    pub landing: Option<u32>,
    #[serde(default)]
    pub change: Option<u32>,
    #[serde(default)]
    pub wrote: Vec<EngineLandingWrote>,
    /// Who it waits for, when its hand may not land it itself.
    #[serde(default)]
    pub waits: Option<String>,
    #[serde(default)]
    pub line: String,
    #[serde(default)]
    pub test: Option<EngineChangeTested>,
    #[serde(default)]
    pub reloaded: bool,
    #[serde(default)]
    pub problem: Option<String>,
    #[serde(default)]
    pub ms: f64,
}

/// What `copy.rebase` answers: the copy's new base, the files merged and those it left alone.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyRebased {
    pub copy: String,
    #[serde(default)]
    pub base: EngineCopyBase,
    #[serde(default)]
    pub merged: Vec<String>,
    #[serde(default)]
    pub untouched: Vec<String>,
    #[serde(default)]
    pub ms: f64,
}

/// One entry of the landing log: a landing, or one held.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineLanding {
    pub n: u32,
    pub copy: String,
    #[serde(default)]
    pub who: Option<String>,
    #[serde(default)]
    pub about: Option<String>,
    #[serde(default)]
    pub files: Vec<EngineLines>,
    #[serde(default)]
    pub says: Vec<String>,
    #[serde(default)]
    pub first: Vec<EngineCopyFirst>,
    /// "landed" or "held".
    #[serde(default)]
    pub verdict: String,
    #[serde(default)]
    pub line: String,
    /// "itself", "the person" or "the folder".
    #[serde(default)]
    pub by: Option<String>,
    /// Seconds since 1970.
    #[serde(default)]
    pub at: Option<u64>,
    #[serde(default)]
    pub tests: EngineCopyTests,
    #[serde(default)]
    pub landing: Option<u32>,
    #[serde(default)]
    pub change: Option<u32>,
    /// Taken back by `project.undo`; none for a landing of an earlier session (r196), whose
    /// change the session's journal no longer holds.
    #[serde(default)]
    pub undone: Option<bool>,
    /// Each stage its test answered; none from an engine that keeps none in the log (r198).
    #[serde(default)]
    pub stages: Option<Vec<EngineTestStage>>,
}

/// What `copy.landed` answers: the last landing, and the log, oldest first.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineLandings {
    #[serde(default)]
    pub landing: u32,
    #[serde(default)]
    pub entries: Vec<EngineLanding>,
}

/// What `copy.drop` answers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineCopyDropped {
    pub dropped: String,
    #[serde(default)]
    pub copies: u32,
    #[serde(default)]
    pub bytes: u64,
    #[serde(default)]
    pub problem: Option<String>,
}

/// The engine's value as the editor shows it: a whole number without a fraction, a text as it is.
fn shown(value: &Value) -> Option<String> {
    match value {
        Value::Null => None,
        Value::String(text) => Some(text.clone()),
        other => Some(other.to_string()),
    }
}

/// A test's answer with its values made text (the engine sends numbers, texts or booleans).
fn tested(mut said: Value) -> IdeResult<EngineChangeTested> {
    if let Some(differs) = said.get_mut("differs").filter(|d| d.is_object()) {
        for key in ["value", "was"] {
            let text = shown(&differs[key]);
            differs[key] = json!(text);
        }
    }
    parse(said)
}

impl Session {
    /// Whether this engine makes copies (r195 on).
    pub fn has_copies(&self) -> bool {
        self.has_command("copy.make")
    }

    /// Makes a copy of the game (`copy.make`). With `tag`, a hand is made for it with a token
    /// of its own: the join file the engine wrote is put at the conversation `tag`'s own path
    /// and deleted where it was written; its path is in no answer.
    pub fn copy_make(
        &self,
        name: Option<&str>,
        about: Option<&str>,
        tag: Option<&str>,
        mode: Option<&str>,
    ) -> IdeResult<EngineCopyMade> {
        let mut params = json!({});
        for (key, value) in [("name", name), ("about", about), ("for", tag), ("mode", mode)] {
            if let Some(value) = value {
                params[key] = json!(value);
            }
        }
        let mut said = self.call("copy.make", params)?;
        let file = said.as_object_mut().and_then(|said| said.remove("file"));
        let made: EngineCopyMade = parse(said)?;
        if let (Some(tag), Some(file)) = (tag, file.as_ref().and_then(Value::as_str)) {
            let hand = made.hand.map(i64::from);
            crate::join::copy_hand_file(&self.project, tag, &made.copy, std::path::Path::new(file), hand)
                .ok_or_else(|| IdeError::internal("The copy's hand could not be given its join file"))?;
        }
        Ok(made)
    }

    /// The copies that are live (`copy.list`).
    pub fn copy_list(&self) -> IdeResult<EngineCopies> {
        let mut copies: EngineCopies = parse(self.call("copy.list", json!({}))?)?;
        copies.keeps = self.has_command("copy.park") && self.has_command("copy.give");
        Ok(copies)
    }

    /// Tests a copy's change against the game as it runs (`change.test {copy}`), on top of the
    /// changes of `with` (each a copy) when there are any. Changes nothing.
    pub fn copy_test(&self, copy: &str, says: &[String], with: &[String]) -> IdeResult<EngineChangeTested> {
        let mut params = json!({ "copy": copy, "says": says });
        if !with.is_empty() {
            params["with"] = json!(with.iter().map(|copy| json!({ "copy": copy })).collect::<Vec<_>>());
        }
        tested(self.call("change.test", params)?)
    }

    /// Lands a copy's change in the person's game (`copy.land`): held to what it says, written
    /// as one change of the engine's journal, and the game loaded again from its files.
    pub fn copy_land(&self, copy: &str, says: &[String]) -> IdeResult<EngineCopyLanded> {
        let mut params = json!({ "copy": copy });
        if !says.is_empty() {
            params["says"] = json!(says);
        }
        let mut said = self.call("copy.land", params)?;
        if let Some(test) = said.get_mut("test").filter(|t| t.is_object()) {
            *test = serde_json::to_value(tested(test.take())?).unwrap_or(Value::Null);
        }
        let landed: EngineCopyLanded = parse(said)?;
        self.loaded_again(&[], landed.landed && landed.reloaded);
        Ok(landed)
    }

    /// Puts a copy on what has landed (`copy.rebase`).
    pub fn copy_rebase(&self, copy: &str) -> IdeResult<EngineCopyRebased> {
        parse(self.call("copy.rebase", json!({ "copy": copy }))?)
    }

    /// The landing log (`copy.landed`), after the entry `after` when given.
    pub fn copy_landed(&self, after: Option<u32>) -> IdeResult<EngineLandings> {
        let params = after.map_or_else(|| json!({}), |after| json!({ "after": after }));
        parse(self.call("copy.landed", params)?)
    }

    /// Drops a copy (`copy.drop`): its game stops and its folder is removed.
    pub fn copy_drop(&self, copy: &str) -> IdeResult<EngineCopyDropped> {
        let dropped: EngineCopyDropped = parse(self.call("copy.drop", json!({ "copy": copy }))?)?;
        crate::join::copy_dropped(&self.project, copy);
        Ok(dropped)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// r195's own answers, as captured over `frost serve` (a held landing and its test).
    #[test]
    fn a_held_landing_reads_with_the_step_and_both_values() {
        let landed: EngineCopyLanded = parse(json!({
            "change": null, "landed": false, "landing": null,
            "line": "Not landed: on top of landing 1 (agent-a, demo.toml:45), at step 0 note_5.Rect.w is 16.0 and was 14.0 with the change alone; last written by scene demo.toml:45.",
            "ms": 15.479375, "test": null, "waits": null, "wrote": []
        }))
        .unwrap();
        assert!(!landed.landed && landed.change.is_none());
        let test = tested(json!({
            "differs": { "component": "Rect", "entity": "note_5", "field": "w", "step": 0, "value": 16.0, "was": 14.0, "writer": "scene demo.toml:45" },
            "hands": [{ "copy": "thud", "lines": [{ "from": 15, "path": "demo.toml", "to": 15 }], "who": "agent-b" }],
            "line": "at step 0 note_5.Rect.w is 16.0 and was 14.0 with the change alone",
            "on": { "landing": 1, "with": [] }, "passes": false,
            "said": [{ "first_differs": 0, "from": 0, "part": "Rect" }], "shots": [],
            "stages": [{ "line": "the change loads", "name": "loads", "passes": true }, { "line": null, "name": "said", "passes": null }],
            "steps": 360, "warnings": []
        }))
        .unwrap();
        let differs = test.differs.unwrap();
        assert_eq!((differs.value.as_deref(), differs.was.as_deref()), (Some("16.0"), Some("14.0")));
        assert_eq!((test.on.landing, test.stages[1].passes), (1, None));
        assert_eq!(test.hands[0].lines[0].from, 15);
    }

    #[test]
    fn a_copy_and_the_log_read_as_listed() {
        let copies: EngineCopies = parse(json!({ "landing": 1, "copies": [{
            "about": "Paint the last note", "base": { "checksum": "e1aa154fa801bcbf", "landing": 0, "step": 0 },
            "behind": 1, "busy": false, "bytes": 5290, "checksum": "e1aa154fa801bcbf", "copy": "thud",
            "files": [{ "added": 1, "line": 45, "path": "demo.toml", "removed": 1 }], "folder": "/g/.frost/copies/thud",
            "hand": 2, "idle_s": 0.03, "last_change": { "error": null, "line": 15, "n": 1, "name": "demo.toml", "step": 0, "what": "file" },
            "last_run": { "checksum": "98f7817961d159d4", "n": 2, "to_step": 360 }, "mode": "trial", "says": ["Rect"],
            "state": "live", "step": 0,
            "test": { "first": [{ "part": "Rect", "step": 0 }], "line": "differs only where it said", "n": 1, "on": { "landing": 0, "with": ["lip"] }, "passes": true },
            "tests": { "failed": 0, "run": 1 }, "who": "agent-b"
        }]}))
        .unwrap();
        let copy = &copies.copies[0];
        assert_eq!(
            (copy.behind, copy.files.as_ref().unwrap()[0].line, copy.test.as_ref().unwrap().on.with.len()),
            (Some(1), Some(45), 1)
        );
        assert_eq!(copy.last_run.as_ref().map(|run| run.to_step), Some(360));
        // A file that is not text has no line and no counts (the engine's null), and the list
        // is read all the same: a null is not a missing field, and never a count of 0.
        let with_picture: EngineCopies = parse(json!({ "landing": 0, "copies": [{ "copy": "art", "files": [
            { "path": "art/note.png", "line": null, "added": null, "removed": null },
            { "path": "demo.toml", "line": 45, "added": 1, "removed": 0 },
        ]}]}))
        .unwrap();
        let counts: Vec<_> =
            with_picture.copies[0].files.iter().flatten().map(|file| (file.line, file.added, file.removed)).collect();
        assert_eq!(counts, [(None, None, None), (Some(45), Some(1), Some(0))]);
        let log: EngineLandings = parse(json!({ "landing": 2, "entries": [{
            "about": "Paint the platform", "at": 1795724220, "by": "the person", "change": 1, "copy": "lip",
            "files": [{ "from": 15, "path": "demo.toml", "to": 15 }], "first": [{ "part": "Rect", "step": 0 }],
            "landing": 1, "line": "Landed as landing 1", "n": 1, "says": ["Rect"],
            "tests": { "failed": 0, "run": 2 }, "undone": true, "verdict": "landed", "who": "agent-a"
        }]}))
        .unwrap();
        assert_eq!(
            (log.entries[0].change, log.entries[0].undone, log.entries[0].at),
            (Some(1), Some(true), Some(1795724220))
        );
    }
}
