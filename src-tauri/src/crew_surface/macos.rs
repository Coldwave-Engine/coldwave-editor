use super::*;
use objc2::{
    DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send,
    rc::Retained,
    runtime::{AnyObject, Bool, NSObject, ProtocolObject},
};
use objc2_app_kit::{
    NSAlert, NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSOpenPanel, NSSavePanel, NSTextField,
    NSUserInterfaceItemIdentification, NSView, NSWindowOrderingMode,
};
use objc2_foundation::{
    NSArray, NSData, NSError, NSHTTPURLResponse, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURL,
    NSURLRequest, NSURLResponse, NSUUID,
};
use objc2_web_kit::{
    WKContentWorld, WKDownload, WKDownloadDelegate, WKFrameInfo, WKNavigation, WKNavigationAction,
    WKNavigationActionPolicy, WKNavigationDelegate, WKNavigationResponse, WKNavigationResponsePolicy, WKNavigationType,
    WKOpenPanelParameters, WKUIDelegate, WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration,
    WKWebsiteDataStore, WKWindowFeatures,
};
use std::{cell::RefCell, ptr::NonNull, time::Duration};
use tauri_plugin_opener::OpenerExt;

thread_local! { static VIEWS: RefCell<HashMap<u64, Objects>> = RefCell::default(); }
#[derive(Clone)]
struct Objects {
    web: Retained<WKWebView>,
    primary: Retained<NSView>,
    delegate: Retained<CrewDelegate>,
    monitor: Retained<AnyObject>,
}
struct DelegateState {
    session: Arc<Session>,
    downloads: RefCell<Vec<Retained<WKDownload>>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = DelegateState]
    struct CrewDelegate;

    unsafe impl NSObjectProtocol for CrewDelegate {}
    unsafe impl WKNavigationDelegate for CrewDelegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn action(
            &self,
            web: &WKWebView,
            action: &WKNavigationAction,
            handler: &block2::Block<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let session = &self.ivars().session;
            let request = unsafe { action.request() };
            let url = request.URL().and_then(|u| u.absoluteString()).map(|u| u.to_string()).unwrap_or_default();
            let frame = unsafe { action.targetFrame() };
            let own = policy::internal(&url);
            let blob = url.starts_with(&format!("blob:{}/", policy::origin()));
            let active = session.valid();
            let decision = if active && (own || blob) && unsafe { action.shouldPerformDownload() } {
                WKNavigationActionPolicy::Download
            } else if active && own && frame.is_some() {
                WKNavigationActionPolicy::Allow
            } else {
                if active && frame.is_none() && own {
                    unsafe { web.loadRequest(&request) };
                } else if active
                    && policy::external(&url)
                    && frame.as_ref().is_none_or(|f| unsafe { f.isMainFrame() })
                    && (unsafe { action.navigationType() } == WKNavigationType::LinkActivated
                        || frame.is_none()
                            && unsafe { action.sourceFrame() }.is_some_and(|f| unsafe { f.isMainFrame() })
                            && session.activation.lock().take().is_some_and(|at| at.elapsed() < Duration::from_secs(1)))
                {
                    let _ = session.app.opener().open_url(url, None::<&str>);
                }
                WKNavigationActionPolicy::Cancel
            };
            handler.call((decision,));
        }
        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn response(
            &self,
            _web: &WKWebView,
            response: &WKNavigationResponse,
            handler: &block2::Block<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let native = unsafe { response.response() };
            let url = native.URL().and_then(|u| u.absoluteString()).map(|u| u.to_string()).unwrap_or_default();
            let attachment = native
                .downcast_ref::<NSHTTPURLResponse>()
                .and_then(|r| r.valueForHTTPHeaderField(&NSString::from_str("Content-Disposition")))
                .is_some_and(|v| v.to_string().to_ascii_lowercase().contains("attachment"));
            let own = policy::internal(&url) || url.starts_with(&format!("blob:{}/", policy::origin()));
            handler.call((if !self.ivars().session.valid() || !own {
                WKNavigationResponsePolicy::Cancel
            } else if attachment || !unsafe { response.canShowMIMEType() } {
                WKNavigationResponsePolicy::Download
            } else {
                WKNavigationResponsePolicy::Allow
            },));
        }
        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn start(&self, _web: &WKWebView, _navigation: Option<&WKNavigation>) {
            self.ivars().session.update(CrewState::Loading);
        }
        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn fail_start(&self, _web: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            if error.code() != -999 {
                self.ivars().session.update(CrewState::Error);
            }
        }
        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn fail(&self, _web: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            if error.code() != -999 {
                self.ivars().session.update(CrewState::Error);
            }
        }
        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn terminated(&self, web: &WKWebView) {
            web.setHidden(true);
            self.ivars().session.update(CrewState::Error);
        }
        #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
        fn action_download(&self, _web: &WKWebView, _action: &WKNavigationAction, download: &WKDownload) {
            self.download(download);
        }
        #[unsafe(method(webView:navigationResponse:didBecomeDownload:))]
        fn response_download(&self, _web: &WKWebView, _response: &WKNavigationResponse, download: &WKDownload) {
            self.download(download);
        }
    }
    unsafe impl WKDownloadDelegate for CrewDelegate {
        #[unsafe(method(download:decideDestinationUsingResponse:suggestedFilename:completionHandler:))]
        fn destination(
            &self,
            _download: &WKDownload,
            _response: &NSURLResponse,
            filename: &NSString,
            handler: &block2::Block<dyn Fn(*mut NSURL)>,
        ) {
            let panel = NSSavePanel::savePanel(self.mtm());
            let name = std::path::Path::new(&filename.to_string())
                .file_name()
                .map(|v| v.to_string_lossy().into_owned())
                .unwrap_or_else(|| "download".into());
            panel.setNameFieldStringValue(&NSString::from_str(&name));
            let handler = handler.copy();
            let chosen = panel.clone();
            let session = self.ivars().session.clone();
            panel.beginWithCompletionHandler(&block2::RcBlock::new(move |response| {
                let url = (response == 1 && session.valid()).then(|| chosen.URL()).flatten();
                handler.call((url.as_deref().map_or(std::ptr::null_mut(), |u| u as *const NSURL as *mut NSURL),));
            }));
        }
        #[unsafe(method(downloadDidFinish:))]
        fn finished(&self, download: &WKDownload) {
            self.ivars().downloads.borrow_mut().retain(|d| &**d != download);
        }
        #[unsafe(method(download:didFailWithError:resumeData:))]
        fn download_failed(&self, download: &WKDownload, _error: &NSError, _data: Option<&NSData>) {
            self.ivars().downloads.borrow_mut().retain(|d| &**d != download);
        }
    }
    unsafe impl WKUIDelegate for CrewDelegate {
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn popup(
            &self,
            _web: &WKWebView,
            _configuration: &WKWebViewConfiguration,
            _action: &WKNavigationAction,
            _features: &WKWindowFeatures,
        ) -> Option<Retained<WKWebView>> {
            None
        }
        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn upload(
            &self,
            web: &WKWebView,
            parameters: &WKOpenPanelParameters,
            _frame: &WKFrameInfo,
            handler: &block2::Block<dyn Fn(*mut NSArray<NSURL>)>,
        ) {
            let Some(window) = web.window() else {
                handler.call((std::ptr::null_mut(),));
                return;
            };
            let panel = NSOpenPanel::openPanel(self.mtm());
            panel.setCanChooseFiles(true);
            panel.setCanChooseDirectories(unsafe { parameters.allowsDirectories() });
            panel.setAllowsMultipleSelection(unsafe { parameters.allowsMultipleSelection() });
            let handler = handler.copy();
            let chosen = panel.clone();
            let session = self.ivars().session.clone();
            panel.beginSheetModalForWindow_completionHandler(
                &window,
                &block2::RcBlock::new(move |response| {
                    let urls = (response == 1 && session.valid()).then(|| chosen.URLs());
                    handler.call((urls
                        .as_deref()
                        .map_or(std::ptr::null_mut(), |v| v as *const NSArray<NSURL> as *mut NSArray<NSURL>),));
                }),
            );
        }
        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn alert(&self, web: &WKWebView, message: &NSString, _frame: &WKFrameInfo, handler: &block2::Block<dyn Fn()>) {
            let handler = handler.copy();
            self.dialog(web, message, false, None, move |_, _| handler.call(()));
        }
        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn confirm(
            &self,
            web: &WKWebView,
            message: &NSString,
            _frame: &WKFrameInfo,
            handler: &block2::Block<dyn Fn(Bool)>,
        ) {
            let handler = handler.copy();
            self.dialog(web, message, true, None, move |ok, _| handler.call((Bool::new(ok),)));
        }
        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn prompt(
            &self,
            web: &WKWebView,
            message: &NSString,
            value: Option<&NSString>,
            _frame: &WKFrameInfo,
            handler: &block2::Block<dyn Fn(*mut NSString)>,
        ) {
            let handler = handler.copy();
            self.dialog(
                web,
                message,
                true,
                Some(value.map(|s| s.to_string()).unwrap_or_default()),
                move |ok, value| {
                    let value = ok.then(|| NSString::from_str(value.as_deref().unwrap_or_default()));
                    handler.call((value
                        .as_deref()
                        .map_or(std::ptr::null_mut(), |v| v as *const NSString as *mut NSString),));
                },
            );
        }
    }
);

