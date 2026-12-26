pub mod settings;
pub mod updater;

use settings::{
    ensure_all_e2ee_migrated, load_early, normalize_fb_origin, profile_webview_dir,
    purge_messenger_worker_caches, purge_poison_caches_on_startup, repair_e2ee_storage,
    save_early, wipe_profile, AccountProfile, BetterFacebookSettings, FbSettingsView,
};
use std::io::Write;
use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{Color, DownloadEvent, NewWindowResponse, PageLoadEvent, Webview, WebviewBuilder},
    window::WindowBuilder,
    AppHandle, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Rect, State,
    Theme, Url, WebviewUrl, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;
use updater::{UpdateChannel, UpdateCheckResult};

fn fb_origin_url(settings: &BetterFacebookSettings, path: &str) -> String {
    let base = normalize_fb_origin(&settings.preferred_fb_origin);
    let clean_path = if path.starts_with('/') { path } else { "/" };
    format!("{base}{clean_path}")
}

const SIDEBAR_WIDTH_LOGICAL: f64 = 204.0;
const SIDEBAR_COMPACT_WIDTH_LOGICAL: f64 = 64.0;
const SIDEBAR_COMPACT_BREAKPOINT_LOGICAL: f64 = 1020.0;
const INITIAL_WIDTH: f64 = 1240.0;
const INITIAL_HEIGHT: f64 = 780.0;

const MAX_COPY_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_SAVE_MEDIA_BYTES: u64 = 100 * 1024 * 1024;

const TRACKING_PARAMS: &[&str] = &[
    "fbclid",
    "mibextid",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "hrc",
    "__tn__",
];

/// Tiny all-frames guard registered via WebView2 `AddScriptToExecuteOnDocumentCreated` so
/// same-origin iframes on Facebook/Messenger cannot register `/sw?s=push` either.
#[cfg(target_os = "windows")]
const SW_GUARD_ALL_FRAMES_JS: &str = r#"(() => {
  try {
    if (!/(?:^|\.)(?:facebook|messenger)\.com$/i.test(location.hostname)) return;
    const isPushSw = (rawUrl) => {
      try {
        const u = new URL(String(rawUrl || ''), location.href);
        if (!/(?:^|\.)(?:facebook|messenger)\.com$/i.test(u.hostname)) return false;
        if (!/^\/sw(?:\.js)?$/i.test(u.pathname)) return false;
        const s = u.searchParams.get('s');
        return !s || s.toLowerCase() === 'push';
      } catch {
        return /^\/sw(?:\.js)?(?:\?.*s=push)?$/i.test(String(rawUrl || ''));
      }
    };
    if (typeof ServiceWorkerContainer !== 'undefined' && ServiceWorkerContainer.prototype) {
      const orig = ServiceWorkerContainer.prototype.register;
      if (orig && !orig.__bfSwGuarded) {
        const wrapped = function (scriptURL, options) {
          if (isPushSw(scriptURL)) {
            return Promise.reject(new DOMException('Facebook push ServiceWorker disabled in desktop client', 'SecurityError'));
          }
          return orig.call(this, scriptURL, options);
        };
        wrapped.__bfSwGuarded = true;
        try {
          Object.defineProperty(ServiceWorkerContainer.prototype, 'register', {
            value: wrapped,
            writable: true,
            configurable: true,
          });
        } catch {
          ServiceWorkerContainer.prototype.register = wrapped;
        }
      }
    }
  } catch {}
})();"#;

static QUITTING: AtomicBool = AtomicBool::new(false);
static IS_SUSPENDED: AtomicBool = AtomicBool::new(false);
static OVERLAY_OPEN: AtomicBool = AtomicBool::new(false);
static FB_REOPENING: AtomicBool = AtomicBool::new(false);
static FB_ERROR_SCREEN: AtomicBool = AtomicBool::new(false);
static IS_AUTH_SCREEN: AtomicBool = AtomicBool::new(false);
static IS_LIGHT: AtomicBool = AtomicBool::new(false);
static IS_COMPACT_RAIL: AtomicBool = AtomicBool::new(false);
static WAS_NARROW_WINDOW: AtomicBool = AtomicBool::new(false);
static NARROW_EXPAND_OVERRIDE: AtomicBool = AtomicBool::new(false);
static UPDATING: AtomicBool = AtomicBool::new(false);
static WEBVIEW_BROWSER_PID: AtomicU32 = AtomicU32::new(0);
static SHELL_BROWSER_PID: AtomicU32 = AtomicU32::new(0);
#[cfg(target_os = "windows")]
static LAST_PROCESS_RECOVERY_SECS: AtomicU64 = AtomicU64::new(0);
#[cfg(target_os = "windows")]
static PROCESS_RECOVERY_COUNT: AtomicU32 = AtomicU32::new(0);
static ON_MESSENGER: AtomicBool = AtomicBool::new(false);
static LAST_MESSENGER_URL: Mutex<Option<String>> = Mutex::new(None);
static LAST_FB_URL: Mutex<Option<String>> = Mutex::new(None);
static LAST_FAILED_URL: Mutex<Option<String>> = Mutex::new(None);
static LAST_ERROR_PAYLOAD: Mutex<Option<serde_json::Value>> = Mutex::new(None);
static LAST_SHELL_SYNC: Mutex<Option<serde_json::Value>> = Mutex::new(None);
static PENDING_OVERLAY_SECTION: Mutex<Option<String>> = Mutex::new(None);
static DIAG_LOG_LOCK: Mutex<()> = Mutex::new(());
#[cfg(target_os = "windows")]
const APP_USER_MODEL_ID: &str = "com.maru.betterfacebook";
#[cfg(target_os = "windows")]
static INSTANCE_MUTEX_HANDLE: AtomicUsize = AtomicUsize::new(0);
#[cfg(target_os = "windows")]
static ACTIVATE_EVENT_HANDLE: AtomicUsize = AtomicUsize::new(0);
#[cfg(target_os = "windows")]
static BLOCK_ADS: AtomicBool = AtomicBool::new(true);
static ADS_BLOCKED_COUNT: AtomicUsize = AtomicUsize::new(0);

struct AppState {
    settings: Mutex<BetterFacebookSettings>,
}

fn is_external_redirect_shim(url: &Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let h = host.to_ascii_lowercase();
    if matches!(
        h.as_str(),
        "l.facebook.com" | "lm.facebook.com" | "l.messenger.com" | "lm.messenger.com"
    ) {
        return true;
    }
    let p = url.path().to_ascii_lowercase();
    // Never unwrap `/flx/warn`: that is Meta's malicious/phishing link warning interstitial.
    (h == "facebook.com"
        || h.ends_with(".facebook.com")
        || h == "messenger.com"
        || h.ends_with(".messenger.com"))
        && p == "/l.php"
}

fn is_internal_facebook_host(host: &str) -> bool {
    let h = host.to_ascii_lowercase();
    if matches!(
        h.as_str(),
        "l.facebook.com" | "lm.facebook.com" | "l.messenger.com" | "lm.messenger.com"
    ) {
        return false;
    }
    h == "facebook.com"
        || h.ends_with(".facebook.com")
        || h == "messenger.com"
        || h.ends_with(".messenger.com")
        || h == "fbcdn.net"
        || h.ends_with(".fbcdn.net")
        || h == "facebook.net"
        || h.ends_with(".facebook.net")
        || h == "fb.com"
        || h.ends_with(".fb.com")
        || h == "meta.com"
        || h.ends_with(".meta.com")
        || h == "fbsbx.com"
        || h.ends_with(".fbsbx.com")
}

#[cfg(target_os = "windows")]
fn is_trusted_permission_origin(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    matches!(
        host.to_ascii_lowercase().as_str(),
        "facebook.com"
            | "www.facebook.com"
            | "web.facebook.com"
            | "messenger.com"
            | "www.messenger.com"
    )
}

fn is_allowed_meta_cdn_url(raw: &str) -> Option<Url> {
    let parsed = Url::parse(raw.trim()).ok()?;
    if parsed.scheme() != "https"
        || parsed.port().is_some()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    if matches!(
        host.as_str(),
        "l.facebook.com" | "lm.facebook.com" | "l.messenger.com" | "lm.messenger.com"
    ) {
        return None;
    }
    let allowed = host == "fbcdn.net"
        || host.ends_with(".fbcdn.net")
        || host == "fbsbx.com"
        || host.ends_with(".fbsbx.com")
        || host == "facebook.com"
        || host.ends_with(".facebook.com");
    allowed.then_some(parsed)
}

fn is_explicit_attachment_download_url(url: &Url) -> bool {
    url.query_pairs()
        .any(|(k, v)| (k == "dl" && v == "1") || (k == "download" && v == "1"))
}

