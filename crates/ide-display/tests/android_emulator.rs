//! Opt-in, destructive only to the explicitly named synthetic QA emulator (includes reboot).
use base64::Engine;
use ide_display::{Authority, DisplayFrame, DisplayInput, DisplayService};
use serde_json::{Value, json};
use std::{
    fs,
    path::PathBuf,
    process::Command,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

const SERIAL: &str = "emulator-5580";
const AVD: &str = "coldwave_display_qa_20261116";
const PACKAGE: &str = "com.coldwave.displayqa";
struct Device {
    adb: PathBuf,
    transport: String,
    out: PathBuf,
}
impl Device {
    fn bytes(&self, args: &[&str]) -> Vec<u8> {
        let output = Command::new(&self.adb)
            .args(["-H", "127.0.0.1", "-P", "5037", "-t", &self.transport])
            .args(args)
            .output()
            .unwrap();
        assert!(output.status.success(), "synthetic adb command failed: {}", String::from_utf8_lossy(&output.stderr));
        output.stdout
    }
    fn text(&self, args: &[&str]) -> String {
        String::from_utf8(self.bytes(args)).unwrap().trim().into()
    }
    fn state(&self) -> Value {
        serde_json::from_slice(&self.bytes(&["shell", "run-as", PACKAGE, "cat", "files/state.json"])).unwrap()
    }
    fn verify(&self) {
        assert_eq!(self.text(&["get-serialno"]), SERIAL);
        assert_eq!(self.text(&["-s", SERIAL, "emu", "avd", "name"]).lines().next(), Some(AVD));
        assert!(self.text(&["shell", "pm", "path", PACKAGE]).contains("base.apk"));
    }
    fn verify_foreground(&self) {
        assert!(
            synthetic_foreground(&self.text(&["shell", "dumpsys", "activity", "activities"])),
            "Synthetic QA app is not foreground. On the verified {AVD} ({SERIAL}, transport {}), launch {PACKAGE}/.MainActivity, then rerun; installed APK alone is insufficient.",
            self.transport
        );
    }
    fn save_frame(&self, name: &str, frame: &DisplayFrame) {
        let png = base64::engine::general_purpose::STANDARD.decode(frame.png.as_ref().unwrap()).unwrap();
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        fs::write(self.out.join(format!("{name}.png")), png).unwrap();
    }
    fn center(&self, description: &str, frame: &DisplayFrame) -> (f64, f64) {
        self.text(&["shell", "uiautomator", "dump", "/data/local/tmp/coldwave-displayqa.xml"]);
        let xml = self.text(&["shell", "cat", "/data/local/tmp/coldwave-displayqa.xml"]);
        let node = xml
            .split("<node ")
            .find(|node| node.split("/>").next().unwrap().contains(&format!("content-desc=\"{description}\"")))
            .unwrap();
        let bounds = node.split("bounds=\"").nth(1).unwrap().split('"').next().unwrap();
        let numbers: Vec<f64> = bounds
            .split(|ch: char| !ch.is_ascii_digit())
            .filter(|v| !v.is_empty())
            .map(|v| v.parse().unwrap())
            .collect();
        assert_eq!(numbers.len(), 4);
        (
            (numbers[0] + numbers[2]) / 2.0 / f64::from(frame.width - 1),
            (numbers[1] + numbers[3]) / 2.0 / f64::from(frame.height - 1),
        )
    }
}
fn synthetic_foreground(activities: &str) -> bool {
    activities.lines().any(|line| {
        (line.contains("mResumedActivity:") || line.contains("topResumedActivity="))
            && line.split_whitespace().any(|field| field.split_once('/').is_some_and(|(package, _)| package == PACKAGE))
    })
}

struct RotationRestore {
    adb: PathBuf,
    transport: String,
    boot: String,
}
impl RotationRestore {
    fn new(device: &Device) -> Self {
        Self {
            adb: device.adb.clone(),
            transport: device.transport.clone(),
            boot: device.text(&["shell", "cat /proc/sys/kernel/random/boot_id"]),
        }
    }
    fn read(&self, args: &[&str]) -> Option<String> {
        let output = Command::new(&self.adb)
            .args(["-H", "127.0.0.1", "-P", "5037", "-t", &self.transport])
            .args(args)
            .output()
            .ok()?;
        output.status.success().then(|| String::from_utf8_lossy(&output.stdout).trim().to_owned())
    }
}
impl Drop for RotationRestore {
    fn drop(&mut self) {
        // Never resolve the serial to a new transport or restore a successor boot.
        if self.read(&["get-serialno"]).as_deref() != Some(SERIAL)
            || self.read(&["-s", SERIAL, "emu", "avd", "name"]).as_deref().and_then(|s| s.lines().next()) != Some(AVD)
            || self.boot.is_empty()
            || !self.boot.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
        {
            return;
        }
        let script =
            format!("[ \"$(cat /proc/sys/kernel/random/boot_id)\" = '{}' ] && wm user-rotation free", self.boot);
        if self.read(&["shell", &script]).is_none() {
            eprintln!(
                "Rotation cleanup skipped: original QA transport/boot is unavailable; successor was not changed."
            );
        }
    }
}

fn elapsed(records: &mut Vec<Value>, name: &str, start: Instant) {
    records.push(json!({"name":name,"ms":start.elapsed().as_secs_f64()*1000.0}));
}

#[test]
#[ignore = "requires the isolated approved AVD and synthetic APK; reboots only that AVD"]
fn owned_emulator_capture_input_rotation_reboot() {
    assert_eq!(std::env::var("COLDWAVE_DISPLAY_EMULATOR_QA").as_deref(), Ok(AVD));
    let mut device = Device {
        adb: PathBuf::from(std::env::var("OPENIDEA_ADB").unwrap()),
        transport: std::env::var("COLDWAVE_DISPLAY_TRANSPORT").unwrap(),
        out: PathBuf::from(std::env::var("COLDWAVE_DISPLAY_RECEIPTS").unwrap()),
    };
    fs::create_dir_all(&device.out).unwrap();
    device.verify();
    device.verify_foreground();
    assert_eq!(device.text(&["shell", "wm", "user-rotation"]), "free");
    let _rotation_restore = RotationRestore::new(&device);
    let boot = device.text(&["shell", "cat /proc/sys/kernel/random/boot_id"]);
    let before = device.state();
    assert_eq!(before["clicks"], 0);
    assert_eq!(before["text"], "");
    let service = DisplayService::default();
    let owner = "synthetic-emulator-qa";
    let authority: Authority = Arc::new(|| Ok(()));
    let mut times = vec![];
    let start = Instant::now();
    let session = service
        .open_simulator(owner.into(), &format!("android:{}:{SERIAL}", device.transport), authority.clone())
        .unwrap();
    elapsed(&mut times, "open", start);
    assert!(!session.interactive);
    service.begin_stream(owner, &session.id).unwrap();
    let start = Instant::now();
    let frame = service.frame(owner, &session.id).unwrap();
    elapsed(&mut times, "coldFrame", start);
    assert_eq!((frame.width, frame.height), (1080, 1920));
    device.save_frame("01-view", &frame);
    assert!(!service.frame_ready(owner, &session.id).unwrap());
    service.acknowledge(owner, &session.id, frame.sequence).unwrap();
    let (x, y) = device.center("Increment synthetic counter", &frame);
    assert!(
        service
            .input(owner, &session.id, session.control_epoch, frame.geometry_revision, DisplayInput::Click { x, y })
            .is_err()
    );
    assert_eq!(device.state()["clicks"], 0);
    let live = service.mode(owner, &session.id, true, 1).unwrap();
    let start = Instant::now();
    service
        .input(owner, &session.id, live.control_epoch, frame.geometry_revision, DisplayInput::Click { x, y })
        .unwrap();
    elapsed(&mut times, "click", start);
    assert_eq!(device.state()["clicks"], 1);
    let (x, y) = device.center("Synthetic text field", &frame);
    service
        .input(owner, &session.id, live.control_epoch, frame.geometry_revision, DisplayInput::Click { x, y })
        .unwrap();
    let start = Instant::now();
    service
        .input(
            owner,
            &session.id,
            live.control_epoch,
            frame.geometry_revision,
            DisplayInput::Text { text: "Display QA 42".into() },
        )
        .unwrap();
    elapsed(&mut times, "text", start);
    assert_eq!(device.state()["text"], "Display QA 42");
    for key in ["ArrowLeft", "Backspace"] {
        service
            .input(
                owner,
                &session.id,
                live.control_epoch,
                frame.geometry_revision,
                DisplayInput::Key { key: key.into() },
            )
            .unwrap();
    }
    assert_eq!(device.state()["text"], "Display QA 2");
    let start = Instant::now();
    service
        .input(
            owner,
            &session.id,
            live.control_epoch,
            frame.geometry_revision,
            DisplayInput::Scroll { x: 0.8, y: 0.45, delta_x: 0.0, delta_y: 500.0 },
        )
        .unwrap();
    elapsed(&mut times, "scroll", start);
    assert!(device.state()["scrollY"].as_i64().unwrap() > 0);
    let edited = device.state();
    fs::write(device.out.join("state-edited.json"), serde_json::to_vec_pretty(&edited).unwrap()).unwrap();
    let frame2 = service.frame(owner, &session.id).unwrap();
    device.save_frame("02-edited", &frame2);
    service.acknowledge(owner, &session.id, frame2.sequence).unwrap();
    let start = Instant::now();
    service.rotate(owner, &session.id, live.control_epoch, frame2.geometry_revision).unwrap();
    elapsed(&mut times, "rotate", start);
    let rotated = service.frame(owner, &session.id).unwrap();
    assert_eq!((rotated.width, rotated.height), (1920, 1080));
    device.save_frame("03-rotated", &rotated);
    service.acknowledge(owner, &session.id, rotated.sequence).unwrap();
    assert!(
        service
            .input(
                owner,
                &session.id,
                live.control_epoch,
                frame2.geometry_revision,
                DisplayInput::Click { x: 0.5, y: 0.2 }
            )
            .is_err()
    );
    assert_eq!(device.text(&["shell", "wm", "user-rotation"]), "lock 1");
    let view = service.mode(owner, &session.id, false, 2).unwrap();
    assert!(
        service
            .input(
                owner,
                &session.id,
                view.control_epoch,
                rotated.geometry_revision,
                DisplayInput::Text { text: "must not arrive".into() }
            )
            .is_err()
    );
    assert_eq!(device.state()["text"], "Display QA 2");
    let cancelled = Arc::new(AtomicBool::new(false));
    let flag = cancelled.clone();
    let guard: Authority =
        Arc::new(move || if flag.load(Ordering::SeqCst) { Err(ide_core::IdeError::cancelled()) } else { Ok(()) });
    let cancel_thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(40));
        cancelled.store(true, Ordering::SeqCst);
    });
    let start = Instant::now();
    assert!(service.frame_with_authority(owner, &session.id, guard).is_err());
    elapsed(&mut times, "requestCancel", start);
    cancel_thread.join().unwrap();
    assert!(service.frame_ready(owner, &session.id).unwrap());
    let start = Instant::now();
    let warm = service.frame(owner, &session.id).unwrap();
    elapsed(&mut times, "warmFrame", start);
    service.acknowledge(owner, &session.id, warm.sequence).unwrap();
    device.text(&["shell", "wm", "user-rotation", "free"]);
    assert_eq!(device.text(&["shell", "wm", "user-rotation"]), "free");
    fs::write(device.out.join("pre-reboot-timings.json"), serde_json::to_vec_pretty(&times).unwrap()).unwrap();
    let live = service.mode(owner, &session.id, true, 3).unwrap();
    device.verify();
    let start = Instant::now();
    device.text(&["reboot"]);
    let deadline = Instant::now() + Duration::from_secs(90);
    loop {
        assert!(Instant::now() < deadline, "owned AVD reboot timed out");
        std::thread::sleep(Duration::from_millis(500));
        let output =
            Command::new(&device.adb).args(["-H", "127.0.0.1", "-P", "5037", "devices", "-l"]).output().unwrap();
        let listing = String::from_utf8_lossy(&output.stdout);
        let Some(line) = listing.lines().find(|line| {
            let mut fields = line.split_whitespace();
            fields.next() == Some(SERIAL) && fields.next() == Some("device")
        }) else {
            continue;
        };
        let Some(t) = line.split_whitespace().find_map(|part| part.strip_prefix("transport_id:")) else { continue };
        let ready = Command::new(&device.adb)
            .args(["-H", "127.0.0.1", "-P", "5037", "-t", t, "shell", "getprop sys.boot_completed"])
            .output()
            .unwrap();
        if ready.status.success() && String::from_utf8_lossy(&ready.stdout).trim() == "1" {
            device.transport = t.into();
            break;
        }
    }
    elapsed(&mut times, "rebootReady", start);
    device.verify();
    let successor = device.text(&["shell", "cat /proc/sys/kernel/random/boot_id"]);
    assert_ne!(boot, successor);
    device.text(&["shell", "am", "start", "-W", "-n", "com.coldwave.displayqa/.MainActivity"]);
    device.verify_foreground();
    let _successor_rotation_restore = RotationRestore::new(&device);
    assert_eq!(device.state()["clicks"], 0);
    // Android may restore orientation settings after boot_completed; settle the owned fixture policy first.
    std::thread::sleep(Duration::from_secs(1));
    device.text(&["shell", "wm", "user-rotation", "free"]);
    let policy_before_stale = device.text(&["shell", "wm", "user-rotation"]);
    assert_eq!(policy_before_stale, "free");
    assert!(service.frame(owner, &session.id).is_err());
    assert!(
        service
            .input(
                owner,
                &session.id,
                live.control_epoch,
                warm.geometry_revision,
                DisplayInput::Click { x: 0.5, y: 0.2 }
            )
            .is_err()
    );
    assert!(service.rotate(owner, &session.id, live.control_epoch, warm.geometry_revision).is_err());
    assert_eq!(device.state()["clicks"], 0);
    assert_eq!(device.text(&["shell", "wm", "user-rotation"]), "free");
    let next =
        service.open_simulator(owner.into(), &format!("android:{}:{SERIAL}", device.transport), authority).unwrap();
    let final_frame = service.frame(owner, &next.id).unwrap();
    device.save_frame("04-successor", &final_frame);
    service.close(owner, &next.id);
    assert!(service.frame(owner, &next.id).is_err());
    let receipt = json!({"scope":"Real headless Android provider/service; no Coldwave UI or native Tauri qualification","serial":SERIAL,"avd":AVD,"bootBefore":boot,"bootAfter":successor,"transportAfter":device.transport,"times":times,"viewOnlyRejected":true,"clickCounter":edited["clicks"],"textAfterNavigation":edited["text"],"scrollY":edited["scrollY"],"rotation":[frame2.width,frame2.height,rotated.width,rotated.height],"staleGeometryRejected":true,"requestCancellation":true,"oldSessionRejectedAfterReboot":true,"rotationPolicyRestored":"free","policyBeforeStaleCommands":policy_before_stale,"closedRejected":true});
    fs::write(device.out.join("receipt.json"), serde_json::to_vec_pretty(&receipt).unwrap()).unwrap();
    println!("{}", serde_json::to_string_pretty(&receipt).unwrap());
}

