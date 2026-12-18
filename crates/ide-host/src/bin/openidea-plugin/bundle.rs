//! Builds a local catalog from validated packages; never installs or grants them.
use super::{Args, canonical, check, package, with_scratch_host};
use ide_extension::Manifest;
use std::path::{Path, PathBuf};

pub(super) fn command(args: &[String]) -> Result<(), String> {
    let args = Args::parse(args, &[], &["out"])?;
    let [source] = args.positional.as_slice() else {
        return Err("usage: openidea-plugin bundle <packages-dir> --out <new-directory>".into());
    };
    let out = args.value("out").ok_or("--out is required; the destination must not exist")?;
    build_catalog(Path::new(source), Path::new(out))?;
    println!("Local catalog staged at {out}/catalog; install through Settings > Plugins.");
    Ok(())
}

fn no_links(root: &Path, relative: &Path) -> Result<(), String> {
    let mut current = root.to_path_buf();
    for part in relative.components() {
        let std::path::Component::Normal(name) = part else {
            return Err(format!("invalid package path {}", relative.display()));
        };
        current.push(name);
        let meta = std::fs::symlink_metadata(&current).map_err(|e| format!("{}: {e}", current.display()))?;
        if meta.file_type().is_symlink() {
            return Err(format!("bundle inputs must not be links: {}", current.display()));
        }
    }
    Ok(())
}

fn stage_package(source: &Path, catalog: &Path, archive: &Path) -> Result<serde_json::Value, String> {
    check(source)?;
    let manifest = Manifest::load(source)?;
    let target = catalog.join(&manifest.id);
    if target.exists() {
        return Err(format!("duplicate plugin id {}", manifest.id));
    }
    let mut files = with_scratch_host(|host| host.package_files_of(source).map_err(|e| e.to_string()))?;
    for license in ["LICENSE", "LICENSE.md", "LICENSE.txt", "NOTICE", "NOTICE.md", "COPYING", "README.md"] {
        if source.join(license).is_file() {
            files.push(PathBuf::from(license));
        }
    }
    files.sort();
    files.dedup();
    no_links(source, Path::new("plugin.toml"))?;
    for relative in &files {
        no_links(source, relative)?;
    }
    package::pack(source, &files, archive, None)?;
    let unpacked = package::unpack(archive, &target)?;
    let digest = package::package_digest(&target, &files).map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "id": manifest.id,
        "version": manifest.version,
        "hasCode": manifest.wasm.is_some(),
        "digest": digest,
        "fileCount": unpacked.files.len(),
        "unsigned": true
    }))
}

