//! A 3D thing's turn as a scene file writes it. The engine keeps a turn as four numbers
//! (`qx`, `qy`, `qz`, `qw` of `Transform`: a quaternion); a scene may write it in degrees
//! instead, `turn = { x = 0, y = 90, z = 0 }`: yaw about y, then pitch about x, then roll
//! about z, made the four numbers once as the scene loads. Where both are written the degrees
//! win, so a value of the four that the person set is written over the degrees made numbers.

use crate::tweak::{in_long_text, line_value, value_span};

/// The four fields of `Transform` that are one turn together.
pub(crate) const FIELDS: [&str; 4] = ["qx", "qy", "qz", "qw"];

/// The places one of the four is written to: what a 32-bit number holds.
pub(crate) const PLACES: usize = 7;

/// The four numbers of a turn given in degrees, as the engine makes them (its reference, r183:
/// yaw about y, then pitch about x, then roll about z): x, y, z, w.
pub(crate) fn quaternion(pitch: f64, yaw: f64, roll: f64) -> [f64; 4] {
    let half = |degrees: f64| (degrees.to_radians() / 2.0).sin_cos();
    let ((sx, cx), (sy, cy), (sz, cz)) = (half(pitch), half(yaw), half(roll));
    // Yaw times pitch, then that times roll.
    let (ax, ay, az, aw) = (cy * sx, sy * cx, -sy * sx, cy * cx);
    [ax * cz + ay * sz, ay * cz - ax * sz, aw * sz + az * cz, aw * cz - az * sz]
}

/// `degrees` (`{ x = 0, y = 90 }`, an angle left out being 0) as `qx = …`, `qy = …`, `qz = …`
/// and `qw = …`. `None` for anything that is not three plain numbers at most.
fn numbers(degrees: &str) -> Option<Vec<String>> {
    let inside = degrees.trim().strip_prefix('{')?.strip_suffix('}')?;
    let angle = |key: &str| match value_span(inside, key) {
        Some((from, to)) => inside[from..to].trim().replace('_', "").parse::<f64>().ok(),
        None => Some(0.0),
    };
    let turn = quaternion(angle("x")?, angle("y")?, angle("z")?);
    let written = |n: f64| {
        let text = format!("{n:.PLACES$}");
        let text = text.trim_end_matches('0').trim_end_matches('.');
        if text == "-0" { "0".to_owned() } else { text.to_owned() }
    };
    Some(FIELDS.iter().zip(turn).map(|(field, n)| format!("{field} = {}", written(n))).collect())
}

/// `scene` with the turn the thing named `name` writes in degrees written as the four numbers
/// it stands for, in its place; `scene` as it is when the thing writes none. `None` when its
/// degrees are not plain numbers on one line: then nothing can be written over them.
pub(crate) fn as_numbers(scene: &str, name: &str) -> Option<String> {
    let lines: Vec<&str> = scene.split('\n').collect();
    let text = in_long_text(&lines);
    let is_head = |at: usize| !text[at] && lines[at].trim_start().starts_with('[');
    let head_of = |at: usize| lines[at].split('#').next().unwrap_or("").trim().to_owned();
    let table = |head: String| {
        let first = (0..lines.len()).find(|at| is_head(*at) && head_of(*at) == head)? + 1;
        Some((first, (first..lines.len()).find(|at| is_head(*at)).unwrap_or(lines.len())))
    };
    let line_of = |(first, after): (usize, usize), key: &str| {
        (first..after).find(|at| !text[*at] && lines[*at].split_once('=').is_some_and(|(k, _)| k.trim() == key))
    };
    let mut out: Vec<String> = lines.iter().map(|line| (*line).to_owned()).collect();

    // The part as a table of its own: the degrees are a line of it.
    if let Some(own) = table(format!("[{name}.Transform]")) {
        let Some(at) = line_of(own, "turn") else { return Some(scene.to_owned()) };
        let (from, to) = line_value(lines[at])?;
        // A comment after the degrees stays, after the last of the four.
        let mut four = numbers(&lines[at][from..to])?;
        four[3].push_str(&lines[at][to..]);
        out.splice(at..=at, four);
        return Some(out.join("\n"));
    }
    // On one line of the thing's table: the degrees are one of its items.
    let Some(at) = table(format!("[{name}]")).and_then(|thing| line_of(thing, "Transform")) else {
        return Some(scene.to_owned());
    };
    let line = lines[at];
    let (Some(open), Some(close)) = (line.find('{'), line.rfind('}')) else { return Some(scene.to_owned()) };
    if close < open {
        return Some(scene.to_owned());
    }
    let inside = &line[open + 1..close];
    let Some((from, to)) = value_span(inside, "turn") else { return Some(scene.to_owned()) };
    let key = inside[..from].rfind("turn")?;
    let four = numbers(&inside[from..to])?.join(", ");
    out[at] = format!("{}{}{four}{}", &line[..=open], &inside[..key], &line[open + 1 + to..]);
    Some(out.join("\n"))
}

