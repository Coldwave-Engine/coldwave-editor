//! The game played on a phone from the editor: the devices, a play on one (the device
//! started when it is not running, the export with `--play`), playing again after a save, and
//! stopping (the game ended there, and the device only when this play started it). The same
//! steps serve the person's menu and an agent's tools (mcp/phone.rs). An agent touches the
//! phone only while the person has let agents play it in the phone's view; the person's own
//! touch, or a new play, takes that back.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Instant;

use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::{
    EnginePhone, EnginePhoneButton, EnginePhoneEvent, EnginePhonePhase, EnginePhonePlayed, EnginePhones, EngineRunKind,
    PhoneTarget, PhoneTouch,
};
use parking_lot::Mutex;

use super::session::find_frost;
use super::{game_project, tool_run};
use crate::Host;
use crate::ops::Channel;

/// What a window plays on a phone now.
#[derive(Clone, Debug)]
pub(crate) struct PhonePlay {
    pub phone: EnginePhone,
    pub target: PhoneTarget,
    pub playing: bool,
    /// The person let agents touch the phone (in the phone's view).
    pub agents: bool,
}

fn plays() -> &'static Mutex<HashMap<String, PhonePlay>> {
    static PLAYS: OnceLock<Mutex<HashMap<String, PhonePlay>>> = OnceLock::new();
    PLAYS.get_or_init(Mutex::default)
}

/// What the window `owner` plays on a phone, if anything.
pub(crate) fn playing(owner: &str) -> Option<PhonePlay> {
    plays().lock().get(owner).cloned()
}

/// The engine the settings name, and the game's project file.
fn game(host: &Host, window: &str) -> IdeResult<(PathBuf, PathBuf)> {
    host.require_trust(window)?;
    let project = host.project(window)?;
    let file = game_project(&project.root)?;
    let settings = project.settings.effective();
    let configured = settings.plugins.get("coldwave-engine").and_then(|own| own.get("frostPath")?.as_str());
    Ok((find_frost(configured)?, file))
}

/// Where a play on a phone writes its app: the game's `export/ios` or `export/android`.
fn out_folder(project: &Path, phone: &EnginePhone) -> PathBuf {
    let system = match phone.kind {
        ide_engine::EnginePhoneKind::Ios => "ios",
        ide_engine::EnginePhoneKind::Android => "android",
    };
    project.parent().unwrap_or(Path::new(".")).join("export").join(system)
}

/// The phones, simulators and emulators a game can be played on, as the engine and Xcode
/// list them, and why a system has none.
#[command(trust = trusted)]
pub async fn engine_phones(host: &Host, window: &str) -> IdeResult<EnginePhones> {
    let (frost, _) = game(host, window)?;
    host.blocking(move || Ok(ide_engine::phones(&frost))).await
}

