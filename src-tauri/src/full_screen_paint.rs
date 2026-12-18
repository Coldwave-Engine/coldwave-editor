//! A window going into or out of full screen shows the page as it is at its new size, the way a
//! native window does.
//!
//! AppKit resizes the window at the start of the transition, takes a picture of it, and animates
//! that picture. A native window has drawn itself at the new size by then. The page has not, for
//! three reasons, and each is answered here:
//!
//! - AppKit reports the window covered while it moves between Spaces, and WebKit takes a covered
//!   window for a hidden page that stops drawing. Each web view in the window stops listening to
//!   occlusion from the start of the transition until it has ended and the window is seen again.
//!   A window still unseen a few seconds after it began (a transition that failed, or one that
//!   ended behind another window) listens again then, told once more that occlusion changed so
//!   the page turns hidden as it should.
//! - The page's web view is sized by hand, from a resize event that comes after AppKit's picture.
//!   A web view that filled its window is sized to it at once.
//! - The page draws in another process, a few frames later. The resize waits (up to a quarter of
//!   a second, running the run loop) until the page has its new size and has presented a few
//!   frames at it, then sends them on to the window server before AppKit takes its picture.

/// The web views a window switched off at the start of its transition, to switch back on once
/// it has finished and is seen again. Generic so the bookkeeping is tested without AppKit.
#[derive(Debug)]
pub struct Transitions<W, V> {
    open: Vec<Open<W, V>>,
    next: u64,
}

#[derive(Debug)]
struct Open<W, V> {
    window: W,
    number: u64,
    ended: bool,
    views: Vec<V>,
}

impl<W: PartialEq, V> Default for Transitions<W, V> {
    fn default() -> Self {
        Self { open: Vec::new(), next: 0 }
    }
}

impl<W: PartialEq, V> Transitions<W, V> {
    /// A window starts a transition with these web views switched off. Returns the transition's
    /// number, which [`Transitions::expire`] takes. A window already in one keeps its first list,
    /// adding the new views to it, so nothing switched off is forgotten.
    pub fn begin(&mut self, window: W, views: Vec<V>) -> u64 {
        self.next += 1;
        let number = self.next;
        match self.open.iter_mut().find(|open| open.window == window) {
            Some(open) => {
                open.number = number;
                open.ended = false;
                open.views.extend(views);
            }
            None => self.open.push(Open { window, number, ended: false, views }),
        }
        number
    }

    /// The window has finished its transition. Its views wait for [`Transitions::settle`]: the
    /// window may still be reported covered for a moment, and switched on then they would read
    /// that and hide the page.
    pub fn end(&mut self, window: &W) {
        if let Some(open) = self.open.iter_mut().find(|open| open.window == *window) {
            open.ended = true;
        }
    }

    /// The web views of a window whose transition is running (begun, not yet ended).
    pub fn running(&self, window: &W) -> &[V] {
        match self.open.iter().find(|open| open.window == *window && !open.ended) {
            Some(open) => &open.views,
            None => &[],
        }
    }

    /// The window is seen: the web views to switch back on, once its transition has ended.
    pub fn settle(&mut self, window: &W) -> Vec<V> {
        self.take(|open| open.window == *window && open.ended)
    }

    /// A transition still open some time after it began (AppKit sends no notification when one
    /// fails, and a window can end covered): the web views to switch back on, when the window's
    /// latest transition is still this one.
    pub fn expire(&mut self, window: &W, number: u64) -> Vec<V> {
        self.take(|open| open.window == *window && open.number == number)
    }

