//! The session's calls that write the game's files through the engine: a scene or script
//! added (`project.add`) and taken back (`project.remove`), and a save set or emptied
//! (`save.set`). Each is one call; the undo stack's step for an add is the host's.

use ide_core::{IdeError, IdeResult};
use serde_json::{Value, json};

use super::Session;
use crate::{EngineStepDone, Start};

/// What an engine that starts a scene only empty says when asked for a copy.
const NO_COPY: &str = "This engine starts a new scene empty: it cannot make one as a copy of another.";
/// What an engine that starts a script only with its stub says when asked for an empty one.
const NO_EMPTY: &str = "This engine starts a new script with step and on_scene: it cannot make an empty one.";

impl Session {
    /// Adds a new scene or script named `name` to the game by the engine's `project.add`: its
    /// file, from the engine's stub, beside the game's others of its kind (the folder of its
    /// first listed scene or script, else of the scene being worked in or the one it starts
    /// in), and its name in the project file's list. The running game has not read it yet:
    /// it takes it when it is loaded again ([`Session::reset`]).
    ///
    /// `start` says how it starts. A copy of a scene and an empty script are an engine's after
    /// r414: one that does not take them refuses here in words, with
    /// nothing written, and never makes the stub in their place.
    pub fn add(&self, adding: crate::Adding, name: &str, start: &Start) -> IdeResult<crate::EngineAdded> {
        let starts = self.starts();
        let mut how = json!({});
        match (start, adding) {
            (Start::Stub, _) => {}
            (Start::Copy(_), crate::Adding::Script) => return Err(IdeError::invalid("Only a scene starts as a copy")),
            (Start::Empty, crate::Adding::Scene) => {
                return Err(IdeError::invalid("A new scene is empty already: only a script is asked for empty"));
            }
            (Start::Copy(_), _) if !starts.copy => return Err(IdeError::unavailable(NO_COPY)),
            (Start::Empty, _) if !starts.empty => return Err(IdeError::unavailable(NO_EMPTY)),
            (Start::Copy(from), _) => how["from"] = json!(from),
            (Start::Empty, _) => how["empty"] = json!(true),
        }
        let info = self.call("game.info", json!({}))?;
        let first =
            |key: &str| info[key].as_array().and_then(|list| list.first()).and_then(Value::as_str).map(str::to_owned);
        let beside = match adding {
            crate::Adding::Scene => {
                first("scenes").or_else(|| self.scene()).or_else(|| info["scene"].as_str().map(str::to_owned))
            }
            crate::Adding::Script => first("scripts"),
        };
        let file = crate::added_file(adding, name, beside.as_deref())?;
        self.project_file("project.add", adding, &file, how)
    }

    /// Which starts beside the stub this engine's `project.add` takes, read from its own list
    /// of commands (`frost protocol`), never from its version.
    pub fn starts(&self) -> crate::EngineStarts {
        let takes = |param: &str| crate::blame::has_param(self.protocol(), "project.add", param);
        crate::EngineStarts { copy: takes("from"), empty: takes("empty") }
    }

    /// Takes back (`undo`) or makes again an add this running engine numbered `change`, by its
    /// `project.undo` and `project.redo`: the new file and the project file's line together,
    /// whatever the file started as. The engine refuses (E0470), with nothing changed, when the
    /// change is not its latest or the file was written in since.
    fn add_moved(&self, adding: crate::Adding, file: &str, change: u32, undo: bool) -> IdeResult<()> {
        let command = if undo { "project.undo" } else { "project.redo" };
        let said = self.call(command, json!({ "change": change }))?;
        if undo && adding == crate::Adding::Scene {
            let mut scene = self.scene.lock();
            if scene.as_deref() == Some(file) {
                *scene = None;
            }
        }
        self.loaded_again(&[], said["reloaded"].as_bool().unwrap_or(false));
        Ok(())
    }

