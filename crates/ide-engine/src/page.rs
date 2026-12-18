//! The page a web export shows while the player downloads, as the project file's `[web]`
//! table sets it: `title`, `loader` ("default" or "none"), `background` and `accent`
//! (0xRRGGBB). Read from the file, and written back one key at a time: only that key's
//! line changes; comments, order and spacing stay as the author left them.

use crate::types::{EngineWebField, EngineWebPage, EngineWindowSize};

/// The engine's colour behind a game whose `[window]` names none (`frost reference`).
const WINDOW_BACKGROUND: u32 = 0x15171c;

/// The `[web]` table of a project file, and the window's background it falls back to.
pub fn read_web_page(text: &str) -> EngineWebPage {
    let parsed: toml::Table = text.parse().unwrap_or_default();
    let web = parsed.get("web").and_then(toml::Value::as_table);
    let text_of = |key: &str| web.and_then(|t| t.get(key)).and_then(toml::Value::as_str).map(str::to_owned);
    let colour_of = |table: Option<&toml::Table>, key: &str| {
        table.and_then(|t| t.get(key)).and_then(toml::Value::as_integer).and_then(|v| u32::try_from(v).ok())
    };
    let window = parsed.get("window").and_then(toml::Value::as_table);
    EngineWebPage {
        title: text_of("title"),
        loader: text_of("loader"),
        background: colour_of(web, "background"),
        accent: colour_of(web, "accent"),
        window_background: colour_of(window, "background").unwrap_or(WINDOW_BACKGROUND),
        line: header(&lines(text)).map(|at| at as u32 + 1),
    }
}

/// The key of a field in the `[web]` table.
fn key(field: EngineWebField) -> &'static str {
    match field {
        EngineWebField::Title => "title",
        EngineWebField::Loader => "loader",
        EngineWebField::Background => "background",
        EngineWebField::Accent => "accent",
    }
}

/// A value as the table writes it, or nothing when the engine would not take it: a title is
/// any text, a loader "default" or "none", a colour six hex digits ("0a0e18", "#0a0e18").
fn literal(field: EngineWebField, value: &str) -> Option<String> {
    match field {
        EngineWebField::Title => Some(format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))),
        EngineWebField::Loader => matches!(value, "default" | "none").then(|| format!("\"{value}\"")),
        EngineWebField::Background | EngineWebField::Accent => {
            let hex = value.trim().trim_start_matches('#').trim_start_matches("0x");
            (hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit())).then(|| format!("0x{}", hex.to_lowercase()))
        }
    }
}

