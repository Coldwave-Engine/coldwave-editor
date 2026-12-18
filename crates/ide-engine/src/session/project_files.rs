//! The session's calls for the game's files, each one command of the engine with its answer
//! typed as the engine gives it: where a file is named (`project.refs`), a file removed
//! (`project.remove`), a file renamed wherever it is named (`project.rename`), and that rename
//! taken back and made again (`project.undo`, `project.redo`).

use ide_core::IdeResult;
use serde::{Deserialize, Serialize};
use serde_json::json;
use specta::Type;

use super::{Session, parse};

/// One place that names a file of the game (`project.refs`): its file, its line and the UTF-16
/// column the name begins at (both from 1), the line's text, and `followed` false for a
/// script's call whose file is made as it runs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectRef {
    pub path: String,
    pub line: u32,
    pub column: u32,
    #[serde(default)]
    pub text: String,
    #[serde(default = "yes")]
    pub followed: bool,
}

fn yes() -> bool {
    true
}

/// What `project.refs` answers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectRefs {
    pub file: String,
    pub refs: Vec<EngineProjectRef>,
    /// "text": the files were read as text, not run.
    #[serde(default)]
    pub read: String,
    /// "utf16": how columns are counted.
    #[serde(default)]
    pub columns: String,
}

/// A file the engine rewrote, with the SHA-256 of what it wrote.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectWrote {
    pub path: String,
    #[serde(default)]
    pub sha256: String,
}

/// What `project.remove` answers for a file: the file deleted, the project file, the lists
/// of it the file left, and the project file as rewritten (empty when it was not).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectRemoved {
    pub file: String,
    #[serde(default)]
    pub project: String,
    #[serde(default)]
    pub unlisted: Vec<String>,
    #[serde(default)]
    pub wrote: Vec<EngineProjectWrote>,
}

/// A name written over by `project.rename`: the file it is in (as named before the change),
/// its line from 1, and the name as it was spelled and as it is now.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectRewrote {
    pub file: String,
    pub line: u32,
    pub was: String,
    pub now: String,
}

/// A place that names the file and was not written over, with the line's text and why.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectLeft {
    pub file: String,
    pub line: u32,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub why: String,
}

/// A file moved: the file itself, then its source note and terms when it has them.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectMoved {
    pub from: String,
    pub to: String,
}

/// What `project.rename` answers. A dry run answers the same and changed nothing.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectRenamed {
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub rewrote: Vec<EngineProjectRewrote>,
    #[serde(default)]
    pub left: Vec<EngineProjectLeft>,
    #[serde(default)]
    pub moved: Vec<EngineProjectMoved>,
    /// The change's number, for `project.undo`; none for a dry run.
    pub change: Option<u32>,
    #[serde(default)]
    pub dry: bool,
    /// Whether the game was loaded again from its files; false for a dry run, and when it no
    /// longer loads (it then runs on as it was, and `problem` says why).
    #[serde(default)]
    pub reloaded: bool,
    pub problem: Option<String>,
    /// The step of the editor's undo stack that holds this rename; the host's, not the engine's.
    #[serde(default)]
    pub step: Option<u32>,
}

/// What `project.undo` and `project.redo` answer: the change, the files whose text was put
/// back or written again, and the files moved.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineProjectChange {
    pub change: u32,
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub wrote: Vec<String>,
    #[serde(default)]
    pub moved: Vec<EngineProjectMoved>,
    #[serde(default)]
    pub reloaded: bool,
    pub problem: Option<String>,
}

impl Session {
    /// Every place in the game that names `file` (`project.refs`). Changes nothing.
    pub fn project_refs(&self, file: &str) -> IdeResult<EngineProjectRefs> {
        parse(self.call("project.refs", json!({ "file": file }))?)
    }

    /// Removes the file `file` from the game by the engine's `project.remove`: it leaves the
    /// project file's lists and is deleted. Refused, with nothing changed, while anything
    /// else names it. The running game is not changed; a scene removed is no longer the one
    /// worked in.
    pub fn project_remove(&self, file: &str) -> IdeResult<EngineProjectRemoved> {
        let removed: EngineProjectRemoved = parse(self.call("project.remove", json!({ "file": file }))?)?;
        let mut scene = self.scene.lock();
        if scene.as_deref() == Some(removed.file.as_str()) {
            *scene = None;
        }
        Ok(removed)
    }

    /// Renames or moves one file of the game by the engine's `project.rename`, which writes
    /// the new name over the old wherever the game names it. `dry` answers the same and
    /// changes nothing; `force` renames although some places cannot be written over, and
    /// answers them as `left`. The engine loads the game again from its files.
    pub fn project_rename(&self, from: &str, to: &str, dry: bool, force: bool) -> IdeResult<EngineProjectRenamed> {
        let mut params = json!({ "from": from, "to": to });
        for (name, on) in [("dry", dry), ("force", force)] {
            if on {
                params[name] = json!(true);
            }
        }
        let renamed: EngineProjectRenamed = parse(self.call("project.rename", params)?)?;
        if !renamed.dry {
            self.loaded_again(&renamed.moved, renamed.reloaded);
        }
        Ok(renamed)
    }

