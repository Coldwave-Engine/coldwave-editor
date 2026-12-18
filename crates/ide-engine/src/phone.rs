//! The phones a game can be played on from the editor: the iPhone simulators Xcode has, the
//! Android emulators the SDK has made, and the phones plugged in, each as the engine names it
//! (`frost devices --json`, with the screen it gives: its size, corners and cutout), with the
//! simulators that are not booted added from Xcode's own list (the engine lists booted ones
//! only). What a play on one says as it goes (`frost export ios|android --play`) is read here
//! into the few steps a person follows: the device starting, the player building, the app
//! installing, the game starting, playing.

use serde::{Deserialize, Serialize};
use specta::Type;

/// Which system a phone runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EnginePhoneKind {
    Ios,
    Android,
}

/// What is cut out of the top of a screen, as the engine says it: `island` (an iPhone's,
/// whose shape is the system's) or `rect`, in pixels from the top left of the screen upright.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePhoneCutout {
    pub kind: String,
    pub x: Option<u32>,
    pub y: Option<u32>,
    pub w: Option<u32>,
    pub h: Option<u32>,
}

/// A device's screen as `frost devices --json` gives it: upright, in pixels; pixels to a
/// point; the radius of its corners in pixels; what is cut out of it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePhoneScreen {
    pub w: u32,
    pub h: u32,
    pub scale: f64,
    pub corner: Option<u32>,
    pub cutout: Option<EnginePhoneCutout>,
}

/// One device a game can be played on.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePhone {
    /// How the editor names it again: `sim:UDID`, `avd:NAME`, `android:SERIAL`, `iphone:UDID`.
    pub id: String,
    /// Its name for a person: `iPhone 17`, the emulator's name, the phone's model.
    pub name: String,
    pub kind: EnginePhoneKind,
    /// A phone in a hand, not a simulator or an emulator.
    pub real: bool,
    /// Whether it can take a game now, without being started first.
    pub ready: bool,
    /// The state in the engine's (or Xcode's) word: ready, booted, shutdown, stopped,
    /// unauthorized, offline, locked.
    pub state: String,
    /// The system's version, when it is said (`17`, `iOS 27.2`).
    pub os: Option<String>,
    /// Android's serial of a running device (`emulator-5554`), which the Display opens it by.
    pub serial: Option<String>,
    /// Known once the device has started (the engine reads it of a running device).
    pub screen: Option<EnginePhoneScreen>,
}

/// The devices, with why a whole system has none when it cannot be asked.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePhones {
    pub phones: Vec<EnginePhone>,
    /// Why there are no iPhone simulators: no Xcode, no iOS platform. In plain words.
    pub ios: Option<String>,
    /// Why there are no Android devices: no SDK, no emulator made. In plain words.
    pub android: Option<String>,
    /// Why the engine could not be asked at all, in its words.
    pub engine: Option<String>,
}

/// A button of the device the editor presses for a person or an agent: Android's Home and Back.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EnginePhoneButton {
    Home,
    Back,
}

/// The step a play on a phone is at.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EnginePhonePhase {
    /// The simulator or emulator is starting.
    Booting,
    /// The engine writes the app, building its player when it must.
    Building,
    /// The app goes onto the device.
    Installing,
    /// The game is being started there.
    Starting,
    Playing,
}

/// What a play on a phone says while it goes.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum EnginePhoneEvent {
    Phase {
        phase: EnginePhonePhase,
    },
    /// One line the tool printed, as it printed it.
    Line {
        text: String,
    },
    /// The device the game goes to, once it is known: its Display target (`ios:UDID`,
    /// `android:TRANSPORT:SERIAL` is found by the window from `serial`).
    Device {
        udid: Option<String>,
        serial: Option<String>,
    },
}

/// How a play on a phone ended.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePhonePlayed {
    pub end: crate::EngineRunEnd,
    /// The game is playing on the device.
    pub playing: bool,
    /// What to do about a refusal, in plain words, when the editor knows: what to install.
    pub plain: Option<String>,
    /// The engine stopped for Android's GameActivity, which it fetches once when asked.
    pub fetch: bool,
    /// From the press to the game playing (or to the refusal), in milliseconds.
    pub ms: u32,
    /// The app's id on the device, as the engine said it.
    pub app: Option<String>,
}

