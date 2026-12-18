use super::*;
use objc2::{
    AllocAnyThread, DefinedClass, MainThreadOnly, define_class, msg_send,
    runtime::{NSObject, ProtocolObject},
};
use objc2_app_kit::{NSUserInterfaceItemIdentification, NSWindowOrderingMode};
use objc2_foundation::{
    NSArray, NSDate, NSHTTPURLResponse, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURL,
    NSURLAuthenticationChallenge, NSURLAuthenticationMethodServerTrust, NSURLCredential, NSURLRequest,
    NSURLSessionAuthChallengeDisposition, NSUUID,
};
use objc2_web_kit::{
    WKDownload, WKFrameInfo, WKMediaCaptureType, WKNavigation, WKNavigationAction, WKNavigationActionPolicy,
    WKNavigationDelegate, WKNavigationResponse, WKNavigationResponsePolicy, WKOpenPanelParameters,
    WKPermissionDecision, WKSecurityOrigin, WKUIDelegate, WKUserScript, WKUserScriptInjectionTime,
    WKWebViewConfiguration, WKWebsiteDataStore, WKWindowFeatures,
};

thread_local! {
    static VIEWS: RefCell<HashMap<String, NativeObjects>> = RefCell::default();
    static RESETTING_PROFILES: RefCell<std::collections::HashSet<String>> = RefCell::default();
}

