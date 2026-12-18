//! The game away from the editor's picture: in the engine's own window (`frost dev GAME.toml`),
//! in a browser (`frost dev GAME.toml --web`, which exports the game for the web and serves
//! it), the folder an export for the web wrote, served as it is (`frost play DIR`), and the
//! player an export for this computer wrote. Each is a run of the tool to its end.
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use ide_core::IdeResult;

use crate::children::Children;
use crate::tool::{Ended, ToolRun, run_lines};

/// Plays the game of `project` in the engine's own window, or with `web` serves it to a
/// browser, until the window is closed or `run` is stopped. Scripts saved meanwhile are
/// swapped in by the engine. Each line it prints goes to `on_line`.
pub fn play(
    frost: &Path,
    project: &Path,
    web: bool,
    children: Option<&Arc<Children>>,
    run: &ToolRun,
    on_line: impl FnMut(String),
) -> IdeResult<Ended> {
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command).arg("dev").arg(project);
    if web {
        command.arg("--web");
    }
    if let Some(folder) = project.parent() {
        command.current_dir(folder);
    }
    run_lines(&mut command, children, run, on_line)
}

/// Whether the engine at `frost` plays an exported folder itself (`frost play DIR`): its help
/// lists the command. A release number does not say it (a branch's build counts its own
/// commits), so the engine is asked, once for a file as it is (its size and time of change).
/// One that does not answer within a few seconds does not play exports this time, and is asked
/// again the next: the system's first look at an engine just downloaded can take that long.
pub fn plays_exports(frost: &Path) -> bool {
    plays_exports_within(frost, Duration::from_secs(5))
}

/// [`plays_exports`], waiting `limit` for the engine's answer.
fn plays_exports_within(frost: &Path, limit: Duration) -> bool {
    type Asked = HashMap<(PathBuf, u64, Option<SystemTime>), bool>;
    static ASKED: std::sync::Mutex<Option<Asked>> = std::sync::Mutex::new(None);
    let Ok(meta) = std::fs::metadata(frost) else { return false };
    let key = (frost.to_owned(), meta.len(), meta.modified().ok());
    let asked = |done: &dyn Fn(&mut Asked) -> Option<bool>| {
        ASKED.lock().ok().and_then(|mut asked| done(asked.get_or_insert_with(Asked::new)))
    };
    if let Some(known) = asked(&|asked| asked.get(&key).copied()) {
        return known;
    }
    let Some(said) = help(frost, limit) else { return false };
    let plays = said.is_some_and(|text| lists(&text, "play"));
    asked(&|asked| asked.insert(key.clone(), plays));
    plays
}

/// Whether a help text lists `frost VERB` among its commands.
fn lists(help: &str, verb: &str) -> bool {
    help.lines().any(|line| {
        line.trim_start().strip_prefix("frost ").and_then(|rest| rest.split_whitespace().next()) == Some(verb)
    })
}

/// What `frost --help` prints: `Some` once it ended within `limit` (`None` in it when it does not
/// run or ends badly), `None` when it had not ended by then.
fn help(frost: &Path, limit: Duration) -> Option<Option<String>> {
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command)
        .arg("--help")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let Ok(mut child) = command.spawn() else { return Some(None) };
    let Some(mut out) = child.stdout.take() else { return Some(None) };
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        out.read_to_string(&mut text).ok().map(|_| text)
    });
    let started = Instant::now();
    let ended = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(10)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Err(_) => break false,
        }
    };
    let text = reader.join().ok().flatten();
    Some(text.filter(|_| ended))
}

/// Serves the folder `frost export web` wrote to a browser, as it is (`frost play DIR`), until
/// `run` is stopped. The address comes on a line [`serving`] reads.
pub fn play_export(
    frost: &Path,
    folder: &Path,
    children: Option<&Arc<Children>>,
    run: &ToolRun,
    on_line: impl FnMut(String),
) -> IdeResult<Ended> {
    let mut command = Command::new(frost);
    crate::children::limit_env(&mut command).arg("play").arg(folder).current_dir(folder);
    run_lines(&mut command, children, run, on_line)
}

/// The address a browser opens the game at, from the line `frost dev --web` says it on.
pub fn serving(line: &str) -> Option<String> {
    let at = line.find("http://127.0.0.1:")?;
    let url = line[at..].split_whitespace().next()?;
    url[17..].trim_end_matches('/').chars().all(|c| c.is_ascii_digit()).then(|| url.to_owned())
}

