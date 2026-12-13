use nanami_media::http::{
    proxy_fetch, upload_catbox_base64, HttpProxyRequest, HttpProxyResponse,
};
use nanami_media::mpv::{
    adjust_system_volume, register_main_thread, MpvRect, MpvStateSnapshot, NativeMpvPlayer,
    SharedInstanceGuard,
};
use nanami_media::oauth::{
    cancel_active_oauth, finish_oauth_window, open_oauth_popup, start_loopback_callback,
    OAuthCallbackResult,
};
use nanami_media::smtc;
use nanami_media::state::AppJsonStore;
use nanami_media::torrent::{ActiveStreamInfo, ActiveStreamStats, DownloadItem, TorrentEngine};
use nanami_media::updater::{
    check_for_rotator_update, check_for_update, download_verified_installer,
    launch_installer_and_exit, AppUpdaterConfig, UpdateCheckResult,
};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

struct AppRuntime {
    mpv: Arc<NativeMpvPlayer>,
    torrent: Arc<TorrentEngine>,
    store: Arc<AppJsonStore>,
    updater: AppUpdaterConfig,
}

#[tauri::command]
async fn http_fetch(req: HttpProxyRequest) -> Result<HttpProxyResponse, String> {
    proxy_fetch(req).await
}

#[tauri::command]
async fn http_upload_catbox(
    file_name: String,
    mime_type: String,
    base64_data: String,
) -> Result<String, String> {
    upload_catbox_base64(file_name, mime_type, base64_data).await
}

#[tauri::command]
fn mpv_load(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppRuntime>,
    url: String,
    start_seconds: Option<f64>,
) -> Result<(), String> {
    state
        .mpv
        .load_media(&app, &window, &url, start_seconds.unwrap_or(0.0))
}

#[tauri::command]
fn mpv_stop(app: AppHandle, state: State<'_, AppRuntime>) -> Result<(), String> {
    state.mpv.stop(&app)
}

#[tauri::command]
fn mpv_set_rect(app: AppHandle, state: State<'_, AppRuntime>, rect: MpvRect) -> Result<(), String> {
    state.mpv.set_rect(&app, rect)
}

#[tauri::command]
fn mpv_set_fullscreen_flag(state: State<'_, AppRuntime>, fullscreen: bool) {
    state.mpv.set_fullscreen_video_flag(fullscreen);
}

#[tauri::command]
fn smtc_update_metadata(
    app: AppHandle,
    state: State<'_, AppRuntime>,
    title: String,
    subtitle: String,
    artwork_url: Option<String>,
    has_next: bool,
    has_prev: bool,
) {
    smtc::update_metadata(
        &app,
        state.mpv.clone(),
        title,
        subtitle,
        artwork_url,
        has_next,
        has_prev,
    );
}

#[tauri::command]
fn smtc_update_playback(app: AppHandle, state: State<'_, AppRuntime>, status: String) {
    smtc::update_playback_status(&app, state.mpv.clone(), &status);
}

#[tauri::command]
fn smtc_clear(app: AppHandle) {
    smtc::clear(&app);
}

#[tauri::command]
async fn mpv_set_pip(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppRuntime>,
    enabled: bool,
    title: Option<String>,
) -> Result<bool, String> {
    if enabled {
        state
            .mpv
            .remember_pre_pip_fullscreen(window.is_fullscreen().unwrap_or(false));
        if let Some(hud) = app.get_webview_window("fs-hud") {
            state.mpv.position_fs_hud(&app, &window, &hud, false);
        }
        let res = state.mpv.set_pip(&app, true, title)?;
        let _ = window.set_skip_taskbar(true);
        let _ = window.hide();
        Ok(res)
    } else {
        if let Some(pip_hud) = app.get_webview_window("pip-hud") {
            state.mpv.position_pip_hud(&app, &pip_hud, false);
        }
        let _ = window.set_skip_taskbar(false);
        let _ = window.show();
        let _ = window.set_fullscreen(state.mpv.pre_pip_fullscreen());
        let _ = window.set_focus();
        state.mpv.set_pip(&app, false, None)
    }
}

#[tauri::command]
fn system_volume_step(delta: i32) -> Option<u32> {
    adjust_system_volume(delta)
}

#[tauri::command]
fn mpv_set_pause(state: State<'_, AppRuntime>, paused: bool) -> Result<(), String> {
    state.mpv.set_pause(paused)
}

