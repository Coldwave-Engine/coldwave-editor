//! The page a web export shows while the player downloads, as the game's project file sets it
//! in its `[web]` table, its frame's size and what it asks of the display: read, and set one
//! key at a time as an undoable step.

use super::{game_project, kept_copy, steps_of};
use crate::Host;
use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::{EngineDisplayField, EngineDisplaySettings, EngineWebField, EngineWebPage, EngineWindowSize};

/// The page a web export shows while the player downloads, as the project file's `[web]`
/// table sets it.
#[command(trust = trusted)]
pub async fn engine_web_page(host: &Host, window: &str) -> IdeResult<EngineWebPage> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    host.blocking(move || Ok(ide_engine::read_web_page(&std::fs::read_to_string(game_project(&root)?)?))).await
}

/// Sets one key of the project file's `[web]` table, or takes it out (`value` left out: the
/// engine's own), making the table when there is none. The kept copy gets the same edit, as a
/// value kept by hand does. Returns the undoable step this made: 0 when nothing changed.
#[command(trust = trusted)]
pub async fn engine_set_web_page(
    host: &Host,
    window: &str,
    field: EngineWebField,
    value: Option<String>,
) -> IdeResult<u32> {
    let refused = format!("The page cannot take {}", value.as_deref().unwrap_or_default());
    edit_project(host, window, refused, move |text| ide_engine::write_web_page(text, field, value.as_deref())).await
}

/// The size the game's frame is drawn at, as the project file's `[window] size` says it.
#[command(trust = trusted)]
pub async fn engine_window_size(host: &Host, window: &str) -> IdeResult<EngineWindowSize> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    host.blocking(move || Ok(ide_engine::read_window_size(&std::fs::read_to_string(game_project(&root)?)?))).await
}

/// Sets the project file's `[window] size` to `width` by `height`, or takes it out (both left
/// out: the engine's own 960 by 540), as one undoable step like a page setting. Returns the
/// step: 0 when nothing changed.
#[command(trust = trusted)]
pub async fn engine_set_window_size(
    host: &Host,
    window: &str,
    width: Option<u32>,
    height: Option<u32>,
) -> IdeResult<u32> {
    let size = match (width, height) {
        (Some(width), Some(height)) => Some((width, height)),
        (None, None) => None,
        _ => return Err(IdeError::invalid("A window's size has a width and a height")),
    };
    let refused = "A side of the window is 1 to 4096 pixels".to_owned();
    edit_project(host, window, refused, move |text| ide_engine::write_window_size(text, size)).await
}

/// What the game asks of the display, as its project file writes it: `[window] fps` and
/// `vsync`, `[render] scale` (engine r457 on).
#[command(trust = trusted)]
pub async fn engine_display(host: &Host, window: &str) -> IdeResult<EngineDisplaySettings> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    host.blocking(move || Ok(ide_engine::read_display(&std::fs::read_to_string(game_project(&root)?)?))).await
}

/// Sets one display key of the project file, or takes it out (`value` left out: the engine's
/// own), as one undoable step like a page setting. Returns the step: 0 when nothing changed.
#[command(trust = trusted)]
pub async fn engine_set_display(
    host: &Host,
    window: &str,
    field: EngineDisplayField,
    value: Option<String>,
) -> IdeResult<u32> {
    let refused = match field {
        EngineDisplayField::Fps => {
            format!("A cap is a whole number of pictures a second from 0 to {}", ide_engine::MOST_FPS)
        }
        EngineDisplayField::Vsync => "Waiting for the display is true or false".to_owned(),
        EngineDisplayField::Scale => "A scale is a number from 0.5 to 1".to_owned(),
    };
    edit_project(host, window, refused, move |text| ide_engine::write_display(text, field, value.as_deref())).await
}

/// One edit of the game's project file as an undoable step: the kept copy gets the same edit
/// (best effort: one that cannot take it shows it as a change on trial). `refused` is said when
/// `edit` will not take the value.
async fn edit_project(
    host: &Host,
    window: &str,
    refused: String,
    edit: impl Fn(&str) -> Option<String> + Send + 'static,
) -> IdeResult<u32> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || {
        let project = game_project(&root)?;
        let name = project
            .strip_prefix(&root)
            .map_err(|_| IdeError::invalid("The project file is not in the game's folder"))?
            .to_string_lossy()
            .into_owned();
        let text = std::fs::read_to_string(&project)?;
        let new = edit(&text).ok_or_else(|| IdeError::invalid(refused))?;
        if new == text {
            return Ok(0);
        }
        let steps = steps_of(&kept);
        super::unwritable::check(&root, std::slice::from_ref(&name))?;
        let step = ide_engine::steps::record(&root, &kept, &steps, "value", std::slice::from_ref(&name))?;
        std::fs::write(&project, &new)?;
        if let Ok(old) = std::fs::read_to_string(kept.join(&name))
            && let Some(kept_new) = edit(&old)
        {
            let _ = std::fs::write(kept.join(&name), kept_new);
        }
        Ok(step)
    })
    .await
}

ide_command::domain!(
    engine_page: engine_web_page,
    engine_set_web_page,
    engine_window_size,
    engine_set_window_size,
    engine_display,
    engine_set_display
);

#[cfg(test)]
mod tests {
    use super::super::tests::{make_game, open};
    use super::*;
    use crate::ops::engine::engine_trial_undo;

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn what_the_game_asks_of_the_display_is_set_in_the_project_file_as_a_step_undone_like_any() {
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        make_game(&root);
        assert_eq!(engine_display(&host, "main").await.unwrap(), EngineDisplaySettings::default());
        assert!(engine_set_display(&host, "main", EngineDisplayField::Fps, Some("30".into())).await.unwrap() > 0);
        assert!(engine_set_display(&host, "main", EngineDisplayField::Scale, Some("0.75".into())).await.unwrap() > 0);
        let text = std::fs::read_to_string(root.join("game.toml")).unwrap();
        assert!(text.contains("[window]\nfps = 30\n") && text.contains("[render]\nscale = 0.75\n"), "{text}");
        let said = engine_set_display(&host, "main", EngineDisplayField::Fps, Some("300".into())).await.unwrap_err();
        assert!(said.to_string().contains("from 0 to 240"), "{said}");
        assert!(engine_set_display(&host, "main", EngineDisplayField::Vsync, Some("maybe".into())).await.is_err());
        // Taking a key out that is not there changes nothing and makes no step.
        assert_eq!(engine_set_display(&host, "main", EngineDisplayField::Vsync, None).await.unwrap(), 0);
        engine_trial_undo(&host, "main").await.unwrap();
        let read = engine_display(&host, "main").await.unwrap();
        assert_eq!((read.fps, read.scale, read.three_d), (Some(30), None, false));
    }
}