#[derive(Clone)]
pub(super) struct NativeView {
    app: AppHandle,
    target: String,
}
#[derive(Clone)]
struct NativeObjects {
    web: Retained<WKWebView>,
    primary: Retained<NSView>,
    delegate: Retained<PreviewDelegate>,
}
struct DelegateState {
    surface: Arc<Surface>,
    navigation: std::cell::Cell<usize>,
    pending_url: RefCell<Option<String>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = DelegateState]
    struct PreviewDelegate;

    unsafe impl NSObjectProtocol for PreviewDelegate {}
    unsafe impl WKNavigationDelegate for PreviewDelegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide_action(
            &self,
            web: &WKWebView,
            action: &WKNavigationAction,
            handler: &block2::Block<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let surface = &self.ivars().surface;
            let url = unsafe { action.request().URL() }.and_then(|url| url.absoluteString()).map(|url| url.to_string());
            let frame = unsafe { action.targetFrame() };
            let allowed = !surface.closed.load(Ordering::Acquire)
                && !unsafe { action.shouldPerformDownload() }
                && if frame.is_none() {
                    popup::admits(surface, web, action)
                } else {
                    url.as_ref().is_some_and(|url| allowed_url(url, surface.blocked_port))
                };
            if allowed && frame.is_some_and(|frame| unsafe { frame.isMainFrame() }) {
                popup::close_parent(&surface.target);
                *self.ivars().pending_url.borrow_mut() = url;
            }
            handler.call((if allowed { WKNavigationActionPolicy::Allow } else { WKNavigationActionPolicy::Cancel },));
        }
        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn decide_response(
            &self,
            _web: &WKWebView,
            response: &WKNavigationResponse,
            handler: &block2::Block<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let native_response = unsafe { response.response() };
            let attachment = native_response
                .downcast_ref::<NSHTTPURLResponse>()
                .and_then(|response| response.valueForHTTPHeaderField(&NSString::from_str("Content-Disposition")))
                .is_some_and(|value| value.to_string().to_ascii_lowercase().contains("attachment"));
            let allowed = !self.ivars().surface.closed.load(Ordering::Acquire)
                && !attachment
                && unsafe { response.canShowMIMEType() }
                && native_response
                    .URL()
                    .and_then(|url| url.absoluteString())
                    .is_some_and(|url| allowed_url(&url.to_string(), self.ivars().surface.blocked_port));
            handler.call((if allowed {
                WKNavigationResponsePolicy::Allow
            } else {
                WKNavigationResponsePolicy::Cancel
            },));
        }
        #[unsafe(method(webView:didReceiveAuthenticationChallenge:completionHandler:))]
        fn authentication(
            &self,
            _web: &WKWebView,
            challenge: &NSURLAuthenticationChallenge,
            handler: &block2::Block<dyn Fn(NSURLSessionAuthChallengeDisposition, *mut NSURLCredential)>,
        ) {
            let server_trust = challenge.protectionSpace().authenticationMethod();
            let disposition = if &*server_trust == unsafe { NSURLAuthenticationMethodServerTrust } {
                NSURLSessionAuthChallengeDisposition::PerformDefaultHandling
            } else {
                NSURLSessionAuthChallengeDisposition::CancelAuthenticationChallenge
            };
            handler.call((disposition, std::ptr::null_mut()));
        }
        #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
        fn action_download(&self, _web: &WKWebView, _action: &WKNavigationAction, download: &WKDownload) {
            unsafe { download.cancel(None) };
        }
        #[unsafe(method(webView:navigationResponse:didBecomeDownload:))]
        fn response_download(&self, _web: &WKWebView, _response: &WKNavigationResponse, download: &WKDownload) {
            unsafe { download.cancel(None) };
        }
        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn provisional(&self, _web: &WKWebView, navigation: Option<&WKNavigation>) {
            if self.ivars().surface.closed.load(Ordering::Acquire) {
                return;
            }
            self.track(navigation);
            let url = self.ivars().pending_url.borrow().clone();
            if let Some(url) = url.filter(|url| allowed_url(url, self.ivars().surface.blocked_port)) {
                let _ = self.ivars().surface.requested(&url);
            }
        }
        #[unsafe(method(webView:didCommitNavigation:))]
        fn commit(&self, web: &WKWebView, navigation: Option<&WKNavigation>) {
            if !self.is_current(navigation) {
                return;
            }
            self.committed(web);
        }
        #[unsafe(method(webView:didFinishNavigation:))]
        fn finish(&self, web: &WKWebView, navigation: Option<&WKNavigation>) {
            if !self.is_current(navigation) {
                return;
            }
            // Same-document history navigations may finish without a provisional commit.
            if self.ivars().surface.awaiting_commit.load(Ordering::Acquire) {
                self.committed(web);
            }
            let surface = self.ivars().surface.clone();
            tauri::async_runtime::spawn(async move {
                let _ = surface.synchronize().await;
            });
        }
        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn fail_provisional(&self, _web: &WKWebView, navigation: Option<&WKNavigation>, error: &NSError) {
            self.failed(navigation, error);
        }
        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn fail_committed(&self, _web: &WKWebView, navigation: Option<&WKNavigation>, error: &NSError) {
            self.failed(navigation, error);
        }
        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn terminated(&self, _web: &WKWebView) {
            popup::close_parent(&self.ivars().surface.target);
            content_process_terminated(&format!("{LABEL_PREFIX}{}", self.ivars().surface.target));
        }
    }
    unsafe impl WKUIDelegate for PreviewDelegate {
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn popup(
            &self,
            web: &WKWebView,
            configuration: &WKWebViewConfiguration,
            action: &WKNavigationAction,
            _features: &WKWindowFeatures,
        ) -> Option<Retained<WKWebView>> {
            popup::open(self.ivars().surface.clone(), web, configuration, action)
        }
        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn media(
            &self,
            _web: &WKWebView,
            _origin: &WKSecurityOrigin,
            _frame: &WKFrameInfo,
            _capture: WKMediaCaptureType,
            handler: &block2::Block<dyn Fn(WKPermissionDecision)>,
        ) {
            handler.call((WKPermissionDecision::Deny,));
        }
        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn upload(
            &self,
            _web: &WKWebView,
            _parameters: &WKOpenPanelParameters,
            _frame: &WKFrameInfo,
            handler: &block2::Block<dyn Fn(*mut NSArray<NSURL>)>,
        ) {
            handler.call((std::ptr::null_mut(),));
        }
        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn alert(
            &self,
            _web: &WKWebView,
            _message: &NSString,
            _frame: &WKFrameInfo,
            handler: &block2::Block<dyn Fn()>,
        ) {
            handler.call(());
        }
        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn confirm(
            &self,
            _web: &WKWebView,
            _message: &NSString,
            _frame: &WKFrameInfo,
            handler: &block2::Block<dyn Fn(objc2::runtime::Bool)>,
        ) {
            handler.call((objc2::runtime::Bool::NO,));
        }
        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn prompt(
            &self,
            _web: &WKWebView,
            _prompt: &NSString,
            _default: Option<&NSString>,
            _frame: &WKFrameInfo,
            handler: &block2::Block<dyn Fn(*mut NSString)>,
        ) {
            handler.call((std::ptr::null_mut(),));
        }
    }
);

