use super::*;
use crate::phone_run::{PhoneTouch, png_size, touch_command};

/// `frost devices --json` as engine r465 prints it on a Mac with two emulators made, one of
/// them running, a phone that has not allowed this computer, and a booted simulator (named,
/// as the engine names it, with its system).
const DEVICES: &str = r#"[
 {"kind":"emulator","link":"emulator","model":"sdk_gphone64_arm64","name":"coldwave36","os":"16","serial":"emulator-5554","state":"ready",
  "screen":{"w":1080,"h":2400,"scale":2.625,"corner":null,"cutout":{"kind":"rect","x":486,"y":0,"w":108,"h":136}}},
 {"kind":"emulator","link":null,"model":null,"name":"coldwave34","os":null,"screen":null,"serial":null,"state":"stopped"},
 {"kind":"android","link":"usb","model":"Pixel 7","name":"Pixel 7","os":"14","serial":"TESTSERIAL01","state":"unauthorized","screen":null},
 {"kind":"simulator","link":null,"model":null,"name":"iPhone 17 (iOS 27.2)","os":null,"state":"booted",
  "screen":{"w":1206,"h":2622,"scale":3.0,"corner":186,"cutout":{"kind":"island","x":null,"y":null,"w":null,"h":null}}},
 {"kind":"ios","name":"A test iPhone","udid":"00000000-0000000000000001","model":"iPhone 18 Pro","product":"iPhone18,1","os":"27.2.1","link":"usb","state":"locked"}
]"#;

/// `xcrun simctl list devices available --json`, cut down: an older runtime, the newest with
/// two iPhones (one booted) and an iPad.
const SIMCTL: &str = r#"{"devices":{
 "com.apple.CoreSimulator.SimRuntime.iOS-26-5":[
  {"udid":"11111111-1111-1111-1111-111111111111","name":"iPhone 16","state":"Shutdown","isAvailable":true}],
 "com.apple.CoreSimulator.SimRuntime.iOS-27-2":[
  {"udid":"AAAAAAAA-0000-4000-8000-000000000017","name":"iPhone 17","state":"Booted","isAvailable":true},
  {"udid":"BBBBBBBB-0000-4000-8000-000000000018","name":"iPhone 18 Pro","state":"Shutdown","isAvailable":true},
  {"udid":"A20A20A2-0A20-A20A-20A2-0A20A20A20A2","name":"iPad mini (A20 Pro)","state":"Shutdown","isAvailable":true}],
 "com.apple.CoreSimulator.SimRuntime.watchOS-12-0":[]}}"#;

#[test]
fn the_engines_rows_become_phones_with_their_screens() {
    let phones = parse_devices(DEVICES);
    let ids: Vec<&str> = phones.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "android:emulator-5554",
            "avd:coldwave34",
            "android:TESTSERIAL01",
            "bootedsim:iPhone 17 (iOS 27.2)",
            "iphone:00000000-0000000000000001"
        ]
    );
    assert!(phones[0].ready && !phones[0].real && phones[0].kind == EnginePhoneKind::Android);
    assert_eq!(phones[0].screen.as_ref().unwrap().cutout.as_ref().unwrap().kind, "rect");
    assert!(!phones[1].ready);
    assert!(phones[2].real && !phones[2].ready && phones[2].state == "unauthorized");
    assert!(phones[4].real && phones[4].kind == EnginePhoneKind::Ios && phones[4].state == "locked");
    // An engine before the screen (r457) gives rows without one.
    let old = r#"[{"kind":"emulator","link":null,"model":null,"name":"coldwave34","os":null,"serial":null,"state":"stopped"}]"#;
    assert_eq!(parse_devices(old)[0].screen, None);
    assert!(parse_devices("not json").is_empty());
}

#[test]
fn simulators_of_the_newest_ios_join_the_engines_booted_one() {
    let phones = merge_simulators(parse_devices(DEVICES), SIMCTL);
    let names: Vec<(&str, bool, bool)> = phones.iter().map(|p| (p.name.as_str(), p.real, p.ready)).collect();
    assert_eq!(
        names,
        [
            ("A test iPhone", true, false),
            ("Pixel 7", true, false),
            ("coldwave36", false, true),
            ("iPhone 17", false, true),
            ("coldwave34", false, false),
            ("iPhone 18 Pro", false, false),
        ]
    );
    let booted = phones.iter().find(|p| p.name == "iPhone 17").unwrap();
    assert_eq!(booted.id, "sim:AAAAAAAA-0000-4000-8000-000000000017");
    assert_eq!(booted.os.as_deref(), Some("iOS 27.2"));
    assert_eq!(booted.screen.as_ref().unwrap().corner, Some(186));
    // The older runtime's iPhone and the iPad are not offered.
    assert!(!phones.iter().any(|p| p.name == "iPhone 16" || p.name.starts_with("iPad")));
    // No Xcode: the engine's booted row is dropped with no simulator to name it by.
    assert!(!merge_simulators(parse_devices(DEVICES), "").iter().any(|p| p.kind == EnginePhoneKind::Ios && !p.real));
}

