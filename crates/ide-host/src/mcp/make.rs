//! Make, for the editor's agent: ask the editor's own stub for tries, keep one into the game on
//! trial with its source note, and read the game's credits. The same steps as Assets › Make
//! (ops/engine/make.rs), so "add an enemy and make its picture" is one agent turn that ends with
//! the made file on trial. Only the stub answers (a debug build); a real service is never called.

use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;

use ide_core::{IdeError, IdeResult};
use parking_lot::Mutex;
use serde_json::json;

use super::tool::{Call, Output, Param, ParamType, Tool};
use crate::ops::engine::connections::stub::{self, StubAnswer};

/// What a window's agent asked last: the kind, the words, and the tries the stub answered.
type Asked = (String, String, Vec<StubAnswer>);

/// The tries each window's agent was answered last, with the words asked, by window.
fn asked() -> &'static Mutex<HashMap<String, Asked>> {
    static ASKED: OnceLock<Mutex<HashMap<String, Asked>>> = OnceLock::new();
    ASKED.get_or_init(Mutex::default)
}

/// The kinds the stub makes, by the word an agent says.
const KINDS: &[&str] = &["sheets", "pictures", "sounds"];

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "make_tries",
            "Asks the editor's Make for tries of a file the game needs, as Assets › Make does: `kind` is sheets, pictures or sounds, `words` what it should be. Answers each try with its letter, seed, file name and cost. Only the editor's own stub answers in this version (nothing is sent anywhere, at no cost); nothing is written until make_keep.",
            make_tries,
        )
        .param(Param::required("kind", ParamType::String, "sheets, pictures or sounds"))
        .param(Param::required("words", ParamType::String, "What it should be, in words"))
        .param(Param::optional("tries", ParamType::Integer, "How many tries, 1 to 4 (default 3)")),
        Tool::new(
            "make_keep",
            "Keeps one of the tries make_tries answered into the game, on trial, as Assets › Make's Keep does: the file at `path` (from the game's folder, e.g. art/spitter.png) with its source note beside it (what was asked, the try, its seed and cost). One step of the game's undo stack holds both, so the person's Undo takes them away; the person keeps or puts back the change on trial.",
            make_keep,
        )
        .write()
        .param(Param::required("letter", ParamType::String, "The try's letter: A, B, C or D"))
        .param(Param::required("path", ParamType::String, "Where it goes, from the game's folder"))
        .param(Param::optional("like", ParamType::String, "A picture of the game's own it should look like"))
        .param(Param::optional(
            "replace",
            ParamType::Boolean,
            "Replace the file at `path` (a picture the game already names); without it a file there is refused",
        )),
        Tool::new(
            "make_credits",
            "The game's credits, as Assets › Sources › Credits for export shows them: a line a file, who made it and its licence, from the engine's own notes. Writes nothing.",
            make_credits,
        ),
    ]
}

async fn make_tries(call: Call) -> IdeResult<Output> {
    let kind = call.str("kind")?;
    if !KINDS.contains(&kind.as_str()) {
        return Err(IdeError::invalid(format!("Make makes {} with the stub", KINDS.join(", "))));
    }
    let words = call.str("words")?;
    let tries = call.opt_i64("tries")?.unwrap_or(3).clamp(1, 4) as u32;
    let Some(dir) = stub::fixture_dir() else {
        return Err(IdeError::invalid(
            "No connection is set up to make files: the person sets one up in Settings › Connections.",
        ));
    };
    // Each ask goes on from the seeds this window's agent was given before.
    let first = asked().lock().get(call.window()).map_or(0, |(_, _, made)| made.last().map_or(0, |t| t.seed + 1));
    let made: Vec<StubAnswer> =
        (first..first + tries).map(|seed| stub::answer(Some(&dir), &kind, seed)).collect::<IdeResult<_>>()?;
    let answer: Vec<_> = made
        .iter()
        .enumerate()
        .map(|(i, t)| json!({ "letter": letter(i), "seed": t.seed, "name": t.name, "cost": t.cost }))
        .collect();
    asked().lock().insert(call.window().to_owned(), (kind, words, made));
    Output::json(json!({ "tries": answer, "note": "Nothing is in the game until make_keep." }))
}

fn letter(i: usize) -> String {
    char::from(b'A' + i as u8).to_string()
}

async fn make_keep(call: Call) -> IdeResult<Output> {
    call.project.require_trust()?;
    let letter_asked = call.str("letter")?.to_uppercase();
    let path = call.str("path")?;
    let like = call.opt_str("like")?;
    let replace = call.flag("replace", false)?;
    let (words, one, n) = {
        let asked = asked().lock();
        let (_, words, made) =
            asked.get(call.window()).ok_or_else(|| IdeError::invalid("Ask for tries first: make_tries"))?;
        let at = made
            .iter()
            .enumerate()
            .position(|(i, _)| letter(i) == letter_asked)
            .ok_or_else(|| IdeError::invalid(format!("There is no try {letter_asked}")))?;
        (words.clone(), made[at].clone(), at as u32 + 1)
    };
    let host = call.host.clone();
    let window = call.window().to_owned();
    // One step of the undo stack for the file and its note, noted before anything is written.
    let note_path = format!("{path}.from.toml");
    let step = crate::ops::engine::files::engine_files_step(&host, &window, vec![path.clone(), note_path]).await?;
    crate::ops::engine::files::engine_step_what(&host, &window, step, "made".into()).await?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
    let note = ide_engine::EngineMadeNote {
        service: "stub".into(),
        asked: words,
        seed: one.seed,
        r#try: n,
        cost: one.cost.clone(),
        like: like.into_iter().collect(),
        kept: format!("@{now}"),
        ..Default::default()
    };
    let root = call.root().to_path_buf();
    let dir = stub::fixture_dir();
    let kept = host
        .blocking(move || {
            crate::ops::engine::make::keep(&root, dir.as_deref(), Path::new(&one.file), &path, &note, replace)
        })
        .await?;
    Output::json(json!({
        "path": kept.path,
        "note": kept.note_file,
        "onTrial": true,
        "said": format!("Try {letter_asked} kept as {}, on trial with its note; the person keeps or puts it back.", kept.path),
    }))
}

async fn make_credits(call: Call) -> IdeResult<Output> {
    let text = crate::ops::engine::make::engine_credits(&call.host, call.window()).await?;
    Ok(Output::text(text))
}

/// Calls the editor's tool `name` for `window` with `args` as an agent would: for tests.
#[cfg(test)]
pub(crate) async fn call_tool(
    host: &std::sync::Arc<crate::Host>,
    window: &str,
    name: &str,
    args: serde_json::Value,
) -> IdeResult<String> {
    let tool = super::tools().into_iter().find(|t| t.metadata.name == name).expect("a tool of the editor");
    let call = Call {
        client: "agent".into(),
        tool: name.into(),
        host: host.clone(),
        project: host.project(window)?,
        window: window.into(),
        args,
        cancel: ide_core::CancellationToken::new(),
    };
    (tool.handler)(call).await.map(|out| out.0)
}
