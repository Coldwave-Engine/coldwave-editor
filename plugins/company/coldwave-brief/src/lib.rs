mod client;
mod conversation;
#[cfg(test)]
mod conversation_tests;
mod model;
#[cfg(test)]
mod tests;
use model::{Authentication, Failure, Result, digest};
use openidea_plugin::views::{View, ViewEvent, Viewport, Views};
use openidea_plugin::{Context, Error, Invocation, Plugin, host, register_plugin};
use serde::Deserialize;
use serde_json::{Value, json};
#[derive(Default)]
pub struct Brief;
fn store_error() -> Failure {
    Failure::new("storage", "Could not preserve this workflow. No new write was sent.", false)
}
fn root(ctx: &Invocation<'_>) -> Result<String> {
    ctx.project().ok_or_else(Failure::validation)?.root().map_err(|_| Failure::validation())
}
fn read(k: &str) -> Result<Value> {
    host::storage::get(k)
        .map_err(|_| store_error())?
        .map(|s| serde_json::from_str(&s).map_err(|_| store_error()))
        .unwrap_or(Ok(Value::Null))
}
fn save(k: &str, v: &Value) -> Result<()> {
    host::storage::set(k, &v.to_string()).map_err(|_| store_error())
}
impl Brief {
    fn rpc(&mut self, method: &str, p: &Value, ctx: &Invocation<'_>) -> Result<Value> {
        let scope = digest(&root(ctx)?);
        let state_key = format!("state:{scope}");
        let seed_key = format!("seed:{scope}");
        let ledger_key = format!("writes:{scope}");
        if method == "init" {
            let ledger = read(&ledger_key)?;
            let pending: Vec<Value> = ledger
                .as_object()
                .into_iter()
                .flat_map(|o| o.iter())
                .filter(|(_, v)| v["status"] == "pending")
                .map(|(id, v)| json!({"id":id,"operation":v["operation"],"issueKey":v["issueKey"]}))
                .collect();
            return Ok(
                json!({"root":root(ctx)?,"authenticated":host::secret_is_set("access-token"),"seed":read(&seed_key)?,"state":read(&state_key)?,"pendingWrites":pending}),
            );
        }
        if method == "settings" {
            host::execute_command("plugins.settings", None)
                .map_err(|_| Failure::new("settings", "Could not open plugin settings.", false))?;
            return Ok(json!({"opened":true}));
        }
        if method == "connect" || method == "authCheck" {
            let identity = client::request("/api/auth/me", None, false, Authentication::Required)?;
            let name = model::field(&identity, "name", 300)?;
            let email = model::field(&identity, "email", 320)?;
            return Ok(
                json!({"verified":true,"name":name,"email":email,"jiraLinked":identity["jiraUsername"].as_str().is_some_and(|v| !v.trim().is_empty() && v.len() <= 320)}),
            );
        }
        if method == "saveState" {
            if !p["state"].is_object() || p.to_string().len() > 128 * 1024 {
                return Err(Failure::validation());
            }
            save(&state_key, &p["state"])?;
            return Ok(json!({"saved":true}));
        }
        let (path, body, write) = model::validate(method, p)?;
        if !write {
            return client::request(&path, body.as_ref(), false, model::authentication(method, p));
        }
        if client::server()?.is_none() {
            return Err(client::not_connected());
        }
        if !host::secret_is_set("access-token") {
            return Err(Failure::new("authentication", client::TOKEN_REQUIRED, false));
        }
        let operation_id = digest(&format!("{method}:{path}:{}", body.as_ref().unwrap()));
        let mut ledger = read(&ledger_key)?;
        if ledger.is_null() {
            ledger = json!({});
        }
        if let Some(old) = ledger.get(&operation_id) {
            if old["status"] == "complete" {
                return Ok(old["result"].clone());
            }
            return Err(Failure::new(
                "uncertain_write",
                "This request may already have completed. Check Brief before creating another ticket or handoff.",
                true,
            ));
        }
        if ledger.as_object().is_none_or(|o| o.len() >= 256) {
            return Err(Failure::new(
                "storage",
                "The workflow receipt store is full. Review existing receipts before continuing.",
                false,
            ));
        }
        ledger[&operation_id] = json!({"status":"pending","operation":method,"issueKey":p["issueKey"]});
        save(&ledger_key, &ledger)?;
        match client::request(&path, body.as_ref(), true, Authentication::Required) {
            Ok(result) => {
                let valid = if method == "create" {
                    result["key"].as_str().is_some_and(|k| model::key(k, true).is_ok()) && result["url"].is_string()
                } else {
                    result["issueKey"] == p["issueKey"] && result["action"] == p["action"]
                };
                if !valid {
                    return Err(Failure::new(
                        "invalid_response",
                        "The service response did not confirm completion. Check the ticket before retrying.",
                        true,
                    ));
                }
                ledger[&operation_id] = json!({"status":"complete","result":result});
                save(&ledger_key, &ledger).map_err(|_| {
                    Failure::new(
                        "uncertain_write",
                        "The request completed but its receipt could not be saved. Check Brief before retrying.",
                        true,
                    )
                })?;
                Ok(result)
            }
            Err(e) => {
                if !e.uncertain {
                    ledger.as_object_mut().unwrap().remove(&operation_id);
                    save(&ledger_key, &ledger)?;
                }
                Err(e)
            }
        }
    }
}
impl Plugin for Brief {
    fn activate(&mut self, _ctx: &Context) -> std::result::Result<(), Error> {
        Ok(())
    }
    fn run_command(
        &mut self,
        id: &str,
        ctx: &Invocation<'_>,
        arg: Option<&str>,
    ) -> std::result::Result<Option<String>, Error> {
        let raw = arg.unwrap_or("{}");
        if raw.len() > 128 * 1024 {
            return Err(Error::Invalid("Request too large".into()));
        }
        let p: Value = serde_json::from_str(raw).map_err(|_| Error::Invalid("Invalid request".into()))?;
        let value = match id {
            "open" => {
                conversation::open(ctx, &p).map_err(|error| Error::Failed(conversation::error_message(&error, &p)))?
            }
            "connect" => self
                .rpc("connect", &json!({}), ctx)
                .map_err(|error| Error::Failed(conversation::error_message(&error, &p)))?,
            "mention.search" => {
                let query = p["query"].as_str().unwrap_or("").trim_start_matches('@').to_lowercase();
                if "brief".contains(&query) {
                    let description = if matches!(client::server(), Ok(Some(_))) {
                        "Review a ticket draft, then hand it to an agent."
                    } else {
                        client::NOT_CONNECTED
                    };
                    json!([{"id":"brief","label":"Brief","description":description}])
                } else {
                    json!([])
                }
            }
            "mention.resolve" => {
                if p["id"] != "brief" {
                    return Err(Error::Invalid("Unknown recipient".into()));
                }
                json!({"id":"brief","kind":"recipient","label":"Brief","token":"@Brief","text":"Brief prepares ticket drafts for human review. Creating a ticket and handing it to an agent require explicit actions in this conversation."})
            }
            "conversation.start" => {
                conversation::start(&p, ctx).map_err(|error| Error::Failed(conversation::error_message(&error, &p)))?
            }
            "conversation" => match conversation::command(&p, ctx) {
                Ok(result) => result,
                Err(error) => {
                    json!({"error":{"code":error.code,"message":conversation::error_message(&error,&p),"uncertain":error.uncertain}})
                }
            },
            "draft.seed" => {
                let result = conversation::start(&p, ctx)
                    .map_err(|error| Error::Failed(conversation::error_message(&error, &p)))?;
                host::execute_command("agents.openConversation", Some(&result["conversation"].to_string()))?;
                result
            }
            _ => return Err(Error::Invalid("Unknown Brief command".into())),
        };
        Ok(Some(value.to_string()))
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    #[serde(default)]
    root: Option<String>,
    id: String,
    method: String,
    #[serde(default)]
    params: Value,
}
impl Views for Brief {
    fn render(
        &mut self,
        _view: &str,
        _viewport: Option<Viewport>,
        _ctx: &Invocation<'_>,
    ) -> std::result::Result<View, Error> {
        Ok(View::message("Brief"))
    }
    fn handle(&mut self, view: &str, event: ViewEvent, ctx: &Invocation<'_>) -> std::result::Result<(), Error> {
        if view != "brief" {
            return Err(Error::Invalid("Unknown view".into()));
        }
        let ViewEvent::Message(raw) = event else {
            return Ok(());
        };
        if raw.len() > 128 * 1024 {
            return Err(Error::Invalid("Request too large".into()));
        }
        let e: Envelope = serde_json::from_str(&raw).map_err(|_| Error::Invalid("Invalid message".into()))?;
        if e.id.len() > 200 {
            return Err(Error::Invalid("Invalid request id".into()));
        }
        let current_root = root(ctx).ok();
        let result = if e.method != "init" && (e.root.is_none() || e.root != current_root) {
            Err(Failure::new("project_changed", "The active project changed. Reopen Brief before continuing.", false))
        } else {
            self.rpc(&e.method, &e.params, ctx)
        };
        let reply = match result {
            Ok(result) => json!({"id":e.id,"root":current_root,"result":result}),
            Err(error) => json!({"id":e.id,"root":current_root,"error":error}),
        };
        host::post_view_message(view, &reply.to_string())
    }
}
register_plugin!(Brief, views);
