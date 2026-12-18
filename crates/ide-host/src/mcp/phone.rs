//! The phone, for the editor's agent: the devices, the game played on one, the phone's
//! picture, a tap or a swipe on it, and stopping. The same steps as the person's phone menu
//! (ops/engine/phone.rs). Playing writes the app into the game's `export` folder and starts
//! the device, so it is a write; touching needs the person's leave, given in the phone's view
//! and taken back by their own touch.

use ide_core::{IdeError, IdeResult};
use ide_engine::{EnginePhone, EnginePhoneButton, PhoneTouch};
use serde_json::json;

use super::tool::{Call, Output, Param, ParamType, Tool};
use crate::ops::engine::phone;

/// A parameter that is a number, which the tool's own types do not name.
fn number(tool: Tool, name: &'static str, description: &'static str, required: bool) -> Tool {
    let param = if required { Param::required } else { Param::optional };
    let mut tool = tool.param(param(name, ParamType::Integer, description));
    tool.metadata.input_schema["properties"][name]["type"] = json!("number");
    tool
}

pub fn tools() -> Vec<Tool> {
    let touch = Tool::new(
        "phone_touch",
        "Touches the phone the game plays on, as a finger does: a tap at x, y (fractions of the screen's width and height, 0 to 1, from the top left as phone_picture shows it), or with to_x, to_y a swipe there over ms milliseconds (default 300). Only while the person has let agents play the phone in its view; their own touch takes that back. The iPhone simulator takes no touch from the editor yet. Take a new phone_picture to see what it did.",
        phone_touch,
    )
    .write();
    let touch = number(touch, "x", "From the left, 0 to 1", true);
    let touch = number(touch, "y", "From the top, 0 to 1", true);
    let touch = number(touch, "to_x", "A swipe's end, from the left, 0 to 1", false);
    let touch = number(touch, "to_y", "A swipe's end, from the top, 0 to 1", false);
    let touch = touch.param(Param::optional("ms", ParamType::Integer, "How long a swipe lasts, up to 5000"));
    vec![
        Tool::new(
            "phone_devices",
            "The phones, iPhone simulators and Android emulators the game can be played on, as the engine (`frost devices`) and Xcode list them: each with its id, name, system, whether it is a real phone, whether it is running, and its screen once known. Why a system has none, in plain words.",
            phone_devices,
        ),
        Tool::new(
            "phone_play",
            "Plays the game on a device, as the person's Play on a phone does: starts the simulator or emulator when it is not running, exports the game for its system with the editor's engine (`frost export ios|android --play`) and starts it there. Returns when the game plays, with how long it took, or with why not in the engine's words and what to install. Playing again on the same device after a change puts the change there.",
            phone_play,
        )
        .write()
        .param(Param::required("device", ParamType::String, "The device's id or name, as phone_devices gives it"))
        .param(Param::optional("fetch", ParamType::Boolean, "Let the engine fetch Android's GameActivity once, when it asked for it")),
        Tool::new(
            "phone_picture",
            "The screen of the phone the game plays on, now, written as a PNG file: answers its path (read it to see the phone), width and height in the phone's pixels.",
            phone_picture,
        ),
        touch,
        Tool::new(
            "phone_rotate",
            "Turns the phone the game plays on, as the Rotate of the phone's bar does: on its side, or upright. Only while the person has let agents play the phone in its view. An Android emulator or phone turns; an iPhone is turned in the Simulator app or in the hand, and the answer says so. Take a new phone_picture to see it.",
            phone_rotate,
        )
        .write()
        .param(Param::optional("to", ParamType::String, "upright or side; left out, the other way than it stands")),
        Tool::new(
            "phone_home",
            "Presses Home on the phone the game plays on, as the Home of the phone's bar does: the game goes behind the system's home screen. Only while the person has let agents play the phone. Android only: the answer says why an iPhone takes none.",
            phone_home,
        )
        .write(),
        Tool::new(
            "phone_back",
            "Presses Back on the phone the game plays on, as the Back of the phone's bar does: the game hears Android's back. Only while the person has let agents play the phone. An iPhone has no Back.",
            phone_back,
        )
        .write(),
        Tool::new(
            "phone_stop",
            "Ends the game on its phone, and stops the simulator or emulator when the play started it (only that one, by its own id).",
            phone_stop,
        )
        .write(),
    ]
}

