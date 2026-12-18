use crate::{
    Brief,
    model::{self, Failure, Result, digest},
    read, root, save,
};
use openidea_plugin::{Invocation, host};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const PROVIDER: &str = "coldwave.brief.draft";
const MAX_STATE: usize = 384 * 1024;
const MAX_PROJECT_CATALOG: usize = 96 * 1024;
const MAX_REPOSITORY_CATALOG: usize = 96 * 1024;
const REPOSITORY_PAGE: usize = 20;

#[derive(Deserialize, Serialize)]
struct Receipt {
    id: String,
    fingerprint: String,
}
#[derive(Deserialize, Serialize)]
struct Conversation {
    id: String,
    root: String,
    #[serde(default)]
    locale: String,
    revision: u64,
    title: String,
    original: String,
    context: String,
    entries: Vec<Value>,
    phase: String,
    project: String,
    projects: Vec<Value>,
    #[serde(default)]
    projects_complete: bool,
    preview: Value,
    ticket: Value,
    clarifications: Vec<Value>,
    asked_stages: Vec<String>,
    repositories: Vec<String>,
    #[serde(default)]
    repository_page: usize,
    selected: Vec<String>,
    verified_jira: bool,
    #[serde(default)]
    verified_account: Option<String>,
    next_permission: u32,
    permission: Option<u32>,
    receipts: Vec<Receipt>,
    pending: Option<String>,
    retry: Option<Value>,
    error: Option<Value>,
}

