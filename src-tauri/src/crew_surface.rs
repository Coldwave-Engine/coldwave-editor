//! Desktop lifecycle for Crew. Remote content has no Tauri IPC.
use crate::state::{AppState, Project};
use ide_core::{CancellationToken, IdeError, IdeResult};
use ide_web::crew_chat::{self as chat, CrewChatRequest, CrewChatResponse, CrewChatScope, CrewChatSelection};
use ide_web::crew_surface::{self as policy, CrewBounds, CrewState, CrewStatus};
use parking_lot::Mutex;
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        Arc, LazyLock, Weak,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
};
use tauri::{AppHandle, Manager, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::oneshot;

#[cfg(target_os = "macos")]
#[path = "crew_surface/macos.rs"]
mod native;
#[cfg(not(target_os = "macos"))]
mod native {
    use super::*;
    pub async fn create(_: Arc<Session>) -> IdeResult<()> {
        Err(unavailable())
    }
    pub async fn layout(_: &Session, _: CrewBounds) -> IdeResult<()> {
        Err(unavailable())
    }
    pub async fn focus(_: &Session) -> IdeResult<()> {
        Err(unavailable())
    }
    pub async fn sign_out(_: &Session) -> IdeResult<()> {
        Err(unavailable())
    }
    pub async fn theme(_: &Session) -> IdeResult<()> {
        Err(unavailable())
    }
    pub async fn navigate(_: &Session, _: String) -> IdeResult<()> {
        Err(unavailable())
    }
    pub async fn probe(_: &Session) -> IdeResult<CrewStatus> {
        Err(unavailable())
    }
    pub async fn chat(_: &Session, _: String) -> IdeResult<String> {
        Err(unavailable())
    }
    pub fn close(_: &Session) {}
}

static SESSIONS: LazyLock<Mutex<HashMap<String, Arc<Session>>>> = LazyLock::new(Mutex::default);
static OPENING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static NEXT: AtomicU64 = AtomicU64::new(1);

pub(super) struct Session {
    app: AppHandle,
    owner: String,
    project: ProjectLease<Project>,
    id: u64,
    closed: AtomicBool,
    authenticated: AtomicBool,
    account_controls: AtomicBool,
    chat_controls: Mutex<Option<(bool, String)>>,
    account_generation: AccountGeneration,
    status: Mutex<CrewStatus>,
    auth: Mutex<Option<WebviewWindow>>,
    path: Mutex<String>,
    loading_since: Mutex<std::time::Instant>,
    activation: Mutex<Option<std::time::Instant>>,
    dark: AtomicBool,
    theme_tokens: Mutex<BTreeMap<String, String>>,
    chat_lock: tokio::sync::Mutex<()>,
}
#[derive(Default)]
struct AccountGeneration {
    epoch: AtomicU64,
    signed_out: AtomicBool,
}
impl AccountGeneration {
    fn capture(&self) -> u64 {
        self.epoch.load(Ordering::Acquire)
    }
    fn signed_out(&self) {
        self.epoch.fetch_add(1, Ordering::AcqRel);
        self.signed_out.store(true, Ordering::Release);
    }
    fn signed_in(&self) {
        self.epoch.fetch_add(1, Ordering::AcqRel);
        self.signed_out.store(false, Ordering::Release);
    }
    fn can_observe(&self, epoch: u64) -> bool {
        self.capture() == epoch && !self.signed_out.load(Ordering::Acquire)
    }
}
struct ProjectLease<T> {
    original: Weak<T>,
    invalid: AtomicBool,
}
impl<T> ProjectLease<T> {
    fn new(project: &Arc<T>) -> Self {
        Self { original: Arc::downgrade(project), invalid: AtomicBool::new(false) }
    }
    fn valid(&self, current: Option<&Arc<T>>, trusted: bool, local_owner: bool) -> bool {
        let matches = !self.invalid.load(Ordering::Acquire)
            && trusted
            && local_owner
            && self.original.upgrade().zip(current).is_some_and(|(original, current)| Arc::ptr_eq(&original, current));
        if !matches {
            self.invalid.store(true, Ordering::Release);
        }
        matches
    }
}
async fn watch_scope<T: Send + Sync + 'static>(
    session: Weak<T>,
    valid: impl Fn(&T) -> bool,
    close: impl Fn(&T),
    interval: std::time::Duration,
) {
    loop {
        {
            let Some(session) = session.upgrade() else { return };
            if !valid(&session) {
                close(&session);
                return;
            }
        }
        tokio::time::sleep(interval).await;
    }
}
fn local_project(app: &AppHandle, owner: &str) -> IdeResult<Arc<Project>> {
    let state = app.state::<AppState>();
    if state.remote_dev.get(owner).is_some() || app.get_webview_window(owner).is_none() {
        return Err(unavailable());
    }
    let project = state.project(owner)?;
    project.require_trust()?;
    Ok(project)
}
fn supported() -> bool {
    #[cfg(target_os = "macos")]
    {
        objc2::available!(macos = 14.0)
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}
fn unavailable() -> IdeError {
    IdeError::unavailable("Crew is unavailable")
}
fn current(owner: &str) -> IdeResult<Arc<Session>> {
    let session = SESSIONS.lock().get(owner).cloned().ok_or_else(unavailable)?;
    if !session.valid() {
        close_session(&session);
        return Err(unavailable());
    }
    Ok(session)
}
impl Session {
    fn valid(&self) -> bool {
        if self.closed.load(Ordering::Acquire) {
            return false;
        }
        let state = self.app.state::<AppState>();
        let project = state.project(&self.owner).ok();
        self.project.valid(
            project.as_ref(),
            project.as_ref().is_some_and(|p| p.is_trusted()),
            state.remote_dev.get(&self.owner).is_none() && self.app.get_webview_window(&self.owner).is_some(),
        )
    }
    fn update(&self, state: CrewState) {
        if !self.valid() {
            return;
        }
        if state == CrewState::Loading {
            *self.loading_since.lock() = std::time::Instant::now();
        }
        *self.status.lock() = CrewStatus { state, account: None };
    }
}

/// Applies the `origin` setting of the Crew plugin; sessions of a previous server are closed.
fn configure_server(project: &Project) {
    let settings = project.settings.effective();
    let configured = settings.plugins.get("coldwave.crew").and_then(|s| s.get("origin")).and_then(|v| v.as_str());
    let next = configured.and_then(policy::server_origin).unwrap_or_default();
    if next != policy::origin() {
        let stale = SESSIONS.lock().values().cloned().collect::<Vec<_>>();
        for session in stale {
            close_session(&session);
        }
        policy::set_server(Some(&next));
    }
}

/// Reads the server from settings without opening a surface or contacting it.
pub async fn server(app: &AppHandle, owner: &str) -> IdeResult<String> {
    let _opening = OPENING.lock().await;
    configure_server(&*local_project(app, owner)?);
    Ok(policy::origin())
}

pub async fn open(app: &AppHandle, owner: &str, path: Option<String>, dark: bool) -> IdeResult<CrewStatus> {
    if !supported() {
        return Ok(CrewStatus { state: CrewState::Unsupported, account: None });
    }
    let _opening = OPENING.lock().await;
    let project = local_project(app, owner)?;
    configure_server(&project);
    if policy::origin().is_empty() {
        return Err(IdeError::unavailable(policy::NOT_CONNECTED));
    }
    let url = path.as_deref().map(policy::page).transpose()?;
    if let Ok(session) = current(owner) {
        session.dark.store(dark, Ordering::Release);
        native::theme(&session).await?;
        if let Some(url) = url {
            session.update(CrewState::Loading);
            *session.path.lock() = url.clone();
            native::navigate(&session, url).await?;
        }
        if !session.valid() {
            close_session(&session);
            return Err(unavailable());
        }
        return Ok(session.status.lock().clone());
    }
    if app.get_webview_window(owner).is_none() {
        return Err(unavailable());
    }
    let session = Arc::new(Session {
        app: app.clone(),
        owner: owner.into(),
        project: ProjectLease::new(&project),
        id: NEXT.fetch_add(1, Ordering::Relaxed),
        closed: AtomicBool::new(false),
        authenticated: AtomicBool::new(false),
        account_controls: AtomicBool::new(false),
        chat_controls: Mutex::new(None),
        account_generation: AccountGeneration::default(),
        status: Mutex::new(CrewStatus::default()),
        auth: Mutex::new(None),
        path: Mutex::new(url.unwrap_or(policy::page("/")?)),
        loading_since: Mutex::new(std::time::Instant::now()),
        activation: Mutex::new(None),
        dark: AtomicBool::new(dark),
        theme_tokens: Mutex::new(BTreeMap::new()),
        chat_lock: tokio::sync::Mutex::new(()),
    });
    SESSIONS.lock().insert(owner.into(), session.clone());
    tauri::async_runtime::spawn(watch_scope(
        Arc::downgrade(&session),
        Session::valid,
        close_session,
        std::time::Duration::from_millis(100),
    ));
    if let Err(error) = native::create(session.clone()).await {
        close_session(&session);
        return Err(error);
    }
    if !session.valid() {
        close_session(&session);
        return Err(unavailable());
    }
    Ok(session.status.lock().clone())
}

pub async fn layout(owner: &str, bounds: CrewBounds) -> IdeResult<()> {
    if !bounds.valid() {
        return Err(IdeError::invalid("Invalid Crew bounds"));
    }
    let session = current(owner)?;
    native::layout(&session, bounds).await
}
pub async fn focus(owner: &str) -> IdeResult<()> {
    let session = current(owner)?;
    native::focus(&session).await
}

pub async fn account_controls(owner: &str, enabled: bool) -> IdeResult<()> {
    let session = current(owner)?;
    session.account_controls.store(enabled, Ordering::Release);
    native::theme(&session).await
}
pub async fn sign_out(owner: &str) -> IdeResult<()> {
    let _opening = OPENING.lock().await;
    let session = current(owner)?;
    if SESSIONS.lock().values().any(|other| other.auth.lock().is_some()) {
        return Err(unavailable());
    }
    native::sign_out(&session).await?;
    if !session.valid() {
        return Err(unavailable());
    }
    let all = SESSIONS.lock().values().cloned().collect::<Vec<_>>();
    for other in all {
        if !other.valid() {
            close_session(&other);
            continue;
        }
        other.account_generation.signed_out();
        other.authenticated.store(false, Ordering::Release);
        other.update(CrewState::SignedOut);
        let auth = other.auth.lock().take();
        if let Some(auth) = auth {
            let _ = auth.close();
        }
    }
    let all = SESSIONS.lock().values().cloned().collect::<Vec<_>>();
    for other in all {
        if other.valid() {
            let _ = native::navigate(&other, policy::page("/login")?).await;
        }
    }
    Ok(())
}
fn surface_initialization(session: &Session) -> String {
    let chat_controls = session.chat_controls.lock().clone();
    let (chat_enabled, chat_label) = match chat_controls {
        Some((enabled, label)) => (enabled, label),
        None => (false, String::new()),
    };
    format!(
        "{}({})({},{});({})({},{});({})({},{},{});",
        initialization(session),
        policy::ACCOUNT.trim().trim_end_matches(';'),
        serde_json::json!(policy::origin()),
        session.account_controls.load(Ordering::Acquire),
        chat::SCRIPT.trim().trim_end_matches(';'),
        serde_json::json!(policy::origin()),
        chat_enabled,
        chat::CONTROLS.trim().trim_end_matches(';'),
        serde_json::json!(policy::origin()),
        chat_enabled,
        serde_json::json!(chat_label)
    )
}
fn initialization(session: &Session) -> String {
    format!(
        "({})({},{},{},{});({})({});",
        policy::THEME.trim().trim_end_matches(';'),
        serde_json::json!(policy::origin()),
        session.dark.load(Ordering::Acquire),
        serde_json::json!(policy::STYLE),
        serde_json::json!(*session.theme_tokens.lock()),
        policy::OBSERVER.trim().trim_end_matches(';'),
        serde_json::json!(policy::origin())
    )
}
fn theme_script(session: &Session) -> String {
    format!(
        "window.__coldwaveCrewSetTheme?.({},{})",
        session.dark.load(Ordering::Acquire),
        serde_json::json!(*session.theme_tokens.lock())
    )
}
pub async fn theme(owner: &str, dark: bool, tokens: Option<BTreeMap<String, String>>) -> IdeResult<()> {
    let session = current(owner)?;
    if let Some(tokens) = tokens {
        policy::validate_theme_tokens(&tokens)?;
        *session.theme_tokens.lock() = tokens;
    }
    session.dark.store(dark, Ordering::Release);
    let auth = session.auth.lock().clone();
    if let Some(auth) = auth {
        let _ = auth.eval(theme_script(&session));
    }
    native::theme(&session).await
}
pub async fn reload(owner: &str) -> IdeResult<()> {
    let session = current(owner)?;
    let path = session.path.lock().clone();
    session.update(CrewState::Loading);
    native::navigate(&session, path).await
}

fn chat_scope(session: &Session, scope: &CrewChatScope, epoch: u64) -> IdeResult<()> {
    scope.validate()?;
    let project = local_project(&session.app, &session.owner)?;
    let status = session.status.lock();
    if !session.valid()
        || !session.account_generation.can_observe(epoch)
        || project.root.to_string_lossy() != scope.root
        || status.state != CrewState::Ready
        || status.account.as_deref() != Some(scope.account.as_str())
    {
        return Err(IdeError::unavailable("Crew account or project changed"));
    }
    Ok(())
}
async fn chat_call(
    session: &Session,
    scope: &CrewChatScope,
    operation: serde_json::Value,
    cancel: CancellationToken,
) -> IdeResult<String> {
    let epoch = session.account_generation.capture();
    chat_scope(session, scope, epoch)?;
    if cancel.is_cancelled() {
        return Err(IdeError::cancelled());
    }
    let request_id = format!("chat-{}-{}", session.id, NEXT.fetch_add(1, Ordering::Relaxed));
    let source = format!(
        "return JSON.stringify(await window.__coldwaveCrewChat?.request({},{},{}))",
        serde_json::json!(request_id),
        serde_json::json!(scope),
        operation
    );
    let result = tokio::select! {
        biased;
        _ = cancel.cancelled() => {
            let _ = native::chat(session, format!("window.__coldwaveCrewChat?.cancel({});return 'null'", serde_json::json!(request_id))).await;
            Err(IdeError::cancelled())
        },
        result = native::chat(session, source) => result,
    }?;
    chat_scope(session, scope, epoch)?;
    Ok(result)
}
pub async fn chat_request(
    owner: &str,
    scope: CrewChatScope,
    operation: CrewChatRequest,
    cancel: CancellationToken,
) -> IdeResult<CrewChatResponse> {
    scope.validate()?;
    operation.validate()?;
    let session = current(owner)?;
    let needs_serial = matches!(
        &operation,
        CrewChatRequest::Send { .. }
            | CrewChatRequest::MemberAnswer { .. }
            | CrewChatRequest::TaskCreate { .. }
            | CrewChatRequest::TaskSend { .. }
            | CrewChatRequest::TaskAnswer { .. }
            | CrewChatRequest::Controls { .. }
            | CrewChatRequest::HandoffComplete { .. }
            | CrewChatRequest::TaskHandoffComplete { .. }
            | CrewChatRequest::NewTaskHandoffComplete { .. }
    );
    let _serial = if needs_serial {
        Some(tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err(IdeError::cancelled()),
            guard = session.chat_lock.lock() => guard,
        })
    } else {
        None
    };
    let raw = chat_call(&session, &scope, serde_json::json!(operation), cancel).await?;
    let response = chat::response(&raw, &operation)?;
    if let CrewChatRequest::Controls { enabled, label } = &operation
        && response.status == 200
    {
        *session.chat_controls.lock() = Some((*enabled, label.clone()));
        let _ = native::theme(&session).await;
    }
    Ok(response)
}
pub async fn chat_selection(
    owner: &str,
    pending: bool,
    cancel: CancellationToken,
) -> IdeResult<Option<CrewChatSelection>> {
    let session = current(owner)?;
    let _serial = if pending {
        Some(tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err(IdeError::cancelled()),
            guard = session.chat_lock.lock() => guard,
        })
    } else {
        None
    };
    let verified = status(owner).await?;
    let account = verified.account.filter(|_| verified.state == CrewState::Ready).ok_or_else(unavailable)?;
    let root = local_project(&session.app, owner)?.root.to_string_lossy().into_owned();
    let scope = CrewChatScope { root: root.clone(), account: account.clone() };
    let raw = chat_call(&session, &scope, serde_json::json!({"kind":"selection","pending":pending}), cancel).await?;
    chat::selection(&raw, &scope)
}

