use super::*;
use base64::Engine;
use std::{fs, os::unix::fs::PermissionsExt};
struct Fixture {
    dir: PathBuf,
    adb: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("display simulator {}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let adb = dir.join("adb");
        fs::write(&adb, r#"#!/bin/sh
root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ "$1" = -H ] && [ "$2" = 127.0.0.1 ] && [ "$3" = -P ] && [ "$4" = 5037 ] || exit 10
shift 4
if [ "$1" = devices ]; then
  printf 'List of devices attached\nemulator-5554 device model:Synthetic transport_id:7\nphysical device model:Excluded transport_id:8\n'
  exit
fi
[ "$1" = -t ] && [ "$2" = 7 ] || exit 9
shift 2
if [ "$1" = -s ]; then [ "$2" = emulator-5554 ] || exit 11; shift 2; console=yes; fi
case "$1" in
 get-serialno) cat "$root/serial";;
 shell)
  if [ "$2" = 'cat /proc/sys/kernel/random/boot_id' ]; then cat "$root/boot"
  else
    case "$2" in
      *'wm user-rotation lock '*)
        if [ -f "$root/reboot-before-rotation" ]; then printf '00000000-0000-0000-0000-000000000002' > "$root/boot"; fi;;
    esac
    expected="= '$(cat "$root/boot")' || exit 73;"
    case "$2" in *"$expected"*) ;; *) exit 73;; esac
    case "$2" in
      *'dumpsys input')
        if [ -f "$root/orientation-output" ]; then cat "$root/orientation-output"
        else
          printf 'Viewport INTERNAL: displayId=-1, orientation=3, isActive=[0]\n'
          printf 'Viewport INTERNAL: displayId=0, uniqueId=local:fixture, orientation=%s, logicalFrame=[0, 0, 1, 1], isActive=[1]\n' "$(cat "$root/orientation")"
        fi;;
      *'wm user-rotation lock '*)
        printf '%s\n' "$2" >> "$root/effects"
        if [ ! -f "$root/locked" ]; then printf '%s' "${2##* }" > "$root/orientation"; fi;;
      *) printf '%s\n' "$2" >> "$root/effects";;
    esac
  fi;;
 exec-out)
  [ "$2" = sh ] && [ "$3" = -c ] || exit 12
  case "$4" in test*) ;; *) exit 13;; esac
  cat "$root/frame"
  if [ -f "$root/reboot" ]; then printf '00000000-0000-0000-0000-000000000002' > "$root/boot"; fi;;
 emu) [ "$console" = yes ] || exit 14; if [ -f "$root/reboot-before-rotation" ]; then printf 00000000-0000-0000-0000-000000000002 > "$root/boot"; fi; printf '%s\n' "$2" >> "$root/effects"; if [ ! -f "$root/locked" ]; then printf 1 > "$root/orientation"; fi;;
 *) exit 8;;
esac
"#).unwrap();
        fs::set_permissions(&adb, fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(dir.join("orientation"), "0").unwrap();
        fs::write(dir.join("serial"), "emulator-5554").unwrap();
        fs::write(dir.join("boot"), "00000000-0000-0000-0000-000000000001").unwrap();
        fs::write(
            dir.join("frame"),
            base64::engine::general_purpose::STANDARD
                .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=")
                .unwrap(),
        )
        .unwrap();
        Self { dir, adb }
    }
    fn effects(&self) -> String {
        fs::read_to_string(self.dir.join("effects")).unwrap_or_default()
    }
    fn target(&self, guard: &Authority) -> Target {
        open_with(&self.adb, "android:7:emulator-5554", guard).unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}
