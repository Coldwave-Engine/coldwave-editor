use ide_core::{IdeResult, RunId};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::{future::Future, pin::Pin, sync::Arc};

pub type EngineFuture<T> = Pin<Box<dyn Future<Output = IdeResult<T>> + Send + 'static>>;

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserCapabilities {
    pub available: bool,
    pub engine: String,
    pub platform: String,
    pub local_only: bool,
    pub capture: bool,
    pub inspect: bool,
    pub annotation: bool,
    pub persistent_profiles: bool,
    pub reason: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserHandle {
    pub target_id: String,
    pub project_session_id: String,
    pub generation: u32,
    pub control_epoch: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBounds {
    pub x: f64,
    pub y: f64,
    pub width: u32,
    pub height: u32,
    pub visible: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum BrowserNavigation {
    Url { url: String },
    Back,
    Forward,
    Reload,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum BrowserTargetState {
    Opening,
    Loading,
    Ready,
    Failed,
    Closed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum BrowserControl {
    Human,
    Agent,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum BrowserProfileMode {
    Workspace,
    Private,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserHistoryEntry {
    pub id: String,
    pub url: String,
    pub title: String,
    pub visited_at: u64,
    pub visit_count: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserClearResult {
    pub profile_id: String,
    pub closed_target_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTarget {
    pub handle: BrowserHandle,
    pub owner_window: String,
    pub url: String,
    pub title: String,
    pub state: BrowserTargetState,
    pub engine: String,
    pub profile_id: String,
    pub profile_mode: BrowserProfileMode,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub control: BrowserControl,
    pub bounds: BrowserBounds,
    pub zoom: f64,
    pub error: Option<String>,
    pub preview: Option<BrowserPreview>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserViewport {
    pub width: u32,
    pub height: u32,
    pub device_scale_factor: f64,
    pub scroll_x: f64,
    pub scroll_y: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserNode {
    pub element_ref: String,
    pub tag: String,
    pub role: String,
    pub name: String,
    pub text: String,
    pub bounds: Option<BrowserRect>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserConsoleEntry {
    pub level: String,
    pub text: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSnapshot {
    pub handle: BrowserHandle,
    pub snapshot_id: String,
    pub frame_id: String,
    pub url: String,
    pub title: String,
    pub viewport: BrowserViewport,
    pub nodes: Vec<BrowserNode>,
    pub console: Vec<BrowserConsoleEntry>,
    pub truncated: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserArtifact {
    pub artifact_id: String,
    pub handle: BrowserHandle,
    pub snapshot_id: String,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
    pub byte_length: u32,
    pub digest: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserAnnotation {
    pub annotation_id: String,
    pub handle: BrowserHandle,
    pub snapshot_id: String,
    pub element_ref: String,
    pub note: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum BrowserOwnership {
    Attached,
    OwnedRun,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum BrowserPreviewState {
    Starting,
    Ready,
    Failed,
    Stopped,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BrowserPreview {
    pub ownership: BrowserOwnership,
    pub run_config_id: Option<String>,
    pub run_id: Option<RunId>,
    pub state: BrowserPreviewState,
}

pub struct EngineOpen {
    pub target_id: String,
    pub owner_window: String,
    pub url: String,
    pub bounds: BrowserBounds,
    pub profile_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineInspection {
    pub url: String,
    pub title: String,
    pub viewport: BrowserViewport,
    pub nodes: Vec<BrowserNode>,
    pub console: Vec<BrowserConsoleEntry>,
}

pub struct EngineCapture {
    pub png: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

pub trait BrowserEvents: Send + Sync {
    fn navigation_started(&self, target_id: &str, url: &str) -> IdeResult<u32>;
    fn navigation_finished(
        &self,
        target_id: &str,
        generation: u32,
        url: String,
        title: String,
        can_go_back: bool,
        can_go_forward: bool,
    );
    fn failed(&self, target_id: &str, generation: u32, message: String);
    fn human_input(&self, target_id: &str);
}

pub trait BrowserEngine: Send + Sync {
    fn capabilities(&self) -> BrowserCapabilities;
    fn open(&self, request: EngineOpen, events: Arc<dyn BrowserEvents>) -> EngineFuture<()>;
    fn navigate(&self, target_id: String, navigation: BrowserNavigation) -> EngineFuture<()>;
    fn set_bounds(&self, target_id: String, bounds: BrowserBounds) -> EngineFuture<()>;
    fn focus(&self, target_id: String) -> EngineFuture<()>;
    fn set_zoom(&self, target_id: String, scale: f64) -> EngineFuture<()>;
    fn inspect(&self, target_id: String) -> EngineFuture<EngineInspection>;
    fn capture(&self, target_id: String) -> EngineFuture<EngineCapture>;
    fn annotate(&self, target_id: String, element_ref: String) -> EngineFuture<()>;
    fn interact(
        &self,
        _target: String,
        _element: String,
        _action: BrowserInteraction,
        _guard: EngineInteractionGuard,
    ) -> EngineFuture<()> {
        Box::pin(async { Err(ide_core::IdeError::unavailable("Browser DOM actions are unavailable on this engine")) })
    }
    fn close(&self, target_id: &str);
    fn close_profile(&self, _profile_id: String) -> EngineFuture<()> {
        Box::pin(async { Err(ide_core::IdeError::unavailable("browser profile cleanup is unavailable")) })
    }
    fn clear_data(&self, _profile_id: String) -> EngineFuture<()> {
        Box::pin(async { Err(ide_core::IdeError::unavailable("browser profile cleanup is unavailable")) })
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum BrowserInteraction {
    Click,
    Type { text: String },
}

impl BrowserInteraction {
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Click => "click",
            Self::Type { .. } => "type",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserInteractionReceipt {
    pub handle: BrowserHandle,
    pub interaction_id: String,
    pub action: String,
    pub dispatched: bool,
    pub requires_snapshot: bool,
}

/// Called at every asynchronous boundary and again on the native main thread before dispatch.
pub type EngineInteractionGuard = Arc<dyn Fn() -> IdeResult<()> + Send + Sync>;