/// The degrees of a turn, as a scene writes them: a pitch from -90 to 90, a yaw and a roll
/// from -180 to 180, the other way of [`quaternion`]. Pitched straight up or down, yaw and
/// roll turn about one line: the whole is said as yaw. A turn with no length is no turn.
pub(crate) fn degrees(turn: [f64; 4]) -> [f64; 3] {
    let long = turn.iter().map(|n| n * n).sum::<f64>().sqrt();
    if long.is_nan() || long <= 0.0 || !long.is_finite() {
        return [0.0; 3];
    }
    let [x, y, z, w] = turn.map(|n| n / long);
    let down = 2.0 * (y * z - w * x);
    if down.abs() > 1.0 - 1e-9 {
        let yaw = (-2.0 * (x * z - w * y)).atan2(1.0 - 2.0 * (y * y + z * z));
        return [-down.signum() * 90.0, yaw.to_degrees(), 0.0];
    }
    [
        (-down).asin().to_degrees(),
        (2.0 * (x * z + w * y)).atan2(1.0 - 2.0 * (x * x + y * y)).to_degrees(),
        (2.0 * (x * y + w * z)).atan2(1.0 - 2.0 * (x * x + z * z)).to_degrees(),
    ]
}

/// `scene` with the degrees the thing named `name` writes its turn in (`turn = { y = 90 }`)
/// made those of `turn`, each to four places: the file keeps the form its writer chose.
/// `None` for a thing that writes no degrees, or degrees that are not plain numbers.
pub(crate) fn in_degrees(scene: &str, name: &str, turn: [f64; 4]) -> Option<String> {
    let lines: Vec<&str> = scene.split('\n').collect();
    let text = in_long_text(&lines);
    let is_head = |at: usize| !text[at] && lines[at].trim_start().starts_with('[');
    let head_of = |at: usize| lines[at].split('#').next().unwrap_or("").trim().to_owned();
    let table = |head: String| {
        let first = (0..lines.len()).find(|at| is_head(*at) && head_of(*at) == head)? + 1;
        Some((first, (first..lines.len()).find(|at| is_head(*at)).unwrap_or(lines.len())))
    };
    let line_of = |(first, after): (usize, usize), key: &str| {
        (first..after).find(|at| !text[*at] && lines[*at].split_once('=').is_some_and(|(k, _)| k.trim() == key))
    };
    // Where the degrees stand: in a line of the part's own table, or inside its one line.
    let (at, from, to) = if let Some(own) = table(format!("[{name}.Transform]")) {
        let at = line_of(own, "turn")?;
        let (from, to) = line_value(lines[at])?;
        (at, from, to)
    } else {
        let at = table(format!("[{name}]")).and_then(|thing| line_of(thing, "Transform"))?;
        let (open, close) = (lines[at].find('{')?, lines[at].rfind('}')?);
        let (from, to) = value_span(lines[at].get(open + 1..close)?, "turn")?;
        (at, open + 1 + from, open + 1 + to)
    };
    numbers(&lines[at][from..to])?;
    let written = |n: f64| {
        let text = format!("{n:.4}");
        let text = text.trim_end_matches('0').trim_end_matches('.');
        if text == "-0" { "0".to_owned() } else { text.to_owned() }
    };
    let [x, y, z] = degrees(turn).map(written);
    let mut out: Vec<String> = lines.iter().map(|line| (*line).to_owned()).collect();
    out[at] = format!("{}{{ x = {x}, y = {y}, z = {z} }}{}", &lines[at][..from], &lines[at][to..]);
    Some(out.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{EngineValue, write_value};

    // The engine's own numbers (r183) for two turns the car game writes in degrees: the car's
    // `turn = { x = 0, y = 20, z = 12 }` and the eye's `turn = { x = -18, y = 38, z = 0 }`.
    #[test]
    fn degrees_make_the_numbers_the_engine_makes_of_them() {
        let near = |got: [f64; 4], said: [f64; 4]| got.iter().zip(said).all(|(a, b)| (a - b).abs() < 1e-7);
        assert!(near(quaternion(0.0, 20.0, 12.0), [0.018151177, 0.17269692, 0.10294044, 0.97941285]));
        assert!(near(quaternion(-18.0, 38.0, 0.0), [-0.1479117, 0.32155988, 0.05093008, 0.93387765]));
        assert_eq!(quaternion(0.0, 0.0, 0.0), [0.0, 0.0, 0.0, 1.0]);
    }

    #[test]
    fn one_of_the_four_is_written_over_the_degrees_made_numbers() {
        let scene =
            "[car]\nTransform = { x = 0, y = 1.2, turn = { x = 0, y = 20, z = 12 }, sx = 1.8 } # the car\nBody = {}\n";
        let kept = write_value(scene, "car", "Transform", "qy", &EngineValue::Number(0.5)).unwrap();
        assert_eq!(
            kept,
            "[car]\nTransform = { x = 0, y = 1.2, qx = 0.0181512, qy = 0.5, qz = 0.1029404, qw = 0.9794129, sx = 1.8 } # the car\nBody = {}\n"
        );
        // Another field of the place leaves the degrees as they are written.
        let moved = write_value(scene, "car", "Transform", "x", &EngineValue::Number(2.0)).unwrap();
        assert!(moved.contains("x = 2, y = 1.2, turn = { x = 0, y = 20, z = 12 }"), "{moved}");
    }

    #[test]
    fn a_thing_with_no_degrees_takes_the_number_to_seven_places() {
        let scene = "[post]\nTransform = { x = 3 }\n";
        let kept = write_value(scene, "post", "Transform", "qw", &EngineValue::Number(0.965_925_826_3)).unwrap();
        assert_eq!(kept, "[post]\nTransform = { x = 3, qw = 0.9659258 }\n");
        // A place is written to four, as ever.
        let moved = write_value(scene, "post", "Transform", "y", &EngineValue::Number(0.123_456_7)).unwrap();
        assert_eq!(moved, "[post]\nTransform = { x = 3, y = 0.1235 }\n");
    }

    #[test]
    fn degrees_in_a_table_of_the_part_become_four_lines() {
        let scene = "[eye.Transform]\nx = 4.5\nturn = { x = -18, y = 38 } # looks down\n\n[sun]\n";
        let kept = write_value(scene, "eye", "Transform", "qx", &EngineValue::Number(0.0)).unwrap();
        assert_eq!(
            kept,
            "[eye.Transform]\nx = 4.5\nqx = 0\nqy = 0.3215599\nqz = 0.0509301\nqw = 0.9338777 # looks down\n\n[sun]\n"
        );
    }

    #[test]
    fn a_whole_turn_stays_in_the_degrees_the_scene_writes_it_in() {
        let scene =
            "[car]\nTransform = { x = 0, y = 1.2, turn = { x = 0, y = 20, z = 12 }, sx = 1.8 } # the car\nBody = {}\n";
        // Turned about the world's up to 35 degrees: each of the four that changed is kept, with the whole turn.
        let whole = quaternion(0.0, 35.0, 12.0);
        let mut kept = scene.to_owned();
        for (field, n) in FIELDS.iter().zip(whole) {
            kept = crate::write_turn_value(&kept, "car", field, &EngineValue::Number(n), whole).unwrap();
            assert_eq!(
                kept,
                "[car]\nTransform = { x = 0, y = 1.2, turn = { x = 0, y = 35, z = 12 }, sx = 1.8 } # the car\nBody = {}\n"
            );
        }
        // In a table of the part too, and what is not written (a roll) is written as 0.
        let own = "[eye.Transform]\nx = 4.5\nturn = { x = -18, y = 38 } # looks down\n";
        let kept = crate::write_turn_value(own, "eye", "qx", &EngineValue::Number(0.0), quaternion(-18.0, -40.5, 0.0));
        assert_eq!(kept.unwrap(), "[eye.Transform]\nx = 4.5\nturn = { x = -18, y = -40.5, z = 0 } # looks down\n");
        // A thing written in the four numbers stays in them.
        let four = "[post]\nTransform = { x = 3, qy = 0.5, qw = 0.8660254 }\n";
        let kept = crate::write_turn_value(four, "post", "qy", &EngineValue::Number(0.6), whole).unwrap();
        assert_eq!(kept, "[post]\nTransform = { x = 3, qy = 0.6, qw = 0.8660254 }\n");
        // Degrees that are not plain numbers are still not written over.
        let odd = "[car]\nTransform = { turn = { x = 0, y = \"north\" } }\n";
        assert_eq!(crate::write_turn_value(odd, "car", "qy", &EngineValue::Number(0.5), whole), None);
    }

    #[test]
    fn the_degrees_of_a_turn_are_the_ones_that_make_it() {
        for said in [[0.0, 20.0, 12.0], [-18.0, 38.0, 0.0], [45.0, -170.0, 100.0], [0.0, 0.0, 0.0]] {
            let got = degrees(quaternion(said[0], said[1], said[2]));
            assert!(got.iter().zip(said).all(|(a, b)| (a - b).abs() < 1e-9), "{got:?} for {said:?}");
        }
        assert_eq!(degrees([0.0; 4]), [0.0; 3]);
    }

    #[test]
    fn degrees_that_are_not_plain_numbers_are_not_written_over() {
        let scene = "[car]\nTransform = { turn = { x = 0, y = \"north\" } }\n";
        assert_eq!(write_value(scene, "car", "Transform", "qy", &EngineValue::Number(0.5)), None);
    }
}
