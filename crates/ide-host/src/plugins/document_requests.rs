//! Direct window replies for synchronous plugin document requests. Replies never enter the actor.
use super::api::PluginApi;
use super::{PluginEvent, PluginEventSink, PluginHost};
use ide_core::error::ErrorKind;
use ide_core::{CancellationToken, IdeError, IdeResult};
use ide_plugin::HostError;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, sync_channel};
use std::time::{Duration, Instant};

const MAX_BYTES: usize = 1 << 20;
const MAX_PENDING: usize = 256;
const MAX_PER_WINDOW: usize = 32;
const MAX_WAIT: Duration = Duration::from_secs(30);

type Answer = Result<String, HostError>;
struct Pending {
    plugin: String,
    client: String,
    answer: SyncSender<Answer>,
}

#[derive(Default)]
pub(super) struct Requests {
    pending: Mutex<HashMap<String, Pending>>,
}

struct Ticket<'a> {
    requests: &'a Requests,
    sink: &'a dyn PluginEventSink,
    id: String,
    answers: Receiver<Answer>,
}

impl Requests {
    fn begin<'a>(&'a self, plugin: &str, client: &str, sink: &'a dyn PluginEventSink) -> Result<Ticket<'a>, HostError> {
        let mut pending = self.pending.lock();
        if pending.len() >= MAX_PENDING
            || pending.values().filter(|p| p.plugin == plugin && p.client == client).count() >= MAX_PER_WINDOW
        {
            return Err(HostError::Invalid("too many pending document requests".into()));
        }
        let id = format!("document-{}", uuid::Uuid::new_v4());
        let (answer, answers) = sync_channel(1);
        pending.insert(id.clone(), Pending { plugin: plugin.into(), client: client.into(), answer });
        Ok(Ticket { requests: self, sink, id, answers })
    }

    fn reply(
        &self,
        client: &str,
        plugin: &str,
        request: &str,
        result: Option<String>,
        error: Option<String>,
    ) -> IdeResult<()> {
        let answer = match (result, error) {
            (Some(value), None) if value.len() <= MAX_BYTES => Ok(value),
            (None, Some(error)) if error.len() <= MAX_BYTES => Err(HostError::Failed(error)),
            _ => return Err(IdeError::invalid("expected exactly one document result or error of at most 1 MiB")),
        };
        let mut pending = self.pending.lock();
        let entry = pending.get(request).ok_or_else(|| IdeError::not_found("document request is stale or closed"))?;
        if entry.client != client || entry.plugin != plugin {
            return Err(IdeError::new(
                ErrorKind::PermissionDenied,
                "document request belongs to another window or plugin",
            ));
        }
        let entry = pending.remove(request).expect("checked pending request");
        drop(pending);
        entry.answer.send(answer).map_err(|_| IdeError::not_found("document request is stale or closed"))
    }

    fn cancel(&self, id: &str, sink: &dyn PluginEventSink) {
        let entry = self.pending.lock().remove(id);
        if let Some(entry) = entry {
            sink.emit(
                Some(&entry.client),
                PluginEvent::DocumentRequestCancelled { plugin_id: entry.plugin, request_id: id.into() },
            );
        }
    }

    pub(super) fn withdraw(&self, plugin: Option<&str>, client: Option<&str>, sink: &dyn PluginEventSink) {
        let entries: Vec<_> = {
            let mut pending = self.pending.lock();
            let ids: Vec<_> = pending
                .iter()
                .filter(|(_, entry)| {
                    plugin.is_none_or(|value| value == entry.plugin) && client.is_none_or(|value| value == entry.client)
                })
                .map(|(id, _)| id.clone())
                .collect();
            ids.into_iter().filter_map(|id| pending.remove(&id).map(|entry| (id, entry))).collect()
        };
        for (request_id, entry) in entries {
            sink.emit(
                Some(&entry.client),
                PluginEvent::DocumentRequestCancelled { plugin_id: entry.plugin, request_id },
            );
        }
    }
}