#[tauri::command]
fn mpv_toggle_pause(state: State<'_, AppRuntime>) -> Result<bool, String> {
    state.mpv.toggle_pause()
}

#[tauri::command]
fn mpv_seek(state: State<'_, AppRuntime>, seconds: f64) -> Result<(), String> {
    state.mpv.seek_absolute(seconds)
}

#[tauri::command]
fn mpv_seek_relative(state: State<'_, AppRuntime>, delta_seconds: f64) -> Result<(), String> {
    state.mpv.seek_relative(delta_seconds)
}

#[tauri::command]
fn mpv_set_volume(state: State<'_, AppRuntime>, volume: f64) -> Result<(), String> {
    state.mpv.set_volume(volume)
}

#[tauri::command]
fn mpv_set_mute(state: State<'_, AppRuntime>, muted: bool) -> Result<(), String> {
    state.mpv.set_mute(muted)
}

#[tauri::command]
fn mpv_set_speed(state: State<'_, AppRuntime>, speed: f64) -> Result<(), String> {
    state.mpv.set_speed(speed)
}

#[tauri::command]
fn mpv_set_audio_track(state: State<'_, AppRuntime>, id: i64) -> Result<(), String> {
    state.mpv.set_audio_track(id)
}

#[tauri::command]
fn mpv_set_sub_track(state: State<'_, AppRuntime>, id: i64) -> Result<(), String> {
    state.mpv.set_sub_track(id)
}

#[tauri::command]
fn mpv_add_external_sub(state: State<'_, AppRuntime>, url: String) -> Result<(), String> {
    state.mpv.add_external_sub(&url)
}

#[tauri::command]
fn mpv_set_sub_style(
    state: State<'_, AppRuntime>,
    scale: f64,
    black_fill: bool,
) -> Result<(), String> {
    state.mpv.set_sub_style(scale, black_fill)
}

#[tauri::command]
fn mpv_set_video_fit(state: State<'_, AppRuntime>, mode: String) -> Result<(), String> {
    state.mpv.set_video_fit(&mode)
}

#[tauri::command]
fn mpv_snapshot(state: State<'_, AppRuntime>) -> MpvStateSnapshot {
    state.mpv.snapshot()
}

#[tauri::command]
async fn mpv_export_clip(
    app: AppHandle,
    state: State<'_, AppRuntime>,
    start_sec: f64,
    end_sec: f64,
    burn_subtitles: bool,
    output_name: String,
) -> Result<String, String> {
    let mpv = state.mpv.clone();
    tokio::task::spawn_blocking(move || {
        mpv.export_clip(&app, start_sec, end_sec, burn_subtitles, output_name)
    })
    .await
    .map_err(|e| format!("Clip export task failed: {e}"))?
}

#[tauri::command]
fn mpv_cancel_clip(state: State<'_, AppRuntime>) {
    state.mpv.cancel_clip();
}

#[tauri::command]
fn open_file_location(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let clean = path.replace('"', "");
        std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{clean}\""))
            .spawn()
            .map_err(|e| format!("Could not open folder: {e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Ok(())
    }
}

#[tauri::command]
fn vault_open_folder(state: State<'_, AppRuntime>) -> Result<(), String> {
    let dir = state.torrent.vault_dir_path();
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("Could not open downloads folder: {e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = dir;
        Ok(())
    }
}

#[tauri::command]
fn fs_hud_set_visible(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppRuntime>,
    visible: bool,
) -> Result<(), String> {
    let hud = if let Some(w) = app.get_webview_window("fs-hud") {
        w
    } else if visible {
        WebviewWindowBuilder::new(&app, "fs-hud", WebviewUrl::App("fs-hud.html".into()))
            .title("")
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .skip_taskbar(true)
            .resizable(false)
            .visible(false)
            .focused(false)
            .build()
            .map_err(|e| format!("Could not open fullscreen controls: {e}"))?
    } else {
        return Ok(());
    };
    state.mpv.position_fs_hud(&app, &window, &hud, visible);
    Ok(())
}

