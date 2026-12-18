//! A value changed while the game runs, written back where the thing is written: the
//! table `[name]` of a scene file, on the line of its component. Only the value's own
//! characters change; comments, order and spacing stay as the author left them.

use crate::types::EngineValue;

/// The value as a scene file writes it. `like` is the text it replaces: a whole number
/// that was written in hex (a colour) stays in hex.
fn literal(value: &EngineValue, like: Option<&str>) -> String {
    // Four places are finer than a hand on a slider; no tail of noise in the file.
    literal_to(value, like, 4)
}

/// The same, with a number that is not whole written to `places` places.
fn literal_to(value: &EngineValue, like: Option<&str>, places: usize) -> String {
    match value {
        EngineValue::Bool(v) => v.to_string(),
        EngineValue::Int(v) if like.is_some_and(|old| old.starts_with("0x")) && *v >= 0 => format!("0x{v:06x}"),
        EngineValue::Int(v) => v.to_string(),
        EngineValue::Number(v) if v.fract() == 0.0 && v.abs() < 1e15 => format!("{v:.0}"),
        EngineValue::Number(v) => {
            let text = format!("{v:.places$}");
            text.trim_end_matches('0').trim_end_matches('.').to_owned()
        }
        EngineValue::Text(v) => format!("\"{}\"", v.replace('\\', "\\\\").replace('"', "\\\"")),
    }
}

/// Where the value of `key` stands in `inline`, the inside of a one-line `{ ... }`.
pub(crate) fn value_span(inline: &str, key: &str) -> Option<(usize, usize)> {
    let bytes = inline.as_bytes();
    let (mut at, mut quoted, mut depth) = (0, false, 0u32);
    let mut item = 0;
    let mut spans = Vec::new();
    while at <= bytes.len() {
        let end = at == bytes.len();
        let c = if end { b',' } else { bytes[at] };
        match c {
            b'"' if at == 0 || bytes[at - 1] != b'\\' => quoted = !quoted,
            b'[' | b'{' if !quoted => depth += 1,
            b']' | b'}' if !quoted => depth = depth.saturating_sub(1),
            b',' if !quoted && depth == 0 => {
                spans.push((item, at));
                item = at + 1;
            }
            _ => {}
        }
        at += 1;
    }
    spans.into_iter().find_map(|(from, to)| {
        let part = &inline[from..to];
        let (name, value) = part.split_once('=')?;
        if name.trim() != key {
            return None;
        }
        let start = from + name.len() + 1 + (value.len() - value.trim_start().len());
        Some((start, start + value.trim().len()))
    })
}

/// For every line, whether it lies inside a text of several lines (`"""` or `'''`): such a
/// line is content, whatever it looks like.
pub(crate) fn in_long_text(lines: &[&str]) -> Vec<bool> {
    let mut open: Option<&str> = None;
    lines
        .iter()
        .map(|line| {
            let inside = open.is_some();
            let mut rest = *line;
            loop {
                match open {
                    Some(mark) => match rest.find(mark) {
                        Some(at) => {
                            rest = &rest[at + 3..];
                            open = None;
                        }
                        None => break,
                    },
                    None => {
                        let next = ["\"\"\"", "'''"].into_iter().filter_map(|m| rest.find(m).map(|at| (at, m))).min();
                        match next {
                            Some((at, mark)) => {
                                rest = &rest[at + 3..];
                                open = Some(mark);
                            }
                            None => break,
                        }
                    }
                }
            }
            inside
        })
        .collect()
}

/// A line `key = value` whose value ends on that line: where the value stands, without a
/// comment after it.
pub(crate) fn line_value(line: &str) -> Option<(usize, usize)> {
    let eq = line.find('=')?;
    let rest = &line[eq + 1..];
    let start = eq + 1 + (rest.len() - rest.trim_start().len());
    let bytes = line.as_bytes();
    let (mut at, mut quoted) = (start, false);
    while at < bytes.len() {
        match bytes[at] {
            b'"' if at == start || bytes[at - 1] != b'\\' => quoted = !quoted,
            b'#' if !quoted => break,
            _ => {}
        }
        at += 1;
    }
    let end = start + line[start..at].trim_end().len();
    (end > start).then_some((start, end))
}

