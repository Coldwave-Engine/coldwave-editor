//! Window-bound requests; missing windows, cancellation and timeout all fail closed.
use super::tool::Call;
use ide_core::{IdeError, IdeEvent, IdeResult, event::McpUiRequest};
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use tokio::sync::oneshot;

#[derive(Default)]
pub struct Requests(Mutex<State>);
#[derive(Default)]
struct State {
    ready: HashSet<String>,
    pending: HashMap<u32, Pending>,
}
struct Pending {
    window: String,
    answer: oneshot::Sender<Result<(bool, Option<String>), String>>,
}
impl Requests {
    pub fn set_ready(&self, window: &str, ready: bool) {
        if ready {
            self.0.lock().ready.insert(window.into());
        } else {
            self.forget_window(window);
        }
    }
    pub fn forget_window(&self, window: &str) {
        let mut state = self.0.lock();
        state.ready.remove(window);
        state.pending.retain(|_, p| p.window != window);
    }
    pub fn answer(&self, window: &str, id: u32, allow: bool, error: Option<String>) -> IdeResult<()> {
        self.answer_data(window, id, allow, None, error)
    }
    pub fn answer_data(
        &self,
        window: &str,
        id: u32,
        allow: bool,
        data: Option<String>,
        error: Option<String>,
    ) -> IdeResult<()> {
        if data.as_ref().is_some_and(|s| s.len() > 1 << 20) || error.as_ref().is_some_and(|s| s.len() > 4096) {
            return Err(IdeError::invalid("MCP response exceeds the size limit"));
        }
        let mut state = self.0.lock();
        if !state.pending.get(&id).is_some_and(|p| p.window == window) {
            return Err(IdeError::invalid("MCP request expired or belongs to another window"));
        }
        let pending = state.pending.remove(&id).unwrap();
        let _ = pending.answer.send(error.map_or(Ok((allow, data)), Err));
        Ok(())
    }
    /// Whether `window` answers requests (a project loaded for MCP alone has no window).
    pub(super) fn window_ready(&self, window: &str) -> bool {
        self.0.lock().ready.contains(window)
    }

    pub(super) async fn ask(&self, call: &Call, request: McpUiRequest) -> IdeResult<()> {
        self.ask_data(call, request).await.map(|_| ())
    }
    pub(super) async fn ask_data(&self, call: &Call, request: McpUiRequest) -> IdeResult<Option<String>> {
        let id = super::tool::request_id().0;
        let (tx, rx) = oneshot::channel();
        {
            let mut state = self.0.lock();
            if !state.ready.contains(call.window()) {
                return Err(IdeError::unavailable("MCP request denied: no project window is available"));
            }
            state.pending.insert(id, Pending { window: call.window.clone(), answer: tx });
        }
        struct Close<'a>(&'a Requests, &'a Call, u32);
        impl Drop for Close<'_> {
            fn drop(&mut self) {
                self.0.0.lock().pending.remove(&self.2);
                self.1.project.sink.emit(IdeEvent::McpRequestClosed { id: self.2 });
            }
        }
        let _close = Close(self, call, id);
        call.project.sink.emit(IdeEvent::McpRequest { id, request });
        let result = tokio::select! {
            result = rx => result.map_err(|_| IdeError::unavailable("MCP request denied: project window closed"))?,
            _ = tokio::time::sleep(std::time::Duration::from_secs(180)) => return Err(IdeError::unavailable("MCP request denied: confirmation timed out")),
            _ = call.cancel.cancelled() => return Err(IdeError::cancelled()),
        };
        match result {
            Ok((true, data)) => Ok(data),
            Ok((false, _)) => Err(IdeError::invalid("MCP request denied by the user")),
            Err(message) => Err(IdeError::unavailable(message)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn pending(
        requests: &Requests,
        id: u32,
        window: &str,
    ) -> oneshot::Receiver<Result<(bool, Option<String>), String>> {
        let (tx, rx) = oneshot::channel();
        requests.0.lock().pending.insert(id, Pending { window: window.into(), answer: tx });
        rx
    }
    #[test]
    fn data_replies_are_window_owned_and_single_use() {
        let requests = Requests::default();
        let mut rx = pending(&requests, 1, "owner");
        assert!(requests.answer_data("other", 1, true, Some("{}".into()), None).is_err());
        requests.answer_data("owner", 1, true, Some("{\"rows\":1}".into()), None).unwrap();
        assert_eq!(rx.try_recv().unwrap().unwrap(), (true, Some("{\"rows\":1}".into())));
        assert!(requests.answer_data("owner", 1, true, Some("{}".into()), None).is_err());
    }
    #[test]
    fn oversized_reply_does_not_consume_request_and_closing_window_drops_it() {
        let requests = Requests::default();
        let mut rx = pending(&requests, 2, "owner");
        assert!(requests.answer_data("owner", 2, true, Some("x".repeat((1 << 20) + 1)), None).is_err());
        assert!(requests.0.lock().pending.contains_key(&2));
        requests.forget_window("owner");
        assert!(matches!(rx.try_recv(), Err(oneshot::error::TryRecvError::Closed)));
    }
}