#[tauri::command]
fn pip_hud_set_visible(
    app: AppHandle,
    state: State<'_, AppRuntime>,
    visible: bool,
) -> Result<(), String> {
    let hud = if let Some(w) = app.get_webview_window("pip-hud") {
        w
    } else if visible {
        WebviewWindowBuilder::new(&app, "pip-hud", WebviewUrl::App("pip-hud.html".into()))
            .title("")
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .skip_taskbar(true)
            .resizable(false)
            .visible(false)
            .focused(false)
            .build()
            .map_err(|e| format!("Could not open PiP controls: {e}"))?
    } else {
        return Ok(());
    };
    state.mpv.position_pip_hud(&app, &hud, visible);
    Ok(())
}

#[tauri::command]
fn pip_start_drag(app: AppHandle, state: State<'_, AppRuntime>) {
    state.mpv.pip_start_hit(&app, 2);
}

#[tauri::command]
fn pip_start_resize(app: AppHandle, state: State<'_, AppRuntime>, edge: String) {
    let ht = match edge.as_str() {
        "w" => 10,
        "e" => 11,
        "n" => 12,
        "nw" => 13,
        "ne" => 14,
        "s" => 15,
        "sw" => 16,
        "se" => 17,
        _ => return,
    };
    state.mpv.pip_start_hit(&app, ht);
}

#[tauri::command]
fn pip_cursor_inside(state: State<'_, AppRuntime>) -> bool {
    state.mpv.pip_cursor_inside()
}

#[tauri::command]
async fn torrent_start_stream(
    state: State<'_, AppRuntime>,
    magnet_uri: String,
    file_idx: Option<usize>,
    filename_hint: Option<String>,
    season: Option<i32>,
    episode: Option<i32>,
) -> Result<ActiveStreamInfo, String> {
    state
        .torrent
        .start_stream(magnet_uri, file_idx, filename_hint, season, episode)
        .await
}

#[tauri::command]
async fn torrent_stop_stream(state: State<'_, AppRuntime>) -> Result<(), String> {
    state.torrent.stop_stream().await
}

#[tauri::command]
async fn torrent_stream_stats(
    state: State<'_, AppRuntime>,
    torrent_id: usize,
) -> Result<ActiveStreamStats, String> {
    state.torrent.stream_stats(torrent_id).await
}

#[tauri::command]
async fn vault_list_downloads(state: State<'_, AppRuntime>) -> Result<Vec<DownloadItem>, String> {
    state.torrent.list_downloads().await
}

#[tauri::command]
async fn vault_get_completed(
    state: State<'_, AppRuntime>,
    key: String,
    series_id: String,
    season: Option<i32>,
    episode: Option<i32>,
) -> Result<Option<DownloadItem>, String> {
    state
        .torrent
        .get_completed_file(&key, &series_id, season, episode)
        .await
}

#[tauri::command]
async fn vault_start_download(
    state: State<'_, AppRuntime>,
    item: DownloadItem,
    magnet_uri: Option<String>,
    direct_url: Option<String>,
    file_idx: Option<usize>,
    filename_hint: Option<String>,
) -> Result<DownloadItem, String> {
    state
        .torrent
        .start_download(item, magnet_uri, direct_url, file_idx, filename_hint)
        .await
}

#[tauri::command]
async fn vault_pause_download(
    state: State<'_, AppRuntime>,
    key: String,
) -> Result<bool, String> {
    state.torrent.pause_download(&key).await
}

#[tauri::command]
async fn vault_resume_download(
    state: State<'_, AppRuntime>,
    key: String,
) -> Result<bool, String> {
    state.torrent.resume_download(&key).await
}

#[tauri::command]
async fn vault_resume_all_downloads(state: State<'_, AppRuntime>) -> Result<usize, String> {
    state.torrent.resume_all_downloads().await
}

#[tauri::command]
async fn vault_cancel_download(
    state: State<'_, AppRuntime>,
    key: String,
) -> Result<bool, String> {
    state.torrent.cancel_download(&key).await
}

#[tauri::command]
async fn vault_promote_stream_download(
    state: State<'_, AppRuntime>,
    item: DownloadItem,
) -> Result<DownloadItem, String> {
    state.torrent.promote_active_stream_to_download(item).await
}

#[tauri::command]
async fn vault_delete_download(
    state: State<'_, AppRuntime>,
    key: String,
) -> Result<bool, String> {
    state.torrent.delete_download(&key).await
}

#[tauri::command]
async fn vault_delete_series_downloads(
    state: State<'_, AppRuntime>,
    series_id: String,
) -> Result<usize, String> {
    state.torrent.delete_series_downloads(&series_id).await
}