/// Plays the window's game on `phone`: starts it when it is not running, exports the game for
/// its system and plays it there (`frost export ios|android GAME.toml --out DIR --play`, with
/// `--fetch` when `fetch`). Playing again on the same device (after a save) keeps what the
/// first play started, to stop it with the play. Returns when the game plays, or with why not.
#[command(trust = trusted)]
pub async fn engine_phone_play(
    host: &Host,
    window: &str,
    phone: EnginePhone,
    fetch: bool,
    on_event: Channel<EnginePhoneEvent>,
) -> IdeResult<EnginePhonePlayed> {
    let (frost, project) = game(host, window)?;
    let owner = host.owner_window(window).to_owned();
    let pressed = Instant::now();
    // A play on another device ends the one before, and its device when that play started it.
    let before = plays().lock().remove(&owner);
    let kept = match before {
        // The same device: by its id, or an emulator this play started, now named by its serial.
        Some(before)
            if before.phone.id == phone.id || (phone.serial.is_some() && before.target.serial == phone.serial) =>
        {
            Some(before.target)
        }
        Some(before) => {
            let target = before.target;
            host.blocking(move || {
                ide_engine::stop_phone(&target);
                Ok(())
            })
            .await?;
            None
        }
        None => None,
    };
    let out = out_folder(&project, &phone);
    let tell = on_event.clone();
    let asked = phone.clone();
    let (played, target) = tool_run(host, window, EngineRunKind::Phone, move |run, children| {
        let tell_event = |event| {
            let _ = tell.send(event);
        };
        let mut target = match kept {
            Some(target) => {
                tell_event(EnginePhoneEvent::Device { udid: target.udid.clone(), serial: target.serial.clone() });
                target
            }
            None => ide_engine::start_device(&asked, run, &tell_event)?,
        };
        std::fs::create_dir_all(&out)?;
        tell_event(EnginePhoneEvent::Phase { phase: EnginePhonePhase::Building });
        let mut lines = Vec::new();
        let mut playing = false;
        let mut app = target.app.clone();
        let installs = ide_engine::installs_itself(&asked, &target);
        let ended = ide_engine::play_on_phone(&frost, &project, &asked, &target, &out, fetch, children, run, |text| {
            if let Some(phase) = ide_engine::phase_of(&text) {
                playing |= phase == EnginePhonePhase::Playing;
                tell_event(EnginePhoneEvent::Phase { phase });
            }
            if let Some(said) = ide_engine::app_of(&text) {
                app = Some(said);
            }
            tell_event(EnginePhoneEvent::Line { text: text.clone() });
            lines.push(text);
        })?;
        target.app = app;
        if ended.ok()
            && installs
            && let (Some(udid), Some(app)) = (target.udid.clone(), target.app.clone())
        {
            tell_event(EnginePhoneEvent::Phase { phase: EnginePhonePhase::Installing });
            ide_engine::install_in_simulator(&udid, &out, &app)?;
            playing = true;
            tell_event(EnginePhoneEvent::Phase { phase: EnginePhonePhase::Playing });
        }
        let end = ended.end(run, &lines, "export");
        let playing = playing && ended.ok();
        let plain = end.refusal.as_ref().and_then(|note| ide_engine::plain_words(note.code.as_deref(), &note.message));
        let fetch = end.refusal.as_ref().is_some_and(|note| note.code.as_deref() == Some("E0556"));
        let ms = u32::try_from(pressed.elapsed().as_millis()).unwrap_or(u32::MAX);
        let app = target.app.clone();
        Ok((EnginePhonePlayed { end, playing, plain, fetch, ms, app }, target))
    })
    .await?;
    plays().lock().insert(owner, PhonePlay { phone, target, playing: played.playing, agents: false });
    Ok(played)
}

/// Ends the window's game on its phone, and the device when the play started it. Returns
/// whether there was one.
#[command(trust = trusted)]
pub async fn engine_phone_stop(host: &Host, window: &str) -> IdeResult<bool> {
    let owner = host.owner_window(window).to_owned();
    host.engine.stop_run(&owner, EngineRunKind::Phone);
    let Some(play) = plays().lock().remove(&owner) else { return Ok(false) };
    host.blocking(move || {
        ide_engine::stop_phone(&play.target);
        Ok(true)
    })
    .await
}

/// Lets agents touch the window's phone, or takes that back. Only the person's view calls it.
#[command(trust = trusted)]
pub async fn engine_phone_agents(host: &Host, window: &str, allowed: bool) -> IdeResult<bool> {
    host.require_trust(window)?;
    let owner = host.owner_window(window).to_owned();
    let mut plays = plays().lock();
    let play = plays.get_mut(&owner).ok_or_else(|| IdeError::not_found("The game is not playing on a phone."))?;
    play.agents = allowed && play.playing;
    Ok(play.agents)
}

/// Shows the window's iPhone simulator in the Simulator app, to play it there by hand.
#[command(trust = trusted)]
pub async fn engine_phone_simulator(host: &Host, window: &str) -> IdeResult<()> {
    host.require_trust(window)?;
    let play =
        playing(host.owner_window(window)).ok_or_else(|| IdeError::not_found("The game is not playing on a phone."))?;
    let udid = play.target.udid.ok_or_else(|| IdeError::invalid("This phone is not a simulator."))?;
    host.blocking(move || ide_engine::show_in_simulator(&udid)).await
}

/// The window's play on a phone, while the game plays there.
fn played(host: &Host, window: &str) -> IdeResult<PhonePlay> {
    playing(host.owner_window(window))
        .filter(|play| play.playing)
        .ok_or_else(|| IdeError::not_found("The game is not playing on a phone: phone_play first."))
}

/// Refused unless the person let agents play the window's phone (in the phone's view).
pub(crate) fn agents_may(host: &Host, window: &str) -> IdeResult<()> {
    if played(host, window)?.agents {
        return Ok(());
    }
    Err(IdeError::invalid(
        "The person has not let agents touch the phone: they allow it in the phone's view (Let agents play). Ask them.",
    ))
}