enum Plan {
    Local,
    Projects,
    Preview,
    Refine(String),
    Create,
    Repositories,
    Handoff(&'static str),
    Assign,
    Connect,
}
impl Plan {
    fn name(&self) -> &'static str {
        match self {
            Self::Local => "save",
            Self::Projects => "projects",
            Self::Preview => "preview",
            Self::Refine(_) => "refine",
            Self::Create => "create",
            Self::Repositories => "repositories",
            Self::Handoff(_) => "handoff",
            Self::Assign => "assign",
            Self::Connect => "connect",
        }
    }
    fn retry(&self) -> Option<Value> {
        match self {
            Self::Projects | Self::Preview | Self::Repositories => Some(json!({"action":self.name()})),
            Self::Refine(text) => Some(json!({"action":"refine","text":text})),
            _ => None,
        }
    }
}
fn changed() -> Failure {
    Failure::new("stale_review", "This conversation changed. Reload it before continuing.", false)
}
fn invalid_response() -> Failure {
    Failure::new("invalid_response", "Brief returned an incomplete draft. Your request is preserved; try again.", false)
}
fn invalid_projects_response() -> Failure {
    Failure::new(
        "invalid_response",
        "Brief returned an unreadable project list. Try again or enter a Jira project key.",
        false,
    )
}
fn invalid_repositories_response() -> Failure {
    Failure::new(
        "invalid_response",
        "Brief returned an invalid or oversized repository list. Your ticket is preserved; retry discovery or contact the service owner.",
        false,
    )
}
fn key(root: &str, id: &str) -> String {
    format!("conversation:{}:{id}", digest(root))
}
fn persist(c: &Conversation) -> Result<()> {
    let value = serde_json::to_value(c).map_err(|_| crate::store_error())?;
    if value.to_string().len() > MAX_STATE || c.entries.len() > 512 || c.receipts.len() > 256 {
        return Err(Failure::new("storage", "This conversation is full. Start a new Brief draft to continue.", false));
    }
    save(&key(&c.root, &c.id), &value)
}
fn checked_root(p: &Value, ctx: &Invocation<'_>) -> Result<String> {
    let current = root(ctx)?;
    if p["root"] != current {
        return Err(Failure::new("project_changed", "The active project changed. Reopen this conversation.", false));
    }
    Ok(current)
}
fn load(current: &str, id: &str) -> Result<Conversation> {
    if id.len() != 64 || !id.bytes().all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase()) {
        return Err(Failure::validation());
    }
    let c: Conversation = serde_json::from_value(read(&key(current, id))?).map_err(|_| {
        Failure::new("not_found", "This Brief conversation is unavailable in the current project.", false)
    })?;
    if c.root != current || c.id != id {
        return Err(changed());
    }
    Ok(c)
}
fn user(c: &mut Conversation, text: &str) {
    c.entries.push(json!({"type":"user","text":text,"attachments":[]}));
}
fn reply(c: &mut Conversation, text: &str) {
    c.entries.push(json!({"type":"agent","text":text}));
}
fn question(c: &mut Conversation, title: &str, questions: Vec<Value>) {
    if let Some(id) = c.permission.take()
        && let Some(entry) = c.entries.iter_mut().find(|entry| entry["type"] == "permission" && entry["id"] == id)
    {
        entry["chosen"] = json!("Replaced by the current question");
    }
    let id = c.next_permission;
    c.next_permission += 1;
    c.permission = Some(id);
    c.entries.push(json!({"type":"permission","id":id,"title":title,"options":[],"questions":questions,"chosen":null}));
}
fn resolve_question(c: &mut Conversation, chosen: &str) -> Result<()> {
    let id = c.permission.take().ok_or_else(changed)?;
    let entry = c
        .entries
        .iter_mut()
        .find(|entry| entry["type"] == "permission" && entry["id"] == id && entry["chosen"].is_null())
        .ok_or_else(changed)?;
    entry["chosen"] = json!(chosen);
    Ok(())
}
fn project_question(c: &mut Conversation) {
    let options: Vec<Value> = c.projects.iter().take(20).map(|project| json!({"label":format!("{} · {}",project["key"].as_str().unwrap(),project["name"].as_str().unwrap())})).collect();
    question(
        c,
        "Choose a Jira project",
        vec![
            json!({"answerKey":"project","question":"Choose a Jira project, or type its key to use another project.","options":options,"multiSelect":false}),
        ],
    );
}
fn repository_page(c: &Conversation) -> &[String] {
    let start = c.repository_page.saturating_mul(REPOSITORY_PAGE).min(c.repositories.len());
    &c.repositories[start..(start + REPOSITORY_PAGE).min(c.repositories.len())]
}
fn repository_question(c: &mut Conversation) {
    let options: Vec<_> = repository_page(c).iter().map(|url| json!({"label":url})).collect();
    c.phase = "repositories".into();
    question(
        c,
        "Choose repositories",
        vec![
            json!({"answerKey":"repositories","question":"Choose repositories on this page. Submit to add them to the selection below.","multiSelect":true,"options":options}),
        ],
    );
}
fn answer_map(p: &Value) -> Result<Value> {
    let option = model::field(p, "option", 60000)?;
    let answers: Value = serde_json::from_str(option).map_err(|_| Failure::validation())?;
    if !answers.is_object() {
        return Err(Failure::validation());
    }
    Ok(answers)
}
fn answers(answers: &Value, name: &str, max: usize, length: usize) -> Result<Vec<String>> {
    let items = answers[name]
        .as_array()
        .filter(|items| !items.is_empty() && items.len() <= max)
        .ok_or_else(Failure::validation)?;
    items
        .iter()
        .map(|item| {
            item.as_str()
                .filter(|text| !text.trim().is_empty() && text.len() <= length)
                .map(|text| text.trim().to_owned())
                .ok_or_else(Failure::validation)
        })
        .collect()
}
fn project_from(c: &Conversation, answer: &str) -> Result<String> {
    let selected = c
        .projects
        .iter()
        .find(|project| {
            answer == project["key"].as_str().unwrap()
                || answer == format!("{} · {}", project["key"].as_str().unwrap(), project["name"].as_str().unwrap())
        })
        .and_then(|project| project["key"].as_str())
        .unwrap_or(answer)
        .trim()
        .to_uppercase();
    model::key(&selected, false)?;
    Ok(selected)
}
fn choose_project(c: &mut Conversation, answer: &str) -> Result<Plan> {
    let selected = project_from(c, answer)?;
    resolve_question(c, &selected)?;
    if c.project != selected {
        c.clarifications.clear();
        c.asked_stages.clear();
    }
    c.project = selected;
    c.phase = "drafting".into();
    Ok(Plan::Preview)
}
fn clarify(c: &mut Conversation, values: Vec<String>) -> Result<Plan> {
    let questions = c.preview["questions"].as_array().ok_or_else(changed)?;
    if values.len() != questions.len() || values.iter().any(|answer| answer.is_empty() || answer.len() > 500) {
        return Err(Failure::validation());
    }
    let stage = model::field(&c.preview, "stage", 30)?.to_owned();
    let additions: Vec<_> = questions
        .iter()
        .zip(&values)
        .map(|(q, answer)| json!({"question":q["question"],"answer":answer,"stage":stage}))
        .collect();
    c.clarifications.retain(|entry| entry["stage"] != stage);
    c.clarifications.extend(additions);
    if c.clarifications.len() > 12 {
        return Err(Failure::validation());
    }
    if !c.asked_stages.contains(&stage) {
        c.asked_stages.push(stage);
    }
    resolve_question(c, &values.join("; "))?;
    c.phase = "drafting".into();
    Ok(Plan::Preview)
}
fn plan_send(c: &mut Conversation, p: &Value) -> Result<Plan> {
    let text = model::field(p, "text", 60000)?.trim();
    let plan = match c.phase.as_str() {
        "idea" => {
            c.context = text.to_owned();
            c.original = text.to_owned();
            c.title = text.chars().take(72).collect();
            c.phase = "project".into();
            Plan::Projects
        }
        "project" => choose_project(c, text)?,
        "questions" => {
            let count = c.preview["questions"].as_array().ok_or_else(changed)?.len();
            if count != 1 {
                return Err(Failure::new(
                    "validation",
                    "Answer the questions above so each detail reaches the right field.",
                    false,
                ));
            }
            clarify(c, vec![text.to_owned()])?
        }
        "review" if text.len() <= 40000 => Plan::Refine(text.to_owned()),
        "drafting" => {
            if c.context.len() + text.len() + 2 > 60000 {
                return Err(Failure::validation());
            }
            c.context.push_str("\n\n");
            c.context.push_str(text);
            Plan::Preview
        }
        _ => return Err(Failure::new("validation", "Use the reviewed ticket actions below to continue.", false)),
    };
    user(c, text);
    Ok(plan)
}
fn plan_respond(c: &mut Conversation, p: &Value) -> Result<Plan> {
    if c.permission.map(u64::from) != p["permission"].as_u64() {
        return Err(changed());
    }
    let input = answer_map(p)?;
    match c.phase.as_str() {
        "project" => choose_project(c, &answers(&input, "project", 1, 400)?[0]),
        "questions" => {
            let count = c.preview["questions"].as_array().ok_or_else(changed)?.len();
            if input.as_object().unwrap().len() != count {
                return Err(Failure::validation());
            }
            let values = (0..count)
                .map(|i| Ok(answers(&input, &format!("q{i}"), 1, 500)?[0].clone()))
                .collect::<Result<Vec<_>>>()?;
            clarify(c, values)
        }
        "repositories" => {
            let selected = answers(&input, "repositories", REPOSITORY_PAGE, 2048)?;
            if selected.iter().any(|repository| !repository_page(c).contains(repository)) {
                return Err(Failure::validation());
            }
            let mut combined = c.selected.clone();
            for repository in &selected {
                if !combined.contains(repository) {
                    combined.push(repository.clone());
                }
            }
            if combined.len() > 50 {
                return Err(Failure::new(
                    "validation",
                    "Select at most 50 repositories for one handoff. Choose Change repositories to start a new selection.",
                    false,
                ));
            }
            resolve_question(c, &selected.join("; "))?;
            c.selected = combined;
            c.phase = "ticket".into();
            reply(
                c,
                "Repositories selected. Review them below, then choose Plan implementation or Start implementation.",
            );
            Ok(Plan::Local)
        }
        _ => Err(changed()),
    }
}
fn update_draft(c: &mut Conversation, values: &Value) -> Result<()> {
    let Some(values) = values.as_object() else { return Err(Failure::validation()) };
    if values.keys().any(|key| {
        !matches!(
            key.as_str(),
            "title" | "description" | "priority" | "projectKey" | "issueType" | "requiredFields" | "account"
        )
    }) {
        return Err(Failure::validation());
    }
    for (name, expected) in [("projectKey", &c.preview["projectKey"]), ("issueType", &c.preview["issueType"]["name"])] {
        if values.get(name).is_some_and(|value| value != expected) {
            return Err(Failure::validation());
        }
    }
    if let Some(value) = values.get("requiredFields")
        && (c.preview["draft"].get("requiredFields").is_none() || value != &json!(required_fields(c)))
    {
        return Err(Failure::validation());
    }
    if let Some(value) = values.get("account")
        && account(c).is_none_or(|expected| value.as_str() != Some(expected))
    {
        return Err(Failure::validation());
    }
    for (name, limit) in [("title", 300), ("description", 100000)] {
        if let Some(value) = values.get(name) {
            let text = value
                .as_str()
                .filter(|text| !text.trim().is_empty() && text.len() <= limit)
                .ok_or_else(Failure::validation)?;
            c.preview["draft"][name] = json!(text);
        }
    }
    if let Some(value) = values.get("priority") {
        if !matches!(value.as_str(), Some("Low" | "Medium" | "High" | "Critical")) {
            return Err(Failure::validation());
        }
        c.preview["draft"]["priority"] = value.clone();
    }
    Ok(())
}
fn retry(c: &Conversation) -> Result<Plan> {
    let value = c.retry.as_ref().ok_or_else(changed)?;
    if c.error.as_ref().is_some_and(|error| error["uncertain"] == true) {
        return Err(Failure::new("uncertain_write", "Check Brief before retrying this uncertain write.", true));
    }
    match value["action"].as_str() {
        Some("projects") if c.phase == "project" => Ok(Plan::Projects),
        Some("preview") if matches!(c.phase.as_str(), "drafting" | "questions") => Ok(Plan::Preview),
        Some("refine") if c.phase == "review" => Ok(Plan::Refine(model::field(value, "text", 40000)?.into())),
        Some("repositories") if matches!(c.phase.as_str(), "ticket" | "repositories") => Ok(Plan::Repositories),
        _ => Err(changed()),
    }
}
fn plan_review(c: &mut Conversation, p: &Value) -> Result<Plan> {
    let review = &p["review"];
    let current = review_card(c);
    if current.is_null() || review["cardId"] != current["id"] || review["revision"].as_u64() != Some(c.revision) {
        return Err(changed());
    }
    if c.phase == "review" {
        update_draft(c, &review["values"])?;
    } else if !review["values"].as_object().is_some_and(|values| {
        values.is_empty()
            || values.iter().all(|(key, value)| {
                current["fields"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|field| field["id"] == key.as_str() && field["value"] == *value)
            })
    }) {
        return Err(Failure::validation());
    }
    if review["action"].is_null() {
        return Ok(Plan::Local);
    }
    let action = model::field(review, "action", 100)?;
    if p["confirmed"] != true
        || !current["actions"].as_array().unwrap().iter().any(|item| item["id"] == action && item["disabled"] != true)
    {
        return Err(Failure::validation());
    }
    match action {
        "create" if c.phase == "review" => Ok(Plan::Create),
        "assign" if c.phase == "ticket" => Ok(Plan::Assign),
        "repositories" if matches!(c.phase.as_str(), "ticket" | "repositories") => Ok(Plan::Repositories),
        "plan" if c.phase == "ticket" && !c.selected.is_empty() && c.verified_jira => Ok(Plan::Handoff("Plan")),
        "start" if c.phase == "ticket" && !c.selected.is_empty() && c.verified_jira => Ok(Plan::Handoff("Start")),
        "previous_repositories" | "next_repositories" => {
            if action == "previous_repositories" {
                c.repository_page = c.repository_page.checked_sub(1).ok_or_else(changed)?;
            } else {
                c.repository_page += 1;
            }
            repository_question(c);
            Ok(Plan::Local)
        }
        "finish_repositories" => {
            resolve_question(c, "Kept the reviewed repository selection")?;
            c.phase = "ticket".into();
            Ok(Plan::Local)
        }
        "change_project" => {
            if c.permission.is_some() {
                resolve_question(c, "Replaced by the current question")?;
            }
            c.phase = "project".into();
            Ok(Plan::Projects)
        }
        "retry" => retry(c),
        "connect" => Ok(Plan::Connect),
        _ => Err(Failure::validation()),
    }
}
fn sanitized_preview(value: Value, project: &str, refined: bool) -> Result<Value> {
    if value["projectKey"] != project {
        return Err(invalid_response());
    }
    if value["kind"] == "questions" && !refined {
        let questions = value["questions"]
            .as_array()
            .filter(|items| !items.is_empty() && items.len() <= 6)
            .ok_or_else(invalid_response)?;
        if !matches!(value["stage"].as_str(), Some("source" | "codebase")) {
            return Err(invalid_response());
        }
        let mut clean = Vec::new();
        for q in questions {
            let mut item = json!({"question":q["question"],"options":[]});
            model::field(q, "question", 300).map_err(|_| invalid_response())?;
            if let Some(options) = q.get("options") {
                for option in options.as_array().filter(|items| items.len() <= 12).ok_or_else(invalid_response)? {
                    model::field(option, "label", 500).map_err(|_| invalid_response())?;
                    item["options"].as_array_mut().unwrap().push(json!({"label":option["label"]}));
                }
            }
            clean.push(item);
        }
        return Ok(json!({"kind":"questions","projectKey":project,"stage":value["stage"],"questions":clean}));
    }
    if !refined && value["kind"] != "draft" {
        return Err(invalid_response());
    }
    for (object, name, max) in [
        (&value["issueType"], "id", 100),
        (&value["issueType"], "name", 100),
        (&value["draft"], "title", 300),
        (&value["draft"], "description", 100000),
    ] {
        model::field(object, name, max).map_err(|_| invalid_response())?;
    }
    let mut draft = json!({"title":value["draft"]["title"],"description":value["draft"]["description"]});
    if let Some(priority) = value["draft"]["priority"].as_str() {
        if !matches!(priority, "Low" | "Medium" | "High" | "Critical") {
            return Err(invalid_response());
        }
        draft["priority"] = json!(priority);
    }
    if let Some(fields) = value["draft"].get("requiredFields") {
        if !fields.is_object() || fields.to_string().len() > 20000 {
            return Err(invalid_response());
        }
        draft["requiredFields"] = fields.clone();
    }
    Ok(
        json!({"kind":"draft","projectKey":project,"issueType":{"id":value["issueType"]["id"],"name":value["issueType"]["name"]},"draft":draft,"reply":value["reply"].as_str().filter(|text| text.len() <= 60000)}),
    )
}
fn set_preview(c: &mut Conversation, value: Value, refined: bool) -> Result<()> {
    c.preview = sanitized_preview(value, &c.project, refined)?;
    if c.preview["kind"] == "questions" {
        c.phase = "questions".into();
        reply(c, "A few details will make the ticket clearer.");
        let questions = c.preview["questions"].as_array().unwrap().iter().enumerate().map(|(i, question)| json!({"answerKey":format!("q{i}"),"question":question["question"],"options":question["options"].as_array().cloned().unwrap_or_default(),"multiSelect":false})).collect();
        question(c, "Clarify the ticket", questions);
    } else {
        c.phase = "review".into();
        let text = c.preview["reply"].as_str().filter(|text| !text.trim().is_empty()).unwrap_or(if refined { "I updated the draft. Review the changes below; nothing has been created." } else { "Here is the ticket draft. Review or edit it below, or tell me what to change. Nothing has been created." }).to_owned();
        reply(c, &text);
    }
    Ok(())
}
fn assignment_draft(c: &Conversation) -> Result<Value> {
    let issue = model::field(&c.ticket, "key", 100)?;
    model::key(issue, true)?;
    let link = model::field(&c.ticket, "url", 2048)?;
    let url = url::Url::parse(link).map_err(|_| Failure::validation())?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return Err(Failure::validation());
    }
    let title = model::field(&c.preview["draft"], "title", 300)?;
    let description = model::field(&c.preview["draft"], "description", 100000)?;
    let mut text =
        format!("Work on {issue}: {title}\n\nTicket: {link}\n\nDescription and acceptance criteria:\n{description}");
    if !c.selected.is_empty() {
        text.push_str("\n\nReviewed repository candidates:\n");
        text.push_str(&c.selected.join("\n"));
    }
    if text.encode_utf16().count() > 65536 {
        return Err(Failure::new(
            "draft_too_large",
            "This ticket is too large for an agent draft. Open the ticket and choose a smaller scope; the full ticket is preserved.",
            false,
        ));
    }
    Ok(json!({"text":text,"freshDraft":true,"root":c.root}))
}
fn remember_identity(c: &mut Conversation, identity: &Value) -> Result<()> {
    let name = model::field(identity, "name", 300)?;
    let email = model::field(identity, "email", 320)?;
    if name.chars().chain(email.chars()).any(char::is_control) {
        return Err(invalid_response());
    }
    c.verified_account = Some(format!("{name} ({email})"));
    c.verified_jira = identity["jiraLinked"] == true;
    Ok(())
}
fn check_identity(c: &mut Conversation, ctx: &Invocation<'_>) -> Result<()> {
    c.verified_jira = false;
    c.verified_account = None;
    let identity = Brief.rpc("authCheck", &json!({}), ctx)?;
    remember_identity(c, &identity)
}
fn account(c: &Conversation) -> Option<&str> {
    c.verified_account.as_deref().filter(|_| !c.error.as_ref().is_some_and(|error| error["code"] == "authentication"))
}
fn execute(c: &mut Conversation, plan: &Plan, ctx: &Invocation<'_>) -> Result<()> {
    match plan {
        Plan::Local => {}
        Plan::Assign => {
            let draft = assignment_draft(c)?;
            host::execute_command("agents.newTaskWithContext", Some(&draft.to_string())).map_err(|_| {
                Failure::new(
                    "agent_draft",
                    "Could not open the agent draft. Your ticket is preserved; try again.",
                    false,
                )
            })?;
            reply(
                c,
                "Review the new agent draft, choose the agent, project and environment, then select Send. No agent has started.",
            );
        }
        Plan::Connect => {
            let identity = Brief.rpc("connect", &json!({}), ctx)?;
            remember_identity(c, &identity)?;
            reply(
                c,
                "Your Brief account is connected. Review the draft before creating a ticket or handing it to an agent.",
            );
        }
        Plan::Projects => {
            let value = Brief.rpc("projects", &json!({}), ctx)?;
            let projects = value["projects"].as_array().ok_or_else(invalid_projects_response)?;
            let mut selected = Vec::new();
            let mut bytes = 0;
            for project in projects {
                let key = model::field(project, "key", 100).map_err(|_| invalid_projects_response())?;
                model::key(key, false).map_err(|_| invalid_projects_response())?;
                let name = model::field(project, "name", 200).map_err(|_| invalid_projects_response())?;
                let item = json!({"key":key,"name":name});
                let size = item.to_string().len();
                if bytes + size <= MAX_PROJECT_CATALOG && selected.len() < 2048 {
                    bytes += size;
                    selected.push(item);
                }
            }
            c.projects_complete = !projects.is_empty() && selected.len() == projects.len();
            c.projects = selected;
            project_question(c);
        }
        Plan::Preview => {
            let mut params =
                json!({"projectKey":c.project,"context":c.context,"language":"thread","questioning":"curious"});
            if !c.clarifications.is_empty() {
                params["clarifications"] = json!(c.clarifications);
            }
            if !c.asked_stages.is_empty() {
                params["askedStages"] = json!(c.asked_stages);
            }
            let value = Brief.rpc("preview", &params, ctx)?;
            set_preview(c, value, false)?;
        }
        Plan::Refine(text) => {
            let params = json!({"projectKey":c.project,"summary":excerpt(&c.context,40000),"issueType":c.preview["issueType"],"draft":c.preview["draft"],"comment":text,"history":[],"language":"thread"});
            let value = Brief.rpc("refine", &params, ctx)?;
            set_preview(c, value, true)?;
        }
        Plan::Create => {
            let mut ticket = c.preview["draft"].clone();
            ticket["projectKey"] = json!(c.project);
            ticket["issueType"] = c.preview["issueType"].clone();
            let created = Brief.rpc("create", &json!({"confirmed":true,"ticket":ticket}), ctx)?;
            c.ticket = json!({"key":created["key"],"url":created["url"]});
            c.phase = "ticket".into();
            reply(
                c,
                &format!(
                    "{} {}.\n\n{}\n\n{}",
                    if c.locale.starts_with("zh") { "已创建" } else { "Created" },
                    c.ticket["key"].as_str().unwrap(),
                    c.ticket["url"].as_str().unwrap(),
                    if c.locale.starts_with("zh") {
                        "请检查代码仓库，然后单独选择规划或开始实现。"
                    } else {
                        "You can review the repositories and choose Plan or Start separately."
                    }
                ),
            );
        }
        Plan::Repositories => {
            check_identity(c, ctx)?;
            if !c.verified_jira {
                return Err(Failure::new(
                    "authentication",
                    "Connect a Jira-linked Brief account before handing this ticket to an agent.",
                    false,
                ));
            }
            c.verified_jira = true;
            let result = Brief.rpc("agentRepos", &json!({"issueKey":c.ticket["key"]}), ctx)?;
            let repositories = result["repositories"]
                .as_array()
                .filter(|items| items.len() <= 2048)
                .ok_or_else(invalid_repositories_response)?;
            let mut choices = Vec::new();
            let mut bytes = 0;
            for repository in repositories {
                let url = repository
                    .as_str()
                    .filter(|url| {
                        url.starts_with("https://") && url.len() <= 2048 && !url.chars().any(char::is_whitespace)
                    })
                    .ok_or_else(invalid_repositories_response)?;
                if !choices.iter().any(|choice| choice == url) {
                    bytes += url.len();
                    if bytes > MAX_REPOSITORY_CATALOG {
                        return Err(invalid_repositories_response());
                    }
                    choices.push(url.to_owned());
                }
            }
            c.repositories = choices;
            c.repository_page = 0;
            c.selected.clear();
            if c.repositories.is_empty() {
                if c.permission.is_some() {
                    resolve_question(c, "No repositories available")?;
                }
                c.phase = "ticket".into();
                reply(c, "No repositories are available for this ticket yet.");
            } else {
                repository_question(c);
            }
        }
        Plan::Handoff(action) => {
            // The account check is fresh for the write; a previous successful check is not authority.
            check_identity(c, ctx)?;
            if !c.verified_jira {
                return Err(Failure::new(
                    "authentication",
                    "Connect a Jira-linked Brief account before handing this ticket to an agent.",
                    false,
                ));
            }
            c.verified_jira = true;
            let result = Brief.rpc(
                "handoff",
                &json!({"confirmed":true,"issueKey":c.ticket["key"],"action":action,"repositories":c.selected}),
                ctx,
            )?;
            c.phase = "done".into();
            reply(
                c,
                &format!(
                    "{} {}{}",
                    c.ticket["key"].as_str().unwrap(),
                    if c.locale.starts_with("zh") {
                        if *action == "Plan" { "的规划请求已接受。" } else { "的实现请求已接受。" }
                    } else if *action == "Plan" {
                        "plan handoff accepted."
                    } else {
                        "implementation handoff accepted."
                    },
                    result["url"]
                        .as_str()
                        .filter(|url| url.starts_with("https://") && !url.chars().any(char::is_whitespace))
                        .map(|url| format!("\n\n{url}"))
                        .unwrap_or_default()
                ),
            );
        }
    }
    Ok(())
}
fn finish(c: &mut Conversation, plan: Plan, ctx: &Invocation<'_>) -> Result<()> {
    if matches!(plan, Plan::Connect) {
        c.pending = Some("connect".into());
        persist(c)?;
        match execute(c, &plan, ctx) {
            Ok(()) => c.error = None,
            Err(error) => {
                c.error = Some(json!(error));
                c.entries.push(json!({"type":"error","message":error.message}));
            }
        }
        c.pending = None;
        return persist(c);
    }
    if !matches!(plan, Plan::Local) {
        c.error = None;
        c.pending = Some(plan.name().into());
        c.retry = plan.retry();
        persist(c)?;
        if let Err(mut error) = execute(c, &plan, ctx) {
            if matches!(plan, Plan::Preview)
                && error.code == "service"
                && c.projects_complete
                && !c.projects.iter().any(|project| project["key"] == c.project)
            {
                error = Failure::new(
                    "unknown_project",
                    "This Jira project is not in the available project list. Choose Change Jira project, or check the project key and your access.",
                    false,
                );
            }
            c.error = Some(json!(error));
            c.entries.push(json!({"type":"error","message":error.message}));
            if c.phase == "project" && c.permission.is_none() {
                project_question(c);
            }
        } else {
            c.retry = None;
        }
        c.pending = None;
    }
    persist(c)
}
fn required_fields(c: &Conversation) -> String {
    serde_json::to_string_pretty(&c.preview["draft"]["requiredFields"]).unwrap_or_default()
}
fn field(id: &str, label: &str, kind: &str, value: Value, read_only: bool) -> Value {
    json!({"id":id,"label":label,"kind":kind,"value":value,"readOnly":read_only})
}
fn action(id: &str, label: &str, primary: bool, disabled: bool) -> Value {
    json!({"id":id,"label":label,"primary":primary,"disabled":disabled})
}
fn effective_error(c: &Conversation) -> Option<String> {
    c.error.as_ref().and_then(|error| error["message"].as_str()).map(str::to_owned).or_else(|| {
        c.pending.as_ref().map(|pending| {
            if matches!(pending.as_str(), "create" | "handoff") {
                "The previous write did not finish locally. Check Brief before doing anything else.".into()
            } else {
                "The previous request did not finish. Your draft is preserved; retry when ready.".into()
            }
        })
    })
}
fn uncertain(c: &Conversation) -> bool {
    c.error.as_ref().is_some_and(|error| error["uncertain"] == true)
        || c.pending.as_deref().is_some_and(|pending| matches!(pending, "create" | "handoff"))
}
fn review_card(c: &Conversation) -> Value {
    // Rendering and local edits must never prompt or block on the keychain.
    // This is only a saved presentation hint; each explicit service action authenticates anew.
    if !matches!(c.phase.as_str(), "review" | "ticket" | "repositories") && effective_error(c).is_none() {
        return Value::Null;
    }
    let mut fields = Vec::new();
    let mut actions = Vec::new();
    let has_account = account(c).is_some();
    let blocked = uncertain(c);
    let (id, title, status) = match c.phase.as_str() {
        "review" => {
            fields.push(field("projectKey", "Project", "text", c.preview["projectKey"].clone(), true));
            fields.push(field("issueType", "Issue type", "text", c.preview["issueType"]["name"].clone(), true));
            fields.push(field("title", "Title", "text", c.preview["draft"]["title"].clone(), false));
            fields.push(field(
                "description",
                "Description and acceptance criteria",
                "multiline",
                c.preview["draft"]["description"].clone(),
                false,
            ));
            let mut priority = field(
                "priority",
                "Priority",
                "select",
                c.preview["draft"]["priority"].as_str().map_or(json!("Medium"), |value| json!(value)),
                false,
            );
            priority["options"] = json!([{"value":"Low","label":"Low"},{"value":"Medium","label":"Medium"},{"value":"High","label":"High"},{"value":"Critical","label":"Critical"}]);
            fields.push(priority);
            if c.preview["draft"].get("requiredFields").is_some() {
                fields.push(field(
                    "requiredFields",
                    "Additional Jira fields",
                    "multiline",
                    json!(required_fields(c)),
                    true,
                ));
            }
            actions.push(action("create", "Create ticket", true, !has_account || blocked));
            ("draft", "Ticket draft", "Not created")
        }
        "ticket" | "repositories" => {
            fields.push(field("issueKey", "Ticket", "text", c.ticket["key"].clone(), true));
            actions.push(action("assign", "Assign to agent", true, blocked || c.phase != "ticket"));
            if !c.selected.is_empty() {
                fields.push(field("repositories", "Repositories", "multiline", json!(c.selected.join("\n")), true));
                let unavailable = !has_account || !c.verified_jira || blocked || c.phase != "ticket";
                actions.push(action("plan", "Plan implementation", false, unavailable));
                actions.push(action("start", "Start implementation", false, unavailable));
            }
            actions.push(action(
                "repositories",
                if c.repositories.is_empty() { "Choose repositories" } else { "Change repositories" },
                c.selected.is_empty(),
                !has_account || blocked,
            ));
            if c.repositories.len() > REPOSITORY_PAGE && effective_error(c).is_none() {
                fields.push(field(
                    "repositoryPage",
                    "Repository page",
                    "text",
                    json!(format!("{} / {}", c.repository_page + 1, c.repositories.len().div_ceil(REPOSITORY_PAGE))),
                    true,
                ));
                actions.push(action(
                    "previous_repositories",
                    "Previous repositories",
                    false,
                    blocked || c.repository_page == 0,
                ));
                actions.push(action(
                    "next_repositories",
                    "More repositories",
                    false,
                    blocked || (c.repository_page + 1) * REPOSITORY_PAGE >= c.repositories.len(),
                ));
            }
            if c.phase == "repositories" && !c.selected.is_empty() {
                actions.push(action("finish_repositories", "Use selected repositories", false, blocked));
            }
            ("continue", "Continue from this ticket", "Ticket created")
        }
        _ if effective_error(c).is_some() => ("recovery", "Continue your draft", "Request preserved"),
        _ => return Value::Null,
    };
    if let Some(account) = account(c) {
        fields.push(field("account", "Last verified account", "text", json!(account), true));
    }
    if effective_error(c).is_some() && !blocked {
        if retry(c).is_ok() && !c.error.as_ref().is_some_and(|error| error["code"] == "unknown_project") {
            actions.push(action("retry", "Retry", false, false));
        }
        if !c.project.is_empty() && matches!(c.phase.as_str(), "drafting" | "questions") {
            actions.push(action("change_project", "Change Jira project", false, false));
        }
    }
    if !blocked {
        let label = if !has_account || !c.verified_jira { "Check connection" } else { "Refresh connection" };
        actions.push(action("connect", label, false, false));
    }
    let status = if blocked { "Outcome unknown — check Brief" } else { status };
    json!({"id":id,"revision":c.revision,"title":title,"status":status,"fields":fields,"actions":actions,"error":effective_error(c)})
}
fn snapshot(c: &Conversation) -> Value {
    let error = effective_error(c);
    // Keep the original event history on disk; only the current failure is actionable.
    let current_error = c.error.as_ref().and_then(|value| value["message"].as_str()).and_then(|message| {
        c.entries.iter().rposition(|entry| entry["type"] == "error" && entry["message"] == message)
    });
    let entries: Vec<_> = c
        .entries
        .iter()
        .enumerate()
        .filter(|(index, entry)| entry["type"] != "error" || Some(*index) == current_error)
        .map(|(_, entry)| entry)
        .collect();
    let waiting_for_server = c.error.as_ref().is_some_and(|error| error["code"] == "not_connected")
        && matches!(c.phase.as_str(), "review" | "ticket" | "repositories")
        && !uncertain(c);
    let status = if error.is_some() && !waiting_for_server {
        "failed"
    } else if c.phase == "done" {
        "completed"
    } else if c.permission.is_some() || c.phase == "review" || c.phase == "ticket" {
        "waiting"
    } else {
        "idle"
    };
    let mut value = json!({"version":1,"id":c.id,"revision":c.revision,"title":c.title,"status":status,"entries":entries,"canSend":matches!(c.phase.as_str(),"idea"|"project"|"questions"|"review"|"drafting") && !uncertain(c)});
    let review = review_card(c);
    if !review.is_null() {
        value["review"] = review;
    }
    if let Some(error) = error {
        value["error"] = json!(error);
    }
    if c.phase == "repositories"
        && let Some(permission) = c.permission
    {
        value["questionPolicy"] = json!({permission.to_string():{"custom":[false],"dismiss":false}});
    }
    localize(&mut value, &c.locale);
    value
}
pub fn start(p: &Value, ctx: &Invocation<'_>) -> Result<Value> {
    let current = checked_root(p, ctx)?;
    if p["id"] != "brief" {
        return Err(Failure::validation());
    }
    let text = model::field(p, "text", 60000)?.to_owned();
    let request_id = model::field(p, "requestId", 200)?;
    let id = digest(request_id);
    if !read(&key(&current, &id))?.is_null() {
        let previous = load(&current, &id)?;
        if previous.original != text {
            return Err(changed());
        }
    } else {
        let context = text.trim().strip_prefix("@Brief").unwrap_or(text.trim()).trim().to_owned();
        if context.is_empty() {
            return Err(Failure::validation());
        }
        let mut c = Conversation {
            id: id.clone(),
            root: current.clone(),
            locale: p["locale"].as_str().map_or_else(host::locale, str::to_owned),
            revision: 1,
            title: context.chars().take(72).collect(),
            original: text.clone(),
            context,
            entries: Vec::new(),
            phase: "project".into(),
            project: String::new(),
            projects: Vec::new(),
            projects_complete: false,
            preview: Value::Null,
            ticket: Value::Null,
            clarifications: Vec::new(),
            asked_stages: Vec::new(),
            repositories: Vec::new(),
            repository_page: 0,
            selected: Vec::new(),
            verified_jira: false,
            verified_account: None,
            next_permission: 1,
            permission: None,
            receipts: Vec::new(),
            pending: None,
            retry: None,
            error: None,
        };
        user(&mut c, &text);
        reply(
            &mut c,
            "I’ll turn this into a ticket draft. First, choose the Jira project; nothing will be created until you review it.",
        );
        persist(&c)?;
        save(&format!("conversation-latest:{}", digest(&current)), &json!(id))?;
        finish(&mut c, Plan::Projects, ctx)?;
    }
    Ok(json!({"accepted":true,"conversation":{"providerId":PROVIDER,"kind":"task","id":id,"root":current}}))
}
pub fn command(p: &Value, ctx: &Invocation<'_>) -> Result<Value> {
    let current = checked_root(p, ctx)?;
    let id = model::field(p, "conversationId", 64)?;
    let mut c = load(&current, id)?;
    if let Some(locale) = p["locale"].as_str() {
        c.locale = locale.to_owned();
    }
    let operation = model::field(p, "operation", 30)?;
    if matches!(operation, "open" | "reload") {
        return Ok(snapshot(&c));
    }
    let request_id = model::field(p, "requestId", 200)?;
    let fingerprint = digest(&p.to_string());
    if let Some(receipt) = c.receipts.iter().find(|receipt| receipt.id == request_id) {
        if receipt.fingerprint != fingerprint {
            return Err(changed());
        }
        return Ok(snapshot(&c));
    }
    if p["baseRevision"].as_u64() != Some(c.revision) {
        return Err(changed());
    }
    if uncertain(&c) {
        return Err(Failure::new("uncertain_write", "Check Brief before retrying this uncertain write.", true));
    }
    let plan = match operation {
        "send" => plan_send(&mut c, p)?,
        "respond" => plan_respond(&mut c, p)?,
        "review" => plan_review(&mut c, p)?,
        _ => return Err(Failure::validation()),
    };
    if c.receipts.len() >= 256 || c.revision >= u64::from(u32::MAX) {
        return Err(Failure::validation());
    }
    c.receipts.push(Receipt { id: request_id.to_owned(), fingerprint });
    c.revision += 1;
    finish(&mut c, plan, ctx)?;
    Ok(snapshot(&c))
}

