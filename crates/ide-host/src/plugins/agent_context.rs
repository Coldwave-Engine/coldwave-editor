//! Composer contributions projected through the existing UI contribution protocol.
use ide_extension::{Package, UiDecl, decode, validate_item_id};
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Context {
    id: String,
    label: String,
    triggers: Vec<String>,
    search_command: String,
    resolve_command: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    submit_command: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    conversation_command: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Route {
    id: String,
    label: String,
    #[serde(default)]
    description: Option<String>,
    provider_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    supports_worktree: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    supports_local_attachments: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    supports_local_changes: Option<bool>,
}
fn identity(pkg: &Package, id: &str, label: &str) -> Result<(), String> {
    validate_item_id(id, "agent contribution id")?;
    if !id.starts_with(&format!("{}.", pkg.id())) {
        return Err("agent contribution id must be namespaced by the plugin id".into());
    }
    if label.trim().is_empty() || label.len() > 160 {
        return Err("agent contribution label must contain 1–160 bytes".into());
    }
    Ok(())
}
pub(super) fn context(pkg: &Package, value: toml::Value) -> Result<UiDecl, String> {
    let d: Context = decode("agentContextProviders", value)?;
    identity(pkg, &d.id, &d.label)?;
    if pkg.manifest.wasm.is_none()
        || d.triggers.is_empty()
        || d.triggers.len() > 2
        || d.triggers.iter().any(|t| t != "@" && t != "#")
        || (d.triggers.len() == 2 && d.triggers[0] == d.triggers[1])
    {
        return Err("agent context requires wasm and @ / # triggers".into());
    }
    for command in [&d.search_command, &d.resolve_command]
        .into_iter()
        .chain(d.submit_command.iter())
        .chain(d.conversation_command.iter())
    {
        validate_item_id(command, "agent context command")?;
        let declared = pkg
            .manifest
            .contributes
            .get("commands")
            .and_then(toml::Value::as_array)
            .is_some_and(|items| items.iter().any(|v| v.get("id").and_then(toml::Value::as_str) == Some(command)));
        if !declared {
            return Err("agent context commands must be declared by the same plugin".into());
        }
    }
    if d.conversation_command.is_some() && d.submit_command.is_none() {
        return Err("agent conversations require a submit command".into());
    }
    Ok(UiDecl::new(&d.id, &d.label, serde_json::to_value(&d).map_err(|e| e.to_string())?))
}
pub(super) fn route(pkg: &Package, value: toml::Value) -> Result<UiDecl, String> {
    let d: Route = decode("agentExecutionRoutes", value)?;
    identity(pkg, &d.id, &d.label)?;
    validate_item_id(&d.provider_id, "native agent provider id")?;
    if d.description.as_ref().is_some_and(|s| s.len() > 512) {
        return Err("agent route description exceeds 512 bytes".into());
    }
    Ok(UiDecl::new(&d.id, &d.label, serde_json::to_value(&d).map_err(|e| e.to_string())?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ide_extension::{ExtensionRegistry, Manifest, UiPoint, UiStore};
    use std::sync::Arc;

    fn package(wasm: bool, extra: &str) -> Package {
        let wasm = if wasm { "wasm='plugin.wasm'" } else { "" };
        let manifest = Manifest::parse(&format!(
            "id='test.context'\nname='Context'\nversion='1.0.0'\nengines.openidea='^1.6'\n{wasm}\n\
             [[contributes.commands]]\nid='search'\ntitle='Search'\n\
             [[contributes.commands]]\nid='resolve'\ntitle='Resolve'\n{extra}"
        ))
        .unwrap();
        Package::new(manifest, "/unused".into())
    }
    fn context_decl() -> toml::Value {
        toml::from_str("id='test.context.issues'\nlabel='Issues'\ntriggers=['#','@']\nsearchCommand='search'\nresolveCommand='resolve'").unwrap()
    }
    fn route_decl() -> toml::Value {
        toml::from_str("id='test.context.local'\nlabel='Local coordinator'\nproviderId='custom-acp'").unwrap()
    }

    #[test]
    fn context_requires_owned_identity_declared_commands_wasm_and_distinct_triggers() {
        let pkg = package(true, "");
        let valid = context(&pkg, context_decl()).unwrap();
        assert_eq!(valid.key, "test.context.issues");
        assert_eq!(valid.json["searchCommand"], "search");
        assert!(!valid.json.as_object().unwrap().contains_key("providerId"));
        assert!(context(&package(false, ""), context_decl()).is_err());
        for (field, bad) in [
            ("id", toml::Value::String("other.context.issues".into())),
            ("id", toml::Value::String("test.contextual.issues".into())),
            ("label", toml::Value::String(" ".into())),
            ("label", toml::Value::String("x".repeat(161))),
            ("searchCommand", toml::Value::String("foreign.search".into())),
            ("resolveCommand", toml::Value::String("undeclared".into())),
            ("submitCommand", toml::Value::String("undeclared".into())),
            ("conversationCommand", toml::Value::String("undeclared".into())),
            ("triggers", toml::Value::Array(vec![])),
            ("triggers", toml::Value::Array(vec![toml::Value::String("/".into())])),
            ("triggers", toml::Value::Array(vec![toml::Value::String("#".into()); 2])),
            ("unexpected", toml::Value::Boolean(true)),
        ] {
            let mut decl = context_decl();
            decl.as_table_mut().unwrap().insert(field.into(), bad);
            assert!(context(&pkg, decl).is_err(), "accepted invalid {field}");
        }
    }

    #[test]
    fn review_submission_requires_an_owned_declared_command() {
        let pkg = package(true, "[[contributes.commands]]\nid='draft.seed'\ntitle='Review draft'");
        let mut decl = context_decl();
        decl.as_table_mut().unwrap().insert("submitCommand".into(), toml::Value::String("draft.seed".into()));
        assert_eq!(context(&pkg, decl).unwrap().json["submitCommand"], "draft.seed");
    }

    #[test]
    fn conversations_require_owned_commands_and_a_submit_entrypoint() {
        let pkg = package(true, "[[contributes.commands]]\nid='conversation'\ntitle='Conversation'");
        let mut decl = context_decl();
        decl.as_table_mut().unwrap().insert("conversationCommand".into(), toml::Value::String("conversation".into()));
        assert!(context(&pkg, decl.clone()).is_err());
        decl.as_table_mut().unwrap().insert("submitCommand".into(), toml::Value::String("conversation".into()));
        assert_eq!(context(&pkg, decl).unwrap().json["conversationCommand"], "conversation");
    }

    #[test]
    fn routes_select_native_provider_ids_and_reject_invalid_or_oversized_fields() {
        let pkg = package(false, "");
        let valid = route(&pkg, route_decl()).unwrap();
        assert_eq!(valid.json["providerId"], "custom-acp");
        assert!(valid.json.get("supportsWorktree").is_none());
        let mut local = route_decl();
        local.as_table_mut().unwrap().insert("supportsWorktree".into(), toml::Value::Boolean(false));
        local.as_table_mut().unwrap().insert("supportsLocalAttachments".into(), toml::Value::Boolean(false));
        local.as_table_mut().unwrap().insert("supportsLocalChanges".into(), toml::Value::Boolean(false));
        let restricted = route(&pkg, local).unwrap();
        assert_eq!(restricted.json["supportsWorktree"], false);
        assert_eq!(restricted.json["supportsLocalAttachments"], false);
        assert_eq!(restricted.json["supportsLocalChanges"], false);
        for (field, bad) in [
            ("id", "other.route".to_owned()),
            ("providerId", "../executable".to_owned()),
            ("providerId", "".to_owned()),
            ("description", "x".repeat(513)),
            ("supportsWorktree", "false".to_owned()),
            ("supportsLocalAttachments", "false".to_owned()),
            ("supportsLocalChanges", "false".to_owned()),
        ] {
            let mut decl = route_decl();
            decl.as_table_mut().unwrap().insert(field.into(), toml::Value::String(bad));
            assert!(route(&pkg, decl).is_err(), "accepted invalid {field}");
        }
    }

    #[test]
    fn contributions_project_and_are_withdrawn_with_the_plugin() {
        let registry = ExtensionRegistry::new();
        let ui = UiStore::new();
        registry.register(Arc::new(UiPoint::new("agentContextProviders", ui.clone(), context))).unwrap();
        registry.register(Arc::new(UiPoint::new("agentExecutionRoutes", ui.clone(), route))).unwrap();
        let pkg = package(
            true,
            "\n[[contributes.agentContextProviders]]\nid='test.context.issues'\nlabel='Issues'\ntriggers=['#']\nsearchCommand='search'\nresolveCommand='resolve'\n[[contributes.agentExecutionRoutes]]\nid='test.context.local'\nlabel='Local'\nproviderId='custom-acp'",
        );
        registry.commit(registry.prepare(&pkg).unwrap()).unwrap();
        let projected = ui.snapshot();
        assert_eq!(projected.len(), 2);
        assert!(projected.iter().all(|p| p.plugin_id == "test.context"));
        assert!(registry.dispose_plugin("test.context"));
        assert!(ui.snapshot().is_empty());
    }
}