impl Ticket<'_> {
    fn wait(self, cancel: &CancellationToken, timeout: Duration) -> Answer {
        let deadline = Instant::now() + timeout.min(MAX_WAIT);
        loop {
            if cancel.is_cancelled() {
                return Err(HostError::Cancelled);
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(HostError::Failed("document request timed out".into()));
            }
            match self.answers.recv_timeout(remaining.min(Duration::from_millis(50))) {
                Ok(answer) => return if cancel.is_cancelled() { Err(HostError::Cancelled) } else { answer },
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Err(HostError::Cancelled),
            }
        }
    }
}

impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        self.requests.cancel(&self.id, self.sink);
    }
}

impl PluginApi {
    pub(super) fn request_document(
        &self,
        client: Option<&str>,
        view: &str,
        target: Option<&str>,
        request: String,
        cancel: &CancellationToken,
        timeout: Duration,
    ) -> Answer {
        let client = client.ok_or_else(|| HostError::Invalid("document requests require an invoking window".into()))?;
        if request.len() > MAX_BYTES
            || view.is_empty()
            || view.len() > 128
            || view.chars().any(char::is_control)
            || target.is_some_and(|value| value.is_empty() || value.len() > 256 || value.chars().any(char::is_control))
        {
            return Err(HostError::Invalid("invalid or oversized document request".into()));
        }
        let declared = [super::ui_points::VIEWS, super::ui_points::CUSTOM_EDITORS]
            .iter()
            .any(|point| self.shared.ui.items(point, Some(self.pkg.id())).iter().any(|item| item.key == view));
        if !declared {
            return Err(HostError::NotFound(format!("the plugin declares no view {view:?}")));
        }
        if timeout.is_zero() {
            return Err(HostError::Failed("document request timed out".into()));
        }
        let ticket = {
            let closed = self.shared.closed_clients.lock();
            let blocked = self.shared.prompts_blocked.lock();
            if cancel.is_cancelled() || closed.contains(client) || blocked.contains(self.pkg.id()) {
                return Err(HostError::Cancelled);
            }
            let ticket = self.shared.document_requests.begin(self.pkg.id(), client, self.shared.sink.as_ref())?;
            self.shared.sink.emit(
                Some(client),
                PluginEvent::DocumentRequest {
                    plugin_id: self.pkg.id().into(),
                    request_id: ticket.id.clone(),
                    view: view.into(),
                    target: target.map(str::to_owned),
                    request,
                },
            );
            ticket
        };
        ticket.wait(cancel, timeout)
    }
}

impl PluginHost {
    /// Completes the originating window's request without queueing behind its plugin actor.
    pub fn document_reply(
        &self,
        client: &str,
        plugin: &str,
        request: &str,
        result: Option<String>,
        error: Option<String>,
    ) -> IdeResult<()> {
        self.shared.document_requests.reply(client, plugin, request, result, error)
    }
}

#[cfg(test)]
mod tests {
    use super::super::api::Shared;
    use super::*;
    use ide_extension::{Manifest, Package, UiContribution};
    use ide_plugin::HostApi;
    use std::sync::{Arc, mpsc};