fn excerpt(text: &str, limit: usize) -> &str {
    let mut end = text.len().min(limit);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}
pub fn open(ctx: &Invocation<'_>, p: &Value) -> Result<Value> {
    let current = root(ctx)?;
    let latest = read(&format!("conversation-latest:{}", digest(&current)))?;
    let id = if let Some(id) = latest.as_str() {
        load(&current, id)?;
        id.to_owned()
    } else {
        let id = digest("brief-welcome");
        let legacy = read(&format!("state:{}", digest(&current)))?;
        let seed = read(&format!("seed:{}", digest(&current)))?;
        let context = legacy["idea"].as_str().or_else(|| seed["text"].as_str()).unwrap_or("");
        let mut c = Conversation {
            id: id.clone(),
            root: current.clone(),
            locale: p["locale"].as_str().map_or_else(host::locale, str::to_owned),
            revision: 1,
            title: "Brief".into(),
            original: context.into(),
            context: context.into(),
            entries: Vec::new(),
            phase: "idea".into(),
            project: legacy["project"].as_str().unwrap_or("").into(),
            projects: Vec::new(),
            projects_complete: false,
            preview: Value::Null,
            ticket: Value::Null,
            clarifications: Vec::new(),
            asked_stages: Vec::new(),
            repositories: Vec::new(),
            repository_page: 0,
            selected: Vec::new(),
            verified_jira: false,
            verified_account: None,
            next_permission: 1,
            permission: None,
            receipts: Vec::new(),
            pending: None,
            retry: None,
            error: None,
        };
        if !context.is_empty() {
            user(&mut c, context);
        }
        if model::key(&c.project, false).is_ok()
            && !legacy["preview"].is_null()
            && let Ok(preview) = sanitized_preview(legacy["preview"].clone(), &c.project, false)
        {
            set_preview(&mut c, preview, false)?;
        }
        if !context.is_empty() && c.phase == "idea" {
            c.phase = "project".into();
            project_question(&mut c);
        }
        if let Some(ticket) = legacy["ticket"]["key"].as_str().filter(|key| model::key(key, true).is_ok()) {
            c.ticket = json!({"key":ticket,"url":legacy["ticket"]["url"]});
            c.phase = "ticket".into();
            c.permission = None;
        }
        let ledger = read(&format!("writes:{}", digest(&current)))?;
        if ledger.as_object().is_some_and(|items| items.values().any(|entry| entry["status"] == "pending")) {
            c.error = Some(
                json!({"code":"uncertain_write","message":"Check Brief before retrying this uncertain write.","uncertain":true}),
            );
        }
        reply(
            &mut c,
            if context.is_empty() {
                "Describe the ticket you want to prepare. We’ll review the draft here before creating anything."
            } else {
                "Your previous Brief draft is preserved here. Review it below or tell me what to change."
            },
        );
        if !matches!(crate::client::server(), Ok(Some(_))) {
            reply(&mut c, crate::client::NOT_CONNECTED);
        }
        persist(&c)?;
        save(&format!("conversation-latest:{}", digest(&current)), &json!(id))?;
        id
    };
    let target = json!({"providerId":PROVIDER,"kind":"task","id":id,"root":current});
    host::execute_command("agents.openConversation", Some(&target.to_string()))
        .map_err(|_| Failure::new("conversation", "Could not open this conversation. Try again.", false))?;
    Ok(json!({"opened":true,"conversation":target}))
}