/// The rows of `frost devices --json` as phones: emulators made and not running are
/// `avd:NAME`, running Android devices `android:SERIAL`, booted simulators `bootedsim:NAME`
/// (made `sim:UDID` by [`merge_simulators`]), iPhones `iphone:UDID`.
pub fn parse_devices(text: &str) -> Vec<EnginePhone> {
    let Ok(serde_json::Value::Array(rows)) = serde_json::from_str::<serde_json::Value>(text.trim()) else {
        return Vec::new();
    };
    rows.iter().filter_map(row).collect()
}

fn row(row: &serde_json::Value) -> Option<EnginePhone> {
    let text = |key: &str| row[key].as_str().map(str::to_owned);
    let kind = text("kind")?;
    let name = text("name")?;
    let state = text("state").unwrap_or_default();
    let serial = text("serial");
    let screen = serde_json::from_value::<EnginePhoneScreen>(row["screen"].clone()).ok();
    let (id, system, real) = match kind.as_str() {
        "emulator" => match &serial {
            Some(serial) => (format!("android:{serial}"), EnginePhoneKind::Android, false),
            None => (format!("avd:{name}"), EnginePhoneKind::Android, false),
        },
        "android" => (format!("android:{}", serial.clone()?), EnginePhoneKind::Android, true),
        "simulator" => (format!("bootedsim:{name}"), EnginePhoneKind::Ios, false),
        "ios" => (format!("iphone:{}", text("udid")?), EnginePhoneKind::Ios, true),
        _ => return None,
    };
    let ready = matches!(state.as_str(), "ready" | "booted");
    Some(EnginePhone { id, name, kind: system, real, ready, state, os: text("os"), serial, screen })
}

/// The iPhone simulators of the newest iOS Xcode has (`xcrun simctl list devices available
/// --json`), and any other iPhone simulator that is booted, joined with the engine's rows:
/// a booted one keeps the engine's screen. The order: real phones, then booted and running
/// devices, then the rest, each by name.
pub fn merge_simulators(mut phones: Vec<EnginePhone>, simctl: &str) -> Vec<EnginePhone> {
    let simulators = parse_simulators(simctl);
    let booted: Vec<EnginePhone> = phones.iter().filter(|p| p.id.starts_with("bootedsim:")).cloned().collect();
    phones.retain(|p| !p.id.starts_with("bootedsim:"));
    for (udid, name, os, state) in simulators {
        // The engine names a booted simulator with its system: `iPhone 17 (iOS 27.2)`.
        let named = |p: &&EnginePhone| {
            p.name == name || p.name.strip_prefix(name.as_str()).is_some_and(|rest| rest.starts_with(" ("))
        };
        let engine = booted.iter().find(|p| named(p) && state == "Booted");
        phones.push(EnginePhone {
            id: format!("sim:{udid}"),
            name,
            kind: EnginePhoneKind::Ios,
            real: false,
            ready: state == "Booted",
            state: state.to_lowercase(),
            os: Some(os),
            serial: None,
            screen: engine.and_then(|p| p.screen.clone()),
        });
    }
    phones.sort_by(|a, b| (!a.real, !a.ready, &a.name).cmp(&(!b.real, !b.ready, &b.name)));
    phones
}

