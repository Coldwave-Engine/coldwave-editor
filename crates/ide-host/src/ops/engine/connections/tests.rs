//! Connections in this build: the stub answers fixture files by seed at no cost, an MCP server on
//! this computer is asked tools/list over its standard streams before it is added, and none of it
//! opens a socket.

use std::path::{Path, PathBuf};

use super::{config, mcp_client, real_refusal, rows, stub};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../e2e/fixtures")
}

/// The sockets this process holds now (each open descriptor that is one).
#[cfg(unix)]
fn sockets() -> usize {
    use std::os::unix::fs::FileTypeExt;
    std::fs::read_dir("/dev/fd")
        .map(|all| {
            all.filter_map(|entry| std::fs::metadata(entry.ok()?.path()).ok())
                .filter(|meta| meta.file_type().is_socket())
                .count()
        })
        .unwrap_or(0)
}

/// Whether `node` is at hand to run the stand-in MCP server.
fn node() -> bool {
    std::process::Command::new("node").arg("--version").output().is_ok_and(|out| out.status.success())
}

#[test]
fn the_stub_answers_a_file_of_its_kind_by_seed_at_no_cost_and_refuses_what_it_does_not_make() {
    let dir = fixtures().join("studio/make");
    let first = stub::answer(Some(&dir), "sheets", 0).unwrap();
    let again = stub::answer(Some(&dir), "sheets", 3).unwrap();
    let second = stub::answer(Some(&dir), "sheets", 1).unwrap();
    assert_eq!((first.name.as_str(), first.cost.as_str()), ("spitter-1.png", "stub · no cost"));
    assert_eq!(again.name, first.name, "the same seed of three files: the same file");
    assert_eq!(second.name, "spitter-2.png");
    assert_eq!(stub::answer(Some(&dir), "sounds", 1).unwrap().name, "land-2.wav");
    assert!(stub::answer(Some(&dir), "music", 0).unwrap_err().message.contains("The stub makes no music"));
    assert!(stub::answer(None, "sheets", 0).is_err(), "no files to answer with: said, nothing made");
}

#[test]
fn the_connections_file_is_in_the_editors_settings_folder_and_keeps_no_key() {
    let dir = tempfile::tempdir().unwrap();
    let file = config::connections_file(dir.path());
    assert_eq!(file, dir.path().join("connections.toml"));
    assert_eq!(config::read(&file).unwrap(), config::Kept::default());
    let server = config::McpServer {
        name: "pose-sheets".into(),
        command: "node".into(),
        args: vec!["stub-mcp.mjs".into()],
        tools: vec!["make_sheet".into()],
        makes: vec![],
    };
    config::add(&file, server.clone()).unwrap();
    config::add(&file, server.clone()).unwrap();
    assert_eq!(config::read(&file).unwrap().mcp, vec![server]);
    assert!(!std::fs::read_to_string(&file).unwrap().contains("key ="));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_mcp_server_on_this_computer_is_asked_tools_list_over_its_streams() {
    if !node() {
        eprintln!("SKIPPED: no node to run the stand-in MCP server");
        return;
    }
    let script = fixtures().join("stub-mcp.mjs").to_string_lossy().into_owned();
    let tools = mcp_client::tools("node", &[script], &fixtures()).await.unwrap();
    let names: Vec<&str> = tools.iter().map(|tool| tool.name.as_str()).collect();
    assert_eq!(names, ["make_sheet", "make_lods"]);
    let refused = mcp_client::tools("node", &["-e".into(), "process.exit(0)".into()], &fixtures()).await.unwrap_err();
    assert!(refused.message.contains("did not answer"), "{}", refused.message);
}

/// The stub path and the MCP path open no socket: run alone in a process of its own (the other
/// tests of this binary open sockets of their own at the same time), this process holds as many
/// sockets after each as before it.
#[cfg(unix)]
#[test]
fn no_connection_of_this_build_opens_a_socket() {
    let me = std::env::current_exe().unwrap();
    let alone = std::process::Command::new(me)
        .args(["--exact", "ops::engine::connections::tests::sockets_held_alone", "--ignored", "--test-threads=1"])
        .env("COLDWAVE_SOCKETS_ALONE", "1")
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&alone.stdout);
    assert!(alone.status.success() && said.contains("1 passed"), "{said}{}", String::from_utf8_lossy(&alone.stderr));
}

