//! The mode new agent tasks start in.

mod common;

use ide_host::{Host, HostConfig};
use serde_json::json;
use std::path::Path;
use std::sync::Arc;

/// Codex's modes as its catalog for `root` listed them last time, with `current` chosen.
fn remember_codex_modes(data: &Path, root: &Path, current: &str) {
    std::fs::create_dir_all(data.join("agents")).unwrap();
    let config = json!([ {
        "id": "mode", "name": "Mode", "description": null, "category": "mode", "current": current,
        "values": [ { "value": "read-only", "name": "Read Only", "description": null },
                    { "value": "ask", "name": "Ask", "description": null },
                    { "value": "full-access", "name": "Full Access", "description": null } ],
        "via": "option" } ]);
    let mut catalogs = serde_json::Map::new();
    catalogs.insert(
        root.to_string_lossy().into_owned(),
        json!({ "fingerprint": "test", "config": config, "thoughtLevels": {} }),
    );
    let modes = json!({ "codex": { "projectCatalogs": catalogs } });
    std::fs::write(data.join("agents/models.json"), modes.to_string()).unwrap();
}

async fn codex_mode(host: &Host) -> Option<String> {
    let providers = ide_host::ops::agent::agent_providers(host, "main").await.unwrap();
    let codex = providers.into_iter().find(|p| p.id == "codex").expect("codex is listed");
    codex.config.into_iter().find(|o| o.id == "mode").and_then(|o| o.current)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn new_tasks_start_asking_for_approval_when_the_user_chose_so() {
    let tmp = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(tmp.path()).unwrap().join("project");
    std::fs::create_dir_all(root.join(".openidea")).unwrap();
    let (config, data) = (tmp.path().join("config"), tmp.path().join("data"));
    remember_codex_modes(&data, &root, "ask");
    std::fs::create_dir_all(&config).unwrap();
    std::fs::write(config.join("settings.toml"), "[agents]\nnewTaskApprovals = \"ask\"\n").unwrap();
    // A project's own settings don't choose this.
    std::fs::write(root.join(".openidea/settings.toml"), "[agents]\nnewTaskApprovals = \"bypass\"\n").unwrap();
    let host =
        Arc::new(Host::new(HostConfig { local_data_dir: tmp.path().join("local"), ..common::host_config(tmp.path()) }));
    host.trust.decide(&root, true, false).unwrap();
    host.open_project("main", &root).unwrap();
    assert_eq!(codex_mode(&host).await.as_deref(), Some("ask"));

    // An absent preference preserves the provider's current mode.
    std::fs::remove_file(config.join("settings.toml")).unwrap();
    host.project("main").unwrap().settings.reload();
    assert_eq!(codex_mode(&host).await.as_deref(), Some("ask"));

    // Bypass permits the chosen provider mode; it does not silently select a broader one.
    std::fs::write(config.join("settings.toml"), "[agents]\nnewTaskApprovals = \"bypass\"\n").unwrap();
    host.project("main").unwrap().settings.reload();
    assert_eq!(codex_mode(&host).await.as_deref(), Some("ask"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn explicit_bypass_preserves_a_user_selected_full_access_mode() {
    let tmp = tempfile::tempdir().unwrap();
    let root = dunce::canonicalize(tmp.path()).unwrap().join("project");
    std::fs::create_dir_all(&root).unwrap();
    let (config, data) = (tmp.path().join("config"), tmp.path().join("data"));
    remember_codex_modes(&data, &root, "full-access");
    std::fs::create_dir_all(&config).unwrap();
    std::fs::write(config.join("settings.toml"), "[agents]\nnewTaskApprovals = \"bypass\"\n").unwrap();
    let host = Host::new(HostConfig {
        config_dir: config.clone(),
        data_dir: data,
        local_data_dir: tmp.path().join("local"),
        ..common::host_config(tmp.path())
    });
    host.trust.decide(&root, true, false).unwrap();
    host.open_project("main", &root).unwrap();
    assert_eq!(codex_mode(&host).await.as_deref(), Some("full-access"));

    std::fs::write(config.join("settings.toml"), "[agents]\nnewTaskApprovals = \"ask\"\n").unwrap();
    host.project("main").unwrap().settings.reload();
    assert_eq!(codex_mode(&host).await.as_deref(), Some("ask"));
}
