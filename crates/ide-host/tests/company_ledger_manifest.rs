use ide_extension::{Manifest, Package};
use ide_host::plugins::PluginHost;
use ide_plugin::Limits;
use std::path::Path;
use std::sync::Arc;

#[test]
fn company_ledger_manifest_passes_host_contribution_validation() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../plugins/company/coldwave-ledger");
    let manifest = Manifest::load(&root).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let host =
        PluginHost::new(tmp.path().join("plugins"), Arc::new(|_: Option<&str>, _| {}), Limits::default()).unwrap();
    let package = Package::new(manifest, root);
    let prepared = host.registry().prepare(&package).unwrap();
    assert_eq!(prepared.len(), 4);
    assert!(prepared.warnings.is_empty());

    let mut invalid = package.manifest.as_ref().clone();
    invalid.contributes["commands"].as_array_mut().unwrap()[1]["id"] = "newSource".into();
    let error = host.registry().prepare(&Package::new(invalid, package.dir.clone())).unwrap_err();
    assert!(error.contains("invalid command id"), "{error}");
}
