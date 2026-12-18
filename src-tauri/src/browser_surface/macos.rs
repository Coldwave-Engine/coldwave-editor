use super::{LABEL_PREFIX, popup_state::PopupFence, profile_id::canonical_profile_id};
#[path = "interaction.rs"]
mod interaction;
#[path = "popup.rs"]
mod popup;
#[path = "raw_view.rs"]
mod raw_view;
use ide_core::{IdeError, IdeResult};
use ide_web::browser::*;
use objc2::{MainThreadMarker, rc::Retained, runtime::AnyObject};
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventMask, NSEventType, NSImage, NSView};
use objc2_foundation::{NSData, NSDictionary, NSError};
use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
use parking_lot::Mutex;
use raw_view::NativeView;
#[cfg(debug_assertions)]
pub use raw_view::debug_native_state;
use serde::Deserialize;
use std::{
    cell::RefCell,
    collections::HashMap,
    ptr::NonNull,
    sync::{
        Arc, LazyLock,
        atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tokio::sync::oneshot;

static OBSERVER: LazyLock<String> = LazyLock::new(|| {
    format!(
        "(() => {{ const createAgentPointer = {}; const createInteraction = {}; {} }})();",
        include_str!("agent_pointer.js").trim().trim_end_matches(';'),
        include_str!("interaction.js").trim().trim_end_matches(';'),
        include_str!("observer.js"),
    )
});
const MAX_REPLY: usize = 512 * 1024;
const MAX_PNG: usize = 4 * 1024 * 1024;
const MAX_CAPTURE_PIXELS: f64 = 8_000_000.0;
static NEXT_SNAPSHOT: AtomicU64 = AtomicU64::new(1);
static SURFACES: LazyLock<Mutex<HashMap<String, Arc<Surface>>>> = LazyLock::new(Mutex::default);
thread_local! {
    static MONITORS: RefCell<HashMap<String, InputMonitor>> = RefCell::default();
}

struct InputMonitor {
    owner: String,
    profile_id: Option<String>,
    native: Retained<AnyObject>,
}

pub struct NativeBrowserEngine {
    app: AppHandle,
}
struct Surface {
    target: String,
    owner: String,
    profile_id: Option<String>,
    app: AppHandle,
    events: Arc<dyn BrowserEvents>,
    view: Mutex<Option<NativeView>>,
    generation: AtomicU32,
    closed: AtomicBool,
    popup_fence: PopupFence,
    failed: AtomicBool,
    awaiting_commit: AtomicBool,
    pending_since: Mutex<Option<Instant>>,
    observing: tokio::sync::Mutex<()>,
    document: Mutex<Option<Document>>,
    intended_url: Mutex<String>,
    snapshot_revision: Mutex<Option<u64>>,
    blocked_port: Option<u16>,
}
#[derive(Clone, Deserialize)]
struct Document {
    token: String,
    navigation: u64,
    revision: u64,
    url: String,
    title: String,
    ready: bool,
}
#[derive(Deserialize)]
struct Inspection {
    token: String,
    navigation: u64,
    revision: u64,
    inspection: EngineInspection,
}

fn supported() -> bool {
    objc2::available!(macos = 12.0)
}
fn persistence_supported() -> bool {
    objc2::available!(macos = 14.0)
}
fn persistent_profile(value: &str) -> IdeResult<String> {
    let profile = canonical_profile_id(value)?;
    if !persistence_supported() {
        return Err(IdeError::unavailable("Remembered browser sessions require macOS 14 or later"));
    }
    Ok(profile)
}
fn unavailable() -> IdeError {
    IdeError::unavailable("Browser surface is unavailable")
}
fn native_error(error: impl std::fmt::Display) -> IdeError {
    IdeError::unavailable(format!("Browser surface: {error}"))
}
fn current(target: &str) -> IdeResult<Arc<Surface>> {
    SURFACES
        .lock()
        .get(target)
        .filter(|surface| !surface.closed.load(Ordering::Acquire))
        .cloned()
        .ok_or_else(unavailable)
}
fn allowed_url(value: &str, blocked_port: Option<u16>) -> bool {
    let Ok(url) = tauri::Url::parse(value) else { return false };
    matches!(url.scheme(), "http" | "https")
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]" | "::1"))
        && url.username().is_empty()
        && url.password().is_none()
        && (blocked_port.is_none() || url.port_or_known_default() != blocked_port)
}
fn bounds_fit(bounds: &BrowserBounds, width: f64, height: f64) -> bool {
    bounds_valid(bounds)
        && width.is_finite()
        && height.is_finite()
        && bounds.x + f64::from(bounds.width) <= width
        && bounds.y + f64::from(bounds.height) <= height
}
fn bounds_valid(bounds: &BrowserBounds) -> bool {
    bounds.x.is_finite()
        && bounds.y.is_finite()
        && bounds.x >= 0.0
        && bounds.y >= 0.0
        && bounds.x <= 32768.0
        && bounds.y <= 32768.0
        && (1..=4096).contains(&bounds.width)
        && (1..=4096).contains(&bounds.height)
}

impl Surface {
    fn observation_epoch(&self) -> IdeResult<u64> {
        if self.closed.load(Ordering::Acquire) {
            return Err(unavailable());
        }
        self.popup_fence.snapshot().ok_or_else(|| IdeError::unavailable("Close the browser popup before continuing."))
    }
    fn require_no_popup(&self) -> IdeResult<()> {
        self.observation_epoch().map(|_| ())
    }
    fn validate_observation(&self, epoch: u64) -> IdeResult<()> {
        self.dispatch_observation(epoch, || Ok(()))
    }
    fn dispatch_observation<T>(&self, epoch: u64, operation: impl FnOnce() -> IdeResult<T>) -> IdeResult<T> {
        self.require_no_popup()?;
        self.popup_fence
            .dispatch(epoch, operation)
            .ok_or_else(|| IdeError::invalid("Browser document changed; refresh its state"))?
    }
    fn webview(&self) -> IdeResult<NativeView> {
        if self.closed.load(Ordering::Acquire) {
            return Err(unavailable());
        }
        self.view.lock().clone().ok_or_else(unavailable)
    }
    fn started(&self, url: &str) -> IdeResult<u32> {
        let generation = self.events.navigation_started(&self.target, url)?;
        self.generation.store(generation, Ordering::Release);
        *self.intended_url.lock() = url.to_owned();
        self.failed.store(false, Ordering::Release);
        *self.pending_since.lock() = Some(Instant::now());
        *self.document.lock() = None;
        *self.snapshot_revision.lock() = None;
        Ok(generation)
    }
    fn requested(&self, url: &str) -> IdeResult<u32> {
        self.awaiting_commit.store(true, Ordering::Release);
        self.started(url)
    }
    async fn evaluate(&self, expression: String) -> IdeResult<String> {
        self.evaluate_at(expression, self.observation_epoch()?).await
    }
    async fn evaluate_at(&self, expression: String, epoch: u64) -> IdeResult<String> {
        self.validate_observation(epoch)?;
        self.webview()?.evaluate(expression, epoch).await
    }
    async fn document_state(&self) -> IdeResult<Document> {
        let raw = self
            .evaluate("window.__coldwaveBrowserObserver ? window.__coldwaveBrowserObserver.state() : null".into())
            .await?;
        serde_json::from_str(&raw).map_err(|_| IdeError::unavailable("Browser document is not ready for inspection"))
    }
    async fn synchronize(&self) -> IdeResult<Document> {
        let _observing = self.observing.lock().await;
        if self.failed.load(Ordering::Acquire) || self.awaiting_commit.load(Ordering::Acquire) {
            return Err(unavailable());
        }
        let generation = self.generation.load(Ordering::Acquire);
        let document = self.document_state().await?;
        if !allowed_url(&document.url, self.blocked_port) {
            return Err(IdeError::invalid("Only local preview URLs are supported"));
        }
        if generation != self.generation.load(Ordering::Acquire) {
            return Err(IdeError::invalid("Browser document changed; refresh its state"));
        }
        let previous = self.document.lock().clone();
        let changed = previous.as_ref().is_some_and(|old| {
            old.token != document.token || old.url != document.url || old.navigation != document.navigation
        });
        let generation = if changed { self.started(&document.url)? } else { generation };
        if document.ready {
            *self.pending_since.lock() = None;
            let (back, forward) = history_state(&self.webview()?).await?;
            if generation != self.generation.load(Ordering::Acquire) {
                return Err(IdeError::invalid("Browser document changed; refresh its state"));
            }
            self.events.navigation_finished(
                &self.target,
                generation,
                document.url.clone(),
                document.title.clone(),
                back,
                forward,
            );
        }
        *self.document.lock() = Some(document.clone());
        Ok(document)
    }
    fn close(&self) {
        if self.closed.swap(true, Ordering::AcqRel) {
            return;
        }
        let target = self.target.clone();
        let view = self.view.lock().take();
        let _ = self.app.run_on_main_thread(move || {
            MONITORS.with_borrow_mut(|monitors| {
                if let Some(monitor) = monitors.remove(&target) {
                    unsafe { NSEvent::removeMonitor(&monitor.native) };
                }
            });
            if let Some(view) = view {
                let _ = view.close();
            }
        });
    }
}

impl NativeBrowserEngine {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}
impl BrowserEngine for NativeBrowserEngine {
    fn capabilities(&self) -> BrowserCapabilities {
        let available = supported();
        BrowserCapabilities {
            available,
            engine: "wkwebview".into(),
            platform: "macos".into(),
            local_only: true,
            persistent_profiles: persistence_supported(),
            capture: available,
            inspect: available,
            annotation: available,
            reason: (!available).then(|| "Native browser preview requires macOS 12 or later".into()),
        }
    }
    fn open(&self, request: EngineOpen, events: Arc<dyn BrowserEvents>) -> EngineFuture<()> {
        let app = self.app.clone();
        Box::pin(async move {
            if !supported() {
                return Err(IdeError::unavailable("Native browser preview requires macOS 12 or later"));
            }
            let profile_id = request.profile_id.as_deref().map(persistent_profile).transpose()?;
            let blocked_port = app.config().build.dev_url.as_ref().and_then(|url| url.port_or_known_default());
            if !allowed_url(&request.url, blocked_port) {
                return Err(IdeError::invalid("Only local preview URLs outside the IDE origin are supported"));
            }
            if !bounds_valid(&request.bounds) {
                return Err(IdeError::invalid("Invalid browser bounds"));
            }
            let window = app.get_window(&request.owner_window).ok_or_else(unavailable)?;
            let size = window
                .inner_size()
                .map_err(native_error)?
                .to_logical::<f64>(window.scale_factor().map_err(native_error)?);
            if !bounds_fit(&request.bounds, size.width, size.height) {
                return Err(IdeError::invalid("Browser bounds exceed the owner window"));
            }
            let surface = Arc::new(Surface {
                target: request.target_id.clone(),
                owner: request.owner_window,
                profile_id,
                app,
                events,
                view: Mutex::new(None),
                generation: AtomicU32::new(0),
                closed: AtomicBool::new(false),
                popup_fence: PopupFence::default(),
                failed: AtomicBool::new(false),
                awaiting_commit: AtomicBool::new(true),
                pending_since: Mutex::new(Some(Instant::now())),
                observing: tokio::sync::Mutex::new(()),
                document: Mutex::new(None),
                intended_url: Mutex::new(request.url.clone()),
                snapshot_revision: Mutex::new(None),
                blocked_port,
            });
            surface.requested(&request.url)?;
            {
                let mut surfaces = SURFACES.lock();
                if surfaces.contains_key(&request.target_id) {
                    return Err(IdeError::invalid("Browser target already exists"));
                }
                surfaces.insert(request.target_id.clone(), surface.clone());
            }
            let made = NativeView::create(surface.clone(), request.bounds.clone(), request.url).await;
            let result = async {
                let view = made?;
                install_input_monitor(surface.clone(), &view).await?;
                if surface.closed.load(Ordering::Acquire) {
                    return Err(IdeError::cancelled());
                }
                Ok(())
            }
            .await;
            if result.is_err() {
                SURFACES.lock().remove(&surface.target);
                surface.close();
                return result;
            }
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_millis(350)).await;
                    if surface.closed.load(Ordering::Acquire) {
                        break;
                    }
                    if surface.app.get_window(&surface.owner).is_none() {
                        SURFACES.lock().remove(&surface.target);
                        surface.close();
                        break;
                    }
                    let _ = surface.synchronize().await;
                    let timed_out =
                        surface.pending_since.lock().is_some_and(|started| started.elapsed() > Duration::from_secs(15));
                    if timed_out && !surface.failed.swap(true, Ordering::AcqRel) {
                        surface.events.failed(
                            &surface.target,
                            surface.generation.load(Ordering::Acquire),
                            "Browser navigation did not finish; check the local server and reload".into(),
                        );
                    }
                }
            });
            Ok(())
        })
    }
    fn navigate(&self, target_id: String, navigation: BrowserNavigation) -> EngineFuture<()> {
        Box::pin(async move {
            let surface = current(&target_id)?;
            let popup_epoch = surface.observation_epoch()?;
            let view = surface.webview()?;
            surface.failed.store(false, Ordering::Release);
            match navigation {
                BrowserNavigation::Url { url } => {
                    if !allowed_url(&url, surface.blocked_port) {
                        return Err(IdeError::invalid("Only local preview URLs outside the IDE origin are supported"));
                    }
                    view.navigate(url, popup_epoch).await
                }
                BrowserNavigation::Reload => {
                    let intended = surface.intended_url.lock().clone();
                    if !allowed_url(&intended, surface.blocked_port) {
                        return Err(IdeError::invalid("Only local preview URLs outside the IDE origin are supported"));
                    }
                    view.reload(intended, popup_epoch).await
                }
                BrowserNavigation::Back | BrowserNavigation::Forward => {
                    let back = matches!(navigation, BrowserNavigation::Back);
                    view.history(back, surface, popup_epoch).await
                }
            }
        })
    }
    fn set_bounds(&self, target_id: String, bounds: BrowserBounds) -> EngineFuture<()> {
        Box::pin(async move {
            if !bounds_valid(&bounds) {
                return Err(IdeError::invalid("Invalid browser bounds"));
            }
            let surface = current(&target_id)?;
            let view = surface.webview()?;
            let owner = surface.app.get_window(&surface.owner).ok_or_else(unavailable)?;
            let size = owner
                .inner_size()
                .map_err(native_error)?
                .to_logical::<f64>(owner.scale_factor().map_err(native_error)?);
            if !bounds_fit(&bounds, size.width, size.height) {
                return Err(IdeError::invalid("Browser bounds exceed the owner window"));
            }
            view.set_bounds(bounds).await
        })
    }
    fn focus(&self, target_id: String) -> EngineFuture<()> {
        Box::pin(async move {
            let surface = current(&target_id)?;
            surface.events.human_input(&target_id);
            surface.webview()?.set_focus().await
        })
    }
    fn set_zoom(&self, target_id: String, scale: f64) -> EngineFuture<()> {
        Box::pin(async move {
            if !scale.is_finite() || !(0.5..=2.0).contains(&scale) {
                return Err(IdeError::invalid("Browser zoom must be between 50% and 200%"));
            }
            let surface = current(&target_id)?;
            let popup_epoch = surface.observation_epoch()?;
            surface.webview()?.set_zoom(scale, popup_epoch).await
        })
    }
    fn inspect(&self, target_id: String) -> EngineFuture<EngineInspection> {
        Box::pin(async move {
            let surface = current(&target_id)?;
            let popup_epoch = surface.observation_epoch()?;
            let before = surface.synchronize().await?;
            let token = format!("s{}", NEXT_SNAPSHOT.fetch_add(1, Ordering::Relaxed));
            let raw = surface
                .evaluate_at(
                    format!("window.__coldwaveBrowserObserver.inspect({})", serde_json::json!(token)),
                    popup_epoch,
                )
                .await?;
            let result: Inspection =
                serde_json::from_str(&raw).map_err(|_| IdeError::unavailable("Browser inspection failed"))?;
            let after = surface.synchronize().await?;
            if result.token != before.token
                || result.navigation != before.navigation
                || result.inspection.url != before.url
                || after.token != result.token
                || after.navigation != result.navigation
                || after.url != result.inspection.url
                || after.revision != result.revision
            {
                return Err(IdeError::invalid("Browser changed during inspection; inspect again"));
            }
            surface.validate_observation(popup_epoch)?;
            *surface.snapshot_revision.lock() = Some(result.revision);
            Ok(result.inspection)
        })
    }
    fn capture(&self, target_id: String) -> EngineFuture<EngineCapture> {
        Box::pin(async move {
            let surface = current(&target_id)?;
            let popup_epoch = surface.observation_epoch()?;
            let before = surface.synchronize().await?;
            if *surface.snapshot_revision.lock() != Some(before.revision) {
                return Err(IdeError::invalid("Browser observation changed; inspect again before capture"));
            }
            let capture = screenshot(&surface.webview()?, surface.clone(), popup_epoch).await?;
            let after = surface.synchronize().await?;
            if before.token != after.token || before.revision != after.revision || before.url != after.url {
                return Err(IdeError::invalid("Browser changed during capture; inspect again"));
            }
            surface.validate_observation(popup_epoch)?;
            Ok(capture)
        })
    }
    fn annotate(&self, target_id: String, element_ref: String) -> EngineFuture<()> {
        Box::pin(async move {
            let surface = current(&target_id)?;
            let popup_epoch = surface.observation_epoch()?;
            surface.synchronize().await?;
            let raw = surface
                .evaluate_at(
                    format!("window.__coldwaveBrowserObserver.annotate({})", serde_json::json!(element_ref)),
                    popup_epoch,
                )
                .await?;
            surface.validate_observation(popup_epoch)?;
            if raw == "true" {
                Ok(())
            } else {
                Err(IdeError::invalid("Browser element changed; inspect again before annotating"))
            }
        })
    }
    fn interact(
        &self,
        target: String,
        element: String,
        action: BrowserInteraction,
        guard: EngineInteractionGuard,
    ) -> EngineFuture<()> {
        Box::pin(interaction::interact(target, element, action, guard))
    }
    fn close_profile(&self, profile_id: String) -> EngineFuture<()> {
        let app = self.app.clone();
        Box::pin(async move {
            let profile_id = persistent_profile(&profile_id)?;
            let surfaces = {
                let mut surfaces = SURFACES.lock();
                let targets = surfaces
                    .values()
                    .filter(|surface| surface.profile_id.as_deref() == Some(profile_id.as_str()))
                    .map(|surface| surface.target.clone())
                    .collect::<Vec<_>>();
                targets.into_iter().filter_map(|target| surfaces.remove(&target)).collect::<Vec<_>>()
            };
            for surface in surfaces {
                surface.close();
            }
            raw_view::close_profile(app, profile_id).await
        })
    }
    fn clear_data(&self, profile_id: String) -> EngineFuture<()> {
        let app = self.app.clone();
        Box::pin(async move {
            let profile_id = persistent_profile(&profile_id)?;
            raw_view::clear_data(app, profile_id).await
        })
    }
    fn close(&self, target_id: &str) {
        if let Some(surface) = SURFACES.lock().remove(target_id) {
            surface.close();
        }
    }
}