fn localize(value: &mut Value, locale: &str) {
    if !locale.starts_with("zh") {
        return;
    }
    match value {
        Value::String(text) => *text = chinese(text).to_owned(),
        Value::Array(items) => {
            for item in items {
                localize(item, locale);
            }
        }
        Value::Object(object) => {
            if object.get("type").is_some_and(|kind| kind == "user") {
                return;
            }
            for (key, item) in object.iter_mut() {
                if !matches!(key.as_str(), "value" | "id" | "code" | "root" | "chosen" | "answerKey" | "conversationId")
                {
                    localize(item, locale);
                }
            }
        }
        _ => {}
    }
}
fn chinese(text: &str) -> &str {
    match text {
        "Additional Jira fields" => "其他 Jira 字段",
        "Last verified account" => "最近验证的账户",
        "Assign to agent" => "分配给代理",
        "Review the new agent draft, choose the agent, project and environment, then select Send. No agent has started." => {
            "请审核新的代理草稿，选择代理、项目和环境，然后点击发送。尚未启动任何代理。"
        }
        "Could not open the agent draft. Your ticket is preserved; try again." => {
            "无法打开代理草稿。工单已保存，请重试。"
        }
        "This ticket is too large for an agent draft. Open the ticket and choose a smaller scope; the full ticket is preserved." => {
            "此工单过大，无法放入代理草稿。请打开工单并选择较小的范围；完整工单已保留。"
        }
        "Project" => "项目",
        "Issue type" => "工单类型",
        "Title" => "标题",
        "Description and acceptance criteria" => "描述和验收标准",
        "Priority" => "优先级",
        "Low" => "低",
        "Medium" => "中",
        "High" => "高",
        "Critical" => "紧急",
        "Create ticket" => "创建工单",
        "Ticket draft" => "工单草稿",
        "Not created" => "尚未创建",
        "Outcome unknown — check Brief" => "结果未知，请在 Brief 中确认",
        "Ticket" => "工单",
        "Repositories" => "代码仓库",
        "Plan implementation" => "规划实现",
        "Start implementation" => "开始实现",
        "Choose repositories" => "选择代码仓库",
        "Change repositories" => "更改代码仓库",
        "Continue from this ticket" => "继续处理此工单",
        "Ticket created" => "工单已创建",
        "Continue your draft" => "继续编辑草稿",
        "Request preserved" => "请求已保存",
        "Retry" => "重试",
        "Check connection" => "检查连接",
        "Refresh connection" => "刷新连接",
        "Your Brief account is connected. Review the draft before creating a ticket or handing it to an agent." => {
            "Brief 账户已连接。请审核草稿后再创建工单或交给代理。"
        }
        "Not connected: set a server in Settings" => "未连接：请在设置中配置服务器",
        "The Brief server setting must be an https:// address without credentials, path or query." => {
            "Brief 服务器设置必须是不含凭据、路径或查询的 https:// 地址。"
        }
        "Choose a Jira project" => "选择 Jira 项目",
        "Change Jira project" => "更改 Jira 项目",
        "This Jira project is not in the available project list. Choose Change Jira project, or check the project key and your access." => {
            "此 Jira 项目不在可用项目列表中。请选择“更改 Jira 项目”，或检查项目键和访问权限。"
        }
        "Choose a Jira project, or type its key to use another project." => "请选择 Jira 项目，或输入其他项目的键。",
        "Clarify the ticket" => "补充工单信息",
        "Which repositories should the agent use?" => "代理应使用哪些代码仓库？",
        "Choose repositories on this page. Submit to add them to the selection below." => {
            "请选择本页的代码仓库。提交后会将其添加到下方已选列表。"
        }
        "Repository page" => "代码仓库页码",
        "Previous repositories" => "上一页代码仓库",
        "More repositories" => "下一页代码仓库",
        "Use selected repositories" => "使用已选代码仓库",
        "Select at most 50 repositories for one handoff. Choose Change repositories to start a new selection." => {
            "一次交接最多选择 50 个代码仓库。请选择“更改代码仓库”以重新选择。"
        }
        "Brief returned an invalid or oversized repository list. Your ticket is preserved; retry discovery or contact the service owner." => {
            "Brief 返回的代码仓库列表无效或过大。工单已保存；请重试查询或联系服务负责人。"
        }
        "A few details will make the ticket clearer." => "补充一些细节可以让工单更清晰。",
        "I updated the draft. Review the changes below; nothing has been created." => {
            "草稿已更新。请在下方检查修改；尚未创建工单。"
        }
        "Here is the ticket draft. Review or edit it below, or tell me what to change. Nothing has been created." => {
            "这是工单草稿。请在下方检查或编辑，也可以告诉我需要修改什么。尚未创建工单。"
        }
        "I’ll turn this into a ticket draft. First, choose the Jira project; nothing will be created until you review it." => {
            "我会将这个想法整理成工单草稿。请先选择 Jira 项目；审核之前不会创建工单。"
        }
        "Repositories selected. Review them below, then choose Plan implementation or Start implementation." => {
            "已选择代码仓库。请检查后选择规划实现或开始实现。"
        }
        "No repositories are available for this ticket yet." => "此工单暂时没有可用的代码仓库。",
        "Describe the ticket you want to prepare. We’ll review the draft here before creating anything." => {
            "请描述要准备的工单。创建之前，我们会在这里检查草稿。"
        }
        "Your previous Brief draft is preserved here. Review it below or tell me what to change." => {
            "之前的 Brief 草稿已保留。请在下方检查，或告诉我需要修改什么。"
        }
        "This conversation changed. Reload it before continuing." => "此对话已更改。请重新加载后继续。",
        "Brief returned an incomplete draft. Your request is preserved; try again." => {
            "Brief 返回的草稿不完整。您的请求已保存，请重试。"
        }
        "This conversation is full. Start a new Brief draft to continue." => {
            "此对话已满。请创建新的 Brief 草稿以继续。"
        }
        "The active project changed. Reopen this conversation." => "当前项目已更改。请重新打开此对话。",
        "This Brief conversation is unavailable in the current project." => "当前项目中无法使用此 Brief 对话。",
        "Answer the questions above so each detail reaches the right field." => {
            "请回答上面的问题，以便将信息填入正确的字段。"
        }
        "Use the reviewed ticket actions below to continue." => "请使用下方已审核工单的操作继续。",
        "Check Brief before retrying this uncertain write." => "此次写入结果不确定。重试之前请先在 Brief 中确认。",
        "Connect a Jira-linked Brief account before handing this ticket to an agent." => {
            "将工单交给代理之前，请连接已关联 Jira 的 Brief 账户。"
        }
        "The previous write did not finish locally. Check Brief before doing anything else." => {
            "上次写入未在本地完成。继续操作之前请先在 Brief 中确认。"
        }
        "The previous request did not finish. Your draft is preserved; retry when ready." => {
            "上次请求未完成。草稿已保存，可以稍后重试。"
        }
        "Could not open this conversation. Try again." => "无法打开此对话。请重试。",
        "The request was cancelled. Your draft is preserved." => "请求已取消。草稿已保存。",
        "Could not reach Brief. Check your network or VPN connection and try again." => {
            "无法连接 Brief。请检查网络或 VPN 连接后重试。"
        }
        "Add a Brief access token in Settings before continuing." => "请先在设置中添加 Brief 访问令牌后再继续。",
        "Check the required fields and try again." => "请检查必填字段后重试。",
        "Could not preserve this workflow. No new write was sent." => "无法保存此流程。未发送新的写入请求。",
        "Brief did not return a response. Check the ticket service before retrying a write." => {
            "Brief 未返回响应。重试写入之前，请先检查工单服务。"
        }
        "Your Brief access token is missing access or has expired. Update it in Settings." => {
            "Brief 访问令牌权限不足或已过期。请在设置中更新。"
        }
        "Brief could not complete this request. Check the service before retrying a write." => {
            "Brief 无法完成此请求。重试写入之前，请先检查服务。"
        }
        "Brief returned an unreadable project list. Try again or enter a Jira project key." => {
            "无法读取 Brief 返回的项目列表。请重试或输入 Jira 项目键。"
        }
        "Brief could not complete this request. Your draft is preserved; try again." => {
            "Brief 无法完成此请求。您的草稿已保存，请重试。"
        }
        "Brief could not prepare the draft. Check the selected Jira project and draft details, then try again." => {
            "Brief 无法生成草稿。请检查所选的 Jira 项目和草稿详情后重试。"
        }
        "Brief returned an oversized response." => "Brief 返回的响应过大。",
        "Brief returned an unreadable response." => "无法读取 Brief 返回的响应。",
        "This request may already have completed. Check Brief before creating another ticket or handoff." => {
            "此请求可能已经完成。创建另一个工单或交接之前，请先在 Brief 中确认。"
        }
        "The workflow receipt store is full. Review existing receipts before continuing." => {
            "流程回执存储已满。继续之前，请检查已有回执。"
        }
        "The service response did not confirm completion. Check the ticket before retrying." => {
            "服务响应未确认操作完成。重试之前，请先检查工单。"
        }
        "The request completed but its receipt could not be saved. Check Brief before retrying." => {
            "请求已完成，但无法保存回执。重试之前，请先在 Brief 中确认。"
        }
        "Could not open plugin settings." => "无法打开插件设置。",
        _ => text,
    }
}