impl CrewDelegate {
    fn new(session: Arc<Session>, mtm: MainThreadMarker) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(DelegateState { session, downloads: RefCell::default() });
        unsafe { msg_send![super(this), init] }
    }
    fn download(&self, download: &WKDownload) {
        if !self.ivars().session.valid() {
            unsafe { download.cancel(None) };
            return;
        }
        unsafe { download.setDelegate(Some(ProtocolObject::from_ref(self))) };
        if let Some(download) = unsafe { Retained::retain(download as *const WKDownload as *mut WKDownload) } {
            self.ivars().downloads.borrow_mut().push(download);
        }
    }
    fn dialog(
        &self,
        web: &WKWebView,
        message: &NSString,
        cancel: bool,
        value: Option<String>,
        done: impl Fn(bool, Option<String>) + 'static,
    ) {
        let Some(window) = web.window() else {
            done(false, None);
            return;
        };
        let alert = NSAlert::new(self.mtm());
        alert.setMessageText(&NSString::from_str("Crew"));
        alert.setInformativeText(message);
        alert.addButtonWithTitle(&NSString::from_str("OK"));
        if cancel {
            alert.addButtonWithTitle(&NSString::from_str("Cancel"));
        }
        let field = value.map(|value| {
            let field = NSTextField::initWithFrame(
                NSTextField::alloc(self.mtm()),
                NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(320.0, 26.0)),
            );
            field.setStringValue(&NSString::from_str(&value));
            alert.setAccessoryView(Some(&field));
            field
        });
        let session = self.ivars().session.clone();
        alert.beginSheetModalForWindow_completionHandler(
            &window,
            Some(&block2::RcBlock::new(move |response| {
                done(response == 1000 && session.valid(), field.as_ref().map(|f| f.stringValue().to_string()));
            })),
        );
    }
}

