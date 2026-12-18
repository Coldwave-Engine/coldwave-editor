//! The code Fusion made of a game's C#, method by method, as the engine's inspector says it:
//! `frost fusion inspect --functions --json GAME.toml` (engines from r538). For each method Fusion
//! compiled: its function in the module, the first and last of the lines the emitter wrote it
//! from, its body's bytes, its WebAssembly as text (printed from the module's own bytes), and the
//! machine code an export makes of it on this computer (the module through `wasm2c` and the C
//! compiler); a method the C compiler took into its caller has none of its own, and the functions
//! that call it are named. With it the loops, and which engine said all this (`frost --version`).
use std::path::Path;
use std::process::{Command, Stdio};

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::EngineFusionLoop;

/// The engine's word on the code it made of a game's C#.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFusionCode {
    /// What `frost --version` of the engine that said it says after the name.
    pub engine: Option<String>,
    /// `"code"`: it says each method's code. `"older"`: an engine from before `--functions`.
    /// `"none"`: it has no module to say (a line is refused, no class is marked, or no C#).
    pub kind: String,
    /// Why there is no module, in the engine's words, when it said one.
    pub why: Option<String>,
    pub module_bytes: u64,
    pub functions: Vec<EngineFusionFunction>,
    /// The module's ways in, by name, with their machine code.
    pub exports: Vec<EngineFusionExport>,
    pub loops: Vec<EngineFusionLoop>,
    /// The architecture the machine code is for: this computer's.
    pub arch: String,
    /// The C compiler, with its flags, that made the machine code.
    pub compiler: Option<String>,
    /// Why there is no machine code here, in the engine's words.
    pub machine_none: Option<String>,
    /// What reaching the module, then the machine code, took the engine.
    pub module_ms: u64,
    pub machine_ms: u64,
}

/// One method Fusion compiled.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFusionFunction {
    /// The script, absolute; none for a method of the engine's library.
    pub file: Option<String>,
    /// The engine's name of it (`lines_step`).
    pub method: String,
    /// Its function's index in the module.
    pub function: u32,
    /// The first and last lines written in it, from 0; none when the engine says none.
    pub first: Option<u32>,
    pub last: Option<u32>,
    /// Its body's bytes in the module.
    pub bytes: Option<u64>,
    pub wasm: Option<String>,
    pub machine: Option<String>,
    /// Its symbol in the machine code.
    pub symbol: Option<String>,
    /// The C compiler took it into its callers: it has no machine code of its own.
    pub inlined: bool,
    /// The functions that call it, by index.
    pub called_by: Vec<u32>,
}

/// One way into the module.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineFusionExport {
    pub name: String,
    pub function: u32,
    pub machine: Option<String>,
}

/// Asks the engine at `frost` for the code of the game in `project` (its `game.toml`).
pub fn fusion_code(frost: &Path, project: &Path) -> IdeResult<EngineFusionCode> {
    let folder = project.parent().unwrap_or(Path::new(""));
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command)
        .args(["fusion", "inspect", "--functions", "--json"])
        .arg(project)
        .current_dir(folder)
        .stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = command
        .output()
        .map_err(|e| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display())))?;
    let mut code =
        read_fusion_code(&String::from_utf8_lossy(&output.stdout), &String::from_utf8_lossy(&output.stderr), folder);
    code.engine = crate::frost_version(frost);
    Ok(code)
}

fn text(value: &serde_json::Value) -> Option<String> {
    value.as_str().map(str::to_owned)
}

