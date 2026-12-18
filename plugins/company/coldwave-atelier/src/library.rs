use openidea_plugin::{Error, host};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

use crate::{DRAWING, decode, empty, invalid};

const KEY: &str = "atelier/library-v1";
const MAX_BYTES: usize = 3 << 20;
const MAX_ITEMS: usize = 1_000;
const MAX_ELEMENTS: usize = 10_000;
const MAX_REVISION: u64 = 9_007_199_254_740_991;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    schema_version: u32,
    revision: u64,
    library_items: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Put {
    expected_revision: u64,
    library_items: Vec<Value>,
}

fn ensure(condition: bool) -> Result<(), Error> {
    if condition { Ok(()) } else { Err(invalid("Invalid Atelier library data")) }
}
fn object(value: &Value) -> Result<&Map<String, Value>, Error> {
    value.as_object().ok_or_else(|| invalid("Invalid Atelier library data"))
}
fn array(value: &Value, maximum: usize) -> Result<&Vec<Value>, Error> {
    let values = value.as_array().ok_or_else(|| invalid("Invalid Atelier library data"))?;
    ensure(values.len() <= maximum)?;
    Ok(values)
}
fn token(value: &Value) -> bool {
    value.as_str().is_some_and(|text| {
        !text.is_empty() && text.encode_utf16().count() <= 256 && !text.chars().any(|c| c <= '\u{1f}' || c == '\u{7f}')
    })
}
fn text(value: &Value, maximum: usize) -> bool {
    value.as_str().is_some_and(|text| text.encode_utf16().count() <= maximum)
}
fn number(value: &Value, minimum: f64, maximum: f64) -> bool {
    value.as_f64().is_some_and(|n| n.is_finite() && n >= minimum && n <= maximum)
}
fn integer(value: &Value) -> bool {
    value.as_u64().is_some_and(|n| n <= MAX_REVISION)
}
fn choice(value: &Value, allowed: &[&str]) -> bool {
    value.as_str().is_some_and(|value| allowed.contains(&value))
}
fn point(value: &Value, minimum: f64, maximum: f64) -> bool {
    value.as_array().is_some_and(|point| point.len() == 2 && point.iter().all(|n| number(n, minimum, maximum)))
}
fn keys(value: &Map<String, Value>, allowed: &[&str]) -> Result<(), Error> {
    ensure(value.keys().all(|key| allowed.contains(&key.as_str())))
}
fn present<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    value.get(key).filter(|v| !v.is_null())
}
fn bounded(value: &Value, depth: usize, nodes: &mut usize) -> Result<(), Error> {
    *nodes += 1;
    ensure(depth <= 40 && *nodes <= 200_000)?;
    match value {
        Value::Array(values) => {
            for value in values {
                bounded(value, depth + 1, nodes)?;
            }
        }
        Value::Object(values) => {
            for value in values.values() {
                bounded(value, depth + 1, nodes)?;
            }
        }
        Value::Number(n) => ensure(n.as_f64().is_some_and(f64::is_finite))?,
        _ => {}
    }
    Ok(())
}
fn reference<'a>(value: &Value, own: &Value, elements: &'a BTreeMap<&str, &Value>) -> Result<&'a Value, Error> {
    ensure(token(value) && value != &own["id"])?;
    elements.get(value.as_str().unwrap()).copied().ok_or_else(|| invalid("Invalid Atelier library data"))
}