fn shortcuts(web: &WKWebView, primary: &NSView, session: Arc<Session>) -> Option<Retained<AnyObject>> {
    let web = unsafe { Retained::retain(web as *const WKWebView as *mut WKWebView) }?;
    let primary = unsafe { Retained::retain(primary as *const NSView as *mut NSView) }?;
    let handler = block2::RcBlock::new(move |event: NonNull<NSEvent>| {
        let event = unsafe { event.as_ref() };
        let pass = event as *const NSEvent as *mut NSEvent;
        if !session.valid() || web.isHiddenOrHasHiddenAncestor() {
            return pass;
        }
        let Some(mtm) = MainThreadMarker::new() else { return pass };
        let Some(window) = web.window() else { return pass };
        if event.window(mtm).is_none_or(|w| w != window) {
            return pass;
        }
        if event.r#type() != NSEventType::KeyDown {
            let point = web.convertPoint_fromView(event.locationInWindow(), None);
            let size = web.bounds().size;
            if point.x >= 0.0 && point.y >= 0.0 && point.x < size.width && point.y < size.height {
                *session.activation.lock() = Some(std::time::Instant::now());
            }
            return pass;
        }
        if !window.firstResponder().and_then(|r| r.downcast::<NSView>().ok()).is_some_and(|v| v.isDescendantOf(&web)) {
            return pass;
        }
        let flags = event.modifierFlags();
        let key = event.charactersIgnoringModifiers().map(|s| s.to_string().to_lowercase()).unwrap_or_default();
        if matches!(key.as_str(), "\r" | " ") {
            *session.activation.lock() = Some(std::time::Instant::now());
        }
        // Preserve native editing; send IDE tab/navigation shortcuts through its normal keymap.
        let reserved = flags.contains(NSEventModifierFlags::Command)
            && (matches!(key.as_str(), "w" | "," | "o" | "p" | "e")
                || flags.contains(NSEventModifierFlags::Shift) && matches!(key.as_str(), "a" | "f"))
            || flags.contains(NSEventModifierFlags::Control) && key == "\t";
        if reserved {
            window.makeFirstResponder(Some(&primary));
            primary.keyDown(event);
            std::ptr::null_mut()
        } else {
            pass
        }
    });
    unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(
            NSEventMask::KeyDown | NSEventMask::LeftMouseUp | NSEventMask::OtherMouseUp,
            &handler,
        )
    }
}

