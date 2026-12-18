//! The value a script's failed step found nil, as the engine names it in the refusal (error
//! data `nil`): which, how it was used, since which step, and the line that last wrote it.
//! The editor says it in a person's words under the held game (frame M7).

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

/// The value a failed step found nil, as the engine names it (error data `nil`, r401):
/// the expression as written ("state.boss"), how it was used, the key it was indexed with,
/// and the step it has been nil since, when the engine knows. An engine after r414 names it
/// for an operator too (`op`), and says the line that last wrote it (`last_written`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineNil {
    pub name: String,
    /// "index" or "call"; from an engine after r414 also "arithmetic", "compare",
    /// "concatenate" or "length".
    pub how: String,
    pub key: Option<String>,
    /// The operator the value was given to, as the engine says it (add, sub, mul, div, idiv,
    /// mod, pow, unm; <, <=, >, >=; ".."; "#"); none for an index or a call, and from an
    /// engine that does not say.
    #[serde(default)]
    pub op: Option<String>,
    /// The other expressions on the line it may have been: with any, `name` is the first of
    /// the candidates and not known to be the one, and `since` is not said of it.
    #[serde(default)]
    pub also: Vec<String>,
    pub since: Option<u32>,
    /// The line that left it with no value; none when the engine saw no line do it, and from
    /// an engine that does not say.
    #[serde(default)]
    pub last_written: Option<EngineWrote>,
}

/// The line that last wrote a value, as a failed step's `nil.last_written` says it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineWrote {
    /// The file as the project names it ("lever.luau").
    pub name: String,
    /// The file as an absolute path.
    pub file: String,
    /// 0-based line in `file`.
    pub line: u32,
    /// The step it wrote at.
    pub step: u32,
}

impl EngineNil {
    /// The engine's `nil` record, its files under `folder` (the project file's); none for
    /// anything else, or one with no name.
    pub fn of(value: &Value, folder: &Path) -> Option<Self> {
        let name = value["name"].as_str().filter(|n| !n.is_empty())?;
        let number = |value: &Value| value.as_u64().and_then(|n| u32::try_from(n).ok());
        let wrote = &value["last_written"];
        let last_written = wrote["file"].as_str().filter(|file| !file.is_empty()).and_then(|file| {
            Some(EngineWrote {
                name: file.to_owned(),
                file: folder.join(file).to_string_lossy().into_owned(),
                line: number(&wrote["line"])?.checked_sub(1)?,
                step: number(&wrote["step"])?,
            })
        });
        let also: Vec<String> =
            value["also"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect();
        // Since when, and by which line, is the engine's answer for `name` alone: with other
        // candidates on the line it is not known to be about the value that had none.
        let sure = also.is_empty();
        Some(Self {
            name: name.to_owned(),
            how: value["how"].as_str().unwrap_or("index").to_owned(),
            key: value["key"].as_str().map(str::to_owned),
            op: value["op"].as_str().map(str::to_owned),
            since: number(&value["since"]).filter(|_| sure),
            last_written: last_written.filter(|_| sure),
            also,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{EngineNil, EngineWrote};
    use serde_json::json;
    use std::path::Path;

    /// The record as r417 answers it (the engine's `tests/nil.rs`), and as r414 does.
    #[test]
    fn a_nil_is_read_from_an_engine_that_says_the_writer_and_from_one_that_does_not() {
        let said = json!({
            "name": "state.speed", "how": "arithmetic", "key": null, "op": "mul", "also": [],
            "since": 5, "last_written": {"file": "lever.luau", "line": 3, "step": 5},
        });
        let nil = EngineNil::of(&said, Path::new("/games/ballast")).unwrap();
        assert_eq!((nil.how.as_str(), nil.op.as_deref(), nil.since), ("arithmetic", Some("mul"), Some(5)));
        assert_eq!(
            nil.last_written,
            Some(EngineWrote { name: "lever.luau".into(), file: "/games/ballast/lever.luau".into(), line: 2, step: 5 })
        );
        // r414: no `op`, no `last_written`.
        let older = json!({"name": "state.boss", "how": "index", "key": "hp", "also": [], "since": 4});
        let nil = EngineNil::of(&older, Path::new("/g")).unwrap();
        assert_eq!((nil.key.as_deref(), nil.op, nil.since, nil.last_written), (Some("hp"), None, Some(4), None));
        // A writer the engine did not see is null; a record with no name is no record.
        let never = json!({"name": "state.best", "how": "concatenate", "op": "..", "since": 0, "last_written": null});
        assert_eq!(EngineNil::of(&never, Path::new("/g")).unwrap().last_written, None);
        // Two comparisons on one line (r417's own answer): the first is named, the other may be
        // it, and the step said for the first is not kept.
        let either = json!({"name": "state.n", "how": "compare", "op": ">", "also": ["state.best"], "since": 11});
        let nil = EngineNil::of(&either, Path::new("/g")).unwrap();
        assert_eq!((nil.also, nil.since), (vec!["state.best".to_owned()], None));
        assert_eq!(EngineNil::of(&json!({"name": ""}), Path::new("/g")), None);
        assert_eq!(EngineNil::of(&json!(null), Path::new("/g")), None);
    }
}