async fn history_state(view: &NativeView) -> IdeResult<(bool, bool)> {
    let (tx, rx) = oneshot::channel();
    view.with_webview(move |native| {
        let web = native;
        let _ = tx.send(unsafe { (web.canGoBack(), web.canGoForward()) });
    })
    .map_err(native_error)?;
    tokio::time::timeout(Duration::from_secs(4), rx)
        .await
        .map_err(|_| IdeError::unavailable("Browser history observation timed out"))?
        .map_err(|_| unavailable())
}

async fn install_input_monitor(surface: Arc<Surface>, view: &NativeView) -> IdeResult<()> {
    let (tx, rx) = oneshot::channel();
    view.with_webview(move |native| {
        if surface.closed.load(Ordering::Acquire) {
            let _ = tx.send(Err(IdeError::cancelled()));
            return;
        }
        let web = unsafe {
            Retained::retain((native as *const WKWebView).cast_mut().cast::<NSView>()).expect("live native webview")
        };
        web.setClipsToBounds(true);
        let target = surface.target.clone();
        let owner = surface.owner.clone();
        let profile_id = surface.profile_id.clone();
        let handler = block2::RcBlock::new(move |event: NonNull<NSEvent>| {
            let event = unsafe { event.as_ref() };
            let result = event as *const NSEvent as *mut NSEvent;
            if surface.closed.load(Ordering::Acquire) || web.isHiddenOrHasHiddenAncestor() {
                return result;
            }
            let Some(mtm) = MainThreadMarker::new() else { return result };
            let Some(window) = web.window() else { return result };
            if event.window(mtm).is_none_or(|event_window| event_window != window) {
                return result;
            }
            let inside = if matches!(event.r#type(), NSEventType::KeyDown | NSEventType::FlagsChanged) {
                window
                    .firstResponder()
                    .and_then(|responder| responder.downcast::<NSView>().ok())
                    .is_some_and(|view| view.isDescendantOf(&web))
            } else {
                let point = web.convertPoint_fromView(event.locationInWindow(), None);
                let bounds = web.bounds();
                point.x >= 0.0 && point.y >= 0.0 && point.x < bounds.size.width && point.y < bounds.size.height
            };
            if inside {
                surface.events.human_input(&surface.target);
            }
            result
        });
        let mask = NSEventMask::LeftMouseDown
            | NSEventMask::RightMouseDown
            | NSEventMask::OtherMouseDown
            | NSEventMask::KeyDown
            | NSEventMask::FlagsChanged
            | NSEventMask::ScrollWheel;
        let result = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &handler) }
            .map(|monitor| {
                MONITORS.with_borrow_mut(|monitors| {
                    monitors.insert(target, InputMonitor { owner, profile_id, native: monitor });
                });
            })
            .ok_or_else(|| IdeError::unavailable("Could not observe native browser input"));
        let _ = tx.send(result);
    })
    .map_err(native_error)?;
    tokio::time::timeout(Duration::from_secs(4), rx)
        .await
        .map_err(|_| IdeError::unavailable("Browser input monitor installation timed out"))?
        .map_err(|_| unavailable())?
}