    fn take(&mut self, which: impl Fn(&Open<W, V>) -> bool) -> Vec<V> {
        match self.open.iter().position(which) {
            Some(index) => self.open.swap_remove(index).views,
            None => Vec::new(),
        }
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::Transitions;
    use objc2::{
        MainThreadMarker, Message, msg_send,
        rc::{Retained, Weak},
        runtime::{AnyClass, AnyObject, ProtocolObject},
        sel,
    };
    use objc2_app_kit::{
        NSView, NSWindow, NSWindowDidChangeOcclusionStateNotification, NSWindowDidEnterFullScreenNotification,
        NSWindowDidExitFullScreenNotification, NSWindowDidResizeNotification, NSWindowOcclusionState,
        NSWindowWillEnterFullScreenNotification, NSWindowWillExitFullScreenNotification,
    };
    use objc2_foundation::{
        NSDate, NSNotification, NSNotificationCenter, NSNotificationName, NSObjectProtocol, NSString,
    };
    use std::{
        cell::{Cell, RefCell},
        ptr::NonNull,
        rc::Rc,
        time::{Duration, Instant},
    };
    use tauri::{AppHandle, Runtime};

    /// Longer than any transition AppKit runs (about 0.6 s); a failed one is undone after it.
    const AT_THE_LATEST: Duration = Duration::from_secs(3);

    /// How long a resize in a transition waits for the page to be drawn at the new size: AppKit
    /// pictures the window as it returns, and animates that picture.
    const FRESH_FRAME: Duration = Duration::from_millis(250);

    /// Frames presented after the page has its new size before it counts as drawn at it: the
    /// first lays out the viewport, the page's own resize work (observers, then what they set)
    /// lands in the next ones, and a game's canvas redraws on its next frame.
    const SETTLING_FRAMES: u8 = 3;

    /// A web view switched off for a transition, and whether it filled its window then.
    struct Page {
        view: Weak<NSView>,
        fills: bool,
    }

    /// Whether the view covers its superview exactly, as the page's own web view does.
    fn fills(view: &NSView) -> bool {
        unsafe { view.superview() }.is_some_and(|parent| view.frame() == parent.bounds())
    }

    /// A window, by address: compared, never dereferenced.
    type Key = usize;

    thread_local! {
        static OPEN: RefCell<Transitions<Key, Page>> = RefCell::default();
        static OBSERVERS: RefCell<Vec<Retained<ProtocolObject<dyn NSObjectProtocol>>>> = RefCell::default();
    }

    fn key(window: &NSWindow) -> Key {
        window as *const NSWindow as usize
    }

    fn noted_window(note: NonNull<NSNotification>) -> Option<Retained<NSWindow>> {
        unsafe { note.as_ref() }.object()?.downcast().ok()
    }

    /// Whether the view is a web view whose occlusion can be switched (a private setter, so asked).
    fn switchable(view: &NSView, class: &AnyClass) -> bool {
        let object: &AnyObject = view.as_ref();
        unsafe {
            let is: bool = msg_send![object, isKindOfClass: class];
            is && view.respondsToSelector(sel!(_setWindowOcclusionDetectionEnabled:))
        }
    }

    fn occlusion_detection(view: &NSView) -> bool {
        unsafe { msg_send![view, _windowOcclusionDetectionEnabled] }
    }

    fn set_occlusion_detection(view: &NSView, on: bool) {
        unsafe { msg_send![view, _setWindowOcclusionDetectionEnabled: on] }
    }

    /// Every web view under `view` that listens to occlusion now, the page's and any embedded.
    fn listening_web_views(view: &NSView, class: &AnyClass, found: &mut Vec<Retained<NSView>>) {
        if switchable(view, class) {
            if occlusion_detection(view) {
                found.push(view.retain());
            }
            return;
        }
        for child in view.subviews() {
            listening_web_views(&child, class, found);
        }
    }

    fn begin<R: Runtime>(window: &NSWindow, app: &AppHandle<R>) {
        let (Some(class), Some(content)) = (AnyClass::get(c"WKWebView"), window.contentView()) else { return };
        let mut views = Vec::new();
        listening_web_views(&content, class, &mut views);
        for view in &views {
            set_occlusion_detection(view, false);
        }
        // A page already hidden (its window was covered, or on another Space) stays hidden until
        // WebKit is told occlusion changed: tell it, and it reads the window as seen.
        if !views.is_empty() && !seen(window) {
            occlusion_changed(window);
        }
        let number = OPEN.with_borrow_mut(|open| {
            open.begin(
                key(window),
                views.iter().map(|v| Page { view: Weak::from_retained(v), fills: fills(v) }).collect(),
            )
        });
        let (window, app) = (key(window), app.clone());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(AT_THE_LATEST).await;
            let _ = app.run_on_main_thread(move || {
                let views = listen_again(OPEN.with_borrow_mut(|open| open.expire(&window, number)));
                let Some(native) = views.first().and_then(|view| view.window()) else { return };
                tracing::info!(
                    "a full screen transition left its window unseen; its web views listen to occlusion again"
                );
                // WebKit reads occlusion only when told it changed: tell it, or a covered window
                // would go on drawing until the next change.
                if !seen(&native) {
                    occlusion_changed(&native);
                }
            });
        });
    }

    /// Tells every observer of the window, WebKit among them, that its occlusion changed.
    fn occlusion_changed(window: &NSWindow) {
        unsafe {
            NSNotificationCenter::defaultCenter()
                .postNotificationName_object(NSWindowDidChangeOcclusionStateNotification, Some(window));
        }
    }

    fn seen(window: &NSWindow) -> bool {
        window.occlusionState().contains(NSWindowOcclusionState::Visible)
    }

    fn end(window: &NSWindow) {
        OPEN.with_borrow_mut(|open| open.end(&key(window)));
        settle(window);
    }

    /// Switches a window's views back on once its transition has ended and it is seen.
    fn settle(window: &NSWindow) {
        if seen(window) {
            listen_again(OPEN.with_borrow_mut(|open| open.settle(&key(window))));
        }
    }

    /// Switches the views back on; returns them.
    fn listen_again(pages: Vec<Page>) -> Vec<Retained<NSView>> {
        let views: Vec<_> = pages.iter().filter_map(|page| page.view.load()).collect();
        for view in &views {
            set_occlusion_detection(view, true);
        }
        views
    }

    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    enum Phase {
        /// Ask the page whether it has its new size yet.
        Ask,
        /// Waiting for the page's answer.
        Asking,
        /// The page has its new size: ask for the next frame it presents, this many more to go.
        Sized(u8),
        /// Waiting for that frame, this many more to go after it.
        Presenting(u8),
        /// The page shows a frame at its new size, or cannot say.
        Done,
    }

    /// One web view's way to a frame at its new size.
    struct Wait {
        view: Retained<NSView>,
        phase: Rc<Cell<Phase>>,
    }

    impl Wait {
        fn new(view: Retained<NSView>, filled: bool) -> Self {
            let presents = view.respondsToSelector(sel!(_doAfterNextPresentationUpdate:));
            // A view that did not fill its window keeps its size: only its next frame is awaited.
            let phase = match (presents, filled) {
                (false, _) => Phase::Done,
                (true, true) => Phase::Ask,
                (true, false) => Phase::Sized(SETTLING_FRAMES),
            };
            Self { view, phase: Rc::new(Cell::new(phase)) }
        }

        fn done(&self) -> bool {
            self.phase.get() == Phase::Done
        }

        fn step(&self) {
            match self.phase.get() {
                Phase::Ask => self.ask(),
                Phase::Sized(left) => self.present(left),
                _ => {}
            }
        }

        /// Asks the page whether its viewport is the view's size yet (the page's zoom divides it).
        fn ask(&self) {
            self.phase.set(Phase::Asking);
            let zoom: f64 = if self.view.respondsToSelector(sel!(pageZoom)) {
                unsafe { msg_send![&*self.view, pageZoom] }
            } else {
                1.0
            };
            let size = self.view.bounds().size;
            let (width, height) = (size.width / zoom.max(0.01), size.height / zoom.max(0.01));
            let script =
                NSString::from_str(&format!("Math.abs(innerWidth-{width})<=1&&Math.abs(innerHeight-{height})<=1"));
            let phase = self.phase.clone();
            let answered = block2::RcBlock::new(move |result: *mut AnyObject, _error: *mut AnyObject| {
                let sized = !result.is_null() && unsafe { msg_send![&*result, boolValue] };
                phase.set(if sized { Phase::Sized(SETTLING_FRAMES) } else { Phase::Ask });
            });
            unsafe {
                let () = msg_send![&*self.view, evaluateJavaScript: &*script, completionHandler: &*answered];
            }
        }

        fn present(&self, left: u8) {
            let after = left.saturating_sub(1);
            self.phase.set(Phase::Presenting(after));
            let phase = self.phase.clone();
            let presented =
                block2::RcBlock::new(move || phase.set(if after == 0 { Phase::Done } else { Phase::Sized(after) }));
            unsafe {
                let () = msg_send![&*self.view, _doAfterNextPresentationUpdate: &*presented];
            }
        }
    }

    /// The window was resized for its transition: AppKit takes its picture of the window as this
    /// returns, and the page is drawn in another process, a few frames later. Waits for each web
    /// view to show a frame at the new size (running the run loop, which brings that frame in),
    /// so the picture AppKit animates is the page as it now is.
    fn hold_for_fresh_frame(window: &NSWindow) {
        let pages: Vec<_> = OPEN.with_borrow(|open| {
            open.running(&key(window)).iter().filter_map(|page| Some((page.view.load()?, page.fills))).collect()
        });
        if pages.is_empty() {
            return;
        }
        // The page's web view is sized by hand, from a resize event that comes after AppKit's
        // picture: size the ones that filled the window now, so the page has its new size at once.
        for (view, filled) in &pages {
            if let (true, Some(parent)) = (*filled, unsafe { view.superview() }) {
                view.setFrame(parent.bounds());
            }
        }
        let waits: Vec<_> = pages.into_iter().map(|(view, filled)| Wait::new(view, filled)).collect();
        let start = Instant::now();
        let mode = NSString::from_str("kCFRunLoopDefaultMode");
        while !waits.iter().all(Wait::done) && start.elapsed() < FRESH_FRAME {
            for wait in &waits {
                wait.step();
            }
            unsafe {
                let run_loop: Retained<AnyObject> = msg_send![objc2::class!(NSRunLoop), currentRunLoop];
                let until = NSDate::dateWithTimeIntervalSinceNow(0.002);
                let _: bool = msg_send![&*run_loop, runMode: &*mode, beforeDate: &*until];
            }
        }
        let shown = waits.iter().filter(|wait| wait.done()).count();
        // The frame has reached this process; send it on to the window server, where AppKit takes
        // its picture, rather than at the end of the run loop's turn AppKit is still in.
        if let Some(transaction) = AnyClass::get(c"CATransaction") {
            unsafe {
                let () = msg_send![transaction, flush];
            }
        }
        tracing::debug!(waited_ms = start.elapsed().as_millis() as u64, shown, of = waits.len(), "full screen resize");
    }

    fn observe(
        name: &NSNotificationName,
        act: impl Fn(&NSWindow) + 'static,
    ) -> Retained<ProtocolObject<dyn NSObjectProtocol>> {
        let block = block2::RcBlock::new(move |note: NonNull<NSNotification>| {
            if let Some(window) = noted_window(note) {
                act(&window);
            }
        });
        unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(name),
                None,
                None,
                &block,
            )
        }
    }

    /// Watches every window of the app, for as long as it runs. Called on the main thread.
    pub fn install<R: Runtime>(app: &AppHandle<R>) {
        if MainThreadMarker::new().is_none() {
            tracing::warn!("full screen paint was not installed off the main thread");
            return;
        }
        let (entering, leaving) = (app.clone(), app.clone());
        let observers = unsafe {
            [
                observe(NSWindowWillEnterFullScreenNotification, move |w| begin(w, &entering)),
                observe(NSWindowWillExitFullScreenNotification, move |w| begin(w, &leaving)),
                observe(NSWindowDidEnterFullScreenNotification, end),
                observe(NSWindowDidExitFullScreenNotification, end),
                observe(NSWindowDidChangeOcclusionStateNotification, settle),
                observe(NSWindowDidResizeNotification, hold_for_fresh_frame),
            ]
        };
        OBSERVERS.with_borrow_mut(|kept| kept.extend(observers));
    }
}

