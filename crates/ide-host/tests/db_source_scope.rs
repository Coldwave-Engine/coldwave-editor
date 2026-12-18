//! Source settings and credentials keep the project captured at command admission.
use ide_db::{DataSource, DbDriver, Pool, SourceSecretUpdate, secrets::SecretStore};
use ide_host::{Host, HostConfig, ops};
use std::sync::Arc;
use std::time::Duration;

fn host(base: &std::path::Path) -> Arc<Host> {
    Arc::new(Host::new(HostConfig {
        config_dir: base.join("config"),
        data_dir: base.join("data"),
        local_data_dir: base.join("data"),
        languages: Arc::new(ide_language::LanguageRegistry::load(None).unwrap()),
        syntax: Arc::default(),
        sink_for: Box::new(|_| Arc::new(ide_core::NullSink)),
        owner: |w| w,
        runtime: tokio::runtime::Handle::current(),
        project_environment: false,
    }))
}

fn credential(value: &str) -> Option<SourceSecretUpdate> {
    Some(SourceSecretUpdate { value: Some(value.into()), save: true })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pending_source_save_keeps_metadata_and_credentials_on_original_project() {
    ide_ssh::secrets::testing::use_memory_store();
    let temp = tempfile::tempdir().unwrap();
    let a = temp.path().join("a");
    let b = temp.path().join("b");
    std::fs::create_dir(&a).unwrap();
    std::fs::create_dir(&b).unwrap();
    std::fs::write(a.join("fixture.db"), []).unwrap();
    let host = host(&temp.path().join("app"));
    host.trust.inherit(&a).unwrap();
    host.trust.inherit(&b).unwrap();
    let original = host.open_project("main", &a).unwrap();
    let original_session = ops::project::info(&original).session_id.unwrap();
    let source = DataSource {
        id: "same-id".into(),
        name: "Before".into(),
        driver: DbDriver::Sqlite,
        file: Some("fixture.db".into()),
        ..Default::default()
    };
    ops::db::save_source(&host, "main", &original_session, source.clone(), None, None).await.unwrap();
    let pool = original.db.pool("same-id").await.unwrap();
    let Pool::Sqlite(sqlite) = pool.as_ref() else { panic!("expected SQLite fixture") };
    let held = sqlite.acquire().await.unwrap();
    let saving = {
        let host = host.clone();
        let changed = DataSource { name: "Original saved".into(), ..source.clone() };
        let session = original_session.clone();
        tokio::spawn(async move {
            ops::db::save_source(
                &host,
                "main",
                &session,
                changed,
                credential("original-db"),
                credential("original-ssh"),
            )
            .await
        })
    };
    tokio::time::timeout(Duration::from_secs(5), async {
        while !pool.is_closed() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    assert!(!saving.is_finished(), "the held connection must suspend source replacement");
    let replacement = host.open_project("main", &b).unwrap();
    let replacement_session = ops::project::info(&replacement).session_id.unwrap();
    assert!(!Arc::ptr_eq(&original, &replacement));
    ops::db::save_source(
        &host,
        "main",
        &replacement_session,
        DataSource { name: "Replacement".into(), ..source },
        credential("replacement-db"),
        credential("replacement-ssh"),
    )
    .await
    .unwrap();
    drop(held);
    tokio::time::timeout(Duration::from_secs(5), saving).await.unwrap().unwrap().unwrap();
    assert_eq!(original.db.source("same-id").unwrap().name, "Original saved");
    assert_eq!(host.project("main").unwrap().db.source("same-id").unwrap().name, "Replacement");
    let file = temp.path().join("app/data/db-passwords.json");
    let old_secrets = SecretStore::new(file.clone(), &original.root);
    let new_secrets = SecretStore::new(file, &replacement.root);
    assert_eq!(old_secrets.get("same-id").as_deref(), Some("original-db"));
    assert_eq!(old_secrets.get(&ide_db::secrets::ssh_key("same-id")).as_deref(), Some("original-ssh"));
    assert_eq!(new_secrets.get("same-id").as_deref(), Some("replacement-db"));
    assert_eq!(new_secrets.get(&ide_db::secrets::ssh_key("same-id")).as_deref(), Some("replacement-ssh"));
    assert!(ide_ssh::secrets::testing::files_containing(temp.path(), "original-db").is_empty());
    assert!(ide_ssh::secrets::testing::files_containing(temp.path(), "replacement-db").is_empty());
    host.close_project("main");
    let failure = ops::db::save_source(
        &host,
        "main",
        &replacement_session,
        DataSource { id: "same-id".into(), ..Default::default() },
        credential("must-not-save"),
        None,
    )
    .await
    .unwrap_err();
    assert_eq!(failure.kind, ide_core::error::ErrorKind::NotFound);
    assert_eq!(new_secrets.get("same-id").as_deref(), Some("replacement-db"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn queued_rpc_is_rejected_before_writes_after_same_root_project_reopens() {
    use ide_host::rpc::{self, Dispatcher, Invoke};
    use ide_jsonrpc::{NoopHandler, Peer};
    use serde_json::{Value, json};
    use std::sync::OnceLock;

    ide_ssh::secrets::testing::use_memory_store();
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("same");
    std::fs::create_dir(&root).unwrap();
    let host = host(&temp.path().join("app"));
    host.trust.inherit(&root).unwrap();
    let before = host.open_project("main", &root).unwrap();
    let expected = ops::project::info(&before).session_id.unwrap();
    let queued = json!({
        "expectedSession": expected,
        "source": {"id":"same-id","name":"Obsolete request","driver":"postgres","host":"old"},
        "password": {"value":"must-not-save","save":true},
        "sshSecret": {"value":"must-not-save-ssh","save":true}
    });
    // The request has been created but its handler has not begun.
    host.close_project("main");
    let current = host.open_project("main", &root).unwrap();
    let session = ops::project::info(&current).session_id.unwrap();
    assert_ne!(expected, session, "reopening a path must mint a new ownership identity");
    let source = DataSource { id: "same-id".into(), name: "Current".into(), ..Default::default() };
    ops::db::save_source(&host, "main", &session, source.clone(), credential("current-secret"), None).await.unwrap();
    let (client_io, server_io) = tokio::io::duplex(1 << 20);
    let (sr, sw) = tokio::io::split(server_io);
    tokio::spawn(rpc::serve(host.clone(), Dispatcher::standard(), Arc::new(OnceLock::new()), sr, sw));
    let (cr, cw) = tokio::io::split(client_io);
    let peer = Peer::connect(cr, cw, Arc::new(NoopHandler));
    let stale = peer
        .request::<_, Value>(
            "invoke",
            Invoke { window: "main".into(), cmd: "db_save_source".into(), args: queued.clone() },
            None,
        )
        .await
        .map_err(rpc::error_from_reply)
        .unwrap_err();
    assert_eq!(stale.kind, ide_core::error::ErrorKind::InvalidInput);
    assert!(stale.message.contains("project session changed"));
    let mut missing = queued.clone();
    missing.as_object_mut().unwrap().remove("expectedSession");
    assert!(
        peer.request::<_, Value>(
            "invoke",
            Invoke { window: "main".into(), cmd: "db_save_source".into(), args: missing },
            None,
        )
        .await
        .is_err(),
        "missing identity must not fall back to the current project"
    );
    assert_eq!(current.db.sources().unwrap(), vec![source]);
    let secrets = SecretStore::new(temp.path().join("app/data/db-passwords.json"), &current.root);
    assert_eq!(secrets.get("same-id").as_deref(), Some("current-secret"));
    assert_eq!(secrets.get(&ide_db::secrets::ssh_key("same-id")), None);
    let mut legacy = serde_json::to_value(ops::project::info(&current)).unwrap();
    legacy.as_object_mut().unwrap().remove("sessionId");
    let legacy: ops::project::ProjectInfo = serde_json::from_value(legacy).unwrap();
    assert!(legacy.session_id.is_none(), "older project snapshots remain readable");
    peer.kill();
    host.close_project("main");
}
