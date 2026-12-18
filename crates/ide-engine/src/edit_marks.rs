//! The person's edits by hand, as marks on the timeline's Edits lane (time frame 4): each at
//! the step it was made at, whether the moment on screen holds it, and what it was, as far as
//! this window made it.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

/// One edit by hand of the running game, for a moment gone back to.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineEditMark {
    /// The step the game stood at when it was made: the engine names it by this step.
    pub step: u32,
    /// The moment on screen holds it: it was made before the moment, or brought forward into it.
    /// Not held, it is one the engine named (`game.restore`'s `edits_after`).
    pub held: bool,
    /// The command that made it (`world.set`, `world.spawn`, `world.despawn`, `world.insert`,
    /// `world.remove`); none for an edit the engine named that this window did not make so.
    pub made_by: Option<String>,
    /// The thing it was made to, as it was named to the engine (its name, or its id).
    pub thing: Option<String>,
    /// The part (component) it set, put on or took off.
    pub part: Option<String>,
    pub field: Option<String>,
    /// The value set, as the engine was sent it (JSON text).
    pub value: Option<String>,
}

impl EngineEditMark {
    /// A mark for an edit made by `method` with `params` at `step`.
    pub(crate) fn made(step: u64, method: &str, params: &Value, held: bool) -> Self {
        let text = |key: &str| params[key].as_str().map(str::to_owned);
        let thing = text("entity").or_else(|| text("name"));
        let value = (method == "world.set").then(|| params["value"].to_string());
        Self {
            step: step as u32,
            held,
            made_by: Some(method.to_owned()),
            thing,
            part: text("component"),
            field: text("field"),
            value,
        }
    }

    /// A mark for an edit the engine named that this window has no record of.
    pub(crate) fn named(step: u64, held: bool) -> Self {
        Self { step: step as u32, held, made_by: None, thing: None, part: None, field: None, value: None }
    }
}

/// The marks of `made` (each edit this window made: its step, command and params) and of the
/// steps the engine `named` that none of them was made at and the moment does not hold, in the
/// order of their steps; one is not held when its step is in `not_held`. (A named step with no
/// record that the moment holds is no edit to show: bringing edits forward sends them again at
/// the keyframe's step, and the engine names those once a keyframe before it is put back.)
pub(crate) fn marks<'a>(
    made: impl IntoIterator<Item = (u64, &'a str, &'a Value)>,
    named: &[u64],
    not_held: &[u64],
) -> Vec<EngineEditMark> {
    let held = |step: u64| !not_held.contains(&step);
    let mut out: Vec<EngineEditMark> =
        made.into_iter().map(|(step, method, params)| EngineEditMark::made(step, method, params, held(step))).collect();
    for step in named {
        if !held(*step) && !out.iter().any(|m| u64::from(m.step) == *step) {
            out.push(EngineEditMark::named(*step, held(*step)));
        }
    }
    out.sort_by_key(|m| m.step);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn each_edit_is_marked_at_its_step_held_or_not_and_one_only_named_has_no_words_and_shows_only_when_not_held() {
        let set = json!({ "entity": "crate_a", "component": "Transform", "field": "x", "value": 112.0 });
        let spawn = json!({ "name": "bat", "components": {} });
        let out = marks([(90, "world.set", &set), (40, "world.spawn", &spawn)], &[30, 90, 120], &[90, 120]);
        let said: Vec<_> = out.iter().map(|m| (m.step, m.held, m.made_by.as_deref(), m.thing.as_deref())).collect();
        assert_eq!(
            said,
            [
                (40, true, Some("world.spawn"), Some("bat")),
                (90, false, Some("world.set"), Some("crate_a")),
                (120, false, None, None)
            ]
        );
        assert_eq!(out[1].value.as_deref(), Some("112.0"));
        assert_eq!((out[1].part.as_deref(), out[1].field.as_deref()), (Some("Transform"), Some("x")));
        assert_eq!(out[0].value, None);
    }
}
