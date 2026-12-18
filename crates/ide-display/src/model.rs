use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DisplayPermissions {
    pub supported: bool,
    pub capture: bool,
    pub input: bool,
}
#[derive(Clone, Copy, Debug, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum DisplayPermission {
    Capture,
    Input,
}
#[derive(Clone, Debug, PartialEq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DisplayWindow {
    pub id: u32,
    pub app: String,
    pub title: String,
    pub width: u32,
    pub height: u32,
}
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DisplaySession {
    pub id: String,
    pub window: DisplayWindow,
    pub interactive: bool,
    pub control_epoch: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub simulator: Option<DisplaySimulatorKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub target_id: Option<String>,
}
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DisplayFrame {
    pub sequence: u32,
    pub session_id: String,
    pub geometry_revision: u32,
    pub width: u32,
    pub height: u32,
    pub jpeg: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[specta(optional)]
    pub png: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Type)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DisplayInput {
    Click {
        x: f64,
        y: f64,
    },
    Scroll {
        x: f64,
        y: f64,
        #[serde(rename = "deltaX")]
        delta_x: f64,
        #[serde(rename = "deltaY")]
        delta_y: f64,
    },
    Text {
        text: String,
    },
    Key {
        key: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum DisplaySimulatorKind {
    Android,
    Ios,
}
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DisplaySimulator {
    pub id: String,
    pub name: String,
    pub kind: DisplaySimulatorKind,
    pub ready: bool,
}
#[derive(Clone, Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DisplaySimulatorDiscovery {
    pub targets: Vec<DisplaySimulator>,
    pub android_error: Option<String>,
    pub ios_error: Option<String>,
}
