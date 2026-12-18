//! The code is drawn 12 on 18, as the code frame draws it, until the person sets another size:
//! the editor's default in a fresh profile (written by the branding step, scripts/fork_numbers.py
//! CODE_LOOK), while a size already in a settings file stays what it says.
use ide_core::settings::{EditorSettings, Settings};

#[test]
fn a_fresh_profile_draws_the_code_twelve_on_eighteen() {
    let fresh = EditorSettings::default();
    assert_eq!((fresh.font_size, fresh.line_height), (12.0, 18.0));
}

#[test]
fn a_settings_file_that_names_no_size_draws_the_code_twelve_on_eighteen() {
    let read: Settings = serde_json::from_str(r#"{ "editor": { "tabSize": 2 } }"#).unwrap();
    assert_eq!((read.editor.font_size, read.editor.line_height), (12.0, 18.0));
}

#[test]
fn a_size_saved_before_stays_the_size_it_was() {
    // A person who set upstream's old default, or any size, by hand keeps it.
    let read: Settings = serde_json::from_str(r#"{ "editor": { "fontSize": 13, "lineHeight": 22 } }"#).unwrap();
    assert_eq!((read.editor.font_size, read.editor.line_height), (13.0, 22.0));
    let read: Settings = serde_json::from_str(r#"{ "editor": { "fontSize": 15 } }"#).unwrap();
    assert_eq!((read.editor.font_size, read.editor.line_height), (15.0, 18.0));
}
