//! A file's source note, as the engine reads it (`assets.from`, `assets.sources`): `X.from.toml`
//! beside the file. The engine never writes one; the editor does, when a person brings a file in:
//! `by = "brought"`, where it came from (`from`), and the file as it came (`came`, its hash, as
//! `assets.from` answers it), so the engine can say later whether it changed since.

use std::path::Path;

use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;

/// The note file beside the game's file `path` (from the game's folder): `path.from.toml`.
pub fn note_path(path: &str) -> String {
    format!("{path}.from.toml")
}

/// A file's hash in the form the engine answers it (`sha256:` and 64 hex digits), for a file the
/// game does not load yet, which `assets.from` does not answer.
pub fn file_hash(file: &Path) -> IdeResult<String> {
    use sha2::{Digest, Sha256};
    let bytes = std::fs::read(file)?;
    Ok(format!("sha256:{}", Sha256::digest(&bytes).iter().map(|byte| format!("{byte:02x}")).collect::<String>()))
}

/// Where a brought file's note took its `came` from: the engine's own answer, or the editor's
/// hash of the file (the game does not load it yet).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineBroughtNote {
    /// The note's path, from the game's folder.
    pub note_file: String,
    pub came: String,
    /// "engine" (`assets.from`) or "editor" (the game loads no such file yet).
    pub hashed_by: String,
}

/// The note text for a file brought in from `from`, as it `came`, when it was `kept` (the time,
/// as the person's clock wrote it: `2026-11-27T09:14:00`).
pub fn brought_note(from: &str, came: &str, kept: &str) -> String {
    let quoted = |text: &str| toml::Value::String(text.to_owned()).to_string();
    format!(
        "# Written by the editor when the file was brought in: where it came from, and the file as it came.\nby = \"brought\"\nfrom = {}\nkept = {}\ncame = {}\n",
        quoted(from),
        quoted(kept),
        quoted(came)
    )
}

/// Writes the note of the brought file `path` (from the game's folder `root`) beside it. A note
/// already there is kept: what a person or a service wrote is never written over.
pub fn write_brought_note(root: &Path, path: &str, from: &str, came: &str, kept: &str) -> IdeResult<Option<String>> {
    if path.contains("..") || Path::new(path).is_absolute() {
        return Err(IdeError::invalid(format!("{path} is not a file of the game's folder")));
    }
    let note = note_path(path);
    let file = root.join(&note);
    if file.exists() {
        return Ok(None);
    }
    std::fs::write(&file, brought_note(from, came, kept))?;
    Ok(Some(note))
}

/// What the editor knows of a file it made and the person kept: the ask and the try, and what
/// the person showed with it (a picture of the game's own, the cell, the frames, the colours).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineMadeNote {
    /// The connection that made it (`stub`).
    pub service: String,
    pub asked: String,
    pub seed: u32,
    /// Which try of the ask it was, from 1.
    pub r#try: u32,
    pub cost: String,
    #[serde(default)]
    pub like: Vec<String>,
    #[serde(default)]
    pub cell: Option<[u32; 2]>,
    #[serde(default)]
    pub frames: Vec<String>,
    #[serde(default)]
    pub colours: Vec<String>,
    /// When it was kept, as the person's clock wrote it.
    pub kept: String,
    /// The chain it is a step of: the name every step's note shares. A file made from words
    /// alone starts one, step 1; one made like a step of a chain is that chain's next step.
    #[serde(default)]
    pub chain: Option<String>,
    /// Which step of its chain it is, from 1. How many steps there are is counted where the
    /// chain is read: no earlier note is written again when a step is kept.
    #[serde(default)]
    pub step: Option<u32>,
    /// The kept files it was made from: the earlier step's, by path in the game.
    #[serde(default)]
    pub r#in: Vec<String>,
}

