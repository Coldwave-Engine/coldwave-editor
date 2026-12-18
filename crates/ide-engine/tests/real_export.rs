//! A template exported and tested by the real engine, when its tool is at hand: `FROST_BIN`,
//! a `frost` on `PATH`, or a checkout of the engine built beside this repository. Skipped
//! otherwise.
//!
//! An export needs players of the engine the tool is: a `frost` with its `players` folder
//! beside it copies them; one built in a checkout builds them there with Cargo, and refuses
//! (E0517) when that checkout has moved on. It never builds a player, which is minutes of
//! the engine's own build: the tool is given no Cargo, and a build it would need is refused
//! (E0512). Such a refusal exports nothing, so it is never a pass: with the pinned engine
//! named (`FROST_BIN`, as the gate runs it) it fails, saying the pin needs its players beside
//! it (the engine's release, `scripts/release`); with none named it is a skip, said as one.

use ide_engine::{
    EXPORTS, EngineExportTarget, EngineWebField, ToolRun, costs, create_project, default_export_folder, export,
    find_frost, play_export, plays_exports, read_export, read_web_page, serving, test_files, write_web_page,
};
use std::path::PathBuf;

mod common;

fn frost() -> Option<PathBuf> {
    let beside = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../coldwave/target/release/frost");
    std::env::var("FROST_BIN")
        .ok()
        .map(PathBuf::from)
        .or_else(|| find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file))
        .or_else(|| beside.is_file().then_some(beside))
}

/// Whether this tool would copy its players rather than build them: it came with them.
fn has_players(frost: &std::path::Path) -> bool {
    std::fs::canonicalize(frost).ok().and_then(|frost| Some(frost.parent()?.join("players").is_dir())).unwrap_or(false)
}

