//! A part's field as the engine describes it (`world.components`): its type, what it
//! declares by default, the reach the game means a number to keep, and the names the game
//! gives a whole number's values. Those names are the game's drawing layers (`[layers]` in the
//! project file, an engine after r414): `game.info` lists them as
//! `layers`, and the `layer` of each part that draws lists them as `names`. A layer stays its
//! number: that is what is read (`world.get`) and what is written (`world.set`); a name is a
//! way to say it, for the Inspector to offer the layer as a choice of names.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use specta::Type;

use crate::{EngineField, EngineRange, EngineValue};

/// A name the game gives a whole number: a drawing layer's, as `[layers]` writes it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineLayer {
    pub name: String,
    pub number: i32,
}

/// The engine's `[{name, number}]`, in its order (lowest number first); none for anything
/// else, and from an engine that says no names. A record without a name or a whole number
/// that fits is left out, never guessed.
pub(crate) fn names_of(listed: &Value) -> Vec<EngineLayer> {
    let one = |named: &Value| {
        let name = named["name"].as_str().filter(|name| !name.is_empty())?.to_owned();
        let number = named["number"].as_i64().and_then(|number| i32::try_from(number).ok())?;
        Some(EngineLayer { name, number })
    };
    listed.as_array().into_iter().flatten().filter_map(one).collect()
}

/// One field of `world.components`.
pub(crate) fn field_of(field: &Value) -> EngineField {
    EngineField {
        name: field["name"].as_str().unwrap_or_default().to_owned(),
        ty: field["type"].as_str().unwrap_or_default().to_owned(),
        default: EngineValue::from_json(&field["default"]),
        role: field["role"].as_str().map(str::to_owned),
        range: range_of(&field["range"]),
        names: names_of(&field["names"]),
    }
}

/// A field's `{min, max, step}`; nothing unless both ends are numbers in order.
fn range_of(range: &Value) -> Option<EngineRange> {
    let (min, max) = (range["min"].as_f64()?, range["max"].as_f64()?);
    (min < max).then(|| EngineRange { min, max, step: range["step"].as_f64().filter(|step| *step > 0.0) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The records as r417 answers them (the engine's `tests/layers.rs`), and as r414 does.
    #[test]
    fn a_fields_names_are_read_from_an_engine_that_says_them_and_are_none_from_one_that_does_not() {
        let layer = json!({
            "name": "layer", "type": "i32", "default": 0, "role": null, "range": null, "words": null,
            "names": [{"name": "backdrop", "number": -1}, {"name": "tiles", "number": 1}, {"name": "actors", "number": 3}],
        });
        let field = field_of(&layer);
        assert_eq!((field.name.as_str(), field.ty.as_str()), ("layer", "i32"));
        let said: Vec<_> = field.names.iter().map(|named| (named.name.as_str(), named.number)).collect();
        assert_eq!(said, [("backdrop", -1), ("tiles", 1), ("actors", 3)]);
        // Any other field of r417, and a game that names no layer: an empty list.
        assert!(field_of(&json!({"name": "w", "type": "f32", "default": 0.0, "names": []})).names.is_empty());
        // r414 says no `names` at all.
        let older = field_of(&json!({"name": "layer", "type": "i32", "default": 0, "role": null, "range": null}));
        assert!(older.names.is_empty());
        assert_eq!(older.default, EngineValue::Int(0));
        // Nothing is made up of a record that is not a name and a whole number.
        let odd = json!([{"name": "", "number": 1}, {"name": "far", "number": 3_000_000_000_i64}, {"name": "hud", "number": 9}]);
        assert_eq!(names_of(&odd), [EngineLayer { name: "hud".into(), number: 9 }]);
        assert!(names_of(&json!(null)).is_empty());
    }

    #[test]
    fn a_reach_is_two_numbers_in_order() {
        assert_eq!(
            range_of(&json!({"min": 0, "max": 1, "step": null})).map(|r| (r.min, r.max, r.step)),
            Some((0.0, 1.0, None))
        );
        assert!(range_of(&json!({"min": 1, "max": 1})).is_none());
        assert!(range_of(&json!(null)).is_none());
    }
}