#[tauri::command]
fn store_get_all(state: State<'_, AppRuntime>) -> HashMap<String, Value> {
    state.store.get_all()
}

#[tauri::command]
fn store_set(state: State<'_, AppRuntime>, key: String, value: Value) -> Result<(), String> {
    state.store.set(key, value)
}

#[tauri::command]
fn store_remove(state: State<'_, AppRuntime>, key: String) -> Result<(), String> {
    state.store.remove(&key)
}

#[tauri::command]
async fn oauth_loopback_flow(
    app: AppHandle,
    authorize_url_template: String,
    path: String,
    preferred_port: Option<u16>,
    in_app: Option<bool>,
    clear_cookies: Option<bool>,
    popup_title: Option<String>,
) -> Result<OAuthCallbackResult, String> {
    let session =
        start_loopback_callback(&app, &path, preferred_port, "Nanami Anime", "#F47521").await?;
    let auth_url = authorize_url_template
        .replace("{REDIRECT_URI}", &session.redirect_uri)
        .replace("{PORT}", &session.port.to_string());
    if in_app.unwrap_or(false) {
        open_oauth_popup(
            &app,
            &auth_url,
            popup_title.as_deref().unwrap_or("Sign in to AniList"),
            clear_cookies.unwrap_or(false),
            session.tx_holder.clone(),
        )?;
    } else {
        app.opener()
            .open_url(auth_url, None::<String>)
            .map_err(|e| format!("Could not open browser: {e}"))?;
    }
    let res = tokio::time::timeout(std::time::Duration::from_secs(240), session.rx)
        .await
        .map_err(|_| "Sign-in timed out. Please try again.".to_string())?
        .map_err(|_| "Sign-in cancelled.".to_string())?;
    finish_oauth_window(&app);
    Ok(res)
}

#[tauri::command]
async fn oauth_cancel_flow(app: AppHandle) -> Result<(), String> {
    cancel_active_oauth(&app).await;
    Ok(())
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<String>)
        .map_err(|e| format!("Could not open URL: {e}"))
}

#[tauri::command]
fn window_set_fullscreen(window: WebviewWindow, fullscreen: bool) -> Result<bool, String> {
    window
        .set_fullscreen(fullscreen)
        .map_err(|e| format!("Fullscreen error: {e}"))?;
    Ok(fullscreen)
}

#[tauri::command]
fn window_is_fullscreen(window: WebviewWindow) -> bool {
    window.is_fullscreen().unwrap_or(false)
}