async fn phone_devices(call: Call) -> IdeResult<Output> {
    let host = call.host();
    Output::json(phone::engine_phones(&host, call.window()).await?)
}

async fn phone_play(call: Call) -> IdeResult<Output> {
    call.project.require_trust()?;
    let asked = call.str("device")?;
    let fetch = call.flag("fetch", false)?;
    let host = call.host();
    let window = call.window().to_owned();
    let listed = phone::engine_phones(&host, &window).await?;
    let found: Vec<&EnginePhone> = listed.phones.iter().filter(|p| p.id == asked || p.name == asked).collect();
    let device = match found.as_slice() {
        [one] => (*one).clone(),
        [] => return Err(IdeError::not_found(format!("There is no device {asked:?}: phone_devices lists them"))),
        _ => return Err(IdeError::invalid(format!("Several devices are named {asked:?}: name one by its id"))),
    };
    let channel = crate::ops::Channel::new(|_| {});
    let played = phone::engine_phone_play(&host, &window, device.clone(), fetch, channel).await?;
    Output::json(json!({
        "device": device.name,
        "playing": played.playing,
        "seconds": f64::from(played.ms) / 1000.0,
        "refusal": played.end.refusal.as_ref().map(|note| &note.message),
        "whatToDo": played.plain,
        "app": played.app,
    }))
}

async fn phone_picture(call: Call) -> IdeResult<Output> {
    let host = call.host();
    let (path, width, height) = phone::picture(&host, call.window()).await?;
    Output::json(json!({ "path": path.to_string_lossy(), "width": width, "height": height }))
}

fn fraction(call: &Call, name: &str) -> IdeResult<Option<f64>> {
    match call.args.get(name).filter(|v| !v.is_null()) {
        None => Ok(None),
        Some(value) => value.as_f64().map(Some).ok_or_else(|| IdeError::invalid(format!("{name} must be a number"))),
    }
}

async fn phone_touch(call: Call) -> IdeResult<Output> {
    call.project.require_trust()?;
    let x = fraction(&call, "x")?.ok_or_else(|| IdeError::invalid("x is needed"))?;
    let y = fraction(&call, "y")?.ok_or_else(|| IdeError::invalid("y is needed"))?;
    let touch = match (fraction(&call, "to_x")?, fraction(&call, "to_y")?) {
        (Some(to_x), Some(to_y)) => {
            let ms = call.opt_i64("ms")?.unwrap_or(300);
            PhoneTouch::Swipe { x, y, to_x, to_y, ms: u32::try_from(ms).unwrap_or(u32::MAX) }
        }
        (None, None) => PhoneTouch::Tap { x, y },
        _ => return Err(IdeError::invalid("A swipe has both to_x and to_y")),
    };
    let host = call.host();
    phone::agent_touch(&host, call.window(), touch).await?;
    Output::json(json!({ "done": true, "note": "Take a new phone_picture to see what it did." }))
}

async fn phone_stop(call: Call) -> IdeResult<Output> {
    call.project.require_trust()?;
    let host = call.host();
    let stopped = phone::engine_phone_stop(&host, call.window()).await?;
    Output::json(json!({ "stopped": stopped }))
}

async fn phone_rotate(call: Call) -> IdeResult<Output> {
    call.project.require_trust()?;
    let side = match call.opt_str("to")?.as_deref() {
        None => None,
        Some("upright") => Some(false),
        Some("side") => Some(true),
        Some(other) => return Err(IdeError::invalid(format!("to is upright or side, not {other:?}"))),
    };
    let host = call.host();
    phone::agents_may(&host, call.window())?;
    let side = phone::turn(&host, call.window(), side).await?;
    Output::json(
        json!({ "stands": if side { "side" } else { "upright" }, "note": "Take a new phone_picture to see it." }),
    )
}

async fn phone_home(call: Call) -> IdeResult<Output> {
    press(call, EnginePhoneButton::Home).await
}

async fn phone_back(call: Call) -> IdeResult<Output> {
    press(call, EnginePhoneButton::Back).await
}

async fn press(call: Call, button: EnginePhoneButton) -> IdeResult<Output> {
    call.project.require_trust()?;
    let host = call.host();
    phone::agents_may(&host, call.window())?;
    phone::press(&host, call.window(), button).await?;
    Output::json(json!({ "done": true, "note": "Take a new phone_picture to see what it did." }))
}
