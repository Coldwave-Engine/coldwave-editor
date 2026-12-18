use super::*;
use objc2::{define_class, runtime::NSObject};

pub(super) struct DelegateState {
    surface: Arc<Surface>,
    ticket: Ticket,
    policy: std::cell::Cell<PopupNavigation>,
    navigation: std::cell::Cell<usize>,
    load_epoch: std::cell::Cell<u64>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = DelegateState]
    pub(super) struct PopupDelegate;

    unsafe impl NSObjectProtocol for PopupDelegate {}

    unsafe impl NSWindowDelegate for PopupDelegate {
        #[unsafe(method(windowWillClose:))]
        fn window_will_close(&self, _notification: &NSNotification) {
            let _alive = unsafe { Retained::retain(self as *const Self as *mut Self) };
            close(&self.ivars().ticket, true, true);
        }
    }

    unsafe impl WKNavigationDelegate for PopupDelegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide_action(
            &self,
            _web: &WKWebView,
            action: &WKNavigationAction,
            handler: &block2::Block<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let requested = unsafe { action.request().URL() }.and_then(|url| url.absoluteString());
            let surface = &self.ivars().surface;
            let allowed = !surface.closed.load(Ordering::Acquire)
                && get(&self.ivars().ticket).is_some()
                && requested.is_some_and(|value| {
                    let value = value.to_string();
                    self.ivars().policy.get().allows(
                        allowed_url(&value, surface.blocked_port),
                        value == "about:blank",
                        unsafe { action.targetFrame().is_some() },
                        unsafe { action.shouldPerformDownload() },
                    )
                });
            let _alive = unsafe { Retained::retain(self as *const Self as *mut Self) };
            handler.call((if allowed { WKNavigationActionPolicy::Allow } else { WKNavigationActionPolicy::Cancel },));
            if !allowed && unsafe { action.targetFrame().is_some_and(|frame| frame.isMainFrame()) } {
                fail(&self.ivars().ticket);
            }
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn decide_response(
            &self,
            _web: &WKWebView,
            response: &WKNavigationResponse,
            handler: &block2::Block<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let native = unsafe { response.response() };
            let attachment = native
                .downcast_ref::<NSHTTPURLResponse>()
                .and_then(|response| response.valueForHTTPHeaderField(&NSString::from_str("Content-Disposition")))
                .is_some_and(|value| value.to_string().to_ascii_lowercase().contains("attachment"));
            let allowed = !self.ivars().surface.closed.load(Ordering::Acquire)
                && get(&self.ivars().ticket).is_some()
                && !attachment
                && unsafe { response.canShowMIMEType() }
                && native.URL().and_then(|url| url.absoluteString()).is_some_and(|value| {
                    let value = value.to_string();
                    self.ivars().policy.get().allows(
                        allowed_url(&value, self.ivars().surface.blocked_port),
                        value == "about:blank",
                        true,
                        false,
                    )
                });
            let _alive = unsafe { Retained::retain(self as *const Self as *mut Self) };
            handler.call((if allowed {
                WKNavigationResponsePolicy::Allow
            } else {
                WKNavigationResponsePolicy::Cancel
            },));
            if !allowed && unsafe { response.isForMainFrame() } {
                fail(&self.ivars().ticket);
            }
        }

        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn provisional(&self, _web: &WKWebView, navigation: Option<&WKNavigation>) {
            self.ivars().navigation.set(navigation.map_or(0, |value| value as *const WKNavigation as usize));
            let epoch = self.ivars().load_epoch.get().wrapping_add(1);
            self.ivars().load_epoch.set(epoch);
            let ticket = self.ivars().ticket.clone();
            let app = self.ivars().surface.app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(15)).await;
                let _ = app.run_on_main_thread(move || {
                    if let Some(objects) = get(&ticket)
                        && objects._delegate.ivars().load_epoch.get() == epoch
                        && unsafe { objects.web.isLoading() }
                    {
                        fail(&ticket);
                    }
                });
            });
        }

        #[unsafe(method(webView:didCommitNavigation:))]
        fn commit(&self, web: &WKWebView, navigation: Option<&WKNavigation>) {
            if !self.current(navigation) {
                return;
            }
            if let Some(value) = url(web).filter(|value| allowed_url(value, self.ivars().surface.blocked_port)) {
                let mut policy = self.ivars().policy.get();
                policy.committed(true);
                self.ivars().policy.set(policy);
                if let Some(objects) = get(&self.ivars().ticket)
                    && let Some(origin) = origin(&value)
                {
                    objects.window.setTitle(&NSString::from_str(&origin));
                }
            }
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
            let _alive = unsafe { Retained::retain(self as *const Self as *mut Self) };
            fail(&self.ivars().ticket);
        }

        #[unsafe(method(webView:didReceiveAuthenticationChallenge:completionHandler:))]
        fn authentication(
            &self,
            _web: &WKWebView,
            challenge: &NSURLAuthenticationChallenge,
            handler: &block2::Block<dyn Fn(NSURLSessionAuthChallengeDisposition, *mut NSURLCredential)>,
        ) {
            let method = challenge.protectionSpace().authenticationMethod();
            let disposition = if &*method == unsafe { NSURLAuthenticationMethodServerTrust } {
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
    }

    unsafe impl WKUIDelegate for PopupDelegate {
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

        #[unsafe(method(webViewDidClose:))]
        fn closed(&self, _web: &WKWebView) {
            let _alive = unsafe { Retained::retain(self as *const Self as *mut Self) };
            close(&self.ivars().ticket, false, true);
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

impl PopupDelegate {
    pub(super) fn new(
        surface: Arc<Surface>,
        ticket: Ticket,
        initial_blank: bool,
        mtm: MainThreadMarker,
    ) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(DelegateState {
            surface,
            ticket,
            policy: std::cell::Cell::new(PopupNavigation::new(initial_blank)),
            navigation: std::cell::Cell::new(0),
            load_epoch: std::cell::Cell::new(0),
        });
        unsafe { msg_send![super(this), init] }
    }

    fn current(&self, navigation: Option<&WKNavigation>) -> bool {
        !self.ivars().surface.closed.load(Ordering::Acquire)
            && get(&self.ivars().ticket).is_some()
            && navigation.map_or(0, |value| value as *const WKNavigation as usize) == self.ivars().navigation.get()
    }

    fn failed(&self, navigation: Option<&WKNavigation>, error: &NSError) {
        if error.code() != -999 && self.current(navigation) {
            let _alive = unsafe { Retained::retain(self as *const Self as *mut Self) };
            fail(&self.ivars().ticket);
        }
    }
}
