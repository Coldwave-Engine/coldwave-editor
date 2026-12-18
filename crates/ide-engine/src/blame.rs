//! Why the game is as it is: who wrote a value, who made a thing, what is drawn at a pixel.
//! The engine keeps this while it is asked to (`blame.on`); each question is one command
//! of its protocol, read into the types the UI shows.

use crate::eye::EngineEye;
use crate::session::Session;
use crate::types::{
    EngineBlame, EngineBlameEntity, EngineBlamePixel, EngineBlameValue, EngineBox, EngineCaller, EngineDrawn,
    EngineHit, EnginePlaced, EngineValue, EngineWriter,
};
use ide_core::IdeResult;
use serde_json::{Value, json};

fn number(value: &Value) -> Option<u32> {
    value.as_u64().and_then(|n| u32::try_from(n).ok())
}

fn words(value: &Value) -> Option<String> {
    value.as_str().filter(|text| !text.is_empty()).map(str::to_owned)
}

fn value(value: &Value) -> Option<EngineValue> {
    (!value.is_null()).then(|| EngineValue::from_json(value))
}

fn caller(frame: &Value) -> Option<EngineCaller> {
    Some(EngineCaller {
        file: words(&frame["file"])?,
        line: number(&frame["line"])?,
        function: words(&frame["function"]),
    })
}

