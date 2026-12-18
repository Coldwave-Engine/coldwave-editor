//! Playing a game on a phone from the editor: the devices asked of the engine and of Xcode,
//! the simulator or emulator started when it is not running (and only that one stopped
//! again, by its own id), the export with `--play`, and for an agent the device's picture and
//! a tap or a swipe on it. Every command is run with a deadline and ends with the run.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};

use ide_core::{IdeError, IdeResult};

use crate::children::Children;
use crate::phone::{
    EnginePhone, EnginePhoneButton, EnginePhoneEvent, EnginePhoneKind, EnginePhonePhase, EnginePhones,
    merge_simulators, none_words, parse_devices,
};
use crate::tool::{Ended, ToolRun, run_lines};

/// Variables a phone's tools need beyond a game's: where the SDKs and Rust's tools are.
const PHONE_ENV: &[&str] = &[
    "ANDROID_HOME",
    "ANDROID_SDK_ROOT",
    "ANDROID_NDK_HOME",
    "ANDROID_NDK_ROOT",
    "JAVA_HOME",
    "DEVELOPER_DIR",
    "CARGO_HOME",
    "RUSTUP_HOME",
    "RUSTC_WRAPPER",
    "SCCACHE_DIR",
];

fn phone_env(command: &mut Command) -> &mut Command {
    crate::children::limit_env(command);
    for name in PHONE_ENV {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command
}

/// Runs `command` to its end within `limit`, returning what it printed, or why not.
fn output(command: &mut Command, limit: Duration) -> IdeResult<String> {
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let child = command.spawn().map_err(|e| IdeError::unavailable(e.to_string()))?;
    let pid = child.id();
    let (send, done) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = send.send(child.wait_with_output());
    });
    match done.recv_timeout(limit) {
        Ok(Ok(out)) if out.status.success() => Ok(String::from_utf8_lossy(&out.stdout).into_owned()),
        Ok(Ok(out)) => {
            let said = String::from_utf8_lossy(&out.stderr).trim().to_owned();
            Err(IdeError::unavailable(if said.is_empty() { format!("ended with {}", out.status) } else { said }))
        }
        Ok(Err(e)) => Err(IdeError::unavailable(e.to_string())),
        Err(_) => {
            ide_core::process::kill_tree_of(pid);
            Err(IdeError::unavailable("did not answer in time"))
        }
    }
}

fn bytes(command: &mut Command, limit: Duration) -> IdeResult<Vec<u8>> {
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    let child = command.spawn().map_err(|e| IdeError::unavailable(e.to_string()))?;
    let pid = child.id();
    let (send, done) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = send.send(child.wait_with_output());
    });
    match done.recv_timeout(limit) {
        Ok(Ok(out)) if out.status.success() => Ok(out.stdout),
        Ok(_) => Err(IdeError::unavailable("The device did not give its picture.")),
        Err(_) => {
            ide_core::process::kill_tree_of(pid);
            Err(IdeError::unavailable("The device did not give its picture in time."))
        }
    }
}

fn xcrun() -> Option<PathBuf> {
    let path = PathBuf::from("/usr/bin/xcrun");
    (cfg!(target_os = "macos") && path.is_file()).then_some(path)
}

fn simctl() -> IdeResult<Command> {
    let xcrun = xcrun().ok_or_else(|| IdeError::unavailable("Xcode is not installed on this computer."))?;
    let mut command = Command::new(xcrun);
    command.arg("simctl");
    Ok(command)
}

fn adb() -> IdeResult<Command> {
    let adb = ide_android::adb_executable()
        .ok_or_else(|| IdeError::unavailable("The Android SDK's platform-tools (adb) are not installed."))?;
    Ok(Command::new(adb))
}

/// Every device a game can be played on: the engine's rows (`frost devices --json`) joined
/// with Xcode's simulators, and why a system has none.
pub fn phones(frost: &Path) -> EnginePhones {
    let mut said = EnginePhones::default();
    let mut command = Command::new(frost);
    phone_env(&mut command).args(["devices", "--json"]);
    let rows = match output(&mut command, Duration::from_secs(30)) {
        Ok(text) => parse_devices(&text),
        Err(error) => {
            said.engine = Some(error.message);
            Vec::new()
        }
    };
    let simctl_json = simctl()
        .ok()
        .and_then(|mut c| output(c.args(["list", "devices", "available", "--json"]), Duration::from_secs(20)).ok());
    said.phones = merge_simulators(rows, simctl_json.as_deref().unwrap_or_default());
    let has = |kind, real| said.phones.iter().any(|p| p.kind == kind && p.real == real);
    said.ios = none_words(EnginePhoneKind::Ios, simctl_json.is_some(), has(EnginePhoneKind::Ios, false));
    let android_tools = ide_android::adb_executable().is_some() && ide_android::emulator_executable().is_some();
    said.android = none_words(
        EnginePhoneKind::Android,
        android_tools,
        has(EnginePhoneKind::Android, false) || has(EnginePhoneKind::Android, true),
    );
    said
}