impl PreviewDelegate {
    fn new(surface: Arc<Surface>, mtm: MainThreadMarker) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(DelegateState {
            surface,
            navigation: std::cell::Cell::new(0),
            pending_url: RefCell::new(None),
        });
        unsafe { msg_send![super(this), init] }
    }
    fn track(&self, navigation: Option<&WKNavigation>) {
        self.ivars().navigation.set(navigation.map_or(0, |value| value as *const WKNavigation as usize));
    }
    fn is_current(&self, navigation: Option<&WKNavigation>) -> bool {
        !self.ivars().surface.closed.load(Ordering::Acquire)
            && navigation.map_or(0, |value| value as *const WKNavigation as usize) == self.ivars().navigation.get()
    }
    fn committed(&self, web: &WKWebView) {
        let surface = &self.ivars().surface;
        if let Some(url) = native_url(web).filter(|url| allowed_url(url, surface.blocked_port))
            && surface.started(&url).is_ok()
        {
            surface.awaiting_commit.store(false, Ordering::Release);
        }
    }
    fn failed(&self, navigation: Option<&WKNavigation>, error: &NSError) {
        if !self.is_current(navigation) || error.code() == -999 {
            return;
        }
        let surface = &self.ivars().surface;
        surface.failed.store(true, Ordering::Release);
        *surface.pending_since.lock() = None;
        surface.events.failed(
            &surface.target,
            surface.generation.load(Ordering::Acquire),
            "Browser navigation failed; check the local server and reload".into(),
        );
    }
}