/// A writer as the engine says it. A thing's maker carries the step it was made in as `step`.
fn writer(said: &Value) -> EngineWriter {
    EngineWriter {
        kind: words(&said["kind"]).unwrap_or_else(|| "unknown".to_owned()),
        file: words(&said["file"]),
        line: number(&said["line"]).filter(|line| *line > 0),
        function: words(&said["function"]),
        callers: said["callers"].as_array().map(Vec::as_slice).unwrap_or_default().iter().filter_map(caller).collect(),
        system: words(&said["system"]),
        who: words(&said["who"]),
        agent: said["agent"].as_bool(),
        first: number(&said["first"]).or_else(|| number(&said["step"])),
        last: number(&said["last"]).or_else(|| number(&said["step"])),
        writes: number(&said["writes"]),
        old: value(&said["old"]),
        new: value(&said["new"]),
    }
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

impl Session {
    /// Starts or stops keeping who writes what. Starting it in a game that has only played its
    /// recording, the engine plays that again to where it is, so everything since the game's
    /// start is known (`whole`); in a game that has strayed from it, only what comes after.
    pub fn blame(&self, on: bool) -> IdeResult<EngineBlame> {
        let got = self.call("blame.on", json!({ "on": on }))?;
        let mut wind = self.wind.lock();
        wind.unwatched = got["on"] == true && got["whole"] == false;
        wind.blaming = got["on"] == true;
        drop(wind);
        Ok(EngineBlame {
            step: number(&got["step"]).unwrap_or_default(),
            on: got["on"].as_bool().unwrap_or_default(),
            since: number(&got["since"]),
            whole: got["whole"].as_bool().unwrap_or_default(),
        })
    }

    /// In the editor, who writes what is kept from the step a game starts or loads: the step
    /// costs a few hundredths of a millisecond more (0.027 on Ballast, 0.105 on a larger 2D
    /// game's first level, r151), where turning it on later costs a replay to there (987 ms at step
    /// 600, 15.9 s at 6,000 on that game). So no person's edit ever waits on a replay, and
    /// Why? knows the whole game. `frost run` and an exported game keep the engine's default, off.
    pub(crate) fn keep_blame(&self) {
        if self.has_command("blame.on") {
            let _ = self.blame(true);
        }
    }

    /// The person writes one field of a thing in the running game, by hand. Its record is
    /// theirs: who writes what is kept from before their first write (from the game's start in
    /// the editor; else turned on here, once), and the thing is named
    /// as its scene names it, the id only for a thing with no name or a name two things share,
    /// so the engine's history, the hands and the Why? card say "hero", not "e26.0".
    pub fn set(&self, entity: &str, component: &str, field: &str, value: &EngineValue) -> IdeResult<()> {
        if !self.wind.lock().blaming {
            self.keep_blame();
        }
        let named = self.only_name(entity);
        let params = json!({ "entity": named.as_deref().unwrap_or(entity), "component": component, "field": field, "value": value.to_json() });
        self.call("world.set", params).map(drop)
    }

    /// Who wrote `field` last, and up to `history` runs of writes before that.
    pub fn blame_value(&self, entity: &str, component: &str, field: &str, history: u32) -> IdeResult<EngineBlameValue> {
        let params = json!({ "entity": entity, "component": component, "field": field, "history": history });
        let got = self.call("blame.value", params)?;
        let mut runs: Vec<EngineWriter> = list(&got["history"]).iter().map(writer).collect();
        let last = writer(&got["writer"]);
        // The engine's history begins with the run that wrote last: that one is `writer`.
        if runs.first() == Some(&last) {
            runs.remove(0);
        }
        Ok(EngineBlameValue {
            step: number(&got["step"]).unwrap_or_default(),
            value: value(&got["value"]),
            since: number(&got["since"]),
            writer: last,
            history: runs,
        })
    }

    /// Who made `entity`.
    pub fn blame_entity(&self, entity: &str) -> IdeResult<EngineBlameEntity> {
        let got = self.call("blame.entity", json!({ "entity": entity }))?;
        Ok(EngineBlameEntity {
            step: number(&got["step"]).unwrap_or_default(),
            name: words(&got["name"]),
            since: number(&got["since"]),
            made: got["made"].is_object().then(|| writer(&got["made"])),
        })
    }

    /// What is drawn at a pixel of the frame (x from the left, y from the top, as the
    /// engine counts a picture's pixels).
    pub fn blame_pixel(&self, x: u32, y: u32) -> IdeResult<EngineBlamePixel> {
        let got = self.call("blame.pixel", json!({ "x": x, "y": y }))?;
        let hits = list(&got["hits"])
            .iter()
            .map(|hit| EngineHit {
                entity: words(&hit["entity"]).unwrap_or_default(),
                name: words(&hit["name"]),
                kind: words(&hit["kind"]).unwrap_or_default(),
                layer: hit["layer"].as_i64().and_then(|n| i32::try_from(n).ok()).unwrap_or_default(),
                alpha: number(&hit["alpha"]).unwrap_or(255),
                made: hit["made"].is_object().then(|| writer(&hit["made"])),
                placed: list(&hit["placed"])
                    .iter()
                    .map(|placed| EnginePlaced {
                        component: words(&placed["component"]).unwrap_or_default(),
                        field: words(&placed["field"]).unwrap_or_default(),
                        value: value(&placed["value"]),
                        writer: writer(&placed["writer"]),
                    })
                    .collect(),
            })
            .collect();
        Ok(EngineBlamePixel { step: number(&got["step"]).unwrap_or_default(), since: number(&got["since"]), hits })
    }

    /// What a press at a pixel of the frame picks (x from the left, y from the top; the frame
    /// is `width` by `height`): the things drawn there, in the order presses go through them.
    /// The one in front is first, except that whatever is drawn over the whole frame (a
    /// backdrop, a shade over a title) comes after everything else, or the small thing under
    /// the pointer could not be reached first. A thing that draws nothing there, or is wholly
    /// transparent, is not in it.
    ///
    /// `None` when this engine cannot say without a cost to the game: the caller then falls
    /// back on the boxes it knows. A press never changes the game.
    pub fn pick(&self, x: u32, y: u32, width: u32, height: u32) -> IdeResult<Option<Vec<EngineDrawn>>> {
        self.pick_from(x, y, width, height, None)
    }

    /// [`Self::pick`] in the picture of `eye` (its pixels, at its size), for this question
    /// alone; in the picture on screen when none.
    pub fn pick_from(
        &self,
        x: u32,
        y: u32,
        width: u32,
        height: u32,
        eye: Option<&EngineEye>,
    ) -> IdeResult<Option<Vec<EngineDrawn>>> {
        let Some(mut sight) = self.sight(eye)? else { return Ok(None) };
        let here = sight.at(x, y)?;
        // An engine that says how much of the frame each thing fills has said it all.
        if here.len() < 2 || here.iter().all(|hit| hit.1.is_some()) || width < GRID || height < GRID {
            return Ok(Some(ordered(here, &[])));
        }
        // One that does not is asked at a grid of points: drawn at every one, it fills the frame.
        let mut everywhere: Option<Vec<String>> = None;
        for (gx, gy) in (0..GRID).flat_map(|gx| (0..GRID).map(move |gy| (gx, gy))) {
            let at = sight.at((2 * gx + 1) * width / (2 * GRID), (2 * gy + 1) * height / (2 * GRID))?;
            let ids: Vec<String> = at.into_iter().map(|hit| hit.0.entity).collect();
            everywhere = Some(match everywhere {
                None => ids,
                Some(so_far) => so_far.into_iter().filter(|id| ids.contains(id)).collect(),
            });
        }
        Ok(Some(ordered(here, &everywhere.unwrap_or_default())))
    }

    /// Where things are drawn: every thing that draws something touching a box of the frame
    /// (x from the left, y from the top, `width` by `height`, cut at the frame's edges), the
    /// one in front first, each with the box around all it draws. A thing that draws nothing
    /// is not in it. `None` when this engine does not say where things are drawn: the caller
    /// then outlines nothing, for the engine alone knows what a picture, a line of words or a
    /// laid-out node comes to. Never changes the game.
    pub fn boxes(&self, x: u32, y: u32, width: u32, height: u32) -> IdeResult<Option<Vec<EngineBox>>> {
        self.boxes_from(x, y, width, height, None, None)
    }

    /// [`Self::boxes`] in the picture of `eye` (its pixels, at its size), for this question
    /// alone; in the picture on screen when none.
    ///
    /// `of` names the things asked about (a picked thing's outline and handles): only their
    /// boxes are answered, the same records the whole box gives of them, at a cost that is
    /// theirs and not the world's (`frame.in`'s `entities`). `None` from an engine that cannot
    /// be asked for named things alone: the caller asks for the whole box and keeps them.
    pub fn boxes_from(
        &self,
        x: u32,
        y: u32,
        width: u32,
        height: u32,
        eye: Option<&EngineEye>,
        of: Option<&[String]>,
    ) -> IdeResult<Option<Vec<EngineBox>>> {
        if !self.has_command("frame.in") {
            return Ok(None);
        }
        let mut asked = json!({ "x": x, "y": y, "w": width.max(1), "h": height.max(1) });
        if let Some(of) = of {
            if !has_param(self.protocol(), "frame.in", "entities") {
                return Ok(None);
            }
            if of.is_empty() {
                return Ok(Some(Vec::new()));
            }
            asked["entities"] = json!(of);
        }
        if has_param(self.protocol(), "frame.in", "limit") {
            asked["limit"] = json!(BOXES_MOST);
        }
        self.in_wide(&mut asked, eye);
        let got = self.call("frame.in", asked)?;
        Ok(boxes(list(&got["hits"])))
    }

    /// The one way this engine is asked what is drawn at a pixel. An engine with `frame.at`
    /// answers at no cost. One without answers only while it keeps who wrote what, so it is
    /// asked to keep it for this question and no longer; and not at all (`None`) where
    /// switching that would cost the game something.
    fn sight(&self, eye: Option<&EngineEye>) -> IdeResult<Option<Sight<'_>>> {
        let eye = eye.cloned();
        if self.has_command("frame.at") {
            return Ok(Some(Sight { session: self, method: "frame.at", turned_on: false, eye }));
        }
        match self.call("blame.pixel", json!({ "x": 0, "y": 0 })) {
            Ok(_) => Ok(Some(Sight { session: self, method: "blame.pixel", turned_on: false, eye })),
            // Switching it on drops the moments the engine keeps for going back: free only while there are none.
            Err(refused) if refused.message.contains("E0432") => {
                if self.keyframes() > 0 {
                    return Ok(None);
                }
                // Through `blame`, so what it records of the game stays true while it is on and after.
                self.blame(true)?;
                Ok(Some(Sight { session: self, method: "blame.pixel", turned_on: true, eye }))
            }
            // An engine from before blame.
            Err(refused) if refused.message.contains("E0412") => Ok(None),
            Err(other) => Err(other),
        }
    }
}