    type Events = Vec<(Option<String>, PluginEvent)>;
    fn recording(events: &Mutex<Events>) -> impl PluginEventSink + '_ {
        move |client: Option<&str>, event: PluginEvent| events.lock().push((client.map(str::to_owned), event))
    }

    #[test]
    fn replies_require_the_exact_window_plugin_and_live_id_without_consuming_wrong_replies() {
        let requests = Requests::default();
        let events = Mutex::new(Vec::new());
        let sink = recording(&events);
        let ticket = requests.begin("owner", "main", &sink).unwrap();
        let id = ticket.id.clone();
        for (window, plugin) in [("other", "owner"), ("main", "other")] {
            assert_eq!(
                requests.reply(window, plugin, &id, Some("wrong".into()), None).unwrap_err().kind,
                ErrorKind::PermissionDenied
            );
        }
        assert!(requests.reply("main", "owner", &id, None, None).is_err());
        assert!(requests.reply("main", "owner", &id, Some("both".into()), Some("both".into())).is_err());
        assert!(requests.reply("main", "owner", &id, Some("é".repeat(MAX_BYTES / 2 + 1)), None).is_err());
        assert!(requests.reply("main", "owner", &id, None, Some("x".repeat(MAX_BYTES + 1))).is_err());
        requests.reply("main", "owner", &id, Some(String::new()), None).unwrap();
        assert_eq!(ticket.wait(&CancellationToken::new(), Duration::from_secs(1)), Ok(String::new()));
        assert!(events.lock().is_empty());
        assert_eq!(
            requests.reply("main", "owner", &id, Some("late".into()), None).unwrap_err().kind,
            ErrorKind::NotFound
        );
    }

    #[test]
    fn cancellation_timeout_and_abandonment_release_waiters_and_emit_scoped_cancellation() {
        let requests = Requests::default();
        let events = Mutex::new(Vec::new());
        let sink = recording(&events);
        let ticket = requests.begin("owner", "main", &sink).unwrap();
        let id = ticket.id.clone();
        let token = CancellationToken::new();
        token.cancel();
        assert_eq!(ticket.wait(&token, MAX_WAIT), Err(HostError::Cancelled));
        assert_eq!(
            events.lock()[0],
            (
                Some("main".into()),
                PluginEvent::DocumentRequestCancelled { plugin_id: "owner".into(), request_id: id.clone() }
            )
        );
        let ticket = requests.begin("owner", "second", &sink).unwrap();
        assert!(matches!(ticket.wait(&CancellationToken::new(), Duration::ZERO), Err(HostError::Failed(_))));
        drop(requests.begin("owner", "third", &sink).unwrap());
        assert_eq!(events.lock().len(), 3);
        assert!(requests.pending.lock().is_empty());
        assert!(requests.reply("main", "owner", &id, Some("late".into()), None).is_err());
    }

    #[test]
    fn plugin_and_window_shutdown_only_cancel_their_own_requests() {
        let requests = Requests::default();
        let events = Mutex::new(Vec::new());
        let sink = recording(&events);
        let first = requests.begin("one", "main", &sink).unwrap();
        let second = requests.begin("one", "second", &sink).unwrap();
        let other = requests.begin("two", "second", &sink).unwrap();
        requests.withdraw(None, Some("main"), &sink);
        assert_eq!(first.wait(&CancellationToken::new(), MAX_WAIT), Err(HostError::Cancelled));
        requests.withdraw(Some("one"), None, &sink);
        assert_eq!(second.wait(&CancellationToken::new(), MAX_WAIT), Err(HostError::Cancelled));
        assert_eq!(requests.pending.lock().len(), 1);
        requests.reply("second", "two", &other.id, None, Some("frame closed".into())).unwrap();
        assert_eq!(other.wait(&CancellationToken::new(), MAX_WAIT), Err(HostError::Failed("frame closed".into())));
        assert_eq!(events.lock().len(), 2);
    }

    #[test]
    fn pending_requests_are_bounded_per_window_and_globally_and_capacity_is_reusable() {
        let requests = Requests::default();
        let sink = |_: Option<&str>, _: PluginEvent| {};
        let mut tickets = Vec::new();
        for _ in 0..MAX_PER_WINDOW {
            tickets.push(requests.begin("owner", "main", &sink).unwrap());
        }
        assert!(requests.begin("owner", "main", &sink).is_err());
        for i in MAX_PER_WINDOW..MAX_PENDING {
            tickets.push(requests.begin("owner", &format!("window-{i}"), &sink).unwrap());
        }
        assert!(requests.begin("other", "other", &sink).is_err());
        drop(tickets.pop());
        tickets.push(requests.begin("other", "other", &sink).unwrap());
        drop(tickets);
        assert!(requests.pending.lock().is_empty());
    }

    fn api() -> (PluginApi, mpsc::Receiver<(Option<String>, PluginEvent)>) {
        let (send, events) = mpsc::channel();
        let shared = Shared::new(
            Arc::new(move |client: Option<&str>, event: PluginEvent| {
                send.send((client.map(str::to_owned), event)).unwrap();
            }),
            std::path::PathBuf::from("/unused-document-test"),
            Arc::default(),
            ide_extension::UiStore::new(),
            Arc::default(),
            Arc::new(ide_extension::ExtensionRegistry::new()),
        );
        let manifest = Manifest::parse(
            "id = \"document.test\"\nname = \"Document\"\nversion = \"1.0.0\"\nengines.openidea = \"^1.6\"\n",
        )
        .unwrap();
        (PluginApi { pkg: Package::new(manifest, "/unused-document-test".into()), shared }, events)
    }

    #[test]
    fn dispatch_preserves_exact_target_and_direct_reply_unblocks_the_waiting_plugin_call() {
        let (api, events) = api();
        let _view = api.shared.ui.insert(UiContribution {
            plugin_id: api.pkg.id().into(),
            point: super::super::ui_points::CUSTOM_EDITORS.into(),
            key: "canvas".into(),
            decl: serde_json::json!({}),
        });
        for target in [None, Some("generation:1/frame:2")] {
            std::thread::scope(|scope| {
                let worker = scope.spawn(|| {
                    api.request_document_view(
                        Some("main"),
                        "canvas",
                        target,
                        "{\"operation\":\"read\"}".into(),
                        &CancellationToken::new(),
                        MAX_WAIT,
                    )
                });
                let (client, event) = events.recv_timeout(Duration::from_secs(1)).unwrap();
                assert_eq!(client.as_deref(), Some("main"));
                let PluginEvent::DocumentRequest { plugin_id, request_id, view, target: actual, request } = event
                else {
                    panic!("request event")
                };
                assert_eq!(
                    (plugin_id.as_str(), view.as_str(), actual.as_deref(), request.as_str()),
                    ("document.test", "canvas", target, "{\"operation\":\"read\"}")
                );
                api.shared
                    .document_requests
                    .reply("main", &plugin_id, &request_id, Some("exact frame".into()), None)
                    .unwrap();
                assert_eq!(worker.join().unwrap(), Ok("exact frame".into()));
            });
        }
        assert!(events.try_recv().is_err());
    }

    #[test]
    fn dispatch_rejects_unowned_views_windowless_oversized_and_pre_cancelled_requests() {
        let (api, events) = api();
        let _other = api.shared.ui.insert(UiContribution {
            plugin_id: "other".into(),
            point: super::super::ui_points::CUSTOM_EDITORS.into(),
            key: "canvas".into(),
            decl: serde_json::json!({}),
        });
        let token = CancellationToken::new();
        assert!(matches!(
            api.request_document_view(Some("main"), "canvas", None, "{}".into(), &token, MAX_WAIT),
            Err(HostError::NotFound(_))
        ));
        let _own = api.shared.ui.insert(UiContribution {
            plugin_id: api.pkg.id().into(),
            point: super::super::ui_points::CUSTOM_EDITORS.into(),
            key: "canvas".into(),
            decl: serde_json::json!({}),
        });
        assert!(matches!(
            api.request_document_view(None, "canvas", None, "{}".into(), &token, MAX_WAIT),
            Err(HostError::Invalid(_))
        ));
        assert!(matches!(
            api.request_document_view(Some("main"), "canvas", None, "é".repeat(MAX_BYTES / 2 + 1), &token, MAX_WAIT),
            Err(HostError::Invalid(_))
        ));
        api.shared.forget_client("closed");
        assert_eq!(
            api.request_document_view(Some("closed"), "canvas", None, "{}".into(), &token, MAX_WAIT),
            Err(HostError::Cancelled)
        );
        api.shared.block_prompts(api.pkg.id());
        assert_eq!(
            api.request_document_view(Some("main"), "canvas", None, "{}".into(), &token, MAX_WAIT),
            Err(HostError::Cancelled)
        );
        api.shared.allow_prompts(api.pkg.id());
        token.cancel();
        assert_eq!(
            api.request_document_view(Some("main"), "canvas", None, "{}".into(), &token, MAX_WAIT),
            Err(HostError::Cancelled)
        );
        assert!(events.try_recv().is_err());
    }

    #[test]
    fn closing_the_window_cancels_the_running_call_and_old_ids_cannot_target_a_reopened_window() {
        let (api, events) = api();
        let _view = api.shared.ui.insert(UiContribution {
            plugin_id: api.pkg.id().into(),
            point: super::super::ui_points::CUSTOM_EDITORS.into(),
            key: "canvas".into(),
            decl: serde_json::json!({}),
        });
        std::thread::scope(|scope| {
            let worker = scope.spawn(|| {
                api.request_document_view(
                    Some("main"),
                    "canvas",
                    None,
                    "{}".into(),
                    &CancellationToken::new(),
                    MAX_WAIT,
                )
            });
            let (_, PluginEvent::DocumentRequest { request_id, .. }) =
                events.recv_timeout(Duration::from_secs(1)).unwrap()
            else {
                panic!("request")
            };
            api.shared.forget_client("main");
            assert_eq!(worker.join().unwrap(), Err(HostError::Cancelled));
            assert!(
                matches!(events.recv_timeout(Duration::from_secs(1)).unwrap(), (Some(window), PluginEvent::DocumentRequestCancelled { .. }) if window == "main")
            );
            api.shared.reopen_client("main");
            assert!(
                api.shared
                    .document_requests
                    .reply("main", api.pkg.id(), &request_id, Some("stale".into()), None)
                    .is_err()
            );
        });
    }

    #[test]
    fn in_flight_token_cancellation_and_plugin_stop_wake_the_actor_and_cancel_only_its_frame_request() {
        for stop_plugin in [false, true] {
            let (api, events) = api();
            let _view = api.shared.ui.insert(UiContribution {
                plugin_id: api.pkg.id().into(),
                point: super::super::ui_points::CUSTOM_EDITORS.into(),
                key: "canvas".into(),
                decl: serde_json::json!({}),
            });
            let token = CancellationToken::new();
            std::thread::scope(|scope| {
                let worker = scope.spawn(|| {
                    api.request_document_view(
                        Some("main"),
                        "canvas",
                        Some("generation/frame"),
                        "{}".into(),
                        &token,
                        MAX_WAIT,
                    )
                });
                let (_, PluginEvent::DocumentRequest { request_id, .. }) =
                    events.recv_timeout(Duration::from_secs(1)).unwrap()
                else {
                    panic!("request")
                };
                if stop_plugin {
                    api.shared.block_prompts(api.pkg.id());
                } else {
                    token.cancel();
                }
                assert_eq!(worker.join().unwrap(), Err(HostError::Cancelled));
                assert_eq!(
                    events.recv_timeout(Duration::from_secs(1)).unwrap(),
                    (
                        Some("main".into()),
                        PluginEvent::DocumentRequestCancelled {
                            plugin_id: api.pkg.id().into(),
                            request_id: request_id.clone()
                        }
                    )
                );
                assert!(
                    api.shared
                        .document_requests
                        .reply("main", api.pkg.id(), &request_id, Some("late".into()), None)
                        .is_err()
                );
                assert!(api.shared.document_requests.pending.lock().is_empty());
            });
        }
    }

    #[test]
    fn preserved_component_activates_and_renders_with_the_real_newer_host_runtime() {
        let (api, _events) = api();
        let engine = ide_plugin::PluginEngine::new().unwrap();
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../ide-plugin/tests/fixtures/hello/dist/plugin.wasm");
        let component = engine.compile(&path).unwrap();
        let version = engine.check_component(&component).unwrap().unwrap();
        ide_plugin::check_api(&version, &ide_plugin::host_api()).unwrap();
        let mut runtime = ide_plugin::Runtime::instantiate(
            &engine,
            &component,
            ide_plugin::RuntimeSetup {
                plugin_id: api.pkg.id().into(),
                version: "1.0.0".into(),
                granted: Vec::new(),
                subject: ide_extension::ledger::Subject::Installed(api.pkg.id().into()),
                host: Arc::new(api),
                limits: ide_plugin::Limits::default(),
            },
        )
        .unwrap();
        runtime.activate().unwrap();
        let view = runtime.render_view("greetings", None, ide_plugin::Invocation::default()).unwrap();
        assert_eq!(view.status.as_deref(), Some("3 languages"));
    }

    #[test]
    fn events_use_the_existing_type_discriminant_and_preserve_optional_targets() {
        let event = PluginEvent::DocumentRequest {
            plugin_id: "owner".into(),
            request_id: "id".into(),
            view: "canvas".into(),
            target: None,
            request: "{}".into(),
        };
        let json = serde_json::to_value(event).unwrap();
        assert_eq!(json["type"], "documentRequest");
        assert_eq!(json["pluginId"], "owner");
        assert_eq!(json["requestId"], "id");
        assert!(json["target"].is_null());
    }
}
