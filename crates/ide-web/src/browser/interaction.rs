use super::*;

struct WaitGuard(CancellationToken);
impl Drop for WaitGuard {
    fn drop(&mut self) {
        self.0.cancel();
    }
}

impl BrowserService {
    pub async fn interact(
        &self,
        handle: BrowserHandle,
        snapshot_id: String,
        element_ref: String,
        action: BrowserInteraction,
        authority: EngineInteractionGuard,
        cancel: CancellationToken,
    ) -> IdeResult<BrowserInteractionReceipt> {
        if let BrowserInteraction::Type { text } = &action
            && text.len() > 16 * 1024
        {
            return Err(IdeError::invalid("Browser text must be at most 16 KiB"));
        }
        let engine = self.engine()?;
        let entry = self.entry(&handle.project_session_id, &handle.target_id)?;
        let changed = entry.data.lock().unwrap().cancel.clone();
        let worker_changed = changed.clone();
        let request_cancel = cancel.clone();
        let dropped = WaitGuard(CancellationToken::new());
        let worker_dropped = dropped.0.clone();
        let task = tokio::spawn(async move {
            let _lane = entry.lane.clone().lock_owned().await;
            let check_entry = entry.clone();
            let check_handle = handle.clone();
            let guard: EngineInteractionGuard = Arc::new(move || {
                authority()?;
                if request_cancel.is_cancelled() || worker_changed.is_cancelled() || worker_dropped.is_cancelled() {
                    return Err(IdeError::cancelled());
                }
                let data = check_entry.data.lock().unwrap();
                Self::validate(&data, &check_handle, true)?;
                if data.target.control != BrowserControl::Agent {
                    return Err(IdeError::unavailable("Browser is under human control"));
                }
                if !data.target.bounds.visible {
                    return Err(IdeError::unavailable("Show the Browser target before interacting with it"));
                }
                Ok(())
            });
            guard()?;
            {
                let mut data = entry.data.lock().unwrap();
                if !data.snapshot.as_ref().is_some_and(|snapshot| {
                    snapshot.snapshot_id == snapshot_id
                        && snapshot.nodes.iter().any(|node| node.element_ref == element_ref)
                }) {
                    return Err(IdeError::new(
                        ErrorKind::OutOfSync,
                        "Browser element reference changed; take a new snapshot",
                    ));
                }
                // A mutation request consumes its snapshot even if the page later rejects the action.
                data.snapshot = None;
            }
            let kind = action.kind().to_owned();
            engine.interact(handle.target_id.clone(), element_ref, action, guard.clone()).await?;
            guard().map_err(|_| {
                IdeError::unavailable("Browser action outcome unknown after interruption; inspect before retrying")
            })?;
            let current = entry.data.lock().unwrap().target.handle.clone();
            Ok(BrowserInteractionReceipt {
                handle: current,
                interaction_id: uuid::Uuid::new_v4().to_string(),
                action: kind,
                dispatched: true,
                requires_snapshot: true,
            })
        });
        tokio::select! {
            _ = cancel.cancelled() => Err(IdeError::unavailable("Browser action cancelled; inspect before retrying because effects may already have occurred")),
            _ = changed.cancelled() => Err(IdeError::unavailable("Browser action interrupted by control or document change; inspect before retrying")),
            value = task => value.map_err(|error| IdeError::internal(error.to_string()))?,
        }
    }
}