#[test]
fn complete_provider_uses_exact_transport_and_literal_input() {
    let f = Fixture::new();
    let guard: Authority = Arc::new(|| Ok(()));
    assert_eq!(discover_with(&f.adb, &guard).unwrap().len(), 1);
    let target = f.target(&guard);
    let frame = capture_with(&f.adb, &target, &guard).unwrap();
    assert_eq!((frame.width, frame.height), (1, 1));
    input_with(&f.adb, &frame.target, &DisplayInput::Text { text: "a'$(never-run) b".into() }, &guard).unwrap();
    assert!(f.effects().contains("input text 'a'\\''$(never-run)%sb'"));
    rotate_with(&f.adb, &frame.target, &guard).unwrap();
    assert!(f.effects().contains("wm user-rotation lock 1"));
}
#[test]
fn reboot_between_capture_and_input_has_zero_effects() {
    let f = Fixture::new();
    let guard: Authority = Arc::new(|| Ok(()));
    let target = f.target(&guard);
    let frame = capture_with(&f.adb, &target, &guard).unwrap();
    fs::write(f.dir.join("reboot"), "yes").unwrap();
    assert!(input_with(&f.adb, &frame.target, &DisplayInput::Click { x: 0.5, y: 0.5 }, &guard).is_err());
    assert!(f.effects().is_empty());
}
#[test]
fn reused_transport_cannot_target_another_serial() {
    let f = Fixture::new();
    let guard: Authority = Arc::new(|| Ok(()));
    let target = f.target(&guard);
    fs::write(f.dir.join("serial"), "emulator-5556").unwrap();
    assert!(rotate_with(&f.adb, &target, &guard).is_err());
    assert!(capture_with(&f.adb, &target, &guard).is_err());
    assert!(f.effects().is_empty());
}

#[test]
fn successful_command_does_not_claim_a_fixed_display_rotated() {
    let f = Fixture::new();
    let guard: Authority = Arc::new(|| Ok(()));
    let target = f.target(&guard);
    fs::write(f.dir.join("locked"), "yes").unwrap();
    let result = rotate_with(&f.adb, &target, &guard);
    assert!(result.unwrap_err().to_string().contains("did not rotate"));
    assert!(f.effects().contains("wm user-rotation lock 1"));
}

#[test]
fn external_half_turn_rejects_old_coordinates_without_dispatch() {
    let f = Fixture::new();
    let guard: Authority = Arc::new(|| Ok(()));
    let target = f.target(&guard);
    let frame = capture_with(&f.adb, &target, &guard).unwrap();
    fs::write(f.dir.join("orientation"), "2").unwrap();
    assert!(input_with(&f.adb, &frame.target, &DisplayInput::Click { x: 0.5, y: 0.5 }, &guard).is_err());
    assert!(f.effects().is_empty());
}

#[test]
fn reboot_at_rotation_dispatch_has_zero_effects() {
    let f = Fixture::new();
    let guard: Authority = Arc::new(|| Ok(()));
    let target = f.target(&guard);
    fs::write(f.dir.join("reboot-before-rotation"), "yes").unwrap();
    fs::write(f.dir.join("orientation-output"), "SurfaceOrientation: 0").unwrap();
    // The console path has no guest boot check and would still record an effect.
    assert!(rotate_with(&f.adb, &target, &guard).is_err());
    assert!(f.effects().is_empty());
}
#[test]
fn active_default_viewport_is_required_and_conflicts_fail_closed() {
    let f = Fixture::new();
    let guard: Authority = Arc::new(|| Ok(()));
    let target = f.target(&guard);
    for invalid in [
        "Viewport INTERNAL: displayId=-1, orientation=0, isActive=[0]",
        "Viewport EXTERNAL: displayId=2, orientation=0, isActive=[1]",
        "Viewport INTERNAL: displayId=0, orientation=4, isActive=[1]",
        "Viewport INTERNAL: displayId=0, orientation=0, isActive=[1]\nViewport INTERNAL: displayId=0, orientation=1, isActive=[1]",
    ] {
        fs::write(f.dir.join("orientation-output"), invalid).unwrap();
        assert!(capture_with(&f.adb, &target, &guard).is_err());
    }
    for valid in [
        "SurfaceOrientation: 2",
        "Viewport INTERNAL: displayId=0, orientation=2, isActive=[1]\nViewport INTERNAL: displayId=0, orientation=2, isActive=[1]",
    ] {
        fs::write(f.dir.join("orientation-output"), valid).unwrap();
        assert_eq!(capture_with(&f.adb, &target, &guard).unwrap().target.orientation, Some(2));
    }
}