/// `scene` with `field` of `component` of the thing named `name` set to `value`. The
/// component may be written on one line (`Rect = { w = 14 }`) or as a table of its own
/// (`[name.Rect]` with a line for each field). `None` when the thing has no table there,
/// or the field's value runs over several lines; except a text written between `"""` on
/// lines of their own (a map's rows), which a text replaces line for line.
///
/// A 3D thing's turn is four numbers that are one turn only together, and a scene that writes
/// it in degrees (`turn = { y = 90 }`) has those win over the four: so one of the four is
/// written over the degrees made the four numbers they stand for, each to the seven places a
/// 32-bit number has.
pub fn write_value(scene: &str, name: &str, component: &str, field: &str, value: &EngineValue) -> Option<String> {
    if component == "Transform" && crate::turn::FIELDS.contains(&field) {
        let scene = crate::turn::as_numbers(scene, name)?;
        return write_to(&scene, name, component, field, value, crate::turn::PLACES);
    }
    write_to(scene, name, component, field, value, 4)
}

/// [`write_value`] of one of the four numbers of a 3D thing's turn, told the `whole` turn it
/// is one of. A scene that writes the turn in degrees keeps them: the degrees become those of
/// the whole turn at the first of the four, and the others find them written already. A
/// thing written in the four numbers takes the one number, as ever.
pub fn write_turn_value(scene: &str, name: &str, field: &str, value: &EngineValue, whole: [f64; 4]) -> Option<String> {
    crate::turn::in_degrees(scene, name, whole).or_else(|| write_value(scene, name, "Transform", field, value))
}

fn write_to(
    scene: &str,
    name: &str,
    component: &str,
    field: &str,
    value: &EngineValue,
    places: usize,
) -> Option<String> {
    let lines: Vec<&str> = scene.split('\n').collect();
    let text = in_long_text(&lines);
    let is_head = |at: usize| !text[at] && lines[at].trim_start().starts_with('[');
    let head_of = |at: usize| lines[at].split('#').next().unwrap_or("").trim().to_owned();
    let end_of = |first: usize| (first..lines.len()).find(|at| is_head(*at)).unwrap_or(lines.len());
    let mut out: Vec<String> = lines.iter().map(|line| (*line).to_owned()).collect();
    let last_written = |first: usize, after: usize| {
        (first..after)
            .rev()
            .find(|at| text[*at] || !(lines[*at].trim().is_empty() || lines[*at].trim_start().starts_with('#')))
    };

    // The component as a table of its own.
    let own_head = format!("[{name}.{component}]");
    if let Some(head) = (0..lines.len()).find(|at| is_head(*at) && head_of(*at) == own_head) {
        let (first, after) = (head + 1, end_of(head + 1));
        let line_of = (first..after)
            .find(|at| !text[*at] && lines[*at].split_once('=').is_some_and(|(key, _)| key.trim() == field));
        match line_of {
            Some(at) => {
                let line = lines[at];
                let (from, to) = line_value(line)?;
                // A value that opens a text or a list of several lines is not one value's characters.
                let old = &line[from..to];
                if let (true, EngineValue::Text(new)) = (old == "\"\"\"", value) {
                    // A map's rows: the lines between the two marks are the text.
                    let close = (at + 1..after).find(|line| lines[*line].contains("\"\"\""))?;
                    if lines[close].trim() != "\"\"\"" || new.contains("\"\"\"") || new.contains('\\') {
                        return None;
                    }
                    let rows = new.strip_suffix('\n').unwrap_or(new).split('\n').map(str::to_owned);
                    out.splice(at + 1..close, rows);
                    return Some(out.join("\n"));
                }
                if old.starts_with("\"\"\"") || old.starts_with("'''") || (at + 1 < lines.len() && text[at + 1]) {
                    return None;
                }
                if (old.starts_with('[') && !old.ends_with(']')) || (old.starts_with('{') && !old.ends_with('}')) {
                    return None;
                }
                out[at] = format!("{}{}{}", &line[..from], literal_to(value, Some(old), places), &line[to..]);
            }
            None => {
                let at = last_written(first, after).map_or(first, |at| at + 1);
                out.insert(at, format!("{field} = {}", literal_to(value, None, places)));
            }
        }
        return Some(out.join("\n"));
    }

    let head = format!("[{name}]");
    let first = (0..lines.len()).find(|at| is_head(*at) && head_of(*at) == head)? + 1;
    let after = end_of(first);
    let own = |line: &str| {
        let (key, rest) = line.split_once('=')?;
        (key.trim() == component).then(|| rest.to_owned())
    };
    if let Some(at) = (first..after).find(|at| !text[*at] && own(lines[*at]).is_some()) {
        let line = lines[at];
        let open = line.find('{')?;
        let close = line.rfind('}')?;
        // Anything after the closing brace but a comment means the table goes on elsewhere.
        let tail = line[close + 1..].trim();
        if close < open || !(tail.is_empty() || tail.starts_with('#')) {
            return None;
        }
        let inside = &line[open + 1..close];
        out[at] = match value_span(inside, field) {
            Some((from, to)) => {
                let new = literal_to(value, Some(&inside[from..to]), places);
                format!("{}{}{}{}", &line[..=open], &inside[..from], new, &line[open + 1 + to..])
            }
            None if inside.trim().is_empty() => {
                format!("{}{{ {field} = {} }}{}", &line[..open], literal_to(value, None, places), &line[close + 1..])
            }
            None => {
                format!(
                    "{}, {field} = {} }}{}",
                    line[..close].trim_end(),
                    literal_to(value, None, places),
                    &line[close + 1..]
                )
            }
        };
    } else {
        // The thing does not write this component yet: a line of its own, after its last one.
        let at = last_written(first, after).map_or(first, |at| at + 1);
        out.insert(at, format!("{component} = {{ {field} = {} }}", literal_to(value, None, places)));
    }
    Some(out.join("\n"))
}

