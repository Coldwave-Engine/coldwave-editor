//! The engine's settings live in the settings' plugin map under an id that is not an
//! installed plugin (`plugins.coldwave-engine.*`). The store must keep them all the same.

use ide_workspace::{SettingsScope, SettingsStore};
use serde_json::json;

#[test]
fn engine_settings_are_kept_in_the_plugin_map_and_survive_reload() {
    let tmp = tempfile::tempdir().unwrap();
    let cfg = tmp.path().join("cfg");
    let proj = tmp.path().join("proj");
    std::fs::create_dir_all(&proj).unwrap();
    let store = SettingsStore::load(&cfg, Some(&proj));
    store.set(SettingsScope::Global, "plugins.coldwave-engine.frostPath", json!("/opt/frost")).unwrap();
    store.set(SettingsScope::Global, "plugins.coldwave-engine.frameRate", json!(24)).unwrap();
    let applied = store.set(SettingsScope::Global, "plugins.coldwave-engine.startOnOpen", json!(false)).unwrap();
    let expected = json!({"frostPath": "/opt/frost", "frameRate": 24, "startOnOpen": false});
    assert_eq!(json!(applied.plugins["coldwave-engine"]), expected);

    // A fresh store reads the same from disk, with or without a project.
    assert_eq!(json!(SettingsStore::load(&cfg, Some(&proj)).effective().plugins["coldwave-engine"]), expected);
    assert_eq!(json!(SettingsStore::load(&cfg, None).effective().plugins["coldwave-engine"]), expected);

    // A project overrides one value and keeps the others.
    store.set(SettingsScope::Project, "plugins.coldwave-engine.frameRate", json!(60)).unwrap();
    let merged = SettingsStore::load(&cfg, Some(&proj)).effective();
    assert_eq!(merged.plugins["coldwave-engine"]["frameRate"], 60);
    assert_eq!(merged.plugins["coldwave-engine"]["frostPath"], "/opt/frost");

    // The Settings dialog writes the whole map at once.
    let whole = json!({"coldwave-engine": {"frostPath": "/opt/other", "frameRate": 12, "startOnOpen": true}});
    let applied = store.set(SettingsScope::Global, "plugins", whole.clone()).unwrap();
    assert_eq!(applied.plugins["coldwave-engine"]["frostPath"], "/opt/other");
    assert_eq!(json!(SettingsStore::load(&cfg, None).effective().plugins), whole);

    // `null` removes a value; the rest stays.
    let cleared = store.set(SettingsScope::Global, "plugins.coldwave-engine.frostPath", json!(null)).unwrap();
    assert!(!cleared.plugins["coldwave-engine"].contains_key("frostPath"));
    assert_eq!(cleared.plugins["coldwave-engine"]["startOnOpen"], true);
    assert_eq!(cleared.plugins["coldwave-engine"]["frameRate"], 60, "the project's value still wins");
}
