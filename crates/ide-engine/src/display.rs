//! What a game asks of the display (engine r457 on; the engine's docs/display.md): the most
//! pictures drawn a second (`[window] fps`, 0 or left out: as many as the display shows),
//! whether a picture waits for the display (`[window] vsync`, left out: it does), and how
//! large a 3D game's scene is drawn (`[render] scale`, 0.5 to 1, left out: 1). Read from the
//! project file and written back one key at a time, as the web page's keys are; and what
//! `game.info` answers of the first and the last (`display: {fps, scale}`).

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::page::write_key;

/// What the engine answers in `game.info` of the display the game asks for: the cap (0 for
/// none) and the scale, as the project file or a script last asked; none from an engine
/// before r457.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Type)]
pub struct EngineDisplay {
    pub fps: u32,
    pub scale: f64,
}

/// One key of what a game asks of the display.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EngineDisplayField {
    /// `[window] fps`: a whole number from 0 to 240.
    Fps,
    /// `[window] vsync`: true or false.
    Vsync,
    /// `[render] scale`: a number from 0.5 to 1.
    Scale,
}

/// The display keys as the project file writes them; a key left out is the engine's own.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineDisplaySettings {
    pub fps: Option<u32>,
    pub vsync: Option<bool>,
    pub scale: Option<f64>,
    /// The game is a 3D one (`space = "3d"`): the only kind whose scene the scale draws smaller.
    pub three_d: bool,
}

/// The largest cap the engine takes.
pub const MOST_FPS: u32 = 240;

fn place(field: EngineDisplayField) -> (&'static str, &'static str) {
    match field {
        EngineDisplayField::Fps => ("window", "fps"),
        EngineDisplayField::Vsync => ("window", "vsync"),
        EngineDisplayField::Scale => ("render", "scale"),
    }
}

/// The display keys of a project file.
pub fn read_display(text: &str) -> EngineDisplaySettings {
    let parsed: toml::Table = text.parse().unwrap_or_default();
    let value = |field| {
        let (table, key) = place(field);
        parsed.get(table).and_then(toml::Value::as_table).and_then(|t| t.get(key)).cloned()
    };
    EngineDisplaySettings {
        fps: value(EngineDisplayField::Fps).and_then(|v| v.as_integer()).and_then(|n| u32::try_from(n).ok()),
        vsync: value(EngineDisplayField::Vsync).and_then(|v| v.as_bool()),
        scale: value(EngineDisplayField::Scale).and_then(|v| v.as_float().or_else(|| v.as_integer().map(|n| n as f64))),
        three_d: parsed.get("space").and_then(toml::Value::as_str) == Some("3d"),
    }
}

/// A value as the project file writes it, or nothing when the engine would refuse it (E0408).
fn literal(field: EngineDisplayField, value: &str) -> Option<String> {
    let value = value.trim();
    match field {
        EngineDisplayField::Fps => value.parse::<u32>().ok().filter(|n| *n <= MOST_FPS).map(|n| n.to_string()),
        EngineDisplayField::Vsync => matches!(value, "true" | "false").then(|| value.to_owned()),
        EngineDisplayField::Scale => value.parse::<f64>().ok().filter(|n| (0.5..=1.0).contains(n)).map(|n| {
            // TOML reads `1` as a whole number; the engine's scale is a number with a point.
            let written = n.to_string();
            if written.contains('.') { written } else { format!("{written}.0") }
        }),
    }
}

/// The project file with one display key set to `value`, or taken out (`None`: the engine's
/// own then). Makes the table when the file has none. Nothing when the engine would not take
/// the value.
pub fn write_display(text: &str, field: EngineDisplayField, value: Option<&str>) -> Option<String> {
    let written = match value {
        Some(value) => Some(literal(field, value)?),
        None => None,
    };
    let (table, key) = place(field);
    Some(write_key(text, table, key, written))
}

#[cfg(test)]
mod tests {
    use super::*;

    const GAME: &str = "name = \"Embers\"\nspace = \"3d\"\n\n[window]\nsize = [960, 540]\n\n[render]\nbloom = { threshold = 0.5, strength = 1 } # glow\n";

    #[test]
    fn reads_what_the_file_says_and_nothing_where_it_says_nothing() {
        assert_eq!(read_display(GAME), EngineDisplaySettings { fps: None, vsync: None, scale: None, three_d: true });
        let file = "[window]\nfps = 30\nvsync = false\n[render]\nscale = 1\n";
        assert_eq!(
            read_display(file),
            EngineDisplaySettings { fps: Some(30), vsync: Some(false), scale: Some(1.0), three_d: false }
        );
    }

    #[test]
    fn writes_each_key_in_its_table_and_takes_it_out_again() {
        let out = write_display(GAME, EngineDisplayField::Fps, Some("30")).unwrap();
        assert!(out.contains("[window]\nsize = [960, 540]\nfps = 30\n\n[render]"), "{out}");
        let out = write_display(&out, EngineDisplayField::Vsync, Some("false")).unwrap();
        let out = write_display(&out, EngineDisplayField::Scale, Some("0.75")).unwrap();
        assert!(out.contains("bloom = { threshold = 0.5, strength = 1 } # glow\nscale = 0.75\n"), "{out}");
        assert_eq!(
            read_display(&out),
            EngineDisplaySettings { fps: Some(30), vsync: Some(false), scale: Some(0.75), three_d: true }
        );
        let out = write_display(&out, EngineDisplayField::Scale, Some("1")).unwrap();
        assert!(out.contains("scale = 1.0\n"), "{out}");
        let mut back = out;
        for field in [EngineDisplayField::Fps, EngineDisplayField::Vsync, EngineDisplayField::Scale] {
            back = write_display(&back, field, None).unwrap();
        }
        assert_eq!(back, GAME);
        assert_eq!(
            write_display("name = \"x\"\n", EngineDisplayField::Fps, Some("0")).unwrap(),
            "name = \"x\"\n\n[window]\nfps = 0\n"
        );
    }

    #[test]
    fn refuses_what_the_engine_would_not_take() {
        for (field, value) in [
            (EngineDisplayField::Fps, "241"),
            (EngineDisplayField::Fps, "-1"),
            (EngineDisplayField::Fps, "29.5"),
            (EngineDisplayField::Vsync, "yes"),
            (EngineDisplayField::Scale, "0.4"),
            (EngineDisplayField::Scale, "1.5"),
            (EngineDisplayField::Scale, "big"),
        ] {
            assert_eq!(write_display(GAME, field, Some(value)), None, "{value}");
        }
    }

    #[test]
    fn game_info_s_display_is_read_and_an_older_engine_s_answer_has_none() {
        let info: crate::EngineInfo = serde_json::from_value(serde_json::json!({
            "project": "game.toml", "step": 0, "checksum": "0", "scripts": [], "actions": [], "players": 1,
            "display": {"fps": 30, "scale": 0.75}
        }))
        .unwrap();
        assert_eq!(info.display, Some(EngineDisplay { fps: 30, scale: 0.75 }));
        let older: crate::EngineInfo = serde_json::from_value(serde_json::json!({
            "project": "game.toml", "step": 0, "checksum": "0", "scripts": [], "actions": [], "players": 1
        }))
        .unwrap();
        assert_eq!(older.display, None);
    }
}