/// The plugin: on macOS, the page goes on drawing through full screen transitions.
pub fn init<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("full-screen-paint")
        .setup(|_app, _api| {
            #[cfg(target_os = "macos")]
            {
                let app = _app.clone();
                // On the AppKit thread, where the notifications arrive.
                _app.run_on_main_thread(move || macos::install(&app))?;
            }
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::Transitions;

    #[test]
    fn the_views_come_back_once_the_transition_ended_and_the_window_is_seen() {
        let mut open = Transitions::default();
        open.begin("main", vec![1, 2]);
        assert!(open.settle(&"main").is_empty(), "seen mid-transition: the animation is still running");
        open.end(&"main");
        assert_eq!(open.settle(&"main"), vec![1, 2]);
        assert!(open.settle(&"main").is_empty(), "each view is switched back once");
    }

    #[test]
    fn windows_in_transition_together_keep_their_own_views() {
        let mut open = Transitions::default();
        open.begin("a", vec![1]);
        open.begin("b", vec![2]);
        open.end(&"a");
        open.end(&"b");
        assert_eq!(open.settle(&"b"), vec![2]);
        assert_eq!(open.settle(&"a"), vec![1]);
    }

    #[test]
    fn a_transition_started_inside_another_keeps_every_view() {
        // Leaving full screen right after entering: both lists come back, after the second.
        let mut open = Transitions::default();
        open.begin("main", vec![1]);
        open.end(&"main");
        open.begin("main", vec![2]);
        assert!(open.settle(&"main").is_empty(), "the second transition is running");
        open.end(&"main");
        assert_eq!(open.settle(&"main"), vec![1, 2]);
    }

    #[test]
    fn a_transition_left_open_is_undone_late_but_a_newer_one_is_not() {
        let mut open = Transitions::default();
        let first = open.begin("main", vec![1]);
        assert_eq!(open.expire(&"main", first), vec![1]);

        let older = open.begin("main", vec![2]);
        let newer = open.begin("main", vec![3]);
        assert!(open.expire(&"main", older).is_empty(), "the newer transition is still running");
        assert_eq!(open.expire(&"main", newer), vec![2, 3]);
    }

    #[test]
    fn a_window_that_ended_covered_is_undone_late() {
        let mut open = Transitions::default();
        let number = open.begin("main", vec![1]);
        open.end(&"main");
        assert_eq!(open.expire(&"main", number), vec![1]);
    }

    #[test]
    fn a_window_that_settled_has_nothing_to_expire() {
        let mut open = Transitions::default();
        let number = open.begin("main", vec![1]);
        open.end(&"main");
        open.settle(&"main");
        assert!(open.expire(&"main", number).is_empty());
    }
}