fn is_media_download_url(url: &Url) -> bool {
    if url.scheme() == "blob" {
        return true;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let h = host.to_ascii_lowercase();
    let is_cdn = h == "fbcdn.net"
        || h.ends_with(".fbcdn.net")
        || h == "fbsbx.com"
        || h.ends_with(".fbsbx.com");
    is_cdn || is_explicit_attachment_download_url(url)
}

fn unique_download_path(dir: &std::path::Path, file_name: &std::ffi::OsStr) -> std::path::PathBuf {
    let target = dir.join(file_name);
    if !target.exists() {
        return target;
    }
    let stem = target
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("facebook-media")
        .to_string();
    let ext = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{e}"))
        .unwrap_or_default();
    for i in 1..=999 {
        let candidate = dir.join(format!("{stem} ({i}){ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    dir.join(format!("{stem}-{ts}{ext}"))
}

fn is_facebook_web_host(host: &str) -> bool {
    matches!(
        host.to_ascii_lowercase().as_str(),
        "facebook.com" | "www.facebook.com" | "web.facebook.com"
    )
}

fn is_messenger_host(host: &str) -> bool {
    matches!(
        host.to_ascii_lowercase().as_str(),
        "messenger.com" | "www.messenger.com"
    )
}

const NATIVE_MESSENGER_THREAD_FRAGMENT: &str = "__bf_native_messenger_thread";

fn is_messenger_path(path: &str) -> bool {
    path == "/messages" || path.starts_with("/messages/")
}

fn is_messenger_url(url: &Url) -> bool {
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    (is_facebook_web_host(host) && is_messenger_path(url.path())) || is_messenger_host(host)
}

fn is_messenger_thread_url(url: &Url) -> bool {
    if !is_messenger_url(url) {
        return false;
    }
    let path = url.path();
    let rest = if url.host_str().is_some_and(is_messenger_host) {
        path.strip_prefix("/e2ee/t/")
            .or_else(|| path.strip_prefix("/t/"))
            .or_else(|| path.strip_prefix("/archived/t/"))
            .or_else(|| path.strip_prefix("/requests/t/"))
            .or_else(|| path.strip_prefix("/filtered/t/"))
    } else {
        path.strip_prefix("/messages/e2ee/t/")
            .or_else(|| path.strip_prefix("/messages/t/"))
            .or_else(|| path.strip_prefix("/messages/archived/t/"))
            .or_else(|| path.strip_prefix("/messages/requests/t/"))
            .or_else(|| path.strip_prefix("/messages/filtered/t/"))
    };
    let Some(id) = rest else {
        return false;
    };
    let id = id.strip_suffix('/').unwrap_or(id);
    !id.is_empty()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn canonicalize_fb_url(settings: &BetterFacebookSettings, raw: &Url) -> Url {
    let mut resolved = raw.clone();
    if let Some(target_host) = resolved.host_str().map(str::to_string) {
        if is_facebook_web_host(&target_host) {
            let canonical = fb_origin_url(settings, "/");
            if let Ok(canonical_url) = Url::parse(&canonical) {
                if let Some(host) = canonical_url.host_str() {
                    if !target_host.eq_ignore_ascii_case(host) {
                        let _ = resolved.set_host(Some(host));
                    }
                }
            }
        }
    }
    resolved
}

fn current_fb_url(app: &AppHandle) -> Option<Url> {
    app.get_webview("fb").and_then(|view| view.url().ok())
}

fn remember_fb_url(url: &Url) {
    if matches!(url.scheme(), "http" | "https") && url.host_str().is_some_and(is_internal_facebook_host) {
        if let Ok(mut guard) = LAST_FB_URL.lock() {
            *guard = Some(url.as_str().to_string());
        }
    }
    let messenger = is_messenger_url(url);
    ON_MESSENGER.store(messenger, Ordering::Relaxed);
    if messenger {
        if let Ok(mut guard) = LAST_MESSENGER_URL.lock() {
            *guard = Some(url.as_str().to_string());
        }
    }
}

fn current_messenger_thread(app: &AppHandle) -> Option<Url> {
    let settings = current_settings(app);
    if let Some(current) = current_fb_url(app) {
        if is_messenger_thread_url(&current) {
            return Some(canonicalize_fb_url(&settings, &current));
        }
    }
    let saved = LAST_MESSENGER_URL.lock().ok().and_then(|g| g.clone())?;
    let parsed = Url::parse(&saved).ok()?;
    if is_messenger_thread_url(&parsed) {
        Some(canonicalize_fb_url(&settings, &parsed))
    } else {
        None
    }
}

fn unwrap_and_clean_url(raw: &Url) -> Url {
    let mut resolved = raw.clone();
    // Unwrap nested redirect shims in a bounded loop (max 3 hops).
    for _ in 0..3 {
        if !is_external_redirect_shim(&resolved) {
            break;
        }
        let extracted = resolved
            .query_pairs()
            .find(|(k, _)| k == "u" || k == "href")
            .map(|(_, v)| v.into_owned());
        let Some(target) = extracted else {
            break;
        };
        let Ok(parsed) = Url::parse(&target) else {
            break;
        };
        if !matches!(parsed.scheme(), "http" | "https") {
            return parsed;
        }
        resolved = parsed;
    }

    if matches!(resolved.scheme(), "http" | "https") {
        let kept: Vec<(String, String)> = resolved
            .query_pairs()
            .filter(|(k, _)| {
                let lower = k.to_ascii_lowercase();
                !TRACKING_PARAMS.contains(&lower.as_str())
            })
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();

        if kept.is_empty() {
            resolved.set_query(None);
        } else {
            let mut pairs = resolved.query_pairs_mut();
            pairs.clear();
            for (k, v) in kept {
                pairs.append_pair(&k, &v);
            }
        }
    }

    resolved
}

fn is_browser_internal_scheme(scheme: &str) -> bool {
    matches!(
        scheme.to_ascii_lowercase().as_str(),
        "edge" | "chrome" | "chrome-error" | "chrome-extension" | "view-source" | "devtools"
    )
}

fn is_allowed_in_app_url(url: &Url) -> bool {
    let scheme = url.scheme().to_ascii_lowercase();
    if is_browser_internal_scheme(&scheme) {
        return false;
    }
    match scheme.as_str() {
        "about" => url.as_str() == "about:blank" || url.as_str() == "about:srcdoc",
        "blob" | "tauri" => true,
        "http" | "https" => {
            let Some(host) = url.host_str() else {
                return false;
            };
            if host == "tauri.localhost" || host == "ipc.localhost" {
                return true;
            }
            if is_external_redirect_shim(url) {
                return false;
            }
            is_internal_facebook_host(host)
        }
        _ => false,
    }
}

fn current_settings(app: &AppHandle) -> BetterFacebookSettings {
    app.try_state::<AppState>()
        .and_then(|s| s.settings.lock().ok().map(|g| g.clone()))
        .unwrap_or_default()
}

fn open_in_default_browser(app: &AppHandle, raw: &Url) {
    let cleaned = unwrap_and_clean_url(raw);
    if matches!(cleaned.scheme(), "http" | "https") {
        let _ = app.opener().open_url(cleaned.as_str(), None::<&str>);
    }
}

fn build_inject_bundle(settings: &BetterFacebookSettings, startup_thread: Option<&Url>) -> String {
    let fb_view = FbSettingsView::from(settings);
    let json = serde_json::to_string(&fb_view).unwrap_or_else(|_| "{}".to_string());
    let thread_init = startup_thread.map_or_else(String::new, |thread| {
        let config = serde_json::json!({
            "url": thread.as_str(),
            "origin": thread.origin().ascii_serialization(),
            "id": format!("{}-{:?}", std::process::id(), SystemTime::now()),
        });
        format!(
            "(() => {{ const thread = {config}; if (window === window.top && location.origin === thread.origin) window.__BF_STARTUP_MESSENGER_THREAD__ = thread; }})();"
        )
    });
    format!(
        "(() => {{ if (window === window.top && location.protocol === 'https:' && /(?:^|\\.)(?:facebook|messenger)\\.com$/i.test(location.hostname)) {{ window.__BF_INITIAL_SETTINGS__ = {json}; }} }})();\n{thread_init}\n{}\n{}",
        include_str!("loading.js"),
        include_str!("inject.js")
    )
}

fn compute_sidebar_layout(app: &AppHandle, logical_width: f64) -> (bool, bool, f64) {
    let is_narrow = logical_width < SIDEBAR_COMPACT_BREAKPOINT_LOGICAL;
    let prev_narrow = WAS_NARROW_WINDOW.swap(is_narrow, Ordering::Relaxed);
    if prev_narrow != is_narrow {
        NARROW_EXPAND_OVERRIDE.store(false, Ordering::Relaxed);
    }
    let user_collapsed = current_settings(app).sidebar_collapsed;
    let compact = user_collapsed || (is_narrow && !NARROW_EXPAND_OVERRIDE.load(Ordering::Relaxed));
    let width = if compact {
        SIDEBAR_COMPACT_WIDTH_LOGICAL
    } else {
        SIDEBAR_WIDTH_LOGICAL
    };
    (compact, is_narrow, width)
}

fn relayout_webviews(app: &AppHandle) {
    let Some(win) = app.get_window("main") else {
        return;
    };
    if IS_SUSPENDED.load(Ordering::SeqCst) || win.is_minimized().unwrap_or(false) {
        return;
    };
    let Ok(phys) = win.inner_size() else {
        return;
    };
    if phys.width == 0 || phys.height == 0 {
        return;
    }

    let scale = win.scale_factor().unwrap_or(1.0);
    let logical_w = phys.width as f64 / scale;
    let (compact, is_narrow, sidebar_logical) = compute_sidebar_layout(app, logical_w);
    let compact_changed = IS_COMPACT_RAIL.swap(compact, Ordering::Relaxed) != compact;
    let sidebar_phys = ((sidebar_logical * scale).round() as u32).min(phys.width);
    let overlay_open = OVERLAY_OPEN.load(Ordering::SeqCst);
    let cover_reopen = FB_REOPENING.load(Ordering::SeqCst);
    let error_screen = FB_ERROR_SCREEN.load(Ordering::SeqCst);
    let shell_full_width = overlay_open || cover_reopen || error_screen;
    let fb_webview = app.get_webview("fb");
    let auth_screen = IS_AUTH_SCREEN.load(Ordering::SeqCst);
    let bounds = |left, width| Rect {
        position: PhysicalPosition::new(left as i32, 0).into(),
        size: PhysicalSize::new(width, phys.height).into(),
    };

    if let Some(shell) = app.get_webview("shell") {
        if compact_changed {
            let _ = shell.eval(&format!("window.__shellSetCompact?.({compact}, {is_narrow});"));
        }
        if auth_screen && !shell_full_width {
            let _ = shell.hide();
        } else {
            let width = if shell_full_width {
                phys.width
            } else {
                sidebar_phys
            };
            let _ = shell.set_bounds(bounds(0, width));
            let _ = shell.show();
        }
    }

    if let Some(fb) = fb_webview {
        let _ = fb.show();
        if shell_full_width {
            // Park off-screen while Menu overlay, reopen cover, or native offline screen is open
            // so Messenger E2EE workers never throttle and Edge error pages never show.
            let width = phys.width.saturating_sub(sidebar_phys).max(320);
            let _ = fb.set_bounds(bounds(phys.width, width));
        } else {
            let left = if auth_screen { 0 } else { sidebar_phys };
            let _ = fb.set_bounds(bounds(left, phys.width - left));
        }
    }
}

fn show_fb_error_screen(app: &AppHandle, title: &str, message: &str, failed_url: Option<String>) {
    if QUITTING.load(Ordering::SeqCst) || FB_REOPENING.load(Ordering::SeqCst) {
        return;
    }
    if let Some(url) = failed_url {
        if let Ok(mut guard) = LAST_FAILED_URL.lock() {
            *guard = Some(url);
        }
    }
    let payload = serde_json::json!({
        "visible": true,
        "title": title,
        "message": message,
    });
    if let Ok(mut guard) = LAST_ERROR_PAYLOAD.lock() {
        *guard = Some(payload.clone());
    }
    FB_ERROR_SCREEN.store(true, Ordering::SeqCst);
    let app_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        relayout_webviews(&app_main);
        if let Some(shell) = app_main.get_webview("shell") {
            let _ = shell.eval(&format!("window.__shellSetError?.({payload});"));
        }
    });
}

fn clear_fb_error_screen(app: &AppHandle) {
    let was_err = FB_ERROR_SCREEN.swap(false, Ordering::SeqCst);
    if let Ok(mut guard) = LAST_ERROR_PAYLOAD.lock() {
        *guard = None;
    }
    if !was_err {
        return;
    }
    let app_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(shell) = app_main.get_webview("shell") {
            let _ = shell.eval("window.__shellSetError?.({\"visible\":false});");
        }
        relayout_webviews(&app_main);
    });
}

#[cfg(target_os = "windows")]
fn wait_for_previous_pid(pid: u32) -> bool {
    use windows::Win32::Foundation::{
        CloseHandle, ERROR_ACCESS_DENIED, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };
    if pid == 0 {
        return true;
    }
    let exited = unsafe {
        match OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            Ok(handle) => {
                // WebView2 needs time to flush IndexedDB/LevelDB (Messenger E2EE state) on exit.
                let result = WaitForSingleObject(handle, 15000);
                let _ = CloseHandle(handle);
                result == WAIT_OBJECT_0
            }
            Err(error) => {
                // ERROR_INVALID_PARAMETER: PID no longer exists.
                // ERROR_ACCESS_DENIED: PID was recycled by a privileged/system process.
                let code = error.code();
                code == windows::core::HRESULT::from_win32(ERROR_INVALID_PARAMETER.0)
                    || code == windows::core::HRESULT::from_win32(ERROR_ACCESS_DENIED.0)
            }
        }
    };
    std::thread::sleep(std::time::Duration::from_millis(180));
    exited
}

#[cfg(not(target_os = "windows"))]
fn wait_for_previous_pid(_pid: u32) -> bool {
    std::thread::sleep(std::time::Duration::from_millis(400));
    true
}

