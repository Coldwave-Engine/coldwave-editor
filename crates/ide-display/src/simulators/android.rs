use super::{
    model::{self, Identity},
    process::{args, run, text},
};
use crate::*;
use std::path::{Path, PathBuf};
fn executable() -> IdeResult<PathBuf> {
    ide_android::adb_executable().ok_or_else(|| {
        IdeError::unavailable("Install Android SDK platform-tools and an emulator image, then start the emulator.")
    })
}
pub(super) fn discover(guard: &Authority) -> IdeResult<Vec<DisplaySimulator>> {
    discover_with(&executable()?, guard)
}
fn discover_with(adb: &Path, guard: &Authority) -> IdeResult<Vec<DisplaySimulator>> {
    let output = text(adb, &local_args(&["devices", "-l"]), guard)?;
    Ok(ide_android::parse_devices(&output)
        .into_iter()
        .filter(|d| d.serial.starts_with("emulator-"))
        .take(100)
        .filter_map(|d| {
            let transport = d.transport_id?;
            if !transport.bytes().all(|b| b.is_ascii_digit()) || transport.is_empty() {
                return None;
            }
            Some(DisplaySimulator {
                id: format!("android:{transport}:{}", d.serial),
                name: d.model.unwrap_or_else(|| d.serial.clone()),
                kind: DisplaySimulatorKind::Android,
                ready: d.state == "device",
            })
        })
        .collect())
}
fn parts(id: &str) -> IdeResult<(String, String)> {
    let parts: Vec<_> = id.split(':').collect();
    if parts.len() != 3
        || parts[0] != "android"
        || parts[1].is_empty()
        || !parts[1].bytes().all(|b| b.is_ascii_digit())
        || !parts[2].strip_prefix("emulator-").is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(IdeError::invalid("Invalid Android emulator target."));
    }
    Ok((parts[1].into(), parts[2].into()))
}
fn local_args(tail: &[&str]) -> Vec<String> {
    // Display is local-only; never inherit a remote ADB server from the environment.
    let mut result = args(&["-H", "127.0.0.1", "-P", "5037"]);
    result.extend(args(tail));
    result
}
fn transport_args(transport: &str, tail: &[&str]) -> Vec<String> {
    let mut result = local_args(&["-t", transport]);
    result.extend(args(tail));
    result
}
pub(super) fn open(id: &str, guard: &Authority) -> IdeResult<Target> {
    open_with(&executable()?, id, guard)
}
fn open_with(adb: &Path, id: &str, guard: &Authority) -> IdeResult<Target> {
    let (transport, serial) = parts(id)?;
    let entry = discover_with(adb, guard)?
        .into_iter()
        .find(|d| d.id == id && d.ready)
        .ok_or_else(|| IdeError::not_found("The selected emulator is not online. Discover simulators again."))?;
    let actual = text(adb, &transport_args(&transport, &["get-serialno"]), guard)?;
    if actual.trim() != serial {
        return Err(IdeError::cancelled());
    }
    let boot = text(adb, &transport_args(&transport, &["shell", "cat /proc/sys/kernel/random/boot_id"]), guard)?
        .trim()
        .to_owned();
    uuid::Uuid::parse_str(&boot)
        .map_err(|_| IdeError::unavailable("The emulator did not expose its boot identity."))?;
    Ok(model::target(Identity::Android { serial, transport, boot }, "Android emulator", &entry.name))
}
fn identity(target: &Target) -> IdeResult<(&str, &str, &str)> {
    match &target.simulator {
        Some(Identity::Android { serial, transport, boot }) => Ok((serial, transport, boot)),
        _ => Err(IdeError::invalid("Not an Android emulator target.")),
    }
}
fn check(adb: &Path, target: &Target, guard: &Authority) -> IdeResult<()> {
    let (serial, transport, boot) = identity(target)?;
    if text(adb, &transport_args(transport, &["get-serialno"]), guard)?.trim() != serial
        || text(adb, &transport_args(transport, &["shell", "cat /proc/sys/kernel/random/boot_id"]), guard)?.trim()
            != boot
    {
        return Err(IdeError::cancelled());
    }
    Ok(())
}
pub(super) fn capture(target: &Target, guard: &Authority) -> IdeResult<Captured> {
    capture_with(&executable()?, target, guard)
}
fn capture_with(adb: &Path, target: &Target, guard: &Authority) -> IdeResult<Captured> {
    check(adb, target, guard)?;
    let initial_orientation = orientation(adb, target, guard)?;
    let (_, transport, boot) = identity(target)?;
    let script = guarded_shell(boot, "exec screencap -p");
    let bytes = run(adb, &transport_args(transport, &["exec-out", "sh", "-c", &script]), guard)?;
    check(adb, target, guard)?;
    if orientation(adb, target, guard)? != initial_orientation {
        return Err(IdeError::unavailable("The emulator rotated during capture. Reconnect its preview."));
    }
    let mut captured = model::frame(target.clone(), bytes)?;
    captured.target.orientation = Some(initial_orientation);
    Ok(captured)
}
fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}
fn guarded_shell(boot: &str, command: &str) -> String {
    format!("test \"$(cat /proc/sys/kernel/random/boot_id)\" = {} || exit 73; {command}", quote(boot))
}
pub(super) fn input(target: &Target, input: &DisplayInput, guard: &Authority) -> IdeResult<()> {
    input_with(&executable()?, target, input, guard)
}
fn input_with(adb: &Path, target: &Target, input: &DisplayInput, guard: &Authority) -> IdeResult<()> {
    let current = capture_with(adb, target, guard)?;
    if current.target.bounds != target.bounds || current.target.orientation != target.orientation {
        return Err(IdeError::unavailable("The emulator rotated or resized. Wait for its next frame."));
    }
    let command = input_command(input, current.width, current.height)?;
    let (_, transport, boot) = identity(target)?;
    let script = guarded_shell(boot, &command);
    run(adb, &transport_args(transport, &["shell", &script]), guard)?;
    check(adb, target, guard)
}
pub(super) fn rotate(target: &Target, guard: &Authority) -> IdeResult<()> {
    rotate_with(&executable()?, target, guard)
}
fn orientation(adb: &Path, target: &Target, guard: &Authority) -> IdeResult<u8> {
    let (_, transport, boot) = identity(target)?;
    let script = guarded_shell(boot, "dumpsys input");
    let output = text(adb, &transport_args(transport, &["shell", &script]), guard)?;
    parse_orientation(&output)
}
fn parse_orientation(output: &str) -> IdeResult<u8> {
    let mut found = None;
    for line in output.lines().map(str::trim) {
        let Some((_, fields)) = line.strip_prefix("Viewport ").and_then(|v| v.split_once(": ")) else {
            continue;
        };
        let fields: Vec<_> = fields.split(", ").collect();
        if !fields.contains(&"displayId=0") || !fields.contains(&"isActive=[1]") {
            continue;
        }
        let value = fields
            .iter()
            .find_map(|field| field.strip_prefix("orientation="))
            .and_then(|value| value.parse::<u8>().ok())
            .filter(|value| *value <= 3)
            .ok_or_else(|| IdeError::unavailable("The emulator returned an invalid display orientation."))?;
        if found.is_some_and(|previous| previous != value) {
            return Err(IdeError::unavailable("The emulator returned conflicting display orientations."));
        }
        found = Some(value);
    }
    if let Some(value) = found {
        return Ok(value);
    }
    // Older Android releases expose the default display as a single SurfaceOrientation field.
    let values: Vec<_> = output
        .lines()
        .filter_map(|line| line.trim().strip_prefix("SurfaceOrientation:"))
        .map(|value| value.trim().parse::<u8>())
        .collect();
    match values.as_slice() {
        [Ok(value)] if *value <= 3 => Ok(*value),
        _ => Err(IdeError::unavailable("This emulator does not expose a readable display orientation.")),
    }
}