async fn screenshot(view: &NativeView, surface: Arc<Surface>, epoch: u64) -> IdeResult<EngineCapture> {
    let (tx, rx) = oneshot::channel();
    view.with_webview(move |native| {
        if let Err(error) = surface.validate_observation(epoch) {
            let _ = tx.send(Err(error));
            return;
        }
        let web = native;
        let size = web.bounds().size;
        let scale = web.window().map_or(1.0, |window| window.backingScaleFactor());
        if size.width * size.height * scale * scale > MAX_CAPTURE_PIXELS {
            let _ = tx.send(Err(IdeError::invalid("Browser viewport is too large to capture; reduce its size")));
            return;
        }
        let tx = Mutex::new(Some(tx));
        let handler = block2::RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
            let result = (|| {
                surface.validate_observation(epoch)?;
                if !error.is_null() {
                    return Err(IdeError::unavailable("Native browser screenshot failed"));
                }
                let image = unsafe { image.as_ref() }.ok_or_else(unavailable)?;
                let tiff = image.TIFFRepresentation().ok_or_else(unavailable)?;
                if tiff.len() > 40 * 1024 * 1024 {
                    return Err(IdeError::invalid("Browser snapshot is too large"));
                }
                Ok(tiff.to_vec())
            })();
            if let Some(tx) = tx.lock().take() {
                let _ = tx.send(result);
            }
        });
        if let Some(mtm) = MainThreadMarker::new() {
            unsafe {
                let configuration = WKSnapshotConfiguration::new(mtm);
                configuration.setAfterScreenUpdates(true);
                web.takeSnapshotWithConfiguration_completionHandler(Some(&configuration), &handler);
            }
        }
    })
    .map_err(native_error)?;
    let bytes = tokio::time::timeout(Duration::from_secs(6), rx)
        .await
        .map_err(|_| IdeError::unavailable("Browser screenshot timed out"))?
        .map_err(|_| unavailable())??;
    tokio::task::spawn_blocking(move || {
        let tiff = NSData::with_bytes(&bytes);
        let bitmap = NSBitmapImageRep::imageRepWithData(&tiff).ok_or_else(unavailable)?;
        let png =
            unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }
                .ok_or_else(unavailable)?;
        if png.len() > MAX_PNG {
            return Err(IdeError::invalid("Browser screenshot exceeds the artifact limit"));
        }
        let width = u32::try_from(bitmap.pixelsWide()).map_err(native_error)?;
        let height = u32::try_from(bitmap.pixelsHigh()).map_err(native_error)?;
        Ok(EngineCapture { png: png.to_vec(), width, height })
    })
    .await
    .map_err(native_error)?
}

