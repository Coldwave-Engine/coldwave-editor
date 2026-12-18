//! Project-scoped registration for the authenticated desktop tool registry.
use crate::agent::*;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, Weak},
};

#[derive(Clone, Debug, PartialEq)]
pub enum AgentCommand {
    Click { x: f64, y: f64 },
    Scroll { x: f64, y: f64, delta_x: f64, delta_y: f64 },
    Text { text: String },
    Key { key: String },
}
impl AgentCommand {
    pub fn metadata(&self) -> AgentResult<AgentAction> {
        let action = match self {
            Self::Click { x, y } => AgentAction::Click { x: *x, y: *y },
            Self::Scroll { x, y, delta_x, delta_y }
                if delta_x.is_finite() && delta_y.is_finite() && delta_x.abs() <= 600.0 && delta_y.abs() <= 600.0 =>
            {
                AgentAction::Scroll { x: *x, y: *y }
            }
            Self::Text { text }
                if !text.is_empty() && text.encode_utf16().count() <= 512 && !text.chars().any(char::is_control) =>
            {
                AgentAction::Text
            }
            Self::Key { key }
                if ["Enter", "Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab"]
                    .contains(&key.as_str()) =>
            {
                AgentAction::Key
            }
            _ => return Err(AgentError::Invalid),
        };
        if let AgentAction::Click { x, y } | AgentAction::Scroll { x, y } = action
            && (!x.is_finite() || !y.is_finite() || !(0.0..=1.0).contains(&x) || !(0.0..=1.0).contains(&y))
        {
            return Err(AgentError::Invalid);
        }
        Ok(action)
    }
}
pub type AgentNativeDispatch = Arc<dyn Fn(&AgentSnapshot, &AgentCommand, AgentGuard) -> AgentResult<()> + Send + Sync>;
struct Entry {
    root: PathBuf,
    identity: AgentIdentity,
    gate: Arc<AgentGate>,
    dispatch: AgentNativeDispatch,
}
#[derive(Default)]
pub struct AgentDirectory {
    entries: Mutex<HashMap<String, Arc<Entry>>>,
}
pub struct AgentRegistration {
    directory: Weak<AgentDirectory>,
    entry: Arc<Entry>,
}
impl Drop for AgentRegistration {
    fn drop(&mut self) {
        if let Some(directory) = self.directory.upgrade() {
            let removed = if let Ok(mut entries) = directory.entries.lock() {
                if entries.get(&self.entry.identity.session_id).is_some_and(|e| Arc::ptr_eq(e, &self.entry)) {
                    entries.remove(&self.entry.identity.session_id)
                } else {
                    None
                }
            } else {
                None
            };
            if let Some(entry) = removed {
                let _ = entry.gate.revoke();
            }
        }
    }
}
impl AgentDirectory {
    /// Register from the trusted owning view's grant adapter, never from a tool request.
    /// root must be the live project root captured by the gate's authority closure.
    pub fn register(
        self: &Arc<Self>,
        root: PathBuf,
        gate: Arc<AgentGate>,
        dispatch: AgentNativeDispatch,
    ) -> AgentResult<AgentRegistration> {
        if !root.is_absolute() {
            return Err(AgentError::Invalid);
        }
        let identity = gate.snapshot()?.identity;
        let entry = Arc::new(Entry { root, identity, gate, dispatch });
        let old = {
            let mut entries = self.entries.lock().map_err(|_| AgentError::Unavailable)?;
            if entries.len() >= 8 && !entries.contains_key(&entry.identity.session_id) {
                return Err(AgentError::Unavailable);
            }
            if entries
                .get(&entry.identity.session_id)
                .is_some_and(|old| old.root != entry.root || old.identity != entry.identity)
            {
                return Err(AgentError::Stale);
            }
            entries.insert(entry.identity.session_id.clone(), entry.clone())
        };
        if let Some(old) = old
            && !Arc::ptr_eq(&old.gate, &entry.gate)
        {
            old.gate.revoke()?;
        }
        Ok(AgentRegistration { directory: Arc::downgrade(self), entry })
    }
    pub fn targets(&self, root: &Path) -> AgentResult<Vec<AgentSnapshot>> {
        let entries = self
            .entries
            .lock()
            .map_err(|_| AgentError::Unavailable)?
            .values()
            .filter(|entry| entry.root == root)
            .cloned()
            .collect::<Vec<_>>();
        Ok(entries.iter().filter_map(|entry| entry.gate.snapshot().ok()).collect())
    }
    pub fn execute(
        &self,
        root: &Path,
        observed: AgentSnapshot,
        input: AgentCommand,
        cancel: AgentGuard,
    ) -> AgentResult<AgentReceipt> {
        let metadata = input.metadata()?;
        let entry = self
            .entries
            .lock()
            .map_err(|_| AgentError::Unavailable)?
            .get(&observed.identity.session_id)
            .filter(|entry| entry.root == root && entry.identity == observed.identity)
            .cloned()
            .ok_or(AgentError::Stale)?;
        entry.gate.run(observed.clone(), metadata, cancel, |guard| (entry.dispatch)(&observed, &input, guard))
    }
    pub fn revoke_owner(&self, owner: &str) -> AgentResult<()> {
        let entries = self
            .entries
            .lock()
            .map_err(|_| AgentError::Unavailable)?
            .values()
            .filter(|entry| entry.identity.owner == owner)
            .cloned()
            .collect::<Vec<_>>();
        for entry in entries {
            entry.gate.revoke()?;
        }
        Ok(())
    }
}
#[cfg(test)]
#[path = "agent_directory_tests.rs"]
mod tests;