async fn auth_probe(window: &WebviewWindow) -> Option<CrewStatus> {
    let (tx, rx) = oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let expression = format!(
        "location.origin === {} ? JSON.stringify(window.__coldwaveCrewState ?? null) : 'null'",
        serde_json::json!(policy::origin())
    );
    window
        .eval_with_callback(expression, move |value| {
            if let Some(tx) = tx.lock().take() {
                let _ = tx.send(value);
            }
        })
        .ok()?;
    let value = tokio::time::timeout(std::time::Duration::from_secs(3), rx).await.ok()?.ok()?;
    if let Ok(inner) = serde_json::from_str::<String>(&value) {
        serde_json::from_str(&inner).ok()
    } else {
        serde_json::from_str(&value).ok()
    }
}

pub async fn status(owner: &str) -> IdeResult<CrewStatus> {
    if !supported() {
        return Ok(CrewStatus { state: CrewState::Unsupported, account: None });
    }
    let session = current(owner)?;
    let mut epoch = session.account_generation.capture();
    let auth = session.auth.lock().clone();
    if let Some(auth) = auth {
        let result = auth_probe(&auth).await;
        let _opening = OPENING.lock().await;
        if !session.valid() {
            close_session(&session);
            return Err(unavailable());
        }
        if session.account_generation.capture() != epoch {
            return Ok(session.status.lock().clone());
        }
        if !session.auth.lock().as_ref().is_some_and(|w| w.label() == auth.label()) {
            return Ok(session.status.lock().clone());
        }
        if let Some(result) = result
            && matches!(result.state, CrewState::Ready | CrewState::AccessRequired)
        {
            session.auth.lock().take();
            let _ = auth.close();
            let all = SESSIONS.lock().values().cloned().collect::<Vec<_>>();
            for other in all {
                if !other.valid() {
                    close_session(&other);
                    continue;
                }
                other.account_generation.signed_in();
                other.update(CrewState::Loading);
                let path = other.path.lock().clone();
                let _ = native::navigate(&other, path).await;
            }
            if let Some(owner) = session.app.get_webview_window(owner) {
                let _ = owner.set_focus();
            }
            epoch = session.account_generation.capture();
        } else {
            return Ok(CrewStatus { state: CrewState::SigningIn, account: None });
        }
    }
    if !session.account_generation.can_observe(epoch) {
        return Ok(session.status.lock().clone());
    }
    if let Ok(mut result) = native::probe(&session).await {
        let _opening = OPENING.lock().await;
        if !session.valid() {
            close_session(&session);
            return Err(unavailable());
        }
        if session.account_generation.capture() != epoch {
            return Ok(session.status.lock().clone());
        }
        let previous = session.status.lock().clone();
        if matches!(result.state, CrewState::Ready | CrewState::AccessRequired) {
            session.authenticated.store(true, Ordering::Release);
        }
        let expired = result.state == CrewState::SignedOut && session.authenticated.swap(false, Ordering::AcqRel);
        if result.state == CrewState::SignedOut {
            if expired || previous.state == CrewState::SessionExpired {
                result.state = CrewState::SessionExpired;
            } else if previous.state == CrewState::SignInCancelled {
                result.state = CrewState::SignInCancelled;
            }
        }
        *session.status.lock() = result.clone();
        if expired {
            let all = SESSIONS.lock().values().filter(|other| other.owner != owner).cloned().collect::<Vec<_>>();
            for other in all {
                if !other.valid() {
                    close_session(&other);
                    continue;
                }
                other.authenticated.store(false, Ordering::Release);
                let _ = native::navigate(&other, policy::page("/login")?).await;
                other.update(CrewState::SessionExpired);
            }
        }
    }
    if session.status.lock().state == CrewState::Loading && session.loading_since.lock().elapsed().as_secs() >= 30 {
        session.update(CrewState::Error);
    }
    Ok(session.status.lock().clone())
}