/// `(udid, name, "iOS 27.2", state)` of each iPhone simulator of the newest iOS, and of every
/// booted one, from simctl's JSON.
fn parse_simulators(text: &str) -> Vec<(String, String, String, String)> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else { return Vec::new() };
    let Some(groups) = value["devices"].as_object() else { return Vec::new() };
    // `com.apple.CoreSimulator.SimRuntime.iOS-27-2` is iOS 27.2.
    let version = |runtime: &str| -> Option<Vec<u32>> {
        let numbers = runtime.rsplit('.').next()?.strip_prefix("iOS-")?;
        numbers.split('-').map(|n| n.parse().ok()).collect()
    };
    let newest = groups.keys().filter_map(|runtime| version(runtime)).max();
    let mut found = Vec::new();
    for (runtime, devices) in groups {
        let Some(numbers) = version(runtime) else { continue };
        let os = format!("iOS {}", numbers.iter().map(u32::to_string).collect::<Vec<_>>().join("."));
        for device in devices.as_array().into_iter().flatten() {
            let (Some(udid), Some(name), Some(state)) =
                (device["udid"].as_str(), device["name"].as_str(), device["state"].as_str())
            else {
                continue;
            };
            let iphone = name.starts_with("iPhone");
            let available = device["isAvailable"].as_bool().unwrap_or(true);
            if iphone && available && (Some(&numbers) == newest.as_ref() || state == "Booted") {
                found.push((udid.to_owned(), name.to_owned(), os.clone(), state.to_owned()));
            }
        }
    }
    found
}

/// The step a line of `frost export … --play` says the play has come to.
pub fn phase_of(line: &str) -> Option<EnginePhonePhase> {
    let line = line.trim();
    if line.starts_with("building the ") || line.ends_with("is built already") || line.ends_with("nothing is built") {
        Some(EnginePhonePhase::Building)
    } else if line.starts_with("no simulator is booted: booting") || line.starts_with("no Android device is") {
        Some(EnginePhonePhase::Booting)
    } else if line.starts_with("the app's id is ") || line.starts_with("installing on ") {
        Some(EnginePhonePhase::Installing)
    } else if line.starts_with("playing on ") || line.starts_with("playing in the simulator") {
        Some(EnginePhonePhase::Playing)
    } else {
        None
    }
}

/// The app's id in `the app's id is ID`.
pub fn app_of(line: &str) -> Option<String> {
    line.trim().strip_prefix("the app's id is ").map(|id| id.trim().to_owned()).filter(|id| !id.is_empty())
}

/// What to do about an engine's refusal of a play on a phone, in plain words, when the
/// refusal is one a person fixes by installing something. The engine's own sentence stays
/// beside it.
pub fn plain_words(code: Option<&str>, message: &str) -> Option<String> {
    let words = match code? {
        "E0500" => "Install Xcode and its iOS platform (Xcode › Settings › Components), then play again.",
        "E0535" => "Install the Android SDK and NDK (Android Studio › Settings › Android SDK), then play again.",
        "E0517" if message.contains("checkout it builds players from") => {
            "The engine's checkout has moved on since this frost was built: build frost again there (`cargo build -p frost_cli`), then play again."
        }
        "E0556" => "This game needs Android's GameActivity, which the engine fetches once. Fetch it and play.",
        "E0510" if message.contains("phone players") || message.contains("no ios") || message.contains("android") => {
            "The engine the editor uses has no phone players. In Settings › Engine choose a frost built in a Coldwave checkout, or a download made with phone players."
        }
        _ if message.contains("rustup target add") => {
            "The engine builds the phone's player here and needs Rust's target for it: run the `rustup target add` it names, then play again."
        }
        _ => return None,
    };
    Some(words.to_owned())
}

/// Why a system has no devices, in plain words, from what was found on this computer.
pub fn none_words(kind: EnginePhoneKind, tool_found: bool, made: bool) -> Option<String> {
    let words = match (kind, tool_found, made) {
        (_, true, true) => return None,
        (EnginePhoneKind::Ios, false, _) => {
            "Install Xcode and its iOS platform (Xcode › Settings › Components) to play in the iPhone simulator."
        }
        (EnginePhoneKind::Ios, true, false) => {
            "Xcode has no iPhone simulator: add one in Xcode › Window › Devices and Simulators."
        }
        (EnginePhoneKind::Android, false, _) => {
            "Install the Android SDK with its emulator (Android Studio › Settings › Android SDK) to play in an emulator."
        }
        (EnginePhoneKind::Android, true, false) => {
            "The Android SDK has no emulator made: make one in Android Studio's Device Manager."
        }
    };
    Some(words.to_owned())
}

#[cfg(test)]
#[path = "phone_tests.rs"]
mod tests;
