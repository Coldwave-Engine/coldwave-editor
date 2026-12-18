//! A 3D game's cars and joints, for the editor to draw over the picture where the camera's
//! matrix puts them: every car's wheels and every joint's two points and line, as the last
//! step left them.

use super::with;
use crate::Host;
use ide_command::command;
use ide_core::IdeResult;
use ide_engine::EnginePhysics;

/// The cars and the joints of the running 3D game, in world units. A 2D game has neither here:
/// its shapes and joints are read as they were (`engine_read`, `physics.read`).
#[command(trust = always)]
pub async fn engine_physics(host: &Host, window: &str) -> IdeResult<EnginePhysics> {
    with(host, window, |session| session.physics()).await
}

ide_command::domain!(engine_physics: engine_physics);

#[cfg(test)]
mod tests {
    use super::super::tests::{open, set_frost};
    use std::path::{Path, PathBuf};

    /// Against the real engine (`FROST_BIN`, or a `frost` where the editor looks): the car of
    /// `car-3d` comes through the editor's door typed, its wheels where the engine says and
    /// made of what the game's `Vehicle` says, and the picture carries the camera's matrix,
    /// which puts a wheel inside the picture.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_cars_wheels_the_joints_and_the_cameras_matrix_come_through_the_door_typed() {
        let found = std::env::var("FROST_BIN")
            .ok()
            .map(PathBuf::from)
            .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
        let Some(frost) = found else {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        let game = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/car-3d");
        for name in ["game.toml", "road.toml", "drive.luau", "box.glb", "wheel.glb"] {
            std::fs::copy(game.join(name), root.join(name)).unwrap();
        }
        let frost = Some(frost.to_string_lossy().into_owned());
        set_frost(&host, frost.as_deref().unwrap());
        super::super::engine_start(&host, "main", frost).await.unwrap();
        // Twenty steps in, the car has come down on its right wheels alone.
        super::super::engine_step(&host, "main", 20).await.unwrap();

        let said = super::engine_physics(&host, "main").await.unwrap();
        assert_eq!(said.step, 20);
        let [car] = &said.vehicles[..] else { panic!("one car: {:?}", said.vehicles) };
        let touching: Vec<bool> = car.wheels.iter().map(|wheel| wheel.touching).collect();
        assert_eq!(touching, [false, true, false, true], "front left, front right, back left, back right");
        assert_eq!((car.radius, car.hang, car.travel), (Some(0.3), Some(-0.2), Some(0.2)));
        // A wheel is a unit turn, under the body it hangs from.
        let wheel = &car.wheels[1];
        let long = (wheel.qx.powi(2) + wheel.qy.powi(2) + wheel.qz.powi(2) + wheel.qw.powi(2)).sqrt();
        assert!((long - 1.0).abs() < 1e-4, "{wheel:?}");
        let body = car.body.as_ref().expect("the car's body is one of the shapes");
        assert!(wheel.y < body.y && wheel.y > 0.0, "{wheel:?} under {body:?}");
        // One joint of each kind a 3D game has, each with its two points; a hinge and a slider say their line.
        let mut kinds: Vec<&str> = said.joints.iter().map(|joint| joint.kind.as_str()).collect();
        kinds.sort_unstable();
        assert_eq!(kinds, ["ball", "distance", "prismatic", "revolute", "weld"]);
        let line =
            |kind: &str| said.joints.iter().find(|joint| joint.kind == kind).map(|j| (j.axis.x, j.axis.y, j.axis.z));
        assert_eq!(line("revolute"), Some((0.0, 1.0, 0.0)));
        assert_eq!(line("prismatic"), Some((1.0, 0.0, 0.0)));
        assert_eq!(line("weld"), Some((0.0, 0.0, 0.0)));

        // The picture says the camera's matrix, and by it the wheel is in front of the camera, inside the picture.
        let frame = super::super::engine_capture(&host, "main", None).await.unwrap();
        let m = frame.view_projection.expect("a 3D game's picture carries the camera's matrix");
        assert_eq!(m.len(), 16);
        let clip = |row: usize| m[row] * wheel.x + m[4 + row] * wheel.y + m[8 + row] * wheel.z + m[12 + row];
        let (x, y, w) = (clip(0), clip(1), clip(3));
        assert!(w > 0.0, "in front of the camera: {w}");
        assert!((x / w).abs() < 1.0 && (y / w).abs() < 1.0, "inside the picture: {} {}", x / w, y / w);
        host.close_project("main");
    }

    /// A 2D game's picture carries no matrix, and it has no car: nothing is drawn by one.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_2d_game_has_no_matrix_and_no_car() {
        let found = std::env::var("FROST_BIN")
            .ok()
            .map(PathBuf::from)
            .or_else(|| ide_engine::find_frost(None, &ide_engine::ColdwavePlaces::here()).ok().map(|frost| frost.file));
        let Some(frost) = found else {
            eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
            return;
        };
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        ide_engine::create_project(&frost, "pong", &root).unwrap();
        let frost = Some(frost.to_string_lossy().into_owned());
        set_frost(&host, frost.as_deref().unwrap());
        super::super::engine_start(&host, "main", frost).await.unwrap();
        let said = super::engine_physics(&host, "main").await.unwrap();
        assert!(said.vehicles.is_empty() && said.joints.is_empty(), "{said:?}");
        assert_eq!(super::super::engine_capture(&host, "main", None).await.unwrap().view_projection, None);
        host.close_project("main");
    }
}