fn frame(primary: &NSView, bounds: &CrewBounds) -> IdeResult<NSRect> {
    let zoom = primary.downcast_ref::<WKWebView>().map_or(1.0, |w| unsafe { w.pageZoom() });
    let bounds = CrewBounds {
        x: bounds.x * zoom,
        y: bounds.y * zoom,
        width: bounds.width * zoom,
        height: bounds.height * zoom,
        visible: bounds.visible,
    };
    let size = primary.bounds().size;
    if !bounds.valid() || bounds.x + bounds.width > size.width + 1.0 || bounds.y + bounds.height > size.height + 1.0 {
        return Err(IdeError::invalid("Crew bounds exceed the owner window"));
    }
    let rect = NSRect::new(
        NSPoint::new(bounds.x, if primary.isFlipped() { bounds.y } else { size.height - bounds.y - bounds.height }),
        NSSize::new(bounds.width, bounds.height),
    );
    Ok(primary.convertRect_toView(rect, unsafe { primary.superview() }.as_deref()))
}
fn load(web: &WKWebView, url: &str) -> IdeResult<()> {
    let url = NSURL::URLWithString(&NSString::from_str(url)).ok_or_else(unavailable)?;
    unsafe { web.loadRequest(&NSURLRequest::requestWithURL(&url)) }.ok_or_else(unavailable)?;
    Ok(())
}
async fn call<T: Send + 'static>(
    session: &Session,
    f: impl FnOnce(Objects) -> IdeResult<T> + Send + 'static,
) -> IdeResult<T> {
    let id = session.id;
    let (tx, rx) = oneshot::channel();
    session
        .app
        .run_on_main_thread(move || {
            let objects = VIEWS.with_borrow(|v| v.get(&id).cloned());
            if !tx.is_closed() {
                let _ = tx.send(
                    objects
                        .filter(|objects| objects.delegate.ivars().session.valid())
                        .ok_or_else(unavailable)
                        .and_then(f),
                );
            }
        })
        .map_err(|_| unavailable())?;
    rx.await.map_err(|_| unavailable())?
}
pub(super) async fn create(session: Arc<Session>) -> IdeResult<()> {
    let window = session.app.get_webview_window(&session.owner).ok_or_else(unavailable)?;
    let (tx, rx) = oneshot::channel();
    window
        .with_webview(move |native| {
            let result = (|| {
                if !session.valid() {
                    return Err(unavailable());
                }
                let mtm = MainThreadMarker::new().ok_or_else(unavailable)?;
                let primary = unsafe { Retained::retain(native.inner().cast::<NSView>()) }.ok_or_else(unavailable)?;
                let parent = unsafe { primary.superview() }.ok_or_else(unavailable)?;
                let bytes = ide_web::crew::storage_id(&session.app.config().identifier, &policy::origin());
                let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
                let uuid = format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..]);
                let identifier = NSUUID::from_string(&NSString::from_str(&uuid)).ok_or_else(unavailable)?;
                let store = unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&identifier, mtm) };
                let config = unsafe { WKWebViewConfiguration::new(mtm) };
                unsafe {
                    config.setWebsiteDataStore(&store);
                    config.preferences().setJavaScriptCanOpenWindowsAutomatically(false);
                    let source = surface_initialization(&session);
                    let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
                        WKUserScript::alloc(mtm),
                        &NSString::from_str(&source),
                        WKUserScriptInjectionTime::AtDocumentStart,
                        true,
                    );
                    config.userContentController().addUserScript(&script);
                }
                let web = unsafe {
                    WKWebView::initWithFrame_configuration(
                        WKWebView::alloc(mtm),
                        NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1.0, 1.0)),
                        &config,
                    )
                };
                let delegate = CrewDelegate::new(session.clone(), mtm);
                unsafe {
                    web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
                    web.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
                    web.setAllowsLinkPreview(false);
                }
                web.setIdentifier(Some(&NSString::from_str(&format!("crew-surface-{}", session.id))));
                web.setClipsToBounds(true);
                web.setHidden(true);
                parent.addSubview_positioned_relativeTo(&web, NSWindowOrderingMode::Above, Some(&primary));
                load(&web, &session.path.lock())?;
                let monitor = shortcuts(&web, &primary, session.clone()).ok_or_else(unavailable)?;
                VIEWS.with_borrow_mut(|v| v.insert(session.id, Objects { web, primary, delegate, monitor }));
                Ok(())
            })();
            let _ = tx.send(result);
        })
        .map_err(|_| unavailable())?;
    rx.await.map_err(|_| unavailable())?
}
pub(super) async fn layout(session: &Session, bounds: CrewBounds) -> IdeResult<()> {
    call(session, move |o| {
        if !bounds.visible {
            o.web.setHidden(true);
            return Ok(());
        }
        o.web.setFrame(frame(&o.primary, &bounds)?);
        if let Some(primary) = o.primary.downcast_ref::<WKWebView>() {
            unsafe {
                o.web.setPageZoom(primary.pageZoom());
            }
        }
        o.web.setHidden(false);
        Ok(())
    })
    .await
}
pub(super) async fn focus(session: &Session) -> IdeResult<()> {
    call(session, |o| {
        if !o.web.isHiddenOrHasHiddenAncestor()
            && let Some(window) = o.web.window()
        {
            window.makeFirstResponder(Some(&o.web));
        }
        Ok(())
    })
    .await
}