fn native_url(web: &WKWebView) -> Option<String> {
    unsafe { web.URL() }.and_then(|url| url.absoluteString()).map(|url| url.to_string())
}
fn frame(primary: &NSView, bounds: &BrowserBounds) -> IdeResult<NSRect> {
    let parent = unsafe { primary.superview() }.ok_or_else(unavailable)?;
    let extent = primary.bounds();
    if !bounds_fit(bounds, extent.size.width, extent.size.height) {
        return Err(IdeError::invalid("Browser bounds exceed the primary view"));
    }
    let y = if primary.isFlipped() { bounds.y } else { extent.size.height - bounds.y - f64::from(bounds.height) };
    let rect = NSRect::new(
        NSPoint::new(extent.origin.x + bounds.x, extent.origin.y + y),
        NSSize::new(f64::from(bounds.width), f64::from(bounds.height)),
    );
    Ok(parent.convertRect_fromView(rect, Some(primary)))
}
fn get(target: &str) -> IdeResult<NativeObjects> {
    VIEWS
        .with_borrow(|views| {
            views
                .get(target)
                .filter(|objects| !objects.delegate.ivars().surface.closed.load(Ordering::Acquire))
                .cloned()
        })
        .ok_or_else(unavailable)
}
impl NativeObjects {
    fn load(&self, url: &str) -> IdeResult<()> {
        self.delegate.ivars().surface.require_no_popup()?;
        *self.delegate.ivars().pending_url.borrow_mut() = Some(url.to_owned());
        let url = NSURL::URLWithString(&NSString::from_str(url)).ok_or_else(unavailable)?;
        let navigation =
            unsafe { self.web.loadRequest(&NSURLRequest::requestWithURL(&url)) }.ok_or_else(unavailable)?;
        self.delegate.track(Some(&navigation));
        Ok(())
    }
    fn remove(self) {
        popup::close_parent(&self.delegate.ivars().surface.target);
        unsafe {
            self.web.stopLoading();
            self.web.setNavigationDelegate(None);
            self.web.setUIDelegate(None);
        }
        if let Some(window) = self.web.window() {
            let focused = window
                .firstResponder()
                .and_then(|responder| responder.downcast::<NSView>().ok())
                .is_some_and(|view| view.isDescendantOf(&self.web));
            if focused {
                window.makeFirstResponder(Some(&*self.primary));
            }
        }
        self.web.removeFromSuperview();
    }
}
impl NativeView {
    pub(super) async fn create(surface: Arc<Surface>, bounds: BrowserBounds, url: String) -> IdeResult<Self> {
        let handle = Self { app: surface.app.clone(), target: surface.target.clone() };
        let primary = surface.app.get_webview_window(&surface.owner).ok_or_else(unavailable)?;
        let (tx, rx) = oneshot::channel();
        primary
            .with_webview(move |native| {
                let result = (|| {
                    if surface.closed.load(Ordering::Acquire) {
                        return Err(IdeError::cancelled());
                    }
                    let mtm = MainThreadMarker::new().ok_or_else(unavailable)?;
                    let primary =
                        unsafe { Retained::retain(native.inner().cast::<NSView>()) }.ok_or_else(unavailable)?;
                    let parent = unsafe { primary.superview() }.ok_or_else(unavailable)?;
                    let rect = frame(&primary, &bounds)?;
                    let store = match surface.profile_id.as_deref() {
                        Some(profile) => {
                            if RESETTING_PROFILES.with_borrow(|profiles| profiles.contains(profile)) {
                                return Err(IdeError::unavailable("Browser profile reset is already in progress"));
                            }
                            persistent_store(profile, mtm)?
                        }
                        None => unsafe { WKWebsiteDataStore::nonPersistentDataStore(mtm) },
                    };
                    let configuration = unsafe { WKWebViewConfiguration::new(mtm) };
                    unsafe {
                        configuration.setWebsiteDataStore(&store);
                        configuration.preferences().setJavaScriptCanOpenWindowsAutomatically(false);
                        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
                            WKUserScript::alloc(mtm),
                            &NSString::from_str(&OBSERVER),
                            WKUserScriptInjectionTime::AtDocumentStart,
                            true,
                        );
                        configuration.userContentController().addUserScript(&script);
                    }
                    let web =
                        unsafe { WKWebView::initWithFrame_configuration(WKWebView::alloc(mtm), rect, &configuration) };
                    let delegate = PreviewDelegate::new(surface.clone(), mtm);
                    unsafe {
                        web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
                        web.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
                    }
                    web.setIdentifier(Some(&NSString::from_str(&format!("{LABEL_PREFIX}{}", surface.target))));
                    web.setClipsToBounds(true);
                    web.setHidden(!bounds.visible);
                    let objects = NativeObjects { web, primary, delegate };
                    // Inserting a native sibling does not change Tauri's primary WebviewWindow classification.
                    parent.addSubview_positioned_relativeTo(
                        &objects.web,
                        NSWindowOrderingMode::Above,
                        Some(&objects.primary),
                    );
                    let mut slot = surface.view.lock();
                    if surface.closed.load(Ordering::Acquire) {
                        objects.remove();
                        return Err(IdeError::cancelled());
                    }
                    let view = NativeView { app: surface.app.clone(), target: surface.target.clone() };
                    VIEWS.with_borrow_mut(|views| {
                        views.insert(surface.target.clone(), objects.clone());
                    });
                    *slot = Some(view);
                    drop(slot);
                    if let Err(error) = objects.load(&url) {
                        VIEWS.with_borrow_mut(|views| {
                            views.remove(&surface.target);
                        });
                        objects.remove();
                        return Err(error);
                    }
                    Ok(())
                })();
                if tx.send(result).is_err() {
                    SURFACES.lock().remove(&surface.target);
                    surface.close();
                }
            })
            .map_err(native_error)?;
        tokio::time::timeout(Duration::from_secs(4), rx)
            .await
            .map_err(|_| IdeError::unavailable("Native browser creation timed out"))?
            .map_err(|_| unavailable())??;
        Ok(handle)
    }
    pub(super) fn with_webview(&self, callback: impl FnOnce(&WKWebView) + Send + 'static) -> IdeResult<()> {
        let target = self.target.clone();
        self.app
            .run_on_main_thread(move || {
                if let Ok(objects) = get(&target) {
                    callback(&objects.web);
                }
            })
            .map_err(native_error)
    }
    async fn call<T: Send + 'static>(
        &self,
        callback: impl FnOnce(&NativeObjects) -> IdeResult<T> + Send + 'static,
    ) -> IdeResult<T> {
        let target = self.target.clone();
        let (tx, rx) = oneshot::channel();
        self.app
            .run_on_main_thread(move || {
                if !tx.is_closed() {
                    let _ = tx.send(get(&target).and_then(|objects| callback(&objects)));
                }
            })
            .map_err(native_error)?;
        rx.await.map_err(|_| unavailable())?
    }
    pub(super) async fn navigate(&self, url: String, epoch: u64) -> IdeResult<()> {
        self.call(move |objects| {
            let surface = &objects.delegate.ivars().surface;
            surface.dispatch_observation(epoch, || {
                surface.requested(&url)?;
                objects.load(&url)
            })
        })
        .await
    }
    pub(super) async fn reload(&self, intended: String, epoch: u64) -> IdeResult<()> {
        self.call(move |objects| {
            let surface = &objects.delegate.ivars().surface;
            surface.dispatch_observation(epoch, || {
                let same_document = native_url(&objects.web).is_some_and(|url| url == intended);
                surface.requested(&intended)?;
                if same_document {
                    let navigation = unsafe { objects.web.reload() }.ok_or_else(unavailable)?;
                    objects.delegate.track(Some(&navigation));
                    Ok(())
                } else {
                    objects.load(&intended)
                }
            })
        })
        .await
    }
    pub(super) async fn history(&self, back: bool, surface: Arc<Surface>, epoch: u64) -> IdeResult<()> {
        self.call(move |objects| {
            surface.dispatch_observation(epoch, || {
                if unsafe { if back { !objects.web.canGoBack() } else { !objects.web.canGoForward() } } {
                    return Err(IdeError::invalid("Browser history has no matching entry"));
                }
                let url = surface.intended_url.lock().clone();
                surface.requested(&url)?;
                let navigation = unsafe { if back { objects.web.goBack() } else { objects.web.goForward() } }
                    .ok_or_else(unavailable)?;
                objects.delegate.track(Some(&navigation));
                Ok(())
            })
        })
        .await
    }
    pub(super) async fn set_bounds(&self, bounds: BrowserBounds) -> IdeResult<()> {
        self.call(move |objects| {
            let rect = frame(&objects.primary, &bounds)?;
            objects.web.setFrame(rect);
            objects.web.setHidden(!bounds.visible);
            if !bounds.visible {
                popup::close_parent(&objects.delegate.ivars().surface.target);
            }
            Ok(())
        })
        .await
    }
    pub(super) async fn set_focus(&self) -> IdeResult<()> {
        self.call(|objects| {
            if popup::focus_parent(&objects.delegate.ivars().surface.target) {
                return Ok(());
            }
            let window = objects.web.window().ok_or_else(unavailable)?;
            if objects.web.isHiddenOrHasHiddenAncestor() || !window.makeFirstResponder(Some(&*objects.web)) {
                return Err(IdeError::unavailable("Native browser could not receive focus"));
            }
            Ok(())
        })
        .await
    }
    pub(super) async fn set_zoom(&self, zoom: f64, epoch: u64) -> IdeResult<()> {
        self.call(move |objects| {
            objects.delegate.ivars().surface.dispatch_observation(epoch, || {
                unsafe { objects.web.setPageZoom(zoom) };
                Ok(())
            })
        })
        .await
    }
    pub(super) async fn evaluate(&self, expression: String, epoch: u64) -> IdeResult<String> {
        self.evaluate_guarded(expression, epoch, None).await
    }
    pub(super) async fn evaluate_guarded(
        &self,
        expression: String,
        epoch: u64,
        guard: Option<EngineInteractionGuard>,
    ) -> IdeResult<String> {
        if let Some(check) = &guard {
            check()?;
        }
        let surface = current(&self.target)?;
        let (tx, rx) = oneshot::channel();
        self.with_webview(move |web| {
            if tx.is_closed() {
                return;
            }
            let permitted = surface.validate_observation(epoch).and_then(|_| {
                if let Some(check) = &guard {
                    check()?;
                    if web.isHiddenOrHasHiddenAncestor() {
                        return Err(IdeError::unavailable("Show the Browser target before interacting with it"));
                    }
                }
                Ok(())
            });
            if let Err(error) = permitted {
                let _ = tx.send(Err(error));
                return;
            }
            let tx = Mutex::new(Some(tx));
            let handler = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
                let result = if let Err(error) = surface.validate_observation(epoch) {
                    Err(error)
                } else if error.is_null() {
                    unsafe { value.as_ref() }
                        .and_then(|value| value.downcast_ref::<NSString>())
                        .map(|value| value.to_string())
                        .ok_or_else(unavailable)
                        .and_then(|value| {
                            if value.len() <= MAX_REPLY {
                                Ok(value)
                            } else {
                                Err(IdeError::invalid("Browser observation is too large"))
                            }
                        })
                } else {
                    Err(IdeError::unavailable("Browser document is not ready for inspection"))
                };
                if let Some(tx) = tx.lock().take() {
                    let _ = tx.send(result);
                }
            });
            unsafe {
                web.evaluateJavaScript_completionHandler(
                    &NSString::from_str(&format!("JSON.stringify({expression})")),
                    Some(&handler),
                );
            }
        })?;
        tokio::time::timeout(Duration::from_secs(4), rx)
            .await
            .map_err(|_| IdeError::unavailable("Browser observation timed out"))?
            .map_err(|_| unavailable())?
    }
    pub(super) fn close(&self) -> IdeResult<()> {
        let target = self.target.clone();
        self.app
            .run_on_main_thread(move || {
                let objects = VIEWS.with_borrow_mut(|views| views.remove(&target));
                if let Some(objects) = objects {
                    objects.remove();
                }
            })
            .map_err(native_error)
    }
}