#[cfg(target_os = "windows")]
fn trim_process_working_set() {
    use std::collections::HashSet;
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Memory::{
        SetProcessWorkingSetSizeEx, SETPROCESSWORKINGSETSIZEEX_FLAGS,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcess, GetCurrentProcessId, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SET_QUOTA,
    };

    unsafe {
        let _ = SetProcessWorkingSetSizeEx(
            GetCurrentProcess(),
            usize::MAX,
            usize::MAX,
            SETPROCESSWORKINGSETSIZEEX_FLAGS::default(),
        );

        let self_pid = GetCurrentProcessId();
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return;
        };

        let mut entries: Vec<(u32, u32)> = Vec::new();
        let mut pe = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };

        if Process32FirstW(snap, &mut pe).is_ok() {
            loop {
                entries.push((pe.th32ProcessID, pe.th32ParentProcessID));
                if Process32NextW(snap, &mut pe).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);

        let mut tree_pids: HashSet<u32> = HashSet::new();
        tree_pids.insert(self_pid);
        for _ in 0..3 {
            let mut added = false;
            for &(pid, ppid) in &entries {
                if tree_pids.contains(&ppid) && tree_pids.insert(pid) {
                    added = true;
                }
            }
            if !added {
                break;
            }
        }

        for pid in tree_pids {
            if pid == self_pid {
                continue;
            }
            if let Ok(handle) = OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA,
                false,
                pid,
            ) {
                let _ = SetProcessWorkingSetSizeEx(
                    handle,
                    usize::MAX,
                    usize::MAX,
                    SETPROCESSWORKINGSETSIZEEX_FLAGS::default(),
                );
                let _ = CloseHandle(handle);
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn trim_process_working_set() {}

#[cfg(target_os = "windows")]
fn allow_process_auto_recovery() -> bool {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let last = LAST_PROCESS_RECOVERY_SECS.load(Ordering::Relaxed);
    if now.saturating_sub(last) > 60 {
        LAST_PROCESS_RECOVERY_SECS.store(now, Ordering::Relaxed);
        PROCESS_RECOVERY_COUNT.store(1, Ordering::Relaxed);
        return true;
    }
    let count = PROCESS_RECOVERY_COUNT.fetch_add(1, Ordering::Relaxed) + 1;
    LAST_PROCESS_RECOVERY_SECS.store(now, Ordering::Relaxed);
    count <= 2
}

#[cfg(target_os = "windows")]
fn is_edge_branded_menu_item(name: &str, label: &str) -> bool {
    let n = name.trim().to_ascii_lowercase();
    let l = label.trim().replace('&', "").to_ascii_lowercase();

    // Always preserve native editing, selection, and Windows Proofing/Spellcheck commands.
    if matches!(
        n.as_str(),
        "undo"
            | "redo"
            | "cut"
            | "copy"
            | "paste"
            | "pasteandmatchstyle"
            | "delete"
            | "selectall"
            | "emoji"
            | "addtodictionary"
            | "writingdirection"
            | "spellcheck"
            | "spelling"
            | "autocorrect"
    ) {
        return false;
    }

    // Strip every Edge/browser chrome item that exposes WebView2 or breaks app immersion.
    let blocked_names = [
        "inspectelement",
        "viewsource",
        "webcapture",
        "webselect",
        "share",
        "readaloud",
        "saveas",
        "print",
        "createqrcode",
        "searchtheweb",
        "searchwithbing",
        "openlinkinnewwindow",
        "openlinkinprivatewindow",
        "openlinkinprofile",
        "copylinklocation",
        "reload",
        "back",
        "forward",
        "moretools",
        "smartactions",
        "collections",
        "sidebar",
        "visualsearch",
        "copilot",
        "drop",
        "translate",
        "magnify",
        "sendto",
        "edge",
        "askcopilot",
        "rewrite",
    ];
    if blocked_names.iter().any(|b| n.contains(b)) {
        return true;
    }

    let blocked_labels = [
        "inspect",
        "view page source",
        "view frame source",
        "screenshot",
        "web capture",
        "web select",
        "read aloud",
        "search the web",
        "search with bing",
        "search in sidebar",
        "microsoft edge",
        "copilot",
        "visual search",
        "create qr code",
        "save as",
        "print",
        "share",
        "more tools",
        "send to",
        "translate to",
        "rewrite with",
        "open link in new",
        "open link in inprivate",
    ];
    blocked_labels.iter().any(|b| l.contains(b))
}

#[cfg(target_os = "windows")]
fn configure_webview2_native_ux(webview: &Webview, app: AppHandle) {
    let track_browser = webview.label() == "fb";
    let _ = webview.with_webview(move |wv| unsafe {
        use webview2_com::{
            take_pwstr,
            Microsoft::Web::WebView2::Win32::{
                ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler,
                ICoreWebView2Settings4, ICoreWebView2Settings6, ICoreWebView2_11,
                COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND,
                COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR, COREWEBVIEW2_KEY_EVENT_KIND,
                COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN, COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN,
                COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY,
                COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ,
                COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS,
                COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
                COREWEBVIEW2_PROCESS_FAILED_KIND,
                COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
                COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED,
                COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
                COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
                COREWEBVIEW2_WEB_ERROR_STATUS, COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT,
                COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT,
                COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED,
                COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID,
                COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED,
                COREWEBVIEW2_WEB_ERROR_STATUS_CLIENT_CERTIFICATE_CONTAINS_ERRORS,
                COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED,
                COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET,
                COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED,
                COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED,
                COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED,
                COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE,
                COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT,
            },
            AcceleratorKeyPressedEventHandler, ContextMenuRequestedEventHandler,
            NavigationCompletedEventHandler, PermissionRequestedEventHandler,
            ProcessFailedEventHandler,
        };
        use windows::core::{BOOL, HSTRING, Interface, PWSTR};
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT,
        };

        let controller = wv.controller();
        let Ok(core) = controller.CoreWebView2() else {
            return;
        };
        let mut pid = 0u32;
        if core.BrowserProcessId(&mut pid).is_ok() && pid != 0 {
            if track_browser {
                WEBVIEW_BROWSER_PID.store(pid, Ordering::Relaxed);
            } else {
                SHELL_BROWSER_PID.store(pid, Ordering::Relaxed);
            }
        }
        if let Ok(settings) = core.Settings() {
            let _ = settings.SetIsStatusBarEnabled(false);
            let _ = settings.SetAreDevToolsEnabled(false);
            // Hide Edge's built-in "Hmm... can't reach this page" / no internet screen.
            let _ = settings.SetIsBuiltInErrorPageEnabled(false);
            if let Ok(s4) = settings.cast::<ICoreWebView2Settings4>() {
                // Hide Edge's "Save password" & autofill popups.
                let _ = s4.SetIsPasswordAutosaveEnabled(false);
                let _ = s4.SetIsGeneralAutofillEnabled(false);
            }
            if let Ok(s6) = settings.cast::<ICoreWebView2Settings6>() {
                let _ = s6.SetIsSwipeNavigationEnabled(false);
            }
        }

        // Block Edge-exposing keyboard shortcuts (F12, Ctrl+U View Source, Ctrl+J Downloads,
        // Ctrl+H History, Ctrl+S Save Page, Ctrl+Shift+I/J/C/S/E/U) while preserving normal app keys.
        let mut accel_token = 0i64;
        let _ = controller.add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else {
                    return Ok(());
                };
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                if args.KeyEventKind(&mut kind).is_err() {
                    return Ok(());
                }
                if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                    && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN
                {
                    return Ok(());
                }
                let mut vk = 0u32;
                if args.VirtualKey(&mut vk).is_err() {
                    return Ok(());
                }
                let ctrl = GetKeyState(VK_CONTROL.0 as i32) < 0;
                let shift = GetKeyState(VK_SHIFT.0 as i32) < 0;
                let alt = GetKeyState(VK_MENU.0 as i32) < 0;
                let block = vk == 0x7B // F12
                    || (ctrl && shift && matches!(vk, 0x49 | 0x4A | 0x43 | 0x53 | 0x45 | 0x55))
                    || (ctrl && !alt && matches!(vk, 0x55 | 0x4A | 0x48 | 0x53));
                if block {
                    let _ = args.SetHandled(true);
                }
                Ok(())
            })),
            &mut accel_token,
        );

        // Strip Edge-branded items from native context menus (keeping Windows Proofing / Edit).
        if let Ok(core11) = core.cast::<ICoreWebView2_11>() {
            let mut ctx_token = 0i64;
            let is_fb_view = track_browser;
            let _ = core11.add_ContextMenuRequested(
                &ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    let mut is_editable = BOOL(0);
                    if let Ok(target) = args.ContextMenuTarget() {
                        let _ = target.IsEditable(&mut is_editable);
                    }
                    if !is_fb_view && !is_editable.as_bool() {
                        let _ = args.SetHandled(true);
                        return Ok(());
                    }
                    let Ok(items) = args.MenuItems() else {
                        return Ok(());
                    };
                    let mut count = 0u32;
                    if items.Count(&mut count).is_err() || count == 0 {
                        return Ok(());
                    }
                    for i in (0..count).rev() {
                        let Ok(item) = items.GetValueAtIndex(i) else {
                            continue;
                        };
                        let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
                        if item.Kind(&mut kind).is_err()
                            || kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR
                        {
                            continue;
                        }
                        let mut raw_name = PWSTR::null();
                        let name = if item.Name(&mut raw_name).is_ok() {
                            take_pwstr(raw_name)
                        } else {
                            String::new()
                        };
                        let mut raw_label = PWSTR::null();
                        let label = if item.Label(&mut raw_label).is_ok() {
                            take_pwstr(raw_label)
                        } else {
                            String::new()
                        };
                        if is_edge_branded_menu_item(&name, &label) {
                            let _ = items.RemoveValueAtIndex(i);
                        }
                    }
                    // Collapse consecutive, leading, or trailing separators cleanly.
                    let mut rem_count = 0u32;
                    if items.Count(&mut rem_count).is_ok() && rem_count > 0 {
                        let mut prev_sep = true;
                        for i in (0..rem_count).rev() {
                            let Ok(item) = items.GetValueAtIndex(i) else {
                                continue;
                            };
                            let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
                            let is_sep = item.Kind(&mut kind).is_ok()
                                && kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR;
                            if is_sep && prev_sep {
                                let _ = items.RemoveValueAtIndex(i);
                            } else {
                                prev_sep = is_sep;
                            }
                        }
                        let mut final_count = 0u32;
                        if items.Count(&mut final_count).is_ok() && final_count > 0 {
                            if let Ok(first) = items.GetValueAtIndex(0) {
                                let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
                                if first.Kind(&mut kind).is_ok()
                                    && kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR
                                {
                                    let _ = items.RemoveValueAtIndex(0);
                                }
                            }
                        }
                    }
                    Ok(())
                })),
                &mut ctx_token,
            );
        }

        if track_browser {
            // Ensure same-origin subframes also have the push-SW guard active.
            let _ = core.AddScriptToExecuteOnDocumentCreated(
                &HSTRING::from(SW_GUARD_ALL_FRAMES_JS),
                None::<&ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>,
            );

            // Origin-checked permission handler (never auto-grant clipboard/downloads to third parties).
            let mut perm_token = 0i64;
            let _ = core.add_PermissionRequested(
                &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    let mut raw_uri = PWSTR::null();
                    if args.Uri(&mut raw_uri).is_err() {
                        return Ok(());
                    }
                    let uri_str = take_pwstr(raw_uri);
                    let Ok(parsed_uri) = Url::parse(&uri_str) else {
                        return Ok(());
                    };
                    if !is_trusted_permission_origin(&parsed_uri) {
                        return Ok(());
                    }
                    let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                    if args.PermissionKind(&mut kind).is_ok()
                        && matches!(
                            kind,
                            COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS
                                | COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ
                                | COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY
                                | COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS
                        )
                    {
                        let _ = args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW);
                    }
                    Ok(())
                })),
                &mut perm_token,
            );

            // Replace Edge's offline/network error pages with BetterFacebook's native error view.
            let app_for_nav_done = app.clone();
            let mut nav_done_token = 0i64;
            let _ = core.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    let mut is_success = BOOL(0);
                    if args.IsSuccess(&mut is_success).is_err() {
                        return Ok(());
                    }
                    let source_url = sender.and_then(|s| {
                        let mut raw = PWSTR::null();
                        if s.Source(&mut raw).is_ok() {
                            let u = take_pwstr(raw);
                            if !u.is_empty() {
                                return Some(u);
                            }
                        }
                        None
                    });
                    if is_success.as_bool() {
                        let is_real_page = source_url.as_deref().is_some_and(|u| {
                            Url::parse(u).ok().is_some_and(|parsed| {
                                matches!(parsed.scheme(), "http" | "https")
                                    && !is_browser_internal_scheme(parsed.scheme())
                            })
                        });
                        if is_real_page {
                            clear_fb_error_screen(&app_for_nav_done);
                        }
                        return Ok(());
                    }

                    let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                    if args.WebErrorStatus(&mut status).is_err() {
                        return Ok(());
                    }
                    if status == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED {
                        return Ok(());
                    }

                    let (title, msg) = match status {
                        COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED
                        | COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED
                        | COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE
                        | COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT => (
                            "No internet connection",
                            "Check your Wi-Fi or network connection, then try again.",
                        ),
                        COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT
                        | COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED
                        | COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET => (
                            "Connection interrupted",
                            "Facebook took too long to respond. Try loading the page again.",
                        ),
                        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT
                        | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED
                        | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID
                        | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED
                        | COREWEBVIEW2_WEB_ERROR_STATUS_CLIENT_CERTIFICATE_CONTAINS_ERRORS => (
                            "Secure connection couldn't be verified",
                            "Check your system clock, VPN, or network proxy, then try again.",
                        ),
                        _ => (
                            "Couldn't load Facebook",
                            "Something interrupted the connection. Try again in a moment.",
                        ),
                    };

                    let retry_url = source_url
                        .filter(|u| {
                            Url::parse(u)
                                .ok()
                                .is_some_and(|p| matches!(p.scheme(), "http" | "https"))
                        })
                        .or_else(|| LAST_FB_URL.lock().ok().and_then(|g| g.clone()));
                    show_fb_error_screen(&app_for_nav_done, title, msg, retry_url);
                    Ok(())
                })),
                &mut nav_done_token,
            );

            let app_for_crash = app.clone();
            let mut crash_token = 0i64;
            let _ = core.add_ProcessFailed(
                &ProcessFailedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                    if args.ProcessFailedKind(&mut kind).is_err() {
                        return Ok(());
                    }
                    // Log transient hangs without destroying the user's active tab/draft.
                    if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE {
                        append_messenger_diag_line(&format!(
                            "webview2_process_unresponsive on_messenger={}",
                            ON_MESSENGER.load(Ordering::Relaxed)
                        ));
                        return Ok(());
                    }
                    let should_recover = matches!(
                        kind,
                        COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED
                            | COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
                            | COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED
                    );
                    if !should_recover
                        || QUITTING.load(Ordering::SeqCst)
                        || FB_REOPENING.load(Ordering::SeqCst)
                        || !allow_process_auto_recovery()
                    {
                        return Ok(());
                    }
                    eprintln!(
                        "WebView2 process failure detected (kind={:?}); recovering.",
                        kind
                    );
                    append_messenger_diag_line(&format!(
                        "webview2_process_failed kind={kind:?} on_messenger={}",
                        ON_MESSENGER.load(Ordering::Relaxed)
                    ));
                    let on_messenger = ON_MESSENGER.load(Ordering::Relaxed);
                    let saved_thread = if on_messenger {
                        LAST_MESSENGER_URL
                            .lock()
                            .ok()
                            .and_then(|g| g.clone())
                            .and_then(|raw| Url::parse(&raw).ok())
                            .filter(is_messenger_thread_url)
                            .map(|u| canonicalize_fb_url(&current_settings(&app_for_crash), &u))
                    } else {
                        None
                    };
                    let saved_path = LAST_FB_URL
                        .lock()
                        .ok()
                        .and_then(|g| g.clone())
                        .and_then(|raw| Url::parse(&raw).ok())
                        .filter(|u| u.host_str().is_some_and(is_facebook_web_host))
                        .map(|u| {
                            if let Some(q) = u.query() {
                                format!("{}?{q}", u.path())
                            } else {
                                u.path().to_string()
                            }
                        })
                        .unwrap_or_else(|| "/".to_string());
                    let app_spawn = app_for_crash.clone();
                    std::thread::spawn(move || {
                        let app_main = app_spawn.clone();
                        let _ = app_spawn.run_on_main_thread(move || {
                            if QUITTING.load(Ordering::SeqCst)
                                || FB_REOPENING.load(Ordering::SeqCst)
                            {
                                return;
                            }
                            if on_messenger {
                                reopen_messenger(&app_main, saved_thread, true);
                            } else {
                                let _ = reopen_facebook_webview(
                                    &app_main,
                                    ReopenWebviewOptions {
                                        path: saved_path,
                                        thread: None,
                                        wipe_profile_id: None,
                                        repair_e2ee_id: None,
                                        repair_full: false,
                                        reset_badges: false,
                                        busy_message: "BetterFacebook is already recovering.",
                                    },
                                );
                            }
                        });
                    });
                    Ok(())
                })),
                &mut crash_token,
            );
        }
    });
}

#[cfg(not(target_os = "windows"))]
fn configure_webview2_native_ux(_webview: &Webview, _app: AppHandle) {}

#[cfg(target_os = "windows")]
const TRACKER_DOMAINS: &[&str] = &[
    "doubleclick.net",
    "googleadservices.com",
    "googlesyndication.com",
    "google-analytics.com",
    "fbthirdpartypixel.com",
];

#[cfg(target_os = "windows")]
fn is_blocked_external_ad_uri(uri: &str) -> bool {
    let Ok(url) = Url::parse(uri) else {
        return false;
    };
    let Some(host) = url
        .host_str()
        .filter(|_| matches!(url.scheme(), "https" | "http"))
    else {
        return false;
    };
    host == "an.facebook.com"
        || TRACKER_DOMAINS.iter().any(|domain| {
            host == *domain || host.strip_suffix(*domain).is_some_and(|p| p.ends_with('.'))
        })
}

#[cfg(target_os = "windows")]
fn install_webview2_network_blocker(webview: &Webview) {
    use webview2_com::{
        take_pwstr, Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
        WebResourceRequestedEventHandler,
    };
    use windows::core::{HSTRING, PWSTR};

    let _ = webview.with_webview(|wv| unsafe {
        let controller = wv.controller();
        let Ok(core) = controller.CoreWebView2() else {
            return;
        };
        let env = wv.environment();

        for pattern in TRACKER_DOMAINS
            .iter()
            .flat_map(|domain| [format!("*://{domain}/*"), format!("*://*.{domain}/*")])
            .chain(std::iter::once("*://an.facebook.com/*".to_string()))
        {
            let f = HSTRING::from(pattern);
            let _ = core.AddWebResourceRequestedFilter(&f, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
        }

        let mut token = 0i64;
        let status_text = HSTRING::from("No Content");
        let headers_text = HSTRING::from("");

        let _ = core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                if !BLOCK_ADS.load(Ordering::Relaxed) {
                    return Ok(());
                }
                let Some(args) = args else {
                    return Ok(());
                };
                let req = args.Request()?;
                let mut raw_uri = PWSTR::null();
                req.Uri(&mut raw_uri)?;
                let uri = take_pwstr(raw_uri);

                if is_blocked_external_ad_uri(&uri) {
                    if let Ok(resp) =
                        env.CreateWebResourceResponse(None, 204, &status_text, &headers_text)
                    {
                        let _ = args.SetResponse(&resp);
                    }
                }
                Ok(())
            })),
            &mut token,
        );
    });
}