/// A simulator or an emulator this play started, so that it, and only it, is stopped again.
#[derive(Clone, Debug, PartialEq)]
pub enum PhoneStarted {
    Simulator { udid: String },
    Emulator { pid: u32, serial: String },
}

/// Where a play goes, once the device is running.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PhoneTarget {
    pub udid: Option<String>,
    pub serial: Option<String>,
    pub started: Option<PhoneStarted>,
    pub app: Option<String>,
    /// Android's auto-rotate as it was before the editor first turned the device (`0` or
    /// `1`), put back when the play stops.
    pub rotation: Option<String>,
    /// The device stands on its side, as the editor turned it.
    pub side: bool,
}

fn udid_of(id: &str) -> Option<&str> {
    id.strip_prefix("sim:").filter(|udid| udid.len() == 36 && udid.chars().all(|c| c.is_ascii_hexdigit() || c == '-'))
}

/// The booted simulators' UDIDs, from `simctl list devices booted`.
fn booted() -> Vec<String> {
    let listed =
        simctl().ok().and_then(|mut c| output(c.args(["list", "devices", "booted"]), Duration::from_secs(20)).ok());
    listed
        .unwrap_or_default()
        .lines()
        .filter(|line| line.contains("(Booted)"))
        .filter_map(|line| line.split(['(', ')']).find(|part| part.len() == 36 && part.matches('-').count() == 4))
        .map(str::to_owned)
        .collect()
}

/// Starts the device `phone` names when it is not running, and says where the game goes.
pub fn start_device(phone: &EnginePhone, run: &ToolRun, tell: &dyn Fn(EnginePhoneEvent)) -> IdeResult<PhoneTarget> {
    let mut target = PhoneTarget::default();
    if let Some(udid) = udid_of(&phone.id) {
        target.udid = Some(udid.to_owned());
        if !booted().iter().any(|b| b == udid) {
            tell(EnginePhoneEvent::Phase { phase: EnginePhonePhase::Booting });
            output(simctl()?.args(["boot", udid]), Duration::from_secs(120))
                .map_err(|e| IdeError::unavailable(format!("{} did not start: {}", phone.name, e.message)))?;
            target.started = Some(PhoneStarted::Simulator { udid: udid.to_owned() });
            output(simctl()?.args(["bootstatus", udid, "-b"]), Duration::from_secs(240))
                .map_err(|e| IdeError::unavailable(format!("{} did not finish starting: {}", phone.name, e.message)))?;
        }
    } else if let Some(avd) = phone.id.strip_prefix("avd:") {
        tell(EnginePhoneEvent::Phase { phase: EnginePhonePhase::Booting });
        let (pid, serial) = start_emulator(avd, run)?;
        target.started = Some(PhoneStarted::Emulator { pid, serial: serial.clone() });
        target.serial = Some(serial);
    } else if let Some(serial) = phone.id.strip_prefix("android:") {
        target.serial = Some(serial.to_owned());
    }
    tell(EnginePhoneEvent::Device { udid: target.udid.clone(), serial: target.serial.clone() });
    Ok(target)
}

