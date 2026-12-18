//! What a 3D game's physics says that the editor draws over the picture with the camera's
//! matrix (`physics.read`, in world units, as the last step left it): every car's four wheels,
//! and every joint's two points and line. A car's wheels come with what the editor needs to
//! draw them and nothing more, each the engine's own number: the wheel's radius and its
//! spring's two ends (`Vehicle.wheel`, `hang` and `travel`, asked in one `world.query`), and
//! where the car's body is and how it is turned (its shape in the same answer). A 2D game
//! answers no car, and its joints, which have no depth, are left to the 2D drawing.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use specta::Type;

use crate::session::Session;
use ide_core::IdeResult;

/// A point of a 3D world, in its units: x right, y up, z towards the viewer.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePoint {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// Where something is in a 3D world and how it is turned: a point and a quaternion.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePose {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub qx: f64,
    pub qy: f64,
    pub qz: f64,
    pub qw: f64,
}

/// One wheel of a car: its middle, its turn (its axle is its own x) and whether it is on
/// something.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineWheel {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub qx: f64,
    pub qy: f64,
    pub qz: f64,
    pub qw: f64,
    pub touching: bool,
}

/// One car: its wheels, front left, front right, back left, back right.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineVehicle {
    pub entity: String,
    pub wheels: Vec<EngineWheel>,
    /// The car's body, which its springs hang from; none when the engine lists no shape of it.
    pub body: Option<EnginePose>,
    /// A wheel's radius (`Vehicle.wheel`); none when the engine did not say.
    pub radius: Option<f64>,
    /// A wheel's middle with its spring in, as a height in the body's own frame (`Vehicle.hang`).
    pub hang: Option<f64>,
    /// How far a wheel hangs below that with its spring out (`Vehicle.travel`).
    pub travel: Option<f64>,
}

/// One joint of a 3D game: where it holds what it joins (`a`) and its own thing (`b`), and
/// the line a hinge turns about or a slider moves along (all 0 for a kind that has none).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EngineJoint {
    pub entity: String,
    pub kind: String,
    pub a: EnginePoint,
    pub b: EnginePoint,
    pub axis: EnginePoint,
}

/// The cars and the joints of a 3D game, as the step `step` left them.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct EnginePhysics {
    pub step: u32,
    pub vehicles: Vec<EngineVehicle>,
    pub joints: Vec<EngineJoint>,
}

fn point(said: &Value) -> Option<EnginePoint> {
    let at = |i: usize| said.get(i).and_then(Value::as_f64);
    // Two numbers are a 2D game's point: not one of these.
    Some(EnginePoint { x: at(0)?, y: at(1)?, z: at(2)? })
}

fn wheel(said: &Value) -> Option<EngineWheel> {
    let n = |name: &str| said[name].as_f64();
    Some(EngineWheel {
        x: n("x")?,
        y: n("y")?,
        z: n("z")?,
        qx: n("qx")?,
        qy: n("qy")?,
        qz: n("qz")?,
        qw: n("qw")?,
        touching: said["touching"].as_bool()?,
    })
}

/// The body of `entity` among the shapes of `physics.read`: where its first shape is, and its turn.
fn body(shapes: &Value, entity: &str) -> Option<EnginePose> {
    let shape = shapes.as_array()?.iter().find(|shape| shape["entity"] == entity)?;
    let (at, turn) = (point(&shape["at"])?, &shape["turn"]);
    let q = |i: usize| turn.get(i).and_then(Value::as_f64);
    Some(EnginePose { x: at.x, y: at.y, z: at.z, qx: q(0)?, qy: q(1)?, qz: q(2)?, qw: q(3)? })
}

/// `physics.read`'s answer and, of every thing with a `Vehicle`, the fields its wheels are
/// drawn with (`world.query`), as the cars and joints of a 3D game. What does not read as one
/// is left out.
pub(crate) fn physics_of(read: &Value, parts: &Value) -> EnginePhysics {
    let list = |said: &Value| said.as_array().cloned().unwrap_or_default();
    let vehicles = list(&read["vehicles"])
        .iter()
        .filter_map(|car| {
            let entity = car["entity"].as_str()?;
            let made = list(&parts["entities"]).into_iter().find(|thing| thing["id"] == entity);
            let field = |name: &str| made.as_ref().and_then(|thing| thing["components"]["Vehicle"][name].as_f64());
            Some(EngineVehicle {
                entity: entity.to_owned(),
                wheels: list(&car["wheels"]).iter().filter_map(wheel).collect(),
                body: body(&read["shapes"], entity),
                radius: field("wheel"),
                hang: field("hang"),
                travel: field("travel"),
            })
        })
        .collect();
    let joints = list(&read["joints"])
        .iter()
        .filter_map(|joint| {
            Some(EngineJoint {
                entity: joint["entity"].as_str()?.to_owned(),
                kind: joint["kind"].as_str().unwrap_or_default().to_owned(),
                a: point(&joint["a"])?,
                b: point(&joint["b"])?,
                axis: point(&joint["axis"]).unwrap_or(EnginePoint { x: 0.0, y: 0.0, z: 0.0 }),
            })
        })
        .collect();
    EnginePhysics { step: read["step"].as_u64().unwrap_or_default() as u32, vehicles, joints }
}

