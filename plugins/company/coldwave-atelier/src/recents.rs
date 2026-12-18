use openidea_plugin::{Error, FileKind, Invocation, host};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::{decode, empty, invalid, recovery};

const LIMIT: usize = 24;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Entry {
    path: String,
    opened_at: u64,
    saved_at: Option<u64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Open {
    id: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    kind: String,
}

fn valid_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 4096
        && !path.starts_with('/')
        && !path.contains(['\\', ':'])
        && !path.chars().any(char::is_control)
        && path.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
        && crate::drawing_path(path)
}
fn key(root: &str) -> String {
    format!("atelier/recents-v1/{}", recovery::digest(root.as_bytes()))
}
fn id(root: &str, path: &str) -> String {
    recovery::digest(format!("{root}\0{path}").as_bytes())
}
fn load(root: &str) -> Result<Vec<Entry>, Error> {
    let Some(raw) = host::storage::get(&key(root))? else { return Ok(Vec::new()) };
    if raw.len() > 128 * 1024 {
        return Err(invalid("Stored Atelier data is invalid"));
    }
    let entries: Vec<Entry> = serde_json::from_str(&raw).map_err(|_| invalid("Stored Atelier data is invalid"))?;
    if entries.len() > LIMIT || entries.iter().any(|entry| !valid_path(&entry.path)) {
        return Err(invalid("Stored Atelier data is invalid"));
    }
    Ok(entries)
}
fn save(root: &str, entries: &[Entry]) -> Result<(), Error> {
    host::storage::set(&key(root), &json!(entries).to_string())?;
    host::post_view_message(crate::HOME, r#"{"event":"recents.changed"}"#)
}

pub fn call(method: &str, params: &Value, ctx: &Invocation<'_>) -> Result<Value, Error> {
    let project = ctx.project().ok_or_else(|| invalid("Open a project first"))?;
    let root = project.root()?;
    let mut entries = load(&root)?;
    match method {
        "recents.list" => {
            empty(params)?;
            let items: Vec<Value> = entries
                .iter()
                .map(|entry| {
                    let available = project.stat(&entry.path).is_ok_and(|stat| stat.kind == FileKind::File);
                    json!({"id":id(&root, &entry.path),"path":entry.path,"openedAt":entry.opened_at,
                    "savedAt":entry.saved_at,"available":available})
                })
                .collect();
            Ok(json!({"items":items}))
        }
        "recents.open" => {
            let request: Open = decode(params)?;
            let entry = entries
                .iter()
                .find(|entry| id(&root, &entry.path) == request.id)
                .ok_or_else(|| invalid("Invalid Atelier request"))?;
            if project.stat(&entry.path)?.kind != FileKind::File {
                return Err(invalid("Invalid Atelier request"));
            }
            host::open_editor(&format!("{}/{}", root.trim_end_matches('/'), entry.path), None)?;
            Ok(json!({"opened":true}))
        }
        "recents.record" => {
            let request: Record = decode(params)?;
            if request.kind != "opened" && request.kind != "saved" {
                return Err(invalid("Invalid Atelier request"));
            }
            let editor = ctx.editor().ok_or_else(|| invalid("Open a Atelier document first"))?;
            let absolute = editor.path();
            let path = absolute
                .strip_prefix(&format!("{}/", root.trim_end_matches('/')))
                .filter(|path| valid_path(path))
                .ok_or_else(|| invalid("Open a Atelier document first"))?;
            if project.stat(path)?.kind != FileKind::File {
                return Err(invalid("Open a Atelier document first"));
            }
            if request.kind == "saved" && project.read_bytes(path)? != editor.document()?.text.as_bytes() {
                return Err(Error::Stale);
            }
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| invalid("Cannot create a document identity"))?
                .as_millis() as u64;
            let previous = entries.iter().position(|entry| entry.path == path).map(|index| entries.remove(index));
            let entry = Entry {
                path: path.to_owned(),
                opened_at: if request.kind == "opened" {
                    now
                } else {
                    previous.as_ref().map_or(now, |entry| entry.opened_at)
                },
                saved_at: if request.kind == "saved" { Some(now) } else { previous.and_then(|entry| entry.saved_at) },
            };
            entries.insert(0, entry);
            entries.truncate(LIMIT);
            save(&root, &entries)?;
            Ok(json!({"recorded":true}))
        }
        _ => Err(invalid("Unknown Atelier request")),
    }
}

#[cfg(test)]
#[path = "recents_tests.rs"]
mod tests;