#[cfg(not(target_os = "windows"))]
fn install_webview2_network_blocker(_webview: &Webview) {}

fn set_fb_suspended(app: &AppHandle, suspend: bool) {
    if IS_SUSPENDED.swap(suspend, Ordering::SeqCst) == suspend {
        return;
    }
    if suspend {
        if let Some(fb) = app.get_webview("fb") {
            let _ = fb.eval("window.__bfOnSuspend?.();");
        }
    }
}

fn restore_and_focus_main(app: &AppHandle) {
    set_fb_suspended(app, false);
    if let Some(win) = app.get_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
    relayout_webviews(app);
}

#[cfg(target_os = "windows")]
enum SingleInstanceOutcome {
    Primary(Option<usize>),
    SecondarySignaled,
}

#[cfg(target_os = "windows")]
fn acquire_single_instance() -> SingleInstanceOutcome {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
    use windows::Win32::System::Threading::{CreateEventW, CreateMutexW, SetEvent};

    unsafe {
        let event_name = HSTRING::from("Local\\ComMaruBetterFacebookActivate");
        let activate_event = CreateEventW(None, false, false, &event_name).ok();

        let mutex_name = HSTRING::from("Local\\ComMaruBetterFacebookInstance");
        let Ok(mutex_handle) = CreateMutexW(None, false, &mutex_name) else {
            if let Some(ev) = activate_event {
                let _ = CloseHandle(ev);
            }
            return SingleInstanceOutcome::Primary(None);
        };

        if GetLastError() == ERROR_ALREADY_EXISTS {
            if let Some(ev) = activate_event {
                let _ = SetEvent(ev);
                let _ = CloseHandle(ev);
            }
            let _ = CloseHandle(mutex_handle);
            return SingleInstanceOutcome::SecondarySignaled;
        }

        INSTANCE_MUTEX_HANDLE.store(mutex_handle.0 as usize, Ordering::SeqCst);
        if let Some(ev) = activate_event {
            ACTIVATE_EVENT_HANDLE.store(ev.0 as usize, Ordering::SeqCst);
        }
        SingleInstanceOutcome::Primary(activate_event.map(|ev| ev.0 as usize))
    }
}

fn release_single_instance() {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{CloseHandle, HANDLE};
        use windows::Win32::System::Threading::SetEvent;
        let ev_raw = ACTIVATE_EVENT_HANDLE.swap(0, Ordering::SeqCst);
        if ev_raw != 0 {
            unsafe {
                let ev = HANDLE(ev_raw as *mut std::ffi::c_void);
                let _ = SetEvent(ev);
                let _ = CloseHandle(ev);
            }
        }
        let raw = INSTANCE_MUTEX_HANDLE.swap(0, Ordering::SeqCst);
        if raw != 0 {
            unsafe {
                let _ = CloseHandle(HANDLE(raw as *mut std::ffi::c_void));
            }
        }
    }
}

fn close_webviews(app: &AppHandle) {
    for label in ["fb", "shell"] {
        if let Some(webview) = app.get_webview(label) {
            let _ = webview.close();
        }
    }
}

fn wait_for_all_webview_pids(fb_pid: u32, shell_pid: u32) {
    if fb_pid != 0 {
        wait_for_previous_pid(fb_pid);
    }
    if shell_pid != 0 && shell_pid != fb_pid {
        wait_for_previous_pid(shell_pid);
    }
}

fn restart_app_with_pid(app: &AppHandle, args: &[&str], explicit_fb_pid: u32) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let my_pid = std::process::id().to_string();
    let fb_pid = if explicit_fb_pid != 0 {
        explicit_fb_pid
    } else {
        WEBVIEW_BROWSER_PID.load(Ordering::Relaxed)
    };
    let shell_pid = SHELL_BROWSER_PID.load(Ordering::Relaxed);
    let mut cmd = std::process::Command::new(exe);
    cmd.arg("--wait-pid").arg(my_pid);
    if fb_pid != 0 {
        cmd.arg("--wait-webview-pid").arg(fb_pid.to_string());
    }
    cmd.args(args);
    cmd.spawn().map_err(|e| e.to_string())?;
    QUITTING.store(true, Ordering::SeqCst);
    if let Some(win) = app.get_window("main") {
        let _ = win.hide();
    }
    // Close WebView2 controllers first and wait for them to flush IndexedDB/LevelDB
    // BEFORE releasing the single-instance mutex and exiting.
    close_webviews(app);
    let app_handle = app.clone();
    std::thread::spawn(move || {
        wait_for_all_webview_pids(fb_pid, shell_pid);
        std::thread::sleep(Duration::from_millis(250));
        release_single_instance();
        app_handle.exit(0);
    });
    Ok(())
}

fn restart_into_profile(
    app: &AppHandle,
    wipe_profile_id: Option<&str>,
    explicit_fb_pid: u32,
) -> Result<(), String> {
    match wipe_profile_id {
        Some(id) => restart_app_with_pid(app, &["--wipe-profile", id], explicit_fb_pid),
        None => restart_app_with_pid(app, &[], explicit_fb_pid),
    }
}

fn restart_messenger(app: &AppHandle) {
    let thread = current_messenger_thread(app);
    reopen_messenger(app, thread, true);
}

fn finish_fb_reopen(app: &AppHandle, pending: &AtomicBool) {
    if !pending.swap(false, Ordering::SeqCst) {
        return;
    }
    FB_REOPENING.store(false, Ordering::SeqCst);
    if let Some(shell) = app.get_webview("shell") {
        let _ = shell.eval("window.__shellSetContentLoading?.(false);");
    }
    relayout_webviews(app);
    if !OVERLAY_OPEN.load(Ordering::SeqCst) && !FB_ERROR_SCREEN.load(Ordering::SeqCst) {
        if let Some(fb) = app.get_webview("fb") {
            let _ = fb.set_focus();
        }
    }
}

struct ReopenWebviewOptions {
    path: String,
    thread: Option<Url>,
    wipe_profile_id: Option<String>,
    repair_e2ee_id: Option<String>,
    repair_full: bool,
    reset_badges: bool,
    busy_message: &'static str,
}

fn reopen_facebook_webview(app: &AppHandle, opts: ReopenWebviewOptions) -> Result<(), String> {
    if QUITTING.load(Ordering::SeqCst) {
        return Err("BetterFacebook is closing.".to_string());
    }
    if FB_REOPENING.swap(true, Ordering::SeqCst) {
        return Err(opts.busy_message.to_string());
    }

    let app = app.clone();
    let pending = Arc::new(AtomicBool::new(true));
    let route_key = if opts.path.starts_with("/messages") {
        "messenger"
    } else {
        "home"
    };

    std::thread::spawn(move || {
        let ReopenWebviewOptions {
            path,
            mut thread,
            wipe_profile_id,
            repair_e2ee_id,
            repair_full,
            reset_badges,
            busy_message: _,
        } = opts;

        let mut captured_fb_pid = 0u32;

        let result = (|| -> Result<(), String> {
            let (closed_tx, closed_rx) = std::sync::mpsc::sync_channel(1);
            let app_for_close = app.clone();
            app.run_on_main_thread(move || {
                let result = (|| {
                    if QUITTING.load(Ordering::SeqCst) {
                        return Err("BetterFacebook is closing".to_owned());
                    }
                    OVERLAY_OPEN.store(false, Ordering::SeqCst);
                    FB_ERROR_SCREEN.store(false, Ordering::SeqCst);
                    IS_AUTH_SCREEN.store(false, Ordering::SeqCst);
                    ADS_BLOCKED_COUNT.store(0, Ordering::Relaxed);
                    if let Ok(mut guard) = LAST_ERROR_PAYLOAD.lock() {
                        *guard = None;
                    }
                    if reset_badges {
                        ON_MESSENGER.store(false, Ordering::Relaxed);
                        if let Ok(mut guard) = LAST_MESSENGER_URL.lock() {
                            *guard = None;
                        }
                    }
                    if let Some(shell) = app_for_close.get_webview("shell") {
                        let _ = shell.eval("window.__shellOverlayClosed?.();");
                        let _ = shell.eval("window.__shellSetError?.({\"visible\":false});");
                        let sync_payload = if reset_badges {
                            serde_json::json!({
                                "routeKey": route_key,
                                "isAuth": false,
                                "unreadMsgs": 0,
                                "unreadNotifs": 0
                            })
                        } else {
                            serde_json::json!({
                                "routeKey": route_key,
                                "isAuth": false
                            })
                        };
                        let _ = shell.eval(&format!("window.__shellSyncState?.({sync_payload});"));
                        let _ = shell.eval("window.__shellSetContentLoading?.(true);");
                    }
                    // Expand shell to full width BEFORE closing `fb` so `#content-loading`
                    // is visible immediately instead of clipped to the 204px sidebar rail.
                    relayout_webviews(&app_for_close);
                    let pid = WEBVIEW_BROWSER_PID.swap(0, Ordering::Relaxed);
                    let had_fb = if let Some(fb) = app_for_close.get_webview("fb") {
                        fb.close().map_err(|e| e.to_string())?;
                        true
                    } else {
                        false
                    };
                    Ok((pid, had_fb))
                })();
                let _ = closed_tx.send(result);
            })
            .map_err(|e| e.to_string())?;

            let (pid, had_fb) = closed_rx
                .recv_timeout(Duration::from_secs(8))
                .map_err(|e| e.to_string())??;
            captured_fb_pid = pid;
            if cfg!(target_os = "windows") {
                if pid != 0 {
                    if !wait_for_previous_pid(pid) {
                        return Err("Facebook browser did not release its profile".to_owned());
                    }
                } else if had_fb {
                    std::thread::sleep(Duration::from_millis(350));
                }
            }
            if QUITTING.load(Ordering::SeqCst) {
                return Err("BetterFacebook is closing".to_owned());
            }

            if let Some(ref wipe_id) = wipe_profile_id {
                wipe_profile(wipe_id)?;
            }
            if let Some(ref repair_id) = repair_e2ee_id {
                if repair_full {
                    repair_e2ee_storage(repair_id)?;
                } else {
                    purge_messenger_worker_caches(repair_id)?;
                }
            }

            let latest = current_settings(&app);
            ensure_all_e2ee_migrated(&latest);
            let _ = std::fs::create_dir_all(profile_webview_dir(&latest.active_account_id));

            let window = app
                .get_window("main")
                .ok_or("Facebook window is unavailable")?;
            let start_url = Url::parse(&fb_origin_url(&latest, &path)).map_err(|e| e.to_string())?;
            if let Some(ref mut target) = thread {
                let _ = target.set_host(start_url.host_str());
            }

            // Creating a WebView on the event thread can deadlock on Windows.
            add_facebook_webview(
                &app,
                &window,
                start_url,
                thread.clone(),
                Some(pending.clone()),
            )
            .map_err(|e| e.to_string())
        })();

        if let Err(error) = result {
            let app_for_fallback = app.clone();
            let _ = app.run_on_main_thread(move || {
                if QUITTING.load(Ordering::SeqCst) {
                    return;
                }
                eprintln!("Could not recreate Facebook view in the current window: {error}");
                append_messenger_diag_line(&format!("reopen_failed err={error}"));
                let repair_flag = if repair_full {
                    "--repair-e2ee"
                } else {
                    "--purge-messenger-workers"
                };
                let restart = match (repair_e2ee_id.as_deref(), thread.as_ref()) {
                    (Some(repair_id), Some(target)) => restart_app_with_pid(
                        &app_for_fallback,
                        &[repair_flag, repair_id, "--messenger-thread", target.as_str()],
                        captured_fb_pid,
                    ),
                    (Some(repair_id), None) => restart_app_with_pid(
                        &app_for_fallback,
                        &[repair_flag, repair_id, "--messenger"],
                        captured_fb_pid,
                    ),
                    (None, Some(target)) => restart_app_with_pid(
                        &app_for_fallback,
                        &["--messenger-thread", target.as_str()],
                        captured_fb_pid,
                    ),
                    (None, None) => restart_into_profile(
                        &app_for_fallback,
                        wipe_profile_id.as_deref(),
                        captured_fb_pid,
                    ),
                };
                if let Err(restart_error) = restart {
                    eprintln!("Could not restart BetterFacebook: {restart_error}");
                    finish_fb_reopen(&app_for_fallback, &pending);
                }
            });
            return;
        }

        // Reveal the newly created WebView on-screen immediately (loading.js covers first paint
        // inside `fb`) so Messenger's E2EE worker & React tree never initialize off-screen.
        let app_for_ready = app.clone();
        let _ = app.run_on_main_thread(move || finish_fb_reopen(&app_for_ready, &pending));
    });

    Ok(())
}

fn reopen_messenger(app: &AppHandle, thread: Option<Url>, full_repair: bool) {
    let active_id = current_settings(app).active_account_id;
    let _ = reopen_facebook_webview(
        app,
        ReopenWebviewOptions {
            path: "/messages/".to_string(),
            thread,
            wipe_profile_id: None,
            repair_e2ee_id: Some(active_id),
            repair_full: full_repair,
            reset_badges: false,
            busy_message: "BetterFacebook is already reopening Messenger.",
        },
    );
}

fn reopen_profile_webview(
    app: &AppHandle,
    path: &'static str,
    wipe_profile_id: Option<String>,
    repair_e2ee_id: Option<String>,
) -> Result<(), String> {
    let reset_badges = wipe_profile_id.is_some() || repair_e2ee_id.is_none();
    let repair_full = repair_e2ee_id.is_some();
    reopen_facebook_webview(
        app,
        ReopenWebviewOptions {
            path: path.to_string(),
            thread: None,
            wipe_profile_id,
            repair_e2ee_id,
            repair_full,
            reset_badges,
            busy_message: "BetterFacebook is already switching accounts.",
        },
    )
}