#[test]
fn the_steps_of_a_play_are_read_from_the_engines_lines() {
    let lines = [
        (
            "building the ios-sim player (gpu): the engine has changed since it was built. This compiles the engine and can take a minute or more; an export after it reuses what is built.",
            Some(EnginePhonePhase::Building),
        ),
        ("the ios-sim player (gpu) is built already", Some(EnginePhonePhase::Building)),
        ("no simulator is booted: booting iPhone 17 with no window", Some(EnginePhonePhase::Booting)),
        ("the app's id is dev.coldwave.pong", Some(EnginePhonePhase::Installing)),
        ("installing on coldwave36 (emulator-5554)", Some(EnginePhonePhase::Installing)),
        ("playing on coldwave36 (emulator-5554)", Some(EnginePhonePhase::Playing)),
        (
            "playing in the simulator: `xcrun simctl io booted screenshot shot.png` takes its picture",
            Some(EnginePhonePhase::Playing),
        ),
        ("symbols: Pong.app.dSYM (UUID 1234)", None),
    ];
    for (line, phase) in lines {
        assert_eq!(phase_of(line), phase, "{line}");
    }
    assert_eq!(app_of("the app's id is dev.coldwave.pong").as_deref(), Some("dev.coldwave.pong"));
    assert_eq!(app_of("the app's id is "), None);
}

#[test]
fn refusals_a_person_fixes_by_installing_are_said_plainly() {
    let said = |code, message| plain_words(Some(code), message);
    assert!(said("E0500", "`frost export ios` needs Xcode").unwrap().starts_with("Install Xcode"));
    assert!(said("E0535", "needs the Android SDK").unwrap().starts_with("Install the Android SDK"));
    assert!(said("E0556", "GameActivity").unwrap().contains("Fetch it"));
    assert!(
        said("E0510", "this download has no ios player, and phone players are built from a checkout")
            .unwrap()
            .contains("no phone players")
    );
    assert!(
        said("E0529", "cargo failed: run `rustup target add aarch64-apple-ios-sim`")
            .unwrap()
            .contains("rustup target add")
    );
    assert!(said("E0517", "this `frost` was built from the engine at commit 51ca44339600, and the checkout it builds players from (engine) is now at commit 929278553ff5.").unwrap().contains("build frost again"));
    assert_eq!(said("E0517", "the players in DIR are another engine's"), None);
    assert_eq!(said("E0536", "the phone is locked"), None);
    assert_eq!(plain_words(None, "anything"), None);
    assert!(none_words(EnginePhoneKind::Ios, false, false).unwrap().contains("Install Xcode"));
    assert!(none_words(EnginePhoneKind::Android, true, false).unwrap().contains("Device Manager"));
    assert_eq!(none_words(EnginePhoneKind::Android, true, true), None);
}

#[test]
fn touches_land_on_the_screens_pixels_and_nothing_else_is_sent() {
    assert_eq!(
        touch_command(PhoneTouch::Tap { x: 0.5, y: 1.0 }, 1080, 2400).unwrap(),
        "input touchscreen tap 540 2399"
    );
    assert_eq!(
        touch_command(PhoneTouch::Swipe { x: 0.0, y: 0.5, to_x: 1.0, to_y: 0.5, ms: 300 }, 1080, 2400).unwrap(),
        "input touchscreen swipe 0 1200 1079 1200 300"
    );
    assert!(touch_command(PhoneTouch::Tap { x: 1.2, y: 0.5 }, 10, 10).is_err());
    assert!(touch_command(PhoneTouch::Tap { x: f64::NAN, y: 0.5 }, 10, 10).is_err());
    assert!(touch_command(PhoneTouch::Swipe { x: 0.0, y: 0.0, to_x: 1.0, to_y: 1.0, ms: 60_000 }, 10, 10).is_err());
    let png =
        [b"\x89PNG\r\n\x1a\n".as_slice(), &[0, 0, 0, 13], b"IHDR", &1080u32.to_be_bytes(), &2400u32.to_be_bytes()]
            .concat();
    assert_eq!(png_size(&png), Some((1080, 2400)));
    assert_eq!(png_size(b"not a png at all, not at all"), None);
}

#[test]
fn home_back_and_a_turn_are_androids_own_commands_and_an_iphone_says_why_not() {
    use crate::phone_run::{PhoneTarget, Press, button_command, emulator_turn, press, turn, turn_commands, why_not};
    assert_eq!(button_command(EnginePhoneButton::Home), "input keyevent KEYCODE_HOME");
    assert_eq!(button_command(EnginePhoneButton::Back), "input keyevent KEYCODE_BACK");
    // Turned, the device stays as the editor stood it: auto-rotate off, then a quarter turn or none.
    assert_eq!(
        turn_commands(true),
        ["settings put system accelerometer_rotation 0".to_owned(), "settings put system user_rotation 1".to_owned()]
    );
    assert_eq!(turn_commands(false)[1], "settings put system user_rotation 0");
    // A game that follows the sensor turns with an emulator's, held on its side or upright.
    assert_eq!(emulator_turn(true).join(" "), "sensor set acceleration 9.81:0:0");
    assert_eq!(emulator_turn(false).join(" "), "sensor set acceleration 0:9.81:0");
    // An iPhone simulator is pressed and turned in the Simulator app; nothing is sent to it.
    let mut simulator = PhoneTarget { udid: Some("AAAAAAAA-0000-4000-8000-000000000017".into()), ..Default::default() };
    let refused = turn(&mut simulator, true).unwrap_err();
    assert_eq!(refused.message, why_not(true, Press::Turn));
    assert!(refused.message.contains("Simulator app"), "{}", refused.message);
    assert!(!simulator.side && simulator.rotation.is_none());
    let home = press(&simulator, EnginePhoneButton::Home).unwrap_err();
    assert!(home.message.contains("Home is in the Simulator app"), "{}", home.message);
    // An iPhone has no Back, a simulator or one in a hand.
    let back = press(&PhoneTarget::default(), EnginePhoneButton::Back).unwrap_err();
    assert!(back.message.contains("no Back button"), "{}", back.message);
    assert!(why_not(false, Press::Turn).contains("in your hand"));
}