    /// Takes back a scene or script [`Session::add`] added, by the engine's `project.remove`:
    /// only while its file is still the engine's stub and nothing names it, so nothing a
    /// person wrote is lost; otherwise the engine's refusal, with nothing changed. A scene
    /// taken back is no longer the one worked in: the game is loaded again in the one it
    /// starts in.
    pub fn remove(&self, adding: crate::Adding, file: &str) -> IdeResult<crate::EngineAdded> {
        let removed = self.project_file("project.remove", adding, file, json!({}))?;
        let mut scene = self.scene.lock();
        if adding == crate::Adding::Scene && scene.as_deref() == Some(removed.file.as_str()) {
            *scene = None;
        }
        Ok(removed)
    }

    fn project_file(
        &self,
        command: &str,
        adding: crate::Adding,
        file: &str,
        mut params: Value,
    ) -> IdeResult<crate::EngineAdded> {
        params["kind"] = json!(adding.kind());
        params["name"] = json!(file);
        let said = self.call(command, params)?;
        let file = said["file"].as_str().unwrap_or(file).to_owned();
        let folder = self.project.parent().map(std::path::Path::to_path_buf).unwrap_or_default();
        let change = said["change"].as_u64().and_then(|change| u32::try_from(change).ok());
        Ok(crate::EngineAdded { path: folder.join(&file).to_string_lossy().into_owned(), file, change })
    }

    /// Makes the game's save `slot` hold `data` (a JSON object as text), as a script's
    /// save.set does, or empties it when there is none. Answers the saves as they are then,
    /// in `save.list`'s shape, as JSON text. A save is not input: no recording carries it.
    pub fn save_set(&self, slot: &str, data: Option<&str>) -> IdeResult<String> {
        let mut params = json!({ "slot": slot });
        if let Some(data) = data {
            params["data"] =
                serde_json::from_str(data).map_err(|e| IdeError::invalid(format!("The save is not JSON: {e}")))?;
        }
        Ok(self.call("save.set", params)?.to_string())
    }

    /// Before an undo or a redo of a step `next` of the undo stack that added a scene or
    /// script: the engine takes it back or adds it again. `change` is the engine's number for
    /// the add when this running engine made it: it is then moved by the engine's own undo and
    /// redo, which take back a copy as they do a stub. Otherwise, and when the engine says the
    /// change is not its to move (E0470), a stub or an empty script still as written is taken
    /// back by `project.remove`, and the file is added again as it `start`ed. When the engine
    /// refuses (the file was written in since), the step stays where it is and the refusal is
    /// said. Any other step needs nothing here. Answers the engine's number for the add as it
    /// stands now, when it has one.
    pub fn file_step(
        &self,
        next: &EngineStepDone,
        undo: bool,
        change: Option<u32>,
        start: &Start,
    ) -> IdeResult<Option<u32>> {
        let Some(adding) = next.kind.as_deref().and_then(crate::Adding::of_step) else { return Ok(None) };
        let file = next.files.first().map(String::as_str).unwrap_or_default();
        let mut not_its = None;
        if let Some(change) = change {
            match self.add_moved(adding, file, change, undo) {
                Ok(()) => return Ok(Some(change)),
                Err(refused) if refused.message.starts_with("E0470") => not_its = Some(refused),
                Err(refused) => return Err(refused),
            }
        }
        if undo {
            // A copy is no stub for `project.remove` to take back: the engine's own words stand.
            return match self.remove(adding, file) {
                Ok(_) => Ok(None),
                Err(refused) => Err(not_its.filter(|_| matches!(start, Start::Copy(_))).unwrap_or(refused)),
            };
        }
        // The file again, by its name: in the same place it had, or not at all.
        let again = self.add(adding, file.rsplit('/').next().unwrap_or(file), start)?;
        if again.file != file {
            let _ = self.remove(adding, &again.file);
            return Err(IdeError::invalid(format!("{file} cannot be added again where it was")));
        }
        Ok(again.change)
    }
}

#[cfg(test)]
#[path = "files_tests.rs"]
mod tests;
