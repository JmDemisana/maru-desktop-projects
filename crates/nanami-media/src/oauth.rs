use axum::{extract::Query, response::Html, routing::get, Router};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Manager, Theme, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::{oneshot, Mutex};

const OAUTH_POPUP_LABEL: &str = "oauth-popup";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthCallbackResult {
    pub code: Option<String>,
    pub state: Option<String>,
    pub token: Option<String>,
    pub error: Option<String>,
    pub cancelled: bool,
}

type ActiveSender = Arc<Mutex<Option<oneshot::Sender<OAuthCallbackResult>>>>;
type ShutdownSender = Arc<Mutex<Option<oneshot::Sender<()>>>>;

struct ActiveOAuthState {
    result_tx: ActiveSender,
    shutdown_tx: ShutdownSender,
}

static ACTIVE_OAUTH: OnceLock<Mutex<Option<ActiveOAuthState>>> = OnceLock::new();

fn active_slot() -> &'static Mutex<Option<ActiveOAuthState>> {
    ACTIVE_OAUTH.get_or_init(|| Mutex::new(None))
}

pub struct LoopbackSession {
    pub port: u16,
    pub redirect_uri: String,
    pub rx: oneshot::Receiver<OAuthCallbackResult>,
    pub tx_holder: ActiveSender,
}

/// Cancels any currently waiting OAuth flow and closes the in-app OAuth popup if open.
pub async fn cancel_active_oauth(app: &AppHandle) {
    if let Some(prev) = active_slot().lock().await.take() {
        if let Some(sender) = prev.result_tx.lock().await.take() {
            let _ = sender.send(OAuthCallbackResult {
                code: None,
                state: None,
                token: None,
                error: Some("cancelled".into()),
                cancelled: true,
            });
        }
        if let Some(stop) = prev.shutdown_tx.lock().await.take() {
            let _ = stop.send(());
        }
    }
    if let Some(popup) = app.get_webview_window(OAUTH_POPUP_LABEL) {
        let _ = popup.close();
    }
}

/// Closes any open in-app OAuth popup and brings the main app window back to the front.
pub fn finish_oauth_window(app: &AppHandle) {
    if let Some(popup) = app.get_webview_window(OAUTH_POPUP_LABEL) {
        let _ = popup.close();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// Opens a dark, centered in-app OAuth WebView popup window.
/// When `clear_cookies` is true, isolates it in a fresh temporary WebView2 data directory so
/// signing into a second account starts with clean cookies without touching the main window.
pub fn open_oauth_popup(
    app: &AppHandle,
    auth_url: &str,
    title: &str,
    clear_cookies: bool,
    tx_holder: ActiveSender,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(OAUTH_POPUP_LABEL) {
        let _ = existing.close();
    }
    let parsed = Url::parse(auth_url).map_err(|e| format!("Invalid auth URL: {e}"))?;
    let mut builder =
        WebviewWindowBuilder::new(app, OAUTH_POPUP_LABEL, WebviewUrl::External(parsed))
            .title(title)
            .inner_size(520.0, 720.0)
            .min_inner_size(420.0, 560.0)
            .center()
            .resizable(true)
            .always_on_top(true)
            .theme(Some(Theme::Dark));

    let temp_dir_cleanup = if clear_cookies {
        let temp_dir = std::env::temp_dir().join(format!("nanami-oauth-{}", uuid::Uuid::new_v4()));
        builder = builder.data_directory(temp_dir.clone());
        Some(temp_dir)
    } else {
        if let Ok(data_dir) = app.path().app_local_data_dir() {
            builder = builder.data_directory(data_dir.join("oauth-webview"));
        }
        None
    };

    let popup = builder
        .build()
        .map_err(|e| format!("Could not open in-app sign-in window: {e}"))?;
    let _ = popup.set_focus();

    popup.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            let holder = tx_holder.clone();
            let cleanup = temp_dir_cleanup.clone();
            tauri::async_runtime::spawn(async move {
                if let Some(sender) = holder.lock().await.take() {
                    let _ = sender.send(OAuthCallbackResult {
                        code: None,
                        state: None,
                        token: None,
                        error: Some("cancelled".into()),
                        cancelled: true,
                    });
                }
                if let Some(prev) = active_slot().lock().await.take() {
                    if let Some(stop) = prev.shutdown_tx.lock().await.take() {
                        let _ = stop.send(());
                    }
                }
                if let Some(dir) = cleanup {
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    let _ = std::fs::remove_dir_all(&dir);
                }
            });
        }
    });

    Ok(())
}

