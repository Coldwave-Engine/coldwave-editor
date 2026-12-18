use super::super::popup_state::{PopupNavigation, PopupRegistry, Ticket};
use super::*;
use objc2::{DefinedClass, MainThreadOnly, msg_send, runtime::ProtocolObject};
use objc2_app_kit::{
    NSAutoresizingMaskOptions, NSBackingStoreType, NSWindow, NSWindowDelegate, NSWindowOrderingMode, NSWindowStyleMask,
    NSWindowTabbingMode,
};
use objc2_foundation::{
    NSArray, NSHTTPURLResponse, NSNotification, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURL,
    NSURLAuthenticationChallenge, NSURLAuthenticationMethodServerTrust, NSURLCredential,
    NSURLSessionAuthChallengeDisposition,
};
use objc2_web_kit::{
    WKDownload, WKFrameInfo, WKMediaCaptureType, WKNavigation, WKNavigationAction, WKNavigationActionPolicy,
    WKNavigationDelegate, WKNavigationResponse, WKNavigationResponsePolicy, WKOpenPanelParameters,
    WKPermissionDecision, WKSecurityOrigin, WKUIDelegate, WKWebViewConfiguration, WKWindowFeatures,
};

#[path = "popup_delegate.rs"]
mod delegate;
use delegate::PopupDelegate;

thread_local! {
    static POPUPS: RefCell<PopupRegistry<PopupObjects>> = RefCell::default();
}

#[derive(Clone)]
struct PopupObjects {
    ticket: Ticket,
    surface: Arc<Surface>,
    window: Retained<NSWindow>,
    web: Retained<WKWebView>,
    parent: Retained<WKWebView>,
    _delegate: Retained<PopupDelegate>,
    monitor: Retained<AnyObject>,
}

fn origin(url: &str) -> Option<String> {
    tauri::Url::parse(url).ok().map(|url| url.origin().ascii_serialization())
}

fn url(web: &WKWebView) -> Option<String> {
    unsafe { web.URL() }.and_then(|url| url.absoluteString()).map(|url| url.to_string())
}

pub(super) fn admits(surface: &Surface, web: &WKWebView, action: &WKNavigationAction) -> bool {
    if surface.closed.load(Ordering::Acquire)
        || web.isHiddenOrHasHiddenAncestor()
        || POPUPS.with_borrow(|slots| slots.contains(&surface.target))
        || unsafe { action.targetFrame().is_some() || action.shouldPerformDownload() }
    {
        return false;
    }
    let Some(current) = url(web).filter(|url| allowed_url(url, surface.blocked_port)) else { return false };
    let Some(source) = (unsafe { action.sourceFrame() }).filter(|frame| unsafe { frame.isMainFrame() }) else {
        return false;
    };
    let source_url = unsafe { source.request().URL() }.and_then(|url| url.absoluteString());
    let same_origin = source_url.is_some_and(|source| origin(&source.to_string()) == origin(&current));
    let requested = unsafe { action.request().URL() }.and_then(|url| url.absoluteString());
    same_origin
        && requested.is_some_and(|url| {
            let url = url.to_string();
            url == "about:blank" || allowed_url(&url, surface.blocked_port)
        })
}

pub(super) fn open(
    surface: Arc<Surface>,
    parent: &WKWebView,
    configuration: &WKWebViewConfiguration,
    action: &WKNavigationAction,
) -> Option<Retained<WKWebView>> {
    if !admits(&surface, parent, action) {
        return None;
    }
    let mtm = MainThreadMarker::new()?;
    let owner = parent.window()?;
    let ticket = POPUPS.with_borrow_mut(|slots| slots.reserve(&surface.target))?;
    let initial_blank = unsafe { action.request().URL() }
        .and_then(|url| url.absoluteString())
        .is_some_and(|url| url.to_string() == "about:blank");
    let made = make(&ticket, surface.clone(), parent, configuration, initial_blank, mtm);
    let Some(objects) = made else {
        POPUPS.with_borrow_mut(|slots| slots.remove(&ticket));
        return None;
    };
    let web = objects.web.clone();
    let window = objects.window.clone();
    if let Err(objects) = POPUPS.with_borrow_mut(|slots| slots.attach(&ticket, objects)) {
        detach(objects, false, false);
        return None;
    }
    surface.popup_fence.set_open(true);
    surface.events.human_input(&surface.target);
    unsafe { owner.addChildWindow_ordered(&window, NSWindowOrderingMode::Above) };
    window.makeKeyAndOrderFront(None);
    window.makeFirstResponder(Some(&*web));
    Some(web)
}