#[tauri::command]
async fn app_exit(app: AppHandle, state: State<'_, AppRuntime>) -> Result<(), String> {
    if let Some(hud) = app.get_webview_window("fs-hud") {
        let _ = hud.destroy();
    }
    if let Some(hud) = app.get_webview_window("pip-hud") {
        let _ = hud.destroy();
    }
    smtc::clear(&app);
    state.mpv.shutdown_poller();
    let _ = state.mpv.stop(&app);
    let _ = state.torrent.stop_stream().await;
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn get_app_version() -> String {
    option_env!("NANAMI_BUILD_VERSION")
        .unwrap_or(env!("CARGO_PKG_VERSION"))
        .to_string()
}

#[tauri::command]
async fn check_app_update(state: State<'_, AppRuntime>) -> Result<UpdateCheckResult, String> {
    check_for_update(&state.updater).await
}

#[tauri::command]
async fn check_rotator_update(state: State<'_, AppRuntime>) -> Result<UpdateCheckResult, String> {
    check_for_rotator_update(&state.updater).await
}

#[tauri::command]
async fn install_app_update(
    app: AppHandle,
    state: State<'_, AppRuntime>,
    expected_sha256: String,
    download_url: Option<String>,
    asset_name: Option<String>,
) -> Result<(), String> {
    let installer = download_verified_installer(
        &state.updater,
        &expected_sha256,
        download_url.as_deref(),
        asset_name.as_deref(),
        Some(&app),
    )
    .await?;
    if let Some(hud) = app.get_webview_window("fs-hud") {
        let _ = hud.destroy();
    }
    if let Some(hud) = app.get_webview_window("pip-hud") {
        let _ = hud.destroy();
    }
    smtc::clear(&app);
    state.mpv.shutdown_poller();
    let _ = state.mpv.stop(&app);
    let _ = state.torrent.stop_stream().await;
    launch_installer_and_exit(&installer)?;
    app.exit(0);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let Some(_instance_guard) = SharedInstanceGuard::acquire_or_notify("Nanami Anime") else {
        return;
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            register_main_thread();
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("nanami-anime-config"));
            let data_dir = app
                .path()
                .app_local_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("nanami-anime-data"));

            let torrent = Arc::new(TorrentEngine::new(data_dir));
            torrent.attach_app(app.handle().clone());

            let runtime = AppRuntime {
                mpv: Arc::new(NativeMpvPlayer::new()),
                torrent,
                store: Arc::new(AppJsonStore::load(config_dir)),
                updater: AppUpdaterConfig {
                    app_name: "NanamiAnime".into(),
                    current_version: option_env!("NANAMI_BUILD_VERSION")
                        .unwrap_or(env!("CARGO_PKG_VERSION"))
                        .into(),
                    latest_tag: "nanami-anime-desktop-latest".into(),
                    exe_asset_name: "NanamiAnime-latest-x64-setup.exe".into(),
                    rotator_tag: "nanami-anime-desktop-rotator".into(),
                    rotator_exe_asset_name: "NanamiAnime-rotator-x64-setup.exe".into(),
                    repo: "JmDemisana/maru-tauri-projects".into(),
                },
            };
            app.manage(runtime);
            if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.set_fullscreen(true);
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label();
            let app = window.app_handle().clone();
            if label == "fs-hud" {
                if let tauri::WindowEvent::Focused(_) = event {
                    if let Some(rt) = app.try_state::<AppRuntime>() {
                        rt.mpv.sync_to_owner(&app);
                    }
                }
                return;
            }
            if label != "main" {
                return;
            }
            match event {
                tauri::WindowEvent::Moved(_)
                | tauri::WindowEvent::Resized(_)
                | tauri::WindowEvent::ScaleFactorChanged { .. }
                | tauri::WindowEvent::Focused(_) => {
                    if let Some(rt) = app.try_state::<AppRuntime>() {
                        rt.mpv.sync_to_owner(&app);
                    }
                }
                tauri::WindowEvent::CloseRequested { .. } => {
                    if let Some(hud) = app.get_webview_window("fs-hud") {
                        let _ = hud.destroy();
                    }
                    if let Some(hud) = app.get_webview_window("pip-hud") {
                        let _ = hud.destroy();
                    }
                    smtc::clear_on_main_thread();
                    if let Some(rt) = app.try_state::<AppRuntime>() {
                        rt.mpv.shutdown_poller();
                        let _ = rt.mpv.stop(&app);
                        let torrent = rt.torrent.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = torrent.stop_stream().await;
                        });
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            http_fetch,
            http_upload_catbox,
            mpv_load,
            mpv_stop,
            mpv_set_rect,
            mpv_set_fullscreen_flag,
            smtc_update_metadata,
            smtc_update_playback,
            smtc_clear,
            mpv_set_pip,
            system_volume_step,
            mpv_set_pause,
            mpv_toggle_pause,
            mpv_seek,
            mpv_seek_relative,
            mpv_set_volume,
            mpv_set_mute,
            mpv_set_speed,
            mpv_set_audio_track,
            mpv_set_sub_track,
            mpv_add_external_sub,
            mpv_set_sub_style,
            mpv_set_video_fit,
            mpv_snapshot,
            mpv_export_clip,
            mpv_cancel_clip,
            open_file_location,
            vault_open_folder,
            fs_hud_set_visible,
            pip_hud_set_visible,
            pip_start_drag,
            pip_start_resize,
            pip_cursor_inside,
            torrent_start_stream,
            torrent_stop_stream,
            torrent_stream_stats,
            vault_list_downloads,
            vault_get_completed,
            vault_start_download,
            vault_pause_download,
            vault_resume_download,
            vault_resume_all_downloads,
            vault_cancel_download,
            vault_promote_stream_download,
            vault_delete_download,
            vault_delete_series_downloads,
            store_get_all,
            store_set,
            store_remove,
            oauth_loopback_flow,
            oauth_cancel_flow,
            open_external_url,
            window_set_fullscreen,
            window_is_fullscreen,
            app_exit,
            get_app_version,
            check_app_update,
            check_rotator_update,
            install_app_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Nanami Anime Desktop");
}