pub(super) async fn theme(session: &Session) -> IdeResult<()> {
    let source = surface_initialization(session);
    let update = format!(
        "{};window.__coldwaveCrewAccount?.setManaged({})",
        theme_script(session),
        session.account_controls.load(Ordering::Acquire)
    );
    call(session, move |o| {
        let mtm = MainThreadMarker::new().ok_or_else(unavailable)?;
        unsafe {
            let controller = o.web.configuration().userContentController();
            controller.removeAllUserScripts();
            let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
                WKUserScript::alloc(mtm),
                &NSString::from_str(&source),
                WKUserScriptInjectionTime::AtDocumentStart,
                true,
            );
            controller.addUserScript(&script);
            o.web.evaluateJavaScript_completionHandler(&NSString::from_str(&update), None);
        }
        Ok(())
    })
    .await
}
pub(super) async fn navigate(session: &Session, url: String) -> IdeResult<()> {
    if !policy::internal(&url) {
        return Err(unavailable());
    }
    call(session, move |o| {
        o.web.setHidden(true);
        load(&o.web, &url)
    })
    .await
}
pub(super) async fn sign_out(session: &Session) -> IdeResult<()> {
    let source = "return JSON.stringify(await window.__coldwaveCrewAccount?.signOut() === true)";
    let (tx, rx) = oneshot::channel();
    call(session, move |o| {
        let url = unsafe { o.web.URL() }.and_then(|u| u.absoluteString()).map(|u| u.to_string()).unwrap_or_default();
        if !policy::internal(&url) {
            return Err(unavailable());
        }
        let tx = Mutex::new(Some(tx));
        let handler = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let success = error.is_null()
                && unsafe { value.as_ref() }
                    .and_then(|v| v.downcast_ref::<NSString>())
                    .is_some_and(|v| v.to_string() == "true");
            if let Some(tx) = tx.lock().take() {
                let _ = tx.send(success);
            }
        });
        let mtm = MainThreadMarker::new().ok_or_else(unavailable)?;
        unsafe {
            o.web.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(source),
                None,
                None,
                &WKContentWorld::pageWorld(mtm),
                Some(&handler),
            );
        }
        Ok(())
    })
    .await?;
    let success = tokio::time::timeout(Duration::from_secs(10), rx)
        .await
        .map_err(|_| unavailable())?
        .map_err(|_| unavailable())?;
    if !session.valid() || !success {
        return Err(unavailable());
    }
    Ok(())
}
pub(super) async fn chat(session: &Session, source: String) -> IdeResult<String> {
    let (tx, rx) = oneshot::channel();
    call(session, move |o| {
        let url = unsafe { o.web.URL() }.and_then(|u| u.absoluteString()).map(|u| u.to_string()).unwrap_or_default();
        if !policy::internal(&url) {
            return Err(unavailable());
        }
        let tx = Mutex::new(Some(tx));
        let handler = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let result = if error.is_null() {
                unsafe { value.as_ref() }
                    .and_then(|v| v.downcast_ref::<NSString>())
                    .map(|v| v.to_string())
                    .filter(|value| value.len() <= chat::MAX_RESPONSE_BYTES)
            } else {
                None
            };
            if let Some(tx) = tx.lock().take() {
                let _ = tx.send(result);
            }
        });
        let mtm = MainThreadMarker::new().ok_or_else(unavailable)?;
        unsafe {
            o.web.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&source),
                None,
                None,
                &WKContentWorld::pageWorld(mtm),
                Some(&handler),
            );
        }
        Ok(())
    })
    .await?;
    tokio::time::timeout(Duration::from_secs(28), rx)
        .await
        .map_err(|_| unavailable())?
        .map_err(|_| unavailable())?
        .ok_or_else(unavailable)
}