fn validate_element(element: &Value, elements: &BTreeMap<&str, &Value>) -> Result<(), Error> {
    let data = object(element)?;
    keys(
        data,
        &[
            "id",
            "type",
            "x",
            "y",
            "width",
            "height",
            "angle",
            "strokeColor",
            "backgroundColor",
            "fillStyle",
            "strokeWidth",
            "strokeStyle",
            "roughness",
            "opacity",
            "groupIds",
            "frameId",
            "roundness",
            "seed",
            "version",
            "versionNonce",
            "isDeleted",
            "boundElements",
            "updated",
            "link",
            "locked",
            "customData",
            "index",
            "text",
            "fontSize",
            "fontFamily",
            "textAlign",
            "verticalAlign",
            "containerId",
            "originalText",
            "autoResize",
            "lineHeight",
            "points",
            "lastCommittedPoint",
            "startBinding",
            "endBinding",
            "startArrowhead",
            "endArrowhead",
            "pressures",
            "simulatePressure",
            "elbowed",
            "fixedSegments",
            "startIsSpecial",
            "endIsSpecial",
            "name",
            "fileId",
            "src",
            "srcdoc",
            "url",
        ],
    )?;
    ensure(choice(
        &element["type"],
        &["rectangle", "ellipse", "diamond", "line", "arrow", "text", "freedraw", "frame"],
    ))?;
    ensure(token(&element["id"]) && element.get("isDeleted").is_none_or(|v| v == false))?;
    for key in ["fileId", "src", "srcdoc", "url"] {
        ensure(present(element, key).is_none())?;
    }
    for key in ["x", "y", "width", "height"] {
        ensure(number(&element[key], if key == "width" || key == "height" { 0.0 } else { -1_000_000.0 }, 1_000_000.0))?;
    }
    for key in ["seed", "version", "versionNonce", "updated"] {
        if let Some(value) = element.get(key) {
            ensure(integer(value))?;
        }
    }
    for key in ["locked", "simulatePressure", "elbowed", "autoResize"] {
        if let Some(value) = element.get(key) {
            ensure(value.is_boolean())?;
        }
    }
    for key in ["startIsSpecial", "endIsSpecial"] {
        if let Some(value) = present(element, key) {
            ensure(value.is_boolean())?;
        }
    }
    for key in ["index", "name"] {
        if let Some(value) = present(element, key) {
            ensure(text(value, 256))?;
        }
    }
    if let Some(value) = present(element, "customData") {
        object(value)?;
    }
    for key in ["angle", "strokeWidth", "roughness", "opacity", "fontSize", "lineHeight"] {
        if let Some(value) = element.get(key) {
            let minimum = match key {
                "fontSize" | "lineHeight" => f64::EPSILON,
                "angle" => -1_000_000.0,
                _ => 0.0,
            };
            let maximum = match key {
                "opacity" => 100.0,
                "angle" => 1_000_000.0,
                _ => 1_000.0,
            };
            ensure(number(value, minimum, maximum))?;
        }
    }
    for key in ["strokeColor", "backgroundColor"] {
        if let Some(value) = element.get(key) {
            ensure(value.as_str().is_some_and(|color| {
                color == "transparent"
                    || color.strip_prefix('#').is_some_and(|hex| {
                        [3, 4, 6, 8].contains(&hex.len()) && hex.bytes().all(|byte| byte.is_ascii_hexdigit())
                    })
            }))?;
        }
    }
    for (key, allowed) in [
        ("fillStyle", &["hachure", "cross-hatch", "solid", "zigzag"][..]),
        ("strokeStyle", &["solid", "dashed", "dotted"][..]),
        ("textAlign", &["left", "center", "right"][..]),
        ("verticalAlign", &["top", "middle", "bottom"][..]),
    ] {
        if let Some(value) = element.get(key) {
            ensure(choice(value, allowed))?;
        }
    }
    if let Some(value) = element.get("fontFamily") {
        ensure(value.as_u64().is_some_and(|n| [1, 2, 3, 5, 6, 7, 8].contains(&n)))?;
    }
    if element["type"] == "text" {
        ensure(text(&element["text"], 20_000))?;
    }
    if let Some(value) = element.get("originalText") {
        ensure(text(value, 20_000))?;
    }
    if let Some(value) = present(element, "link") {
        ensure(value.as_str().is_some_and(|link| {
            let lower = link.to_ascii_lowercase();
            lower.starts_with("https://") || lower.starts_with("http://")
        }))?;
    }
    if let Some(roundness) = present(element, "roundness") {
        keys(object(roundness)?, &["type", "value"])?;
        ensure(roundness["type"].as_u64().is_some_and(|n| [1, 2, 3].contains(&n)))?;
        if let Some(value) = roundness.get("value") {
            ensure(number(value, 0.0, 1_000_000.0))?;
        }
    }
    for key in ["startArrowhead", "endArrowhead"] {
        if let Some(value) = present(element, key) {
            ensure(choice(
                value,
                &[
                    "arrow",
                    "bar",
                    "dot",
                    "circle",
                    "circle_outline",
                    "triangle",
                    "triangle_outline",
                    "diamond",
                    "diamond_outline",
                    "crowfoot_one",
                    "crowfoot_many",
                    "crowfoot_one_or_many",
                ],
            ))?;
        }
    }
    if choice(&element["type"], &["line", "arrow", "freedraw"]) {
        let points = array(&element["points"], MAX_ELEMENTS)?;
        ensure(!points.is_empty() && points.iter().all(|p| point(p, -1_000_000.0, 1_000_000.0)))?;
    }
    if let Some(value) = present(element, "lastCommittedPoint") {
        ensure(point(value, -1_000_000.0, 1_000_000.0))?;
    }
    if let Some(value) = element.get("pressures") {
        ensure(array(value, MAX_ELEMENTS)?.iter().all(|n| number(n, 0.0, 1.0)))?;
    }
    if let Some(value) = element.get("groupIds") {
        ensure(array(value, MAX_ITEMS)?.iter().all(token))?;
    }
    if let Some(value) = present(element, "containerId") {
        ensure(element["type"] == "text")?;
        ensure(choice(&reference(value, element, elements)?["type"], &["rectangle", "ellipse", "diamond", "arrow"]))?;
    }
    if let Some(value) = present(element, "frameId") {
        ensure(element["type"] != "frame" && reference(value, element, elements)?["type"] == "frame")?;
    }
    if let Some(value) = present(element, "boundElements") {
        let bindings = array(value, MAX_ELEMENTS)?;
        let mut seen = BTreeSet::new();
        for binding in bindings {
            keys(object(binding)?, &["id", "type"])?;
            ensure(choice(&binding["type"], &["arrow", "text"]))?;
            let target = reference(&binding["id"], element, elements)?;
            ensure(target["type"] == binding["type"] && seen.insert(binding["id"].as_str().unwrap()))?;
        }
    }
    for key in ["startBinding", "endBinding"] {
        if let Some(binding) = present(element, key) {
            keys(object(binding)?, &["elementId", "focus", "gap", "fixedPoint"])?;
            ensure(choice(&element["type"], &["line", "arrow"]))?;
            ensure(choice(
                &reference(&binding["elementId"], element, elements)?["type"],
                &["rectangle", "ellipse", "diamond", "text", "frame"],
            ))?;
            ensure(number(&binding["focus"], -1.0, 1.0) && number(&binding["gap"], 0.0, 1_000_000.0))?;
            if let Some(value) = binding.get("fixedPoint") {
                ensure(point(value, 0.0, 1.0))?;
            }
        }
    }
    if let Some(value) = present(element, "fixedSegments") {
        let points = array(&element["points"], MAX_ELEMENTS)?;
        for segment in array(value, MAX_ELEMENTS)? {
            keys(object(segment)?, &["start", "end", "index"])?;
            ensure(
                point(&segment["start"], -1_000_000.0, 1_000_000.0)
                    && point(&segment["end"], -1_000_000.0, 1_000_000.0),
            )?;
            ensure(segment["index"].as_u64().is_some_and(|n| n < points.len() as u64))?;
        }
    }
    Ok(())
}