#[cfg(debug_assertions)]
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeBrowserDiagnostics {
    owner_window: String,
    primary_classified: bool,
    window_number: isize,
    registered_targets: Vec<String>,
    monitor_targets: Vec<String>,
    attached_surfaces: Vec<String>,
    data_stores: Vec<NativeBrowserStoreDiagnostics>,
    popups: Vec<popup::PopupDiagnostics>,
}

#[cfg(debug_assertions)]
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeBrowserStoreDiagnostics {
    target_id: String,
    profile_id: Option<String>,
    persistent: bool,
    native_identifier: Option<String>,
}

#[cfg(debug_assertions)]
pub async fn debug_native_state(app: AppHandle, owner: String) -> IdeResult<NativeBrowserDiagnostics> {
    let primary = app.get_webview_window(&owner).ok_or_else(unavailable)?;
    let (tx, rx) = oneshot::channel();
    primary
        .with_webview(move |native| {
            let result = (|| {
                let primary = unsafe { &*native.inner().cast::<NSView>() };
                let parent = unsafe { primary.superview() }.ok_or_else(unavailable)?;
                let mut attached_surfaces = parent
                    .subviews()
                    .iter()
                    .filter_map(|view| view.identifier().map(|value| value.to_string()))
                    .filter(|value| value.starts_with(LABEL_PREFIX))
                    .collect::<Vec<_>>();
                let mut registered_targets = VIEWS.with_borrow(|views| {
                    views
                        .iter()
                        .filter(|(_, objects)| objects.delegate.ivars().surface.owner == owner)
                        .map(|(target, _)| target.clone())
                        .collect::<Vec<_>>()
                });
                let mut data_stores = VIEWS.with_borrow(|views| {
                    views
                        .iter()
                        .filter(|(_, objects)| objects.delegate.ivars().surface.owner == owner)
                        .map(|(target, objects)| {
                            let store = unsafe { objects.web.configuration().websiteDataStore() };
                            NativeBrowserStoreDiagnostics {
                                target_id: target.clone(),
                                profile_id: objects.delegate.ivars().surface.profile_id.clone(),
                                persistent: unsafe { store.isPersistent() },
                                native_identifier: if persistence_supported() {
                                    unsafe { store.identifier() }
                                        .map(|id| id.UUIDString().to_string().to_ascii_lowercase())
                                } else {
                                    None
                                },
                            }
                        })
                        .collect::<Vec<_>>()
                });
                let mut monitor_targets = MONITORS.with_borrow(|monitors| {
                    monitors
                        .iter()
                        .filter(|(_, monitor)| monitor.owner == owner)
                        .map(|(target, _)| target.clone())
                        .collect::<Vec<_>>()
                });
                data_stores.sort_by(|left, right| left.target_id.cmp(&right.target_id));
                attached_surfaces.sort();
                registered_targets.sort();
                monitor_targets.sort();
                Ok(NativeBrowserDiagnostics {
                    popups: popup::diagnostics(&owner),
                    owner_window: owner,
                    primary_classified: true,
                    window_number: primary.window().ok_or_else(unavailable)?.windowNumber(),
                    registered_targets,
                    monitor_targets,
                    attached_surfaces,
                    data_stores,
                })
            })();
            let _ = tx.send(result);
        })
        .map_err(native_error)?;
    tokio::time::timeout(Duration::from_secs(4), rx)
        .await
        .map_err(|_| IdeError::unavailable("Native browser diagnostics timed out"))?
        .map_err(|_| unavailable())?
}

