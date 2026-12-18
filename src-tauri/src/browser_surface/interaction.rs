use super::*;

static NEXT_ACTION: AtomicU64 = AtomicU64::new(1);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActionReply {
    ok: bool,
    id: Option<u64>,
    reduced_motion: Option<bool>,
    dispatched: Option<bool>,
    error: Option<String>,
}
fn reply(raw: &str) -> IdeResult<ActionReply> {
    let value: ActionReply =
        serde_json::from_str(raw).map_err(|_| IdeError::unavailable("Browser action reply was invalid"))?;
    if !value.ok {
        return Err(IdeError::invalid(
            value.error.unwrap_or_else(|| "Browser action was rejected. Take a new snapshot.".into()),
        ));
    }
    Ok(value)
}

pub(super) async fn interact(
    target: String,
    element_ref: String,
    action: BrowserInteraction,
    guard: EngineInteractionGuard,
) -> IdeResult<()> {
    guard()?;
    let surface = current(&target)?;
    let epoch = surface.observation_epoch()?;
    let before = surface.synchronize().await?;
    guard()?;
    if *surface.snapshot_revision.lock() != Some(before.revision) {
        return Err(IdeError::invalid("Browser observation changed; take a new snapshot before interacting"));
    }
    let view = surface.webview()?;
    let id = NEXT_ACTION.fetch_add(1, Ordering::Relaxed);
    let result = async {
        let prepared = reply(
            &view
                .evaluate_guarded(
                    format!(
                        "window.__coldwaveBrowserObserver.interaction.prepare({}, {}, {id})",
                        serde_json::json!(element_ref),
                        serde_json::json!(action.kind())
                    ),
                    epoch,
                    Some(guard.clone()),
                )
                .await?,
        )?;
        if prepared.id != Some(id) {
            return Err(IdeError::unavailable("Browser action ticket was invalid"));
        }
        let steps = if prepared.reduced_motion.unwrap_or(true) { 1 } else { 16 };
        for step in 1..=steps {
            if steps > 1 {
                tokio::time::sleep(Duration::from_millis(16)).await;
            }
            guard()?;
            reply(
                &view
                    .evaluate_guarded(
                        format!(
                            "window.__coldwaveBrowserObserver.interaction.move({id}, {})",
                            f64::from(step) / f64::from(steps)
                        ),
                        epoch,
                        Some(guard.clone()),
                    )
                    .await?,
            )?;
        }
        guard()?;
        let text = match action {
            BrowserInteraction::Click => serde_json::Value::Null,
            BrowserInteraction::Type { text } => serde_json::Value::String(text),
        };
        let result = reply(
            &view
                .evaluate_guarded(
                    format!("window.__coldwaveBrowserObserver.interaction.commit({id}, {text})"),
                    epoch,
                    Some(guard),
                )
                .await?,
        )?;
        if result.dispatched != Some(true) {
            return Err(IdeError::unavailable("Browser action was not acknowledged. Inspect before retrying."));
        }
        Ok(())
    }
    .await;
    // Cleanup is ticket- and document-bound, including cancellation and native input takeover.
    let _ = view.evaluate(format!("window.__coldwaveBrowserObserver?.interaction?.clear({id}) ?? null"), epoch).await;
    *surface.snapshot_revision.lock() = None;
    result
}