pub(super) async fn probe(session: &Session) -> IdeResult<CrewStatus> {
    let managed = session.account_controls.load(Ordering::Acquire);
    if session.status.lock().state == CrewState::Error {
        return Err(unavailable());
    }
    let (tx, rx) = oneshot::channel();
    call(session, move |o| {
        let url = unsafe { o.web.URL() }.and_then(|u| u.absoluteString()).map(|u| u.to_string()).unwrap_or_default();
        if !policy::internal(&url) {
            return Err(unavailable());
        }
        if let Ok(parsed) = tauri::Url::parse(&url)
            && parsed.path() != "/login"
            && !parsed.path().starts_with("/api/")
        {
            *o.delegate.ivars().session.path.lock() = url;
        }
        let tx = Mutex::new(Some(tx));
        let handler = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let status = if error.is_null() {
                unsafe { value.as_ref() }
                    .and_then(|v| v.downcast_ref::<NSString>())
                    .and_then(|v| serde_json::from_str::<CrewStatus>(&v.to_string()).ok())
            } else {
                None
            };
            if let Some(tx) = tx.lock().take() {
                let _ = tx.send(status);
            }
        });
        unsafe {
            o.web.evaluateJavaScript_completionHandler(
                &NSString::from_str(&format!(
                    "window.__coldwaveCrewAccount?.setManaged({managed});JSON.stringify(window.__coldwaveCrewState)"
                )),
                Some(&handler),
            );
        }
        Ok(())
    })
    .await?;
    tokio::time::timeout(Duration::from_secs(3), rx)
        .await
        .map_err(|_| unavailable())?
        .map_err(|_| unavailable())?
        .ok_or_else(unavailable)
}
pub(super) fn close(session: &Session) {
    let id = session.id;
    let _ = session.app.run_on_main_thread(move || {
        if let Some(o) = VIEWS.with_borrow_mut(|v| v.remove(&id)) {
            unsafe { NSEvent::removeMonitor(&o.monitor) };
            for download in o.delegate.ivars().downloads.borrow_mut().drain(..) {
                unsafe { download.cancel(None) };
            }
            unsafe {
                o.web.stopLoading();
                o.web.setNavigationDelegate(None);
                o.web.setUIDelegate(None);
            }
            o.web.removeFromSuperview();
        }
    });
}