/// Starts a temporary localhost HTTP callback server on a free port (or specified port),
/// returns `LoopbackSession` with the bound `port`, `redirect_uri`, and receiver.
pub async fn start_loopback_callback(
    app: &AppHandle,
    path: &str,
    preferred_port: Option<u16>,
    app_label: &str,
    accent_hex: &str,
) -> Result<LoopbackSession, String> {
    cancel_active_oauth(app).await;

    let bind_addr = format!("127.0.0.1:{}", preferred_port.unwrap_or(0));
    let listener = match tokio::net::TcpListener::bind(&bind_addr).await {
        Ok(l) => l,
        Err(_) => tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Could not open local auth port: {e}"))?,
    };
    let port = listener
        .local_addr()
        .map_err(|e| format!("Could not read local auth port: {e}"))?
        .port();
    let clean_path = if path.starts_with('/') {
        path.to_string()
    } else {
        format!("/{path}")
    };
    let redirect_uri = format!("http://127.0.0.1:{port}{clean_path}");

    let (tx, rx) = oneshot::channel::<OAuthCallbackResult>();
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let tx_holder: ActiveSender = Arc::new(Mutex::new(Some(tx)));
    let shutdown_holder: ShutdownSender = Arc::new(Mutex::new(Some(shutdown_tx)));
    *active_slot().lock().await = Some(ActiveOAuthState {
        result_tx: tx_holder.clone(),
        shutdown_tx: shutdown_holder.clone(),
    });

    let label = app_label.to_string();
    let accent = accent_hex.to_string();

    let route_handler = {
        let tx_holder = tx_holder.clone();
        let shutdown_holder = shutdown_holder.clone();
        move |Query(params): Query<HashMap<String, String>>| {
            let tx_holder = tx_holder.clone();
            let shutdown_holder = shutdown_holder.clone();
            let label = label.clone();
            let accent = accent.clone();
            async move {
                let res = OAuthCallbackResult {
                    code: params.get("code").cloned(),
                    state: params.get("state").cloned(),
                    token: params.get("access_token").cloned(),
                    error: params.get("error").cloned(),
                    cancelled: false,
                };
                if let Some(sender) = tx_holder.lock().await.take() {
                    let _ = sender.send(res);
                }
                tokio::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(450)).await;
                    if let Some(stop) = shutdown_holder.lock().await.take() {
                        let _ = stop.send(());
                    }
                });
                Html(format!(
                    "<!doctype html><html><head><meta charset='utf-8'><title>{label}</title>\
                    <style>body{{background:#000;color:#fff;font-family:Segoe UI,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}}\
                    .card{{background:#16181D;border:1px solid {accent};border-radius:10px;padding:28px 34px;text-align:center;max-width:420px}}\
                    h2{{margin:0 0 8px;font-size:20px}}p{{color:#9EA2AE;margin:0;font-size:13.5px;line-height:1.5}}</style>\
                    <script>setTimeout(function(){{try{{window.close();}}catch(e){{}}}},350);</script></head>\
                    <body><div class='card'><h2>Connected to {label}</h2><p>Handing off back to the app now. You can safely close this tab.</p></div></body></html>"
                ))
            }
        }
    };

    let router = Router::new().route(&clean_path, get(route_handler));
    tokio::spawn(async move {
        let server = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        let _ = tokio::time::timeout(std::time::Duration::from_secs(300), server).await;
    });

    Ok(LoopbackSession {
        port,
        redirect_uri,
        rx,
        tx_holder,
    })
}