fn build_catalog(source: &Path, output: &Path) -> Result<(), String> {
    let source = canonical(source)?;
    if std::fs::symlink_metadata(output).is_ok() {
        return Err(format!("refusing existing bundle destination {}", output.display()));
    }
    let parent = output.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let parent = canonical(parent)?;
    if parent.starts_with(&source) {
        return Err("bundle destination must be outside the source package directory".into());
    }
    let output = parent.join(output.file_name().ok_or("bundle destination needs a name")?);
    let staged = tempfile::Builder::new().prefix(".plugin-bundle-").tempdir_in(&parent).map_err(|e| e.to_string())?;
    let catalog = staged.path().join("catalog");
    std::fs::create_dir(&catalog).map_err(|e| e.to_string())?;
    let mut dirs = std::fs::read_dir(&source)
        .map_err(|e| e.to_string())?
        .map(|entry| entry.map(|e| e.path()).map_err(|e| e.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    dirs.sort();
    let mut packages = Vec::new();
    for dir in dirs {
        if !dir.join("plugin.toml").exists() {
            continue;
        }
        if std::fs::symlink_metadata(&dir).map_err(|e| e.to_string())?.file_type().is_symlink() {
            return Err(format!("bundle package must not be a link: {}", dir.display()));
        }
        packages.push(stage_package(&dir, &catalog, &staged.path().join("package.oiplugin"))?);
    }
    if packages.is_empty() {
        return Err("no plugin packages found".into());
    }
    let receipt = serde_json::json!({
        "schema": 1,
        "toolVersion": env!("CARGO_PKG_VERSION"),
        "pluginApi": ide_extension::ENGINE_VERSION,
        "packages": packages,
        "installed": false,
        "consentGranted": false
    });
    // Claim the destination without replacing any earlier bundle. Only complete
    // catalog contents are moved into it, and a failed publish remains inspectable.
    std::fs::create_dir(&output).map_err(|e| format!("cannot claim {}: {e}", output.display()))?;
    std::fs::rename(&catalog, output.join("catalog")).map_err(|e| e.to_string())?;
    std::fs::write(output.join("receipt.json"), serde_json::to_vec_pretty(&receipt).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn source(root: &Path, folder: &str, id: &str) -> PathBuf {
        let dir = root.join(folder);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("plugin.toml"),
            format!("id = \"{id}\"\nname = \"Example\"\nversion = \"1.0.0\"\nengines.openidea = \"^1.7\"\nicon = \"icon.svg\"\n"),
        )
        .unwrap();
        std::fs::write(
            dir.join("icon.svg"),
            "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 16 16\"><path d=\"M0 0h16v16z\"/></svg>",
        )
        .unwrap();
        dir
    }

    #[test]
    fn static_catalog_contains_declared_assets_and_not_sources() {
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("inputs");
        let plugin = source(&input, "example", "coldwave.example");
        std::fs::write(plugin.join("NOTICE.md"), "Preserved notice").unwrap();
        std::fs::write(plugin.join("private-unreferenced.txt"), "must not ship").unwrap();
        let output = temp.path().join("bundle");
        build_catalog(&input, &output).unwrap();
        let installed = output.join("catalog/coldwave.example");
        assert!(installed.join("plugin.toml").is_file());
        assert!(installed.join("icon.svg").is_file());
        assert_eq!(std::fs::read_to_string(installed.join("NOTICE.md")).unwrap(), "Preserved notice");
        assert!(!installed.join("private-unreferenced.txt").exists());
        let receipt: serde_json::Value =
            serde_json::from_slice(&std::fs::read(output.join("receipt.json")).unwrap()).unwrap();
        assert_eq!(receipt["packages"][0]["hasCode"], false);
        assert_eq!(receipt["installed"], false);
        assert_eq!(receipt["consentGranted"], false);
        with_scratch_host(|host| {
            let entries = host.catalog(&[output.join("catalog")]);
            assert_eq!(entries.len(), 1);
            assert_eq!(entries[0].id, "coldwave.example");
            assert!(entries[0].problem.is_none());
            assert!(host.preview_install(&installed).unwrap().needs_consent);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn existing_destination_is_untouched() {
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("inputs");
        source(&input, "example", "coldwave.example");
        let output = temp.path().join("bundle");
        std::fs::create_dir(&output).unwrap();
        std::fs::write(output.join("keep"), "untouched").unwrap();
        assert!(build_catalog(&input, &output).unwrap_err().contains("existing"));
        assert_eq!(std::fs::read_to_string(output.join("keep")).unwrap(), "untouched");
    }

    #[test]
    fn duplicate_ids_and_missing_assets_do_not_publish() {
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("inputs");
        let first = source(&input, "a", "coldwave.example");
        source(&input, "b", "coldwave.example");
        let output = temp.path().join("bundle");
        assert!(build_catalog(&input, &output).unwrap_err().contains("duplicate"));
        assert!(!output.exists());
        std::fs::remove_dir_all(input.join("b")).unwrap();
        std::fs::remove_file(first.join("icon.svg")).unwrap();
        assert!(build_catalog(&input, &output).is_err());
        assert!(!output.exists());
    }

    #[test]
    fn wasm_fixture_remains_a_component() {
        let temp = tempfile::tempdir().unwrap();
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let source = root.join("crates/ide-plugin/tests/fixtures/hello");
        let catalog = temp.path().join("catalog");
        std::fs::create_dir(&catalog).unwrap();
        let receipt = stage_package(&source, &catalog, &temp.path().join("package.oiplugin")).unwrap();
        assert_eq!(receipt["hasCode"], true);
        let source_manifest = Manifest::load(&source).unwrap();
        let bundled = catalog.join(&source_manifest.id);
        let wasm = source_manifest.wasm.unwrap();
        assert_eq!(std::fs::read(source.join(&wasm)).unwrap(), std::fs::read(bundled.join(wasm)).unwrap());
        check(&bundled).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn linked_assets_cannot_enter_the_bundle() {
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("inputs");
        let plugin = source(&input, "a", "coldwave.example");
        let real = plugin.join("real.svg");
        std::fs::rename(plugin.join("icon.svg"), &real).unwrap();
        std::os::unix::fs::symlink(&real, plugin.join("icon.svg")).unwrap();
        assert!(build_catalog(&input, &temp.path().join("bundle")).is_err());
        assert!(!temp.path().join("bundle").exists());
    }
}