    /// A name no other run of the engine has: the engine numbers its renames from 1 in each
    /// run, so a number is this run's to undo only together with this name.
    pub fn run_name(&self) -> &str {
        self.run_name.get_or_init(|| {
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
            format!("{}-{}", std::process::id(), now.as_nanos())
        })
    }

    /// Takes back the latest change `project.rename` made (`project.undo`), or the one
    /// numbered `change` when it is the latest: every file byte for byte as it was.
    pub fn project_undo(&self, change: Option<u32>) -> IdeResult<EngineProjectChange> {
        self.project_change("project.undo", change)
    }

    /// Makes again the change `project.undo` took back last (`project.redo`).
    pub fn project_redo(&self, change: Option<u32>) -> IdeResult<EngineProjectChange> {
        self.project_change("project.redo", change)
    }

    fn project_change(&self, command: &str, change: Option<u32>) -> IdeResult<EngineProjectChange> {
        let params = change.map_or_else(|| json!({}), |change| json!({ "change": change }));
        let changed: EngineProjectChange = parse(self.call(command, params)?)?;
        self.loaded_again(&changed.moved, changed.reloaded);
        Ok(changed)
    }

    /// The engine moved files of the game and loaded it again by itself: the scene worked in
    /// goes by its new name, and the game stands in it again; what was kept of the time
    /// before (the engine forgot every snapshot) is let go of.
    pub(crate) fn loaded_again(&self, moved: &[EngineProjectMoved], reloaded: bool) {
        let scene = {
            let mut scene = self.scene.lock();
            if let Some(now) = moved.iter().find(|one| scene.as_deref() == Some(one.from.as_str())) {
                *scene = Some(now.to.clone());
            }
            scene.clone()
        };
        if !reloaded {
            return;
        }
        self.wind.lock().start_again();
        if let Some(name) = scene {
            let _ = self.call("scene.load", json!({ "name": name }));
        }
        self.keep_blame();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The answers of an engine after r183 (its protocol.snap and catalogue), as recorded: the
    /// pinned engine has no project.rename, project.undo or project.redo to ask.
    #[test]
    fn a_rename_and_its_undo_are_read_as_the_engine_answers_them() {
        let renamed: EngineProjectRenamed = parse(json!({
            "from": "art/hero.png", "to": "art/knight.png",
            "rewrote": [{ "file": "demo.toml", "line": 12, "was": "./art/hero.png", "now": "./art/knight.png" }],
            "left": [{ "file": "demo.luau", "line": 3, "text": "sound.play(name .. \".png\")", "why": "made as it runs" }],
            "moved": [{ "from": "art/hero.png", "to": "art/knight.png" }, { "from": "art/hero.from.toml", "to": "art/knight.from.toml" }],
            "change": 2, "dry": false, "reloaded": true, "problem": null,
        }))
        .unwrap();
        assert_eq!((renamed.change, renamed.dry, renamed.reloaded, &renamed.problem), (Some(2), false, true, &None));
        assert_eq!(renamed.rewrote[0].now, "./art/knight.png");
        assert_eq!((renamed.left[0].line, renamed.left[0].why.as_str()), (3, "made as it runs"));
        assert_eq!(renamed.moved[1].to, "art/knight.from.toml");
        let dry: EngineProjectRenamed = parse(json!({
            "from": "a.luau", "to": "b.luau", "rewrote": [], "left": [], "moved": [{ "from": "a.luau", "to": "b.luau" }],
            "change": null, "dry": true, "reloaded": false, "problem": null,
        }))
        .unwrap();
        assert_eq!((dry.change, dry.dry, dry.reloaded), (None, true, false));
        let undone: EngineProjectChange = parse(json!({
            "change": 2, "from": "art/hero.png", "to": "art/knight.png", "wrote": ["demo.toml"],
            "moved": [{ "from": "art/knight.png", "to": "art/hero.png" }],
            "reloaded": false, "problem": "E0401: the scene does not load",
        }))
        .unwrap();
        assert_eq!(
            (undone.change, undone.wrote.as_slice(), undone.reloaded),
            (2, &["demo.toml".to_owned()][..], false)
        );
        assert_eq!(undone.problem.as_deref(), Some("E0401: the scene does not load"));
        // As r183 answers project.refs and project.remove.
        let refs: EngineProjectRefs = parse(json!({
            "columns": "utf16", "file": "demo.luau", "read": "text",
            "refs": [{ "column": 13, "followed": true, "line": 8, "path": "game.toml", "text": "scripts = [\"demo.luau\"]" }],
        }))
        .unwrap();
        assert_eq!((refs.refs[0].line, refs.refs[0].column, refs.refs[0].followed), (8, 13, true));
        let removed: EngineProjectRemoved = parse(json!({
            "file": "old.png", "project": "game.toml", "unlisted": ["images"],
            "wrote": [{ "path": "game.toml", "sha256": "ab" }],
        }))
        .unwrap();
        assert_eq!(
            (removed.unlisted.as_slice(), removed.wrote[0].path.as_str()),
            (&["images".to_owned()][..], "game.toml")
        );
    }
}