/// The lines of the thing named `name`: its table `[name]` and every table of its own
/// under it (`[name.Rect]`), wherever they stand. `None` when the scene writes no such thing.
fn thing_lines(lines: &[&str], name: &str) -> Option<Vec<(usize, usize)>> {
    let text = in_long_text(lines);
    let is_head = |at: usize| !text[at] && lines[at].trim_start().starts_with('[');
    let head_of = |at: usize| lines[at].split('#').next().unwrap_or("").trim().to_owned();
    let own = format!("[{name}]");
    let under = format!("[{name}.");
    let mut spans = Vec::new();
    let mut at = 0;
    while at < lines.len() {
        if is_head(at) && (head_of(at) == own || head_of(at).starts_with(&under)) {
            let end = (at + 1..lines.len()).find(|next| is_head(*next)).unwrap_or(lines.len());
            // What is written for the thing ends at its last line: the blank lines and the
            // comment after it belong to whatever comes next.
            let last = (at..end)
                .rev()
                .find(|line| {
                    text[*line] || !(lines[*line].trim().is_empty() || lines[*line].trim_start().starts_with('#'))
                })
                .unwrap_or(at);
            spans.push((at, last + 1));
            at = end;
        } else {
            at += 1;
        }
    }
    spans.iter().any(|(first, _)| head_of(*first) == own).then_some(spans)
}

/// Whether `scene` writes a thing named `name`.
pub fn has_thing(scene: &str, name: &str) -> bool {
    thing_lines(&scene.split('\n').collect::<Vec<_>>(), name).is_some()
}

/// `scene` without the thing named `name`: its tables go, with the comment written directly
/// above its first one and one of the blank lines around it. `None` when it has no table.
pub fn remove_thing(scene: &str, name: &str) -> Option<String> {
    let lines: Vec<&str> = scene.split('\n').collect();
    let spans = thing_lines(&lines, name)?;
    let mut gone = vec![false; lines.len()];
    for (first, after) in spans {
        let mut from = first;
        // The comment directly above is about this thing.
        while from > 0 && lines[from - 1].trim_start().starts_with('#') {
            from -= 1;
        }
        // A file's opening comment is the file's, not the first thing's.
        if from == 0 {
            from = first;
        }
        for line in gone.iter_mut().take(after).skip(from) {
            *line = true;
        }
        // One blank line goes with it, so no gap is left where it was.
        if after < lines.len() && lines[after].trim().is_empty() {
            gone[after] = true;
        } else if from > 0 && lines[from - 1].trim().is_empty() {
            gone[from - 1] = true;
        }
    }
    let kept: Vec<&str> = lines.iter().zip(&gone).filter(|(_, gone)| !**gone).map(|(line, _)| *line).collect();
    Some(kept.join("\n"))
}

/// A name for a copy of `name` that `scene` does not use: `paddle_0` gives `paddle_1`
/// (the next number free), `ball` gives `ball_2`.
pub fn copy_name(scene: &str, name: &str) -> String {
    let (stem, from) = match name.rsplit_once('_') {
        Some((stem, number)) if !stem.is_empty() && number.parse::<u32>().is_ok() => {
            (stem, number.parse::<u32>().unwrap_or(0) + 1)
        }
        _ => (name, 2),
    };
    (from..).map(|n| format!("{stem}_{n}")).find(|candidate| !has_thing(scene, candidate)).unwrap_or_default()
}

