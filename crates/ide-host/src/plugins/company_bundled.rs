//! Startup synchronization for already-installed `coldwave.*`
//! bundled plugins.
//!
//! Kept in an isolated submodule so `crates/ide-host/src/plugins/mod.rs` only
//! needs a single `mod company_bundled;` line.
//!
//! When Coldwave updates (via `.dmg`, auto-updater, or a local `pnpm dev:app`
//! rebuild), `<resources>/plugins` (or `plugins/company` in debug builds) may
//! ship updated `.wasm` / `web/` assets for a `coldwave.*` plugin that the
//! user previously installed into `<app-data>/plugins/<id>/`. Without this
//! sync step, `<app-data>/plugins/<id>/` would remain stuck on the older copy
//! whenever the manifest semver is unchanged.
//!
//! Safety invariants:
//! - Only `coldwave.*` plugins that are ALREADY installed (`PluginSource::Installed`)
//!   are refreshed. Uninstalled or removed plugins are never auto-installed.
//! - Unchanged packages (`.package-hash` matches) skip immediately with zero writes.
//! - Capability grants are never silently escalated: every required capability
//!   in the bundled manifest must already be granted in the confirmed ledger
//!   entry, signer identity must not change, and previously declined optional
//!   capabilities stay declined.

use super::{Consent, Manifest, PluginHost, PluginSource, Subject, ledger, package_dirs};
use std::collections::HashSet;
use std::path::PathBuf;

const COMPANY_ID_PREFIX: &str = "coldwave.";