/// The engine being asked what is drawn at pixels, for one press.
struct Sight<'a> {
    session: &'a Session,
    method: &'static str,
    /// The engine was asked to keep who wrote what for this press: it is told to stop after.
    turned_on: bool,
    /// The eye the press is asked from, when it names one: else the picture on screen's.
    eye: Option<EngineEye>,
}

impl Sight<'_> {
    /// What is drawn at a pixel, front first, each with the share of the frame it fills when the engine says it.
    fn at(&mut self, x: u32, y: u32) -> IdeResult<Vec<(EngineDrawn, Option<f64>)>> {
        let mut asked = json!({ "x": x, "y": y });
        // A pick in a wider picture is asked in its view (frame.at; blame.pixel takes it too).
        self.session.in_wide(&mut asked, self.eye.as_ref());
        let got = self.session.call(self.method, asked)?;
        let mut seen: Vec<(EngineDrawn, Option<f64>)> = Vec::new();
        for hit in list(&got["hits"]) {
            // A thing drawn there by two of its parts is one thing to pick.
            if let Some(drawn) = drawn(hit)
                && !seen.iter().any(|(other, _)| other.entity == drawn.entity)
            {
                seen.push((drawn, hit["fills"].as_f64()));
            }
        }
        Ok(seen)
    }
}