/// A name for a new thing of `scene`: `stem` made a name a scene can write (small letters,
/// digits and `_`; "thing" when nothing is left), itself when no thing has it, else the first
/// of `stem_2`, `stem_3`… that is free.
pub fn free_name(scene: &str, stem: &str) -> String {
    let mut name: String = stem
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '_' })
        .collect::<String>()
        .trim_matches('_')
        .to_owned();
    if name.is_empty() || name.starts_with(|c: char| c.is_ascii_digit()) {
        name = format!("thing{}", if name.is_empty() { String::new() } else { format!("_{name}") });
    }
    if has_thing(scene, &name) { copy_name(scene, &name) } else { name }
}

/// `scene` with a new thing `name` written at its end, after a blank line: its table, and a
/// line a part, `Part = { field = value, … }` (`Part = {}` with nothing set). `None` when the
/// name is empty or a thing has it.
pub fn add_thing(scene: &str, name: &str, parts: &[(&str, Vec<(&str, EngineValue)>)]) -> Option<String> {
    if name.is_empty() || has_thing(scene, name) {
        return None;
    }
    let mut out = scene.trim_end_matches('\n').to_owned();
    if !out.is_empty() {
        out.push_str("\n\n");
    }
    out.push_str(&format!("[{name}]\n"));
    for (part, fields) in parts {
        let inside: Vec<String> =
            fields.iter().map(|(field, value)| format!("{field} = {}", literal(value, None))).collect();
        if inside.is_empty() {
            out.push_str(&format!("{part} = {{}}\n"));
        } else {
            out.push_str(&format!("{part} = {{ {} }}\n", inside.join(", ")));
        }
    }
    Some(out)
}

/// `scene` with a copy of the thing named `name` written after it as `copy`, every line as
/// the original has it. `None` when the thing has no table or `copy` is taken.
pub fn duplicate_thing(scene: &str, name: &str, copy: &str) -> Option<String> {
    let lines: Vec<&str> = scene.split('\n').collect();
    if copy.is_empty() || has_thing(scene, copy) {
        return None;
    }
    let spans = thing_lines(&lines, name)?;
    let mut block: Vec<String> = Vec::new();
    for (first, after) in &spans {
        if !block.is_empty() {
            block.push(String::new());
        }
        let head = lines[*first];
        let open = head.find('[')?;
        block.push(format!("{}[{copy}{}", &head[..open], &head[open + 1 + name.len()..]));
        block.extend(lines[first + 1..*after].iter().map(|line| (*line).to_owned()));
    }
    let after = spans.last()?.1;
    let mut out: Vec<String> = lines[..after].iter().map(|line| (*line).to_owned()).collect();
    out.push(String::new());
    out.extend(block);
    out.extend(lines[after..].iter().map(|line| (*line).to_owned()));
    Some(out.join("\n"))
}

/// Where the thing named `name` writes its part `component`: one line of its table
/// (`Rect = { ... }`), or a table of the part's own (`[name.Rect]`) to its last written line.
/// `None` when it writes none, or one this does not know how to take out whole: a value
/// that runs over several lines, or more after its closing brace than a comment.
fn part_lines(lines: &[&str], name: &str, component: &str) -> Option<(usize, usize)> {
    let text = in_long_text(lines);
    let is_head = |at: usize| !text[at] && lines[at].trim_start().starts_with('[');
    let head_of = |at: usize| lines[at].split('#').next().unwrap_or("").trim().to_owned();
    let end_of = |first: usize| (first..lines.len()).find(|at| is_head(*at)).unwrap_or(lines.len());
    let own = format!("[{name}.{component}]");
    if let Some(head) = (0..lines.len()).find(|at| is_head(*at) && head_of(*at) == own) {
        let last = (head..end_of(head + 1))
            .rev()
            .find(|at| text[*at] || !(lines[*at].trim().is_empty() || lines[*at].trim_start().starts_with('#')))
            .unwrap_or(head);
        return Some((head, last + 1));
    }
    let head = format!("[{name}]");
    let first = (0..lines.len()).find(|at| is_head(*at) && head_of(*at) == head)? + 1;
    let at = (first..end_of(first))
        .find(|at| !text[*at] && lines[*at].split_once('=').is_some_and(|(key, _)| key.trim() == component))?;
    let line = lines[at];
    let (open, close) = (line.find('{')?, line.rfind('}')?);
    let tail = line[close + 1..].trim();
    (open < close && (tail.is_empty() || tail.starts_with('#')) && !text.get(at + 1).is_some_and(|inside| *inside))
        .then_some((at, at + 1))
}