/// The measurement itself, in a process where nothing else runs (`no_connection_of_this_build_opens_a_socket`).
#[cfg(unix)]
#[test]
#[ignore = "run alone by no_connection_of_this_build_opens_a_socket"]
fn sockets_held_alone() {
    if std::env::var_os("COLDWAVE_SOCKETS_ALONE").is_none() {
        return;
    }
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let dir = fixtures().join("studio/make");
    // A real service named, the switch off: its row, and asking it, send nothing.
    let config_dir = tempfile::tempdir().unwrap();
    let file = config::connections_file(config_dir.path());
    let named = config::Kept {
        service: vec![config::Service {
            name: "fal".into(),
            makes: vec!["sheets".into()],
            price: "$0.04 a try".into(),
        }],
        ..Default::default()
    };
    config::write(&file, &named).unwrap();
    let before = sockets();
    let kept = config::read(&file).unwrap();
    assert!(!kept.real.on);
    let listed = rows(&kept, Some(&dir));
    assert!(listed.iter().any(|row| row.sort == "service" && !row.on));
    let _ = real_refusal(kept.real.on, "fal");
    assert_eq!(sockets(), before, "a real service's row opened a socket with the switch off");
    for seed in 0..6 {
        for kind in stub::KINDS {
            stub::answer(Some(&dir), kind, seed).unwrap();
        }
    }
    assert_eq!(sockets(), before, "the stub opened a socket");
    if node() {
        let script = fixtures().join("stub-mcp.mjs").to_string_lossy().into_owned();
        runtime.block_on(mcp_client::tools("node", &[script], &fixtures())).unwrap();
        assert_eq!(sockets(), before, "asking an MCP server on its streams opened a socket");
    }
}

#[test]
fn a_real_service_named_is_off_behind_the_switch_and_blender_asks_every_time() {
    let kept = config::Kept {
        service: vec![config::Service {
            name: "fal".into(),
            makes: vec!["sheets".into()],
            price: "$0.04 a try".into(),
        }],
        ..Default::default()
    };
    let listed = rows(&kept, Some(&fixtures().join("studio/make")));
    let names: Vec<(&str, bool)> = listed.iter().map(|row| (row.name.as_str(), row.on)).collect();
    assert_eq!(names, [("stub", true), ("OpenRouter", false), ("Meshy", false), ("fal", false), ("Blender", false)]);
    let fal = &listed[3];
    assert_eq!(
        fal.off.as_deref(),
        Some("Off: the real-service switch is off, and nothing is sent until the owner turns it on.")
    );
    assert_eq!((fal.asks.as_str(), fal.costs.as_str()), ("every time", "$0.04 a try"));
    assert_eq!(listed[4].asks, "every time");
    assert!(listed.iter().filter(|row| row.sort == "service").all(|row| !row.on && row.asks == "every time"));
    assert_eq!(listed[1].costs, super::PRICE_UNREAD);
    // On, a real service still sends nothing in this version: it has no client.
    assert!(real_refusal(true, "fal").contains("No client for fal is built in this version"));
    // A release build has no stub: no row.
    assert!(rows(&kept, None).iter().all(|row| row.sort != "stub"));
}

#[test]
fn a_debug_build_finds_the_stubs_files_beside_the_sources_with_no_setting() {
    if std::env::var_os("COLDWAVE_MAKE_STUB").is_some() {
        return;
    }
    let found = stub::fixture_dir().expect("a debug build has the stub");
    assert!(found.join("sheets").is_dir(), "{}", found.display());
}
