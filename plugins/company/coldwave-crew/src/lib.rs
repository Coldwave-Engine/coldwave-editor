//! Crew client; the panel never receives credentials or an arbitrary network proxy.
//! The server and its access token come from settings: nothing is contacted until both are set.
use openidea_plugin::views::{View, ViewEvent, Viewport, Views};
use openidea_plugin::{
    Context, Error, Event, EventKind, HttpRequest, Invocation, McpProvider, Plugin, host, register_plugin,
};
mod actions;
mod stream;
use serde_json::{Value, json};
use url::Url;

const NOT_CONNECTED: &str = "Not connected: set a server in Settings";
const NO_TOKEN: &str = "Not connected: set an access token in Settings";
const UNVERIFIED: &str = "run Connect Crew to verify the server and access token";
const SECRET: &str = "access-token";
const METADATA: &str = "connection.v1";
const ACTIVITY: &str = "activity.v1";
const MAX_BODY: usize = 64 * 1024;
#[derive(Default)]
pub struct Crew {
    streams: stream::Streams,
}
fn invalid(message: &str) -> Error {
    Error::Invalid(message.into())
}
fn failure(code: &str, status: u16, ambiguous: bool) -> Error {
    Error::Failed(json!({"error":{"code":code,"status":status,"ambiguous":ambiguous,"message":format!("Crew request failed ({code}, HTTP {status}).")}}).to_string())
}
fn parse(text: &str) -> Result<Value, Error> {
    if text.len() > MAX_BODY {
        return Err(invalid("request exceeds 64 KiB"));
    }
    serde_json::from_str(text).map_err(|_| invalid("expected JSON"))
}
fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str, Error> {
    v[key].as_str().filter(|s| !s.is_empty()).ok_or_else(|| invalid("missing string field"))
}
fn identifier(s: &str) -> Result<&str, Error> {
    if s.is_empty()
        || s.len() > 128
        || !s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
        || s == "."
        || s == ".."
    {
        return Err(invalid("invalid Crew identifier"));
    }
    Ok(s)
}
fn origin_value(s: &str) -> Result<String, Error> {
    let u = Url::parse(s).map_err(|_| invalid("invalid Crew origin"))?;
    if !u.username().is_empty()
        || u.password().is_some()
        || u.path() != "/"
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err(invalid("Crew origin must not contain credentials, path or query"));
    }
    if !(u.scheme() == "https" || u.scheme() == "http" && s.starts_with("http://127.0.0.1:")) {
        return Err(invalid("use an HTTPS Crew server or an isolated loopback test server"));
    }
    Ok(u.origin().ascii_serialization())
}
/// The configured server; unset means not connected, and nothing is requested.
fn origin() -> Result<String, Error> {
    match host::setting_string("origin").filter(|s| !s.trim().is_empty()) {
        Some(value) => origin_value(value.trim()),
        None => Err(invalid(NOT_CONNECTED)),
    }
}
/// Reads the grant of the configured token from the server and remembers it for this origin.
fn verify() -> Result<Value, Error> {
    let base = origin()?;
    if !host::secret_is_set(SECRET) {
        return Err(invalid(NO_TOKEN));
    }
    let (code, me) = raw(&base, "GET", "/api/me", None, true)?;
    if !(200..300).contains(&code) {
        return Err(failure("http", code, false));
    }
    let grant = &me["native_grant"];
    if identifier(grant["device_id"].as_str().unwrap_or("")).is_err()
        || grant["username"].as_str().is_none_or(|s| s.is_empty() || s.len() > 256)
        || !grant["scopes"]
            .as_array()
            .is_some_and(|scopes| scopes.len() <= 32 && scopes.iter().any(|s| s == "crew:read"))
    {
        return Err(failure("invalid_grant", code, false));
    }
    host::storage::set(METADATA, &json!({"origin":base,"grant":grant}).to_string())?;
    Ok(me)
}
fn metadata() -> Result<Value, Error> {
    let raw = host::storage::get(METADATA)?.ok_or_else(|| invalid(UNVERIFIED))?;
    parse(&raw)
}
fn scope(method: &str, path: &str) -> Result<&'static str, Error> {
    if path.len() > 2048
        || !path.starts_with("/api/")
        || path.split('?').next().is_some_and(|p| p.contains('%'))
        || path.contains('\\')
        || path.contains('#')
        || path.chars().any(|c| c.is_control())
    {
        return Err(invalid("invalid Crew API path"));
    }
    let (base, query) = path.split_once('?').unwrap_or((path, ""));
    let parts: Vec<_> = base.split('/').skip(2).collect();
    if parts.iter().any(|s| identifier(s).is_err()) {
        return Err(invalid("invalid Crew route"));
    }
    if !query.is_empty() {
        if method != "GET" {
            return Err(invalid("writes cannot contain query parameters"));
        }
        for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
            if !["team", "q", "all", "mine", "state", "tail", "after", "limit", "archived", "with"]
                .contains(&key.as_ref())
                || value.len() > 512
            {
                return Err(invalid("unsupported Crew query"));
            }
        }
    }
    let allowed = match (method, parts.as_slice()) {
        ("GET", ["me" | "devices" | "models" | "teams" | "tasks"])
        | ("GET", ["teams", _])
        | ("GET", ["teams", _, "repos" | "issues" | "crew"])
        | ("GET", ["teams", _, "jira", "issues"])
        | ("GET", ["jira", "issues", _, "repos"])
        | ("GET", ["crew", _])
        | ("GET", ["crew", _, "work" | "shifts" | "conversations"])
        | ("GET", ["tasks", _])
        | ("GET", ["tasks", _, "history" | "result"]) => "crew:read",
        ("POST", ["crew", _, "message"]) => "members:message",
        ("POST", ["crew", "asks", _, "answer"]) => "members:answer",
        ("POST", ["crew", _, "pause" | "resume"]) => "members:control",
        ("POST", ["tasks"]) => "tasks:create",
        ("POST", ["tasks", _, "message" | "cancel"]) => "tasks:control",
        _ => return Err(invalid("Crew route is not available to this plugin")),
    };
    Ok(allowed)
}
fn raw(origin: &str, method: &str, path: &str, body: Option<&Value>, authorized: bool) -> Result<(u16, Value), Error> {
    let body = body.map(Value::to_string);
    if body.as_ref().is_some_and(|b| b.len() > MAX_BODY) {
        return Err(invalid("request exceeds 64 KiB"));
    }
    let mut req = HttpRequest {
        method: method.into(),
        url: format!("{origin}{path}"),
        body: body.map(String::into_bytes),
        timeout_ms: Some(15_000),
        headers: vec![
            ("Accept".into(), "application/json".into()),
            ("X-Crew".into(), "1".into()),
            ("Content-Type".into(), "application/json".into()),
        ],
    };
    if authorized {
        req.headers.push(("Authorization".into(), "Bearer {{secret:access-token}}".into()));
    }
    // Never put a transport error (which may include URLs/headers) in a panel or model response.
    let response = host::fetch(&req.no_redirects()).map_err(|e| match e {
        Error::Cancelled => Error::Cancelled,
        _ => failure("transport", 0, method != "GET"),
    })?;
    if response.body.len() > 4 * 1024 * 1024 {
        return Err(failure("response_too_large", response.status, method != "GET"));
    }
    let value = if response.body.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&response.body)
            .map_err(|_| failure("invalid_response", response.status, method != "GET"))?
    };
    Ok((response.status, value))
}
fn request(method: &str, path: &str, body: Option<&Value>) -> Result<Value, Error> {
    let required = scope(method, path)?;
    let origin = origin()?;
    let meta = metadata()?;
    if meta["origin"] != origin || !host::secret_is_set(SECRET) {
        return Err(invalid(UNVERIFIED));
    }
    if !meta["grant"]["scopes"].as_array().is_some_and(|s| s.iter().any(|s| s == required)) {
        return Err(Error::Denied(required.into()));
    }
    if method == "POST" && path.ends_with("/cancel") && body.is_some_and(|v| v["cleanup"] == true) {
        return Err(invalid("workspace cleanup must be performed explicitly in Crew"));
    }
    if method == "POST" && path == "/api/tasks" && body.is_none_or(|v| v["device_id"] != meta["grant"]["device_id"]) {
        return Err(invalid("task device must match the Crew grant"));
    }
    if required == "members:message" {
        let b = body.ok_or_else(|| invalid("message body is required"))?;
        identifier(field(b, "client_id")?)?;
        let text = field(b, "text")?;
        if text.len() > 16000 {
            return Err(invalid("message exceeds 16000 bytes"));
        }
        if let Some(member) = meta["grant"]["member_id"].as_str().filter(|s| !s.is_empty())
            && path != format!("/api/crew/{member}/message")
        {
            return Err(Error::Denied("grant member".into()));
        }
    }
    let (status, result) = raw(&origin, method, path, body, true)?;
    if !(200..300).contains(&status) {
        // Task control may dispatch or replace queued answers before a later
        // state update returns 409. A conflict is not proof of no side effect.
        let task_conflict = status == 409 && matches!(required, "tasks:control" | "members:control");
        return Err(failure("http", status, method != "GET" && (status >= 500 || status == 408 || task_conflict)));
    }
    Ok(result)
}
fn activity_target(value: &Value) -> Result<(Value, String, &'static str), Error> {
    let object = value.as_object().filter(|v| v.len() == 1).ok_or_else(|| invalid("choose one Crew member or task"))?;
    let (key, resource, wrapper) = if object.contains_key("memberId") {
        ("memberId", "crew", "member")
    } else if object.contains_key("taskId") {
        ("taskId", "tasks", "task")
    } else {
        return Err(invalid("choose one Crew member or task"));
    };
    let id = identifier(field(value, key)?)?;
    Ok((json!({key:id}), format!("/api/{resource}/{id}"), wrapper))
}
fn saved_activity(base: &str, username: &Value) -> Option<Value> {
    let raw = host::storage::get(ACTIVITY).ok()??;
    let saved = parse(&raw).ok()?;
    if saved["origin"] != base || &saved["username"] != username {
        return None;
    }
    activity_target(&saved["target"]).ok().map(|(target, _, _)| target)
}
fn open_activity(value: &Value) -> Result<Value, Error> {
    let (target, path, wrapper) = activity_target(value)?;
    let visible = request("GET", &path, None)?;
    let item = visible.get(wrapper).unwrap_or(&visible);
    let id = target["memberId"].as_str().or_else(|| target["taskId"].as_str()).unwrap();
    if item["id"] != id {
        return Err(invalid("Crew activity identity changed"));
    }
    focus_activity(&target)
}
fn focus_activity(value: &Value) -> Result<Value, Error> {
    let (target, _, _) = activity_target(value)?;
    let meta = metadata()?;
    host::storage::set(
        ACTIVITY,
        &json!({"origin":origin()?,"username":meta["grant"]["username"],"target":target}).to_string(),
    )?;
    // Headless MCP calls can persist the destination before a view is mounted.
    let revealed = host::reveal_view("crew").is_ok();
    let mut message = target.clone();
    message["version"] = json!(1);
    message["type"] = json!("crew.activity");
    let notified = host::post_view_message("crew", &message.to_string()).is_ok();
    Ok(json!({"activityTarget":target,"revealed":revealed,"notified":notified}))
}
fn status() -> Result<Value, Error> {
    let Ok(base) = origin() else {
        return Ok(json!({"connected":false,"baseUrl":"","error":NOT_CONNECTED,"capabilities":{"nativeDraft":true}}));
    };
    if !host::secret_is_set(SECRET) {
        return Ok(
            json!({"connected":false,"baseUrl":base,"error":NO_TOKEN,"team":selected_team().unwrap_or_default(),"capabilities":{"nativeDraft":true}}),
        );
    }
    // A token that was never checked against this server is verified once; later reads reuse its grant.
    let verified = match metadata() {
        Ok(meta) if meta["origin"] == base => request("GET", "/api/me", None).map(|me| (me, meta)),
        _ => verify().and_then(|me| Ok((me, metadata()?))),
    };
    match verified {
        Ok((me, meta)) => {
            let mut capabilities = json!({"nativeDraft":true});
            if let Ok(supported) = stream::supported(&base) {
                capabilities["taskStream"] = json!(supported);
            }
            Ok(
                json!({"connected":true,"baseUrl":base,"grant":me.get("native_grant").unwrap_or(&meta["grant"]),"team":selected_team().unwrap_or_default(),"activityTarget":saved_activity(&base,&meta["grant"]["username"]),"capabilities":capabilities}),
            )
        }
        Err(_) => Ok(
            json!({"connected":false,"baseUrl":base,"error":"The Crew server rejected the access token or is unavailable. Check the server and token in Settings, then retry."}),
        ),
    }
}