pub fn error_message(error: &Failure, params: &Value) -> String {
    let locale = params["locale"].as_str().map_or_else(host::locale, str::to_owned);
    if locale.starts_with("zh") { chinese(error.message).to_owned() } else { error.message.to_owned() }
}

#[cfg(test)]
mod review_projection_tests {
    use super::*;

    fn conversation(phase: &str) -> Conversation {
        serde_json::from_value(json!({
            "id":"local", "root":"/test", "revision":1, "title":"Draft", "original":"idea",
            "context":"idea", "entries":[], "phase":phase, "project":"", "projects":[],
            "preview":null, "ticket":null, "clarifications":[], "asked_stages":[],
            "repositories":[], "selected":[], "verified_jira":false, "next_permission":1,
            "permission":null, "receipts":[], "pending":null, "retry":null, "error":null
        }))
        .unwrap()
    }

    #[test]
    fn ordinary_restore_has_no_review_or_host_access() {
        for phase in ["idea", "project", "questions", "drafting", "done"] {
            assert!(std::thread::spawn(move || review_card(&conversation(phase))).join().unwrap().is_null());
        }
    }

    #[test]
    fn cached_account_is_only_a_hint_and_uncertain_writes_remain_blocked() {
        for present in [false, true] {
            let mut c = conversation("review");
            c.verified_account = present.then(|| "Previous account".into());
            c.verified_jira = present;
            let card = review_card(&c);
            let actions = card["actions"].as_array().unwrap();
            assert_eq!(actions.iter().find(|a| a["id"] == "create").unwrap()["disabled"], !present);
            assert_eq!(
                actions.iter().find(|a| a["id"] == "connect").unwrap()["label"],
                if present { "Refresh connection" } else { "Check connection" }
            );
            c.pending = Some("create".into());
            let blocked = review_card(&c);
            assert!(blocked["actions"].as_array().unwrap().iter().all(|a| a["disabled"] == true));
            assert!(blocked["error"].as_str().unwrap().contains("previous write"));
        }
    }