pub async fn sign_in(owner: &str) -> IdeResult<()> {
    let _opening = OPENING.lock().await;
    let session = current(owner)?;
    let existing = SESSIONS.lock().values().find_map(|s| s.auth.lock().clone());
    if let Some(window) = existing {
        window.show().map_err(|_| unavailable())?;
        return window.set_focus().map_err(|_| unavailable());
    }
    let label = format!("crew-auth-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let script = initialization(&session);
    let navigation_session = Arc::downgrade(&session);
    let builder = WebviewWindowBuilder::new(
        &session.app,
        label.clone(),
        tauri::WebviewUrl::External(policy::page("/login")?.parse().unwrap()),
    )
    .title("Crew")
    .inner_size(880.0, 760.0)
    .min_inner_size(600.0, 500.0)
    .center()
    .initialization_script(script)
    .on_navigation(move |url| {
        navigation_session.upgrade().is_some_and(|session| session.valid())
            && ide_web::crew::navigation_allowed(&policy::origin(), url.as_str())
    })
    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
    #[cfg(target_os = "macos")]
    let builder =
        builder.data_store_identifier(ide_web::crew::storage_id(&session.app.config().identifier, &policy::origin()));
    let window = builder.build().map_err(|_| unavailable())?;
    if !session.valid() {
        let _ = window.destroy();
        close_session(&session);
        return Err(unavailable());
    }
    let weak = Arc::downgrade(&session);
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed)
            && let Some(session) = weak.upgrade()
        {
            let mut auth = session.auth.lock();
            if auth.as_ref().is_some_and(|w| w.label() == label) {
                auth.take();
                session.update(CrewState::SignInCancelled);
            }
        }
    });
    {
        let mut auth = session.auth.lock();
        if !session.valid() {
            drop(auth);
            let _ = window.destroy();
            close_session(&session);
            return Err(unavailable());
        }
        *auth = Some(window);
    }
    session.update(CrewState::SigningIn);
    Ok(())
}

