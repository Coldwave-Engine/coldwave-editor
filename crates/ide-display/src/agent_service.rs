use super::*;
use std::path::PathBuf;

fn ide(error: AgentError) -> IdeError {
    match error {
        AgentError::Cancelled | AgentError::Revoked => IdeError::cancelled(),
        AgentError::Invalid | AgentError::Stale => {
            IdeError::invalid("Device Preview agent identity or frame is stale.")
        }
        _ => IdeError::unavailable("Device Preview agent input is unavailable."),
    }
}
impl DisplayService {
    pub fn agent_directory(&self) -> Arc<AgentDirectory> {
        self.agents.clone()
    }
    pub fn revoke_all_agents(&self) {
        let sessions = self.registry.lock().sessions.values().cloned().collect::<Vec<_>>();
        for session in sessions {
            session.agent_revision.fetch_add(1, Ordering::SeqCst);
            if let Some(gate) = session.agent.lock().take() {
                let _ = gate.revoke();
            }
            session.agent_registration.lock().take();
        }
    }
    pub fn revoke_agent_intent(&self, owner: &str, id: &str, intent: u32) -> IdeResult<()> {
        let session = self
            .registry
            .lock()
            .sessions
            .get(id)
            .filter(|s| s.owner == owner)
            .cloned()
            .ok_or_else(|| IdeError::not_found("Device Preview has closed."))?;
        {
            let mut previous = session.intent.lock();
            *previous = (*previous).max(intent);
        }
        self.revoke_agent(owner, id)
    }
    pub fn revoke_agent(&self, owner: &str, id: &str) -> IdeResult<()> {
        let session = self
            .registry
            .lock()
            .sessions
            .get(id)
            .filter(|s| s.owner == owner)
            .cloned()
            .ok_or_else(|| IdeError::not_found("Device Preview has closed."))?;
        session.agent_revision.fetch_add(1, Ordering::SeqCst);
        let gate = session.agent.lock().take();
        session.agent_registration.lock().take();
        if let Some(gate) = gate {
            gate.revoke().map_err(ide)?;
            // Revocation happens before this drain. No later agent effect can follow human input.
            let _ = gate.human(|| Ok(()));
        }
        Ok(())
    }
    pub(super) fn observe_agent_frame(&self, session: &Session) {
        if session.pending.load(Ordering::SeqCst) != 0 {
            return;
        }
        let mut frame = session.agent_frame.lock();
        if let Some(frame) = frame.as_mut() {
            frame.control_epoch = session.epoch.load(Ordering::SeqCst);
            if let Some(gate) = session.agent.lock().as_ref()
                && gate.observe(*frame).is_err()
            {
                let _ = gate.revoke();
            }
        }
    }
    #[allow(clippy::too_many_arguments)]
    pub fn resume_agent(
        self: &Arc<Self>,
        owner: &str,
        id: &str,
        project_session_id: String,
        root: PathBuf,
        scope_epoch: u32,
        intent: u32,
        sink: AgentSink,
        authority: Authority,
    ) -> IdeResult<DisplaySession> {
        authority()?;
        let updated = self.mode(owner, id, true, intent)?;
        let session = self.session(owner, id)?;
        let revision = session.agent_revision.load(Ordering::SeqCst);
        let info = session.info();
        let provider_id = match info.simulator {
            Some(DisplaySimulatorKind::Android) => "android-emulator",
            Some(DisplaySimulatorKind::Ios) => {
                return Err(IdeError::unavailable("This iOS provider supports capture only."));
            }
            None => "app-window",
        };
        let target_id = if info.simulator.is_some() {
            info.target_id.clone().ok_or_else(|| IdeError::invalid("Simulator target identity is missing."))?
        } else {
            info.window.id.to_string()
        };
        let weak = Arc::downgrade(&session);
        let control_epoch = updated.control_epoch;
        let guard: AgentGuard = Arc::new(move || {
            authority().map_err(|_| AgentError::Revoked)?;
            let session = weak.upgrade().ok_or(AgentError::Revoked)?;
            session.valid().map_err(|_| AgentError::Revoked)?;
            if !session.interactive.load(Ordering::SeqCst) || session.epoch.load(Ordering::SeqCst) != control_epoch {
                return Err(AgentError::Revoked);
            }
            Ok(())
        });
        let gate = AgentGate::new(
            AgentIdentity {
                owner: owner.into(),
                project_session_id,
                session_id: id.into(),
                provider_id: provider_id.into(),
                target_id,
            },
            guard,
        )
        .map_err(ide)?;
        let mut frame = (*session.agent_frame.lock())
            .ok_or_else(|| IdeError::unavailable("Wait for the owning Device Preview view to receive a frame."))?;
        frame.control_epoch = control_epoch;
        if session.pending.load(Ordering::SeqCst) != 0
            || frame.geometry_revision != session.geometry.load(Ordering::SeqCst)
        {
            return Err(IdeError::unavailable("Wait for the owning Device Preview view to receive the current frame."));
        }
        gate.observe(frame).map_err(ide)?;
        gate.human_grant(frame, scope_epoch, sink).map_err(ide)?;
        {
            let mut current = session.agent.lock();
            if session.agent_revision.load(Ordering::SeqCst) != revision
                || session.epoch.load(Ordering::SeqCst) != control_epoch
            {
                gate.revoke().map_err(ide)?;
                return Err(IdeError::cancelled());
            }
            *current = Some(gate.clone());
        }
        let weak = Arc::downgrade(self);
        let target_owner = owner.to_owned();
        let target_session = id.to_owned();
        let dispatch: AgentNativeDispatch = Arc::new(move |observed, command, agent_guard| {
            let service = weak.upgrade().ok_or(AgentError::Revoked)?;
            let input = match command {
                AgentCommand::Click { x, y } => DisplayInput::Click { x: *x, y: *y },
                AgentCommand::Scroll { x, y, delta_x, delta_y } => {
                    DisplayInput::Scroll { x: *x, y: *y, delta_x: *delta_x, delta_y: *delta_y }
                }
                AgentCommand::Text { text } => DisplayInput::Text { text: text.clone() },
                AgentCommand::Key { key } => DisplayInput::Key { key: key.clone() },
            };
            let geometry = observed.frame.geometry_revision;
            let extra: Authority = Arc::new(move || agent_guard().map_err(ide));
            service
                .input_with_authority(&target_owner, &target_session, control_epoch, geometry, input, extra)
                .map_err(|_| AgentError::Native)
        });
        let registration = self.agents.register(root, gate.clone(), dispatch).map_err(ide)?;
        let mut current = session.agent_registration.lock();
        if session.agent_revision.load(Ordering::SeqCst) != revision || gate.snapshot().is_err() {
            drop(registration);
            return Err(IdeError::cancelled());
        }
        *current = Some(registration);
        Ok(session.info())
    }
}
