use super::{Config, Input, lifecycle::Authority, respond};
use ide_web::{
    crew,
    crew_chat::{self as chat, CrewChatRequest, CrewChatScope},
    crew_connector::{self as wire, Command, Reply},
    crew_surface::{self as policy, CrewState, CrewStatus},
};
use objc2::{
    DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send,
    rc::{Retained, autoreleasepool},
    runtime::{AnyObject, NSObject, ProtocolObject},
    sel,
};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationPolicy, NSAutoresizingMaskOptions, NSBackingStoreType, NSEventMask, NSMenu,
    NSMenuItem, NSWindow, NSWindowDelegate, NSWindowStyleMask,
};
use objc2_foundation::{
    NSBundle, NSDate, NSDefaultRunLoopMode, NSError, NSNotification, NSObjectProtocol, NSPoint, NSRect, NSSize,
    NSString, NSURL, NSURLRequest, NSUUID,
};
use objc2_web_kit::{
    WKContentWorld, WKNavigation, WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate,
    WKNavigationResponse, WKNavigationResponsePolicy, WKUserScript, WKUserScriptInjectionTime, WKWebView,
    WKWebViewConfiguration, WKWebsiteDataStore,
};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    time::{Duration, Instant},
};

struct NavigationState {
    id: u64,
    auth: bool,
    closed: Arc<AtomicBool>,
    events: Sender<Event>,
}
define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = NavigationState]
    struct Navigation;
    unsafe impl NSObjectProtocol for Navigation {}
    unsafe impl NSWindowDelegate for Navigation {
        #[unsafe(method(windowWillClose:))]
        fn window_will_close(&self, _: &NSNotification) {
            self.ivars().closed.store(true, Ordering::Release);
            let _ = self.ivars().events.send(Event::Closed(self.ivars().id));
        }
    }
    unsafe impl WKNavigationDelegate for Navigation {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn action(
            &self,
            _: &WKWebView,
            action: &WKNavigationAction,
            completion: &block2::Block<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let url = unsafe { action.request() }
                .URL()
                .and_then(|u| u.absoluteString())
                .map(|s| s.to_string())
                .unwrap_or_default();
            let allowed = !self.ivars().closed.load(Ordering::Acquire)
                && unsafe { action.targetFrame() }.is_some()
                && if self.ivars().auth {
                    crew::navigation_allowed(&policy::origin(), &url)
                } else {
                    policy::internal(&url)
                };
            completion
                .call((if allowed { WKNavigationActionPolicy::Allow } else { WKNavigationActionPolicy::Cancel },));
        }
        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn response(
            &self,
            _: &WKWebView,
            response: &WKNavigationResponse,
            completion: &block2::Block<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let url = unsafe { response.response() }
                .URL()
                .and_then(|u| u.absoluteString())
                .map(|s| s.to_string())
                .unwrap_or_default();
            let allowed = !self.ivars().closed.load(Ordering::Acquire)
                && unsafe { response.canShowMIMEType() }
                && if self.ivars().auth {
                    crew::navigation_allowed(&policy::origin(), &url)
                } else {
                    policy::internal(&url)
                };
            completion.call((if allowed {
                WKNavigationResponsePolicy::Allow
            } else {
                WKNavigationResponsePolicy::Cancel
            },));
        }
        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed(&self, _: &WKWebView, _: Option<&WKNavigation>, error: &NSError) {
            if error.code() != -999 {
                let _ = self.ivars().events.send(Event::Failed(self.ivars().id));
            }
        }
        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed_load(&self, _: &WKWebView, _: Option<&WKNavigation>, error: &NSError) {
            self.failed_load_event(error);
        }
        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn terminated(&self, _: &WKWebView) {
            let _ = self.ivars().events.send(Event::Failed(self.ivars().id));
        }
    }
);
impl Navigation {
    fn new(
        id: u64,
        auth: bool,
        closed: Arc<AtomicBool>,
        events: Sender<Event>,
        mtm: MainThreadMarker,
    ) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(NavigationState { id, auth, closed, events });
        unsafe { msg_send![super(this), init] }
    }
    fn failed_load_event(&self, error: &NSError) {
        if error.code() != -999 {
            let _ = self.ivars().events.send(Event::Failed(self.ivars().id));
        }
    }
}
struct View {
    id: u64,
    closed: Arc<AtomicBool>,
    web: Retained<WKWebView>,
    _delegate: Retained<Navigation>,
}
impl Drop for View {
    fn drop(&mut self) {
        self.closed.store(true, Ordering::Release);
        unsafe {
            self.web.stopLoading();
        }
    }
}
struct Auth {
    view: View,
    window: Retained<NSWindow>,
}
impl Drop for Auth {
    fn drop(&mut self) {
        self.window.setDelegate(None);
        self.window.close();
    }
}
enum Event {
    Evaluated { id: u64, value: Option<String> },
    Failed(u64),
    Closed(u64),
}
enum Operation {
    Probe(bool),
    Chat(CrewChatScope, Box<CrewChatRequest>),
    Disconnect,
}
struct Pending {
    id: u64,
    epoch: u64,
    since: Instant,
    operation: Operation,
}
struct Session {
    config: Config,
    store: Retained<WKWebsiteDataStore>,
    transport: View,
    auth: Option<Auth>,
    events: Sender<Event>,
    closed: Arc<AtomicBool>,
    authority: Authority,
    started: Option<Instant>,
    pending: Option<Pending>,
    last_request: u64,
    next_view: u64,
}
fn load(web: &WKWebView, path: &str) -> Result<(), &'static str> {
    let value = policy::page(path).map_err(|_| "Invalid Crew destination.")?;
    let url = NSURL::URLWithString(&NSString::from_str(&value)).ok_or("Invalid Crew destination.")?;
    unsafe { web.loadRequest(&NSURLRequest::requestWithURL(&url)) }.ok_or("Could not load Crew.")?;
    Ok(())
}
fn view(store: &WKWebsiteDataStore, auth: bool, id: u64, events: Sender<Event>, mtm: MainThreadMarker) -> View {
    let config = unsafe { WKWebViewConfiguration::new(mtm) };
    unsafe {
        config.setWebsiteDataStore(store);
        config.preferences().setJavaScriptCanOpenWindowsAutomatically(false);
        let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly(
            WKUserScript::alloc(mtm),
            &NSString::from_str(&wire::initialization()),
            WKUserScriptInjectionTime::AtDocumentStart,
            true,
        );
        config.userContentController().addUserScript(&script);
    }
    let web = unsafe {
        WKWebView::initWithFrame_configuration(
            WKWebView::alloc(mtm),
            NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(880.0, 760.0)),
            &config,
        )
    };
    let closed = Arc::new(AtomicBool::new(false));
    let delegate = Navigation::new(id, auth, closed.clone(), events, mtm);
    unsafe {
        web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        web.setAllowsLinkPreview(false);
    }
    View { id, closed, web, _delegate: delegate }
}
fn evaluate(web: &WKWebView, source: &str, id: u64, events: Sender<Event>, mtm: MainThreadMarker) {
    let callback = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
        let value = error
            .is_null()
            .then(|| unsafe { value.as_ref() }.and_then(|v| v.downcast_ref::<NSString>()).map(|v| v.to_string()))
            .flatten()
            .filter(|text| text.len() <= chat::MAX_RESPONSE_BYTES);
        let _ = events.send(Event::Evaluated { id, value });
    });
    unsafe {
        web.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
            &NSString::from_str(source),
            None,
            None,
            &WKContentWorld::pageWorld(mtm),
            Some(&callback),
        );
    }
}
impl Session {
    fn invalidate(&mut self, state: CrewState) {
        self.authority.invalidate(state);
    }
    fn start(&mut self) -> Result<(), &'static str> {
        if self.authority.disconnected {
            return Ok(());
        }
        if self.started.is_none() {
            load(&self.transport.web, "/")?;
            self.started = Some(Instant::now());
        }
        Ok(())
    }
    fn status_reply(&self, id: u64) -> bool {
        respond(id, Reply::Status { status: self.authority.status.clone() })
    }
    fn reset_transport(&mut self, mtm: MainThreadMarker) {
        self.next_view += 1;
        self.transport = view(&self.store, false, self.next_view, self.events.clone(), mtm);
        self.started = None;
    }
    fn cancel_pending(&mut self, mtm: MainThreadMarker) -> bool {
        if let Some(pending) = self.pending.take() {
            if matches!(pending.operation, Operation::Chat(..)) {
                evaluate(
                    &self.transport.web,
                    &format!("window.__coldwaveCrewChat?.cancel('pipe-{}');return 'null';", pending.id),
                    0,
                    self.events.clone(),
                    mtm,
                );
            }
            let message = if matches!(pending.operation, Operation::Disconnect) {
                self.invalidate(CrewState::SignedOut);
                self.reset_transport(mtm);
                "Crew sign-out was not confirmed. This connector remains locally disconnected."
            } else if matches!(&pending.operation, Operation::Chat(_, op) if matches!(op.as_ref(), CrewChatRequest::Send { .. }))
            {
                "Crew request interrupted; the submitted message may already have been accepted."
            } else {
                "Crew observation was interrupted. No message was retried."
            };
            return respond(pending.id, Reply::Error { message: message.into() });
        }
        true
    }
    fn request(&mut self, request: wire::Request, app: &NSApplication, mtm: MainThreadMarker) -> bool {
        let id = request.id;
        if id <= self.last_request || request.validate().is_err() {
            return respond(
                id,
                Reply::Error { message: "Invalid, repeated or unsupported Crew connector request.".into() },
            );
        }
        self.last_request = id;
        if matches!(request.command, Command::Shutdown) {
            let _ = respond(id, Reply::Done);
            return false;
        }
        if let Command::Cancel { request_id } = request.command {
            if self.pending.as_ref().is_some_and(|p| p.id == request_id) && !self.cancel_pending(mtm) {
                return false;
            }
            if let Some(auth) = self.auth.take() {
                auth.window.close();
                self.authority.cancel_connect();
            }
            return respond(id, Reply::Done);
        }
        if self.authority.disconnected && matches!(request.command, Command::Status) {
            return self.status_reply(id);
        }
        if self.pending.is_some() {
            return respond(id, Reply::Error { message: "A Crew operation is pending.".into() });
        }
        if let Err(message) = self.start() {
            return respond(id, Reply::Error { message: message.into() });
        }
        let operation = match request.command {
            Command::Connect => {
                if let Some(auth) = &self.auth {
                    auth.window.makeKeyAndOrderFront(None);
                } else {
                    self.authority.begin_connect();
                    self.next_view += 1;
                    let auth_view = view(&self.store, true, self.next_view, self.events.clone(), mtm);
                    let window = unsafe {
                        NSWindow::initWithContentRect_styleMask_backing_defer(
                            NSWindow::alloc(mtm),
                            NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(880.0, 760.0)),
                            NSWindowStyleMask::Titled | NSWindowStyleMask::Closable | NSWindowStyleMask::Resizable,
                            NSBackingStoreType::Buffered,
                            false,
                        )
                    };
                    unsafe {
                        window.setReleasedWhenClosed(false);
                    }
                    window.setDelegate(Some(ProtocolObject::from_ref(&*auth_view._delegate)));
                    window.setTitle(&NSString::from_str("Crew · Coldwave Terminal"));
                    auth_view.web.setAutoresizingMask(
                        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
                    );
                    window.setContentView(Some(&auth_view.web));
                    window.center();
                    if load(&auth_view.web, "/login").is_err() {
                        return respond(id, Reply::Error { message: "Could not open Crew sign-in.".into() });
                    }
                    window.makeKeyAndOrderFront(None);
                    self.auth = Some(Auth { view: auth_view, window });
                }
                #[allow(deprecated)]
                app.activateIgnoringOtherApps(true);
                return self.status_reply(id);
            }
            Command::Status => {
                let auth = self.auth.is_some();
                let web = self.auth.as_ref().map_or(&self.transport.web, |auth| &auth.view.web);
                let source = format!(
                    "return JSON.stringify(location.origin === {} ? window.__coldwaveCrewState : null);",
                    serde_json::json!(&policy::origin())
                );
                evaluate(web, &source, id, self.events.clone(), mtm);
                Operation::Probe(auth)
            }
            Command::Chat { scope, operation } => {
                if scope.root != self.config.root.to_string_lossy()
                    || self.authority.status.state != CrewState::Ready
                    || self.authority.status.account.as_deref() != Some(scope.account.as_str())
                    || self.auth.is_some()
                {
                    return respond(
                        id,
                        Reply::Error {
                            message: "Crew account or project changed. Verify the connection again.".into(),
                        },
                    );
                }
                let source = format!(
                    "return JSON.stringify(await window.__coldwaveCrewChat?.request({},{},{}));",
                    serde_json::json!(format!("pipe-{id}")),
                    serde_json::json!(scope),
                    serde_json::json!(operation)
                );
                evaluate(&self.transport.web, &source, id, self.events.clone(), mtm);
                Operation::Chat(scope, operation)
            }
            Command::Disconnect => {
                if let Err(message) = self.authority.disconnect() {
                    self.reset_transport(mtm);
                    return respond(id, Reply::Error { message: message.into() });
                }
                if let Some(auth) = self.auth.take() {
                    auth.window.close();
                }
                self.invalidate(CrewState::SignedOut);
                evaluate(
                    &self.transport.web,
                    "return JSON.stringify(await window.__coldwaveCrewAccount?.signOut() === true);",
                    id,
                    self.events.clone(),
                    mtm,
                );
                Operation::Disconnect
            }
            Command::Cancel { .. } | Command::Shutdown => unreachable!(),
        };
        self.pending = Some(Pending { id, epoch: self.authority.epoch, since: Instant::now(), operation });
        true
    }
    fn event(&mut self, event: Event, mtm: MainThreadMarker) -> bool {
        match event {
            Event::Closed(view) => {
                if self.auth.as_ref().is_some_and(|auth| auth.view.id == view) {
                    self.auth.take();
                    self.authority.cancel_connect();
                    if self.pending.as_ref().is_some_and(|pending| matches!(pending.operation, Operation::Probe(true)))
                    {
                        let id = self.pending.take().unwrap().id;
                        return self.status_reply(id);
                    }
                }
                true
            }
            Event::Failed(view) => {
                let current = self.auth.as_ref().map_or(self.transport.id, |auth| auth.view.id);
                if view == current {
                    self.invalidate(CrewState::Error);
                }
                true
            }
            Event::Evaluated { id, value } => {
                if !self.pending.as_ref().is_some_and(|p| p.id == id) {
                    return true;
                }
                if self.auth.as_ref().is_some_and(|auth| auth.view.closed.load(Ordering::Acquire)) {
                    self.auth.take();
                    self.authority.cancel_connect();
                    let id = self.pending.take().unwrap().id;
                    return self.status_reply(id);
                }
                let pending = self.pending.take().unwrap();
                if matches!(pending.operation, Operation::Disconnect) {
                    let success = pending.epoch == self.authority.epoch && value.as_deref() == Some("true");
                    self.invalidate(CrewState::SignedOut);
                    self.reset_transport(mtm);
                    return if success {
                        self.status_reply(id)
                    } else {
                        respond(id, Reply::Error {
                        message: "Crew sign-out could not be confirmed. This connector remains locally disconnected; reconnect to verify.".into()
                    })
                    };
                }
                if pending.epoch != self.authority.epoch {
                    return respond(
                        id,
                        Reply::Error { message: "Crew authorization changed while the request was pending.".into() },
                    );
                }
                match pending.operation {
                    Operation::Probe(auth) => {
                        let result = value
                            .as_deref()
                            .and_then(|raw| serde_json::from_str::<CrewStatus>(raw).ok())
                            .filter(|s| {
                                s.account.as_ref().is_none_or(|a| {
                                    !a.trim().is_empty() && a.len() <= 256 && !a.chars().any(char::is_control)
                                })
                            })
                            .filter(|s| s.state != CrewState::Ready || s.account.is_some());
                        if auth {
                            if result
                                .as_ref()
                                .is_some_and(|s| matches!(s.state, CrewState::Ready | CrewState::AccessRequired))
                            {
                                if let Some(auth) = self.auth.take() {
                                    auth.window.close();
                                }
                                if let Err(message) = self.authority.connected() {
                                    self.invalidate(CrewState::Error);
                                    return respond(id, Reply::Error { message: message.into() });
                                }
                                if load(&self.transport.web, "/").is_err() {
                                    self.invalidate(CrewState::Error);
                                }
                                self.started = Some(Instant::now());
                            } else if result.as_ref().is_some_and(|s| s.state == CrewState::Error) {
                                self.invalidate(CrewState::Error);
                            }
                        } else if let Some(result) = result {
                            self.authority.observe(pending.epoch, result);
                        } else {
                            self.invalidate(
                                if self.started.is_some_and(|since| since.elapsed() > Duration::from_secs(30)) {
                                    CrewState::Error
                                } else {
                                    CrewState::Loading
                                },
                            );
                        }
                        self.status_reply(id)
                    }
                    Operation::Chat(scope, operation) => {
                        if self.authority.status.state != CrewState::Ready
                            || self.authority.status.account.as_deref() != Some(&scope.account)
                        {
                            return respond(
                                id,
                                Reply::Error {
                                    message: "Crew authorization changed while the request was pending.".into(),
                                },
                            );
                        }
                        match value.as_deref().and_then(|raw| chat::response(raw, &operation).ok()) {
                            Some(response) => {
                                if matches!(response.status, 401 | 403) { self.invalidate(CrewState::SessionExpired); }
                                respond(id, Reply::Chat { response })
                            }
                            None => respond(id, Reply::Error { message: "Crew returned no valid receipt. A submitted message may already have been accepted.".into() }),
                        }
                    }
                    Operation::Disconnect => unreachable!(),
                }
            }
        }
    }
}
pub(super) fn run(config: Config, input: Receiver<Input>) -> Result<(), &'static str> {
    if !objc2::available!(macos = 14.0) {
        return Err("Crew requires macOS 14 or later.");
    }
    let mtm = MainThreadMarker::new().ok_or("Crew must run on the application's main thread.")?;
    let identity = NSBundle::mainBundle().bundleIdentifier().map(|s| s.to_string());
    if identity.as_deref() != Some(wire::APP_ID) {
        return Err(
            "Launch the packaged Coldwave Crew Connector.app executable; its stable application identity owns the private session.",
        );
    }
    let app = NSApplication::sharedApplication(mtm);
    app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
    let menu = NSMenu::new(mtm);
    let edit_item = NSMenuItem::new(mtm);
    let edit = NSMenu::new(mtm);
    edit.setTitle(&NSString::from_str("Edit"));
    edit_item.setTitle(&NSString::from_str("Edit"));
    for (title, action, key) in [
        ("Cut", sel!(cut:), "x"),
        ("Copy", sel!(copy:), "c"),
        ("Paste", sel!(paste:), "v"),
        ("Select All", sel!(selectAll:), "a"),
    ] {
        let item = unsafe {
            NSMenuItem::initWithTitle_action_keyEquivalent(
                NSMenuItem::alloc(mtm),
                &NSString::from_str(title),
                Some(action),
                &NSString::from_str(key),
            )
        };
        edit.addItem(&item);
    }
    edit_item.setSubmenu(Some(&edit));
    menu.addItem(&edit_item);
    app.setMainMenu(Some(&menu));
    app.finishLaunching();
    let cookie_scope = if config
        .state
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        config.state.parent().unwrap_or(&config.state)
    } else {
        config.state.as_path()
    };
    let profile = format!("{}.{}", wire::APP_ID, blake3::hash(cookie_scope.as_os_str().as_encoded_bytes()).to_hex());
    let bytes = crew::storage_id(&profile, &policy::origin());
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    let uuid = format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..]);
    let identifier =
        NSUUID::from_string(&NSString::from_str(&uuid)).ok_or("Could not create Crew's profile identity.")?;
    let store = unsafe { WKWebsiteDataStore::dataStoreForIdentifier(&identifier, mtm) };
    let (events, receive) = mpsc::channel();
    let closed = Arc::new(AtomicBool::new(false));
    let authority = Authority::load(&config.state)?;
    let transport = view(&store, false, 0, events.clone(), mtm);
    let mut session = Session {
        config,
        store,
        transport,
        auth: None,
        events,
        closed,
        authority,
        started: None,
        pending: None,
        last_request: 0,
        next_view: 0,
    };
    loop {
        let keep_running = autoreleasepool(|_| {
            for event in receive.try_iter() {
                if !session.event(event, mtm) {
                    return false;
                }
            }
            if session.pending.as_ref().is_some_and(|p| p.since.elapsed() > Duration::from_secs(28))
                && !session.cancel_pending(mtm)
            {
                return false;
            }
            match input.try_recv() {
                Ok(Input::Closed) | Err(mpsc::TryRecvError::Disconnected) => return false,
                Ok(Input::Request(request)) => {
                    if !session.request(*request, &app, mtm) {
                        return false;
                    }
                }
                Err(mpsc::TryRecvError::Empty) => {}
            }
            let until = NSDate::dateWithTimeIntervalSinceNow(0.05);
            if let Some(event) = app.nextEventMatchingMask_untilDate_inMode_dequeue(
                NSEventMask::Any,
                Some(&until),
                unsafe { NSDefaultRunLoopMode },
                true,
            ) {
                app.sendEvent(&event);
            }
            app.updateWindows();
            true
        });
        if !keep_running {
            break;
        }
    }
    session.closed.store(true, Ordering::Release);
    unsafe {
        session.transport.web.stopLoading();
    }
    if let Some(auth) = session.auth.take() {
        unsafe {
            auth.view.web.stopLoading();
        }
        auth.window.close();
    }
    Ok(())
}
