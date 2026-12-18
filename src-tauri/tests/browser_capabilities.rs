//! Exercises Tauri's real ACL resolver with build-generated plugin manifests and capabilities.
//! `Origin::Local` is the result of Tauri classifying app, dev-server and registered-protocol URLs.
//! Its private URL classifier, custom-app invoke guard and native IPC dispatch need runtime tests.
//! Repository platform config is included; CLI overrides and dynamically added capabilities are not.

use std::{collections::BTreeMap, path::Path};

use tauri::{
    ipc::{Origin, RuntimeAuthority},
    utils::{
        acl::{capability::Capability, get_capabilities, manifest::Manifest, resolved::Resolved},
        config::{Config, parse::read_from},
        platform::Target,
    },
};

const PRIMARY_WEBVIEWS: &[&str] = &[
    "main",
    "project-1",
    "project-42",
    "settings-main",
    "settings-project-1",
    "comparison-project-1-0",
    "diff-main-0",
    "deployment-project-1",
];
const CHILD_WEBVIEWS: &[&str] = &["browser-surface-1", "browser-surface-project-1", "untrusted-child"];

fn capabilities() -> BTreeMap<String, Capability> {
    let generated = serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/capabilities.json")))
        .expect("Tauri build-generated capabilities");
    let (config, _) =
        read_from(Target::current(), Path::new(env!("CARGO_MANIFEST_DIR"))).expect("repository platform configuration");
    let config: Config = serde_json::from_value(config).expect("valid Tauri configuration");
    get_capabilities(&config, generated, None).expect("configured capabilities")
}

fn policy(capabilities: BTreeMap<String, Capability>) -> (RuntimeAuthority, Vec<String>) {
    let manifests: BTreeMap<String, Manifest> =
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/acl-manifests.json")))
            .expect("Tauri build-generated plugin manifests");
    let resolved = Resolved::resolve(&manifests, capabilities, Target::current()).expect("resolve actual permissions");
    let commands = resolved.allowed_commands.keys().cloned().collect::<Vec<_>>();
    assert!(!commands.is_empty(), "an empty permission catalog cannot prove isolation");
    (tauri::runtime_authority!(manifests, resolved), commands)
}

fn capability_policy(identifier: &str) -> (RuntimeAuthority, Vec<String>) {
    let capability = capabilities().remove(identifier).expect("required capability is enabled");
    policy(BTreeMap::from([(identifier.to_owned(), capability)]))
}

fn assert_required_commands(commands: &[String], required: &[&str]) {
    for command in required {
        assert!(commands.iter().any(|allowed| allowed == command), "missing existing permission: {command}");
    }
}

fn assert_trusted_local_access(authority: &RuntimeAuthority, commands: &[String]) {
    for primary in PRIMARY_WEBVIEWS {
        for command in commands {
            assert!(
                authority.resolve_access(command, primary, primary, &Origin::Local).is_some(),
                "trusted primary {primary} lost {command}"
            );
        }
    }
}

#[test]
fn trusted_primary_webviews_keep_default_permissions() {
    let (authority, commands) = capability_policy("default");
    assert_required_commands(
        &commands,
        &[
            "plugin:window|close",
            "plugin:window|set_title",
            "plugin:webview|set_webview_zoom",
            "plugin:dialog|open",
            "plugin:opener|open_url",
            "plugin:opener|reveal_item_in_dir",
        ],
    );
    assert_trusted_local_access(&authority, &commands);
}

#[test]
fn trusted_primary_webviews_keep_automation_permissions() {
    let (authority, commands) = capability_policy("e2e-bridge");
    assert_required_commands(
        &commands,
        &["plugin:mcp-bridge|execute_js", "plugin:mcp-bridge|capture_native_screenshot"],
    );
    assert_trusted_local_access(&authority, &commands);
}

#[test]
fn locally_classified_children_inherit_no_parent_permissions() {
    let (authority, commands) = policy(capabilities());
    for parent in PRIMARY_WEBVIEWS {
        for child in CHILD_WEBVIEWS {
            for command in &commands {
                assert!(
                    authority.resolve_access(command, parent, child, &Origin::Local).is_none(),
                    "locally classified child {child} in {parent} inherited {command}"
                );
            }
        }
    }
}

#[test]
fn remote_origins_receive_no_commands_even_with_trusted_labels() {
    let (authority, commands) = policy(capabilities());
    for url in ["https://example.com/page", "http://127.0.0.1:4100/preview", "http://localhost:4100/preview"] {
        let origin = Origin::Remote { url: url.parse().expect("test URL") };
        for parent in PRIMARY_WEBVIEWS {
            for webview in std::iter::once(*parent).chain(CHILD_WEBVIEWS.iter().copied()) {
                for command in &commands {
                    assert!(
                        authority.resolve_access(command, parent, webview, &origin).is_none(),
                        "remote {url} in {parent}/{webview} received {command}"
                    );
                }
            }
        }
    }
}

#[test]
fn crew_auth_webviews_keep_no_plugin_permissions() {
    let (authority, commands) = policy(capabilities());
    for parent in ["crew-auth-1", "main", "project-1"] {
        for command in &commands {
            assert!(
                authority.resolve_access(command, parent, "crew-auth-1", &Origin::Local).is_none(),
                "Crew sign-in view in {parent} received {command}"
            );
        }
    }
}

#[test]
fn adding_window_selectors_would_reopen_child_access_despite_webview_filters() {
    let mut capability = capabilities().remove("default").expect("default capability");
    capability.windows = capability.webviews.clone();
    let (authority, _) = policy(BTreeMap::from([(capability.identifier.clone(), capability)]));
    for parent in ["main", "project-1"] {
        assert!(
            authority.resolve_access("plugin:opener|open_url", parent, "browser-surface-1", &Origin::Local).is_some(),
            "negative control must demonstrate Tauri's OR semantics for window/webview selectors"
        );
    }
}
