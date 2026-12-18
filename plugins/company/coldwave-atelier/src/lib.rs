//! Packaged Atelier activation, durable checkpoints and typed editor tool dispatch.
mod commands;
mod library;
mod recents;
mod recovery;
#[cfg(test)]
mod tests;
mod tools;

use openidea_plugin::views::{View, ViewEvent, Viewport, Views};
use openidea_plugin::{Context, Error, Invocation, McpProvider, Plugin, host, register_plugin};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};

const DRAWING: &str = "drawing";
const HOME: &str = "home";
const MAX_VIEW_REQUEST: usize = 8 << 20;

fn text(source: &str) -> String {
    let catalog = if host::locale().to_ascii_lowercase().starts_with("zh") {
        include_str!("../locales/zh.json")
    } else {
        include_str!("../locales/en.json")
    };
    let catalog: Value = serde_json::from_str(catalog).expect("bundled Atelier text catalog");
    catalog.get(source).and_then(Value::as_str).unwrap_or(source).to_owned()
}
fn invalid(source: &str) -> Error {
    Error::Invalid(text(source))
}
fn drawing_path(path: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".atelier.json")
}
fn valid_id(value: &str, maximum: usize) -> bool {
    !value.trim().is_empty() && value.len() <= maximum && !value.chars().any(char::is_control)
}
fn decode<T: DeserializeOwned>(value: &Value) -> Result<T, Error> {
    serde_json::from_value(value.clone()).map_err(|_| invalid("Invalid Atelier request"))
}
fn empty(value: &Value) -> Result<(), Error> {
    if value.is_null() || value.as_object().is_some_and(|v| v.is_empty()) {
        Ok(())
    } else {
        Err(invalid("This Atelier command does not accept arguments"))
    }
}
fn parse(raw: &str, maximum: usize) -> Result<Value, Error> {
    if raw.len() > maximum {
        return Err(invalid("Atelier request exceeds the size limit"));
    }
    serde_json::from_str(raw).map_err(|_| invalid("Invalid Atelier request"))
}

#[derive(Default)]
pub struct Atelier;

impl Plugin for Atelier {
    fn activate(&mut self, _ctx: &Context) -> Result<(), Error> {
        Ok(())
    }
    fn run_command(&mut self, id: &str, ctx: &Invocation<'_>, arg: Option<&str>) -> Result<Option<String>, Error> {
        let params = parse(arg.unwrap_or("{}"), 1024)?;
        if id == "show" {
            empty(&params)?;
            host::reveal_view(HOME)?;
            return Ok(None);
        }
        commands::run(id, &params, ctx).map(|result| Some(result.to_string()))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Envelope {
    id: String,
    client_id: String,
    method: String,
    #[serde(default)]
    params: Value,
}

fn error_value(error: Error) -> Value {
    let code = match &error {
        Error::Stale => "stale",
        Error::Denied(_) => "denied",
        Error::Cancelled => "cancelled",
        Error::Invalid(_) => "invalid",
        Error::NotFound(_) => "not-found",
        Error::Failed(_) => "failed",
    };
    json!({"code": code, "message": error.to_string()})
}

impl Views for Atelier {
    fn render(&mut self, view: &str, _viewport: Option<Viewport>, _ctx: &Invocation<'_>) -> Result<View, Error> {
        if view != HOME && view != DRAWING {
            return Err(invalid("Unknown Atelier view"));
        }
        Ok(View::message(&text("Atelier")))
    }
    fn handle(&mut self, view: &str, event: ViewEvent, ctx: &Invocation<'_>) -> Result<(), Error> {
        if view != HOME && view != DRAWING {
            return Err(invalid("Unknown Atelier view"));
        }
        let ViewEvent::Message(raw) = event else {
            return Ok(());
        };
        let request: Envelope = decode(&parse(&raw, MAX_VIEW_REQUEST)?)?;
        if !valid_id(&request.id, 128) || !valid_id(&request.client_id, 128) {
            return Err(invalid("Invalid Atelier request"));
        }
        let result = match request.method.as_str() {
            "command.create" | "command.open" => commands::run(&request.method, &request.params, ctx),
            "recents.list" | "recents.open" if view == HOME => recents::call(&request.method, &request.params, ctx),
            "recents.record" if view == DRAWING => recents::call(&request.method, &request.params, ctx),
            "library.get" | "library.put" if view == DRAWING => library::call(&request.method, &request.params),
            "recovery.get" | "recovery.checkpoint" | "recovery.reserve" | "recovery.delete" if view == DRAWING => {
                recovery::call(&request.method, &request.params, ctx)
            }
            _ => Err(invalid("Unknown Atelier request")),
        };
        // Existing view messages broadcast. Receivers must match both opaque correlation IDs.
        let reply = match result {
            Ok(result) => json!({"id": request.id, "clientId": request.client_id, "result": result}),
            Err(error) => json!({"id": request.id, "clientId": request.client_id, "error": error_value(error)}),
        };
        let reply = reply.to_string();
        if reply.len() > MAX_VIEW_REQUEST {
            return Err(invalid("Atelier response exceeds the size limit"));
        }
        host::post_view_message(view, &reply)
    }
}

impl McpProvider for Atelier {
    fn call(&mut self, tool: &str, arguments: &str, ctx: &Invocation<'_>) -> Result<String, Error> {
        ctx.project().ok_or_else(|| invalid("Open a project first"))?;
        let request = tools::request(tool, arguments)?;
        // The host waits for a direct UI acknowledgement, never another invocation of this actor.
        let result = host::request_document_view(DRAWING, request.target.as_deref(), &request.text)?;
        tools::response(result)
    }
}

register_plugin!(Atelier, views, mcp);
