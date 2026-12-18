use openidea_plugin::{Error, Invocation, PickItem, host};
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::{empty, invalid, recovery, text};

pub fn create(ctx: &Invocation<'_>) -> Result<Value, Error> {
    let project = ctx.project().ok_or_else(|| invalid("Open a project first"))?;
    let root = project.root()?;
    let counter = recovery::next_counter("atelier/document-sequence-v1")?;
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| invalid("Cannot create a document identity"))?
        .as_nanos();
    let id = recovery::digest(format!("{root}\0{counter}\0{time}").as_bytes());
    let body = include_str!("../templates/empty.atelier.json").replace("$ATELIER_DOCUMENT_ID$", &id);
    let args = json!({"directory": root, "template": {
        "id": "plugin.coldwave.atelier.drawing", "name": text("Atelier Drawing"), "icon": "edit",
        "extension": "atelier.json", "nameStyle": "asis", "reformat": false, "initializeBeforeOpen": true,
        "kinds": [{"id": "drawing", "label": text("Drawing"), "body": body}]
    }});
    host::execute_command("templates.newFromTemplate", Some(&args.to_string()))?;
    Ok(json!({"queued": true}))
}

pub fn open(ctx: &Invocation<'_>) -> Result<Value, Error> {
    let project = ctx.project().ok_or_else(|| invalid("Open a project first"))?;
    let root = project.root()?;
    let mut files = project.find_files("**/*.atelier.json", 500)?;
    files.sort();
    files.dedup();
    files.truncate(500);
    let items: Vec<_> = files
        .iter()
        .map(|path| PickItem {
            key: path.clone(),
            label: path.strip_prefix(&root).unwrap_or(path).trim_start_matches('/').to_owned(),
            description: None,
        })
        .collect();
    let Some(path) = host::pick(&text("Open Atelier Drawing"), &items)? else {
        return Ok(json!({"opened": false}));
    };
    if !files.contains(&path) {
        return Err(invalid("Invalid Atelier request"));
    }
    host::open_editor(&path, None)?;
    Ok(json!({"opened": true}))
}

pub fn run(id: &str, params: &Value, ctx: &Invocation<'_>) -> Result<Value, Error> {
    empty(params)?;
    match id {
        "create" | "command.create" => create(ctx),
        "open" | "command.open" => open(ctx),
        _ => Err(invalid("Unknown Atelier command")),
    }
}
