use super::*;
use ax::Value;
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::time::Instant;

fn children(value: &Value, output: &mut Vec<Value>, depth: usize) {
    assert!(depth <= 8 && output.len() <= 100, "Unexpected fixture control tree");
    if let Some(list) = value.optional("AXChildren").unwrap() {
        for child in list.array(64).unwrap() {
            children(&child, output, depth + 1);
            output.push(child);
        }
    }
}
fn point(element: &Value, target: &Target) -> (f64, f64) {
    let p = element.get("AXPosition").unwrap().point().unwrap();
    let s = element.get("AXSize").unwrap().size().unwrap();
    (
        (p.x + s.width / 2.0 - target.bounds[0]) / target.bounds[2],
        (p.y + s.height / 2.0 - target.bounds[1]) / target.bounds[3],
    )
}
fn state() -> String {
    std::fs::read_to_string(format!(
        "{}/../../target/future-coordination/display-native-final-20261115/diagnostic-fixture-state.json",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap()
}
#[test]
#[ignore = "Requires the explicitly leased local synthetic Display fixture; never targets an arbitrary app"]
fn exact_synthetic_accessibility_controls() {
    assert_eq!(std::env::var("COLDWAVE_DISPLAY_FIXTURE_LEASE").as_deref(), Ok("88320:11316:2026-11-15T17:44:00Z"));
    let base = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/future-coordination/display-native-final-20261115")
        .canonicalize()
        .unwrap();
    let executable = base.join("DisplayFixtureDiagnostic.app/Contents/MacOS/DisplayFixtureDiagnostic");
    let process = std::process::Command::new("/bin/ps").args(["-p", "88320", "-o", "command="]).output().unwrap();
    assert!(process.status.success());
    assert!(String::from_utf8(process.stdout).unwrap().trim().starts_with(&format!("{} ", executable.display())));
    assert!(super::super::supported());
    assert!(permitted());
    let target = windows::list()
        .unwrap()
        .into_iter()
        .find(|w| w.pid == 88320 && w.window.id == 11316)
        .expect("Exact leased fixture must exist");
    assert_eq!(target.window.title, "Display QA — synthetic controls");
    let running = objc2_app_kit::NSRunningApplication::runningApplicationWithProcessIdentifier(88320).unwrap();
    let formatter = std::process::Command::new("/bin/date")
        .args(["-u", "-r", &(target.process_started as i64).to_string(), "+%Y-%m-%dT%H:%M:%SZ"])
        .output()
        .unwrap();
    assert_eq!(String::from_utf8(formatter.stdout).unwrap().trim(), "2026-11-15T17:44:00Z");
    assert_eq!(running.launchDate().unwrap().timeIntervalSince1970(), target.process_started);
    let allowed = Arc::new(AtomicBool::new(true));
    let guard = allowed.clone();
    let authority: Authority =
        Arc::new(move || if guard.load(Ordering::SeqCst) { Ok(()) } else { Err(IdeError::cancelled()) });
    let app = Value::app(target.pid).unwrap();
    let window = app
        .get("AXWindows")
        .unwrap()
        .array(64)
        .unwrap()
        .into_iter()
        .find(|w| w.get("AXTitle").unwrap().string(4096).unwrap() == target.window.title)
        .unwrap();
    let mut values = Vec::new();
    children(&window, &mut values, 0);
    let role = |v: &Value| v.get("AXRole").unwrap().string(128).unwrap();
    let button = values
        .iter()
        .find(|v| {
            role(v) == "AXButton"
                && v.optional("AXTitle").unwrap().is_some_and(|t| t.string(128).unwrap() == "Increment counter")
        })
        .unwrap();
    let field = values.iter().find(|v| role(v) == "AXTextField").unwrap();
    let scroll = values.iter().find(|v| role(v) == "AXScrollArea").unwrap();
    let label = values.iter().find(|v| role(v) == "AXStaticText").unwrap();
    let (x, y) = point(button, &target);
    let before = state();
    allowed.store(false, Ordering::SeqCst);
    assert!(send(&target, &DisplayInput::Click { x, y }, &authority).is_err());
    assert_eq!(state(), before);
    allowed.store(true, Ordering::SeqCst);
    let started = Instant::now();
    send(&target, &DisplayInput::Click { x, y }, &authority).unwrap();
    let after = state();
    let clicks = |s: &str| -> u64 {
        s.lines()
            .find(|s| s.contains("\"clicks\""))
            .unwrap()
            .split(':')
            .nth(1)
            .unwrap()
            .trim()
            .trim_end_matches(',')
            .parse()
            .unwrap()
    };
    assert_eq!(clicks(&after), clicks(&before) + 1);
    println!("BUTTON {}ms before={} after={}", started.elapsed().as_millis(), before, after);
    let (x, y) = point(field, &target);
    send(&target, &DisplayInput::Click { x, y }, &authority).unwrap();
    let original_text = field.get("AXValue").unwrap().string(65536).unwrap();
    assert!(original_text.is_empty() || original_text == "AZ", "Fixture text changed outside this exact QA");
    field.set_range(ax::Range { location: 0, length: original_text.encode_utf16().count() as isize }).unwrap();
    send(&target, &DisplayInput::Text { text: "A😀Z".into() }, &authority).unwrap();
    assert_eq!(field.get("AXValue").unwrap().string(65536).unwrap(), "A😀Z");
    send(&target, &DisplayInput::Key { key: "ArrowLeft".into() }, &authority).unwrap();
    send(&target, &DisplayInput::Key { key: "Backspace".into() }, &authority).unwrap();
    assert_eq!(field.get("AXValue").unwrap().string(65536).unwrap(), "AZ");
    println!("TEXT exact Unicode insert and scalar-safe navigation/delete PASS");
    let (x, y) = point(scroll, &target);
    let bar = scroll.get("AXVerticalScrollBar").unwrap();
    let old = bar.get("AXValue").unwrap().number().unwrap();
    send(&target, &DisplayInput::Scroll { x, y, delta_x: 0.0, delta_y: 240.0 }, &authority).unwrap();
    let new = bar.get("AXValue").unwrap().number().unwrap();
    assert!(new > old);
    println!("SCROLL before={old} after={new} state={}", state());
    let (x, y) = point(label, &target);
    assert!(send(&target, &DisplayInput::Click { x, y }, &authority).is_err());
    assert!(send(&target, &DisplayInput::Key { key: "ArrowUp".into() }, &authority).is_err());
    println!("UNSUPPORTED static area and unadvertised navigation rejected; revoked authority no effects PASS");
}