    #[test]
    fn saved_review_restore_and_local_edits_never_access_host_secrets() {
        for phase in ["review", "ticket", "repositories", "idea"] {
            std::thread::spawn(move || {
                // No MockHost on this thread: any host/keychain call fails the regression.
                let mut c = conversation(phase);
                c.preview = json!({"projectKey":"TEST","issueType":{"name":"Task"},"draft":{"title":"Locally edited title","description":"Preserved acceptance criteria","priority":"High"}});
                c.ticket = json!({"key":"TEST-123"});
                c.verified_account = Some("Previous User (previous@example.test)".into());
                c.verified_jira = true;
                c.selected = vec!["https://git.example.test/team/repo".into()];
                if phase == "idea" { c.error = Some(json!({"code":"transport","message":"Retry the request","uncertain":false})); }
                let before = serde_json::to_value(&c).unwrap();
                let restored = snapshot(&c);
                assert_eq!(serde_json::to_value(&c).unwrap(), before);
                assert_eq!(restored["revision"], 1);
                let fields = restored["review"]["fields"].as_array().unwrap();
                assert!(fields.iter().any(|f| f["id"] == "account" && f["label"] == "Last verified account"));
                if phase == "review" {
                    assert!(fields.iter().any(|f| f["id"] == "title" && f["value"] == "Locally edited title"));
                    let payload = json!({"review":{"cardId":"draft","revision":1,"action":null,"values":{"title":"Another local edit","description":"Preserved acceptance criteria","account":"Previous User (previous@example.test)"}}});
                    assert!(matches!(plan_review(&mut c, &payload).unwrap(), Plan::Local));
                    assert_eq!(c.preview["draft"]["title"], "Another local edit");
                    let invalid = json!({"review":{"cardId":"draft","revision":1,"action":null,"values":{"account":"Other account"}}});
                    assert!(plan_review(&mut c, &invalid).is_err());
                }
            }).join().unwrap();
        }
    }
}