/// Starts the emulator `avd` with no window of its own (its screen is the editor's), in a
/// group of its own, and waits until its system has started. Returns its pid and serial.
fn start_emulator(avd: &str, run: &ToolRun) -> IdeResult<(u32, String)> {
    if avd.is_empty() || !avd.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) {
        return Err(IdeError::invalid("That is not an emulator's name."));
    }
    let emulator = ide_android::emulator_executable()
        .ok_or_else(|| IdeError::unavailable("The Android SDK's emulator is not installed."))?;
    let before = running_emulators();
    let mut command = Command::new(emulator);
    command.args(["-avd", avd, "-no-window", "-no-audio", "-no-boot-anim", "-no-snapshot-save"]);
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    let mut child = ide_core::process::own_group(&mut command)
        .spawn()
        .map_err(|e| IdeError::unavailable(format!("The emulator {avd} did not start: {e}")))?;
    let pid = child.id();
    let deadline = Instant::now() + Duration::from_secs(240);
    // Ends the emulator this started, by its own pid, and reaps it.
    let stop = |child: std::process::Child, why: String| {
        ide_core::process::kill_tree_of(pid);
        std::thread::spawn(move || {
            let mut child = child;
            child.wait()
        });
        IdeError::unavailable(why)
    };
    let mut serial = None;
    while Instant::now() < deadline {
        if run.was_stopped() {
            return Err(stop(child, "Stopped.".into()));
        }
        if let Ok(Some(status)) = child.try_wait() {
            return Err(IdeError::unavailable(format!("The emulator {avd} ended as it started ({status}).")));
        }
        if serial.is_none() {
            serial = running_emulators().into_iter().find(|s| !before.contains(s));
        }
        if let Some(serial) = &serial {
            let started = adb().ok().and_then(|mut c| {
                output(c.args(["-s", serial, "shell", "getprop", "sys.boot_completed"]), Duration::from_secs(10)).ok()
            });
            if started.is_some_and(|said| said.trim() == "1") {
                std::thread::spawn(move || child.wait());
                return Ok((pid, serial.clone()));
            }
        }
        std::thread::sleep(Duration::from_millis(800));
    }
    Err(stop(child, format!("The emulator {avd} did not finish starting in four minutes.")))
}

fn running_emulators() -> Vec<String> {
    let listed = adb().ok().and_then(|mut c| output(c.arg("devices"), Duration::from_secs(15)).ok());
    listed
        .unwrap_or_default()
        .lines()
        .filter_map(|line| line.split_whitespace().next())
        .filter(|serial| serial.starts_with("emulator-"))
        .map(str::to_owned)
        .collect()
}

/// The export of `project` for the phone's system into `out`, playing it there
/// (`frost export ios|android GAME.toml --out DIR --play`): on a simulator by its UDID when
/// another one is booted too (the engine plays on the booted one), with `--device SERIAL` on
/// Android, `--device --play` on an iPhone, `--fetch` when the person asked for it.
#[allow(clippy::too_many_arguments)]
pub fn play(
    frost: &Path,
    project: &Path,
    phone: &EnginePhone,
    target: &PhoneTarget,
    out: &Path,
    fetch: bool,
    children: Option<&Arc<Children>>,
    run: &ToolRun,
    on_line: impl FnMut(String),
) -> IdeResult<Ended> {
    let mut command = Command::new(frost);
    let system = match phone.kind {
        EnginePhoneKind::Ios => "ios",
        EnginePhoneKind::Android => "android",
    };
    phone_env(&mut command).arg("export").arg(system).arg(project).arg("--out").arg(out);
    match phone.kind {
        EnginePhoneKind::Ios if phone.real => {
            command.args(["--device", "--play"]);
        }
        EnginePhoneKind::Ios => {
            // The engine installs in the booted simulator; with another booted too, the
            // editor installs in this one itself after the export.
            if target.udid.as_ref().is_none_or(|udid| booted() == [udid.clone()]) {
                command.arg("--play");
            }
        }
        EnginePhoneKind::Android => {
            if fetch {
                command.arg("--fetch");
            }
            command.arg("--play");
            if let Some(serial) = &target.serial {
                command.args(["--device", serial]);
            }
        }
    }
    if let Some(folder) = project.parent() {
        command.current_dir(folder);
    }
    run_lines(&mut command, children, run, on_line)
}

/// Whether [`play`] left the install to the editor: a simulator beside another booted one.
pub fn installs_itself(phone: &EnginePhone, target: &PhoneTarget) -> bool {
    phone.kind == EnginePhoneKind::Ios
        && !phone.real
        && target.udid.as_ref().is_some_and(|udid| booted() != [udid.clone()])
}

/// Installs the app the export wrote in `out` in the simulator `udid` and starts it.
pub fn install_in_simulator(udid: &str, out: &Path, app_id: &str) -> IdeResult<()> {
    let app = std::fs::read_dir(out)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .find(|path| path.extension().is_some_and(|e| e == "app"))
        .ok_or_else(|| IdeError::not_found("The export wrote no app."))?;
    output(simctl()?.args(["install", udid]).arg(&app), Duration::from_secs(120))?;
    output(simctl()?.args(["launch", "--terminate-running-process", udid, app_id]), Duration::from_secs(60))?;
    Ok(())
}