fn lines(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

/// The line of the `[web]` header.
fn header(lines: &[&str]) -> Option<usize> {
    header_of(lines, "web")
}

/// The line of a table's header, `[table]`.
fn header_of(lines: &[&str], table: &str) -> Option<usize> {
    let head = format!("[{table}]");
    lines.iter().position(|line| {
        let line = line.trim();
        line.strip_prefix(head.as_str())
            .is_some_and(|rest| rest.trim().is_empty() || rest.trim_start().starts_with('#'))
    })
}

/// The key a `key = value` line sets, when it is one.
fn key_of(line: &str) -> Option<&str> {
    let (key, _) = line.split_once('=')?;
    let key = key.trim();
    (!key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')).then_some(key)
}

/// Where a `key = value` line's comment starts, outside any quoted text: kept as it is.
fn comment_of(line: &str) -> Option<usize> {
    let after = line.find('=')? + 1;
    let mut quoted = false;
    let mut escaped = false;
    for (at, c) in line[after..].char_indices() {
        match c {
            '\\' if quoted && !escaped => {
                escaped = true;
                continue;
            }
            '"' if !escaped => quoted = !quoted,
            '#' if !quoted => return Some(after + at),
            _ => {}
        }
        escaped = false;
    }
    None
}

/// The project file with one key of `[web]` set to `value`, or taken out (`None`: the engine's
/// own then). Makes the table when the file has none. Nothing when the value is not one the
/// engine takes.
pub fn write_web_page(text: &str, field: EngineWebField, value: Option<&str>) -> Option<String> {
    let written = match value {
        Some(value) => Some(literal(field, value)?),
        None => None,
    };
    Some(write_key(text, "web", key(field), written))
}

/// The project file with `[table] name` set to the written value, or taken out (`None`); only
/// that key's line changes, its comment kept. Makes the table when the file has none.
pub(crate) fn write_key(text: &str, table: &str, name: &str, written: Option<String>) -> String {
    let lines = lines(text);
    let Some(head) = header_of(&lines, table) else {
        let Some(written) = written else { return text.to_owned() };
        let mut out = text.to_owned();
        if !out.is_empty() && !out.ends_with('\n') {
            out.push('\n');
        }
        if !out.is_empty() {
            out.push('\n');
        }
        out.push_str(&format!("[{table}]\n{name} = {written}\n"));
        return out;
    };
    let end = (head + 1..lines.len()).find(|&at| lines[at].trim_start().starts_with('[')).unwrap_or(lines.len());
    let found = (head + 1..end).find(|&at| key_of(lines[at]) == Some(name));
    let mut out: Vec<String> = lines.iter().map(|line| (*line).to_owned()).collect();
    match (found, written) {
        (Some(at), Some(written)) => {
            let line = lines[at];
            let indent = &line[..line.len() - line.trim_start().len()];
            let newline = if line.ends_with("\r\n") {
                "\r\n"
            } else if line.ends_with('\n') {
                "\n"
            } else {
                ""
            };
            let comment = comment_of(line).map(|c| format!(" {}", line[c..].trim_end())).unwrap_or_default();
            out[at] = format!("{indent}{name} = {written}{comment}{newline}");
        }
        (Some(at), None) => {
            out.remove(at);
        }
        (None, Some(written)) => {
            // After the table's last line that says something, so a blank line before the
            // next table stays where it is.
            let last = (head..end).rev().find(|&at| !lines[at].trim().is_empty()).unwrap_or(head);
            if !out[last].ends_with('\n') {
                out[last].push('\n');
            }
            out.insert(last + 1, format!("{name} = {written}\n"));
        }
        (None, None) => {}
    }
    out.concat()
}

/// The size a game's frame is drawn at, `[window] size`, and whether the project file names
/// it (left out: the engine's 960 by 540).
pub fn read_window_size(text: &str) -> EngineWindowSize {
    let parsed: toml::Table = text.parse().unwrap_or_default();
    let size = parsed
        .get("window")
        .and_then(toml::Value::as_table)
        .and_then(|window| window.get("size"))
        .and_then(toml::Value::as_array)
        .filter(|size| size.len() == 2)
        .and_then(|size| {
            let side = |v: &toml::Value| v.as_integer().and_then(|n| u32::try_from(n).ok());
            Some((side(&size[0])?, side(&size[1])?))
        });
    let (width, height) = size.unwrap_or(WINDOW_SIZE);
    EngineWindowSize { width, height, written: size.is_some() }
}

/// The engine's frame when a project file names none (`frost reference`, [window]).
const WINDOW_SIZE: (u32, u32) = (960, 540);

/// The project file with `[window] size` set to `size`, or taken out (`None`: the engine's own).
/// Nothing when a side is not one the engine takes: 1 to 4096 pixels.
pub fn write_window_size(text: &str, size: Option<(u32, u32)>) -> Option<String> {
    let written = match size {
        Some((width, height)) if (1..=4096).contains(&width) && (1..=4096).contains(&height) => {
            Some(format!("[{width}, {height}]"))
        }
        Some(_) => return None,
        None => None,
    };
    Some(write_key(text, "window", "size", written))
}

#[cfg(test)]
mod tests {
    use super::*;

    const GAME: &str = "name = \"Ballast\"\nscene = \"room1.toml\"\n\n[window]\nbackground = 0x0a0e18\n\n[web]\nloader = \"default\" # the mark\ntitle = \"Ballast\"\n\n[input]\nactions = [\"jump\"]\n";

    #[test]
    fn reads_the_page_and_where_the_table_is() {
        let page = read_web_page(GAME);
        assert_eq!(page.title.as_deref(), Some("Ballast"));
        assert_eq!(page.loader.as_deref(), Some("default"));
        assert_eq!((page.background, page.accent), (None, None));
        assert_eq!(page.window_background, 0x0a0e18);
        assert_eq!(page.line, Some(7));
        let bare = read_web_page("name = \"x\"\n");
        assert_eq!((bare.line, bare.window_background, bare.title), (None, 0x15171c, None));
    }

    #[test]
    fn sets_a_key_in_place_and_keeps_its_comment() {
        let out = write_web_page(GAME, EngineWebField::Loader, Some("none")).unwrap();
        assert!(out.contains("loader = \"none\" # the mark\ntitle = \"Ballast\"\n"), "{out}");
        assert_eq!(out.len(), GAME.len() - 3);
        let out = write_web_page(GAME, EngineWebField::Title, Some("Say \"hi\"")).unwrap();
        assert_eq!(read_web_page(&out).title.as_deref(), Some("Say \"hi\""));
    }

    #[test]
    fn adds_a_key_at_the_end_of_the_table_and_takes_one_out() {
        let out = write_web_page(GAME, EngineWebField::Accent, Some("#F2364B")).unwrap();
        assert!(out.contains("title = \"Ballast\"\naccent = 0xf2364b\n\n[input]"), "{out}");
        assert_eq!(read_web_page(&out).accent, Some(0xf2364b));
        let back = write_web_page(&out, EngineWebField::Accent, None).unwrap();
        assert_eq!(back, GAME);
    }

    #[test]
    fn makes_the_table_when_the_file_has_none() {
        let out = write_web_page("name = \"x\"", EngineWebField::Background, Some("1d2b53")).unwrap();
        assert_eq!(out, "name = \"x\"\n\n[web]\nbackground = 0x1d2b53\n");
        assert_eq!(write_web_page("name = \"x\"\n", EngineWebField::Title, None).unwrap(), "name = \"x\"\n");
    }

    #[test]
    fn the_frames_size_is_read_and_set_in_the_window_table() {
        assert_eq!(read_window_size(GAME), EngineWindowSize { width: 960, height: 540, written: false });
        let out = write_window_size(GAME, Some((320, 180))).unwrap();
        assert!(out.contains("[window]\nbackground = 0x0a0e18\nsize = [320, 180]\n"), "{out}");
        assert_eq!(read_window_size(&out), EngineWindowSize { width: 320, height: 180, written: true });
        let again = write_window_size(&out, Some((640, 360))).unwrap();
        assert!(again.contains("size = [640, 360]") && !again.contains("320"), "{again}");
        assert_eq!(write_window_size(&again, None).unwrap(), GAME);
        assert_eq!(write_window_size(GAME, Some((0, 180))), None);
        assert_eq!(write_window_size(GAME, Some((5000, 180))), None);
    }

    #[test]
    fn refuses_what_the_engine_would_not_take() {
        assert_eq!(write_web_page(GAME, EngineWebField::Loader, Some("fancy")), None);
        assert_eq!(write_web_page(GAME, EngineWebField::Accent, Some("red")), None);
        assert_eq!(write_web_page(GAME, EngineWebField::Background, Some("12345")), None);
    }
}