#[test]
fn a_template_is_tested_and_exported_for_this_computer_into_its_export_folder() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("pong");
    create_project(&frost, "pong", &folder).unwrap();
    let project = folder.join("game.toml");

    // The game's own test passes before it leaves.
    let tested = test_files(&frost, &project, false).unwrap();
    assert!(tested.passed && tested.runs == 1, "{tested:?}");

    // What its files cost a download, when the engine counts them (`frost check --costs`).
    let counted = costs(&frost, &project).unwrap();
    let sounds = counted.as_ref().is_some_and(|costs| costs.files.iter().any(|file| file.kind == "sounds"));
    match counted {
        Some(costs) => {
            assert!(costs.bytes > 0 && costs.gzip > 0, "{costs:?}");
            assert_eq!(costs.files.iter().map(|file| file.bytes).sum::<u64>(), costs.bytes);
            assert!(costs.files.iter().any(|file| file.path == "game.toml"), "{costs:?}");
        }
        None => eprintln!("NOTE: {} does not count what the files cost", frost.display()),
    }

    let out = default_export_folder(&project, EngineExportTarget::Desktop);
    assert_eq!(out, folder.join(EXPORTS).join("desktop"));
    #[cfg(unix)]
    if !has_players(&frost) {
        // The tool sees the system's programs and not Cargo. Only this test is in this file,
        // so nothing else reads the environment meanwhile.
        unsafe { std::env::set_var("PATH", "/usr/bin:/bin:/usr/sbin:/sbin") };
    }
    let mut lines = Vec::new();
    let ended = export(
        &frost,
        &project,
        EngineExportTarget::Desktop,
        &out,
        Default::default(),
        None,
        &ToolRun::default(),
        |line| lines.push(line),
    )
    .unwrap();
    let said = read_export(&lines, EngineExportTarget::Desktop, &out);
    if !ended.ok() {
        // The engine refused: players of another engine than this tool's (E0517), or a
        // build of its own it was given no Cargo for (E0512). Nothing of the game is written.
        let refusal = said.refusal.expect("a refusal in the tool's words");
        assert!(matches!(refusal.code.as_deref(), Some("E0517" | "E0512")), "{lines:?}");
        assert!(!said.exported && said.groups.is_empty());
        assert!(!out.join("game").exists(), "nothing of the game was written");
        // Nothing was exported: never a pass. With the pin named this fails here.
        common::skip(format!(
            "{} has no players beside it and refused to build them ({:?} {}): the pin must be the engine's release, with `players/` beside `frost`",
            frost.display(),
            refusal.code,
            refusal.message
        ));
        return;
    }
    assert!(said.exported && said.refusal.is_none(), "{lines:?}");
    // What the tool counted is what is in the folder, to the byte.
    let group = &said.groups[0];
    assert_eq!(group.who, "the folder");
    let mut total = 0;
    for file in &group.files {
        let on_disk = std::fs::metadata(out.join(&file.path)).unwrap().len();
        assert_eq!(file.bytes, on_disk, "{}", file.path);
        total += on_disk;
    }
    assert_eq!(group.bytes, total);
    // The game's files: loose, or from r538 packed in one file unless asked otherwise (`--files`).
    assert!(group.files.iter().any(|file| file.path == "game/game.toml" || file.path == "game/game.pack"));
    // The player is the program beside the game's files.
    let player = said.player.unwrap();
    assert!(player.is_file() && player.parent() == Some(out.as_path()));

    // And for the web, from the same players: what each kind of browser downloads, to the byte.
    // The page it shows while the player downloads is the one the editor wrote into `[web]`.
    let text = std::fs::read_to_string(&project).unwrap();
    let text = write_web_page(&text, EngineWebField::Title, Some("Paddles at Dawn")).unwrap();
    let text = write_web_page(&text, EngineWebField::Accent, Some("ffec27")).unwrap();
    std::fs::write(&project, &text).unwrap();
    assert_eq!(read_web_page(&text).title.as_deref(), Some("Paddles at Dawn"));
    let web = default_export_folder(&project, EngineExportTarget::Web);
    let mut lines = Vec::new();
    let ended = export(
        &frost,
        &project,
        EngineExportTarget::Web,
        &web,
        Default::default(),
        None,
        &ToolRun::default(),
        |line| lines.push(line),
    )
    .unwrap();
    let said = read_export(&lines, EngineExportTarget::Web, &web);
    assert!(ended.ok() && said.exported && said.player.is_none(), "{lines:?}");
    assert_eq!(said.groups.len(), 2, "WebGPU and WebGL2: {lines:?}");
    for group in &said.groups {
        let written: u64 = group.files.iter().map(|file| std::fs::metadata(web.join(&file.path)).unwrap().len()).sum();
        assert_eq!(group.bytes, written, "{}", group.who);
        assert!(group.gzip.is_some_and(|gzip| gzip < group.bytes));
    }
    let page = std::fs::read_to_string(web.join("index.html")).unwrap();
    assert!(page.contains("Paddles at Dawn"), "the title the editor wrote names the page");
    // An engine whose help names `&mute` writes a page that reads it, for a game with sounds:
    // the editor offers its sound button over the page only then. An older engine says nothing
    // of it (skipped); one that names it and writes a page that does not read it breaks its word,
    // and the editor would offer a button that does nothing: that fails.
    let help = std::process::Command::new(&frost).args(["export", "--help"]).output().unwrap();
    let mutes = String::from_utf8_lossy(&help.stdout).contains("&mute")
        || String::from_utf8_lossy(&help.stderr).contains("&mute");
    if !mutes {
        eprintln!("NOTE: {} names no ?mute for its web page", frost.display());
    } else if sounds {
        assert!(page.contains("options.has(\"mute\")"), "the engine names ?mute, but its page does not read it");
    } else {
        eprintln!("NOTE: the game has no sounds, so its page has nothing to mute");
    }

    // The engine whose help lists `frost play` serves that folder as it is, to a browser.
    if plays_exports(&frost) {
        let run = std::sync::Arc::new(ToolRun::default());
        let (heard, url) = std::sync::mpsc::channel::<String>();
        let serving = {
            let (frost, web, run) = (frost.clone(), web.clone(), run.clone());
            std::thread::spawn(move || {
                play_export(&frost, &web, None, &run, |line| {
                    if let Some(url) = serving(&line) {
                        let _ = heard.send(url);
                    }
                })
            })
        };
        let url = url.recv_timeout(std::time::Duration::from_secs(20)).expect("the address it serves at");
        let page = fetch(&url);
        assert!(page.starts_with("HTTP/1.1 200") && page.contains("text/html"), "{}", &page[..page.len().min(200)]);
        run.stop();
        assert!(serving.join().unwrap().unwrap().code.is_none(), "ended by the stop");
    }

    // The engine's test passes over the game's export folder: the copies are not more games.
    let tested = test_files(&frost, &project, false).unwrap();
    assert!(tested.passed && tested.runs == 1, "{tested:?}");
}

/// What a GET of `url` (http://127.0.0.1:PORT/) answers: its head and the start of its body.
fn fetch(url: &str) -> String {
    use std::io::{Read, Write};
    let host = url.trim_start_matches("http://").trim_end_matches('/');
    let mut stream = std::net::TcpStream::connect(host).unwrap();
    write!(stream, "GET / HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n").unwrap();
    let mut got = Vec::new();
    stream.read_to_end(&mut got).unwrap();
    String::from_utf8_lossy(&got[..got.len().min(4096)]).into_owned()
}
