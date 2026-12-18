//! Why a game is behind (rest frame 10) reads the steps of the last seconds with where each one's
//! time went (`profile.steps` over a range, with spans), and cuts each step into its scripts,
//! physics and the rest (src/features/studio/behindSteps.ts). Against the real engine when its
//! tool is at hand: what that reading takes for granted holds. Skipped otherwise.

mod common;
use common::{frost, made, started};

/// Every step of the range comes with its spans; a step's time is its "step" span; its scripts
/// and its physics run inside that span, so their time is part of it and the rest is never below
/// nothing; what runs after the step (sound, its picture) stands beside it at the top.
#[test]
fn a_range_of_steps_says_where_each_ones_time_went_inside_the_step() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let project = made(&frost, "ballast", dir.path());
    let session = started(&frost, &project).unwrap();
    session.step(120).unwrap();
    let params = serde_json::json!({ "from": 61, "to": 120, "spans": true, "worst": 0 }).to_string();
    let said: serde_json::Value = serde_json::from_str(&session.read("profile.steps", &params).unwrap()).unwrap();
    let steps = said["steps"].as_array().expect("the range's steps");
    assert_eq!(steps.len(), 60, "{said}");
    assert_eq!(steps.first().unwrap()["step"], 61);
    assert_eq!(steps.last().unwrap()["step"], 120);
    for record in steps {
        let spans = record["spans"].as_array().unwrap_or_else(|| panic!("spans kept for the last minute: {record}"));
        let ms = record["ms"].as_f64().unwrap();
        let step = spans.iter().find(|s| s["name"] == "step").unwrap_or_else(|| panic!("a step span: {record}"));
        assert!(step["parent"].is_null(), "{record}");
        assert!((step["ms"].as_f64().unwrap() - ms).abs() < 1e-6, "the step's time is its span's: {record}");
        // Under the step, through the spans' parents.
        let inside = |span: &serde_json::Value| {
            let mut at = span["parent"].as_u64();
            while let Some(i) = at {
                if spans[i as usize]["name"] == "step" {
                    return true;
                }
                at = spans[i as usize]["parent"].as_u64();
            }
            false
        };
        let scripts: Vec<_> = spans.iter().filter(|s| s["name"].as_str().unwrap().starts_with("script ")).collect();
        assert!(!scripts.is_empty(), "ballast runs scripts every step: {record}");
        assert!(scripts.iter().all(|s| inside(s)), "{record}");
        let physics: Vec<_> = spans.iter().filter(|s| s["name"] == "physics").collect();
        assert!(physics.iter().all(|s| inside(s)), "{record}");
        let counted: f64 = scripts.iter().chain(physics.iter()).map(|s| s["ms"].as_f64().unwrap()).sum();
        assert!(counted <= ms + 1e-3, "scripts and physics are part of the step: {counted} of {ms}: {record}");
        // After the step and no part of its time: at the top, beside it.
        for span in spans.iter().filter(|s| {
            let name = s["name"].as_str().unwrap();
            name.starts_with("render") || name.starts_with("gpu") || name == "sound"
        }) {
            assert!(span["parent"].is_null(), "{record}");
        }
    }
}