fn broadcast_settings(app: &AppHandle, settings: &BetterFacebookSettings) {
    let fb_view = FbSettingsView::from(settings);
    if let Ok(fb_json) = serde_json::to_string(&fb_view) {
        if let Some(fb) = app.get_webview("fb") {
            let _ = fb.eval(&format!("window.__bfApplySettings?.({fb_json});"));
        }
    }
    if let Ok(json) = serde_json::to_string(settings) {
        if let Some(shell) = app.get_webview("shell") {
            let _ = shell.eval(&format!("window.__shellApplySettings?.({json});"));
        }
    }
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<BetterFacebookSettings, String> {
    state
        .settings
        .lock()
        .map(|s| s.clone())
        .map_err(|_| "Failed to lock settings".to_string())
}

#[tauri::command]
fn get_fb_settings(state: State<'_, AppState>) -> Result<FbSettingsView, String> {
    state
        .settings
        .lock()
        .map(|s| FbSettingsView::from(&*s))
        .map_err(|_| "Failed to lock settings".to_string())
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: BetterFacebookSettings,
) -> Result<BetterFacebookSettings, String> {
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Failed to lock settings".to_string())?;
    let mut cleaned = BetterFacebookSettings {
        active_account_id: guard.active_account_id.clone(),
        accounts: guard.accounts.clone(),
        preferred_fb_origin: guard.preferred_fb_origin.clone(),
        ..settings
    };
    cleaned.feed_columns = cleaned.feed_columns.clamp(1, 3);
    let sidebar_changed = cleaned.sidebar_collapsed != guard.sidebar_collapsed;
    save_early(&cleaned)?;
    *guard = cleaned.clone();
    drop(guard);
    #[cfg(target_os = "windows")]
    BLOCK_ADS.store(cleaned.block_ads, Ordering::Relaxed);
    if sidebar_changed {
        if !cleaned.sidebar_collapsed && WAS_NARROW_WINDOW.load(Ordering::Relaxed) {
            NARROW_EXPAND_OVERRIDE.store(true, Ordering::Relaxed);
        } else if cleaned.sidebar_collapsed {
            NARROW_EXPAND_OVERRIDE.store(false, Ordering::Relaxed);
        }
        relayout_webviews(&app);
    }
    broadcast_settings(&app, &cleaned);
    Ok(cleaned)
}

fn close_overlay(app: &AppHandle) {
    if let Ok(mut guard) = PENDING_OVERLAY_SECTION.lock() {
        *guard = None;
    }
    if OVERLAY_OPEN.swap(false, Ordering::SeqCst) {
        relayout_webviews(app);
        if let Some(shell) = app.get_webview("shell") {
            let _ = shell.eval("window.__shellOverlayClosed?.();");
        }
    }
}

#[tauri::command]
fn navigate_fb(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    if !is_allowed_in_app_url(&parsed) {
        open_in_default_browser(&app, &parsed);
        return Ok(());
    }
    if FB_REOPENING.load(Ordering::Relaxed) {
        return Ok(());
    }
    close_overlay(&app);
    clear_fb_error_screen(&app);
    // Pin every in-app navigation to the configured Facebook origin so WebView2's
    // per-origin IndexedDB (Messenger E2EE device keys) never splits across www/web.
    let parsed = canonicalize_fb_url(&current_settings(&app), &parsed);
    if let Some(fb) = app.get_webview("fb") {
        let already_on_messenger = fb
            .url()
            .ok()
            .is_some_and(|current| is_messenger_url(&current));
        let opening_messenger_inbox = is_messenger_url(&parsed)
            && matches!(parsed.path(), "/messages" | "/messages/")
            && parsed.query().is_none()
            && parsed.fragment().is_none();
        if is_messenger_url(&parsed) && !IS_AUTH_SCREEN.load(Ordering::Relaxed) {
            if already_on_messenger {
                if opening_messenger_inbox {
                    let _ = fb.set_focus();
                    return Ok(());
                }
            } else {
                let target_thread = if is_messenger_thread_url(&parsed) {
                    Some(parsed.clone())
                } else {
                    None
                };
                reopen_messenger(&app, target_thread, false);
                return Ok(());
            }
        }
        if let Ok(escaped) = serde_json::to_string(parsed.as_str()) {
            let _ = fb.eval(&format!(
                "if (window.__bfSpaNavigate) {{ window.__bfSpaNavigate({escaped}); }} else {{ window.location.href = {escaped}; }}"
            ));
        } else {
            let _ = fb.navigate(parsed);
        }
        let _ = fb.set_focus();
    }
    Ok(())
}

#[tauri::command]
fn retry_fb_load(app: AppHandle) -> Result<(), String> {
    if FB_REOPENING.load(Ordering::Relaxed) {
        return Ok(());
    }
    close_overlay(&app);
    clear_fb_error_screen(&app);
    let target_str = LAST_FAILED_URL
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .or_else(|| LAST_FB_URL.lock().ok().and_then(|g| g.clone()))
        .unwrap_or_else(|| fb_origin_url(&current_settings(&app), "/"));
    let parsed = Url::parse(&target_str)
        .ok()
        .filter(is_allowed_in_app_url)
        .map(|u| canonicalize_fb_url(&current_settings(&app), &u))
        .unwrap_or_else(|| {
            Url::parse(&fb_origin_url(&current_settings(&app), "/")).expect("valid origin")
        });
    if let Some(fb) = app.get_webview("fb") {
        let _ = fb.navigate(parsed);
        let _ = fb.set_focus();
    }
    Ok(())
}

#[tauri::command]
fn open_messenger_route(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    let canonical = canonicalize_fb_url(&current_settings(&app), &parsed);
    if !is_messenger_url(&canonical) {
        return Err("URL is not a Messenger route".to_string());
    }
    if FB_REOPENING.load(Ordering::Relaxed) {
        return Ok(());
    }
    close_overlay(&app);
    clear_fb_error_screen(&app);
    let target_thread = if is_messenger_thread_url(&canonical) {
        Some(canonical)
    } else {
        None
    };
    reopen_messenger(&app, target_thread, false);
    Ok(())
}

#[tauri::command]
fn restart_messenger_session(
    app: AppHandle,
    url: Option<String>,
    full_repair: Option<bool>,
) -> Result<(), String> {
    if FB_REOPENING.load(Ordering::Relaxed) {
        return Ok(());
    }
    close_overlay(&app);
    clear_fb_error_screen(&app);
    let settings = current_settings(&app);
    let thread = url
        .and_then(|raw| Url::parse(&raw).ok())
        .map(|u| canonicalize_fb_url(&settings, &u))
        .filter(is_messenger_thread_url)
        .or_else(|| current_messenger_thread(&app));
    reopen_messenger(&app, thread, full_repair.unwrap_or(false));
    Ok(())
}

#[tauri::command]
fn open_post_composer(app: AppHandle) -> Result<(), String> {
    if FB_ERROR_SCREEN.load(Ordering::SeqCst) {
        return Err("Reconnect to Facebook before creating a post.".to_string());
    }
    let fb = app
        .get_webview("fb")
        .ok_or_else(|| "Facebook is still loading.".to_string())?;
    close_overlay(&app);
    fb.set_focus().map_err(|e| e.to_string())?;
    fb.eval("window.__bfOpenPostComposer?.();")
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn fb_history_action(app: AppHandle, action: String) -> Result<(), String> {
    close_overlay(&app);
    if action == "reload" && FB_ERROR_SCREEN.load(Ordering::SeqCst) {
        return retry_fb_load(app);
    }
    if let Some(fb) = app.get_webview("fb") {
        if action == "reload"
            && !IS_AUTH_SCREEN.load(Ordering::Relaxed)
            && fb.url().ok().is_some_and(|u| is_messenger_url(&u))
        {
            let thread = current_messenger_thread(&app);
            reopen_messenger(&app, thread, false);
            return Ok(());
        }
        let js = match action.as_str() {
            "back" => "window.history.back();",
            "forward" => "window.history.forward();",
            "reload" => "window.location.reload();",
            _ => return Ok(()),
        };
        let _ = fb.eval(js);
    }
    Ok(())
}

#[tauri::command]
fn set_overlay_open(app: AppHandle, open: bool, section: Option<String>) {
    OVERLAY_OPEN.store(open, Ordering::SeqCst);
    if let Ok(mut guard) = PENDING_OVERLAY_SECTION.lock() {
        *guard = if open { section.clone() } else { None };
    }
    relayout_webviews(&app);
    if open {
        if let Some(shell) = app.get_webview("shell") {
            if IS_AUTH_SCREEN.load(Ordering::SeqCst) {
                let _ = shell.eval("window.__shellOpenAccountSwitcher?.();");
            } else if section.as_deref() == Some("settings") {
                let _ = shell.eval("window.__shellOpenSettings?.(false);");
            } else if section.as_deref() == Some("search") {
                let _ = shell.eval("window.__shellOpenSearch?.(false);");
            } else if section.as_deref() == Some("updates") {
                let _ = shell.eval("window.__shellOpenUpdates?.(false);");
            } else {
                let _ = shell.eval("window.__shellOverlayOpened?.();");
            }
            let _ = shell.set_focus();
        }
    } else if !FB_ERROR_SCREEN.load(Ordering::SeqCst) {
        if let Some(fb) = app.get_webview("fb") {
            let _ = fb.set_focus();
        }
    }
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
fn report_stats(
    app: AppHandle,
    ads_blocked: usize,
    route_key: String,
    is_light: Option<bool>,
    is_auth: Option<bool>,
    unread_msgs: Option<usize>,
    unread_notifs: Option<usize>,
    avatar_url: Option<String>,
    user_name: Option<String>,
) {
    // Ignore stale stats from an outgoing WebView during account switch or reopen so they
    // can never overwrite the newly selected account's name or avatar.
    if FB_REOPENING.load(Ordering::SeqCst) {
        return;
    }

    ADS_BLOCKED_COUNT.store(ads_blocked, Ordering::Relaxed);
    ON_MESSENGER.store(route_key == "messenger", Ordering::Relaxed);
    if route_key == "messenger" {
        if let Some(url) = current_fb_url(&app) {
            if is_messenger_url(&url) {
                remember_fb_url(&url);
            }
        }
    }
    let auth = is_auth.unwrap_or(false);
    let prev_auth = IS_AUTH_SCREEN.swap(auth, Ordering::SeqCst);
    if prev_auth != auth {
        relayout_webviews(&app);
    }

    let light = is_light.unwrap_or(false);
    if IS_LIGHT.swap(light, Ordering::Relaxed) != light {
        if let Some(win) = app.get_window("main") {
            let _ = win.set_theme(Some(if light { Theme::Light } else { Theme::Dark }));
        }
    }

    let safe_avatar_url = avatar_url
        .as_deref()
        .and_then(is_allowed_meta_cdn_url)
        .map(|u| u.to_string());
    let active_account_id = current_settings(&app).active_account_id;

    let payload = serde_json::json!({
        "accountId": active_account_id,
        "adsBlocked": ads_blocked,
        "routeKey": route_key,
        "isLight": light,
        "isAuth": auth,
        "unreadMsgs": unread_msgs.unwrap_or(0),
        "unreadNotifs": unread_notifs.unwrap_or(0),
        "avatarUrl": safe_avatar_url,
        "userName": user_name,
    });
    if let Ok(mut guard) = LAST_SHELL_SYNC.lock() {
        *guard = Some(payload.clone());
    }
    if let Some(shell) = app.get_webview("shell") {
        let _ = shell.eval(&format!("window.__shellSyncState?.({payload});"));
    }
}

#[tauri::command]
fn add_account(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> Result<BetterFacebookSettings, String> {
    if FB_REOPENING.load(Ordering::SeqCst) {
        return Err("BetterFacebook is already switching accounts.".to_string());
    }
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Failed to lock settings".to_string())?;
    let label = if name.trim().is_empty() {
        let mut n = 1usize;
        loop {
            let candidate = format!("Account {n}");
            if guard
                .accounts
                .iter()
                .all(|a| !a.name.eq_ignore_ascii_case(&candidate))
            {
                break candidate;
            }
            n += 1;
        }
    } else {
        name.trim().to_string()
    };

    let mut stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(2);
    let new_id = loop {
        let id = format!("account-{stamp}");
        if guard.accounts.iter().all(|a| a.id != id) {
            break id;
        }
        stamp += 1;
    };
    let mut next = guard.clone();

    next.accounts.push(AccountProfile {
        id: new_id.clone(),
        name: label,
    });
    next.active_account_id = new_id;
    save_early(&next)?;
    *guard = next.clone();
    drop(guard);
    broadcast_settings(&app, &next);
    reopen_profile_webview(&app, "/", None, None)?;
    Ok(next)
}

#[tauri::command]
fn rename_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
    name: String,
) -> Result<BetterFacebookSettings, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Account name cannot be empty".to_string());
    }
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Failed to lock settings".to_string())?;
    let mut next = guard.clone();
    let acc = next
        .accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account profile not found".to_string())?;
    acc.name = trimmed.to_string();
    save_early(&next)?;
    *guard = next.clone();
    drop(guard);
    broadcast_settings(&app, &next);
    Ok(next)
}

#[tauri::command]
fn switch_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
) -> Result<BetterFacebookSettings, String> {
    if FB_REOPENING.load(Ordering::SeqCst) {
        return Err("BetterFacebook is already switching accounts.".to_string());
    }
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Failed to lock settings".to_string())?;

    if !guard.accounts.iter().any(|a| a.id == account_id) {
        return Err("Account profile not found".to_string());
    }
    if guard.active_account_id == account_id {
        let current = guard.clone();
        drop(guard);
        close_overlay(&app);
        return Ok(current);
    }

    let mut next = guard.clone();
    next.active_account_id = account_id;
    save_early(&next)?;
    *guard = next.clone();
    drop(guard);
    broadcast_settings(&app, &next);
    reopen_profile_webview(&app, "/", None, None)?;
    Ok(next)
}