fn settled_frame(service: &DisplayService, owner: &str, id: &str, size: (u32, u32)) -> DisplayFrame {
    let start = Instant::now();
    let mut previous: Option<DisplayFrame> = None;
    loop {
        assert!(start.elapsed() < Duration::from_secs(8), "owned fixture did not settle");
        let frame = service.frame(owner, id).unwrap();
        service.acknowledge(owner, id, frame.sequence).unwrap();
        if start.elapsed() > Duration::from_millis(500)
            && (frame.width, frame.height) == size
            && previous.as_ref().is_some_and(|p| p.geometry_revision == frame.geometry_revision && p.png == frame.png)
        {
            return frame;
        }
        previous = Some(frame);
        std::thread::sleep(Duration::from_millis(150));
    }
}
#[test]
#[ignore = "requires the exact approved synthetic AVD; captures settled provider frames and restores rotation"]
fn owned_emulator_settled_portrait_landscape() {
    assert_eq!(std::env::var("COLDWAVE_DISPLAY_EMULATOR_QA").as_deref(), Ok(AVD));
    let device = Device {
        adb: std::env::var("OPENIDEA_ADB").unwrap().into(),
        transport: std::env::var("COLDWAVE_DISPLAY_TRANSPORT").unwrap(),
        out: std::env::var("COLDWAVE_DISPLAY_RECEIPTS").unwrap().into(),
    };
    device.verify();
    device.verify_foreground();
    fs::create_dir_all(&device.out).unwrap();
    assert_eq!(device.text(&["shell", "wm", "user-rotation"]), "free");
    let _rotation_restore = RotationRestore::new(&device);
    let service = DisplayService::default();
    let owner = "synthetic-settled-frame-qa";
    let session = service
        .open_simulator(owner.into(), &format!("android:{}:{SERIAL}", device.transport), Arc::new(|| Ok(())))
        .unwrap();
    service.begin_stream(owner, &session.id).unwrap();
    let portrait = settled_frame(&service, owner, &session.id, (1080, 1920));
    device.save_frame("portrait-upright", &portrait);
    let live = service.mode(owner, &session.id, true, 1).unwrap();
    service.rotate(owner, &session.id, live.control_epoch, portrait.geometry_revision).unwrap();
    let landscape = settled_frame(&service, owner, &session.id, (1920, 1080));
    device.save_frame("landscape-upright", &landscape);
    let animator = device.text(&["shell", "dumpsys window animator"]);
    assert!(!animator.contains("ScreenRotationAnimation"));
    fs::write(device.out.join("animator-landscape.log"), animator).unwrap();
    service.mode(owner, &session.id, false, 2).unwrap();
    device.text(&["shell", "wm", "user-rotation", "free"]);
    let restored = settled_frame(&service, owner, &session.id, (1080, 1920));
    device.save_frame("portrait-restored", &restored);
    assert_eq!(device.text(&["shell", "wm", "user-rotation"]), "free");
    service.close(owner, &session.id);
    fs::write(device.out.join("settled-receipt.json"),serde_json::to_vec_pretty(&json!({"scope":"Real staged provider/service; no Coldwave UI","serial":SERIAL,"transport":device.transport,"compositorCheck":"identical complete PNG bytes on two consecutive frames at least150ms apart, stable geometry, at least500ms after phase start; no ScreenRotationAnimation in WindowManager dump","portrait":[portrait.width,portrait.height],"landscape":[landscape.width,landscape.height],"restored":[restored.width,restored.height],"policyRestored":"free","inputModeAtClose":"view"})).unwrap()).unwrap();
}