fn validate_items(items: &[Value]) -> Result<(), Error> {
    ensure(items.len() <= MAX_ITEMS)?;
    let mut ids = BTreeSet::new();
    let mut total = 0;
    let mut nodes = 0;
    for item in items {
        bounded(item, 0, &mut nodes)?;
        keys(object(item)?, &["id", "status", "created", "name", "elements"])?;
        ensure(token(&item["id"]) && ids.insert(item["id"].as_str().unwrap()))?;
        ensure(choice(&item["status"], &["published", "unpublished"]) && integer(&item["created"]))?;
        if let Some(name) = item.get("name") {
            ensure(text(name, 256))?;
        }
        let elements = array(&item["elements"], MAX_ELEMENTS)?;
        ensure(!elements.is_empty())?;
        total += elements.len();
        ensure(total <= MAX_ELEMENTS)?;
        let mut by_id = BTreeMap::new();
        for element in elements {
            object(element)?;
            ensure(token(&element["id"]))?;
            ensure(by_id.insert(element["id"].as_str().unwrap(), element).is_none())?;
        }
        for element in elements {
            validate_element(element, &by_id)?;
        }
    }
    Ok(())
}

fn load() -> Result<Record, Error> {
    let Some(raw) = host::storage::get(KEY)? else {
        return Ok(Record { schema_version: 1, revision: 0, library_items: vec![] });
    };
    let parse = || {
        ensure(raw.len() <= MAX_BYTES)?;
        let record: Record =
            serde_json::from_str(&raw).map_err(|_| invalid("Stored Atelier library data is invalid"))?;
        ensure(record.schema_version == 1 && record.revision > 0 && record.revision <= MAX_REVISION)?;
        validate_items(&record.library_items)?;
        Ok(record)
    };
    parse().map_err(|_: Error| invalid("Stored Atelier library data is invalid"))
}

fn put_with(
    params: &Value,
    persist: impl FnOnce(&str) -> Result<(), Error>,
    notify: impl FnOnce(&str) -> Result<(), Error>,
) -> Result<Value, Error> {
    let current = load()?;
    let input: Put = decode(params)?;
    ensure(input.expected_revision <= MAX_REVISION)?;
    if input.expected_revision != current.revision {
        return Err(Error::Stale);
    }
    validate_items(&input.library_items)?;
    let revision = current
        .revision
        .checked_add(1)
        .filter(|n| *n <= MAX_REVISION)
        .ok_or_else(|| invalid("Atelier revision limit reached"))?;
    let record = Record { schema_version: 1, revision, library_items: input.library_items };
    let raw = serde_json::to_string(&record).map_err(|_| invalid("Invalid Atelier library data"))?;
    ensure(raw.len() <= MAX_BYTES)?;
    persist(&raw)?;
    // A missed invalidation is recovered by get/CAS; the durable write already succeeded.
    let _ = notify(&json!({"event":"library.changed","revision":revision}).to_string());
    serde_json::to_value(record).map_err(|_| invalid("Invalid Atelier library data"))
}

pub fn call(method: &str, params: &Value) -> Result<Value, Error> {
    match method {
        "library.get" => {
            empty(params)?;
            serde_json::to_value(load()?).map_err(|_| invalid("Stored Atelier library data is invalid"))
        }
        "library.put" => {
            put_with(params, |raw| host::storage::set(KEY, raw), |event| host::post_view_message(DRAWING, event))
        }
        _ => Err(invalid("Unknown Atelier request")),
    }
}

#[cfg(test)]
#[path = "library_tests.rs"]
mod tests;
