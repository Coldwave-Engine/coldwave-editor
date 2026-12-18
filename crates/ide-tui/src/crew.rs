//! Independent Crew connection. The native helper owns cookies; this process owns scoped receipts.
mod transport;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use ide_agent::{AgentEntry, AgentQuestion, AgentQuestionOption, AgentToolStatus};
use ide_web::crew_chat::{self, CrewChatAck, CrewChatRequest as Operation, CrewChatScope};
use ide_web::crew_connector::{Command, Reply};
use ide_web::crew_surface::{CrewState, CrewStatus};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use transport::{Native, Transport};

const STORE_LIMIT: usize = 8 * 1024 * 1024;
const MAX_RECORDS: usize = 256;

#[derive(Clone, Debug, Default)]
pub struct CrewMember {
    pub id: String,
    pub name: String,
    pub handle: Option<String>,
    pub title: Option<String>,
    pub team: Option<String>,
    pub avatar_url: Option<String>,
    pub avatar_png_b64: Option<String>,
    pub can_message: bool,
    pub archived: bool,
    pub status: Option<String>,
    pub shift_task_id: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrewRecord {
    pub client_id: String,
    pub account: String,
    pub project_root: String,
    pub member_id: String,
    pub text: String,
    pub receipt: Option<u64>,
    pub duplicate: bool,
    pub status: String,
    pub uncertain: bool,
}
#[derive(Clone, Debug)]
pub struct CrewTask {
    pub id: String,
    pub title: String,
    pub status: String,
    pub member_id: Option<String>,
    pub result_ready: bool,
}
#[derive(Clone, Debug)]
pub struct CrewMessage {
    pub id: String,
    pub role: String,
    pub text: String,
    pub task_id: String,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CrewPresentation {
    Activity,
    Response,
    Result,
    Boundary,
}
#[derive(Clone, Debug)]
pub struct CrewAsk {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub text: String,
    pub options: Vec<String>,
    pub can_answer: bool,
    pub can_dismiss: bool,
    pub chosen: Option<String>,
}
type ProjectedCrewConversation =
    (Vec<AgentEntry>, BTreeMap<usize, CrewPresentation>, BTreeMap<usize, String>, BTreeMap<usize, String>);

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CrewStreamStats {
    pub active_task: Option<String>,
    pub cursor: u64,
    pub events_count: usize,
    pub transient_count: usize,
}
#[derive(Clone, Debug)]
pub struct CrewView {
    pub status: CrewStatus,
    pub members: Vec<CrewMember>,
    pub selected: Option<CrewMember>,
    pub records: Vec<CrewRecord>,
    pub tasks: Vec<CrewTask>,
    pub messages: Vec<CrewMessage>,
    pub entries: Vec<AgentEntry>,
    pub presentation: BTreeMap<usize, CrewPresentation>,
    pub labels: BTreeMap<usize, String>,
    pub timestamps: BTreeMap<usize, String>,
    pub asks: Vec<CrewAsk>,
    pub stream_stats: CrewStreamStats,
    pub notice: String,
}
impl Default for CrewView {
    fn default() -> Self {
        Self {
            status: CrewStatus { state: CrewState::SignedOut, account: None },
            members: Vec::new(),
            selected: None,
            records: Vec::new(),
            tasks: Vec::new(),
            messages: Vec::new(),
            entries: Vec::new(),
            presentation: BTreeMap::new(),
            labels: BTreeMap::new(),
            timestamps: BTreeMap::new(),
            asks: Vec::new(),
            stream_stats: CrewStreamStats::default(),
            notice: "Connect Local Crew, then choose a member. No message is sent during connection.".into(),
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Store {
    version: u8,
    records: Vec<CrewRecord>,
}
#[derive(Clone, Debug)]
struct CrewToolEvent {
    id: String,
    title: String,
    name: String,
    output: String,
}
#[derive(Clone, Debug)]
struct CrewStreamEvent {
    kind: String,
    key: String,
    text: String,
    status: String,
    at: String,
    author: String,
    tool: Option<CrewToolEvent>,
}
#[derive(Clone)]
struct Stream {
    task: String,
    subscription: String,
    generation: String,
    ack: Option<CrewChatAck>,
    cursor: u64,
    complete: bool,
    connection_events: usize,
    final_ids: HashMap<String, u64>,
    events: Vec<CrewStreamEvent>,
    transient: Vec<CrewStreamEvent>,
}
#[derive(Debug)]
struct StreamOutcome {
    lifecycle_changed: bool,
    durable_events: usize,
    saw_error_frame: bool,
}

pub struct CrewService {
    root: PathBuf,
    file: PathBuf,
    transport: Box<dyn Transport>,
    status: CrewStatus,
    members: Vec<CrewMember>,
    selected: Option<CrewMember>,
    records: Vec<CrewRecord>,
    tasks: Vec<CrewTask>,
    messages: Vec<CrewMessage>,
    asks: Vec<CrewAsk>,
    answered_asks: HashMap<String, String>,
    stream: Option<Stream>,
    last_meta_poll: Option<std::time::Instant>,
    force_meta_poll: bool,
    notice: String,
}
impl CrewService {
    pub fn new(project_root: PathBuf, state_dir: PathBuf) -> Result<Self, String> {
        let root = dunce::canonicalize(project_root).map_err(|_| "Crew project folder is unavailable.")?;
        if !root.is_dir() {
            return Err("Crew requires a project folder.".into());
        }
        let file = state_dir.join("crew-messages.json");
        let mut records = read_records(&file, &root)?;
        for record in &mut records {
            if record.status == "submitting" {
                record.status = "uncertain".into();
                record.uncertain = true;
            }
        }
        Ok(Self {
            transport: Box::new(Native::new(root.clone(), state_dir)),
            root,
            file,
            status: CrewStatus::default(),
            members: Vec::new(),
            selected: None,
            records,
            tasks: Vec::new(),
            messages: Vec::new(),
            asks: Vec::new(),
            answered_asks: HashMap::new(),
            stream: None,
            last_meta_poll: None,
            force_meta_poll: true,
            notice: "Connect Local Crew to verify your account, then choose a member.".into(),
        })
    }
    pub fn snapshot(&self) -> CrewView {
        let visible = self.status.state == CrewState::Ready;
        let account = self.status.account.as_deref().unwrap_or("");
        let (entries, presentation, labels, timestamps) = if visible {
            self.project_conversation(account)
        } else {
            (Vec::new(), BTreeMap::new(), BTreeMap::new(), BTreeMap::new())
        };
        CrewView {
            status: self.status.clone(),
            members: if visible { self.members.clone() } else { Vec::new() },
            selected: visible.then(|| self.selected.clone()).flatten(),
            records: self
                .records
                .iter()
                .filter(|record| {
                    visible
                        && self.bound(record)
                        && self.selected.as_ref().is_some_and(|member| member.id == record.member_id)
                })
                .cloned()
                .collect(),
            tasks: if visible { self.tasks.clone() } else { Vec::new() },
            messages: if visible { self.messages.clone() } else { Vec::new() },
            entries,
            presentation,
            labels,
            timestamps,
            asks: if visible { self.asks.clone() } else { Vec::new() },
            stream_stats: if visible {
                self.stream.as_ref().map_or_else(CrewStreamStats::default, |s| CrewStreamStats {
                    active_task: Some(s.task.clone()),
                    cursor: s.cursor,
                    events_count: s.events.len(),
                    transient_count: s.transient.len(),
                })
            } else {
                CrewStreamStats::default()
            },
            notice: self.notice.clone(),
        }
    }
    fn project_conversation(&self, account: &str) -> ProjectedCrewConversation {
        let mut entries = Vec::new();
        let mut presentation = BTreeMap::new();
        let mut labels = BTreeMap::new();
        let mut timestamps = BTreeMap::new();
        if let Some(stream) = &self.stream {
            let mut indexes: HashMap<String, usize> = HashMap::new();
            for event in stream.events.iter().chain(stream.transient.iter()) {
                let mut pres = CrewPresentation::Activity;
                let maybe_entry = if let Some(tool) = &event.tool {
                    let status = match event.status.as_str() {
                        "error" | "failed" => AgentToolStatus::Failed,
                        "done" | "completed" => AgentToolStatus::Completed,
                        _ => AgentToolStatus::Running,
                    };
                    Some(AgentEntry::Tool {
                        id: format!("{}:{}", stream.task, tool.id),
                        title: if tool.title.is_empty() { tool.name.clone() } else { tool.title.clone() },
                        kind: tool.name.clone(),
                        command: None,
                        status,
                        locations: Vec::new(),
                        output: (!tool.output.is_empty()).then(|| tool.output.clone()),
                        diffs: Vec::new(),
                        images: Vec::new(),
                        started_ms: None,
                        ended_ms: None,
                    })
                } else if event.kind == "reasoning" {
                    (!event.text.is_empty()).then(|| AgentEntry::Thought { text: event.text.clone(), started_ms: None })
                } else if event.kind == "user"
                    && (event.author.is_empty() || event.author == account)
                    && !matches!(event.status.as_str(), "resume" | "output_followup" | "wrap_up")
                {
                    (!event.text.is_empty()).then(|| AgentEntry::User {
                        text: event.text.clone(),
                        attachments: Vec::new(),
                        images: Vec::new(),
                        sent_ms: None,
                        done_ms: None,
                        steered: false,
                    })
                } else if matches!(event.kind.as_str(), "text" | "result")
                    || (event.kind == "system" && event.status == "result")
                {
                    pres = if event.kind == "text" { CrewPresentation::Response } else { CrewPresentation::Result };
                    (!event.text.is_empty()).then(|| AgentEntry::Agent { text: event.text.clone() })
                } else if !event.text.is_empty() || !event.status.is_empty() {
                    if event.kind == "system" && matches!(event.status.as_str(), "wake" | "shift" | "paused") {
                        pres = CrewPresentation::Boundary;
                    }
                    Some(AgentEntry::Agent {
                        text: if event.text.is_empty() { event.status.clone() } else { event.text.clone() },
                    })
                } else {
                    None
                };
                let Some(entry) = maybe_entry else { continue };
                let keyed = event.tool.is_some() || matches!(event.kind.as_str(), "text" | "reasoning");
                let previous = keyed.then(|| indexes.get(&event.key).copied()).flatten();
                let index = previous.unwrap_or(entries.len());
                if previous.is_none() {
                    entries.push(entry);
                } else {
                    entries[index] = entry;
                }
                if keyed {
                    indexes.insert(event.key.clone(), index);
                }
                presentation.insert(index, pres);
                if !event.author.is_empty() && event.author != account {
                    labels.insert(index, event.author.clone());
                }
                if !event.at.is_empty() {
                    timestamps.insert(index, event.at.clone());
                }
            }
        }
        let archived = self.selected.as_ref().is_some_and(|m| m.archived);
        for ask in &self.asks {
            let writable = !archived && (ask.can_answer || ask.can_dismiss) && ask.chosen.is_none();
            if !writable && ask.chosen.is_none() {
                let index = entries.len();
                entries.push(AgentEntry::Agent { text: ask.text.clone() });
                presentation.insert(index, CrewPresentation::Response);
                continue;
            }
            let options: Vec<AgentQuestionOption> = ask
                .options
                .iter()
                .map(|label| AgentQuestionOption { label: label.clone(), description: String::new(), preview: None })
                .collect();
            let header = {
                let mut chars = ask.kind.chars();
                match chars.next() {
                    Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                    None => String::new(),
                }
            };
            entries.push(AgentEntry::Question {
                id: ask.id.clone(),
                title: ask.title.clone(),
                questions: vec![AgentQuestion {
                    answer_key: Some("0".into()),
                    question: ask.text.clone(),
                    header,
                    options,
                    multi_select: false,
                }],
                chosen: ask.chosen.clone(),
            });
        }
        (entries, presentation, labels, timestamps)
    }
    fn bound(&self, record: &CrewRecord) -> bool {
        self.status.account.as_deref() == Some(record.account.as_str())
            && record.project_root == self.root.to_string_lossy()
    }
    fn clear_identity(&mut self, state: CrewState) {
        self.status = CrewStatus { state, account: None };
        self.members.clear();
        self.selected = None;
        self.tasks.clear();
        self.messages.clear();
        self.asks.clear();
        self.answered_asks.clear();
        self.stream = None;
        self.last_meta_poll = None;
        self.force_meta_poll = true;
    }
    async fn status_request(&mut self, command: Command) -> Result<(), String> {
        let result = self.transport.request(command).await;
        let Reply::Status { mut status } = (match result {
            Ok(reply) => reply,
            Err(error) => {
                self.clear_identity(CrewState::Error);
                self.notice = error.clone();
                return Err(error);
            }
        }) else {
            self.clear_identity(CrewState::Error);
            return Err("Crew connector returned the wrong reply type.".into());
        };
        if status.state == CrewState::Ready && !status.account.as_deref().is_some_and(valid_account) {
            self.clear_identity(CrewState::Error);
            return Err("Crew did not verify an account.".into());
        }
        if status.state != CrewState::Ready {
            status.account = None;
        }
        if self.status.account != status.account {
            self.members.clear();
            self.selected = None;
            self.tasks.clear();
            self.messages.clear();
            self.asks.clear();
            self.answered_asks.clear();
            self.stream = None;
            self.last_meta_poll = None;
            self.force_meta_poll = true;
        }
        self.status = status;
        Ok(())
    }
    fn scope(&self) -> Result<CrewChatScope, String> {
        if self.status.state != CrewState::Ready {
            return Err("Crew account is not ready. Connect before sending or reading member work.".into());
        }
        let scope = CrewChatScope {
            root: self.root.to_string_lossy().into_owned(),
            account: self.status.account.clone().ok_or("Crew account is not verified.")?,
        };
        scope.validate().map_err(|e| e.message)?;
        Ok(scope)
    }
    async fn chat_raw(&mut self, operation: Operation) -> Result<crew_chat::CrewChatResponse, String> {
        operation.validate().map_err(|e| e.message)?;
        let scope = self.scope()?;
        let reply = match self.transport.request(Command::Chat { scope, operation: Box::new(operation.clone()) }).await
        {
            Ok(reply) => reply,
            Err(error) => {
                self.clear_identity(CrewState::Error);
                return Err(error);
            }
        };
        let Reply::Chat { response } = reply else {
            self.clear_identity(CrewState::Error);
            return Err("Crew connector returned the wrong reply type.".into());
        };
        let raw = serde_json::to_string(&response).map_err(|_| "Could not validate the Crew response.")?;
        let response = crew_chat::response(&raw, &operation).map_err(|e| e.message)?;
        if matches!(response.status, 401 | 403) {
            self.clear_identity(CrewState::SessionExpired);
        }
        Ok(response)
    }
    async fn chat(&mut self, operation: Operation) -> Result<Value, String> {
        let response = self.chat_raw(operation).await?;
        if response.status != 200 {
            return Err(chat_error_message(&response));
        }
        Ok(response.body)
    }
    pub async fn discover(&mut self) -> Result<CrewView, String> {
        self.status_request(Command::Status).await?;
        if self.status.state == CrewState::Ready {
            let body = self.chat(Operation::Members { query: String::new() }).await?;
            let rows = body["members"]
                .as_array()
                .filter(|rows| rows.len() <= 500)
                .ok_or("Crew returned an invalid member list.")?;
            let members: Vec<_> = rows.iter().map(member).collect::<Result<_, _>>()?;
            let mut seen = HashSet::new();
            if members.iter().any(|member| !seen.insert(&member.id)) {
                return Err("Crew returned duplicate member identifiers.".into());
            }
            self.members = members;
            if let Some(selected) = &self.selected
                && !self.members.iter().any(|member| member.id == selected.id)
            {
                self.selected = None;
                self.tasks.clear();
                self.messages.clear();
                self.asks.clear();
                self.stream = None;
            }
            self.notice = "Account verified. Choose a member; messages enter that member's shared inbox.".into();
        } else {
            self.notice = status_notice(self.status.state).into();
        }
        Ok(self.snapshot())
    }
    pub async fn connect(&mut self) -> Result<CrewView, String> {
        self.status_request(Command::Connect).await?;
        self.notice = status_notice(self.status.state).into();
        Ok(self.snapshot())
    }
    pub async fn disconnect(&mut self) -> Result<CrewView, String> {
        self.status_request(Command::Disconnect).await?;
        self.clear_identity(CrewState::SignedOut);
        self.notice = "Crew disconnected. Previously accepted inbox messages and member work may continue.".into();
        Ok(self.snapshot())
    }
    pub async fn select(&mut self, member_id: &str) -> Result<CrewView, String> {
        if !crew_chat::identifier(member_id) {
            return Err("Invalid Crew member.".into());
        }
        self.status_request(Command::Status).await?;
        let body = self.chat(Operation::Member { member_id: member_id.into() }).await?;
        let selected = member(&body)?;
        if selected.id != member_id {
            return Err("Crew returned a different member.".into());
        }
        self.stop_observing().await;
        self.scope()?;
        self.selected = Some(selected);
        self.tasks.clear();
        self.messages.clear();
        self.asks.clear();
        self.answered_asks.clear();
        self.last_meta_poll = None;
        self.force_meta_poll = true;
        let view = self.poll_selected_member(true).await?;
        Ok(view)
    }
    pub async fn submit(&mut self, expected_account: &str, member_id: &str, text: &str) -> Result<CrewView, String> {
        if !crew_chat::identifier(member_id) || text.trim().is_empty() || text.len() > 16_000 {
            return Err("Choose a Crew member and a message of 1–16000 bytes.".into());
        }
        self.status_request(Command::Status).await?;
        if self.status.account.as_deref() != Some(expected_account) {
            return Err("The Crew account changed. Verify the account and recipient before sending.".into());
        }
        if self.selected.as_ref().is_none_or(|member| member.id != member_id) {
            return Err("Select the Crew recipient before sending.".into());
        }
        let current = member(&self.chat(Operation::Member { member_id: member_id.into() }).await?)?;
        if current.id != member_id || !current.can_message || current.archived {
            return Err("This Crew member cannot receive messages.".into());
        }
        self.selected = Some(current);
        transport::preflight(Command::Chat {
            scope: self.scope()?,
            operation: Box::new(Operation::Send {
                member_id: member_id.into(),
                text: text.into(),
                client_id: "0".repeat(32),
            }),
        })?;
        let index = self.prepare_message(expected_account, member_id, text)?;
        let operation = Operation::Send {
            member_id: member_id.into(),
            text: text.into(),
            client_id: self.records[index].client_id.clone(),
        };
        match self.chat(operation).await {
            Ok(body) => self.accept_message(index, body)?,
            Err(error) => {
                self.records[index].status = "uncertain".into();
                self.records[index].uncertain = true;
                self.notice = "Message outcome is uncertain. It will not be resent. Check the member's inbox before acknowledging this outcome.".into();
                self.persist()?;
                return Err(format!("{error} {}", self.notice));
            }
        }
        self.force_meta_poll = true;
        self.notice =
            "Crew accepted the message into the member's shared inbox. Acceptance does not mean the task has executed."
                .into();
        Ok(self.snapshot())
    }
    pub async fn answer_ask(
        &mut self,
        expected_account: &str,
        member_id: &str,
        ask_id: &str,
        answer: Option<String>,
    ) -> Result<CrewView, String> {
        if !crew_chat::identifier(member_id) || !crew_chat::identifier(ask_id) {
            return Err("Invalid Crew question or approval.".into());
        }
        self.status_request(Command::Status).await?;
        if self.status.account.as_deref() != Some(expected_account) {
            return Err("The Crew account changed. Verify the account and recipient before answering.".into());
        }
        if self.selected.as_ref().is_none_or(|member| member.id != member_id) {
            return Err("Select the Crew member before answering.".into());
        }
        let Some(ask) = self.asks.iter().find(|ask| ask.id == ask_id).cloned() else {
            return Err("That Crew question or approval is no longer pending.".into());
        };
        if ask.chosen.is_some() {
            return Err("That Crew question or approval was already answered.".into());
        }
        let task_id = self
            .selected
            .as_ref()
            .and_then(|m| m.shift_task_id.clone())
            .or_else(|| self.tasks.first().map(|t| t.id.clone()))
            .filter(|id| crew_chat::identifier(id))
            .ok_or_else(|| "No active Crew task or shift is associated with this request.".to_owned())?;
        let (operation, chosen) = match answer {
            None => {
                if !ask.can_dismiss {
                    return Err("This Crew approval requires an explicit choice and cannot be dismissed.".into());
                }
                (Operation::TaskAnswer { task_id, ask_id: ask_id.into(), answers: Vec::new() }, "Dismissed".to_owned())
            }
            Some(raw) => {
                if !ask.can_answer {
                    return Err("You do not have permission to answer this Crew request.".into());
                }
                let picked = decode_single_answer(&raw)?;
                (Operation::TaskAnswer { task_id, ask_id: ask_id.into(), answers: vec![vec![picked.clone()]] }, picked)
            }
        };
        self.chat(operation).await?;
        self.answered_asks.insert(ask_id.to_owned(), chosen.clone());
        if let Some(target) = self.asks.iter_mut().find(|item| item.id == ask_id) {
            target.chosen = Some(chosen.clone());
            target.can_answer = false;
            target.can_dismiss = false;
        }
        self.force_meta_poll = true;
        let _ = self.poll_selected_member(true).await;
        self.notice = format!("Crew recorded your response ({chosen}). Follow activity for updates.");
        Ok(self.snapshot())
    }
    fn prepare_message(&mut self, account: &str, member_id: &str, text: &str) -> Result<usize, String> {
        if self.status.state != CrewState::Ready
            || self.status.account.as_deref() != Some(account)
            || self
                .selected
                .as_ref()
                .is_none_or(|member| member.id != member_id || !member.can_message || member.archived)
        {
            return Err("Crew account or selected recipient changed before the message was saved.".into());
        }
        if self.records.len() >= MAX_RECORDS {
            return Err(
                "Crew recovery history reached its limit. Preserve the receipts before starting more messages.".into(),
            );
        }
        if self.records.iter().any(|record| {
            record.account == account
                && record.member_id == member_id
                && record.project_root == self.root.to_string_lossy()
                && record.uncertain
                && record.status != "uncertain_acknowledged"
        }) {
            return Err("An earlier message to this member has an unknown outcome. Check its inbox before acknowledging the outcome; nothing will be resent.".into());
        }
        self.records.push(CrewRecord {
            client_id: uuid::Uuid::new_v4().simple().to_string(),
            account: account.into(),
            project_root: self.root.to_string_lossy().into_owned(),
            member_id: member_id.into(),
            text: text.into(),
            receipt: None,
            duplicate: false,
            status: "submitting".into(),
            uncertain: true,
        });
        if let Err(error) = self.persist() {
            self.records.pop();
            return Err(error);
        }
        Ok(self.records.len() - 1)
    }
    fn accept_message(&mut self, index: usize, body: Value) -> Result<(), String> {
        let receipt = body["item_id"].as_u64().filter(|id| (1..=9_007_199_254_740_991).contains(id));
        if body["ok"] != true || receipt.is_none() || !body["duplicate"].is_boolean() {
            self.records[index].status = "uncertain".into();
            self.persist()?;
            return Err("Crew did not confirm acceptance. The same message will not be sent again.".into());
        }
        let record = &mut self.records[index];
        record.receipt = receipt;
        record.duplicate = body["duplicate"] == true;
        record.status = "accepted".into();
        record.uncertain = false;
        if let Err(error) = self.persist() {
            self.records[index].uncertain = true;
            return Err(format!(
                "Crew accepted the message but its receipt could not be saved. Do not resend. {error}"
            ));
        }
        Ok(())
    }
    pub fn acknowledge(&mut self, client_id: &str) -> Result<CrewView, String> {
        let index = self
            .records
            .iter()
            .position(|record| record.client_id == client_id && self.bound(record))
            .ok_or("No matching uncertain Crew message for this verified account and project.")?;
        if !self.records[index].uncertain {
            return Err("This message has a confirmed acceptance receipt.".into());
        }
        let previous = self.records[index].status.clone();
        self.records[index].status = "uncertain_acknowledged".into();
        if let Err(error) = self.persist() {
            self.records[index].status = previous;
            return Err(error);
        }
        self.notice = "Unknown outcome acknowledged. The earlier message may already be in the inbox; only a new explicit prompt sends another message.".into();
        Ok(self.snapshot())
    }
    pub async fn poll(&mut self) -> Result<CrewView, String> {
        let now = std::time::Instant::now();
        let meta_fresh = !self.force_meta_poll
            && self.status.state == CrewState::Ready
            && self.selected.is_some()
            && self.stream.is_some()
            && self
                .last_meta_poll
                .is_some_and(|at| now.saturating_duration_since(at) < std::time::Duration::from_secs(6));
        if !meta_fresh {
            self.status_request(Command::Status).await?;
            if self.status.state != CrewState::Ready {
                self.notice = status_notice(self.status.state).into();
                return Ok(self.snapshot());
            }
            if self.selected.is_none() {
                return self.discover().await;
            }
            return self.poll_selected_member(true).await;
        }
        self.poll_selected_member(false).await
    }
    async fn refresh_member_metadata(&mut self, member_id: &str) -> Result<Option<String>, String> {
        let current = member(&self.chat(Operation::Member { member_id: member_id.to_owned() }).await?)?;
        if current.id != member_id {
            return Err("Crew returned a different member.".into());
        }
        self.selected = Some(current.clone());
        match self.chat_raw(Operation::Work { member_id: member_id.to_owned() }).await {
            Ok(resp) if resp.status == 200 => {
                if let Some(asks_raw) = resp.body["asks"].as_array().filter(|asks| asks.len() <= 200)
                    && let Ok(parsed) = parse_asks(asks_raw, member_id, &self.answered_asks)
                {
                    self.asks = parsed;
                } else {
                    self.asks.clear();
                }
            }
            Ok(resp) if matches!(resp.status, 401 | 403) => return Err(chat_error_message(&resp)),
            Ok(_) => self.asks.clear(),
            Err(error) => return Err(error),
        }
        let shifts = self.chat(Operation::Shifts { member_id: member_id.to_owned() }).await?;
        let rows = shifts.as_array().filter(|rows| rows.len() <= 50).ok_or("Crew returned invalid member history.")?;
        self.tasks = rows.iter().map(|row| task(row, member_id)).collect::<Result<_, _>>()?;
        self.last_meta_poll = Some(std::time::Instant::now());
        self.force_meta_poll = false;
        // Match IDE conversations.ts: active shift_task_id first, then latest completed/failed/cancelled or updated shift.
        Ok(current
            .shift_task_id
            .clone()
            .or_else(|| {
                rows.iter()
                    .find(|row| matches!(row["state"].as_str(), Some("DONE" | "FAILED" | "CANCELLED")))
                    .and_then(|row| row["id"].as_str())
                    .map(str::to_owned)
            })
            .or_else(|| {
                rows.iter()
                    .max_by_key(|row| row["updated_at"].as_str().or(row["created_at"].as_str()).unwrap_or(""))
                    .and_then(|row| row["id"].as_str())
                    .map(str::to_owned)
            }))
    }
    async fn start_or_resync_stream(&mut self, target: &str, after: u64) -> Result<(), String> {
        if let Some(prev) = self.stream.as_ref() {
            let _ = self.chat_raw(Operation::StreamStop { subscription_id: prev.subscription.clone() }).await;
        }
        let subscription = uuid::Uuid::new_v4().simple().to_string();
        let body = self
            .chat(Operation::StreamStart { task_id: target.to_owned(), after, subscription_id: subscription.clone() })
            .await?;
        let generation = body["generation"]
            .as_str()
            .filter(|value| crew_chat::identifier(value))
            .ok_or("Crew returned an invalid activity stream.")?
            .to_owned();
        if body["taskId"] != target || body["subscriptionId"] != subscription {
            return Err("Crew activity did not match this task.".into());
        }
        if let Some(stream) = self.stream.as_mut().filter(|stream| stream.task == target && after > 0) {
            stream.subscription = subscription;
            stream.generation = generation;
            stream.ack = None;
            stream.complete = false;
            stream.connection_events = 0;
            stream.transient.clear();
        } else {
            self.messages.retain(|message| message.task_id != target);
            self.stream = Some(Stream {
                task: target.to_owned(),
                subscription,
                generation,
                ack: None,
                cursor: after,
                complete: false,
                connection_events: 0,
                final_ids: HashMap::new(),
                events: Vec::new(),
                transient: Vec::new(),
            });
        }
        Ok(())
    }
    async fn poll_selected_member(&mut self, refresh_meta: bool) -> Result<CrewView, String> {
        let Some(selected) = self.selected.clone() else {
            return Ok(self.snapshot());
        };
        let target = if refresh_meta || self.stream.is_none() {
            self.refresh_member_metadata(&selected.id).await?
        } else {
            self.stream.as_ref().map(|s| s.task.clone())
        };
        let mut saw_lifecycle_event = false;
        if let Some(target) = target {
            if self.stream.as_ref().is_none_or(|stream| stream.task != target) {
                self.stop_observing().await;
                let details = self.chat(Operation::Task { task_id: target.clone() }).await?;
                let verified = task(&details["task"], &selected.id)?;
                if verified.id != target {
                    return Err("Crew history returned a different task.".into());
                }
                self.start_or_resync_stream(&target, 0).await?;
            }
            const MAX_DRAIN_STEPS: usize = 24;
            for _ in 0..MAX_DRAIN_STEPS {
                let (subscription_id, ack, cursor) = {
                    let stream = self.stream.as_ref().expect("stream selected");
                    (stream.subscription.clone(), stream.ack.clone(), stream.cursor)
                };
                let response = self.chat_raw(Operation::StreamPoll { subscription_id, ack }).await?;
                if response.status == 200 {
                    match self.apply_events(response.body) {
                        Ok(outcome) => {
                            saw_lifecycle_event |= outcome.lifecycle_changed;
                            if outcome.saw_error_frame {
                                let resume_cursor = self.stream.as_ref().map_or(cursor, |s| s.cursor);
                                if let Err(error) = self.start_or_resync_stream(&target, resume_cursor).await {
                                    self.stop_observing().await;
                                    return Err(error);
                                }
                                break;
                            }
                            let should_continue =
                                self.stream.as_ref().is_some_and(|s| !s.complete && outcome.durable_events > 0);
                            if !should_continue {
                                break;
                            }
                        }
                        Err(error) => {
                            self.stop_observing().await;
                            return Err(error);
                        }
                    }
                } else if matches!(response.body["code"].as_str(), Some("resync_required" | "stream_closed")) {
                    // Long-lived shifts with >200 historical events close the EventSource window with
                    // 409 resync_required so memory stays bounded. Match IDE chatStream.ts: seamlessly
                    // open the next window at `after: cursor` while preserving all replayed events.
                    if let Err(error) = self.start_or_resync_stream(&target, cursor).await {
                        self.stop_observing().await;
                        return Err(error);
                    }
                    if self.stream.as_ref().is_some_and(|s| s.complete) {
                        break;
                    }
                } else {
                    let error = chat_error_message(&response);
                    self.stop_observing().await;
                    return Err(error);
                }
            }
        }
        if saw_lifecycle_event && !refresh_meta {
            let _ = self.refresh_member_metadata(&selected.id).await;
        } else if saw_lifecycle_event {
            // Re-fetch work asks when an ask/status/result event arrived in the initial stream drain.
            if let Ok(work) = self.chat(Operation::Work { member_id: selected.id.clone() }).await
                && let Some(asks_raw) = work["asks"].as_array().filter(|asks| asks.len() <= 200)
                && let Ok(parsed) = parse_asks(asks_raw, &selected.id, &self.answered_asks)
            {
                self.asks = parsed;
            }
        }
        let open_asks = self.asks.iter().filter(|ask| ask.chosen.is_none()).count();
        self.notice = if open_asks == 0 {
            "Shared Crew member activity · live".into()
        } else {
            format!("{open_asks} Crew approval/question waiting for your answer.")
        };
        Ok(self.snapshot())
    }
    fn apply_events(&mut self, body: Value) -> Result<StreamOutcome, String> {
        let mut stream = self.stream.clone().ok_or("Crew activity has no active observation.")?;
        let mut messages = self.messages.clone();
        let mut lifecycle_changed = false;
        let mut durable_events = 0usize;
        let mut saw_error_frame = false;
        let batch = body["batch"]
            .as_u64()
            .and_then(|batch| u32::try_from(batch).ok())
            .filter(|batch| *batch > 0)
            .ok_or("Crew returned an invalid activity batch.")?;
        if body["generation"] != stream.generation
            || body["taskId"] != stream.task
            || body["subscriptionId"] != stream.subscription
        {
            return Err("Crew activity changed scope. Reconnect observation.".into());
        }
        if stream.ack.as_ref().is_some_and(|ack| batch <= ack.batch) {
            return Ok(StreamOutcome { lifecycle_changed: false, durable_events: 0, saw_error_frame: false });
        }
        let frames = body["events"].as_array().ok_or("Crew returned invalid activity.")?;
        for frame in frames {
            if frame["type"] == "replayed" {
                if stream.connection_events < 5_000 {
                    stream.complete = true;
                }
                continue;
            }
            if frame["type"] == "error" {
                saw_error_frame = true;
                break;
            }
            if frame["type"] != "event" {
                continue;
            }
            let event = &frame["event"];
            let id = frame["id"]
                .as_u64()
                .filter(|id| *id <= 9_007_199_254_740_991)
                .ok_or("Crew returned an invalid event identifier.")?;
            let delta = event["delta"] == true;
            if !delta && id == 0 {
                return Err("Crew returned an invalid durable event identifier.".into());
            }
            if !delta && id <= stream.cursor {
                continue;
            }
            let kind = bounded_text(&event["kind"], 100)?;
            if kind.is_empty() {
                return Err("Crew returned an event without a kind.".into());
            }
            let raw_text = coerced_text(&event["text"], 700_000);
            let text = if !raw_text.is_empty() {
                raw_text
            } else if event["ask"].is_object() {
                coerced_text(&event["ask"]["title"], 16_384)
            } else {
                String::new()
            };
            let parent = soft_text(&event["parent"], 1_024);
            let part_raw = soft_text(
                event
                    .get("part_id")
                    .filter(|v| !v.is_null() && v.as_str() != Some(""))
                    .or_else(|| event.get("msg_id"))
                    .unwrap_or(&Value::Null),
                1_024,
            );
            let part = (!part_raw.is_empty()).then_some(part_raw.as_str());
            let tool = if event["tool"].is_object() {
                let t = &event["tool"];
                Some(CrewToolEvent {
                    id: soft_text(&t["call_id"], 1_024),
                    title: soft_text(&t["title"], 16_384),
                    name: soft_text(&t["name"], 1_024),
                    output: coerced_text(&t["output"], 700_000),
                })
            } else {
                None
            };
            let status_source = event
                .get("tool")
                .and_then(|t| t.as_object())
                .and_then(|t| t.get("status"))
                .filter(|v| !v.is_null())
                .or_else(|| event.get("status"))
                .unwrap_or(&Value::Null);
            let status = soft_text(status_source, 512);
            let at = soft_text(&event["at"], 128);
            let author = if let Some(meta) = event["meta"].as_object() {
                // Match IDE JS `row(event.meta).by ?? row(event.meta).from` (nullish coalescing:
                // empty string `""` on `by` does NOT fall through to structured `from` metadata).
                let source = meta.get("by").filter(|v| !v.is_null()).or_else(|| meta.get("from"));
                source.map_or_else(String::new, |v| soft_text(v, 256))
            } else {
                String::new()
            };
            let event_key = if let Some(ref t) = tool
                && !t.id.is_empty()
            {
                format!("tool:{parent}:{}", t.id)
            } else {
                format!("{kind}:{parent}:{}", part.map(str::to_owned).unwrap_or_else(|| format!("unkeyed:{id}")))
            };

            if delta {
                if event_key.contains(":unkeyed:") {
                    continue;
                }
                let legacy_key = format!("{}:{kind}:{parent}:{}", stream.task, part.unwrap_or(""));
                if stream.final_ids.get(&event_key).is_some_and(|saved| *saved > id)
                    || stream.final_ids.get(&legacy_key).is_some_and(|saved| *saved > id)
                {
                    continue;
                }
                if let Some(existing) = stream.transient.iter_mut().find(|item| item.key == event_key) {
                    let room = 700_000usize.saturating_sub(existing.text.len());
                    if room > 0 {
                        existing.text.push_str(&truncate_utf8(&text, room));
                    }
                    existing.status = status;
                    existing.tool = tool;
                } else {
                    if stream.transient.len() >= 100 {
                        stream.transient.remove(0);
                    }
                    stream.transient.push(CrewStreamEvent {
                        kind: kind.clone(),
                        key: event_key.clone(),
                        text: text.clone(),
                        status: status.clone(),
                        at,
                        author,
                        tool,
                    });
                }
            } else {
                if stream.events.len() >= 100_000 {
                    return Err("Crew activity exceeded its event limit.".into());
                }
                stream.cursor = id;
                durable_events += 1;
                stream.connection_events += 1;
                stream.transient.retain(|item| item.key != event_key);
                if stream.final_ids.len() < 50_000 || stream.final_ids.contains_key(&event_key) {
                    stream.final_ids.insert(event_key.clone(), id);
                }
                stream.events.push(CrewStreamEvent {
                    kind: kind.clone(),
                    key: event_key.clone(),
                    text: text.clone(),
                    status: status.clone(),
                    at,
                    author,
                    tool,
                });
            }

            let legacy_key = format!(
                "{}:{kind}:{parent}:{}",
                stream.task,
                part.map(str::to_owned).unwrap_or_else(|| id.to_string())
            );
            if !text.is_empty() && matches!(kind.as_str(), "user" | "text" | "result") {
                if let Some(previous) = messages.iter_mut().find(|message| message.id == legacy_key) {
                    if delta {
                        let room = 700_000usize.saturating_sub(previous.text.len());
                        if room > 0 {
                            previous.text.push_str(&truncate_utf8(&text, room));
                        }
                    } else {
                        previous.text = text;
                    }
                } else if messages.len() < 10_000 {
                    messages.push(CrewMessage {
                        id: legacy_key.clone(),
                        role: if kind == "user" { "user" } else { "assistant" }.into(),
                        text,
                        task_id: stream.task.clone(),
                    });
                }
            }
            if !delta {
                if matches!(kind.as_str(), "ask" | "status" | "system" | "result" | "error") {
                    lifecycle_changed = true;
                }
                if stream.final_ids.len() < 50_000 || stream.final_ids.contains_key(&legacy_key) {
                    stream.final_ids.insert(legacy_key, id);
                }
            }
        }
        stream.ack = Some(CrewChatAck { generation: stream.generation.clone(), batch });
        self.stream = Some(stream);
        self.messages = messages;
        Ok(StreamOutcome { lifecycle_changed, durable_events, saw_error_frame })
    }
    pub async fn stop_observing(&mut self) {
        if let Some(stream) = self.stream.take() {
            let _ = self.chat(Operation::StreamStop { subscription_id: stream.subscription }).await;
        }
        self.notice = "Stopped observing. Accepted messages and Crew member tasks may continue.".into();
    }
    pub async fn shutdown(&mut self) {
        self.transport.shutdown().await;
    }
    fn persist(&self) -> Result<(), String> {
        let bytes = serde_json::to_vec(&Store { version: 1, records: self.records.clone() })
            .map_err(|_| "Could not encode Crew receipts.")?;
        if bytes.len() > STORE_LIMIT {
            return Err("Crew recovery data exceeded its size limit.".into());
        }
        let parent = self.file.parent().ok_or("Invalid Crew recovery path.")?;
        if std::fs::symlink_metadata(&self.file)
            .is_ok_and(|metadata| !metadata.is_file() || metadata.file_type().is_symlink())
        {
            return Err("Crew recovery path is not a regular file.".into());
        }
        let mut temporary =
            tempfile::NamedTempFile::new_in(parent).map_err(|_| "Could not create Crew recovery data.")?;
        temporary
            .write_all(&bytes)
            .and_then(|()| temporary.as_file().sync_all())
            .map_err(|_| "Could not save the Crew message intent.")?;
        temporary.persist(&self.file).map_err(|_| "Could not commit Crew recovery data.")?;
        #[cfg(unix)]
        std::fs::File::open(parent)
            .and_then(|directory| directory.sync_all())
            .map_err(|_| "Could not sync Crew recovery data.")?;
        Ok(())
    }
}
fn decode_single_answer(raw: &str) -> Result<String, String> {
    if let Ok(parsed) = serde_json::from_str::<BTreeMap<String, Vec<String>>>(raw)
        && let Some(values) = parsed.values().next()
        && let Some(first) = values.first()
    {
        let trimmed = first.trim();
        if !trimmed.is_empty() && trimmed.len() <= 3000 {
            return Ok(trimmed.to_owned());
        }
        return Err("Crew answers must contain 1–3000 UTF-8 bytes.".into());
    }
    let trimmed = raw.trim();
    if !trimmed.is_empty() && trimmed.len() <= 3000 {
        Ok(trimmed.to_owned())
    } else {
        Err("Crew answers must contain 1–3000 UTF-8 bytes.".into())
    }
}
fn chat_error_message(response: &crew_chat::CrewChatResponse) -> String {
    match response.body["code"].as_str() {
        Some("acceptance_unconfirmed") => {
            "Crew may have accepted the message. Its receipt was not confirmed; it will not be resent."
        }
        Some("resync_required") => {
            "Crew activity needs a fresh observation. Poll again to reconnect the read-only stream."
        }
        Some("ask_not_open") => "That Crew question or approval is no longer open.",
        Some("ask_not_found") => "That Crew question or approval could not be found.",
        _ if matches!(response.status, 401 | 403) => {
            "Crew account or member access changed. Connect and verify the recipient again."
        }
        _ => "Crew could not confirm this operation. Check the connection and try a read-only status check.",
    }
    .into()
}
fn truncate_utf8(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_owned();
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}
fn soft_text(value: &Value, limit: usize) -> String {
    match value {
        Value::String(s) => truncate_utf8(s, limit),
        _ => String::new(),
    }
}
fn coerced_text(value: &Value, limit: usize) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => truncate_utf8(s, limit),
        Value::Number(n) => truncate_utf8(&n.to_string(), limit),
        Value::Bool(b) => b.to_string(),
        Value::Array(items) => {
            let flat: Vec<String> = items
                .iter()
                .filter_map(|item| match item {
                    Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_owned()),
                    Value::Array(inner) => {
                        let nested: Vec<&str> =
                            inner.iter().filter_map(|x| x.as_str().map(str::trim)).filter(|s| !s.is_empty()).collect();
                        (!nested.is_empty()).then(|| nested.join(", "))
                    }
                    _ => None,
                })
                .collect();
            if !flat.is_empty() {
                truncate_utf8(&flat.join(", "), limit)
            } else {
                serde_json::to_string(value).map(|s| truncate_utf8(&s, limit)).unwrap_or_default()
            }
        }
        Value::Object(_) => serde_json::to_string(value).map(|s| truncate_utf8(&s, limit)).unwrap_or_default(),
    }
}
fn parse_asks(rows: &[Value], member_id: &str, answered: &HashMap<String, String>) -> Result<Vec<CrewAsk>, String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for item in rows {
        let Some(id) = item["id"].as_str().filter(|id| crew_chat::identifier(id)) else {
            continue;
        };
        if !seen.insert(id) {
            continue;
        }
        if item.get("member_id").and_then(Value::as_str).is_some_and(|m| m != member_id) {
            return Err("Crew ask belongs to another member.".into());
        }
        let state = soft_text(
            item.get("state").filter(|v| v.is_string()).or_else(|| item.get("status")).unwrap_or(&Value::Null),
            64,
        );
        let open = state == "open";
        let local_chosen = answered.get(id).cloned();
        if !open && local_chosen.is_none() {
            continue;
        }
        let text_val = {
            let t = soft_text(&item["text"], 16_384);
            if !t.is_empty() {
                t
            } else {
                let q = soft_text(&item["question"], 16_384);
                if !q.is_empty() { q } else { soft_text(&item["title"], 16_384) }
            }
        };
        if text_val.is_empty() {
            continue;
        }
        let mut options = Vec::new();
        if let Some(raw_opts) = item["options"].as_array() {
            let mut opt_seen = HashSet::new();
            for opt in raw_opts.iter().take(64) {
                let label = if let Some(s) = opt.as_str() {
                    s.trim().to_owned()
                } else {
                    soft_text(&opt["label"], 4_096).trim().to_owned()
                };
                if !label.is_empty() && opt_seen.insert(label.clone()) {
                    options.push(label);
                }
            }
        }
        let kind = soft_text(&item["kind"], 64);
        let title_raw = soft_text(&item["title"], 4_096);
        let title = if !title_raw.is_empty() {
            title_raw
        } else if kind == "capability" || kind == "approval" || kind == "permission" {
            "Approval needed".into()
        } else {
            "Needs your input".into()
        };
        let chosen = if !open {
            let ans = coerced_text(&item["answer"], 4_096);
            if !ans.is_empty() {
                Some(ans)
            } else {
                let out_str = soft_text(&item["outcome"], 256);
                if !out_str.is_empty() { Some(out_str) } else { local_chosen.or_else(|| Some("Answered".into())) }
            }
        } else {
            local_chosen
        };
        out.push(CrewAsk {
            id: id.to_owned(),
            kind,
            title,
            text: text_val,
            options,
            can_answer: open && item["can_answer"] == true && chosen.is_none(),
            can_dismiss: open && item["can_dismiss"] == true && chosen.is_none(),
            chosen,
        });
    }
    Ok(out)
}
fn valid_account(account: &str) -> bool {
    !account.trim().is_empty() && account.len() <= 256 && !account.chars().any(char::is_control)
}
fn bounded_text(value: &Value, limit: usize) -> Result<String, String> {
    if value.is_null() {
        return Ok(String::new());
    }
    value
        .as_str()
        .filter(|text| text.len() <= limit)
        .map(str::to_owned)
        .ok_or_else(|| "Crew returned invalid text.".into())
}
fn valid_crew_avatar_path(value: &str) -> bool {
    let Some(stem) = value.strip_prefix("/crew-avatars/").and_then(|s| s.strip_suffix(".png")) else {
        return false;
    };
    if stem.len() <= 9 || stem.as_bytes().get(stem.len() - 9) != Some(&b'-') {
        return false;
    }
    let (member_part, hash_part) = (&stem[..stem.len() - 9], &stem[stem.len() - 8..]);
    crew_chat::identifier(member_part) && hash_part.bytes().all(|b| b.is_ascii_hexdigit())
}

fn extract_verified_png_b64(raw: &str) -> Option<String> {
    let payload = raw.trim().strip_prefix("data:image/png;base64,").unwrap_or(raw.trim());
    if payload.is_empty() || payload.len() > 360_000 {
        return None;
    }
    let bytes = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, payload).ok()?;
    (crate::onboard::inspect_image_bytes(&bytes).is_some_and(|info| info.format == "PNG")).then(|| payload.to_owned())
}