#[cfg(debug_assertions)]
pub(super) async fn diagnostics(session: &Session) -> IdeResult<serde_json::Value> {
    let (tx, rx) = oneshot::channel();
    call(session, move |o| {
        let frame = o.web.frame();
        let result = serde_json::json!({
            "surfaceId": o.delegate.ivars().session.id,
            "visible": !o.web.isHiddenOrHasHiddenAncestor(),
            "x": frame.origin.x, "y": frame.origin.y,
            "width": frame.size.width, "height": frame.size.height,
        });
        let tx = Mutex::new(Some(tx));
        let handler = block2::RcBlock::new(move |value: *mut AnyObject, _error: *mut NSError| {
            let inspection = unsafe { value.as_ref() }.and_then(|v| v.downcast_ref::<NSString>())
                .and_then(|v| serde_json::from_str::<serde_json::Value>(&v.to_string()).ok());
            if let Some(tx) = tx.lock().take() {
                let mut result = result.clone();
                if let Some(inspection) = inspection {
                    for key in ["isolated", "theme", "document", "accountFooterVisible", "accountControlsManaged"] { result[key] = inspection[key].clone(); }
                }
                let _ = tx.send(result);
            }
        });
        unsafe { o.web.evaluateJavaScript_completionHandler(&NSString::from_str(
            "JSON.stringify({isolated:typeof window.__TAURI_INTERNALS__==='undefined' && typeof window.__TAURI__==='undefined' && !window.webkit?.messageHandlers?.ipc,theme:document.documentElement.dataset.theme==='dark'?'dark':'light',document:performance.timeOrigin,accountFooterVisible:[...document.querySelectorAll('aside.sb > .sb-foot')].some(n=>n.getClientRects().length>0 && getComputedStyle(n).visibility!=='hidden'),accountControlsManaged:window.__coldwaveCrewAccount?.managed===true})"
        ), Some(&handler)); }
        Ok(())
    }).await?;
    tokio::time::timeout(Duration::from_secs(3), rx).await.map_err(|_| unavailable())?.map_err(|_| unavailable())
}

#[cfg(debug_assertions)]
pub(super) async fn screenshot(session: &Session) -> IdeResult<String> {
    use base64::Engine;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::NSDictionary;
    let (tx, rx) = oneshot::channel();
    call(session, move |o| {
        if o.web.isHiddenOrHasHiddenAncestor() {
            return Err(unavailable());
        }
        let tx = Mutex::new(Some(tx));
        let handler = block2::RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
            let result = (|| {
                if !error.is_null() {
                    return Err(unavailable());
                }
                let image = unsafe { image.as_ref() }.ok_or_else(unavailable)?;
                let tiff = image.TIFFRepresentation().ok_or_else(unavailable)?;
                let bitmap = NSBitmapImageRep::imageRepWithData(&tiff).ok_or_else(unavailable)?;
                let png = unsafe {
                    bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
                }
                .ok_or_else(unavailable)?;
                Ok(base64::engine::general_purpose::STANDARD.encode(png.to_vec()))
            })();
            if let Some(tx) = tx.lock().take() {
                let _ = tx.send(result);
            }
        });
        unsafe {
            o.web.takeSnapshotWithConfiguration_completionHandler(None, &handler);
        }
        Ok(())
    })
    .await?;
    tokio::time::timeout(Duration::from_secs(10), rx).await.map_err(|_| unavailable())?.map_err(|_| unavailable())?
}
