mod helper;
pub(crate) mod lifecycle;
use super::process::{args, run};
use super::{Identity, model};
use crate::*;
use std::path::Path;
use std::process::Command;
fn executable() -> IdeResult<&'static Path> {
    if !cfg!(target_os = "macos") {
        return Err(IdeError::unavailable("iOS simulators require Xcode on macOS."));
    }
    Ok(Path::new("/usr/bin/xcrun"))
}
pub(super) fn discover(guard: &Authority) -> IdeResult<Vec<DisplaySimulator>> {
    discover_in_set(None, guard)
}
fn discover_in_set(set: Option<&Path>, guard: &Authority) -> IdeResult<Vec<DisplaySimulator>> {
    let mut arguments = prefix(set);
    arguments.extend(args(&["list", "devices", "available", "--json"]));
    let output = run(executable()?, &arguments, guard)?;
    parse(&output)
}
fn parse(output: &[u8]) -> IdeResult<Vec<DisplaySimulator>> {
    let data: serde_json::Value = serde_json::from_slice(output)
        .map_err(|_| IdeError::unavailable("Xcode returned invalid simulator discovery data."))?;
    let groups = data
        .get("devices")
        .and_then(|v| v.as_object())
        .ok_or_else(|| IdeError::unavailable("Xcode did not return simulator devices."))?;
    Ok(groups
        .values()
        .filter_map(|v| v.as_array())
        .flatten()
        .filter(|d| d["isAvailable"] == true)
        .filter_map(|d| {
            let udid = d["udid"].as_str()?;
            uuid::Uuid::parse_str(udid).ok()?;
            Some(DisplaySimulator {
                id: format!("ios:{udid}"),
                name: d["name"].as_str()?.into(),
                kind: DisplaySimulatorKind::Ios,
                ready: helper::available() && d["state"] == "Booted",
            })
        })
        .take(100)
        .collect())
}
pub(super) fn open(id: &str, guard: &Authority) -> IdeResult<Target> {
    open_in_set(id, None, guard)
}
fn open_in_set(id: &str, set: Option<&Path>, guard: &Authority) -> IdeResult<Target> {
    guard()?;
    let udid = id
        .strip_prefix("ios:")
        .filter(|id| uuid::Uuid::parse_str(id).is_ok())
        .ok_or_else(|| IdeError::invalid("Invalid iOS simulator identity."))?;
    let title = discover_in_set(set, guard)
        .ok()
        .and_then(|targets| targets.into_iter().find(|d| d.id == id).map(|d| d.name))
        .filter(|name| !name.trim().is_empty())
        .unwrap_or_else(|| "Simulator preview".into());
    let helper = helper::Helper::create()?;
    let mut command = Command::new(executable()?);
    command.args(prefix(set));
    command.args(["spawn", udid]).arg(&helper.path);
    let lease = lifecycle::Lease::start(command, guard)?;
    let owned_lease = lease.clone();
    let authority = guard.clone();
    let checked: Authority = Arc::new(move || {
        authority()?;
        owned_lease.check()
    });
    let mut arguments = prefix(set);
    arguments.extend(args(&["io", udid, "enumerate"]));
    let output = run(executable()?, &arguments, &checked)?;
    let display = display_uuid(&String::from_utf8_lossy(&output))?;
    checked()?;
    Ok(model::target(
        Identity::Ios { udid: udid.into(), display, set: set.map(Path::to_path_buf), lease },
        "iOS Simulator",
        &title,
    ))
}
fn prefix(set: Option<&Path>) -> Vec<String> {
    let mut arguments = args(&["simctl"]);
    if let Some(set) = set {
        arguments.extend(["--set".into(), set.to_string_lossy().into_owned()]);
    }
    arguments
}
fn display_uuid(output: &str) -> IdeResult<String> {
    let mut found = None;
    for block in output.split("Port:") {
        if !block.lines().any(|line| line.trim() == "Display class: 0") {
            continue;
        }
        let value = block.lines().find_map(|line| line.trim().strip_prefix("UUID: "));
        let value = value.and_then(|v| uuid::Uuid::parse_str(v).ok()).map(|v| v.to_string());
        if value.is_none() || found.is_some() {
            return Err(IdeError::unavailable("The simulator display identity is ambiguous."));
        }
        found = value;
    }
    found.ok_or_else(|| IdeError::unavailable("The selected simulator has no active display."))
}
pub(super) fn capture(target: &Target, guard: &Authority) -> IdeResult<Captured> {
    let Some(Identity::Ios { udid, display, set, lease }) = &target.simulator else {
        return Err(IdeError::invalid("Expected an iOS simulator target."));
    };
    let authority = guard.clone();
    let lease = lease.clone();
    let checked: Authority = Arc::new(move || {
        authority()?;
        lease.check()
    });
    let file = helper::CaptureFile::create()?;
    let mut arguments = prefix(set.as_deref());
    arguments.extend(args(&[
        "io",
        udid,
        "screenshot",
        "--type=png",
        &format!("--display={display}"),
        &file.path.to_string_lossy(),
    ]));
    run(executable()?, &arguments, &checked)?;
    checked()?;
    let bytes = file.read()?;
    checked()?;
    model::frame(target.clone(), bytes)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires an explicitly selected isolated booted QA simulator"]
    fn native_capture_lease() {
        let set = std::env::var("DISPLAY_IOS_QA_SET").expect("isolated set required");
        assert!(set.contains("/target/future-coordination/") && set.ends_with("/qa-device-set"));
        let udid = std::env::var("DISPLAY_IOS_QA_UDID").expect("explicit UDID required");
        let guard: Authority = Arc::new(|| Ok(()));
        let start = std::time::Instant::now();
        let target = open_in_set(&format!("ios:{udid}"), Some(Path::new(&set)), &guard).unwrap();
        println!("IOS_OPEN_MS={:.3}", start.elapsed().as_secs_f64() * 1000.0);
        for _ in 0..5 {
            let start = std::time::Instant::now();
            let frame = capture(&target, &guard).unwrap();
            assert!(frame.width > 0 && frame.height > 0);
            std::fs::write(Path::new(&set).parent().unwrap().join("production-capture.png"), &frame.jpeg).unwrap();
            println!(
                "IOS_CAPTURE_MS={:.3} BYTES={} SIZE={}x{}",
                start.elapsed().as_secs_f64() * 1000.0,
                frame.jpeg.len(),
                frame.width,
                frame.height
            );
        }
        std::thread::sleep(std::time::Duration::from_secs(3));
        target.simulator.as_ref().unwrap().check().unwrap();
        target.simulator.as_ref().unwrap().close();
        assert!(capture(&target, &guard).is_err());
        let old = open_in_set(&format!("ios:{udid}"), Some(Path::new(&set)), &guard).unwrap();
        let control = |operation: &str| {
            assert!(
                Command::new("/usr/bin/xcrun")
                    .args(["simctl", "--set", &set, operation, &udid])
                    .status()
                    .unwrap()
                    .success()
            );
        };
        control("shutdown");
        assert!(old.simulator.as_ref().unwrap().check().is_err());
        assert!(capture(&old, &guard).is_err());
        control("boot");
        assert!(old.simulator.as_ref().unwrap().check().is_err());
        println!("IOS_REBOOT_OLD_LEASE_REJECTED=true");
        control("shutdown");
    }
    #[test]
    fn ambiguous_display_rejected() {
        let one = "Port:\n UUID: 00000000-0000-0000-0000-000000000001\n Display class: 0\n";
        assert!(display_uuid(one).is_ok());
        assert!(display_uuid(&format!("{one}{one}")).is_err());
        assert!(display_uuid("Port: Display class: 1").is_err());
    }
    #[test]
    fn no_runtime_is_empty_not_successful_capture() {
        assert!(parse(br#"{"devices":{}}"#).unwrap().is_empty());
    }
    #[test]
    fn host_boot_time_cannot_authorize_a_reused_simulator_identity() {
        let guard: Authority = Arc::new(|| Ok(()));
        for _successor_lifecycle in 0..2 {
            assert!(open("ios:00000000-0000-0000-0000-000000000001", &guard).is_err());
        }
    }
    #[test]
    fn only_available_valid_devices() {
        let d=parse(br#"{"devices":{"iOS":[{"udid":"00000000-0000-0000-0000-000000000001","name":"Synthetic","state":"Booted","isAvailable":true},{"udid":"malformed","name":"Bad","state":"Booted","isAvailable":true},{"udid":"00000000-0000-0000-0000-000000000002","name":"Unavailable","state":"Booted","isAvailable":false}]}}"#).unwrap();
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].ready, helper::available());
    }
}
