use openidea_plugin::Error;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeSet;

use crate::{decode, invalid, valid_id};

pub const MAX_TOOL: usize = 1 << 20;
const MAX_VERSION: u64 = 9_007_199_254_740_991;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Read {
    document_id: Option<String>,
    scope: Option<Scope>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Propose {
    document_id: String,
    base: Base,
    scope: Scope,
    operations: Vec<Operation>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Apply {
    document_id: String,
    proposal_id: String,
    base: Base,
    idempotency_key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Export {
    document_id: String,
    scope: Option<Scope>,
    format: ExportFormat,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Base {
    generation: String,
    version: u64,
}
impl Base {
    fn validate(&self) -> Result<(), Error> {
        ensure(valid_id(&self.generation, 256) && self.version <= MAX_VERSION)
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Scope {
    Document,
    Selection { ids: Vec<String> },
}
impl Scope {
    fn validate(&self) -> Result<(), Error> {
        match self {
            Self::Document => Ok(()),
            Self::Selection { ids } => validate_ids(ids, 1),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum ExportFormat {
    Atelier,
    Excalidraw,
    Svg,
    Png,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Axis {
    X,
    Y,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Edge {
    Start,
    Center,
    End,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Order {
    Front,
    Back,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum ShapeType {
    Rectangle,
    Ellipse,
    Diamond,
    Text,
    Line,
    Arrow,
}
#[derive(Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Fill {
    Hachure,
    CrossHatch,
    Solid,
    Zigzag,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Stroke {
    Solid,
    Dashed,
    Dotted,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum TextAlign {
    Left,
    Center,
    Right,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Properties {
    id: Option<String>,
    #[serde(rename = "type")]
    shape_type: Option<ShapeType>,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
    angle: Option<f64>,
    stroke_color: Option<String>,
    background_color: Option<String>,
    fill_style: Option<Fill>,
    stroke_width: Option<f64>,
    stroke_style: Option<Stroke>,
    roughness: Option<f64>,
    opacity: Option<f64>,
    text: Option<String>,
    font_size: Option<f64>,
    font_family: Option<u8>,
    text_align: Option<TextAlign>,
}
impl Properties {
    fn validate(&self, create: bool) -> Result<(), Error> {
        if create {
            ensure(self.id.as_deref().is_some_and(token) && self.shape_type.is_some())?;
        } else {
            ensure(self.id.is_none() && self.shape_type.is_none())?;
        }
        let numeric = [
            self.x,
            self.y,
            self.width,
            self.height,
            self.angle,
            self.stroke_width,
            self.roughness,
            self.opacity,
            self.font_size,
        ];
        ensure(numeric.into_iter().flatten().all(|n| n.is_finite() && n.abs() <= 1_000_000.0))?;
        ensure([self.width, self.height, self.stroke_width, self.roughness].into_iter().flatten().all(|n| n >= 0.0))?;
        ensure(self.font_size.is_none_or(|n| (1.0..=1000.0).contains(&n)))?;
        ensure(self.opacity.is_none_or(|n| (0.0..=100.0).contains(&n)))?;
        ensure(self.font_family.is_none_or(|n| [1, 3, 5, 6, 7, 8].contains(&n)))?;
        ensure(self.text.as_ref().is_none_or(|s| s.encode_utf16().count() <= 20_000))?;
        ensure([&self.stroke_color, &self.background_color].into_iter().flatten().all(|s| color(s)))?;
        let _ = (&self.fill_style, &self.stroke_style, &self.text_align);
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Operation {
    Create {
        element: Box<Properties>,
    },
    Update {
        id: String,
        changes: Box<Properties>,
    },
    Delete {
        ids: Vec<String>,
    },
    Connect {
        id: String,
        from: String,
        to: String,
    },
    Group {
        ids: Vec<String>,
        #[serde(rename = "groupId")]
        group_id: String,
    },
    Align {
        ids: Vec<String>,
        axis: Axis,
        edge: Edge,
    },
    Distribute {
        ids: Vec<String>,
        axis: Axis,
    },
    Reorder {
        ids: Vec<String>,
        position: Order,
    },
}
impl Operation {
    fn validate(&self) -> Result<(), Error> {
        match self {
            Self::Create { element } => element.validate(true),
            Self::Update { id, changes } => {
                ensure(token(id))?;
                changes.validate(false)
            }
            Self::Delete { ids } => validate_ids(ids, 1),
            Self::Connect { id, from, to } => ensure(token(id) && token(from) && token(to) && from != to),
            Self::Group { ids, group_id } => {
                ensure(token(group_id))?;
                validate_ids(ids, 2)
            }
            Self::Align { ids, axis, edge } => {
                let _ = (axis, edge);
                validate_ids(ids, 2)
            }
            Self::Distribute { ids, axis } => {
                let _ = axis;
                validate_ids(ids, 3)
            }
            Self::Reorder { ids, position } => {
                let _ = position;
                validate_ids(ids, 1)
            }
        }
    }
}

fn ensure(value: bool) -> Result<(), Error> {
    if value { Ok(()) } else { Err(invalid("Invalid Atelier tool arguments")) }
}
fn token(value: &str) -> bool {
    !value.is_empty() && value.len() <= 128 && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
}
fn color(value: &str) -> bool {
    value == "transparent"
        || value
            .strip_prefix('#')
            .is_some_and(|v| [3, 4, 6, 8].contains(&v.len()) && v.bytes().all(|b| b.is_ascii_hexdigit()))
}
fn validate_ids(ids: &[String], minimum: usize) -> Result<(), Error> {
    ensure(
        (minimum..=1000).contains(&ids.len())
            && ids.iter().all(|s| token(s))
            && ids.iter().collect::<BTreeSet<_>>().len() == ids.len(),
    )
}

pub struct Request {
    pub target: Option<String>,
    pub text: String,
}

pub fn request(tool: &str, arguments: &str) -> Result<Request, Error> {
    ensure(arguments.len() <= MAX_TOOL)?;
    let mut value: Value = serde_json::from_str(arguments).map_err(|_| invalid("Invalid Atelier tool arguments"))?;
    let target = match tool {
        "scene_read" => {
            let input: Read = decode(&value)?;
            if let Some(scope) = &input.scope {
                scope.validate()?;
            }
            if input.document_id.is_none() {
                ensure(input.scope.is_none())?;
            }
            input.document_id
        }
        "scene_propose" => {
            let input: Propose = decode(&value)?;
            input.base.validate()?;
            input.scope.validate()?;
            ensure(!input.operations.is_empty() && input.operations.len() <= 100)?;
            for operation in &input.operations {
                operation.validate()?;
            }
            Some(input.document_id)
        }
        "scene_apply" => {
            let input: Apply = decode(&value)?;
            input.base.validate()?;
            ensure(token(&input.proposal_id) && token(&input.idempotency_key))?;
            Some(input.document_id)
        }
        "scene_export" => {
            let input: Export = decode(&value)?;
            if let Some(scope) = &input.scope {
                scope.validate()?;
            }
            let _ = input.format;
            Some(input.document_id)
        }
        _ => return Err(invalid("Unknown Atelier tool")),
    };
    ensure(target.as_deref().is_none_or(|value| valid_id(value, 256)))?;
    value
        .as_object_mut()
        .ok_or_else(|| invalid("Invalid Atelier tool arguments"))?
        .insert("method".into(), json!(tool));
    let text = value.to_string();
    ensure(text.len() <= MAX_TOOL)?;
    Ok(Request { target, text })
}

pub fn response(raw: String) -> Result<String, Error> {
    if raw.len() > MAX_TOOL {
        return Err(invalid("Atelier response exceeds the size limit"));
    }
    let value: Value = serde_json::from_str(&raw).map_err(|_| invalid("Invalid Atelier tool response"))?;
    if let Some(error) = value.get("error") {
        let code = error
            .get("code")
            .and_then(Value::as_str)
            .filter(|v| valid_id(v, 64))
            .ok_or_else(|| invalid("Invalid Atelier tool response"))?;
        let message = error
            .get("message")
            .and_then(Value::as_str)
            .filter(|v| v.len() <= 4096)
            .ok_or_else(|| invalid("Invalid Atelier tool response"))?;
        let detail = format!("{code}: {message}");
        return Err(match code {
            "stale" => Error::Stale,
            "cancelled" => Error::Cancelled,
            "denied" => Error::Denied(message.to_owned()),
            "not-found" => Error::NotFound(detail),
            "invalid" | "limit" => Error::Invalid(detail),
            _ => Error::Failed(detail),
        });
    }
    let result = value.get("result").unwrap_or(&value);
    if !result.is_object() && !result.is_array() {
        return Err(invalid("Invalid Atelier tool response"));
    }
    Ok(result.to_string())
}