fn persistent_store(profile: &str, mtm: MainThreadMarker) -> IdeResult<Retained<WKWebsiteDataStore>> {
    let profile = persistent_profile(profile)?;
    let identifier = NSUUID::initWithUUIDString(NSUUID::alloc(), &NSString::from_str(&profile))
        .ok_or_else(|| IdeError::invalid("Invalid browser profile identifier"))?;
    Ok(unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&identifier, mtm) })
}

pub(super) async fn close_profile(app: AppHandle, profile: String) -> IdeResult<()> {
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        let monitors = MONITORS.with_borrow_mut(|monitors| {
            let targets = monitors
                .iter()
                .filter(|(_, monitor)| monitor.profile_id.as_deref() == Some(profile.as_str()))
                .map(|(target, _)| target.clone())
                .collect::<Vec<_>>();
            targets.into_iter().filter_map(|target| monitors.remove(&target)).collect::<Vec<_>>()
        });
        for monitor in monitors {
            unsafe { NSEvent::removeMonitor(&monitor.native) };
        }
        let views = VIEWS.with_borrow_mut(|views| {
            let targets = views
                .iter()
                .filter(|(_, objects)| objects.delegate.ivars().surface.profile_id.as_deref() == Some(profile.as_str()))
                .map(|(target, _)| target.clone())
                .collect::<Vec<_>>();
            targets.into_iter().filter_map(|target| views.remove(&target)).collect::<Vec<_>>()
        });
        for objects in views {
            objects.remove();
        }
        let _ = tx.send(Ok(()));
    })
    .map_err(native_error)?;
    // The profile lane must remain held until native detach and owned releases finish.
    rx.await.map_err(|_| unavailable())?
}