/// `scene` with the part `component` written for the thing named `name` with nothing set
/// (`Opacity = {}`: every field at the engine's default), on a line of its own after the
/// thing's last. A part the thing already writes leaves the text as it is. `None` when the
/// thing has no table there.
pub fn add_part(scene: &str, name: &str, component: &str) -> Option<String> {
    let lines: Vec<&str> = scene.split('\n').collect();
    let text = in_long_text(&lines);
    let is_head = |at: usize| !text[at] && lines[at].trim_start().starts_with('[');
    let head_of = |at: usize| lines[at].split('#').next().unwrap_or("").trim().to_owned();
    let head = format!("[{name}]");
    let first = (0..lines.len()).find(|at| is_head(*at) && head_of(*at) == head)? + 1;
    let after = (first..lines.len()).find(|at| is_head(*at)).unwrap_or(lines.len());
    let own = format!("[{name}.{component}]");
    let written = (0..lines.len()).any(|at| is_head(at) && head_of(at) == own)
        || (first..after)
            .any(|at| !text[at] && lines[at].split_once('=').is_some_and(|(key, _)| key.trim() == component));
    if written {
        return Some(scene.to_owned());
    }
    let at = (first..after)
        .rev()
        .find(|at| text[*at] || !(lines[*at].trim().is_empty() || lines[*at].trim_start().starts_with('#')))
        .map_or(first, |at| at + 1);
    let mut out: Vec<String> = lines.iter().map(|line| (*line).to_owned()).collect();
    out.insert(at, format!("{component} = {{}}"));
    Some(out.join("\n"))
}

