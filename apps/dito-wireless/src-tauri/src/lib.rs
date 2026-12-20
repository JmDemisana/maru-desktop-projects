mod config;
mod discovery;
mod dito;

use config::{load_config, save_config, AppConfig};
use discovery::{discover_lan_names, infer_from_hostname_and_mac, DiscoveredDeviceInfo};
use dito::{normalize_mac, DitoClient, DitoRouterState};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::UdpSocket;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::Mutex;

struct AppState {
    dito: Mutex<DitoClient>,
    cfg: Mutex<AppConfig>,
    lan_cache: Mutex<HashMap<String, DiscoveredDeviceInfo>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BootstrapInfo {
    config: AppConfig,
    local_ip: String,
    local_pc_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ResolvedDevice {
    mac: String,
    display_name: String,
    custom_name: String,
    raw_hostname: String,
    model: String,
    category: String,
    ip: String,
    ssid: String,
    conn_type: String,
    uptime: u64,
    online: bool,
    is_self: bool,
    wifi_blocked: bool,
    internet_blocked: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DashboardPayload {
    router: DitoRouterState,
    devices: Vec<ResolvedDevice>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WifiBlockChange {
    mac: String,
    block: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InternetBlockChange {
    mac: String,
    hostname: String,
    block: bool,
}

fn detect_local_ip() -> String {
    let sock = match UdpSocket::bind("0.0.0.0:0") {
        Ok(s) => s,
        Err(_) => return String::new(),
    };
    if sock.connect("192.168.8.1:80").is_ok() || sock.connect("8.8.8.8:80").is_ok() {
        if let Ok(addr) = sock.local_addr() {
            return addr.ip().to_string();
        }
    }
    String::new()
}

fn detect_pc_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "This PC".to_string())
}

/// Canonical Linklemo camera numbering matching our Python PC Hub:
/// C8:47:8C:A4:05:12 (.150) -> Camera 1, C8:47:8C:A9:75:3E (.178) -> Camera 2.
fn camera_slot_name(mac: &str, camera_order: &[String]) -> String {
    match mac {
        "C8:47:8C:A4:05:12" => "Camera 1".to_string(),
        "C8:47:8C:A9:75:3E" => "Camera 2".to_string(),
        _ => {
            let idx = camera_order
                .iter()
                .position(|m| m == mac)
                .map(|p| p + 1)
                .unwrap_or(1);
            format!("Camera {idx}")
        }
    }
}

async fn build_dashboard(
    state: &AppState,
    router: DitoRouterState,
    run_discovery: bool,
) -> DashboardPayload {
    let local_ip = detect_local_ip();
    let cfg = state.cfg.lock().await.clone();

    if run_discovery {
        let ips: Vec<String> = router.hosts.iter().map(|h| h.ip.clone()).collect();
        let fresh = discover_lan_names(&ips, &local_ip).await;
        let mut cache = state.lan_cache.lock().await;
        for (k, v) in fresh {
            cache.insert(k, v);
        }
    }
    let lan_map = state.lan_cache.lock().await.clone();

    let wifi_set: std::collections::HashSet<String> = router
        .wifi_blacklist
        .iter()
        .map(|m| m.to_uppercase())
        .collect();
    let mut net_map: HashMap<String, String> = HashMap::new();
    for e in &router.internet_blacklist {
        if e.enabled {
            net_map.insert(e.mac.to_uppercase(), e.hostname.clone());
        }
    }

    // Collect every MAC across online hosts + both blacklists
    let mut by_mac: HashMap<String, ResolvedDevice> = HashMap::new();
    let mut camera_macs: Vec<String> = Vec::new();

    for h in &router.hosts {
        let mac = h.mac.to_uppercase();
        let lan = lan_map.get(&h.ip);
        let (inferred_name, inferred_model, inferred_cat) = infer_from_hostname_and_mac(&h.hostname, &mac);

        let category = lan
            .map(|l| l.category.clone())
            .filter(|c| c != "device" || inferred_cat == "device")
            .unwrap_or(inferred_cat);

        if category == "camera" && !camera_macs.contains(&mac) {
            camera_macs.push(mac.clone());
        }

        let custom = cfg.device_names.get(&mac).cloned().unwrap_or_default();
        let model = lan
            .map(|l| l.model.clone())
            .filter(|m| !m.is_empty())
            .or(inferred_model)
            .unwrap_or_default();

        let auto_name = lan
            .map(|l| l.friendly_name.clone())
            .filter(|n| !n.is_empty())
            .or(inferred_name)
            .unwrap_or_default();

        by_mac.insert(
            mac.clone(),
            ResolvedDevice {
                mac: mac.clone(),
                display_name: if !custom.is_empty() { custom.clone() } else { auto_name },
                custom_name: custom,
                raw_hostname: h.hostname.clone(),
                model,
                category,
                ip: h.ip.clone(),
                ssid: h.ssid.clone(),
                conn_type: h.conn_type.clone(),
                uptime: h.uptime,
                online: true,
                is_self: !local_ip.is_empty() && h.ip == local_ip,
                wifi_blocked: router.wifi_mode == "deny" && wifi_set.contains(&mac),
                internet_blocked: router.internet_mode == "blacklist" && net_map.contains_key(&mac),
            },
        );
    }

    // Include offline MACs currently in either blacklist
    let mut all_blocked_macs: Vec<String> = wifi_set.iter().cloned().collect();
    for m in net_map.keys() {
        if !all_blocked_macs.contains(m) {
            all_blocked_macs.push(m.clone());
        }
    }
    all_blocked_macs.sort();

    for mac in all_blocked_macs {
        if by_mac.contains_key(&mac) {
            continue;
        }
        let raw_host = net_map.get(&mac).cloned().unwrap_or_default();
        let (inferred_name, inferred_model, category) = infer_from_hostname_and_mac(&raw_host, &mac);
        if category == "camera" && !camera_macs.contains(&mac) {
            camera_macs.push(mac.clone());
        }
        let custom = cfg.device_names.get(&mac).cloned().unwrap_or_default();
        by_mac.insert(
            mac.clone(),
            ResolvedDevice {
                mac: mac.clone(),
                display_name: if !custom.is_empty() {
                    custom.clone()
                } else {
                    inferred_name.unwrap_or_default()
                },
                custom_name: custom,
                raw_hostname: raw_host,
                model: inferred_model.unwrap_or_default(),
                category,
                ip: String::new(),
                ssid: String::new(),
                conn_type: "wifi".to_string(),
                uptime: 0,
                online: false,
                is_self: false,
                wifi_blocked: router.wifi_mode == "deny" && wifi_set.contains(&mac),
                internet_blocked: router.internet_mode == "blacklist" && net_map.contains_key(&mac),
            },
        );
    }

    camera_macs.sort();

    // Assign friendly pre-names for cameras (Camera 1, Camera 2) and any still-undetected devices
    let mut devices: Vec<ResolvedDevice> = by_mac.into_values().collect();
    devices.sort_by(|a, b| {
        b.online
            .cmp(&a.online)
            .then_with(|| (b.category == "camera").cmp(&(a.category == "camera")))
            .then_with(|| b.is_self.cmp(&a.is_self))
            .then_with(|| a.ip.cmp(&b.ip))
            .then_with(|| a.mac.cmp(&b.mac))
    });

    let mut unknown_online_idx = 0usize;
    let mut unknown_blocked_idx = 0usize;
    for d in &mut devices {
        if d.display_name.is_empty() {
            if d.category == "camera" {
                d.display_name = camera_slot_name(&d.mac, &camera_macs);
            } else if d.online {
                unknown_online_idx += 1;
                d.display_name = format!("Unknown Device {unknown_online_idx}");
            } else {
                unknown_blocked_idx += 1;
                d.display_name = format!("Blocked Device {unknown_blocked_idx}");
            }
        }
    }

    DashboardPayload { router, devices }
}

#[tauri::command]
async fn get_bootstrap(state: State<'_, AppState>) -> Result<BootstrapInfo, String> {
    let cfg = state.cfg.lock().await.clone();
    Ok(BootstrapInfo {
        config: cfg,
        local_ip: detect_local_ip(),
        local_pc_name: detect_pc_name(),
    })
}

#[tauri::command]
async fn dito_connect(
    state: State<'_, AppState>,
    router_url: String,
    username: String,
    password: String,
    remember: bool,
) -> Result<DashboardPayload, String> {
    let url = if router_url.trim().is_empty() {
        "http://192.168.8.1".to_string()
    } else {
        router_url.trim().trim_end_matches('/').to_string()
    };

    let router = {
        let mut client = state.dito.lock().await;
        client.login(&url, &username, &password).await?;
        client.get_state().await?
    };

    {
        let mut cfg = state.cfg.lock().await;
        cfg.router_url = url;
        cfg.username = username.trim().to_string();
        cfg.password = if remember { password.trim().to_string() } else { String::new() };
        cfg.remember_credentials = remember;
        let _ = save_config(&cfg);
    }

    Ok(build_dashboard(&state, router, true).await)
}

#[tauri::command]
async fn dito_refresh(
    state: State<'_, AppState>,
    rescan_names: Option<bool>,
) -> Result<DashboardPayload, String> {
    let router = {
        let mut client = state.dito.lock().await;
        client.get_state().await?
    };
    Ok(build_dashboard(&state, router, rescan_names.unwrap_or(false)).await)
}

#[tauri::command]
async fn dito_set_wifi_blocks(
    state: State<'_, AppState>,
    changes: Vec<WifiBlockChange>,
) -> Result<DashboardPayload, String> {
    let pairs: Vec<(String, bool)> = changes.into_iter().map(|c| (c.mac, c.block)).collect();
    let router = {
        let mut client = state.dito.lock().await;
        client.set_wifi_blocks(&pairs).await?
    };
    Ok(build_dashboard(&state, router, false).await)
}

#[tauri::command]
async fn dito_set_internet_blocks(
    state: State<'_, AppState>,
    changes: Vec<InternetBlockChange>,
) -> Result<DashboardPayload, String> {
    let tuples: Vec<(String, String, bool)> = changes
        .into_iter()
        .map(|c| (c.mac, c.hostname, c.block))
        .collect();
    let router = {
        let mut client = state.dito.lock().await;
        client.set_internet_blocks(&tuples).await?
    };
    Ok(build_dashboard(&state, router, false).await)
}

#[tauri::command]
async fn dito_reboot(state: State<'_, AppState>) -> Result<(), String> {
    let mut client = state.dito.lock().await;
    client.reboot_router().await
}

#[tauri::command]
async fn set_device_nickname(
    state: State<'_, AppState>,
    mac: String,
    nickname: String,
) -> Result<DashboardPayload, String> {
    let norm = normalize_mac(&mac)?;
    {
        let mut cfg = state.cfg.lock().await;
        let trimmed = nickname.trim().to_string();
        if trimmed.is_empty() {
            cfg.device_names.remove(&norm);
        } else {
            cfg.device_names.insert(norm, trimmed);
        }
        save_config(&cfg)?;
    }
    let router = {
        let mut client = state.dito.lock().await;
        client.get_state().await?
    };
    Ok(build_dashboard(&state, router, false).await)
}

#[tauri::command]
async fn open_dito_admin(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("dito-admin") {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }
    let router_url = state.cfg.lock().await.router_url.clone();
    let full = format!("{}/common/home.html", router_url.trim_end_matches('/'));
    let parsed: tauri::Url = full.parse().map_err(|e| format!("Invalid router URL: {e}"))?;
    WebviewWindowBuilder::new(&app, "dito-admin", WebviewUrl::External(parsed))
        .title("DITO Router Admin")
        .inner_size(1120.0, 760.0)
        .min_inner_size(820.0, 560.0)
        .build()
        .map_err(|e| format!("Failed to open DITO Admin window: {e}"))?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_cfg = load_config();
    let initial_url = initial_cfg.router_url.clone();

    tauri::Builder::default()
        .manage(AppState {
            dito: Mutex::new(DitoClient::new(initial_url)),
            cfg: Mutex::new(initial_cfg),
            lan_cache: Mutex::new(HashMap::new()),
        })
        .setup(|app| {
            let show_item = MenuItem::with_id(app, "show", "Open Dito Wireless Management", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("Dito Wireless Management")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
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
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            dito_connect,
            dito_refresh,
            dito_set_wifi_blocks,
            dito_set_internet_blocks,
            dito_reboot,
            set_device_nickname,
            open_dito_admin,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Dito Wireless Management");
}