#[tauri::command]
fn remove_account(
    app: AppHandle,
    state: State<'_, AppState>,
    account_id: String,
) -> Result<BetterFacebookSettings, String> {
    if FB_REOPENING.load(Ordering::SeqCst) {
        return Err("BetterFacebook is already switching accounts.".to_string());
    }
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Failed to lock settings".to_string())?;
    let mut next = guard.clone();

    if !next.accounts.iter().any(|a| a.id == account_id) {
        return Err("Account profile not found".to_string());
    }
    if next.accounts.len() <= 1 {
        return Err(
            "Keep at least one account slot, or use Log Out to clear this session.".to_string(),
        );
    }

    let was_active = next.active_account_id == account_id;
    next.accounts.retain(|a| a.id != account_id);
    if was_active {
        next.active_account_id = next.accounts[0].id.clone();
        save_early(&next)?;
        *guard = next.clone();
        drop(guard);
        broadcast_settings(&app, &next);
        reopen_profile_webview(&app, "/", Some(account_id), None)?;
        return Ok(next);
    }
    // For inactive slots, wipe disk storage BEFORE committing the removal so settings
    // and disk never desync if the profile directory is locked.
    wipe_profile(&account_id)?;
    save_early(&next)?;
    *guard = next.clone();
    drop(guard);
    broadcast_settings(&app, &next);
    Ok(next)
}

#[tauri::command]
fn logout_current_fb(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let active_id = state
        .settings
        .lock()
        .map(|g| g.active_account_id.clone())
        .map_err(|_| "Failed to lock settings".to_string())?;
    reopen_profile_webview(&app, "/", Some(active_id), None)
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    let cleaned = unwrap_and_clean_url(&parsed);
    if !matches!(cleaned.scheme(), "http" | "https") {
        return Err("Only HTTP(S) external URLs are permitted".to_string());
    }
    app.opener()
        .open_url(cleaned.as_str(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn toggle_main_fullscreen(app: AppHandle) -> Result<bool, String> {
    let window = app
        .get_window("main")
        .ok_or_else(|| "Main window unavailable".to_string())?;
    let next = !window.is_fullscreen().map_err(|e| e.to_string())?;
    window.set_fullscreen(next).map_err(|e| e.to_string())?;
    Ok(next)
}

#[tauri::command]
fn toggle_sidebar_collapse(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<BetterFacebookSettings, String> {
    let is_narrow = WAS_NARROW_WINDOW.load(Ordering::Relaxed);
    let currently_compact = IS_COMPACT_RAIL.load(Ordering::Relaxed);
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Failed to lock settings".to_string())?;
    let mut next = guard.clone();
    let mut should_save = false;

    if currently_compact {
        if next.sidebar_collapsed {
            next.sidebar_collapsed = false;
            should_save = true;
        }
        if is_narrow {
            NARROW_EXPAND_OVERRIDE.store(true, Ordering::Relaxed);
        }
    } else if is_narrow {
        NARROW_EXPAND_OVERRIDE.store(false, Ordering::Relaxed);
    } else {
        next.sidebar_collapsed = true;
        should_save = true;
    }

    if should_save {
        save_early(&next)?;
        *guard = next.clone();
    }
    drop(guard);
    broadcast_settings(&app, &next);
    relayout_webviews(&app);
    Ok(next)
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn ext_for_mime(mime: &str) -> &'static str {
    match mime.to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        "video/mp4" => "mp4",
        "video/webm" => "webm",
        _ => "jpg",
    }
}

#[tauri::command]
async fn fetch_image_data_url(url: String) -> Result<String, String> {
    let parsed = is_allowed_meta_cdn_url(&url)
        .ok_or_else(|| "Image URL is outside allowed Meta CDN hosts.".to_string())?;
    let client = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(25))
        .user_agent(format!("BetterFacebook/{}", updater::CURRENT_VERSION))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;
    let mut resp = client
        .get(parsed)
        .send()
        .await
        .map_err(|e| format!("Could not fetch image: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Image returned HTTP {}", resp.status().as_u16()));
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .split(';')
        .next()
        .unwrap_or("image/jpeg")
        .trim()
        .to_ascii_lowercase();
    if !content_type.starts_with("image/") {
        return Err("URL did not return an image.".to_string());
    }
    if resp.content_length().unwrap_or(0) > MAX_COPY_IMAGE_BYTES {
        return Err("Image is too large to copy.".to_string());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Failed reading image: {e}"))?
    {
        if bytes.len() as u64 + chunk.len() as u64 > MAX_COPY_IMAGE_BYTES {
            return Err("Image exceeded size limit.".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.is_empty() {
        return Err("Image was empty.".to_string());
    }
    Ok(format!("data:{content_type};base64,{}", encode_base64(&bytes)))
}

#[tauri::command]
async fn save_media_url(
    app: AppHandle,
    url: String,
    suggested_name: Option<String>,
) -> Result<String, String> {
    let parsed = is_allowed_meta_cdn_url(&url)
        .ok_or_else(|| "Media URL is outside allowed Meta CDN hosts.".to_string())?;
    let downloads_dir = app
        .path()
        .download_dir()
        .map_err(|e| format!("Could not locate Downloads folder: {e}"))?;
    std::fs::create_dir_all(&downloads_dir)
        .map_err(|e| format!("Could not create Downloads folder: {e}"))?;

    let client = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(90))
        .user_agent(format!("BetterFacebook/{}", updater::CURRENT_VERSION))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;
    let mut resp = client
        .get(parsed.clone())
        .send()
        .await
        .map_err(|e| format!("Could not download media: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download returned HTTP {}", resp.status().as_u16()));
    }
    if resp.content_length().unwrap_or(0) > MAX_SAVE_MEDIA_BYTES {
        return Err("Media file exceeds 100 MB safety limit.".to_string());
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image/jpeg")
        .split(';')
        .next()
        .unwrap_or("image/jpeg")
        .trim()
        .to_ascii_lowercase();
    if !content_type.starts_with("image/") && !content_type.starts_with("video/") {
        return Err("URL did not return downloadable image or video media.".to_string());
    }

    let raw_name = suggested_name
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            parsed
                .path_segments()
                .and_then(|s| s.last())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("facebook-media");
    let safe_base: String = raw_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' '))
        .collect();
    let trimmed_base = safe_base.trim().trim_matches('.');
    let final_name = if trimmed_base.is_empty() {
        format!("facebook-media.{}", ext_for_mime(&content_type))
    } else if trimmed_base.contains('.') {
        trimmed_base.to_string()
    } else {
        format!("{trimmed_base}.{}", ext_for_mime(&content_type))
    };

    let dest = unique_download_path(&downloads_dir, std::ffi::OsStr::new(&final_name));
    let mut file =
        std::fs::File::create(&dest).map_err(|e| format!("Could not create download file: {e}"))?;
    let mut total: u64 = 0;
    while let Some(chunk) = resp.chunk().await.map_err(|e| {
        let _ = std::fs::remove_file(&dest);
        format!("Failed reading media: {e}")
    })? {
        total = total.saturating_add(chunk.len() as u64);
        if total > MAX_SAVE_MEDIA_BYTES {
            drop(file);
            let _ = std::fs::remove_file(&dest);
            return Err("Media file exceeded 100 MB safety limit.".to_string());
        }
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = std::fs::remove_file(&dest);
            return Err(format!("Could not save media: {e}"));
        }
    }
    file.flush()
        .map_err(|e| format!("Could not finalize download: {e}"))?;
    let saved_name = dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("media")
        .to_string();
    Ok(saved_name)
}

#[cfg(target_os = "windows")]
fn is_packaged_msix() -> bool {
    use windows::Win32::Foundation::APPMODEL_ERROR_NO_PACKAGE;
    use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
    let mut len = 0u32;
    let err = unsafe { GetCurrentPackageFullName(&mut len, None) };
    err != APPMODEL_ERROR_NO_PACKAGE
}

#[cfg(not(target_os = "windows"))]
fn is_packaged_msix() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn is_msi_program_files_install(exe_path: &std::path::Path) -> bool {
    let lower = exe_path.to_string_lossy().to_ascii_lowercase();
    let in_program_files = lower.contains("\\program files\\") || lower.contains("\\program files (x86)\\");
    let has_nsis_uninstaller = exe_path
        .parent()
        .is_some_and(|dir| dir.join("uninstall.exe").exists());
    in_program_files && !has_nsis_uninstaller
}

#[tauri::command]
async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    updater::fetch_latest_update_info().await
}

#[tauri::command]
async fn check_for_rotator_update() -> Result<UpdateCheckResult, String> {
    updater::fetch_rotator_update_info().await
}

async fn run_channel_install(app: AppHandle, channel: UpdateChannel) -> Result<String, String> {
    if FB_REOPENING.load(Ordering::SeqCst) {
        return Err("Wait for the current account or Messenger reload to finish first.".to_string());
    }
    if UPDATING.swap(true, Ordering::SeqCst) {
        return Err("An update is already in progress.".to_string());
    }
    let result = async {
        if is_packaged_msix() {
            return Err("This Microsoft Store / MSIX build updates through Microsoft Store.".to_string());
        }
        let info = updater::fetch_update_info(channel).await?;
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;

            let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
            if is_msi_program_files_install(&exe_path) {
                if let Ok(url) = Url::parse(&info.release_url) {
                    open_in_default_browser(&app, &url);
                }
                return Ok("opened_browser".to_string());
            }

            let allow_switch = channel == UpdateChannel::Rotator || updater::is_current_rotator_build();
            let app_progress = app.clone();
            let installer_path =
                updater::download_and_verify_installer(&info, allow_switch, move |pct, _, _| {
                    if let Some(shell) = app_progress.get_webview("shell") {
                        let _ = shell.eval(&format!("window.__shellUpdateProgress?.({pct});"));
                    }
                })
                .await?;

            let host_pid = std::process::id().to_string();
            let expected_sha = info.sha256.clone();

            // Synchronously close both WebView2 controllers on the main thread before exiting
            // so Messenger's E2EE IndexedDB flushes completely.
            QUITTING.store(true, Ordering::SeqCst);
            let (tx, rx) = std::sync::mpsc::sync_channel(1);
            let app_for_close = app.clone();
            app.run_on_main_thread(move || {
                if let Some(win) = app_for_close.get_window("main") {
                    let _ = win.hide();
                }
                let fb_pid = WEBVIEW_BROWSER_PID.load(Ordering::Relaxed);
                let shell_pid = SHELL_BROWSER_PID.load(Ordering::Relaxed);
                close_webviews(&app_for_close);
                let _ = tx.send((fb_pid, shell_pid));
            })
            .map_err(|e| e.to_string())?;

            let (fb_pid, shell_pid) = rx
                .recv_timeout(Duration::from_secs(6))
                .unwrap_or((WEBVIEW_BROWSER_PID.load(Ordering::Relaxed), SHELL_BROWSER_PID.load(Ordering::Relaxed)));

            let ps_exe = std::env::var_os("SystemRoot")
                .map(|root| {
                    std::path::PathBuf::from(root)
                        .join("System32")
                        .join("WindowsPowerShell")
                        .join("v1.0")
                        .join("powershell.exe")
                })
                .filter(|p| p.exists())
                .unwrap_or_else(|| std::path::PathBuf::from("powershell.exe"));

            // Pass paths & SHA-256 via environment variables so Unicode/quote characters in user
            // profile paths can never break PowerShell parsing, and re-verify SHA-256 on disk.
            let script = "$ErrorActionPreference='SilentlyContinue'; \
                 try { Wait-Process -Id ([int]$env:BF_HOST_PID) -Timeout 15 } catch {}; \
                 Start-Sleep -Milliseconds 300; \
                 $inst = $env:BF_INST_PATH; \
                 $exe = $env:BF_EXE_PATH; \
                 $hash = (Get-FileHash -LiteralPath $inst -Algorithm SHA256).Hash; \
                 if (-not $hash -or $hash.ToLowerInvariant() -ne $env:BF_EXPECTED_SHA256) { \
                   Remove-Item -LiteralPath $inst -Force; exit 1; \
                 } \
                 $p = Start-Process -FilePath $inst -ArgumentList '/S' -Wait -PassThru; \
                 Remove-Item -LiteralPath $inst -Force; \
                 if ($p -and $p.ExitCode -eq 0 -and (Test-Path -LiteralPath $exe)) { \
                   Start-Process -FilePath $exe; \
                 }";

            let app_for_exit = app.clone();
            std::thread::spawn(move || {
                wait_for_all_webview_pids(fb_pid, shell_pid);
                std::thread::sleep(Duration::from_millis(250));
                let spawned = std::process::Command::new(&ps_exe)
                    .args([
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-WindowStyle",
                        "Hidden",
                        "-Command",
                        script,
                    ])
                    .env("BF_INST_PATH", &installer_path)
                    .env("BF_EXE_PATH", &exe_path)
                    .env("BF_EXPECTED_SHA256", &expected_sha)
                    .env("BF_HOST_PID", &host_pid)
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn();
                if spawned.is_err() {
                    let _ = std::fs::remove_file(&installer_path);
                    QUITTING.store(false, Ordering::SeqCst);
                    UPDATING.store(false, Ordering::SeqCst);
                    let app_restore = app_for_exit.clone();
                    let _ = app_for_exit.run_on_main_thread(move || {
                        restore_and_focus_main(&app_restore);
                    });
                    return;
                }
                release_single_instance();
                app_for_exit.exit(0);
            });
            Ok("installing".to_string())
        }
        #[cfg(not(target_os = "windows"))]
        {
            let url = Url::parse(&info.release_url).map_err(|e| e.to_string())?;
            open_in_default_browser(&app, &url);
            Ok("opened_browser".to_string())
        }
    }
    .await;

    if !matches!(result.as_deref(), Ok("installing")) {
        UPDATING.store(false, Ordering::SeqCst);
    }
    result
}

#[tauri::command]
async fn install_update(app: AppHandle) -> Result<String, String> {
    run_channel_install(app, UpdateChannel::Stable).await
}

#[tauri::command]
async fn install_rotator_update(app: AppHandle) -> Result<String, String> {
    run_channel_install(app, UpdateChannel::Rotator).await
}

fn trim_memory_internal(app: &AppHandle) {
    if let Some(fb) = app.get_webview("fb") {
        let _ = fb.eval("window.__bfOnSuspend?.();");
    }
    std::thread::spawn(trim_process_working_set);
}