fn member(value: &Value) -> Result<CrewMember, String> {
    let id = value["id"].as_str().filter(|id| crew_chat::identifier(id)).ok_or("Crew returned an invalid member.")?;
    let optional = |key: &str| {
        let text = soft_text(&value[key], 1_024);
        (!text.is_empty()).then_some(text)
    };
    let archived = value["archived"] == true || value["status"].as_str() == Some("archived");
    let name = optional("name").or_else(|| optional("handle")).unwrap_or_else(|| id.into());
    let shift_task_id = optional("shift_task_id").filter(|s| crew_chat::identifier(s));
    let avatar_url = optional("avatar_url").filter(|u| valid_crew_avatar_path(u));
    let avatar_png_b64 = value
        .get("avatarDataUrl")
        .or_else(|| value.get("avatar_data_url"))
        .or_else(|| value.get("avatar_png_b64"))
        .and_then(Value::as_str)
        .and_then(extract_verified_png_b64);
    Ok(CrewMember {
        id: id.into(),
        name,
        handle: optional("handle"),
        title: optional("title"),
        team: optional("team_display_name").or_else(|| optional("team")),
        avatar_url,
        avatar_png_b64,
        can_message: value["can_message"] == true && !archived,
        archived,
        status: optional("state").or_else(|| optional("status")),
        shift_task_id,
    })
}
fn task(value: &Value, member: &str) -> Result<CrewTask, String> {
    let id = value["id"].as_str().filter(|id| crew_chat::identifier(id)).ok_or("Crew returned an invalid task.")?;
    let member_id = value["member_id"].as_str().map(str::to_owned);
    if member_id.as_deref().is_some_and(|id| id != member) {
        return Err("Crew task belongs to another member.".into());
    }
    let status = soft_text(
        value.get("state").filter(|v| v.is_string()).or_else(|| value.get("status")).unwrap_or(&Value::Null),
        256,
    );
    Ok(CrewTask {
        id: id.into(),
        title: soft_text(&value["title"], 4_096),
        status: if status.is_empty() { "unknown".into() } else { status },
        member_id,
        result_ready: value["result_ready"] == true,
    })
}
fn status_notice(state: CrewState) -> &'static str {
    match state {
        CrewState::Ready => "Crew account verified. Choose a recipient before sending.",
        CrewState::SigningIn => {
            "Complete sign-in in the Crew connector window. Checking status does not send messages."
        }
        CrewState::Loading => "Loading the independent Crew connection…",
        CrewState::SignedOut | CrewState::SessionExpired => "Connect Crew to sign in; your draft is kept.",
        CrewState::SignInCancelled => "Crew sign-in was cancelled. Your draft and stored receipts are unchanged.",
        CrewState::AccessRequired => "Your account needs Crew access. Your draft is kept.",
        CrewState::Unsupported => "This computer does not support the native Crew connector.",
        CrewState::Error => "Crew connection is unavailable. Reconnect to verify the account.",
    }
}
fn read_records(file: &Path, root: &Path) -> Result<Vec<CrewRecord>, String> {
    let metadata = match std::fs::symlink_metadata(file) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err("Could not read Crew recovery data.".into()),
    };
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > STORE_LIMIT as u64 {
        return Err("Crew recovery data is invalid. It was left unchanged.".into());
    }
    let mut bytes = Vec::new();
    std::fs::File::open(file)
        .map_err(|_| "Could not open Crew recovery data.")?
        .take((STORE_LIMIT + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|_| "Could not read Crew recovery data.")?;
    if bytes.len() > STORE_LIMIT {
        return Err("Crew recovery data exceeded its limit.".into());
    }
    let store: Store =
        serde_json::from_slice(&bytes).map_err(|_| "Crew recovery data is damaged. It was left unchanged.")?;
    let mut ids = HashSet::new();
    if store.version != 1
        || store.records.len() > MAX_RECORDS
        || store.records.iter().any(|record| {
            !ids.insert(&record.client_id)
                || !crew_chat::identifier(&record.client_id)
                || !crew_chat::identifier(&record.member_id)
                || !valid_account(&record.account)
                || record.project_root != root.to_string_lossy()
                || record.text.len() > 16000
                || record.receipt.is_some_and(|id| !(1..=9_007_199_254_740_991).contains(&id))
        })
    {
        return Err("Crew recovery data does not match this project. It was left unchanged.".into());
    }
    Ok(store.records)
}

#[cfg(test)]
mod tests;