/// Ends the game on its device and stops the device when this play started it, by its own
/// id: the simulator by its UDID, the emulator by its serial (and its pid if it stays).
pub fn stop(target: &PhoneTarget) {
    if let (Some(app), Some(udid)) = (&target.app, &target.udid)
        && let Ok(mut c) = simctl()
    {
        let _ = output(c.args(["terminate", udid, app]), Duration::from_secs(20));
    }
    if let (Some(app), Some(serial)) = (&target.app, &target.serial)
        && let Ok(mut c) = adb()
    {
        let _ = output(c.args(["-s", serial, "shell", "am", "force-stop", app]), Duration::from_secs(20));
    }
    // The device stands as it stood before the editor turned it, its auto-rotate as it was.
    if let (Some(was), Some(serial)) = (&target.rotation, &target.serial) {
        if serial.starts_with("emulator-")
            && let Ok(mut c) = adb()
        {
            let _ = output(c.args(["-s", serial, "emu"]).args(emulator_turn(false)), Duration::from_secs(20));
        }
        for command in [turn_commands(false)[1].clone(), format!("settings put system accelerometer_rotation {was}")] {
            if let Ok(mut c) = adb() {
                let _ = output(c.args(["-s", serial, "shell", &command]), Duration::from_secs(20));
            }
        }
    }
    match &target.started {
        Some(PhoneStarted::Simulator { udid }) => {
            if let Ok(mut c) = simctl() {
                let _ = output(c.args(["shutdown", udid]), Duration::from_secs(60));
            }
        }
        Some(PhoneStarted::Emulator { pid, serial }) => {
            if let Ok(mut c) = adb() {
                let _ = output(c.args(["-s", serial, "emu", "kill"]), Duration::from_secs(20));
            }
            std::thread::sleep(Duration::from_secs(2));
            ide_core::process::kill_tree_of(*pid);
        }
        None => {}
    }
}

/// The device's screen as a PNG, as the device gives it.
pub fn picture(target: &PhoneTarget) -> IdeResult<Vec<u8>> {
    if let Some(udid) = &target.udid {
        let file = std::env::temp_dir().join(format!("coldwave-phone-{}.png", std::process::id()));
        output(simctl()?.args(["io", udid, "screenshot", "--type=png"]).arg(&file), Duration::from_secs(20))?;
        let png = std::fs::read(&file)?;
        let _ = std::fs::remove_file(&file);
        return Ok(png);
    }
    if let Some(serial) = &target.serial {
        return bytes(adb()?.args(["-s", serial, "exec-out", "screencap", "-p"]), Duration::from_secs(20));
    }
    Err(IdeError::unavailable("This phone's picture is on the phone."))
}

/// The width and height of a PNG.
pub fn png_size(png: &[u8]) -> Option<(u32, u32)> {
    (png.len() >= 24 && &png[..8] == b"\x89PNG\r\n\x1a\n" && &png[12..16] == b"IHDR").then(|| {
        (u32::from_be_bytes(png[16..20].try_into().unwrap()), u32::from_be_bytes(png[20..24].try_into().unwrap()))
    })
}

/// A touch on the device's screen, at fractions of its width and height: a tap, or a swipe
/// to a second point over `ms`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum PhoneTouch {
    Tap { x: f64, y: f64 },
    Swipe { x: f64, y: f64, to_x: f64, to_y: f64, ms: u32 },
}

/// The shell command that makes `touch` on a screen of `width` by `height` pixels.
pub fn touch_command(touch: PhoneTouch, width: u32, height: u32) -> IdeResult<String> {
    let fraction = |v: f64| v.is_finite() && (0.0..=1.0).contains(&v);
    let at = |x: f64, y: f64| {
        (
            (x * f64::from(width.saturating_sub(1))).round() as u32,
            (y * f64::from(height.saturating_sub(1))).round() as u32,
        )
    };
    match touch {
        PhoneTouch::Tap { x, y } if fraction(x) && fraction(y) => {
            let (x, y) = at(x, y);
            Ok(format!("input touchscreen tap {x} {y}"))
        }
        PhoneTouch::Swipe { x, y, to_x, to_y, ms } if [x, y, to_x, to_y].into_iter().all(fraction) && ms <= 5000 => {
            let ((a, b), (c, d)) = (at(x, y), at(to_x, to_y));
            Ok(format!("input touchscreen swipe {a} {b} {c} {d} {}", ms.max(1)))
        }
        _ => Err(IdeError::invalid(
            "A touch is at fractions of the screen, 0 to 1, and a swipe lasts at most 5 seconds.",
        )),
    }
}

