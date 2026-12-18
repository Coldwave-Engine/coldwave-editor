//! The editor is light or dark as the system is until the person picks a theme: Sync with OS is
//! on in a fresh profile (written by the branding step, scripts/fork_numbers.py FOLLOWS_THE_OS),
//! and a profile that turned it off keeps the theme it picked.
use ide_core::settings::AppearanceSettings;

#[test]
fn a_fresh_profile_follows_the_system() {
    let fresh = AppearanceSettings::default();
    assert!(fresh.sync_with_os);
    assert_eq!((fresh.preferred_light_theme.as_str(), fresh.preferred_dark_theme.as_str()), ("light", "dark"));
}

#[test]
fn a_settings_file_that_says_nothing_follows_the_system() {
    let read: AppearanceSettings = serde_json::from_str(r#"{ "locale": "en" }"#).unwrap();
    assert!(read.sync_with_os);
}

#[test]
fn a_theme_picked_by_hand_stays_picked() {
    let read: AppearanceSettings = serde_json::from_str(r#"{ "theme": "light", "syncWithOs": false }"#).unwrap();
    assert!(!read.sync_with_os);
    assert_eq!(read.theme, "light");
}
