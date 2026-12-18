//! How a game made from a template looks, as the start screen shows it: its first picture
//! (`first.png`), pictures of the run it records (`strip/`) and that run's length (`run`), drawn
//! by the engine into a folder. The app carries them drawn for its own engine (`looks/` beside
//! it, drawn when the app is built), so the start screen shows them at once; for any other
//! engine they are drawn once, the first time the screen asks.

use crate::{create_project, first_picture, recorded_run, run_strip};
use ide_core::IdeResult;
use std::path::{Path, PathBuf};

/// Has the engine make a game from `template` and draw how it looks into `kept`: `first.png`,
/// `strip/`, and `run` when it records a run. The game itself is made inside and taken away.
pub fn draw_template_look(frost: &Path, template: &str, kept: &Path) -> IdeResult<()> {
    let game = kept.join("game");
    let _ = std::fs::remove_dir_all(kept);
    std::fs::create_dir_all(kept)?;
    let made = create_project(frost, template, &game).and_then(|made| {
        let project = Path::new(&made.folder).join("game.toml");
        first_picture(frost, &project, &kept.join("first.png"))?;
        if let Some((steps, _)) = recorded_run(&project) {
            std::fs::write(kept.join("run"), steps.to_string())?;
        }
        run_strip(frost, &project, &kept.join("strip"))
    });
    let _ = std::fs::remove_dir_all(&game);
    if let Err(e) = made {
        let _ = std::fs::remove_dir_all(kept);
        return Err(e);
    }
    Ok(())
}

/// The file beside the drawn looks that names the engine they were drawn with (`frost --version`).
pub const LOOKS_ENGINE: &str = "engine";

/// The look of `template` the app carries for `frost` (`looks/<template>` beside it), when it
/// was drawn with that engine (`version`, as `frost --version` says it).
pub fn shipped_look(frost: &Path, version: Option<&str>, template: &str) -> Option<PathBuf> {
    let looks = frost.parent()?.join("looks");
    let drawn_with = std::fs::read_to_string(looks.join(LOOKS_ENGINE)).ok()?;
    let look = looks.join(template);
    (Some(drawn_with.trim()) == version && look.join("first.png").is_file()).then_some(look)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_look_is_taken_from_beside_the_engine_only_when_drawn_with_that_engine() {
        let dir = tempfile::tempdir().unwrap();
        let frost = dir.path().join("frost");
        let pong = dir.path().join("looks/pong");
        std::fs::create_dir_all(&pong).unwrap();
        std::fs::write(pong.join("first.png"), b"png").unwrap();
        assert_eq!(shipped_look(&frost, Some("frost 1 r9"), "pong"), None, "no engine named beside the looks");
        std::fs::write(dir.path().join("looks").join(LOOKS_ENGINE), "frost 1 r9\n").unwrap();
        assert_eq!(shipped_look(&frost, Some("frost 1 r9"), "pong"), Some(pong));
        assert_eq!(shipped_look(&frost, Some("frost 1 r10"), "pong"), None, "another engine");
        assert_eq!(shipped_look(&frost, Some("frost 1 r9"), "arena"), None, "a template not drawn");
    }
}