fn connection_changed() {
    let _ = host::post_view_message("crew", &json!({"version":1,"type":"crew.connection"}).to_string());
}
impl Crew {
    fn connection_status(&mut self) -> Result<Value, Error> {
        status()
    }
    /// Verifies the configured server and token; there is no sign-in flow.
    fn connect(&mut self) -> Result<Value, Error> {
        self.streams.clear();
        let result = verify();
        let _ = host::reveal_view("crew");
        connection_changed();
        result?;
        status()
    }
    fn disconnect(&mut self) -> Result<Value, Error> {
        self.streams.clear();
        host::secret_delete(SECRET)?;
        host::storage::delete(METADATA)?;
        host::storage::delete(ACTIVITY)?;
        connection_changed();
        Ok(json!({"connected":false,"baseUrl":origin().unwrap_or_default()}))
    }
    fn rpc(&mut self, method: &str, params: &Value) -> Result<Value, Error> {
        match method {
            "crew.status" => self.connection_status(),
            "crew.connect" => self.connect(),
            "crew.connect.poll" => self.connection_status(),
            "crew.disconnect" => self.disconnect(),
            "crew.tasks.message" => actions::task_message(params),
            "crew.tasks.answer" => actions::task_answer(params),
            "crew.tasks.cancel" => actions::task_cancel(params),
            "crew.members.message" => actions::member_message(params),
            "crew.members.answer" => actions::member_answer(params),
            "crew.members.pause" => actions::member_control(params, "pause"),
            "crew.members.resume" => actions::member_control(params, "resume"),
            "crew.selectTeam" => {
                let team = params["team"].as_str().ok_or_else(|| invalid("missing team"))?;
                select_team(team)?;
                self.streams.clear();
                Ok(Value::Null)
            }
            "crew.request" => request(field(params, "method")?, field(params, "path")?, params.get("body")),
            "crew.openDraft" => {
                let text = field(params, "text")?;
                if text.len() > 32768 {
                    return Err(invalid("draft exceeds 32 KiB"));
                }
                if let Some(refs) = params.get("references") {
                    let refs =
                        refs.as_array().filter(|r| r.len() <= 12).ok_or_else(|| invalid("invalid draft references"))?;
                    for r in refs {
                        if !["coldwave.crew.members", "coldwave.crew.issues"].contains(&field(r, "providerId")?) {
                            return Err(invalid("unknown context provider"));
                        }
                    }
                }
                if params.get("routeId").is_some_and(|r| r != "coldwave.crew.local") {
                    return Err(invalid("unknown Crew execution route"));
                }
                if let Some(team) = params["teamId"].as_str() {
                    select_team(team)?;
                    self.streams.clear();
                }
                let mut draft = params.clone();
                if let Some(o) = draft.as_object_mut() {
                    o.remove("teamId");
                }
                host::execute_command("agents.newTaskWithContext", Some(&draft.to_string()))?;
                Ok(json!({"draft":true}))
            }
            "crew.openExternal" => {
                let path = field(params, "path")?;
                if path.len() > 2048
                    || !path.starts_with('/')
                    || path.starts_with("//")
                    || path.contains('\\')
                    || path.contains('%')
                    || path.chars().any(|c| c.is_control())
                {
                    return Err(invalid("invalid Crew navigation"));
                }
                let base = origin()?;
                let target = Url::parse(&format!("{base}{path}")).map_err(|_| invalid("invalid Crew navigation"))?;
                if target.origin().ascii_serialization() != base {
                    return Err(invalid("invalid Crew navigation origin"));
                }
                host::open_url(target.as_str())?;
                Ok(Value::Null)
            }
            _ => Err(invalid("unknown Crew method")),
        }
    }
}
fn member_search(query: &str) -> Result<Value, Error> {
    let query: String = url::form_urlencoded::byte_serialize(query.as_bytes()).collect();
    let result = request("GET", &format!("/api/crew/dashboard?q={query}"), None)?;
    let list = result["members"].as_array().ok_or_else(|| invalid("invalid member directory"))?;
    Ok(Value::Array(list.iter().take(12).map(|m| json!({"id":m["id"],"label":m["name"],"description":format!("@{} · {}",m["handle"].as_str().unwrap_or(""),m["team"].as_str().unwrap_or(""))})).collect()))
}
fn member_resolve(id: &str) -> Result<Value, Error> {
    identifier(id)?;
    let v = request("GET", &format!("/api/crew/{id}"), None)?;
    let m = v.get("member").unwrap_or(&v);
    if m["id"] != id {
        return Err(invalid("member identity changed"));
    }
    Ok(
        json!({"id":id,"kind":"recipient","label":m["name"],"token":format!("@{}",field(m,"handle")?),"uri":format!("{}/teams/{}/crew/{id}",origin()?,field(m,"team")?),"text":json!({"member_id":id,"team":m["team"],"supervisor":m["supervisor"],"device_id":m["device_id"],"status":m["status"]}).to_string()}),
    )
}
fn selected_team() -> Result<String, Error> {
    Ok(host::storage::get("selected-team")?.unwrap_or_else(|| host::setting_string("team").unwrap_or_default()))
}
fn select_team(team: &str) -> Result<(), Error> {
    if !team.is_empty() {
        identifier(team)?;
        let me = request("GET", "/api/me", None)?;
        if !me["teams"].as_array().is_some_and(|ts| ts.iter().any(|t| t["name"] == team)) {
            return Err(invalid("team is not visible in this Crew account"));
        }
    }
    host::storage::set("selected-team", team)
}
fn issues(source: &str, query: &str) -> Result<Vec<Value>, Error> {
    origin()?;
    let team = selected_team()?;
    if team.is_empty() {
        return Err(invalid("choose a Crew team in the panel or plugin settings for issue completion"));
    }
    identifier(&team)?;
    let q: String = url::form_urlencoded::byte_serialize(query.as_bytes()).collect();
    let suffix = if source == "jira" { "jira/issues" } else { "issues" };
    let result = request("GET", &format!("/api/teams/{team}/{suffix}?q={q}"), None)?;
    let mut out = vec![];
    for raw in result.as_array().ok_or_else(|| invalid("invalid issue directory"))?.iter().take(1000) {
        let i = raw.get("issue").unwrap_or(raw);
        let (id, label, token) = if source == "jira" {
            (
                format!("jira:{}", field(i, "key")?),
                format!("{} · {}", field(i, "key")?, field(i, "summary")?),
                field(i, "key")?.to_owned(),
            )
        } else {
            let project = i["project_id"].as_u64().ok_or_else(|| invalid("invalid GitLab project"))?;
            let iid = i["iid"].as_u64().ok_or_else(|| invalid("invalid GitLab issue"))?;
            (format!("gitlab:{project}:{iid}"), format!("#{iid} · {}", field(i, "title")?), format!("{project}:{iid}"))
        };
        out.push(json!({"id":id,"label":label.chars().take(160).collect::<String>(),"description":source,"kind":"context","token":format!("#{token}"),"text":format!("Crew {source} issue in team {team}: {label}")}));
    }
    Ok(out)
}
fn issue_search(query: &str) -> Result<Value, Error> {
    let jira = issues("jira", query);
    let gitlab = issues("gitlab", query);
    match (jira, gitlab) {
        (Err(error), Err(_)) => Err(error),
        (jira, gitlab) => {
            Ok(Value::Array(jira.into_iter().flatten().chain(gitlab.into_iter().flatten()).take(24).collect()))
        }
    }
}
fn issue_resolve(id: &str) -> Result<Value, Error> {
    let (source, key) = id.split_once(':').ok_or_else(|| invalid("invalid issue identity"))?;
    if !["jira", "gitlab"].contains(&source)
        || key.len() > 160
        || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_:".contains(&b))
    {
        return Err(invalid("invalid issue identity"));
    }
    // GitLab q searches text; an IID is not necessarily present in that text.
    issues(source, if source == "jira" { key } else { "" })?
        .into_iter()
        .find(|i| i["id"] == id)
        .ok_or_else(|| invalid("issue no longer visible in selected team"))
}