pub fn content_process_terminated(label: &str) -> bool {
    let Some(target) = label.strip_prefix(LABEL_PREFIX) else { return false };
    if let Ok(surface) = current(target) {
        let url = surface.document.lock().as_ref().map(|document| document.url.clone());
        let generation = url
            .and_then(|url| surface.started(&url).ok())
            .unwrap_or_else(|| surface.generation.load(Ordering::Acquire));
        surface.failed.store(true, Ordering::Release);
        surface.events.failed(target, generation, "Browser content process terminated; reload to continue".into());
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn navigation_rejects_privileged_origins_and_nonliteral_hosts() {
        for url in [
            "tauri://localhost/",
            "http://tauri.localhost/",
            "file:///etc/passwd",
            "https://example.com/",
            "http://localhost.evil:3000/",
            "http://127.0.0.1:1420/",
            "http://[::1]:1420/",
            "http://user@127.0.0.1:3000/",
        ] {
            assert!(!allowed_url(url, Some(1420)), "{url}");
        }
        assert!(allowed_url("http://localhost:3000/", Some(1420)));
        assert!(allowed_url("http://127.0.0.1:3000/", Some(1420)));
        assert!(allowed_url("https://[::1]:3000/", Some(1420)));
    }
    #[test]
    fn geometry_must_fit_without_silent_clamping() {
        let bounds = BrowserBounds { x: 16.0, y: 110.0, width: 800, height: 600, visible: true };
        assert!(bounds_fit(&bounds, 816.0, 710.0));
        assert!(!bounds_fit(&bounds, 815.0, 710.0));
        assert!(!bounds_fit(&bounds, 816.0, 709.0));
        assert!(!bounds_fit(&bounds, f64::NAN, 710.0));
    }
    #[test]
    fn geometry_rejects_invalid_or_unbounded_values() {
        let mut bounds = BrowserBounds { x: 0.0, y: 0.0, width: 800, height: 600, visible: true };
        assert!(bounds_valid(&bounds));
        bounds.x = f64::NAN;
        assert!(!bounds_valid(&bounds));
        bounds.x = 0.0;
        bounds.width = 0;
        assert!(!bounds_valid(&bounds));
    }
}