impl Drop for Sight<'_> {
    fn drop(&mut self) {
        if self.turned_on {
            let _ = self.session.blame(false);
        }
    }
}

/// The most hits a box of the frame is answered with, the ones in front first: a city's whole
/// frame is 9.3 MB of them, which no outline or band needs (`frame.in`'s `limit`).
const BOXES_MOST: u32 = 2000;

/// The frame is asked at this many points each way to find what is drawn all over it.
const GRID: u32 = 4;
/// A thing whose drawing covers more than this share of the frame is a backdrop or a shade.
const FILLS: f64 = 0.9;

/// The order presses go through what is drawn at a pixel: front first, what fills the frame last.
fn ordered(here: Vec<(EngineDrawn, Option<f64>)>, everywhere: &[String]) -> Vec<EngineDrawn> {
    let fills =
        |hit: &(EngineDrawn, Option<f64>)| hit.1.map_or(everywhere.contains(&hit.0.entity), |share| share > FILLS);
    let (last, first): (Vec<_>, Vec<_>) = here.into_iter().partition(fills);
    first.into_iter().chain(last).map(|hit| hit.0).collect()
}

/// The box of each thing among the hits of a box of the frame, in their order. `None` when
/// a hit has no box: an engine from before it said one.
fn boxes(hits: &[Value]) -> Option<Vec<EngineBox>> {
    let mut seen: Vec<EngineBox> = Vec::new();
    for hit in hits {
        let Some(entity) = words(&hit["entity"]) else { continue };
        let side = |name: &str| hit["box"][name].as_f64();
        let (x, y, w, h) = (side("x")?, side("y")?, side("w")?, side("h")?);
        let fills = hit["fills"].as_f64().is_some_and(|share| share > FILLS);
        match seen.iter_mut().find(|other| other.entity == entity) {
            // A thing drawn with two of its parts (a plate and the words on it) has one box, around both.
            Some(other) => {
                let (right, low) = ((other.x + other.w).max(x + w), (other.y + other.h).max(y + h));
                (other.x, other.y) = (other.x.min(x), other.y.min(y));
                (other.w, other.h, other.fills) = (right - other.x, low - other.y, other.fills || fills);
            }
            None => seen.push(EngineBox {
                entity,
                x,
                y,
                w,
                h,
                fills,
                // The hits are in front first: a thing's first is its part in front.
                kind: words(&hit["kind"]).unwrap_or_default(),
                layer: hit["layer"].as_i64().and_then(|n| i32::try_from(n).ok()).unwrap_or_default(),
            }),
        }
    }
    Some(seen)
}

/// Whether `frost protocol`'s list of commands (one a line, its name first) has one.
pub(crate) fn listed(protocol: &str, name: &str) -> bool {
    protocol.lines().any(|line| line.split_whitespace().next() == Some(name))
}