impl Session {
    /// The cars and the joints of a 3D game as the last step left them. The fields a wheel is
    /// drawn with are asked only when there is a car.
    pub fn physics(&self) -> IdeResult<EnginePhysics> {
        let read = self.call("physics.read", json!({}))?;
        let cars = read["vehicles"].as_array().is_some_and(|cars| !cars.is_empty());
        let parts = if cars {
            let fields = ["Vehicle.wheel", "Vehicle.hang", "Vehicle.travel"];
            self.call("world.query", json!({ "with": ["Vehicle"], "fields": fields })).unwrap_or(Value::Null)
        } else {
            Value::Null
        };
        Ok(physics_of(&read, &parts))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // r183's own answers for `tests/fixtures/car-3d` at step 20, as it wrote them, shortened to
    // one wheel of each kind and one joint; and a 2D game's joint beside them.
    fn read() -> Value {
        let said = r#"{
            "step": 20, "paused": false, "contacts": [],
            "shapes": [{ "at": [0.01691563054919243, 0.6658797264099121, -0.00615678820759058], "body": "dynamic",
                "entity": "e1.0", "sensor": false, "shape": "box", "size": [1.7999999523162842, 0.6000000238418579, 4.0],
                "turn": [0.014885927550494671, 0.173008993268013, 0.0844222828745842, 0.9811825752258301] }],
            "joints": [
                { "a": [3.0, 2.0, -2.0], "axis": [0.0, 1.0, 0.0], "b": [3.0, 1.9999994039535522, -2.0],
                  "entity": "e2.0", "kind": "revolute" },
                { "a": [300.0, 300.0], "b": [300.0, 200.0], "entity": "e9.0", "kind": "distance" }
            ],
            "vehicles": [{ "entity": "e1.0", "wheels": [
                { "qw": 0.9811825752258301, "qx": 0.014885926619172096, "qy": 0.1730089783668518,
                  "qz": 0.0844222754240036, "touching": false,
                  "x": 1.2493528127670288, "y": 0.40841323137283325, "z": 0.8754948973655701 },
                { "qw": 0.9811825752258301, "qx": 0.014885926619172096, "qy": 0.1730089783668518,
                  "qz": 0.0844222754240036, "touching": true,
                  "x": -0.2532821297645569, "y": 0.265386700630188, "z": 1.4224094152450562 }
            ] }]
        }"#;
        serde_json::from_str(said).unwrap()
    }

    #[test]
    fn a_car_has_its_wheels_its_body_and_what_its_wheels_are_made_of() {
        let parts = json!({ "step": 20, "total": 1, "entities": [{ "id": "e1.0", "name": "car",
            "components": { "Vehicle": { "hang": -0.2, "travel": 0.2, "wheel": 0.3 } } }] });
        let said = physics_of(&read(), &parts);
        assert_eq!(said.step, 20);
        let car = &said.vehicles[0];
        assert_eq!((car.entity.as_str(), car.wheels.len()), ("e1.0", 2));
        assert_eq!((car.wheels[0].touching, car.wheels[1].touching), (false, true));
        assert!((car.wheels[1].y - 0.265386700630188).abs() < 1e-12);
        assert_eq!((car.radius, car.hang, car.travel), (Some(0.3), Some(-0.2), Some(0.2)));
        let body = car.body.as_ref().expect("the car's shape is its body");
        assert!((body.y - 0.6658797264099121).abs() < 1e-12 && (body.qw - 0.9811825752258301).abs() < 1e-12);
    }

    #[test]
    fn a_joint_with_depth_is_listed_and_a_2d_one_is_left_to_the_2d_drawing() {
        let said = physics_of(&read(), &Value::Null);
        assert_eq!(said.joints.len(), 1);
        assert_eq!((said.joints[0].kind.as_str(), said.joints[0].axis.y), ("revolute", 1.0));
        // With no answer about the car's parts its wheels are still where the engine says.
        assert_eq!((said.vehicles[0].radius, said.vehicles[0].wheels.len()), (None, 2));
    }
}