pub(super) async fn clear_data(app: AppHandle, profile: String) -> IdeResult<()> {
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        if tx.is_closed() {
            return;
        }
        let result = (|| {
            let mtm = MainThreadMarker::new().ok_or_else(unavailable)?;
            if RESETTING_PROFILES.with_borrow(|profiles| profiles.contains(&profile)) {
                return Err(IdeError::unavailable("Browser profile reset is already in progress"));
            }
            let pending = SURFACES.lock().values().any(|surface| {
                !surface.closed.load(Ordering::Acquire) && surface.profile_id.as_deref() == Some(profile.as_str())
            });
            let attached = VIEWS.with_borrow(|views| {
                views
                    .values()
                    .any(|objects| objects.delegate.ivars().surface.profile_id.as_deref() == Some(profile.as_str()))
            });
            let monitored = MONITORS.with_borrow(|monitors| {
                monitors.values().any(|monitor| monitor.profile_id.as_deref() == Some(profile.as_str()))
            });
            if pending || attached || monitored {
                return Err(IdeError::unavailable("Browser profile is still in use"));
            }
            persistent_store(&profile, mtm)
        })();
        let store = match result {
            Ok(store) => store,
            Err(error) => {
                let _ = tx.send(Err(error));
                return;
            }
        };
        RESETTING_PROFILES.with_borrow_mut(|profiles| {
            profiles.insert(profile.clone());
        });
        let pending = RefCell::new(Some((tx, store.clone())));
        let handler = block2::RcBlock::new(move || {
            if let Some((tx, _store)) = pending.borrow_mut().take() {
                RESETTING_PROFILES.with_borrow_mut(|profiles| {
                    profiles.remove(&profile);
                });
                let _ = tx.send(Ok(()));
            }
        });
        let mtm = MainThreadMarker::new().expect("WebKit main thread");
        unsafe {
            let types = WKWebsiteDataStore::allWebsiteDataTypes(mtm);
            store.removeDataOfTypes_modifiedSince_completionHandler(&types, &NSDate::distantPast(), &handler);
        }
    })
    .map_err(native_error)?;
    // Caller cancellation must not release the domain profile lane before WebKit's completion.
    rx.await.map_err(|_| unavailable())?
}