/// Starts the player an export for this computer wrote, from its folder, as a person would.
pub fn play_exported(
    player: &Path,
    children: Option<&Arc<Children>>,
    run: &ToolRun,
    on_line: impl FnMut(String),
) -> IdeResult<Ended> {
    let mut command = Command::new(player);
    crate::children::limit_env(&mut command);
    if let Some(folder) = player.parent() {
        command.current_dir(folder);
    }
    run_lines(&mut command, children, run, on_line)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_address_of_the_game_for_a_browser_is_read_from_its_line() {
        assert_eq!(serving("serving http://127.0.0.1:65316/").as_deref(), Some("http://127.0.0.1:65316/"));
        assert_eq!(
            serving("   ready in 84 ms   serving http://127.0.0.1:8317/").as_deref(),
            Some("http://127.0.0.1:8317/")
        );
        assert_eq!(serving("listening on 127.0.0.1:51683 token 62a9"), None);
        assert_eq!(serving("see http://127.0.0.1:80/../x"), None);
    }

    #[test]
    fn an_engine_plays_exports_when_its_help_lists_the_command() {
        // As r75 prints it: the command's own line, and a mention elsewhere that is not one.
        let r75 = "  frost export web GAME.toml --out DIR\n                             serve DIR (`frost play DIR`) and open /?hold=N.\n  frost play DIR [--port N] [--exit-after SECONDS]\n";
        assert!(lists(r75, "play"));
        let r72 = "  frost dev GAME.toml --web [--port N]\n                             serve DIR and open /?hold=N.\n";
        assert!(!lists(r72, "play"));
        assert!(!lists("  frost player\n", "play"));
    }

    #[cfg(unix)]
    #[test]
    fn the_engine_is_asked_once_whether_it_plays_exports() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let asked = dir.path().join("asked");
        let tool = dir.path().join("frost");
        let script = format!(
            "#!/bin/sh\necho once >> '{}'\n[ \"$1\" = --help ] && echo '  frost play DIR [--port N]'\n",
            asked.display()
        );
        std::fs::write(&tool, script).unwrap();
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        // Asked with the test's own limit, not the five seconds a person waits: the system looks a
        // program written a moment ago over before its first run, on a busy machine for seconds.
        let patient = Duration::from_secs(600);
        assert!(plays_exports_within(&tool, patient) && plays_exports(&tool));
        assert_eq!(std::fs::read_to_string(&asked).unwrap(), "once\n");
        // One that is not there, or does not list it, does not play exports.
        assert!(!plays_exports(&dir.path().join("none")));
        let old = dir.path().join("old");
        std::fs::write(&old, "#!/bin/sh\necho '  frost dev GAME.toml --web'\n").unwrap();
        std::fs::set_permissions(&old, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(!plays_exports_within(&old, patient));
    }

    #[cfg(unix)]
    #[test]
    fn an_engine_slow_to_answer_once_is_asked_again_whether_it_plays_exports() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        // Slow until the test lets it answer, as the system's first look at a program just
        // downloaded makes it once: held by a file, not a sleep racing the limit.
        let answers = dir.path().join("answers");
        let tool = dir.path().join("frost");
        let script = format!(
            "#!/bin/sh\nuntil [ -e '{answers}' ]; do /bin/sleep 0.01; done\necho '  frost play DIR [--port N]'\n",
            answers = answers.display()
        );
        std::fs::write(&tool, script).unwrap();
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(!plays_exports_within(&tool, Duration::from_millis(300)));
        std::fs::write(&answers, "").unwrap();
        assert!(plays_exports_within(&tool, Duration::from_secs(600)));
    }

    #[cfg(unix)]
    #[test]
    fn the_engine_is_asked_to_play_in_the_games_folder_and_an_export_in_its_own() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("pong");
        std::fs::create_dir_all(&folder).unwrap();
        let project = folder.join("game.toml");
        let tool = dir.path().join("frost");
        std::fs::write(&tool, "#!/bin/sh\necho \"$@\"\npwd -P\n").unwrap();
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        let here = std::fs::canonicalize(&folder).unwrap().to_string_lossy().into_owned();
        type Run<'a> = &'a dyn Fn(&mut dyn FnMut(String)) -> IdeResult<Ended>;
        let asked = |go: Run| {
            let mut said = Vec::new();
            assert!(go(&mut |line| said.push(line)).unwrap().ok());
            said.sort();
            said
        };
        let run = ToolRun::default();
        let window = asked(&|on| play(&tool, &project, false, None, &run, on));
        assert_eq!(window, [here.clone(), format!("dev {}", project.display())]);
        let browser = asked(&|on| play(&tool, &project, true, None, &run, on));
        assert_eq!(browser, [here.clone(), format!("dev {} --web", project.display())]);
        // An exported folder is played from where it is.
        let played = asked(&|on| play_export(&tool, &folder, None, &run, on));
        assert_eq!(
            played,
            [
                std::fs::canonicalize(&folder).unwrap().to_string_lossy().into_owned(),
                format!("play {}", folder.display())
            ]
        );
        // The exported player starts in its own folder, with nothing asked of it.
        let player = asked(&|on| play_exported(&tool, None, &run, on));
        assert_eq!(player, ["".to_owned(), std::fs::canonicalize(dir.path()).unwrap().to_string_lossy().into_owned()]);
    }
}