fn rotate_with(adb: &Path, target: &Target, authority: &Authority) -> IdeResult<()> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    let original = authority.clone();
    let bounded: Authority = Arc::new(move || {
        original()?;
        if std::time::Instant::now() >= deadline {
            return Err(IdeError::unavailable("The emulator rotation timed out."));
        }
        Ok(())
    });
    let guard = &bounded;
    check(adb, target, guard)?;
    let before = orientation(adb, target, guard)?;
    let (_, transport, boot) = identity(target)?;
    let next = (before + 1) % 4;
    // Run the effect in the same guest process as its boot check. Reboot kills that process.
    let command = format!("wm user-rotation lock {next}");
    let script = guarded_shell(boot, &command);
    text(adb, &transport_args(transport, &["shell", &script]), guard)?;

    for _ in 0..8 {
        check(adb, target, guard)?;
        if orientation(adb, target, guard)? == next {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    Err(IdeError::unavailable("The emulator display did not rotate. This app may enforce a fixed orientation."))
}
pub(super) fn input_command(input: &DisplayInput, width: u32, height: u32) -> IdeResult<String> {
    let point = |x, y| model::point(x, y, width, height);
    Ok(match input {
        DisplayInput::Click { x, y } => {
            let (x, y) = point(*x, *y);
            format!("input touchscreen tap {x} {y}")
        }
        DisplayInput::Scroll { x, y, delta_x, delta_y } => {
            let (a, b) = point(*x, *y);
            let (c, d) = point(
                (*x - *delta_x / f64::from(width)).clamp(0.0, 1.0),
                (*y - *delta_y / f64::from(height)).clamp(0.0, 1.0),
            );
            format!("input touchscreen swipe {a} {b} {c} {d} 180")
        }
        DisplayInput::Text { text } => {
            if !text.is_ascii() || text.contains('%') {
                return Err(IdeError::invalid(
                    "Android shell input supports ASCII text without percent signs. Use the emulator keyboard for other text.",
                ));
            }
            format!("input text {}", quote(&text.replace(' ', "%s")))
        }
        DisplayInput::Key { key } => {
            let code = match key.as_str() {
                "Enter" => 66,
                "Backspace" => 67,
                "Delete" => 112,
                "ArrowLeft" => 21,
                "ArrowRight" => 22,
                "ArrowUp" => 19,
                "ArrowDown" => 20,
                "Tab" => 61,
                _ => return Err(IdeError::invalid("Unsupported emulator key.")),
            };
            format!("input keyevent {code}")
        }
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_transport_only() {
        assert_eq!(parts("android:9:emulator-5554").unwrap(), ("9".into(), "emulator-5554".into()));
        for id in [
            "android::emulator-5554",
            "android:9:physical",
            "android:9:emulator-5554;echo",
            "android:9:emulator-5554:1",
        ] {
            assert!(parts(id).is_err());
        }
    }
    #[test]
    fn text_is_literal_and_non_ascii_rejected() {
        assert_eq!(
            input_command(&DisplayInput::Text { text: "a'$(touch x) b".into() }, 100, 100).unwrap(),
            "input text 'a'\\''$(touch%sx)%sb'"
        );
        assert!(input_command(&DisplayInput::Text { text: "😀".into() }, 1, 1).is_err());
        assert!(input_command(&DisplayInput::Text { text: "%s".into() }, 1, 1).is_err());
    }
    #[test]
    fn edge_coordinates_and_scroll() {
        assert_eq!(
            input_command(&DisplayInput::Click { x: 1.0, y: 1.0 }, 300, 600).unwrap(),
            "input touchscreen tap 299 599"
        );
        assert_eq!(
            input_command(&DisplayInput::Scroll { x: 0.5, y: 0.5, delta_x: 0.0, delta_y: 600.0 }, 300, 600).unwrap(),
            "input touchscreen swipe 150 300 150 0 180"
        );
    }
    #[test]
    fn shell_guard_checks_boot_before_effect() {
        let script = guarded_shell("12345678-1234-1234-1234-123456789abc", "input keyevent 66");
        assert!(script.starts_with("test \"$(cat /proc/sys/kernel/random/boot_id)\" = '12345678"));
        assert!(script.ends_with("|| exit 73; input keyevent 66"));
    }
}

#[cfg(all(test, unix))]
#[path = "android_fixture_tests.rs"]
mod fixture_tests;
