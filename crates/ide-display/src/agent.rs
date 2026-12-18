//! Agent-only lease and receipt lane. Transport labels are never authority.
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AgentError {
    Invalid,
    Stale,
    Revoked,
    Cancelled,
    Unavailable,
    Transport,
    Native,
}
pub type AgentResult<T> = Result<T, AgentError>;
pub type AgentGuard = Arc<dyn Fn() -> AgentResult<()> + Send + Sync>;
pub type AgentSink = Arc<dyn Fn(AgentEvent) -> AgentResult<()> + Send + Sync>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AgentIdentity {
    pub owner: String,
    pub project_session_id: String,
    pub session_id: String,
    pub provider_id: String,
    pub target_id: String,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AgentFrame {
    pub control_epoch: u32,
    pub geometry_revision: u32,
    pub frame_sequence: u32,
    pub width: u32,
    pub height: u32,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AgentSnapshot {
    pub identity: AgentIdentity,
    pub lease_id: u64,
    pub scope_epoch: u32,
    pub frame: AgentFrame,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum AgentAction {
    Click { x: f64, y: f64 },
    Scroll { x: f64, y: f64 },
    Text,
    Key,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AgentPhase {
    Pending,
    Completed,
    Failed,
}
#[derive(Clone, Debug, PartialEq)]
pub struct AgentEvent {
    pub snapshot: AgentSnapshot,
    pub event_sequence: u32,
    pub action_id: String,
    pub action: AgentAction,
    pub phase: AgentPhase,
}
#[derive(Clone, Debug, PartialEq)]
pub struct AgentReceipt {
    pub snapshot: AgentSnapshot,
    pub action_id: String,
    pub phase: AgentPhase,
}
struct Lease {
    id: u64,
    scope_epoch: u32,
    active: AtomicBool,
    sequence: AtomicU32,
    sink: AgentSink,
}
#[derive(Default)]
struct State {
    frame: Option<AgentFrame>,
    lease: Option<Arc<Lease>>,
    last_granted_control_epoch: Option<u32>,
    consumed_frame: Option<u32>,
}
pub struct AgentGate {
    identity: AgentIdentity,
    authority: AgentGuard,
    state: Mutex<State>,
    lane: Mutex<()>,
    revision: AtomicU64,
}
impl AgentFrame {
    fn valid(self) -> bool {
        self.control_epoch > 0
            && self.geometry_revision > 0
            && self.frame_sequence > 0
            && self.width > 0
            && self.height > 0
            && self.width <= 16384
            && self.height <= 16384
    }
}
impl AgentAction {
    fn valid(self) -> bool {
        match self {
            Self::Click { x, y } | Self::Scroll { x, y } => {
                x.is_finite() && y.is_finite() && (0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y)
            }
            Self::Text | Self::Key => true,
        }
    }
}
impl AgentGate {
    pub fn new(identity: AgentIdentity, authority: AgentGuard) -> AgentResult<Arc<Self>> {
        if [
            &identity.owner,
            &identity.project_session_id,
            &identity.session_id,
            &identity.provider_id,
            &identity.target_id,
        ]
        .iter()
        .any(|s| s.is_empty() || s.len() > 512)
        {
            return Err(AgentError::Invalid);
        }
        Ok(Arc::new(Self {
            identity,
            authority,
            state: Mutex::new(State::default()),
            lane: Mutex::new(()),
            revision: AtomicU64::new(0),
        }))
    }
    /// Called only with backend-issued frame/control metadata, never request metadata.
    pub fn observe(&self, frame: AgentFrame) -> AgentResult<()> {
        if !frame.valid() {
            return Err(AgentError::Invalid);
        }
        (self.authority)()?;
        let mut state = self.state.lock().map_err(|_| AgentError::Unavailable)?;
        if let Some(old) = state.frame {
            if frame.control_epoch < old.control_epoch
                || frame.frame_sequence < old.frame_sequence
                || frame.geometry_revision < old.geometry_revision
                || (frame.frame_sequence == old.frame_sequence
                    && (frame.geometry_revision != old.geometry_revision
                        || frame.width != old.width
                        || frame.height != old.height))
            {
                return Err(AgentError::Stale);
            }
            if frame.control_epoch != old.control_epoch
                && let Some(lease) = state.lease.take()
            {
                lease.active.store(false, Ordering::SeqCst);
            }
        }
        state.frame = Some(frame);
        Ok(())
    }
    /// UI-only grant. The caller must advance the real native control epoch first.
    pub fn human_grant(
        self: &Arc<Self>,
        expected: AgentFrame,
        scope_epoch: u32,
        sink: AgentSink,
    ) -> AgentResult<AgentSnapshot> {
        let fence = self.revoke()?;
        let _lane = self.lane.lock().map_err(|_| AgentError::Unavailable)?;
        (self.authority)()?;
        let mut state = self.state.lock().map_err(|_| AgentError::Unavailable)?;
        if self.revision.load(Ordering::SeqCst) != fence
            || state.frame != Some(expected)
            || state.last_granted_control_epoch.is_some_and(|old| expected.control_epoch <= old)
        {
            return Err(AgentError::Stale);
        }
        let lease = Arc::new(Lease {
            id: fence,
            scope_epoch,
            active: AtomicBool::new(true),
            sequence: AtomicU32::new(0),
            sink,
        });
        state.last_granted_control_epoch = Some(expected.control_epoch);
        state.consumed_frame = None;
        state.lease = Some(lease);
        Ok(AgentSnapshot { identity: self.identity.clone(), lease_id: fence, scope_epoch, frame: expected })
    }
    /// Invalidate before waiting on either input lane. Safe from a native authority check.
    pub fn revoke(&self) -> AgentResult<u64> {
        let revision = increment_u64(&self.revision)?;
        let mut state = self.state.lock().map_err(|_| AgentError::Unavailable)?;
        if let Some(lease) = state.lease.take() {
            lease.active.store(false, Ordering::SeqCst);
        }
        Ok(revision)
    }
    /// Revoke immediately, then drain in-flight agent work before running human work.
    /// Native adapters must always acquire this lane before their own session lane.
    pub fn human<T>(&self, operation: impl FnOnce() -> AgentResult<T>) -> AgentResult<T> {
        self.revoke()?;
        let _lane = self.lane.lock().map_err(|_| AgentError::Unavailable)?;
        (self.authority)()?;
        self.revoke()?;
        operation()
    }
    pub fn snapshot(&self) -> AgentResult<AgentSnapshot> {
        (self.authority)()?;
        let state = self.state.lock().map_err(|_| AgentError::Unavailable)?;
        let lease = state.lease.as_ref().filter(|l| l.active.load(Ordering::SeqCst)).ok_or(AgentError::Revoked)?;
        Ok(AgentSnapshot {
            identity: self.identity.clone(),
            lease_id: lease.id,
            scope_epoch: lease.scope_epoch,
            frame: state.frame.ok_or(AgentError::Stale)?,
        })
    }
    fn check(&self, expected: &AgentSnapshot, lease: &Lease, cancelled: &AgentGuard) -> AgentResult<()> {
        cancelled()?;
        if !lease.active.load(Ordering::SeqCst) {
            return Err(AgentError::Revoked);
        }
        (self.authority)()?;
        if expected.identity != self.identity
            || expected.lease_id != lease.id
            || expected.scope_epoch != lease.scope_epoch
        {
            return Err(AgentError::Stale);
        }
        let state = self.state.lock().map_err(|_| AgentError::Unavailable)?;
        // Once admitted, capture ACKs may advance without changing input coordinates.
        if state.frame.is_none_or(|frame| {
            frame.control_epoch != expected.frame.control_epoch
                || frame.geometry_revision != expected.frame.geometry_revision
                || frame.width != expected.frame.width
                || frame.height != expected.frame.height
                || frame.frame_sequence < expected.frame.frame_sequence
        }) || state.lease.as_ref().is_none_or(|l| l.id != lease.id)
        {
            return Err(AgentError::Stale);
        }
        Ok(())
    }
    fn emit(
        lease: &Lease,
        snapshot: &AgentSnapshot,
        action_id: &str,
        action: AgentAction,
        phase: AgentPhase,
    ) -> AgentResult<()> {
        let sequence = increment_u32(&lease.sequence)?;
        (lease.sink)(AgentEvent {
            snapshot: snapshot.clone(),
            event_sequence: sequence,
            action_id: action_id.into(),
            action,
            phase,
        })
    }
    /// Native dispatch receives the SAME guard used for receipts. Check it before each effect.
    pub fn run(
        self: &Arc<Self>,
        expected: AgentSnapshot,
        action: AgentAction,
        cancelled: AgentGuard,
        dispatch: impl FnOnce(AgentGuard) -> AgentResult<()>,
    ) -> AgentResult<AgentReceipt> {
        if !action.valid() {
            return Err(AgentError::Invalid);
        }
        let _lane = self.lane.lock().map_err(|_| AgentError::Unavailable)?;
        let lease = self.state.lock().map_err(|_| AgentError::Unavailable)?.lease.clone().ok_or(AgentError::Revoked)?;
        self.check(&expected, &lease, &cancelled)?;
        {
            let mut state = self.state.lock().map_err(|_| AgentError::Unavailable)?;
            // Exact snapshot admission and consumption share the observation lock.
            if state.frame != Some(expected.frame)
                || state.lease.as_ref().is_none_or(|current| current.id != lease.id)
                || !lease.active.load(Ordering::SeqCst)
                || state.consumed_frame.is_some_and(|n| expected.frame.frame_sequence <= n)
            {
                return Err(AgentError::Stale);
            }
            state.consumed_frame = Some(expected.frame.frame_sequence);
        }
        let gate = self.clone();
        let observed = expected.clone();
        let live = lease.clone();
        let guard: AgentGuard = Arc::new(move || gate.check(&observed, &live, &cancelled));
        guard()?;
        let action_id = format!("display-{}-{}", lease.id, expected.frame.frame_sequence);
        if Self::emit(&lease, &expected, &action_id, action, AgentPhase::Pending).is_err() {
            self.revoke()?;
            return Err(AgentError::Transport);
        }
        let result = guard().and_then(|()| dispatch(guard.clone())).and_then(|()| guard());
        let phase = if result.is_ok() { AgentPhase::Completed } else { AgentPhase::Failed };
        if lease.active.load(Ordering::SeqCst) && Self::emit(&lease, &expected, &action_id, action, phase).is_err() {
            self.revoke()?;
            return Err(AgentError::Transport);
        }
        result?;
        Ok(AgentReceipt { snapshot: expected, action_id, phase })
    }
}

#[cfg(test)]
#[path = "agent_tests.rs"]
mod tests;

fn increment_u64(value: &AtomicU64) -> AgentResult<u64> {
    let mut old = value.load(Ordering::SeqCst);
    loop {
        let next = old.checked_add(1).ok_or(AgentError::Unavailable)?;
        match value.compare_exchange_weak(old, next, Ordering::SeqCst, Ordering::SeqCst) {
            Ok(_) => return Ok(next),
            Err(current) => old = current,
        }
    }
}
fn increment_u32(value: &AtomicU32) -> AgentResult<u32> {
    let mut old = value.load(Ordering::SeqCst);
    loop {
        let next = old.checked_add(1).ok_or(AgentError::Unavailable)?;
        match value.compare_exchange_weak(old, next, Ordering::SeqCst, Ordering::SeqCst) {
            Ok(_) => return Ok(next),
            Err(current) => old = current,
        }
    }
}
