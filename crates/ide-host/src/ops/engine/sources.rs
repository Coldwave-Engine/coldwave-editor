//! Where every asset came from: the source note the editor writes when a person brings a file in
//! (`X.from.toml`, `by = "brought"`, where it came from, and the file as it came). The hash is the
//! engine's own (`assets.from`) where the game loads the file; a file it does not load yet is
//! hashed by the editor in the same form. Notes are read back with `assets.from` and listed with
//! `assets.sources` (engine_read): the engine never writes one.

use std::path::Path;

use ide_command::command;
use ide_core::IdeResult;
use ide_engine::EngineBroughtNote;

use crate::Host;

/// Writes the note of the file `path` (from the game's folder) brought in from `from` (where the
/// person had it, as they would say it), `kept` the time it came in, as the person's clock says
/// it. A note already there is kept, and none is answered.
#[command(trust = trusted)]
pub async fn engine_bring_note(
    host: &Host,
    window: &str,
    path: String,
    from: String,
    kept: String,
) -> IdeResult<Option<EngineBroughtNote>> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let session = host.engine.get(host.owner_window(window));
    host.blocking(move || {
        let asked = serde_json::json!({ "path": path }).to_string();
        let engine = session
            .and_then(|session| session.read("assets.from", &asked).ok())
            .and_then(|said| serde_json::from_str::<serde_json::Value>(&said).ok())
            .and_then(|said| said["hash"].as_str().map(str::to_owned));
        let (came, hashed_by) = match engine {
            Some(hash) => (hash, "engine"),
            None => (ide_engine::file_hash(&root.join(&path))?, "editor"),
        };
        let wrote = ide_engine::write_brought_note(Path::new(&root), &path, &from, &came, &kept)?;
        Ok(wrote.map(|note_file| EngineBroughtNote { note_file, came, hashed_by: hashed_by.to_owned() }))
    })
    .await
}

ide_command::domain!(engine_sources: engine_bring_note);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use super::*;
    use std::path::PathBuf;

    fn from_of(host: &Host, path: &str) -> serde_json::Value {
        let session = host.engine.require("main").unwrap();
        let said = session.read("assets.from", &serde_json::json!({ "path": path }).to_string()).unwrap();
        serde_json::from_str(&said).unwrap()
    }

    /// Against the pinned engine (`FROST_BIN`): a file the game loads, brought in, has a note the
    /// engine reads back as brought, from where it came, with the engine's own hash as it came,
    /// and unchanged; once changed, the engine says so. A file the game does not load yet is
    /// hashed by the editor in the engine's form. A note already there is never written over.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_file_brought_in_has_a_note_the_engine_reads_back_and_says_when_it_changed() {
        let found = std::env::var("FROST_BIN")
            .ok()
            .map(PathBuf::from)
            .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
        let Some(frost) = found else {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        let game = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/car-3d");
        for name in ["game.toml", "road.toml", "drive.luau", "box.glb", "wheel.glb"] {
            std::fs::copy(game.join(name), root.join(name)).unwrap();
        }
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        super::super::engine_start(&host, "main", Some(frost)).await.unwrap();
        assert_eq!(from_of(&host, "wheel.glb")["by"], "hand", "no note: made by hand");

        let noted = engine_bring_note(
            &host,
            "main",
            "wheel.glb".into(),
            "~/Desktop/models".into(),
            "2026-11-27T09:14:00".into(),
        )
        .await
        .unwrap();
        let noted = noted.expect("a note written");
        assert_eq!((noted.note_file.as_str(), noted.hashed_by.as_str()), ("wheel.glb.from.toml", "engine"));
        let said = from_of(&host, "wheel.glb");
        assert_eq!(said["by"], "brought");
        assert_eq!(said["note"]["from"], "~/Desktop/models");
        assert_eq!(said["note"]["kept"], "2026-11-27T09:14:00");
        assert_eq!(said["came"], noted.came.as_str());
        assert_eq!(said["hash"], noted.came.as_str());
        assert_eq!(said["changed"], false);
        let listed = host.engine.require("main").unwrap().read("assets.sources", "{}").unwrap();
        let listed: serde_json::Value = serde_json::from_str(&listed).unwrap();
        assert!(listed["unlicensed"].as_array().unwrap().iter().any(|p| p == "wheel.glb"), "{listed}");

        // Changed since it came: the engine says so.
        let mut bytes = std::fs::read(root.join("wheel.glb")).unwrap();
        bytes.push(0);
        std::fs::write(root.join("wheel.glb"), bytes).unwrap();
        assert_eq!(from_of(&host, "wheel.glb")["changed"], true);

        // A file the game does not load: the editor's hash, in the engine's form.
        std::fs::write(root.join("spare.png"), b"x").unwrap();
        let spare =
            engine_bring_note(&host, "main", "spare.png".into(), "Downloads".into(), "2026-11-27T09:15:00".into())
                .await
                .unwrap()
                .unwrap();
        assert_eq!(spare.hashed_by, "editor");
        assert_eq!(spare.came, "sha256:2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881");
        // A note already there is kept.
        assert_eq!(
            engine_bring_note(&host, "main", "wheel.glb".into(), "elsewhere".into(), "x".into()).await.unwrap(),
            None
        );
        host.close_project("main");
    }
}