fn make(
    ticket: &Ticket,
    surface: Arc<Surface>,
    parent: &WKWebView,
    configuration: &WKWebViewConfiguration,
    initial_blank: bool,
    mtm: MainThreadMarker,
) -> Option<PopupObjects> {
    let owner = parent.window()?;
    let owner_rect = owner.frame();
    let screen = owner.screen().map(|screen| screen.visibleFrame()).unwrap_or(owner_rect);
    let available = NSSize::new((screen.size.width - 48.0).max(100.0), (screen.size.height - 96.0).max(100.0));
    let size = NSSize::new(520.0_f64.min(available.width), 640.0_f64.min(available.height));
    let x = owner_rect.origin.x + (owner_rect.size.width - size.width).max(0.0) / 2.0;
    let y = owner_rect.origin.y + (owner_rect.size.height - size.height).max(0.0) / 2.0;
    let left = screen.origin.x + 16.0;
    let bottom = screen.origin.y + 16.0;
    let rect = NSRect::new(
        NSPoint::new(
            x.clamp(left, (screen.origin.x + screen.size.width - size.width - 16.0).max(left)),
            y.clamp(bottom, (screen.origin.y + screen.size.height - size.height - 48.0).max(bottom)),
        ),
        size,
    );
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(mtm),
            rect,
            NSWindowStyleMask::Titled | NSWindowStyleMask::Closable | NSWindowStyleMask::Resizable,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    unsafe { window.setReleasedWhenClosed(false) };
    window.setTabbingMode(NSWindowTabbingMode::Disallowed);
    window.setContentMinSize(NSSize::new(320.0_f64.min(size.width), 320.0_f64.min(size.height)));
    window.setContentMaxSize(NSSize::new(1024.0_f64.min(available.width), 1024.0_f64.min(available.height)));
    window.setTitle(&NSString::from_str(&origin(&url(parent)?)?));
    // WebKit owns the initial request and opener relationship through this exact configuration.
    let web = unsafe {
        WKWebView::initWithFrame_configuration(
            WKWebView::alloc(mtm),
            NSRect::new(NSPoint::new(0.0, 0.0), size),
            configuration,
        )
    };
    let delegate = PopupDelegate::new(surface.clone(), ticket.clone(), initial_blank, mtm);
    unsafe {
        web.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        web.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    }
    web.setAutoresizingMask(NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable);
    window.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    window.setContentView(Some(&web));
    let monitor = input_monitor(surface.clone(), window.clone())?;
    Some(PopupObjects {
        ticket: ticket.clone(),
        surface,
        window,
        web,
        parent: unsafe { Retained::retain(parent as *const WKWebView as *mut WKWebView) }?,
        _delegate: delegate,
        monitor,
    })
}

fn input_monitor(surface: Arc<Surface>, window: Retained<NSWindow>) -> Option<Retained<AnyObject>> {
    let handler = block2::RcBlock::new(move |event: NonNull<NSEvent>| {
        let event = unsafe { event.as_ref() };
        if !surface.closed.load(Ordering::Acquire)
            && MainThreadMarker::new()
                .is_some_and(|mtm| event.window(mtm).is_some_and(|event_window| event_window == window))
        {
            surface.events.human_input(&surface.target);
        }
        event as *const NSEvent as *mut NSEvent
    });
    let mask =
        NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown | NSEventMask::KeyDown | NSEventMask::ScrollWheel;
    unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &handler) }
}

fn get(ticket: &Ticket) -> Option<PopupObjects> {
    POPUPS.with_borrow(|slots| slots.get(ticket).cloned())
}

fn close(ticket: &Ticket, window_closing: bool, restore_focus: bool) {
    let objects = POPUPS.with_borrow_mut(|slots| slots.remove(ticket));
    if let Some(objects) = objects {
        detach(objects, window_closing, restore_focus);
    }
}

pub(super) fn focus_parent(target: &str) -> bool {
    let objects = POPUPS.with_borrow(|slots| slots.get_parent(target).cloned());
    if let Some(objects) = objects {
        objects.window.makeKeyAndOrderFront(None);
        objects.window.makeFirstResponder(Some(&*objects.web));
        return true;
    }
    false
}

pub(super) fn close_parent(target: &str) {
    let objects = POPUPS.with_borrow_mut(|slots| slots.remove_parent(target));
    if let Some(objects) = objects {
        detach(objects, false, false);
    }
}

fn detach(objects: PopupObjects, window_closing: bool, restore_focus: bool) {
    objects.surface.popup_fence.set_open(POPUPS.with_borrow(|slots| slots.contains(&objects.ticket.parent)));
    unsafe {
        NSEvent::removeMonitor(&objects.monitor);
        objects.web.stopLoading();
        objects.web.setNavigationDelegate(None);
        objects.web.setUIDelegate(None);
    }
    objects.window.setDelegate(None);
    if let Some(owner) = objects.window.parentWindow() {
        owner.removeChildWindow(&objects.window);
        if restore_focus
            && !objects.surface.closed.load(Ordering::Acquire)
            && !objects.parent.isHiddenOrHasHiddenAncestor()
        {
            owner.makeKeyAndOrderFront(None);
            owner.makeFirstResponder(Some(&*objects.parent));
        }
    }
    objects.web.removeFromSuperview();
    if !window_closing {
        objects.window.close();
    }
}

fn fail(ticket: &Ticket) {
    if let Some(objects) = get(ticket) {
        let surface = objects.surface.clone();
        close(ticket, false, true);
        if !surface.closed.load(Ordering::Acquire) {
            surface.failed.store(true, Ordering::Release);
            *surface.pending_since.lock() = None;
            surface.events.failed(
                &surface.target,
                surface.generation.load(Ordering::Acquire),
                "Browser popup could not load. Reload the page and try again.".into(),
            );
        }
    }
}

#[cfg(debug_assertions)]
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PopupDiagnostics {
    parent_target: String,
    window_number: isize,
    profile_id: Option<String>,
    persistent: bool,
    shares_parent_store: bool,
}

#[cfg(debug_assertions)]
pub(super) fn diagnostics(owner: &str) -> Vec<PopupDiagnostics> {
    POPUPS.with_borrow(|slots| {
        slots
            .children()
            .filter(|objects| objects.surface.owner == owner)
            .map(|objects| {
                let store = unsafe { objects.web.configuration().websiteDataStore() };
                let parent_store = unsafe { objects.parent.configuration().websiteDataStore() };
                PopupDiagnostics {
                    parent_target: objects.ticket.parent.clone(),
                    window_number: objects.window.windowNumber(),
                    profile_id: objects.surface.profile_id.clone(),
                    persistent: unsafe { store.isPersistent() },
                    shares_parent_store: std::ptr::eq(&*store, &*parent_store),
                }
            })
            .collect()
    })
}