impl Plugin for Crew {
    fn activate(&mut self, _ctx: &Context) -> Result<(), Error> {
        host::subscribe(EventKind::WebsocketReady)
    }
    fn deactivate(&mut self) {
        self.streams.clear();
    }
    fn handle_events(&mut self, events: &[Event], _ctx: &Invocation) {
        self.streams.events(events);
    }
    fn run_command(&mut self, id: &str, _ctx: &Invocation, arg: Option<&str>) -> Result<Option<String>, Error> {
        let p = parse(arg.unwrap_or("{}"))?;
        let result = match id {
            "connect" => self.connect()?,
            "disconnect" => self.disconnect()?,
            "status" => self.connection_status()?,
            "activity.open" => open_activity(&p)?,
            "members.search" => member_search(p["query"].as_str().unwrap_or_default())?,
            "members.resolve" => member_resolve(field(&p, "id")?)?,
            "issues.search" => issue_search(p["query"].as_str().unwrap_or_default())?,
            "issues.resolve" => issue_resolve(field(&p, "id")?)?,
            "mcp.command" => json!({"command":host::mcp_stdio_command()}),
            _ => return Err(Error::NotFound(id.into())),
        };
        Ok(Some(result.to_string()))
    }
}
impl Views for Crew {
    fn render(&mut self, _view: &str, _viewport: Option<Viewport>, _ctx: &Invocation) -> Result<View, Error> {
        Ok(View::message("Crew"))
    }
    fn handle(&mut self, view: &str, event: ViewEvent, ctx: &Invocation) -> Result<(), Error> {
        if view != "crew" {
            return Err(Error::NotFound(view.into()));
        }
        let ViewEvent::Message(message) = event else { return Ok(()) };
        let v = parse(&message)?;
        let id = field(&v, "id")?;
        if id.len() > 128 || v["version"] != 1 {
            return Err(invalid("invalid Crew bridge envelope"));
        }
        let result = match field(&v, "method")? {
            "crew.stream.start" => self.streams.start(&v["params"], ctx),
            "crew.stream.stop" => self.streams.stop(&v["params"]),
            method => self.rpc(method, &v["params"]),
        };
        let response = match result {
            Ok(result) => json!({"version":1,"id":id,"result":result}),
            Err(e) => {
                let detail = serde_json::from_str::<Value>(&e.to_string())
                    .ok()
                    .and_then(|v| v.get("error").cloned())
                    .unwrap_or_else(|| json!({"code":"request_failed","message":e.to_string()}));
                json!({"version":1,"id":id,"error":detail})
            }
        };
        host::post_view_message(view, &response.to_string())
    }
}
impl McpProvider for Crew {
    fn call(&mut self, tool: &str, arguments: &str, _ctx: &Invocation) -> Result<String, Error> {
        let v = parse(arguments)?;
        let result = match tool {
            "status" => status()?,
            "read" => request("GET", field(&v, "path")?, None)?,
            "delegate" => {
                let id = identifier(field(&v, "member_id")?)?;
                let receipt = request(
                    "POST",
                    &format!("/api/crew/{id}/message"),
                    Some(&json!({"text":v["text"],"client_id":v["client_id"]})),
                )?;
                actions::member_receipt(&receipt)?;
                // Acceptance must remain successful even if optional UI focus fails.
                // The accepted write already authorized this member. Revalidate
                // in the view without spending another network timeout here.
                let _ = focus_activity(&json!({"memberId":id}));
                receipt
            }
            "create_task" => request("POST", "/api/tasks", Some(&v["body"]))?,
            "task_control" => {
                let id = identifier(field(&v, "task_id")?)?;
                let action = field(&v, "action")?;
                if action != "message" && action != "cancel" {
                    return Err(invalid("unsupported task control"));
                }
                request("POST", &format!("/api/tasks/{id}/{action}"), Some(&v["body"]))?
            }
            _ => return Err(invalid("unknown Crew tool")),
        };
        Ok(result.to_string())
    }
}
register_plugin!(Crew, views, mcp);