#[tauri::command]
fn repair_messenger_e2ee(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let active_id = state
        .settings
        .lock()
        .map(|g| g.active_account_id.clone())
        .map_err(|_| "Failed to lock settings".to_string())?;
    reopen_profile_webview(&app, "/messages/", None, Some(active_id))
}

#[cfg(target_os = "windows")]
fn init_windows_aumid() {
    use windows::core::HSTRING;
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(APP_USER_MODEL_ID));
    }
}

fn append_messenger_diag_line(entry: &str) {
    let trimmed = entry.trim();
    if trimmed.is_empty() {
        return;
    }
    let _guard = DIAG_LOG_LOCK.lock().ok();
    let dir = settings::local_data_dir_early();
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("messenger-diag.log");
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let sanitized: String = trimmed
        .chars()
        .take(1200)
        .map(|c| if c == '\r' || c == '\n' { ' ' } else { c })
        .collect();
    let line = format!("[{ts}] {sanitized}\n");
    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() > 65_536 {
            let existing = std::fs::read_to_string(&path).unwrap_or_default();
            let mut keep_from = existing.len().saturating_sub(32_768);
            while keep_from < existing.len() && !existing.is_char_boundary(keep_from) {
                keep_from += 1;
            }
            let tail = existing
                .get(keep_from..)
                .and_then(|s| s.find('\n').map(|i| &s[i + 1..]))
                .unwrap_or("");
            let _ = std::fs::write(&path, format!("{tail}{line}"));
            return;
        }
    }
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = file.write_all(line.as_bytes());
    }
}

#[tauri::command]
fn log_messenger_diag(entry: String) {
    append_messenger_diag_line(&entry);
}

#[tauri::command]
fn focus_main_window(app: AppHandle) {
    restore_and_focus_main(&app);
}

fn quit_app_internal(app: AppHandle) {
    if QUITTING.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(win) = app.get_window("main") {
        let _ = win.hide();
    }
    let fb_pid = WEBVIEW_BROWSER_PID.load(Ordering::Relaxed);
    let shell_pid = SHELL_BROWSER_PID.load(Ordering::Relaxed);
    close_webviews(&app);
    std::thread::spawn(move || {
        wait_for_all_webview_pids(fb_pid, shell_pid);
        std::thread::sleep(Duration::from_millis(250));
        release_single_instance();
        app.exit(0);
    });
}

fn add_facebook_webview(
    app: &AppHandle,
    window: &tauri::Window,
    start_url: Url,
    startup_thread: Option<Url>,
    reopening: Option<Arc<AtomicBool>>,
) -> tauri::Result<()> {
    let initial_settings = current_settings(app);
    let app_for_nav = app.clone();
    let app_for_new_win = app.clone();
    let app_for_load = app.clone();
    let startup_thread_for_nav = startup_thread.clone();
    let startup_thread_deadline = Instant::now() + Duration::from_secs(24);
    let allow_thread_fallback = AtomicBool::new(true);
    let fallback_navigation = Arc::new(AtomicBool::new(false));
    let fallback_for_load = fallback_navigation.clone();
    let reopening_for_load = reopening.clone();
    let last_origin_pin: Mutex<Option<(String, Instant)>> = Mutex::new(None);

    let fb_builder = WebviewBuilder::new("fb", WebviewUrl::External(start_url))
        .data_directory(profile_webview_dir(&initial_settings.active_account_id))
        .background_color(Color(24, 25, 26, 255))
        .disable_drag_drop_handler()
        .on_download(move |webview, event| {
            match event {
                DownloadEvent::Requested {
                    url: _,
                    destination,
                } => {
                    if let Ok(downloads_dir) = webview.app_handle().path().download_dir() {
                        let _ = std::fs::create_dir_all(&downloads_dir);
                        let file_name = destination
                            .file_name()
                            .filter(|n| !n.is_empty())
                            .map(std::ffi::OsString::from)
                            .unwrap_or_else(|| std::ffi::OsString::from("facebook-media"));
                        *destination = unique_download_path(&downloads_dir, &file_name);
                    }
                    true
                }
                DownloadEvent::Finished {
                    url: _,
                    path,
                    success,
                } => {
                    let msg = if success {
                        match path
                            .as_ref()
                            .and_then(|p| p.file_name())
                            .and_then(|n| n.to_str())
                        {
                            Some(name) => format!("Downloaded {name} to Downloads"),
                            None => "Download complete".to_string(),
                        }
                    } else {
                        "Download failed".to_string()
                    };
                    if let Ok(escaped) = serde_json::to_string(&msg) {
                        let _ = webview.eval(&format!("window.__bfShowToast?.({escaped});"));
                    }
                    true
                }
                _ => true,
            }
        })
        .initialization_script(build_inject_bundle(
            &initial_settings,
            startup_thread.as_ref(),
        ))
        .on_navigation(move |target| {
            // Never allow Edge/Chrome internal pages or view-source inside BetterFacebook.
            if is_browser_internal_scheme(target.scheme()) {
                return false;
            }
            // Handle Facebook's explicit external-link redirects at the top level.
            if is_external_redirect_shim(target) {
                open_in_default_browser(&app_for_nav, target);
                return false;
            }
            // Keep third-party/untrusted URLs out of the embedded Facebook WebView.
            if !is_allowed_in_app_url(target) {
                if matches!(target.scheme(), "http" | "https") {
                    open_in_default_browser(&app_for_nav, target);
                }
                return false;
            }
            // Pin ALL top-level Facebook web host navigations (not just /messages/) to
            // preferred_fb_origin so SPA transitions into Messenger never split IndexedDB across www/web.
            if matches!(target.scheme(), "http" | "https")
                && target.host_str().is_some_and(is_facebook_web_host)
            {
                let settings = current_settings(&app_for_nav);
                let canonical = canonicalize_fb_url(&settings, target);
                if canonical.host_str() != target.host_str() {
                    let path_key = target.path().to_string();
                    let should_pin = if let Ok(mut guard) = last_origin_pin.lock() {
                        let recent = guard.as_ref().is_some_and(|(prev, at)| {
                            *prev == path_key && at.elapsed() < Duration::from_secs(8)
                        });
                        if recent {
                            false
                        } else {
                            *guard = Some((path_key, Instant::now()));
                            true
                        }
                    } else {
                        false
                    };
                    if should_pin {
                        let app = app_for_nav.clone();
                        let fixed = canonical.clone();
                        std::thread::spawn(move || {
                            let app_for_pin = app.clone();
                            let _ = app.run_on_main_thread(move || {
                                if QUITTING.load(Ordering::SeqCst) {
                                    return;
                                }
                                if let Some(fb) = app_for_pin.get_webview("fb") {
                                    let _ = fb.navigate(fixed);
                                }
                            });
                        });
                        return false;
                    }
                }
            }
            if !is_messenger_thread_url(target) {
                return true;
            }
            let same_startup_thread = startup_thread_for_nav.as_ref().is_some_and(|startup| {
                startup.path().trim_end_matches('/') == target.path().trim_end_matches('/')
                    && startup.query() == target.query()
            });
            if same_startup_thread {
                if fallback_navigation.load(Ordering::Relaxed) {
                    return true;
                }
                if target.fragment() == Some(NATIVE_MESSENGER_THREAD_FRAGMENT)
                    && allow_thread_fallback.swap(false, Ordering::Relaxed)
                {
                    fallback_navigation.store(true, Ordering::Relaxed);
                    return true;
                }
            }

            // A full document load discards the working Messenger session. Leave SPA
            // thread changes alone. Queue the restart from outside NavigationStarting so
            // WebView2 cancels this request before we close its controller.
            let app = app_for_nav.clone();
            let thread = canonicalize_fb_url(&current_settings(&app_for_nav), target);
            std::thread::spawn(move || {
                let app_for_restart = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if QUITTING.load(Ordering::SeqCst) {
                        return;
                    }
                    if same_startup_thread
                        && Instant::now() < startup_thread_deadline
                        && app_for_restart
                            .get_webview("fb")
                            .and_then(|view| view.url().ok())
                            .is_some_and(|current| {
                                current.path().trim_end_matches('/') == "/messages"
                            })
                    {
                        return;
                    }
                    reopen_messenger(&app_for_restart, Some(thread), false);
                });
            });
            false
        })
        .on_new_window(move |target, features| {
            if is_browser_internal_scheme(target.scheme()) {
                return NewWindowResponse::Deny;
            }
            if target.as_str() != "about:blank" && !is_allowed_in_app_url(&target) {
                open_in_default_browser(&app_for_new_win, &target);
                return NewWindowResponse::Deny;
            }
            if is_explicit_attachment_download_url(&target) {
                if let Some(fb) = app_for_new_win.get_webview("fb") {
                    if let Ok(escaped) = serde_json::to_string(target.as_str()) {
                        let _ = fb.eval(&format!(
                            "(() => {{ const f = document.createElement('iframe'); f.style.display = 'none'; f.src = {escaped}; document.body?.appendChild(f); setTimeout(() => f.remove(), 30000); }})();"
                        ));
                        return NewWindowResponse::Deny;
                    }
                }
            }
            if target.as_str() == "about:blank"
                || features.size().is_some()
                || is_media_download_url(&target)
            {
                return NewWindowResponse::Allow;
            }
            if is_messenger_url(&target) {
                let _ = navigate_fb(app_for_new_win.clone(), target.to_string());
                return NewWindowResponse::Deny;
            }
            let path_lower = target.path().to_ascii_lowercase();
            let host_lower = target.host_str().unwrap_or("").to_ascii_lowercase();
            let is_popup_route = [
                "call",
                "rtc",
                "oauth",
                "login",
                "checkpoint",
                "secure_storage",
                "e2ee",
                "consent",
                "accountscenter",
                "auth",
                "recover",
                "two_step",
            ]
            .iter()
            .any(|kw| path_lower.contains(kw) || host_lower.contains(kw));

            if is_popup_route {
                return NewWindowResponse::Allow;
            }
            let _ = navigate_fb(app_for_new_win.clone(), target.to_string());
            NewWindowResponse::Deny
        })
        .on_page_load(move |webview, payload| {
            let is_http_in_app = matches!(payload.url().scheme(), "http" | "https")
                && is_allowed_in_app_url(payload.url());
            if is_http_in_app {
                remember_fb_url(payload.url());
                clear_fb_error_screen(&app_for_load);
            }
            let is_browser_error = is_browser_internal_scheme(payload.url().scheme());
            if payload.event() == PageLoadEvent::Finished {
                fallback_for_load.store(false, Ordering::Relaxed);
                if is_browser_error {
                    show_fb_error_screen(
                        &app_for_load,
                        "No internet connection",
                        "Check your Wi-Fi or network connection, then try again.",
                        LAST_FB_URL.lock().ok().and_then(|g| g.clone()),
                    );
                }
                if is_http_in_app || is_browser_error {
                    if let Some(ref reopening) = reopening_for_load {
                        finish_fb_reopen(&app_for_load, reopening);
                    }
                }
            }
            if payload.event() == PageLoadEvent::Finished && is_http_in_app {
                // Never rewrite `preferred_fb_origin` from the loaded host. WebView2
                // storage (IndexedDB, where Messenger keeps its E2EE device key) is
                // per-origin, so one www/web flip made Secure Storage look empty and
                // re-asked for the PIN. The origin stays pinned in settings instead.
                let latest = FbSettingsView::from(&current_settings(&app_for_load));
                if let Ok(json) = serde_json::to_string(&latest) {
                    let _ = webview.eval(&format!("window.__bfApplySettings?.({json});"));
                }
            }
        });

    let phys = window.inner_size()?;
    let scale = window.scale_factor().unwrap_or(1.0);
    let logical_w = (phys.width as f64 / scale).max(520.0);
    let logical_h = (phys.height as f64 / scale).max(480.0);
    let (_, _, sidebar_logical) = compute_sidebar_layout(app, logical_w);
    let position: tauri::Position = LogicalPosition::new(sidebar_logical, 0.0).into();
    let fb_webview = window.add_child(
        fb_builder,
        position,
        LogicalSize::new((logical_w - sidebar_logical).max(320.0), logical_h),
    )?;

    configure_webview2_native_ux(&fb_webview, app.clone());
    install_webview2_network_blocker(&fb_webview);
    relayout_webviews(app);
    Ok(())
}