/// The note text of a file made by `note.service` and kept, as it `came`.
pub fn made_note(note: &EngineMadeNote, came: &str) -> String {
    let mut table = toml::Table::new();
    let text = |s: &str| toml::Value::String(s.to_owned());
    table.insert("by".into(), text(&note.service));
    table.insert("service".into(), text(&note.service));
    table.insert("asked".into(), text(&note.asked));
    table.insert("try".into(), toml::Value::Integer(i64::from(note.r#try)));
    table.insert("seed".into(), toml::Value::Integer(i64::from(note.seed)));
    table.insert("cost".into(), text(&note.cost));
    let list = |items: &[String]| toml::Value::Array(items.iter().map(|one| text(one)).collect());
    if !note.like.is_empty() {
        table.insert("like".into(), list(&note.like));
    }
    if let Some([w, h]) = note.cell {
        table.insert(
            "cell".into(),
            toml::Value::Array(vec![toml::Value::Integer(i64::from(w)), toml::Value::Integer(i64::from(h))]),
        );
    }
    if !note.frames.is_empty() {
        table.insert("frames".into(), list(&note.frames));
    }
    if !note.colours.is_empty() {
        table.insert("colours".into(), list(&note.colours));
    }
    if let Some(chain) = &note.chain {
        table.insert("chain".into(), text(chain));
    }
    if let Some(step) = note.step {
        table.insert("step".into(), toml::Value::Integer(i64::from(step)));
    }
    if !note.r#in.is_empty() {
        table.insert("in".into(), list(&note.r#in));
    }
    table.insert("kept".into(), text(&note.kept));
    table.insert("came".into(), text(came));
    format!(
        "# Written by the editor when you kept this try: what was asked, the try and its seed, and the file as it came.\n{}",
        toml::to_string(&table).unwrap_or_default()
    )
}

/// Writes a made file's note beside it, over nothing: a note there already is an error.
pub fn write_made_note(root: &Path, path: &str, note: &EngineMadeNote, came: &str) -> IdeResult<String> {
    if path.contains("..") || Path::new(path).is_absolute() {
        return Err(IdeError::invalid(format!("{path} is not a file of the game's folder")));
    }
    let name = note_path(path);
    let file = root.join(&name);
    if file.exists() {
        return Err(IdeError::invalid(format!("{name} is there already")));
    }
    std::fs::write(&file, made_note(note, came))?;
    Ok(name)
}

/// The credits of a game, a line each file, from `assets.sources` and each noted file's
/// `assets.from` (by path): who made it, what was asked or where it came from, and its licence.
pub fn credits_text(
    sources: &serde_json::Value,
    notes: &std::collections::HashMap<String, serde_json::Value>,
) -> String {
    let mut out = String::from("Where every file of this game came from, and its licence.\n\n");
    for file in sources["files"].as_array().into_iter().flatten() {
        let path = file["path"].as_str().unwrap_or_default();
        let by = file["by"].as_str().unwrap_or("hand");
        let note = notes.get(path).map(|from| &from["note"]);
        let field = |key: &str| note.and_then(|n| n[key].as_str()).unwrap_or_default().to_owned();
        let licence = file["licence"].as_str().filter(|l| !l.is_empty()).map(str::to_owned);
        let line = match by {
            "hand" => "made by hand for this game".to_owned(),
            "brought" => {
                let from = field("from");
                let licence = licence.unwrap_or_else(|| "no licence given".into());
                if from.is_empty() {
                    format!("brought in · {licence}")
                } else {
                    format!("brought in from {from} · {licence}")
                }
            }
            service => {
                let asked = field("asked");
                let terms = licence.unwrap_or_else(|| {
                    let terms = file["terms"].as_str().unwrap_or_default();
                    if terms.is_empty() {
                        "no licence or terms saved".into()
                    } else {
                        format!("{service}'s terms, saved in {terms}")
                    }
                });
                let asked = if asked.is_empty() { String::new() } else { format!(", asked \u{201c}{asked}\u{201d}") };
                format!("made by {service}{asked} · {terms}")
            }
        };
        out.push_str(&format!("{path} — {line}\n"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_made_note_says_what_was_asked_and_the_credits_say_every_file() {
        let note = EngineMadeNote {
            service: "stub".into(),
            asked: "a spiky snail that spits".into(),
            seed: 41187,
            r#try: 2,
            cost: "stub · no cost".into(),
            like: vec!["art/slime.png".into()],
            cell: Some([16, 16]),
            frames: vec!["walk 4".into(), "spit 2".into()],
            colours: vec!["#7fd6a4".into()],
            kept: "2026-11-27T10:00:00".into(),
            chain: Some("spitter".into()),
            step: Some(2),
            r#in: vec!["art/spitter_ref.png".into()],
        };
        let text = made_note(&note, "sha256:ab");
        // The chain it is a step of, which step, and the earlier step's file.
        let parsed_chain: toml::Table = text.parse().unwrap();
        assert_eq!(
            (parsed_chain["chain"].as_str(), parsed_chain["step"].as_integer(), parsed_chain["in"][0].as_str()),
            (Some("spitter"), Some(2), Some("art/spitter_ref.png"))
        );
        let parsed: toml::Table = text.parse().unwrap();
        assert_eq!(
            (parsed["by"].as_str(), parsed["seed"].as_integer(), parsed["try"].as_integer()),
            (Some("stub"), Some(41187), Some(2))
        );
        assert_eq!(parsed["cell"].as_array().unwrap().len(), 2);
        assert_eq!(parsed["came"].as_str(), Some("sha256:ab"));
        let sources = serde_json::json!({ "files": [
            { "path": "demo.luau", "by": "hand", "licence": "", "terms": "" },
            { "path": "art/s.png", "by": "stub", "licence": "", "terms": "" },
            { "path": "music.ogg", "by": "brought", "licence": "", "terms": "" },
        ]});
        let mut notes = std::collections::HashMap::new();
        notes.insert("art/s.png".to_owned(), serde_json::json!({ "note": { "asked": "a snail" } }));
        notes.insert("music.ogg".to_owned(), serde_json::json!({ "note": { "from": "~/Music" } }));
        let credits = credits_text(&sources, &notes);
        assert!(credits.contains("demo.luau — made by hand for this game"), "{credits}");
        assert!(
            credits.contains("art/s.png — made by stub, asked \u{201c}a snail\u{201d} · no licence or terms saved"),
            "{credits}"
        );
        assert!(credits.contains("music.ogg — brought in from ~/Music · no licence given"), "{credits}");
    }

    #[test]
    fn a_brought_note_says_by_from_and_came_and_is_never_written_over() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("art")).unwrap();
        std::fs::write(dir.path().join("art/hero.png"), b"x").unwrap();
        let came = file_hash(&dir.path().join("art/hero.png")).unwrap();
        assert_eq!(came, "sha256:2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881");
        let wrote =
            write_brought_note(dir.path(), "art/hero.png", "~/Desktop \"pack\"", &came, "2026-11-27T09:14:00").unwrap();
        assert_eq!(wrote.as_deref(), Some("art/hero.png.from.toml"));
        let text = std::fs::read_to_string(dir.path().join("art/hero.png.from.toml")).unwrap();
        let note: toml::Table = text.parse().unwrap();
        assert_eq!(note["by"].as_str(), Some("brought"));
        assert_eq!(note["from"].as_str(), Some("~/Desktop \"pack\""));
        assert_eq!(note["came"].as_str(), Some(came.as_str()));
        assert_eq!(note["kept"].as_str(), Some("2026-11-27T09:14:00"));
        assert_eq!(write_brought_note(dir.path(), "art/hero.png", "elsewhere", &came, "x").unwrap(), None);
        assert!(write_brought_note(dir.path(), "../out.png", "x", &came, "x").is_err());
    }
}
