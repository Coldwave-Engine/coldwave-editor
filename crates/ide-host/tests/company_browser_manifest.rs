use ide_extension::{Manifest, Package};
use ide_host::plugins::PluginHost;
use ide_plugin::Limits;
use std::path::Path;
use std::sync::Arc;

#[test]
fn company_browser_manifest_prepares_one_native_view_without_code_or_grants() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins/company/coldwave-browser");
    let manifest = Manifest::load(&root).unwrap();
    assert_eq!(manifest.id, "coldwave.browser");
    assert!(manifest.wasm.is_none());
    assert!(manifest.activation.is_empty());
    assert!(manifest.capabilities.all().next().is_none());
    let views = manifest.declarations("views");
    assert_eq!(views.len(), 1);
    assert_eq!(views[0]["id"].as_str(), Some("browser"));
    assert_eq!(views[0]["native"].as_str(), Some("browser.workspace"));
    assert_eq!(views[0]["location"].as_str(), Some("left"));
    assert!(views[0].get("web").is_none());

    let tmp = tempfile::tempdir().unwrap();
    let host =
        PluginHost::new(tmp.path().join("plugins"), Arc::new(|_: Option<&str>, _| {}), Limits::default()).unwrap();
    let package = Package::new(manifest, root);
    let prepared = host.registry().prepare(&package).unwrap();
    assert_eq!(prepared.plugin, "coldwave.browser");
    assert_eq!(prepared.len(), 1);
    assert!(prepared.warnings.is_empty());
    assert!(prepared.capabilities.is_empty());
    assert!(prepared.files.is_empty());

    let mut without_provider = package.manifest.as_ref().clone();
    without_provider.contributes["views"].as_array_mut().unwrap()[0].as_table_mut().unwrap().remove("native");
    let error = host.registry().prepare(&Package::new(without_provider, package.dir.clone())).unwrap_err();
    assert!(error.contains("give a web page (`web`) or the code that renders it (`wasm`)"), "{error}");
}