pub fn run() {
    #[cfg(target_os = "windows")]
    init_windows_aumid();

    let args: Vec<String> = std::env::args().collect();

    if let Some(idx) = args.iter().position(|a| a == "--wait-pid") {
        if let Some(pid_str) = args.get(idx + 1) {
            if let Ok(pid) = pid_str.parse::<u32>() {
                wait_for_previous_pid(pid);
            }
        }
    }

    #[cfg(target_os = "windows")]
    if let Some(pid) = args
        .windows(2)
        .find(|arg| arg[0] == "--wait-webview-pid")
        .and_then(|arg| arg[1].parse::<u32>().ok())
        .filter(|&pid| pid != 0)
    {
        // WebView2 can outlive its host while the shared browser releases the profile.
        wait_for_previous_pid(pid);
    }

    #[cfg(target_os = "windows")]
    let activate_event_raw = match acquire_single_instance() {
        SingleInstanceOutcome::Primary(ev) => ev,
        SingleInstanceOutcome::SecondarySignaled => return,
    };

    if let Some(idx) = args.iter().position(|a| a == "--wipe-profile") {
        if let Some(wipe_id) = args.get(idx + 1) {
            if let Err(error) = wipe_profile(wipe_id) {
                eprintln!("Could not clear BetterFacebook's profile: {error}");
            }
        }
    }

    let repaired_account_id = args
        .iter()
        .position(|a| a == "--repair-e2ee")
        .and_then(|idx| args.get(idx + 1))
        .cloned();
    if let Some(repair_id) = &repaired_account_id {
        if let Err(error) = repair_e2ee_storage(repair_id) {
            eprintln!("Could not repair Messenger encrypted storage: {error}");
        }
    }

    let purged_worker_account_id = args
        .iter()
        .position(|a| a == "--purge-messenger-workers")
        .and_then(|idx| args.get(idx + 1))
        .cloned();
    if let Some(purge_id) = &purged_worker_account_id {
        if repaired_account_id.as_deref() != Some(purge_id.as_str()) {
            if let Err(error) = purge_messenger_worker_caches(purge_id) {
                eprintln!("Could not clean Messenger worker caches: {error}");
            }
        }
    }

    let initial_settings = load_early();
    ensure_all_e2ee_migrated(&initial_settings);
    #[cfg(target_os = "windows")]
    BLOCK_ADS.store(initial_settings.block_ads, Ordering::Relaxed);
    let active_profile_dir = profile_webview_dir(&initial_settings.active_account_id);
    let _ = std::fs::create_dir_all(&active_profile_dir);
    // WebView2's environment setting would override both builders' data directories.
    std::env::remove_var("WEBVIEW2_USER_DATA_FOLDER");

    // Append critical WebView2 flags even if the user/environment already defines the variable.
    // Do NOT cap --renderer-process-limit; Messenger E2EE Secure Storage PIN requires dedicated worker processes!
    const REQUIRED_WV2_ARGS: &str = "--disable-quic --disable-features=msVisualSearch,msEdgeSidebarV2,msEdgeMiniMenu,msEdgeCollections,Translate,CompressionDictionaryTransport,CompressionDictionaryTransportBackend,BackForwardCache,CalculateNativeWinOcclusion --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding";
    let merged_wv2_args = match std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
        Ok(existing) if !existing.trim().is_empty() => format!("{existing} {REQUIRED_WV2_ARGS}"),
        _ => REQUIRED_WV2_ARGS.to_string(),
    };
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged_wv2_args);

    let start_minimized = args.iter().any(|a| a == "--minimized" || a == "--tray");
    let startup_thread = args
        .windows(2)
        .find(|pair| pair[0] == "--messenger-thread")
        .and_then(|pair| Url::parse(&pair[1]).ok())
        .filter(is_messenger_thread_url)
        .map(|mut thread| {
            if let Ok(origin) =
                Url::parse(&normalize_fb_origin(&initial_settings.preferred_fb_origin))
            {
                let _ = thread.set_host(origin.host_str());
            }
            thread
        });
    let launch_messenger = startup_thread.is_some() || args.iter().any(|a| a == "--messenger");
    let already_cleaned = repaired_account_id.as_deref()
        == Some(initial_settings.active_account_id.as_str())
        || purged_worker_account_id.as_deref() == Some(initial_settings.active_account_id.as_str());
    if launch_messenger && !already_cleaned {
        if let Err(error) = purge_messenger_worker_caches(&initial_settings.active_account_id) {
            eprintln!("Could not clean Messenger worker caches: {error}");
        }
    } else if !already_cleaned {
        purge_poison_caches_on_startup(&initial_settings.active_account_id);
    }
    let start_url = if let Some(thread) = &startup_thread {
        format!("{}/messages/", thread.origin().ascii_serialization())
    } else if launch_messenger {
        fb_origin_url(&initial_settings, "/messages/")
    } else {
        fb_origin_url(&initial_settings, "/")
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_settings,
            get_fb_settings,
            save_settings,
            navigate_fb,
            retry_fb_load,
            open_post_composer,
            fb_history_action,
            set_overlay_open,
            report_stats,
            add_account,
            rename_account,
            switch_account,
            remove_account,
            logout_current_fb,
            repair_messenger_e2ee,
            open_messenger_route,
            restart_messenger_session,
            log_messenger_diag,
            open_external_url,
            toggle_main_fullscreen,
            toggle_sidebar_collapse,
            check_for_updates,
            check_for_rotator_update,
            install_update,
            install_rotator_update,
            focus_main_window,
            fetch_image_data_url,
            save_media_url
        ])
        .setup(move |app| {
            app.manage(AppState {
                settings: Mutex::new(initial_settings.clone()),
            });

            #[cfg(target_os = "windows")]
            if let Some(raw_event) = activate_event_raw {
                let app_for_activate = app.handle().clone();
                std::thread::spawn(move || {
                    use windows::Win32::Foundation::{HANDLE, WAIT_FAILED};
                    use windows::Win32::System::Threading::{WaitForSingleObject, INFINITE};
                    let handle = HANDLE(raw_event as *mut std::ffi::c_void);
                    loop {
                        let wait_res = unsafe { WaitForSingleObject(handle, INFINITE) };
                        if wait_res == WAIT_FAILED || QUITTING.load(Ordering::SeqCst) {
                            break;
                        }
                        let app_for_ui = app_for_activate.clone();
                        let _ = app_for_activate.run_on_main_thread(move || {
                            restore_and_focus_main(&app_for_ui);
                        });
                    }
                });
            }

            if let Some(icon) = app.default_window_icon().cloned() {
                let show_item =
                    MenuItem::with_id(app, "show", "Show Facebook", true, None::<&str>)?;
                let settings_item = MenuItem::with_id(
                    app,
                    "settings",
                    "Settings & Preferences",
                    true,
                    None::<&str>,
                )?;
                let messenger_item =
                    MenuItem::with_id(app, "messenger", "Open Messenger", true, None::<&str>)?;
                let restart_messenger_item = MenuItem::with_id(
                    app,
                    "restart_messenger",
                    "Restart Messenger",
                    true,
                    None::<&str>,
                )?;
                let repair_e2ee_item = MenuItem::with_id(
                    app,
                    "repair_e2ee",
                    "Repair Encrypted Chats",
                    true,
                    None::<&str>,
                )?;
                let ram_item =
                    MenuItem::with_id(app, "trim_ram", "Free Up Memory", true, None::<&str>)?;
                let updates_item =
                    MenuItem::with_id(app, "updates", "Check for Updates", true, None::<&str>)?;
                let sep = PredefinedMenuItem::separator(app)?;
                let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

                let menu = Menu::with_items(
                    app,
                    &[
                        &show_item,
                        &settings_item,
                        &messenger_item,
                        &restart_messenger_item,
                        &repair_e2ee_item,
                        &ram_item,
                        &updates_item,
                        &sep,
                        &quit_item,
                    ],
                )?;

                let _tray = TrayIconBuilder::new()
                    .icon(icon)
                    .tooltip("Facebook")
                    .menu(&menu)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "show" => restore_and_focus_main(app),
                        "settings" => {
                            OVERLAY_OPEN.store(true, Ordering::SeqCst);
                            if let Ok(mut g) = PENDING_OVERLAY_SECTION.lock() {
                                *g = Some("settings".to_string());
                            }
                            restore_and_focus_main(app);
                            if let Some(shell) = app.get_webview("shell") {
                                let _ = shell.eval("window.__shellOpenSettings?.(false);");
                                let _ = shell.set_focus();
                            }
                        }
                        "messenger" => {
                            close_overlay(app);
                            restore_and_focus_main(app);
                            let already_messenger = current_fb_url(app)
                                .as_ref()
                                .is_some_and(is_messenger_url);
                            if !already_messenger {
                                let url = fb_origin_url(&current_settings(app), "/messages/");
                                let _ = navigate_fb(app.clone(), url);
                            } else if let Some(fb) = app.get_webview("fb") {
                                let _ = fb.set_focus();
                            }
                        }
                        "restart_messenger" => {
                            restore_and_focus_main(app);
                            restart_messenger(app);
                        }
                        "repair_e2ee" => {
                            let active_id = current_settings(app).active_account_id;
                            restore_and_focus_main(app);
                            if let Err(error) =
                                reopen_profile_webview(app, "/messages/", None, Some(active_id))
                            {
                                eprintln!("Could not repair encrypted chats: {error}");
                            }
                        }
                        "trim_ram" => {
                            trim_memory_internal(app);
                        }
                        "updates" => {
                            OVERLAY_OPEN.store(true, Ordering::SeqCst);
                            if let Ok(mut g) = PENDING_OVERLAY_SECTION.lock() {
                                *g = Some("updates".to_string());
                            }
                            restore_and_focus_main(app);
                            if let Some(shell) = app.get_webview("shell") {
                                let _ = shell.eval("window.__shellOpenUpdates?.(false);");
                                let _ = shell.set_focus();
                            }
                        }
                        "quit" => quit_app_internal(app.clone()),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            if let Some(w) = app.get_window("main") {
                                let visible = w.is_visible().unwrap_or(false)
                                    && !w.is_minimized().unwrap_or(false);
                                if visible {
                                    let _ = w.hide();
                                    set_fb_suspended(app, true);
                                } else {
                                    restore_and_focus_main(app);
                                }
                            }
                        }
                    })
                    .build(app)?;
            }

            let mut win_builder = WindowBuilder::new(app, "main")
                .title("Facebook")
                .theme(Some(Theme::Dark))
                .inner_size(INITIAL_WIDTH, INITIAL_HEIGHT)
                .min_inner_size(520.0, 480.0)
                .center()
                .visible(!start_minimized);

            if let Some(icon) = app.default_window_icon().cloned() {
                win_builder = win_builder.icon(icon)?;
            }

            let window = win_builder.build()?;

            // 1. Permanent Native Sidebar & Menu WebView (local index.html)
            let shell_init_json =
                serde_json::to_string(&initial_settings).unwrap_or_else(|_| "{}".to_string());
            let build_label_json = serde_json::to_string(updater::CURRENT_BUILD_LABEL)
                .unwrap_or_else(|_| "\"\"".to_string());
            let shell_data_dir = settings::local_data_dir_early().join("shell");
            std::fs::create_dir_all(&shell_data_dir)?;
            let initial_sidebar_w = if initial_settings.sidebar_collapsed {
                IS_COMPACT_RAIL.store(true, Ordering::Relaxed);
                SIDEBAR_COMPACT_WIDTH_LOGICAL
            } else {
                SIDEBAR_WIDTH_LOGICAL
            };
            let app_for_shell_load = app.handle().clone();
            let shell_builder = WebviewBuilder::new("shell", WebviewUrl::App("index.html".into()))
                .data_directory(shell_data_dir)
                .background_color(Color(24, 25, 26, 255))
                .disable_drag_drop_handler()
                .on_navigation(|url| {
                    url.scheme() == "tauri"
                        || url.host_str() == Some("tauri.localhost")
                        || url.as_str() == "about:blank"
                })
                .initialization_script(format!(
                    "window.__BF_INITIAL_SETTINGS__ = {shell_init_json}; window.__BF_APP_VERSION__ = {build_label_json};"
                ))
                .on_page_load(move |webview, payload| {
                    if payload.event() == PageLoadEvent::Finished {
                        let compact = IS_COMPACT_RAIL.load(Ordering::Relaxed);
                        let narrow = WAS_NARROW_WINDOW.load(Ordering::Relaxed);
                        let _ = webview.eval(&format!(
                            "window.__shellSetCompact?.({compact}, {narrow});"
                        ));
                        // Replay any state that arrived before `shell` finished booting.
                        if let Ok(guard) = LAST_SHELL_SYNC.lock() {
                            if let Some(ref sync) = *guard {
                                let _ = webview.eval(&format!("window.__shellSyncState?.({sync});"));
                            }
                        }
                        if FB_REOPENING.load(Ordering::SeqCst) {
                            let _ = webview.eval("window.__shellSetContentLoading?.(true);");
                        }
                        if FB_ERROR_SCREEN.load(Ordering::SeqCst) {
                            if let Ok(guard) = LAST_ERROR_PAYLOAD.lock() {
                                if let Some(ref err_payload) = *guard {
                                    let _ = webview.eval(&format!(
                                        "window.__shellSetError?.({err_payload});"
                                    ));
                                }
                            }
                        }
                        if OVERLAY_OPEN.load(Ordering::SeqCst) {
                            let section = PENDING_OVERLAY_SECTION
                                .lock()
                                .ok()
                                .and_then(|g| g.clone());
                            if IS_AUTH_SCREEN.load(Ordering::SeqCst) {
                                let _ = webview.eval("window.__shellOpenAccountSwitcher?.();");
                            } else if section.as_deref() == Some("settings") {
                                let _ = webview.eval("window.__shellOpenSettings?.(false);");
                            } else if section.as_deref() == Some("search") {
                                let _ = webview.eval("window.__shellOpenSearch?.(false);");
                            } else if section.as_deref() == Some("updates") {
                                let _ = webview.eval("window.__shellOpenUpdates?.(false);");
                            } else {
                                let _ = webview.eval("window.__shellOverlayOpened?.();");
                            }
                        }
                        relayout_webviews(&app_for_shell_load);
                    }
                });

            let shell_webview = window.add_child(
                shell_builder,
                LogicalPosition::new(0.0, 0.0),
                LogicalSize::new(initial_sidebar_w, INITIAL_HEIGHT),
            )?;

            configure_webview2_native_ux(&shell_webview, app.handle().clone());
            add_facebook_webview(
                app.handle(),
                &window,
                Url::parse(&start_url).expect("valid Facebook URL"),
                startup_thread,
                None,
            )?;

            if start_minimized {
                set_fb_suspended(app.handle(), true);
            }

            let app_for_events = app.handle().clone();
            window.on_window_event(move |event| match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if QUITTING.load(Ordering::SeqCst) {
                        return;
                    }
                    let cfg = current_settings(&app_for_events);
                    if cfg.close_to_tray {
                        api.prevent_close();
                        if let Some(w) = app_for_events.get_window("main") {
                            let _ = w.hide();
                        }
                        set_fb_suspended(&app_for_events, true);
                    } else {
                        api.prevent_close();
                        quit_app_internal(app_for_events.clone());
                    }
                }
                WindowEvent::Resized(_) => {
                    let Some(w) = app_for_events.get_window("main") else {
                        return;
                    };
                    if w.is_minimized().unwrap_or(false) {
                        set_fb_suspended(&app_for_events, true);
                    } else if w.is_visible().unwrap_or(false) {
                        set_fb_suspended(&app_for_events, false);
                        relayout_webviews(&app_for_events);
                    }
                }
                WindowEvent::ScaleFactorChanged { .. } => relayout_webviews(&app_for_events),
                _ => {}
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running BetterFacebook");
}