/// Whether a command's input record lists a parameter (not a result field or description).
pub(crate) fn has_param(protocol: &str, name: &str, param: &str) -> bool {
    let Some(line) = protocol.lines().find(|line| line.split_whitespace().next() == Some(name)) else {
        return false;
    };
    let Some(rest) = line.trim_start().strip_prefix(name).and_then(|rest| rest.trim_start().strip_prefix('{')) else {
        return false;
    };
    let mut depth = 0_u32;
    let Some(end) = rest.char_indices().find_map(|(i, c)| match c {
        '{' => {
            depth += 1;
            None
        }
        '}' if depth == 0 => Some(i),
        '}' => {
            depth -= 1;
            None
        }
        _ => None,
    }) else {
        return false;
    };
    let mut nested = 0_u32;
    rest[..end]
        .split(|c| match c {
            '{' | '[' | '(' => {
                nested += 1;
                false
            }
            '}' | ']' | ')' => {
                nested = nested.saturating_sub(1);
                false
            }
            ',' => nested == 0,
            _ => false,
        })
        .any(|field| field.split_once(':').is_some_and(|(key, _)| key.trim().trim_end_matches('?') == param))
}

fn drawn(hit: &Value) -> Option<EngineDrawn> {
    let alpha = number(&hit["alpha"]).unwrap_or(255);
    (alpha > 0).then_some(())?;
    Some(EngineDrawn {
        entity: words(&hit["entity"])?,
        name: words(&hit["name"]),
        kind: words(&hit["kind"]).unwrap_or_default(),
        layer: hit["layer"].as_i64().and_then(|n| i32::try_from(n).ok()).unwrap_or_default(),
        alpha,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wholly_transparent_thing_is_not_drawn_and_one_with_no_id_is_left_out() {
        let hit =
            |alpha: u32| json!({ "entity": "e3.0", "name": "shade", "kind": "Sprite", "layer": 28, "alpha": alpha });
        assert!(drawn(&hit(0)).is_none());
        let seen = drawn(&hit(170)).unwrap();
        assert_eq!(
            (seen.entity.as_str(), seen.name.as_deref(), seen.layer, seen.alpha),
            ("e3.0", Some("shade"), 28, 170)
        );
        assert!(drawn(&json!({ "kind": "Rect", "alpha": 255 })).is_none());
    }

    #[test]
    fn what_fills_the_frame_is_pressed_last_whatever_its_layer_and_a_thing_is_listed_once() {
        let hit = |id: &str, fills: Option<f64>| {
            let said = json!({ "entity": id, "name": id, "kind": "Sprite", "layer": 0, "alpha": 255 });
            (drawn(&said).unwrap(), fills)
        };
        let ids = |order: Vec<EngineDrawn>| order.into_iter().map(|d| d.entity).collect::<Vec<_>>();
        // The engine says the share: over nine tenths of the frame goes last.
        let said =
            vec![hit("shade", Some(1.0)), hit("plate", Some(0.3)), hit("crate", Some(0.01)), hit("hold", Some(0.95))];
        assert_eq!(ids(ordered(said, &[])), ["plate", "crate", "shade", "hold"]);
        // It does not: what was found at every point of the grid goes last.
        let unsaid = vec![hit("shade", None), hit("crate", None), hit("hold", None)];
        assert_eq!(ids(ordered(unsaid, &["hold".to_owned(), "shade".to_owned()])), ["crate", "shade", "hold"]);
    }

    #[test]
    fn a_thing_has_one_box_around_all_its_parts_and_an_engine_that_gives_none_is_told_apart() {
        let hit = |id: &str, said: [f64; 4], fills: f64| {
            let [x, y, w, h] = said;
            let kind = if fills > 0.5 { "Sprite" } else { "Rect" };
            json!({ "entity": id, "kind": kind, "layer": 2, "box": { "x": x, "y": y, "w": w, "h": h }, "fills": fills })
        };
        // A button's words run past its plate: its box is around both. The backdrop fills the frame.
        let said = [
            hit("again", [360.0, 228.0, 240.0, 36.0], 0.017),
            hit("hold", [0.0, 0.0, 960.0, 540.0], 1.0),
            hit("again", [340.0, 238.0, 150.0, 30.0], 0.009),
        ];
        let got = boxes(&said).unwrap();
        let places: Vec<_> = got.iter().map(|b| (b.entity.as_str(), b.x, b.y, b.w, b.h, b.fills)).collect();
        assert_eq!(places, [("again", 340.0, 228.0, 260.0, 40.0, false), ("hold", 0.0, 0.0, 960.0, 540.0, true)]);
        // What draws each in front, and on which layer.
        let drawn: Vec<_> = got.iter().map(|b| (b.kind.as_str(), b.layer)).collect();
        assert_eq!(drawn, [("Rect", 2), ("Sprite", 2)]);
        // Nothing drawn there is an answer; a hit with no box is an engine that does not say.
        assert_eq!(boxes(&[]), Some(Vec::new()));
        assert_eq!(boxes(&[json!({ "entity": "e1.0", "kind": "Rect", "fills": 0.1 })]), None);
    }

    #[test]
    fn a_command_is_found_by_its_name_at_the_start_of_a_line_of_the_protocol() {
        let protocol = "game.info {} -> {step: integer} [read] Describes frame.at loosely.\nframe.at {x: integer, y: integer} -> {hits: [record]} [read, read-only] What is drawn at a pixel.\n";
        assert!(listed(protocol, "frame.at"));
        assert!(!listed(protocol, "frame.in"));
        assert!(!listed("frame.atlas {} -> {}", "frame.at"));
    }

    #[test]
    fn a_script_writer_keeps_its_line_its_function_and_its_callers() {
        let said = json!({
            "kind": "script", "file": "main.luau", "line": 84, "function": "push",
            "callers": [{"file": "kit.luau", "line": 12, "function": "each"}, {"file": "main.luau", "line": 140, "function": null}],
            "first": 430, "last": 444, "writes": 15, "old": 300.0, "new": 312.5
        });
        let got = writer(&said);
        assert_eq!(
            (got.kind.as_str(), got.file.as_deref(), got.line, got.function.as_deref()),
            ("script", Some("main.luau"), Some(84), Some("push"))
        );
        assert_eq!(got.callers.len(), 2);
        assert_eq!(got.callers[1], EngineCaller { file: "main.luau".into(), line: 140, function: None });
        assert_eq!((got.first, got.last, got.writes), (Some(430), Some(444), Some(15)));
        assert_eq!((got.old, got.new), (Some(EngineValue::Number(300.0)), Some(EngineValue::Number(312.5))));
    }

    #[test]
    fn a_system_a_default_and_a_maker_are_read_as_what_they_are() {
        let system = writer(
            &json!({"kind": "system", "system": "physics", "first": 3, "last": 60, "writes": 58, "old": 0.0, "new": 28.0}),
        );
        assert_eq!((system.kind.as_str(), system.system.as_deref(), system.file), ("system", Some("physics"), None));
        let nobody = writer(&json!({"kind": "default"}));
        assert_eq!((nobody.kind.as_str(), nobody.first, nobody.writes), ("default", None, None));
        // A maker says the step it made the thing in.
        let made = writer(&json!({"kind": "scene", "file": "room1.toml", "line": 63, "step": 0}));
        assert_eq!((made.file.as_deref(), made.line, made.first), (Some("room1.toml"), Some(63), Some(0)));
        assert_eq!(writer(&json!(null)).kind, "unknown");
    }

    #[test]
    fn a_client_writer_keeps_who_it_said_it_is_and_whether_an_agent() {
        // As r124's blame.value says a hand: its trust, its hand's number, its name and agent.
        let agent = writer(&json!({
            "kind": "client", "trust": "write", "hand": 2, "who": "Claude", "agent": true,
            "first": 90, "last": 91, "writes": 2, "old": 96.0, "new": 120.0
        }));
        assert_eq!((agent.kind.as_str(), agent.who.as_deref(), agent.agent), ("client", Some("Claude"), Some(true)));
        let person = writer(&json!({"kind": "client", "hand": 1, "who": "You", "agent": false, "first": 4, "last": 4}));
        assert_eq!((person.who.as_deref(), person.agent), (Some("You"), Some(false)));
        // Another kind of writer has neither.
        let script = writer(&json!({"kind": "script", "file": "main.luau", "line": 3}));
        assert_eq!((script.who, script.agent), (None, None));
    }
}

#[cfg(test)]
#[path = "blame_params_tests.rs"]
mod params_tests;