#[test]
fn foreground_requires_exact_resumed_synthetic_package() {
    assert!(synthetic_foreground("mResumedActivity: ActivityRecord{abc u0 com.coldwave.displayqa/.MainActivity t12}"));
    assert!(synthetic_foreground("topResumedActivity=ActivityRecord{abc u0 com.coldwave.displayqa/.MainActivity t12}"));
    assert!(!synthetic_foreground(
        "mResumedActivity: ActivityRecord{abc u0 com.coldwave.displayqa.other/.MainActivity t12}"
    ));
    assert!(!synthetic_foreground(
        "Hist #0: ActivityRecord{abc u0 com.coldwave.displayqa/.MainActivity t12}\nmResumedActivity: ActivityRecord{abc u0 launcher/.Home t1}"
    ));
}

#[cfg(unix)]
#[test]
fn panic_cleanup_restores_only_original_avd_transport_and_boot() {
    use std::os::unix::fs::PermissionsExt;
    let root = std::env::temp_dir().join(format!(
        "display-rotation-cleanup-{}-{}",
        std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    ));
    fs::create_dir_all(&root).unwrap();
    let adb = root.join("adb");
    fs::write(
        &adb,
        r#"#!/bin/sh
cd "$(dirname "$0")" || exit 1
[ "$6" = "42" ] || exit 1
shift 6
case "$*" in
  get-serialno) cat serial ;;
  '-s emulator-5580 emu avd name') cat avd ;;
  shell*)
    shift
    # Evaluate the cleanup boot gate against a synthetic boot file only.
    expected=$(printf '%s' "$1" | sed "s/.*= '\([^']*\)'.*/\1/")
    [ "$(cat boot)" = "$expected" ] || exit 1
    printf restored > restored ;;
  *) exit 1 ;;
esac
"#,
    )
    .unwrap();
    fs::set_permissions(&adb, fs::Permissions::from_mode(0o700)).unwrap();
    for (serial, avd, boot, transport, should_restore) in [
        (SERIAL, AVD, "aaaa-bbbb", "42", true),
        (SERIAL, AVD, "cccc-dddd", "42", false),
        (SERIAL, "another_avd", "aaaa-bbbb", "42", false),
        ("emulator-5582", AVD, "aaaa-bbbb", "42", false),
        (SERIAL, AVD, "aaaa-bbbb", "43", false),
    ] {
        fs::write(root.join("serial"), serial).unwrap();
        fs::write(root.join("avd"), avd).unwrap();
        fs::write(root.join("boot"), boot).unwrap();
        let _ = fs::remove_file(root.join("restored"));
        let result = std::panic::catch_unwind(|| {
            let _restore = RotationRestore { adb: adb.clone(), transport: transport.into(), boot: "aaaa-bbbb".into() };
            panic!("synthetic failure after rotation");
        });
        assert!(result.is_err());
        assert_eq!(root.join("restored").exists(), should_restore, "identity {serial}/{avd}/{boot}/{transport}");
    }
    fs::remove_dir_all(root).unwrap();
}