#[cfg(test)]
mod tests {
    use super::*;
    use openidea_plugin::{HttpResponse, mock::MockHost};
    fn mock() -> MockHost {
        let m = MockHost::install().with_capabilities(&["storage", "secrets", "net:127.0.0.1", "ide.commands"]);
        m.declare_secret(SECRET);
        m.set_setting("origin", "\"http://127.0.0.1:1234\"");
        m
    }
    fn grant() -> Value {
        json!({"client_id":"coldwave","username":"dev","device_id":"d_dev","scopes":["crew:read","members:message","tasks:create","tasks:control"]})
    }
    fn connected(m: &MockHost) {
        m.set_secret(SECRET, "fhu_fixture_only");
        host::storage::set(METADATA, &json!({"origin":"http://127.0.0.1:1234","grant":grant()}).to_string()).unwrap();
    }
    fn response(status: u16, value: Value) -> Result<HttpResponse, Error> {
        Ok(HttpResponse { status, headers: vec![], body: value.to_string().into_bytes() })
    }
    #[test]
    fn origin_rejects_credentials_plain_http_paths_and_alternate_loopback() {
        for origin in [
            "http://crew.example.test",
            "ftp://crew.example.test",
            "http://2130706433:1234",
            "http://127.0.0.1:1234/path",
            "http://user@127.0.0.1:1234",
            "http://127.0.0.1:1234?token=x",
            "https://crew.example.test/other",
            "https://user:secret@crew.example.test",
        ] {
            assert!(origin_value(origin).is_err(), "{origin}");
        }
        assert_eq!(origin_value("https://crew.example.test").unwrap(), "https://crew.example.test");
        assert_eq!(origin_value("http://127.0.0.1:1234").unwrap(), "http://127.0.0.1:1234");
    }
    #[test]
    fn no_server_reports_not_connected_everywhere_without_a_request() {
        let m = MockHost::install().with_capabilities(&["storage", "secrets", "ide.commands"]);
        m.declare_secret(SECRET);
        m.set_secret(SECRET, "fixture-token");
        m.on_fetch(|_| panic!("no request may be sent without a server"));
        let mut f = Crew::default();
        for setting in [None, Some("\"\""), Some("\"  \"")] {
            if let Some(value) = setting {
                m.set_setting("origin", value);
            }
            let status = f.rpc("crew.status", &json!({})).unwrap();
            assert_eq!(status["connected"], false);
            assert_eq!(status["baseUrl"], "");
            assert_eq!(status["error"], NOT_CONNECTED);
            assert_eq!(parse(&f.call("status", "{}", &m.invocation()).unwrap()).unwrap()["error"], NOT_CONNECTED);
            for error in [
                f.run_command("connect", &m.invocation(), None).unwrap_err(),
                f.run_command("members.search", &m.invocation(), Some(r#"{"query":"a"}"#)).unwrap_err(),
                f.run_command("issues.search", &m.invocation(), Some(r#"{"query":"a"}"#)).unwrap_err(),
                f.run_command("issues.resolve", &m.invocation(), Some(r#"{"id":"jira:A-1"}"#)).unwrap_err(),
                f.run_command("activity.open", &m.invocation(), Some(r#"{"memberId":"cm_a"}"#)).unwrap_err(),
                f.call("read", r#"{"path":"/api/me"}"#, &m.invocation()).unwrap_err(),
                f.call("create_task", r#"{"body":{"device_id":"d_dev"}}"#, &m.invocation()).unwrap_err(),
                f.rpc("crew.request", &json!({"method":"GET","path":"/api/me"})).unwrap_err(),
                f.rpc("crew.openExternal", &json!({"path":"/tasks"})).unwrap_err(),
            ] {
                assert!(error.to_string().contains(NOT_CONNECTED), "{error}");
            }
        }
        assert_eq!(f.disconnect().unwrap(), json!({"connected":false,"baseUrl":""}));
        assert!(m.requests().is_empty());
        assert!(m.opened_urls().is_empty());
    }
    #[test]
    fn a_server_without_a_token_asks_for_the_token_without_a_request() {
        let m = mock();
        let mut f = Crew::default();
        let status = f.connection_status().unwrap();
        assert_eq!(status["connected"], false);
        assert_eq!(status["baseUrl"], "http://127.0.0.1:1234");
        assert_eq!(status["error"], NO_TOKEN);
        assert!(f.connect().unwrap_err().to_string().contains(NO_TOKEN));
        assert!(request("GET", "/api/me", None).is_err());
        assert!(m.requests().is_empty());
    }
    #[test]
    fn connect_verifies_the_configured_token_and_stores_metadata_only() {
        let m = mock();
        m.set_secret(SECRET, "fixture-token-host-only");
        m.on_fetch(|r| {
            assert!(r.headers.iter().any(|(n, v)| n == "X-OpenIDEA-Redirect-Policy" && v == "error"));
            if r.url.ends_with("/capabilities") {
                return response(200, json!({"version":1,"streams":false}));
            }
            assert_eq!(r.url, "http://127.0.0.1:1234/api/me");
            assert!(r.headers.contains(&("Authorization".into(), "Bearer fixture-token-host-only".into())));
            response(200, json!({"native_grant":grant(),"teams":[]}))
        });
        let mut f = Crew::default();
        let result = parse(&f.run_command("connect", &m.invocation(), None).unwrap().unwrap()).unwrap();
        assert_eq!(result["connected"], true);
        assert_eq!(result["baseUrl"], "http://127.0.0.1:1234");
        assert_eq!(result["grant"]["username"], "dev");
        assert_eq!(metadata().unwrap(), json!({"origin":"http://127.0.0.1:1234","grant":grant()}));
        assert!(!format!("{:?}", m.storage()).contains("fixture-token"));
        assert!(!result.to_string().contains("fixture-token"));
        assert!(m.opened_urls().is_empty());
        assert_eq!(m.revealed_views(), ["crew"]);
        assert_eq!(parse(&m.view_messages()[0].1).unwrap(), json!({"version":1,"type":"crew.connection"}));
    }
    #[test]
    fn a_rejected_or_malformed_token_never_becomes_a_connection() {
        let m = mock();
        m.set_secret(SECRET, "fixture-token-host-only");
        let mut f = Crew::default();
        m.on_fetch(|_| response(401, json!({"error":"denied","private":"not-public"})));
        assert!(f.connect().is_err());
        let status = f.connection_status().unwrap();
        assert_eq!(status["connected"], false);
        assert!(!status.to_string().contains("not-public"));
        m.on_fetch(|_| {
            response(200, json!({"native_grant":{"username":"dev","device_id":"d_dev","scopes":["members:message"]}}))
        });
        assert!(f.connect().unwrap_err().to_string().contains("invalid_grant"));
        m.on_fetch(|_| Err(Error::Failed("secret transport detail".into())));
        assert!(!f.connect().unwrap_err().to_string().contains("secret transport detail"));
        assert!(m.storage().is_empty());
        assert!(request("GET", "/api/teams", None).is_err());
    }
    #[test]
    fn route_allowlist_handles_encoded_search_but_not_paths_or_admin() {
        assert_eq!(scope("GET", "/api/crew/dashboard?q=hello%20world%20%C4%B0").unwrap(), "crew:read");
        for p in [
            "/api/%63rew/cm_x",
            "/api/crew/../devices",
            "/api/crew/cm_x/",
            "/api/device/crew",
            "/api/admin/users",
            "/api/me?token=oops",
            "//evil/api/me",
            "/api/crew/cm_x/settings",
        ] {
            assert!(scope("GET", p).is_err(), "{p}");
        }
        assert!(scope("PATCH", "/api/crew/cm_x").is_err());
        for path in [
            "/api/crew/cm_x/settings",
            "/api/crew/cm_x/restart",
            "/api/crew/cm_x/retire",
            "/api/admin/crew/cm_x/pause",
            "/api/%63rew/cm_x/pause",
            "/api/crew/cm_x/%70ause",
            "/api/crew/cm_x%2fpause",
            "/api/crew/../cm_x/pause",
            "/api/crew/cm_x/pause/",
            "/api/crew/cm_x/pause?all=true",
        ] {
            assert!(scope("POST", path).is_err(), "{path}");
        }
    }
    #[test]
    fn member_lifecycle_routes_require_the_exact_control_scope() {
        for action in ["pause", "resume"] {
            let path = format!("/api/crew/cm_x/{action}");
            assert_eq!(scope("POST", &path).unwrap(), "members:control");
            for method in ["GET", "PATCH", "PUT", "DELETE"] {
                assert!(scope(method, &path).is_err(), "{method} {path}");
            }
        }
    }
    #[test]
    fn member_lifecycle_base_grants_and_invalid_routes_never_send() {
        let m = mock();
        connected(&m);
        for action in ["pause", "resume"] {
            let error = request("POST", &format!("/api/crew/cm_x/{action}"), Some(&json!({}))).unwrap_err();
            assert!(matches!(error, Error::Denied(ref scope) if scope == "members:control"));
        }
        assert!(m.requests().is_empty());
        host::storage::set(
            METADATA,
            &json!({"origin":"http://127.0.0.1:1234","grant":{"scopes":["members:control"]}}).to_string(),
        )
        .unwrap();
        for path in [
            "/api/admin/crew/cm_x/pause",
            "/api/crew/cm_x/%70ause",
            "/api/crew/cm_x/../pause",
            "/api/crew/cm_x/settings",
            "/api/crew/cm_x/pause?all=true",
        ] {
            assert!(request("POST", path, Some(&json!({}))).is_err(), "{path}");
        }
        assert!(m.requests().is_empty());
    }
    #[test]
    fn server_change_and_scope_mismatch_do_not_send() {
        let m = mock();
        connected(&m);
        m.set_setting("origin", "\"http://127.0.0.1:4567\"");
        assert!(request("GET", "/api/me", None).is_err());
        m.set_setting("origin", "\"http://127.0.0.1:1234\"");
        host::storage::set(
            METADATA,
            &json!({"origin":"http://127.0.0.1:1234","grant":{"scopes":["crew:read"]}}).to_string(),
        )
        .unwrap();
        assert!(request("POST", "/api/crew/cm_x/message", Some(&json!({"text":"hello","client_id":"a"}))).is_err());
        assert_eq!(m.requests().len(), 0);
    }
    #[test]
    fn destructive_cleanup_wrong_device_and_missing_retry_id_fail_before_send() {
        let m = mock();
        connected(&m);
        assert!(request("POST", "/api/tasks/t_x/cancel", Some(&json!({"cleanup":true}))).is_err());
        assert!(request("POST", "/api/tasks", Some(&json!({"device_id":"other"}))).is_err());
        assert!(request("POST", "/api/crew/cm_x/message", Some(&json!({"text":"hello"}))).is_err());
        assert!(
            request("POST", "/api/crew/cm_x/message", Some(&json!({"text":"a".repeat(16001),"client_id":"same"})))
                .is_err()
        );
        assert_eq!(m.requests().len(), 0);
    }
    #[test]
    fn gitlab_issue_resolution_unwraps_rows_and_is_independent_of_jira_outage() {
        let m = mock();
        connected(&m);
        host::storage::set("selected-team", "ads").unwrap();
        m.on_fetch(|r| {
            if r.url.contains("/jira/") {
                return response(503, json!({"error":"not configured"}));
            }
            response(200, json!([{"issue":{"project_id":42,"iid":7,"title":"Retry delivery"},"task":null}]))
        });
        let list = issue_search("retry delivery").unwrap();
        assert_eq!(list[0]["id"], "gitlab:42:7");
        let resolved = issue_resolve("gitlab:42:7").unwrap();
        assert_eq!(resolved["kind"], "context");
        assert_eq!(resolved["token"], "#42:7");
    }
    #[test]
    fn disconnect_removes_local_authority_without_a_request() {
        let m = mock();
        connected(&m);
        m.on_fetch(|_| Err(Error::Failed("offline".into())));
        let mut f = Crew::default();
        assert_eq!(f.disconnect().unwrap(), json!({"connected":false,"baseUrl":"http://127.0.0.1:1234"}));
        assert!(!host::secret_is_set(SECRET));
        assert!(!m.storage().contains_key(METADATA));
        assert!(m.requests().is_empty());
    }
    #[test]
    fn activity_command_checks_one_canonical_visible_target_before_focusing() {
        let m = mock();
        connected(&m);
        let mut f = Crew::default();
        for args in [
            json!({}),
            json!({"memberId":"cm_a","taskId":"t_a"}),
            json!({"memberId":"../a"}),
            json!({"taskId":"t_a","extra":true}),
        ] {
            assert!(f.run_command("activity.open", &m.invocation(), Some(&args.to_string())).is_err());
        }
        assert!(m.requests().is_empty());
        m.on_fetch(|_| response(403, json!({"error":"denied"})));
        assert!(open_activity(&json!({"memberId":"cm_a"})).is_err());
        m.on_fetch(|_| response(200, json!({"id":"cm_other"})));
        assert!(open_activity(&json!({"memberId":"cm_a"})).is_err());
        assert!(m.view_messages().is_empty());
        assert!(m.revealed_views().is_empty());
        assert!(!m.storage().contains_key(ACTIVITY));
    }
    #[test]
    fn activity_command_persists_only_scoped_reference_and_notifies_existing_view() {
        let m = mock();
        connected(&m);
        m.on_fetch(|r| {
            if r.url.ends_with("/capabilities") {
                return response(200, json!({"version":1,"streams":false}));
            }
            if r.url.ends_with("/api/me") {
                return response(200, json!({"native_grant":grant()}));
            }
            assert_eq!(r.method, "GET");
            assert!(r.url.ends_with("/api/tasks/t_fixture"));
            response(200, json!({"task":{"id":"t_fixture","prompt":"not persisted"}}))
        });
        let result =
            Crew::default().run_command("activity.open", &m.invocation(), Some(r#"{"taskId":"t_fixture"}"#)).unwrap();
        assert_eq!(parse(&result.unwrap()).unwrap()["activityTarget"], json!({"taskId":"t_fixture"}));
        assert_eq!(m.revealed_views(), ["crew"]);
        assert_eq!(
            parse(&m.view_messages()[0].1).unwrap(),
            json!({"version":1,"type":"crew.activity","taskId":"t_fixture"})
        );
        assert_eq!(status().unwrap()["activityTarget"], json!({"taskId":"t_fixture"}));
        assert!(!m.storage()[ACTIVITY].contains("not persisted"));
        assert!(!m.storage()[ACTIVITY].contains("fhu_"));
        assert!(saved_activity("http://127.0.0.1:4567", &json!("dev")).is_none());
        assert!(saved_activity("http://127.0.0.1:1234", &json!("other")).is_none());
    }
    #[test]
    fn accepted_delegation_focuses_member_without_additional_network_request() {
        let m = mock();
        connected(&m);
        m.on_fetch(|r| {
            assert_eq!(r.method, "POST", "acceptance must return without another network request");
            response(200, json!({"ok":true,"item_id":7,"duplicate":false}))
        });
        let mut f = Crew::default();
        let args = r#"{"member_id":"cm_fixture","text":"Review","client_id":"stable-one"}"#;
        assert_eq!(parse(&f.call("delegate", args, &m.invocation()).unwrap()).unwrap()["item_id"], 7);
        assert_eq!(parse(&m.view_messages()[0].1).unwrap()["memberId"], "cm_fixture");
        m.on_fetch(|r| {
            assert_eq!(r.method, "POST");
            response(200, json!({"ok":true,"item_id":7,"duplicate":true}))
        });
        assert_eq!(parse(&f.call("delegate", args, &m.invocation()).unwrap()).unwrap()["item_id"], 7);
        assert_eq!(m.view_messages().len(), 2);
        assert_eq!(m.requests().len(), 2);
    }
    #[test]
    fn mcp_delegation_rejects_malformed_receipt_without_focusing() {
        let m = mock();
        connected(&m);
        m.on_fetch(|_| response(200, json!({"ok":false,"item_id":7,"duplicate":false})));
        let error = Crew::default()
            .call("delegate", r#"{"member_id":"cm_fixture","text":"Review","client_id":"stable-one"}"#, &m.invocation())
            .unwrap_err()
            .to_string();
        assert!(error.contains("invalid_receipt"));
        assert!(error.contains("\"ambiguous\":true"));
        assert!(m.view_messages().is_empty());
        assert!(m.revealed_views().is_empty());
        assert_eq!(m.requests().len(), 1);
    }
    #[test]
    fn failed_delegation_does_not_focus_or_persist_target() {
        let m = mock();
        connected(&m);
        m.on_fetch(|_| response(403, json!({"error":"denied"})));
        assert!(
            Crew::default()
                .call(
                    "delegate",
                    r#"{"member_id":"cm_fixture","text":"Review","client_id":"stable-one"}"#,
                    &m.invocation()
                )
                .is_err()
        );
        assert_eq!(m.requests().len(), 1);
        assert!(m.view_messages().is_empty());
        assert!(!m.storage().contains_key(ACTIVITY));
    }
}