/// The inspector's answer in what it printed: its last line that is a JSON object with
/// `scripts`. Files absolute under `folder`, lines from 0.
pub fn read_fusion_code(printed: &str, errors: &str, folder: &Path) -> EngineFusionCode {
    let Some(got) = printed.lines().rev().find_map(|line| {
        let got: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
        got["scripts"].is_array().then_some(got)
    }) else {
        // An engine from before `--functions` names the option it does not know.
        let older = errors.contains("--functions") && errors.contains("not an option");
        let why = errors.lines().map(str::trim).find(|line| !line.is_empty() && !line.starts_with("Usage:"));
        return EngineFusionCode {
            kind: if older { "older" } else { "none" }.to_owned(),
            why: why.map(str::to_owned),
            ..EngineFusionCode::default()
        };
    };
    let loops = crate::fusion::loops_of(&got, folder);
    if !got["functions"].is_array() {
        return EngineFusionCode {
            kind: "older".to_owned(),
            module_bytes: got["module_bytes"].as_u64().unwrap_or(0),
            loops,
            ..EngineFusionCode::default()
        };
    }
    let line = |value: &serde_json::Value| value.as_u64().filter(|&n| n > 0).map(|n| n as u32 - 1);
    let functions = got["functions"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|one| {
            let script = one["script"].as_str().filter(|s| !s.is_empty());
            Some(EngineFusionFunction {
                file: script.map(|s| folder.join(s).to_string_lossy().into_owned()),
                method: one["method"].as_str().unwrap_or_default().to_owned(),
                function: one["function"].as_u64()? as u32,
                first: line(&one["first"]),
                last: line(&one["last"]),
                bytes: one["bytes"].as_u64(),
                wasm: text(&one["wasm"]),
                machine: text(&one["machine"]),
                symbol: text(&one["symbol"]),
                inlined: one["inlined"].as_bool().unwrap_or(false),
                called_by: one["called_by"]
                    .as_array()
                    .map(|all| all.iter().filter_map(|n| n.as_u64().map(|n| n as u32)).collect())
                    .unwrap_or_default(),
            })
        })
        .collect();
    let exports = got["exports"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|one| {
            Some(EngineFusionExport {
                name: one["name"].as_str()?.to_owned(),
                function: one["function"].as_u64()? as u32,
                machine: text(&one["machine"]),
            })
        })
        .collect();
    EngineFusionCode {
        engine: None,
        kind: "code".to_owned(),
        why: None,
        module_bytes: got["module_bytes"].as_u64().unwrap_or(0),
        functions,
        exports,
        loops,
        arch: got["machine"]["arch"].as_str().unwrap_or_default().to_owned(),
        compiler: text(&got["machine"]["compiler"]),
        machine_none: text(&got["machine"]["why_none"]),
        module_ms: got["took_ms"]["module"].as_u64().unwrap_or(0),
        machine_ms: got["took_ms"]["machine"].as_u64().unwrap_or(0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As r538 printed it for the engine's Fusion bench, cut to three methods and one way in.
    const R538: &str = r#"{"asks_the_engine":false,"exports":[{"function":54,"machine":"0000000000000000\tret\n","name":"frost_step","symbol":"w2c_game_frost_step"}],"fast_math":false,"functions":[{"bytes":3225,"called_by":[54],"caught":false,"first":11,"function":7,"inlined":false,"last":196,"machine":"0000000000005bb4\tsub\tsp, sp, #0x60\n","method":"lines_step","script":"text.cs","symbol":"w2c_game_f7","wasm":"  (func (;7;) (type 0)\n    i32.const 0)\n"},{"bytes":114,"called_by":[50],"caught":false,"first":11,"function":15,"inlined":true,"last":20,"machine":null,"method":"fill_.cctor","script":"fill.cs","symbol":null,"wasm":"  (func (;15;) (type 1))\n"},{"bytes":110,"called_by":[24,25],"caught":false,"first":0,"function":26,"inlined":false,"last":0,"machine":"x","method":"next","script":"","symbol":"w2c_game_f26","wasm":"w"}],"loops":[{"by_hand":false,"line":14,"method":"lines_step","on_threads":false,"rows_at_a_time":1,"script":"text.cs","why":"it calls a method"}],"machine":{"arch":"aarch64","compiler":"cc -arch arm64","why_none":null},"module_bytes":45126,"scripts":["text.cs","fill.cs"],"took_ms":{"machine":1678,"module":10709},"wasm_text":true}"#;

    #[test]
    fn each_method_is_said_with_its_code_its_lines_from_0_and_its_callers() {
        let got = read_fusion_code(R538, "", Path::new("/g"));
        assert_eq!((got.kind.as_str(), got.module_bytes, got.arch.as_str()), ("code", 45126, "aarch64"));
        let step = &got.functions[0];
        assert_eq!(step.file.as_deref(), Some("/g/text.cs"));
        assert_eq!((step.function, step.first, step.last, step.bytes), (7, Some(10), Some(195), Some(3225)));
        assert!(step.wasm.as_deref().is_some_and(|w| w.contains("i32.const 0")));
        assert!(step.machine.as_deref().is_some_and(|m| m.contains("sub\tsp")));
        let folded = &got.functions[1];
        assert!(folded.inlined && folded.machine.is_none());
        assert_eq!(folded.called_by, [50]);
        // A method of the engine's library has no script and no lines.
        assert_eq!((got.functions[2].file.as_ref(), got.functions[2].first), (None, None));
        assert_eq!((got.exports[0].name.as_str(), got.exports[0].function), ("frost_step", 54));
        assert_eq!((got.loops[0].line, got.loops[0].wide), (13, false));
        assert_eq!((got.module_ms, got.machine_ms), (10709, 1678));
    }

    #[test]
    fn an_older_engine_and_a_refused_line_say_no_code() {
        let older = read_fusion_code(
            "",
            "frost fusion: `--functions` is not an option of `frost fusion inspect`.\nUsage: frost fusion inspect [--json] GAME.toml\n",
            Path::new("/g"),
        );
        assert_eq!(older.kind, "older");
        // An engine that passes over the option says its module and no functions.
        let quiet = read_fusion_code(r#"{"scripts":["a.cs"],"module_bytes":9,"loops":[]}"#, "", Path::new("/g"));
        assert_eq!((quiet.kind.as_str(), quiet.module_bytes), ("older", 9));
        let refused = read_fusion_code("", "frost fusion: E0309 count.cs line 11: CW100: ...\n", Path::new("/g"));
        assert_eq!(refused.kind, "none");
        assert!(refused.why.as_deref().is_some_and(|w| w.contains("CW100")));
    }
}