fn close_session(session: &Session) {
    if session.closed.swap(true, Ordering::AcqRel) {
        return;
    }
    {
        let mut sessions = SESSIONS.lock();
        if sessions.get(&session.owner).is_some_and(|current| current.id == session.id) {
            sessions.remove(&session.owner);
        }
    }
    let auth = session.auth.lock().take();
    if let Some(window) = auth {
        let _ = window.destroy();
    }
    native::close(session);
}
pub fn close(owner: &str) {
    let session = SESSIONS.lock().get(owner).cloned();
    if let Some(session) = session {
        close_session(&session);
    }
}
pub fn close_all() {
    let sessions = SESSIONS.lock().values().cloned().collect::<Vec<_>>();
    for session in sessions {
        close_session(&session);
    }
}

#[cfg(all(debug_assertions, target_os = "macos"))]
pub async fn diagnostics(owner: &str, capture: bool) -> IdeResult<serde_json::Value> {
    let session = current(owner)?;
    let mut result = native::diagnostics(&session).await?;
    if capture {
        result["png"] = native::screenshot(&session).await?.into();
    }
    Ok(result)
}

#[cfg(test)]
mod lifetime_tests {
    use super::*;

    #[test]
    fn logout_rejects_old_and_new_probes_of_other_windows_until_verified_sign_in() {
        let account = AccountGeneration::default();
        let before_logout = account.capture();
        assert!(account.can_observe(before_logout));
        account.signed_out();
        let during_navigation = account.capture();
        assert!(!account.can_observe(before_logout));
        assert!(!account.can_observe(during_navigation));
        account.signed_in();
        assert!(!account.can_observe(during_navigation));
        assert!(account.can_observe(account.capture()));
    }