/// Touches the device's screen. An iPhone simulator takes no touch from here yet: the
/// engine's touch over its link is what will carry it.
pub fn touch(target: &PhoneTarget, touch: PhoneTouch) -> IdeResult<()> {
    let Some(serial) = &target.serial else {
        return Err(IdeError::unavailable(
            "The iPhone simulator takes no touch from the editor yet; its picture is live. Play it by hand in the Simulator app.",
        ));
    };
    let png = picture(target)?;
    let (width, height) = png_size(&png).ok_or_else(|| IdeError::unavailable("The device gave no picture."))?;
    let command = touch_command(touch, width, height)?;
    output(adb()?.args(["-s", serial, "shell", &command]), Duration::from_secs(20)).map(|_| ())
}

/// Shows the simulator `udid` in the Simulator app, for a person to play it by hand.
pub fn show_in_simulator(udid: &str) -> IdeResult<()> {
    if udid_of(&format!("sim:{udid}")).is_none() {
        return Err(IdeError::invalid("That is not a simulator."));
    }
    output(
        Command::new("/usr/bin/open").args(["-a", "Simulator", "--args", "-CurrentDeviceUDID", udid]),
        Duration::from_secs(20),
    )
    .map(|_| ())
}

/// The Android serial a press of the editor's goes to, or why the device takes none: an
/// iPhone (a simulator or one in a hand) takes no Home, Back or turn from another program.
fn android_serial(target: &PhoneTarget, what: Press) -> IdeResult<&str> {
    if let Some(serial) = &target.serial {
        return Ok(serial);
    }
    Err(IdeError::unavailable(why_not(target.udid.is_some(), what)))
}

/// What the editor presses on a device beside a touch.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Press {
    Turn,
    Button(EnginePhoneButton),
}

/// Why an iPhone takes no `what` from the editor: a simulator's is in the Simulator app, a
/// phone's is in the person's hand, and an iPhone has no Back.
pub fn why_not(simulator: bool, what: Press) -> &'static str {
    match (what, simulator) {
        (Press::Button(EnginePhoneButton::Back), _) => {
            "An iPhone has no Back button: a game's own way back is on its screen."
        }
        (Press::Turn, true) => {
            "The iPhone simulator is turned in the Simulator app (⌘← ⌘→): Xcode lets no other program turn it."
        }
        (Press::Button(EnginePhoneButton::Home), true) => {
            "The iPhone simulator's Home is in the Simulator app (⇧⌘H): Xcode lets no other program press it."
        }
        (_, false) => "The iPhone is in your hand: turn it and press its Home there.",
    }
}

/// The shell command that presses `button` on an Android device.
pub fn button_command(button: EnginePhoneButton) -> &'static str {
    match button {
        EnginePhoneButton::Home => "input keyevent KEYCODE_HOME",
        EnginePhoneButton::Back => "input keyevent KEYCODE_BACK",
    }
}

/// Presses Home or Back on the device.
pub fn press(target: &PhoneTarget, button: EnginePhoneButton) -> IdeResult<()> {
    let serial = android_serial(target, Press::Button(button))?;
    output(adb()?.args(["-s", serial, "shell", button_command(button)]), Duration::from_secs(20)).map(|_| ())
}

/// The shell commands that stand an Android device upright or on its side and keep it so:
/// its auto-rotate off, then its rotation (0 upright, 1 a quarter turn).
pub fn turn_commands(side: bool) -> [String; 2] {
    [
        "settings put system accelerometer_rotation 0".to_owned(),
        format!("settings put system user_rotation {}", u8::from(side)),
    ]
}

/// The emulator's console command that holds its sensor upright or on its side, so a game
/// that turns with the sensor turns too (the system's rotation only turns one that does not).
pub fn emulator_turn(side: bool) -> [&'static str; 4] {
    ["sensor", "set", "acceleration", if side { "9.81:0:0" } else { "0:9.81:0" }]
}

/// Stands the device upright or on its side. The first turn reads its auto-rotate, to put
/// it back when the play stops.
pub fn turn(target: &mut PhoneTarget, side: bool) -> IdeResult<()> {
    let serial = android_serial(target, Press::Turn)?.to_owned();
    if target.rotation.is_none() {
        let was = output(
            adb()?.args(["-s", &serial, "shell", "settings", "get", "system", "accelerometer_rotation"]),
            Duration::from_secs(20),
        )?;
        target.rotation = Some(if was.trim() == "1" { "1" } else { "0" }.to_owned());
    }
    for command in turn_commands(side) {
        output(adb()?.args(["-s", &serial, "shell", &command]), Duration::from_secs(20))?;
    }
    // A game that follows the sensor turns with it: an emulator's is turned too.
    if serial.starts_with("emulator-") {
        output(adb()?.args(["-s", &serial, "emu"]).args(emulator_turn(side)), Duration::from_secs(20))?;
    }
    target.side = side;
    Ok(())
}