/// `scene` without the part `component` of the thing named `name`: its line goes and
/// nothing else moves. A part written as a table of its own goes with the comment directly
/// above it and one of the blank lines around it, as a thing does. `None` when the thing
/// writes no such part there in a shape that can be taken out whole (see [`part_lines`]).
pub fn remove_part(scene: &str, name: &str, component: &str) -> Option<String> {
    let lines: Vec<&str> = scene.split('\n').collect();
    let (first, after) = part_lines(&lines, name, component)?;
    let mut gone = vec![false; lines.len()];
    let mut from = first;
    if lines[first].trim_start().starts_with('[') {
        while from > 0 && lines[from - 1].trim_start().starts_with('#') {
            from -= 1;
        }
        // A file's opening comment is the file's.
        if from == 0 {
            from = first;
        }
        if after < lines.len() && lines[after].trim().is_empty() {
            gone[after] = true;
        } else if from > 0 && lines[from - 1].trim().is_empty() {
            gone[from - 1] = true;
        }
    }
    for line in gone.iter_mut().take(after).skip(from) {
        *line = true;
    }
    let kept: Vec<&str> = lines.iter().zip(&gone).filter(|(_, gone)| !**gone).map(|(line, _)| *line).collect();
    Some(kept.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCENE: &str = "# The court.\n\n[paddle_0]\nTransform = { x = 40, y = 270 }\nRect = { w = 14, h = 90, color = 0xeceae6, layer = 2 } # white\nPaddle = { player = 0 }\n\n[ball]\nTransform = { x = 480, y = 270 }\nBall = {}\n\n[banner]\nText = { text = \"a, b = c\", size = 4 }\n";

    fn set(name: &str, component: &str, field: &str, value: EngineValue) -> Option<String> {
        write_value(SCENE, name, component, field, &value)
    }

    #[test]
    fn only_the_values_own_characters_change() {
        let got = set("paddle_0", "Rect", "h", EngineValue::Int(120)).unwrap();
        assert_eq!(got, SCENE.replace("h = 90", "h = 120"));
        // The other paddle-like table keeps its own `x`; a fraction is written short.
        let got = set("ball", "Transform", "x", EngineValue::Number(12.5)).unwrap();
        assert_eq!(got, SCENE.replace("x = 480", "x = 12.5"));
        assert_eq!(
            set("ball", "Transform", "y", EngineValue::Number(100.0)).unwrap(),
            SCENE.replace("y = 270 }\nBall", "y = 100 }\nBall")
        );
        assert!(set("ball", "Transform", "y", EngineValue::Number(0.123456)).unwrap().contains("y = 0.1235 }"));
    }

    #[test]
    fn a_colour_stays_in_hex_and_text_is_quoted() {
        let got = set("paddle_0", "Rect", "color", EngineValue::Int(0xf2364b)).unwrap();
        assert!(got.contains("color = 0xf2364b, layer = 2 } # white"));
        // A comma and an equals sign inside a text are part of the text.
        let got = set("banner", "Text", "size", EngineValue::Int(6)).unwrap();
        assert!(got.contains("Text = { text = \"a, b = c\", size = 6 }"));
        let got = set("banner", "Text", "text", EngineValue::Text("say \"hi\"".into())).unwrap();
        assert!(got.contains("Text = { text = \"say \\\"hi\\\"\", size = 4 }"));
    }

    #[test]
    fn a_field_or_a_component_not_written_yet_is_added() {
        assert!(
            set("paddle_0", "Paddle", "speed", EngineValue::Number(1.5))
                .unwrap()
                .contains("Paddle = { player = 0, speed = 1.5 }")
        );
        assert!(set("ball", "Ball", "dx", EngineValue::Int(1)).unwrap().contains("Ball = { dx = 1 }\n\n[banner]"));
        let got = set("ball", "Rect", "w", EngineValue::Int(14)).unwrap();
        assert!(got.contains("Ball = {}\nRect = { w = 14 }\n\n[banner]"));
    }

    #[test]
    fn a_thing_with_no_table_and_a_component_over_several_lines_are_left_alone() {
        assert_eq!(set("ember", "Transform", "x", EngineValue::Int(1)), None);
        let long = "[hero]\nTransform = {\n  x = 1,\n}\n";
        assert_eq!(write_value(long, "hero", "Transform", "x", &EngineValue::Int(2)), None);
    }

    const MAP: &str = "[yard]\nTransform = { x = 0, y = -1 }\n\n[yard.Tilemap]\nimage = \"art/floor.png\" # the floor\ntile = 16\nlayer = -10\nrows = \"\"\"\n[yard.Tilemap]\ntile = 99\n####\n\"\"\"\n\n[hero]\nTransform = { x = 1, y = 2 }\n";

    #[test]
    fn a_component_written_as_its_own_table_is_edited_on_its_fields_line() {
        let got = write_value(MAP, "yard", "Tilemap", "tile", &EngineValue::Int(32)).unwrap();
        // The line inside the map's rows that looks the same is content and stays.
        assert_eq!(got, MAP.replacen("tile = 16", "tile = 32", 1));
        assert!(got.contains("tile = 99"));
        let got = write_value(MAP, "yard", "Tilemap", "image", &EngineValue::Text("art/b.png".into())).unwrap();
        assert!(got.contains("image = \"art/b.png\" # the floor"));
        assert!(toml::from_str::<toml::Value>(&got).is_ok());
    }

    #[test]
    fn a_new_field_of_such_a_table_goes_after_its_last_line_not_into_the_things_own_table() {
        let got = write_value(MAP, "yard", "Tilemap", "tile_h", &EngineValue::Int(8)).unwrap();
        assert!(got.contains("####\n\"\"\"\ntile_h = 8\n\n[hero]"), "{got}");
        // The file still parses, with one Tilemap.
        let parsed: toml::Value = toml::from_str(&got).unwrap();
        assert_eq!(parsed["yard"]["Tilemap"]["tile_h"].as_integer(), Some(8));
        assert_eq!(parsed["yard"]["Tilemap"]["tile"].as_integer(), Some(16));
    }

    #[test]
    fn a_thing_is_removed_with_its_comment_and_nothing_else_moves() {
        let scene =
            "# The court.\n\n[a]\nT = { x = 1 }\n\n# The ball, red.\n[ball]\nT = { x = 2 } # here\n\n[c]\nT = {}\n";
        assert_eq!(remove_thing(scene, "ball").unwrap(), "# The court.\n\n[a]\nT = { x = 1 }\n\n[c]\nT = {}\n");
        // The first thing keeps the file's opening comment; the last leaves no gap at the end.
        assert_eq!(remove_thing("# File.\n[a]\nT = {}\n\n[b]\nT = {}\n", "a").unwrap(), "# File.\n[b]\nT = {}\n");
        assert_eq!(remove_thing(scene, "c").unwrap(), scene.replace("\n[c]\nT = {}\n", ""));
        assert_eq!(remove_thing(scene, "ember"), None);
        // A table of its own under the thing goes too; a line in a map's rows that looks like a head stays content.
        let got = remove_thing(MAP, "yard").unwrap();
        assert_eq!(got, "[hero]\nTransform = { x = 1, y = 2 }\n");
        assert!(toml::from_str::<toml::Value>(&got).is_ok());
    }

    #[test]
    fn a_copy_is_written_after_the_thing_under_a_free_name() {
        assert_eq!(copy_name(SCENE, "paddle_0"), "paddle_1");
        assert_eq!(copy_name(SCENE, "ball"), "ball_2");
        let two = duplicate_thing(SCENE, "ball", "ball_2").unwrap();
        assert!(
            two.contains("Ball = {}\n\n[ball_2]\nTransform = { x = 480, y = 270 }\nBall = {}\n\n[banner]"),
            "{two}"
        );
        assert_eq!(copy_name(&two, "ball"), "ball_3");
        // A name in use is refused; a thing with no table has nothing to copy.
        assert_eq!(duplicate_thing(SCENE, "ball", "banner"), None);
        assert_eq!(duplicate_thing(SCENE, "ember", "ember_2"), None);
        // Its own tables are copied under the new name, the map's rows as they are.
        let got = duplicate_thing(MAP, "yard", "yard_2").unwrap();
        let parsed: toml::Value = toml::from_str(&got).unwrap();
        assert_eq!(parsed["yard_2"]["Tilemap"]["tile"].as_integer(), Some(16));
        assert_eq!(parsed["yard_2"]["Tilemap"]["rows"], parsed["yard"]["Tilemap"]["rows"]);
        assert_eq!(parsed["yard_2"]["Transform"]["y"].as_integer(), Some(-1));
        // Undone by removing it: the file is as it was.
        assert_eq!(remove_thing(&two, "ball_2").unwrap(), SCENE);
    }

    #[test]
    fn a_value_of_several_lines_is_left_alone_unless_it_is_a_text_between_its_marks() {
        // A number cannot stand where a text of several lines does; a list of several lines is not replaced.
        assert_eq!(write_value(MAP, "yard", "Tilemap", "rows", &EngineValue::Int(1)), None);
        let list = MAP.replace("tile = 16", "tile = [\n1,\n2]");
        assert_eq!(write_value(&list, "yard", "Tilemap", "tile", &EngineValue::Int(8)), None);
    }

    #[test]
    fn another_component_of_a_thing_with_a_table_component_is_added_to_the_things_own_table() {
        let got = write_value(MAP, "yard", "Rect", "w", &EngineValue::Int(4)).unwrap();
        assert!(got.contains("Transform = { x = 0, y = -1 }\nRect = { w = 4 }\n\n[yard.Tilemap]"), "{got}");
        assert!(toml::from_str::<toml::Value>(&got).is_ok());
    }

    #[test]
    fn a_maps_rows_are_replaced_between_their_marks_and_nothing_else_moves() {
        let rows = EngineValue::Text("#..#\n.C..\n####\n".to_owned());
        let got = write_value(MAP, "yard", "Tilemap", "rows", &rows).unwrap();
        assert_eq!(got, MAP.replace("[yard.Tilemap]\ntile = 99\n####\n\"\"\"", "#..#\n.C..\n####\n\"\"\""));
        // Written again it is the same text, and the legend beside it is a value like any other.
        assert_eq!(write_value(&got, "yard", "Tilemap", "rows", &rows).unwrap(), got);
        let legend = write_value(&got, "yard", "Tilemap", "legend", &EngineValue::Text("#=".to_owned())).unwrap();
        assert!(legend.contains("####\n\"\"\"\nlegend = \"#=\"\n"), "{legend}");
        assert!(toml::from_str::<toml::Value>(&legend).is_ok());
        // Rows that would end the text early, or that the file would read differently, are refused.
        for bad in ["#\"\"\"#\n", "#\\#\n"] {
            assert_eq!(write_value(MAP, "yard", "Tilemap", "rows", &EngineValue::Text(bad.to_owned())), None);
        }
        // Rows written on one line, or closed on a line with more on it, are not this shape.
        let one = MAP.replace("rows = \"\"\"\n[yard.Tilemap]\ntile = 99\n####\n\"\"\"", "rows = \"####\"");
        assert_eq!(
            write_value(&one, "yard", "Tilemap", "rows", &EngineValue::Text("#".to_owned())).as_deref(),
            Some(one.replace("\"####\"", "\"#\"").as_str())
        );
    }

    #[test]
    fn a_new_thing_is_written_at_the_end_under_a_free_name() {
        assert_eq!(free_name(SCENE, "hero"), "hero");
        assert_eq!(free_name(SCENE, "ball"), "ball_2");
        assert_eq!(free_name(SCENE, "Hero Ship.png"), "hero_ship_png");
        assert_eq!(free_name(SCENE, ""), "thing");
        assert_eq!(free_name(SCENE, "8bit"), "thing_8bit");
        let parts = [
            ("Transform", vec![("x", EngineValue::Number(120.0)), ("y", EngineValue::Number(42.5))]),
            ("Sprite", vec![("image", EngineValue::Text("art/hero.png".into()))]),
            ("Opacity", vec![]),
        ];
        let got = add_thing(SCENE, "hero", &parts).unwrap();
        assert!(got.starts_with(SCENE.trim_end_matches('\n')), "{got}");
        assert!(
            got.ends_with(
                "\n\n[hero]\nTransform = { x = 120, y = 42.5 }\nSprite = { image = \"art/hero.png\" }\nOpacity = {}\n"
            ),
            "{got}"
        );
        let table = toml::from_str::<toml::Value>(&got).unwrap();
        assert_eq!(table["hero"]["Transform"]["y"].as_float(), Some(42.5));
        // A name a thing has, or none, is not written; an empty scene takes it as its first.
        assert_eq!(add_thing(SCENE, "ball", &parts), None);
        assert_eq!(add_thing(SCENE, "", &parts), None);
        assert_eq!(add_thing("", "a", &[("Transform", vec![])]).unwrap(), "[a]\nTransform = {}\n");
    }

    #[test]
    fn a_part_is_written_with_nothing_set_after_the_things_last_line() {
        let got = add_part(SCENE, "ball", "Opacity").unwrap();
        assert_eq!(got, SCENE.replace("Ball = {}\n", "Ball = {}\nOpacity = {}\n"));
        // A comment at the end of the thing's last line stays on that line.
        let got = add_part(SCENE, "paddle_0", "Shadow").unwrap();
        assert!(got.contains("Paddle = { player = 0 }\nShadow = {}\n\n[ball]"), "{got}");
        // A thing with a table of a part's own takes the line in its own table, before that one.
        let got = add_part(MAP, "yard", "Opacity").unwrap();
        assert!(got.contains("Transform = { x = 0, y = -1 }\nOpacity = {}\n\n[yard.Tilemap]"), "{got}");
        assert_eq!(
            toml::from_str::<toml::Value>(&got).unwrap()["yard"]["Opacity"].as_table().map(|t| t.len()),
            Some(0)
        );
        // A thing with nothing written yet takes it right under its head.
        assert_eq!(add_part("[a]\n\n[b]\nT = {}\n", "a", "Rect").unwrap(), "[a]\nRect = {}\n\n[b]\nT = {}\n");
        // One it already writes, either way, is left as it is; a thing with no table has no line to take.
        assert_eq!(add_part(SCENE, "ball", "Ball").unwrap(), SCENE);
        assert_eq!(add_part(MAP, "yard", "Tilemap").unwrap(), MAP);
        assert_eq!(add_part(SCENE, "ember", "Opacity"), None);
    }

    #[test]
    fn a_part_is_taken_off_as_its_one_line_and_nothing_else_moves() {
        let got = remove_part(SCENE, "paddle_0", "Rect").unwrap();
        assert_eq!(got, SCENE.replace("Rect = { w = 14, h = 90, color = 0xeceae6, layer = 2 } # white\n", ""));
        // The other thing's part of the same name stays; taking one off undoes putting it on.
        assert_eq!(
            remove_part(SCENE, "ball", "Transform").unwrap(),
            SCENE.replace("Transform = { x = 480, y = 270 }\n", "")
        );
        assert_eq!(remove_part(&add_part(SCENE, "ball", "Opacity").unwrap(), "ball", "Opacity").unwrap(), SCENE);
        // A comment above a part's line is not known to be about it: it stays.
        let noted = "[a]\n# why\nT = { x = 1 }\nR = {}\n";
        assert_eq!(remove_part(noted, "a", "T").unwrap(), "[a]\n# why\nR = {}\n");
        // A part the thing does not write, a thing with no table, and a part over several lines.
        assert_eq!(remove_part(SCENE, "ball", "Rect"), None);
        assert_eq!(remove_part(SCENE, "ember", "Rect"), None);
        assert_eq!(remove_part("[hero]\nTransform = {\n  x = 1,\n}\n", "hero", "Transform"), None);
    }

    #[test]
    fn a_part_written_as_its_own_table_is_taken_off_whole() {
        let got = remove_part(MAP, "yard", "Tilemap").unwrap();
        // The rows that look like a head and a field are content and go with it.
        assert_eq!(got, "[yard]\nTransform = { x = 0, y = -1 }\n\n[hero]\nTransform = { x = 1, y = 2 }\n");
        // The comment directly above its head is about it; the thing's own lines stay.
        let noted = "[a]\nT = {}\n\n# The floor.\n[a.Map]\ntile = 16\n\n[b]\nT = {}\n";
        assert_eq!(remove_part(noted, "a", "Map").unwrap(), "[a]\nT = {}\n\n[b]\nT = {}\n");
        assert_eq!(remove_part(MAP, "yard", "Transform").unwrap(), MAP.replace("Transform = { x = 0, y = -1 }\n", ""));
    }
}