/// Stands the window's phone on its side (`side`), or upright; left out, the other way than it
/// stands. Returns whether it stands on its side now. An iPhone is turned in the Simulator app
/// or in the hand, and the refusal says so.
#[command(trust = trusted)]
pub async fn engine_phone_turn(host: &Host, window: &str, side: Option<bool>) -> IdeResult<bool> {
    host.require_trust(window)?;
    turn(host, window, side).await
}

pub(crate) async fn turn(host: &Host, window: &str, side: Option<bool>) -> IdeResult<bool> {
    let owner = host.owner_window(window).to_owned();
    let mut target = played(host, window)?.target;
    let side = side.unwrap_or(!target.side);
    let turned = host
        .blocking(move || {
            ide_engine::turn_phone(&mut target, side)?;
            Ok(target)
        })
        .await?;
    // What it stood like before the first turn is kept with the play, to put it back on Stop.
    if let Some(play) = plays().lock().get_mut(&owner) {
        play.target.rotation = turned.rotation;
        play.target.side = turned.side;
    }
    Ok(side)
}

/// Presses Home or Back on the window's phone. An iPhone has no Back, and its Home is in the
/// Simulator app or the hand: the refusal says so.
#[command(trust = trusted)]
pub async fn engine_phone_press(host: &Host, window: &str, button: EnginePhoneButton) -> IdeResult<()> {
    host.require_trust(window)?;
    press(host, window, button).await
}

pub(crate) async fn press(host: &Host, window: &str, button: EnginePhoneButton) -> IdeResult<()> {
    let target = played(host, window)?.target;
    host.blocking(move || ide_engine::press_phone(&target, button)).await
}

/// The window's phone's screen now, kept with the game: a PNG in its `export/screenshots`,
/// named after the device and a number. Returns its path.
#[command(trust = trusted)]
pub async fn engine_phone_screenshot(host: &Host, window: &str) -> IdeResult<String> {
    let (_, project) = game(host, window)?;
    let play = played(host, window)?;
    let folder = project.parent().unwrap_or(Path::new(".")).join("export").join("screenshots");
    host.blocking(move || {
        let png = ide_engine::phone_picture(&play.target)?;
        std::fs::create_dir_all(&folder)?;
        let file = screenshot_file(&folder, &play.phone.name);
        std::fs::write(&file, png)?;
        Ok(file.to_string_lossy().into_owned())
    })
    .await
}

/// The first free `<device> <n>.png` in `folder`, the device's name kept to letters, digits,
/// spaces and dashes.
fn screenshot_file(folder: &Path, device: &str) -> PathBuf {
    let name: String = device.chars().filter(|c| c.is_alphanumeric() || *c == ' ' || *c == '-').collect();
    let name = if name.trim().is_empty() { "phone" } else { name.trim() };
    (1..).map(|n| folder.join(format!("{name} {n}.png"))).find(|file| !file.exists()).unwrap_or_default()
}

/// The window's phone's screen now, as a PNG file under the editor's data folder; its path,
/// width and height.
pub(crate) async fn picture(host: &Host, window: &str) -> IdeResult<(PathBuf, u32, u32)> {
    let owner = host.owner_window(window).to_owned();
    let play =
        playing(&owner).ok_or_else(|| IdeError::not_found("The game is not playing on a phone: phone_play first."))?;
    let folder = host.data_dir.join("phone");
    host.blocking(move || {
        let png = ide_engine::phone_picture(&play.target)?;
        let (w, h) = ide_engine::png_size(&png).ok_or_else(|| IdeError::unavailable("The device gave no picture."))?;
        std::fs::create_dir_all(&folder)?;
        let name: String = owner.chars().filter(char::is_ascii_alphanumeric).collect();
        let file = folder.join(format!("{name}.png"));
        std::fs::write(&file, png)?;
        Ok((file, w, h))
    })
    .await
}