    #[test]
    fn new_verified_identity_rejects_previous_account_observations() {
        let account = AccountGeneration::default();
        let old_account = account.capture();
        account.signed_in();
        assert!(!account.can_observe(old_account));
        assert!(account.can_observe(account.capture()));
    }

    #[test]
    fn a_reopened_project_with_the_same_path_is_a_different_scope() {
        let original = Arc::new("/project");
        let lease = ProjectLease::new(&original);
        assert!(lease.valid(Some(&original), true, true));
        let replacement = Arc::new("/project");
        assert!(!lease.valid(Some(&replacement), true, true));
        assert!(!lease.valid(Some(&original), true, true));
    }

    #[test]
    fn restriction_close_and_remote_switch_cannot_revive_a_session() {
        for (present, trusted, local_owner) in [(true, false, true), (false, true, true), (true, true, false)] {
            let project = Arc::new("/project");
            let lease = ProjectLease::new(&project);
            assert!(lease.valid(Some(&project), true, true));
            assert!(!lease.valid(present.then_some(&project), trusted, local_owner));
            assert!(!lease.valid(Some(&project), true, true));
        }
    }

    #[tokio::test]
    async fn revoked_scope_closes_without_another_frontend_request() {
        use std::sync::atomic::AtomicUsize;
        let active = Arc::new(AtomicBool::new(true));
        let probes = Arc::new(AtomicUsize::new(0));
        let closed = Arc::new(AtomicUsize::new(0));
        let observed = probes.clone();
        let cleanup = closed.clone();
        let task = tokio::spawn(watch_scope(
            Arc::downgrade(&active),
            move |active| {
                observed.fetch_add(1, Ordering::AcqRel);
                active.load(Ordering::Acquire)
            },
            move |_| {
                cleanup.fetch_add(1, Ordering::AcqRel);
            },
            std::time::Duration::from_millis(5),
        ));
        tokio::time::timeout(std::time::Duration::from_secs(1), async {
            while probes.load(Ordering::Acquire) == 0 {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        assert_eq!(closed.load(Ordering::Acquire), 0);
        active.store(false, Ordering::Release);
        tokio::time::timeout(std::time::Duration::from_secs(1), task).await.unwrap().unwrap();
        assert_eq!(closed.load(Ordering::Acquire), 1);
    }

    #[tokio::test]
    async fn lifetime_monitor_does_not_retain_a_closed_surface() {
        let active = Arc::new(AtomicBool::new(true));
        let weak = Arc::downgrade(&active);
        let task = tokio::spawn(watch_scope(
            weak.clone(),
            |active| active.load(Ordering::Acquire),
            |_| panic!("Dropped surfaces need no additional cleanup"),
            std::time::Duration::from_millis(5),
        ));
        tokio::task::yield_now().await;
        drop(active);
        tokio::time::timeout(std::time::Duration::from_secs(1), task).await.unwrap().unwrap();
        assert!(weak.upgrade().is_none());
    }
}