impl PluginHost {
    /// Refreshes already-installed `coldwave.*` plugins from bundled package
    /// directories when their package digest changed without new privilege requirements.
    pub fn sync_installed_company_packages(&self, dirs: &[PathBuf]) -> usize {
        let mut seen = HashSet::new();
        let mut refreshed = 0usize;

        for dir in dirs.iter().flat_map(|root| package_dirs(root)) {
            let Ok(manifest) = Manifest::load(&dir) else { continue };
            if !manifest.id.starts_with(COMPANY_ID_PREFIX) || !seen.insert(manifest.id.clone()) {
                continue;
            }
            let id = manifest.id.clone();

            let Some(existing) = self.plugins.read().get(&id).cloned() else {
                continue;
            };
            if existing.source != PluginSource::Installed {
                continue;
            }
            if manifest.wasm.as_ref().is_some_and(|wasm| !dir.join(wasm).is_file()) {
                continue;
            }
            let Ok((pkg, set)) = self.validate_package(&dir) else {
                continue;
            };
            if self.signature_problem(&dir).is_some() || self.signer_changed(&id, &dir) {
                continue;
            }

            let mut files = set.files.clone();
            files.extend(pkg.manifest.wasm.clone());
            let Ok(new_hash) = ledger::package_hash(&dir, &files) else {
                continue;
            };
            if new_hash == self.package_hash_of(&existing) {
                continue;
            }

            let Some(grant) = self.ledger.lock().get(&Subject::Installed(id.clone())).cloned().filter(|g| g.confirmed)
            else {
                continue;
            };

            // Refuse silent privilege escalation if the bundled update adds a required capability.
            let required_covered = pkg
                .manifest
                .capabilities
                .all()
                .filter(|cap| !pkg.manifest.capabilities.is_optional(cap))
                .all(|cap| grant.has(cap));
            if !required_covered {
                tracing::info!(
                    plugin = %id,
                    "skipping automatic bundled plugin refresh because required capabilities changed"
                );
                continue;
            }

            let mut optional: Vec<String> = pkg
                .manifest
                .capabilities
                .all()
                .filter(|cap| pkg.manifest.capabilities.is_optional(cap) && grant.has(cap))
                .map(|cap| cap.to_string())
                .collect();
            for extra in &set.capabilities {
                if !pkg.manifest.declares(extra) && grant.has(extra) {
                    optional.push(extra.to_string());
                }
            }
            optional.sort();
            optional.dedup();

            let consent = Consent { optional, signer_change: false };
            match self.install_from_dir(&dir, &consent) {
                Ok(info) => {
                    tracing::info!(
                        plugin = %info.id,
                        version = %info.version,
                        "refreshed installed company plugin from bundled package"
                    );
                    refreshed += 1;
                }
                Err(err) => {
                    tracing::warn!(
                        plugin = %id,
                        error = %err,
                        "failed to refresh installed company plugin from bundled package"
                    );
                }
            }
        }

        refreshed
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ide_plugin::Limits;
    use std::sync::Arc;

    fn write_company_plugin(
        root: &std::path::Path,
        dir_name: &str,
        id: &str,
        html: &str,
        extra_manifest: &str,
    ) -> PathBuf {
        let pkg = root.join(dir_name);
        std::fs::create_dir_all(pkg.join("web")).unwrap();
        std::fs::write(
            pkg.join("plugin.toml"),
            format!(
                r#"id = "{id}"
name = "Atelier Test"
version = "0.1.0"
description = "Bundled company plugin test"
authors = ["Coldwave"]
license = "Apache-2.0"
engines.openidea = "^1.11"
{extra_manifest}

[[contributes.views]]
id = "home"
title = "Home"
location = "left"
web = "web/index.html"
"#,
            ),
        )
        .unwrap();
        std::fs::write(pkg.join("web/index.html"), html).unwrap();
        pkg
    }

    #[test]
    fn refreshes_installed_company_plugin_in_place_and_preserves_optional_grants() {
        let tmp = tempfile::tempdir().unwrap();
        let data_plugins = tmp.path().join("installed");
        let bundled_root = tmp.path().join("bundled");
        std::fs::create_dir_all(&data_plugins).unwrap();
        std::fs::create_dir_all(&bundled_root).unwrap();

        let caps = r#"[capabilities]
required = ["storage"]
optional = ["secrets", "clipboard"]
"#;
        let pkg_dir = write_company_plugin(&bundled_root, "coldwave-atelier", "coldwave.atelier", "<h1>v1</h1>", caps);

        let host = PluginHost::new(
            data_plugins.clone(),
            Arc::new(|_: Option<&str>, _: crate::plugins::PluginEvent| {}),
            Limits::default(),
        )
        .unwrap();
        host.load_all();

        // Install initially with "secrets" accepted and "clipboard" declined.
        let initial = host
            .install_from_dir(&pkg_dir, &Consent { optional: vec!["secrets".into()], signer_change: false })
            .unwrap();
        assert!(initial.capabilities.iter().any(|c| c.id == "secrets" && c.granted));
        assert!(initial.capabilities.iter().any(|c| c.id == "clipboard" && !c.granted));

        // Second sync without changes is a fast no-op.
        assert_eq!(host.sync_installed_company_packages(std::slice::from_ref(&bundled_root)), 0);

        // Rebuild bundled web asset under the same version 0.1.0.
        std::fs::write(pkg_dir.join("web/index.html"), "<h1>v2-fixed</h1>").unwrap();
        assert_eq!(host.sync_installed_company_packages(std::slice::from_ref(&bundled_root)), 1);

        let active_html = std::fs::read_to_string(data_plugins.join("coldwave.atelier/0.1.0/web/index.html")).unwrap();
        assert_eq!(active_html, "<h1>v2-fixed</h1>");

        // Optional capability grants remain unchanged ("secrets" granted, "clipboard" still declined).
        let updated = host.info_of("coldwave.atelier").unwrap();
        assert!(updated.capabilities.iter().any(|c| c.id == "secrets" && c.granted));
        assert!(updated.capabilities.iter().any(|c| c.id == "clipboard" && !c.granted));

        // Subsequent sync is again a zero-write no-op.
        assert_eq!(host.sync_installed_company_packages(std::slice::from_ref(&bundled_root)), 0);
    }

    #[test]
    fn skips_uninstalled_plugins_and_refuses_silent_required_capability_escalation() {
        let tmp = tempfile::tempdir().unwrap();
        let data_plugins = tmp.path().join("installed");
        let bundled_root = tmp.path().join("bundled");
        std::fs::create_dir_all(&data_plugins).unwrap();
        std::fs::create_dir_all(&bundled_root).unwrap();

        let _uninstalled =
            write_company_plugin(&bundled_root, "coldwave-ledger", "coldwave.ledger", "<h1>ledger</h1>", "");
        let atelier_dir = write_company_plugin(
            &bundled_root,
            "coldwave-atelier",
            "coldwave.atelier",
            "<h1>v1</h1>",
            "[capabilities]\nrequired = [\"storage\"]\n",
        );

        let host = PluginHost::new(
            data_plugins.clone(),
            Arc::new(|_: Option<&str>, _: crate::plugins::PluginEvent| {}),
            Limits::default(),
        )
        .unwrap();
        host.load_all();

        // Uninstalled bundled plugins are never auto-installed.
        assert_eq!(host.sync_installed_company_packages(std::slice::from_ref(&bundled_root)), 0);
        assert!(host.info_of("coldwave.ledger").is_err());

        // Install atelier with only `storage`, then mutate bundled manifest to add required `secrets`.
        host.install_from_dir(&atelier_dir, &Consent { optional: vec![], signer_change: false }).unwrap();
        write_company_plugin(
            &bundled_root,
            "coldwave-atelier",
            "coldwave.atelier",
            "<h1>v2-escalated</h1>",
            "[capabilities]\nrequired = [\"storage\", \"secrets\"]\n",
        );

        assert_eq!(host.sync_installed_company_packages(std::slice::from_ref(&bundled_root)), 0);
        let active_html = std::fs::read_to_string(data_plugins.join("coldwave.atelier/0.1.0/web/index.html")).unwrap();
        assert_eq!(active_html, "<h1>v1</h1>");
    }
}