/// A touch on the window's phone by an agent: refused unless the person let agents play it.
pub(crate) async fn agent_touch(host: &Host, window: &str, touch: PhoneTouch) -> IdeResult<()> {
    let play = playing(host.owner_window(window))
        .ok_or_else(|| IdeError::not_found("The game is not playing on a phone: phone_play first."))?;
    if !play.agents {
        return Err(IdeError::invalid(
            "The person has not let agents touch the phone: they allow it in the phone's view (Let agents play). Ask them.",
        ));
    }
    host.blocking(move || ide_engine::phone_touch(&play.target, touch)).await
}

ide_command::domain!(
    engine_phone: engine_phones,
    engine_phone_play,
    engine_phone_stop,
    engine_phone_agents,
    engine_phone_simulator,
    engine_phone_turn,
    engine_phone_press,
    engine_phone_screenshot
);

#[cfg(test)]
mod tests {
    use super::super::tests::open;
    use super::*;
    use ide_engine::EnginePhoneKind;

    fn simulator() -> EnginePhone {
        EnginePhone {
            id: "sim:AAAAAAAA-0000-4000-8000-000000000017".into(),
            name: "iPhone 17".into(),
            kind: EnginePhoneKind::Ios,
            real: false,
            ready: true,
            state: "booted".into(),
            os: Some("iOS 27.2".into()),
            serial: None,
            screen: None,
        }
    }

    #[tokio::test]
    async fn an_agent_touches_the_phone_only_with_the_persons_leave() {
        let base = tempfile::tempdir().unwrap();
        let (host, _, _) = open(base.path());
        let tap = PhoneTouch::Tap { x: 0.5, y: 0.5 };
        // Nothing plays: nothing to touch, nothing to allow, nothing to stop.
        assert!(agent_touch(&host, "main", tap).await.unwrap_err().message.contains("phone_play first"));
        assert!(engine_phone_agents(&host, "main", true).await.is_err());
        assert!(!engine_phone_stop(&host, "main").await.unwrap());
        let target = PhoneTarget { udid: Some("AAAAAAAA-0000-4000-8000-000000000017".into()), ..Default::default() };
        plays().lock().insert("main".into(), PhonePlay { phone: simulator(), target, playing: true, agents: false });
        let refused = agent_touch(&host, "main", tap).await.unwrap_err();
        assert!(refused.message.contains("has not let agents touch the phone"), "{}", refused.message);
        assert!(engine_phone_agents(&host, "main", true).await.unwrap());
        // Allowed, an iPhone simulator still takes no touch from here, and says so.
        let simulator_said = agent_touch(&host, "main", tap).await.unwrap_err();
        assert!(simulator_said.message.contains("iPhone simulator takes no touch"), "{}", simulator_said.message);
        // The person's own touch takes the leave back.
        assert!(!engine_phone_agents(&host, "main", false).await.unwrap());
        assert!(agent_touch(&host, "main", tap).await.unwrap_err().message.contains("has not let agents"));
        // A turn, Home and Back are an agent's only with the same leave; an iPhone simulator takes none, and says why.
        assert!(engine_phone_agents(&host, "main", true).await.unwrap());
        agents_may(&host, "main").unwrap();
        let turned = turn(&host, "main", None).await.unwrap_err();
        assert!(turned.message.contains("turned in the Simulator app"), "{}", turned.message);
        let back = press(&host, "main", EnginePhoneButton::Back).await.unwrap_err();
        assert!(back.message.contains("no Back button"), "{}", back.message);
        assert!(!engine_phone_agents(&host, "main", false).await.unwrap());
        assert!(agents_may(&host, "main").unwrap_err().message.contains("has not let agents"));
        // A play that is not playing (refused) gives no leave.
        plays().lock().get_mut("main").unwrap().playing = false;
        assert!(!engine_phone_agents(&host, "main", true).await.unwrap());
        assert!(press(&host, "main", EnginePhoneButton::Home).await.unwrap_err().message.contains("phone_play first"));
        plays().lock().remove("main");
    }

    #[test]
    fn a_screenshot_takes_the_first_free_number_after_the_devices_name() {
        let folder = tempfile::tempdir().unwrap();
        assert_eq!(screenshot_file(folder.path(), "iPhone 17"), folder.path().join("iPhone 17 1.png"));
        std::fs::write(folder.path().join("iPhone 17 1.png"), b"").unwrap();
        assert_eq!(screenshot_file(folder.path(), "iPhone 17"), folder.path().join("iPhone 17 2.png"));
        assert_eq!(screenshot_file(folder.path(), "../"), folder.path().join("phone 1.png"));
    }
}
