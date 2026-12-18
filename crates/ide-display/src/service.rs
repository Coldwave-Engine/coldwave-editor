use crate::*;
use base64::Engine;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};

#[path = "agent_service.rs"]
mod agent_service;

pub type Authority = Arc<dyn Fn() -> IdeResult<()> + Send + Sync>;
struct Session {
    id: String,
    owner: String,
    target: Mutex<Target>,
    geometry: AtomicU32,
    interactive: AtomicBool,
    epoch: AtomicU32,
    intent: Mutex<u32>,
    closed: AtomicBool,
    streaming: AtomicBool,
    sequence: AtomicU32,
    pending: AtomicU32,
    lane: Mutex<()>,
    authority: Authority,
    agent: Mutex<Option<Arc<AgentGate>>>,
    agent_registration: Mutex<Option<AgentRegistration>>,
    agent_frame: Mutex<Option<AgentFrame>>,
    agent_revision: AtomicU64,
}
impl Session {
    fn valid(&self) -> IdeResult<()> {
        if self.closed.load(Ordering::SeqCst) {
            return Err(IdeError::cancelled());
        }
        (self.authority)()?;
        if let Some(identity) = &self.target.lock().simulator {
            identity.check()?;
        }
        Ok(())
    }
    fn stop(&self) {
        self.agent_revision.fetch_add(1, Ordering::SeqCst);
        if let Some(gate) = self.agent.lock().take() {
            let _ = gate.revoke();
        }
        self.agent_registration.lock().take();
        self.closed.store(true, Ordering::SeqCst);
        if let Some(identity) = &self.target.lock().simulator {
            identity.close();
        }
        self.interactive.store(false, Ordering::SeqCst);
        self.epoch.fetch_add(1, Ordering::SeqCst);
    }
    fn info(&self) -> DisplaySession {
        let target = self.target.lock();
        DisplaySession {
            id: self.id.clone(),
            window: target.window.clone(),
            interactive: self.interactive.load(Ordering::SeqCst),
            control_epoch: self.epoch.load(Ordering::SeqCst),
            simulator: target.simulator.as_ref().map(|t| t.kind()),
            target_id: target.simulator.as_ref().map(|t| t.target_id()),
        }
    }
}
#[derive(Default)]
struct Registry {
    sessions: HashMap<String, Arc<Session>>,
    owners: HashMap<String, u64>,
}
pub struct DisplayService {
    platform: Arc<dyn Platform>,
    registry: Mutex<Registry>,
    agents: Arc<AgentDirectory>,
}
impl Default for DisplayService {
    fn default() -> Self {
        Self {
            platform: native_platform(),
            registry: Mutex::new(Registry::default()),
            agents: Arc::new(AgentDirectory::default()),
        }
    }
}
impl DisplayService {
    #[cfg(test)]
    pub(crate) fn with_platform(platform: Arc<dyn Platform>) -> Self {
        Self { platform, registry: Mutex::new(Registry::default()), agents: Arc::new(AgentDirectory::default()) }
    }
    #[cfg(test)]
    pub(crate) fn count(&self) -> usize {
        self.registry.lock().sessions.len()
    }
    pub fn permissions(&self) -> DisplayPermissions {
        self.platform.permissions()
    }
    pub fn request_permission(&self, permission: DisplayPermission) -> IdeResult<DisplayPermissions> {
        self.platform.request(permission)
    }
    pub fn windows(&self) -> IdeResult<Vec<DisplayWindow>> {
        Ok(self.platform.windows()?.into_iter().take(100).map(|t| t.window).collect())
    }
    pub fn open(&self, owner: String, window_id: u32, authority: Authority) -> IdeResult<DisplaySession> {
        let generation = *self.registry.lock().owners.entry(owner.clone()).or_default();
        authority()?;
        let target = self
            .platform
            .windows()?
            .into_iter()
            .find(|t| t.window.id == window_id)
            .ok_or_else(|| IdeError::not_found("The selected app window is no longer available."))?;
        self.insert(owner, generation, target, authority)
    }
    pub fn simulators(&self, authority: &Authority) -> IdeResult<DisplaySimulatorDiscovery> {
        self.platform.simulators(authority)
    }
    pub fn open_simulator(&self, owner: String, id: &str, authority: Authority) -> IdeResult<DisplaySession> {
        let generation = *self.registry.lock().owners.entry(owner.clone()).or_default();
        authority()?;
        let target = self.platform.open_simulator(id, &authority)?;
        self.insert(owner, generation, target, authority)
    }
    fn insert(
        &self,
        owner: String,
        generation: u64,
        target: Target,
        authority: Authority,
    ) -> IdeResult<DisplaySession> {
        authority()?;
        let mut registry = self.registry.lock();
        if registry.owners.get(&owner).copied().unwrap_or_default() != generation {
            return Err(IdeError::cancelled());
        }
        authority()?;
        let sessions = &mut registry.sessions;
        sessions.retain(|_, s| {
            if s.valid().is_err() {
                s.stop();
                false
            } else {
                true
            }
        });
        if sessions.len() >= 8 {
            return Err(IdeError::unavailable("Close another Device Preview before opening one."));
        }
        for session in sessions.values().filter(|s| s.owner == owner) {
            session.stop();
        }
        sessions.retain(|_, s| s.owner != owner);
        let session = Arc::new(Session {
            id: uuid::Uuid::new_v4().to_string(),
            owner,
            target: Mutex::new(target),
            geometry: AtomicU32::new(0),
            interactive: AtomicBool::new(false),
            epoch: AtomicU32::new(0),
            intent: Mutex::new(0),
            closed: AtomicBool::new(false),
            streaming: AtomicBool::new(false),
            sequence: AtomicU32::new(0),
            pending: AtomicU32::new(0),
            lane: Mutex::new(()),
            authority,
            agent: Mutex::new(None),
            agent_registration: Mutex::new(None),
            agent_frame: Mutex::new(None),
            agent_revision: AtomicU64::new(0),
        });
        let info = session.info();
        sessions.insert(info.id.clone(), session);
        Ok(info)
    }
    fn session(&self, owner: &str, id: &str) -> IdeResult<Arc<Session>> {
        let session = self
            .registry
            .lock()
            .sessions
            .get(id)
            .filter(|s| s.owner == owner)
            .cloned()
            .ok_or_else(|| IdeError::not_found("Device Preview has closed."))?;
        session.valid()?;
        Ok(session)
    }
    pub fn validate(&self, owner: &str, id: &str) -> IdeResult<()> {
        self.session(owner, id).map(|_| ())
    }
    pub fn begin_stream(&self, owner: &str, id: &str) -> IdeResult<()> {
        let session = self.session(owner, id)?;
        if session.streaming.swap(true, Ordering::SeqCst) {
            return Err(IdeError::invalid("Device Preview is already streaming."));
        }
        Ok(())
    }
    pub fn acknowledge(&self, owner: &str, id: &str, sequence: u32) -> IdeResult<()> {
        let session = self.session(owner, id)?;
        if sequence == 0 || session.pending.compare_exchange(sequence, 0, Ordering::SeqCst, Ordering::SeqCst).is_err() {
            return Err(IdeError::invalid("Device Preview frame acknowledgement is stale."));
        }
        self.observe_agent_frame(&session);
        Ok(())
    }
    pub fn frame_ready(&self, owner: &str, id: &str) -> IdeResult<bool> {
        Ok(self.session(owner, id)?.pending.load(Ordering::SeqCst) == 0)
    }
    pub fn frame(&self, owner: &str, id: &str) -> IdeResult<DisplayFrame> {
        self.frame_with_authority(owner, id, Arc::new(|| Ok(())))
    }
    pub fn frame_with_authority(&self, owner: &str, id: &str, authority: Authority) -> IdeResult<DisplayFrame> {
        authority()?;
        let session = self.session(owner, id)?;
        let guard_session = session.clone();
        let guard: Authority = Arc::new(move || {
            authority()?;
            guard_session.valid()
        });
        let _lane = loop {
            guard()?;
            if let Some(lane) = session.lane.try_lock() {
                break lane;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        if session.pending.load(Ordering::SeqCst) != 0 {
            return Err(IdeError::unavailable("The previous Device Preview frame has not been received."));
        }
        guard()?;
        let target = session.target.lock().clone();
        let captured = self.platform.capture(&target, &guard)?;
        guard()?;
        if captured.target.pid != target.pid
            || captured.target.process_started != target.process_started
            || captured.target.window.id != target.window.id
            || captured.target.simulator != target.simulator
        {
            session.stop();
            return Err(IdeError::cancelled());
        }
        let mobile = target.simulator.is_some();
        let limit = if mobile { 4096 } else { 1280 };
        if captured.jpeg.len() > if mobile { 4 * 1024 * 1024 } else { 1024 * 1024 }
            || captured.width == 0
            || captured.height == 0
            || captured.width > limit
            || captured.height > limit
        {
            return Err(IdeError::unavailable("Device Preview frame exceeded the capture limit."));
        }
        if session.geometry.load(Ordering::SeqCst) == 0
            || captured.target.bounds != target.bounds
            || captured.target.orientation != target.orientation
        {
            session.geometry.fetch_add(1, Ordering::SeqCst);
        }
        *session.target.lock() = captured.target;
        let sequence = session.sequence.fetch_add(1, Ordering::SeqCst) + 1;
        if session.streaming.load(Ordering::SeqCst) {
            session.pending.store(sequence, Ordering::SeqCst);
        }
        *session.agent_frame.lock() = Some(AgentFrame {
            control_epoch: session.epoch.load(Ordering::SeqCst),
            geometry_revision: session.geometry.load(Ordering::SeqCst),
            frame_sequence: sequence,
            width: captured.width,
            height: captured.height,
        });
        self.observe_agent_frame(&session);
        let frame = DisplayFrame {
            sequence,
            session_id: id.into(),
            geometry_revision: session.geometry.load(Ordering::SeqCst),
            width: captured.width,
            height: captured.height,
            jpeg: if mobile { String::new() } else { base64::engine::general_purpose::STANDARD.encode(&captured.jpeg) },
            png: mobile.then(|| base64::engine::general_purpose::STANDARD.encode(captured.jpeg)),
        };
        if let Err(error) = guard() {
            session.pending.store(0, Ordering::SeqCst);
            session.agent_frame.lock().take();
            return Err(error);
        }
        Ok(frame)
    }
    pub fn mode(&self, owner: &str, id: &str, interactive: bool, intent: u32) -> IdeResult<DisplaySession> {
        let session = self.session(owner, id)?;
        let mut previous = session.intent.lock();
        if intent <= *previous {
            return Err(IdeError::cancelled());
        }
        *previous = intent;
        let simulator = session.target.lock().simulator.as_ref().map(|s| s.kind());
        if interactive && simulator == Some(DisplaySimulatorKind::Ios) {
            return Err(IdeError::unavailable("This iOS provider supports capture only."));
        }
        if interactive && simulator.is_none() && !self.platform.permissions().input {
            return Err(IdeError::unavailable("Allow Accessibility in System Settings before using Interactive mode."));
        }
        self.revoke_agent(owner, id)?;
        session.interactive.store(false, Ordering::SeqCst);
        session.epoch.fetch_add(1, Ordering::SeqCst);
        session.interactive.store(interactive, Ordering::SeqCst);
        Ok(session.info())
    }
    pub fn input(&self, owner: &str, id: &str, epoch: u32, geometry: u32, input: DisplayInput) -> IdeResult<()> {
        self.revoke_agent(owner, id)?;
        self.input_with_authority(owner, id, epoch, geometry, input, Arc::new(|| Ok(())))
    }
    fn input_with_authority(
        &self,
        owner: &str,
        id: &str,
        epoch: u32,
        geometry: u32,
        input: DisplayInput,
        authority: Authority,
    ) -> IdeResult<()> {
        validate_input(&input)?;
        authority()?;
        let session = self.session(owner, id)?;
        let guard_session = session.clone();
        let guard: Authority = Arc::new(move || {
            authority()?;
            guard_session.valid()?;
            if !guard_session.interactive.load(Ordering::SeqCst) || guard_session.epoch.load(Ordering::SeqCst) != epoch
            {
                return Err(IdeError::unavailable("Device Preview is in View only mode."));
            }
            if geometry == 0 || guard_session.geometry.load(Ordering::SeqCst) != geometry {
                return Err(IdeError::unavailable("The app window changed. Wait for its next frame."));
            }
            Ok(())
        });
        let _lane = loop {
            guard()?;
            if let Some(lane) = session.lane.try_lock() {
                break lane;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        guard()?;
        let target = session.target.lock().clone();
        self.platform.input(&target, &input, &guard)
    }
    pub fn rotate(&self, owner: &str, id: &str, epoch: u32, geometry: u32) -> IdeResult<()> {
        self.revoke_agent(owner, id)?;
        let session = self.session(owner, id)?;
        let current = session.clone();
        let guard: Authority = Arc::new(move || {
            current.valid()?;
            if !current.interactive.load(Ordering::SeqCst)
                || current.epoch.load(Ordering::SeqCst) != epoch
                || geometry == 0
                || current.geometry.load(Ordering::SeqCst) != geometry
            {
                return Err(IdeError::cancelled());
            }
            Ok(())
        });
        let _lane = loop {
            guard()?;
            if let Some(lane) = session.lane.try_lock() {
                break lane;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        guard()?;
        let target = session.target.lock().clone();
        self.platform.rotate(&target, &guard)?;
        guard()?;
        // Never relabel queued coordinates after orientation changes.
        session.geometry.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
    pub fn close(&self, owner: &str, id: &str) {
        let mut registry = self.registry.lock();
        let sessions = &mut registry.sessions;
        if sessions.get(id).is_some_and(|s| s.owner == owner)
            && let Some(s) = sessions.remove(id)
        {
            s.stop();
        }
    }
    pub fn close_owner(&self, owner: &str) {
        let mut registry = self.registry.lock();
        *registry.owners.entry(owner.to_owned()).or_default() += 1;
        registry.sessions.retain(|_, s| {
            if s.owner == owner {
                s.stop();
                false
            } else {
                true
            }
        });
    }
    pub fn close_all(&self) {
        let mut registry = self.registry.lock();
        for generation in registry.owners.values_mut() {
            *generation += 1;
        }
        for session in registry.sessions.values() {
            session.stop();
        }
        registry.sessions.clear();
    }
}
fn validate_input(input: &DisplayInput) -> IdeResult<()> {
    let valid_point =
        |x: f64, y: f64| x.is_finite() && y.is_finite() && (0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y);
    let valid = match input {
        DisplayInput::Click { x, y } => valid_point(*x, *y),
        DisplayInput::Scroll { x, y, delta_x, delta_y } => {
            valid_point(*x, *y)
                && delta_x.is_finite()
                && delta_y.is_finite()
                && delta_x.abs() <= 600.0
                && delta_y.abs() <= 600.0
        }
        DisplayInput::Text { text } => {
            !text.is_empty() && text.encode_utf16().count() <= 512 && !text.chars().any(char::is_control)
        }
        DisplayInput::Key { key } => matches!(
            key.as_str(),
            "Enter" | "Backspace" | "Delete" | "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Tab"
        ),
    };
    if valid { Ok(()) } else { Err(IdeError::invalid("Unsupported Device Preview input.")) }
}
