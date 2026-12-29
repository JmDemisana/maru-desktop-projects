mod config;
mod discovery;
mod dito;

use config::{load_config, save_config, AppConfig, KnownDevice};
use discovery::{
    discover_lan_names, infer_from_hostname_and_mac, ipv4_sort_key, is_placeholder_name,
    DiscoveredDeviceInfo,
};
use dito::{
    active_wifi_blacklist, extract_router_host, normalize_mac, normalize_router_url, DitoClient,
    DitoRouterState,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::net::UdpSocket;
use std::time::{SystemTime, UNIX_EPOCH};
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
    #[serde(skip_serializing_if = "Option::is_none")]
    sessions_reset: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    notice: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WifiBlockChange {
    mac: String,
    block: bool,
    #[serde(default)]
    label: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InternetBlockChange {
    mac: String,
    hostname: String,
    block: bool,
    #[serde(default)]
    save_label: Option<bool>,
}

fn now_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn detect_local_ip(router_url: &str) -> String {
    let sock = match UdpSocket::bind("0.0.0.0:0") {
        Ok(s) => s,
        Err(_) => return String::new(),
    };
    let host = extract_router_host(router_url);
    let target = format!("{host}:80");
    if sock.connect(&target).is_ok()
        || sock.connect("192.168.8.1:80").is_ok()
        || sock.connect("8.8.8.8:80").is_ok()
    {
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

fn pick_richer_category(primary: &str, secondary: &str, fallback: &str) -> String {
    for c in [primary, secondary, fallback] {
        if !c.is_empty() && c != "device" {
            return c.to_string();
        }
    }
    "device".to_string()
}

async fn build_dashboard(
    state: &AppState,
    router: DitoRouterState,
    run_discovery: bool,
    sessions_reset: Option<bool>,
    notice: Option<String>,
) -> DashboardPayload {
    let local_ip = detect_local_ip(&router.router_url);
    let mut cfg = state.cfg.lock().await.clone();

    if run_discovery {
        let ips: Vec<String> = router.hosts.iter().map(|h| h.ip.clone()).collect();
        let fresh = discover_lan_names(&ips, &local_ip).await;
        let mut cache = state.lan_cache.lock().await;
        for (k, v) in fresh {
            cache.insert(k, v);
        }
    }
    let lan_map = state.lan_cache.lock().await.clone();

    // Active blacklists strictly respect their router mode flags so disabled/stale entries
    // never appear as blocked or ghost devices.
    let wifi_set: HashSet<String> = active_wifi_blacklist(&router).into_iter().collect();
    let mut net_map: HashMap<String, String> = HashMap::new();
    if router.internet_mode == "blacklist" {
        for e in &router.internet_blacklist {
            if e.enabled {
                net_map.insert(e.mac.to_uppercase(), e.hostname.clone());
            }
        }
    }

    let mut by_mac: HashMap<String, ResolvedDevice> = HashMap::new();
    let mut camera_macs: Vec<String> = Vec::new();
    let mut known_changed = false;
    let seen_now = now_epoch();

    for h in &router.hosts {
        let mac = h.mac.to_uppercase();
        let lan = lan_map.get(&h.ip);
        let prev_known = cfg.known_devices.get(&mac).cloned();
        let (inferred_name, inferred_model, inferred_cat) = infer_from_hostname_and_mac(&h.hostname, &mac);

        let category = pick_richer_category(
            lan.map(|l| l.category.as_str()).unwrap_or(""),
            &inferred_cat,
            prev_known.as_ref().map(|k| k.category.as_str()).unwrap_or(""),
        );

        if category == "camera" && !camera_macs.contains(&mac) {
            camera_macs.push(mac.clone());
        }

        let custom = cfg.device_names.get(&mac).cloned().unwrap_or_default();
        let model = lan
            .map(|l| l.model.clone())
            .filter(|m| !m.is_empty())
            .or(inferred_model)
            .or_else(|| prev_known.as_ref().map(|k| k.model.clone()).filter(|m| !m.is_empty()))
            .unwrap_or_default();

        let auto_name = lan
            .map(|l| l.friendly_name.clone())
            .filter(|n| !is_placeholder_name(n, &mac))
            .or_else(|| inferred_name.filter(|n| !is_placeholder_name(n, &mac)))
            .or_else(|| {
                prev_known
                    .as_ref()
                    .map(|k| k.display_name.clone())
                    .filter(|n| !is_placeholder_name(n, &mac))
            })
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
                wifi_blocked: wifi_set.contains(&mac),
                internet_blocked: net_map.contains_key(&mac),
            },
        );
    }

    // Include offline MACs currently in either active blacklist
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
        let prev_known = cfg.known_devices.get(&mac).cloned();
        let net_host = net_map.get(&mac).cloned().unwrap_or_default();
        let effective_raw = if !is_placeholder_name(&net_host, &mac) {
            net_host.clone()
        } else {
            prev_known
                .as_ref()
                .map(|k| k.raw_hostname.clone())
                .unwrap_or_else(|| net_host.clone())
        };

        let (inferred_name, inferred_model, inferred_cat) =
            infer_from_hostname_and_mac(&effective_raw, &mac);
        let category = pick_richer_category(
            prev_known.as_ref().map(|k| k.category.as_str()).unwrap_or(""),
            &inferred_cat,
            "device",
        );
        if category == "camera" && !camera_macs.contains(&mac) {
            camera_macs.push(mac.clone());
        }

        let custom = cfg.device_names.get(&mac).cloned().unwrap_or_default();
        let saved_name = prev_known
            .as_ref()
            .map(|k| k.display_name.clone())
            .filter(|n| !is_placeholder_name(n, &mac));
        let net_fallback = if !is_placeholder_name(&net_host, &mac) {
            Some(net_host)
        } else {
            None
        };
        let display_name = if !custom.is_empty() {
            custom.clone()
        } else {
            saved_name
                .or_else(|| inferred_name.filter(|n| !is_placeholder_name(n, &mac)))
                .or(net_fallback)
                .unwrap_or_default()
        };

        let model = prev_known
            .as_ref()
            .map(|k| k.model.clone())
            .filter(|m| !m.is_empty())
            .or(inferred_model)
            .unwrap_or_default();

        by_mac.insert(
            mac.clone(),
            ResolvedDevice {
                mac: mac.clone(),
                display_name,
                custom_name: custom,
                raw_hostname: effective_raw,
                model,
                category,
                ip: String::new(),
                ssid: prev_known.as_ref().map(|k| k.last_ssid.clone()).unwrap_or_default(),
                conn_type: "wifi".to_string(),
                uptime: 0,
                online: false,
                is_self: false,
                wifi_blocked: wifi_set.contains(&mac),
                internet_blocked: net_map.contains_key(&mac),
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
            .then_with(|| ipv4_sort_key(&a.ip).cmp(&ipv4_sort_key(&b.ip)))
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

        // Persist meaningful identity for online devices (and cameras) so names/icons survive blocking!
        if d.online {
            let best_persist_name = if !d.custom_name.is_empty() {
                d.custom_name.clone()
            } else if !is_placeholder_name(&d.display_name, &d.mac) {
                d.display_name.clone()
            } else {
                cfg.known_devices
                    .get(&d.mac)
                    .map(|k| k.display_name.clone())
                    .unwrap_or_default()
            };
            let best_raw = if !is_placeholder_name(&d.raw_hostname, &d.mac) {
                d.raw_hostname.clone()
            } else {
                cfg.known_devices
                    .get(&d.mac)
                    .map(|k| k.raw_hostname.clone())
                    .unwrap_or_default()
            };

            let prev = cfg.known_devices.get(&d.mac);
            let candidate = KnownDevice {
                display_name: best_persist_name,
                raw_hostname: best_raw,
                model: d.model.clone(),
                category: d.category.clone(),
                last_ip: d.ip.clone(),
                last_ssid: d.ssid.clone(),
                last_seen: prev.map(|p| p.last_seen).unwrap_or(seen_now),
            };
            let meaningful_diff = match prev {
                None => {
                    !candidate.display_name.is_empty()
                        || !candidate.raw_hostname.is_empty()
                        || !candidate.model.is_empty()
                        || candidate.category != "device"
                }
                Some(p) => {
                    p.display_name != candidate.display_name
                        || p.raw_hostname != candidate.raw_hostname
                        || p.model != candidate.model
                        || p.category != candidate.category
                        || p.last_ip != candidate.last_ip
                        || p.last_ssid != candidate.last_ssid
                }
            };
            if meaningful_diff {
                let mut updated = candidate;
                updated.last_seen = seen_now;
                cfg.known_devices.insert(d.mac.clone(), updated);
                known_changed = true;
            }
        }
    }

    if known_changed {
        let mut guard = state.cfg.lock().await;
        for (mac, known) in cfg.known_devices {
            guard.known_devices.insert(mac, known);
        }
        let _ = save_config(&guard);
    }

    DashboardPayload {
        router,
        devices,
        sessions_reset,
        notice,
    }
}

#[tauri::command]
async fn get_bootstrap(state: State<'_, AppState>) -> Result<BootstrapInfo, String> {
    let cfg = state.cfg.lock().await.clone();
    let local_ip = detect_local_ip(&cfg.router_url);
    Ok(BootstrapInfo {
        config: cfg,
        local_ip,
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
    let url = normalize_router_url(&router_url);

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

    Ok(build_dashboard(&state, router, true, None, None).await)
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
    Ok(build_dashboard(&state, router, rescan_names.unwrap_or(false), None, None).await)
}

#[tauri::command]
async fn dito_set_wifi_blocks(
    state: State<'_, AppState>,
    changes: Vec<WifiBlockChange>,
) -> Result<DashboardPayload, String> {
    // Persist any optional manual label (e.g. from "+ Block MAC") so WiFi-blocked MACs keep their name!
    {
        let mut cfg = state.cfg.lock().await;
        let mut changed = false;
        for c in &changes {
            if let Some(lbl) = &c.label {
                let trimmed = lbl.trim();
                if !trimmed.is_empty() {
                    if let Ok(norm) = normalize_mac(&c.mac) {
                        cfg.device_names.insert(norm, trimmed.to_string());
                        changed = true;
                    }
                }
            }
        }
        if changed {
            let _ = save_config(&cfg);
        }
    }

    let pairs: Vec<(String, bool)> = changes.into_iter().map(|c| (c.mac, c.block)).collect();
    let router = {
        let mut client = state.dito.lock().await;
        client.set_wifi_blocks(&pairs).await?
    };
    Ok(build_dashboard(&state, router, false, None, None).await)
}

#[tauri::command]
async fn dito_set_internet_blocks(
    state: State<'_, AppState>,
    changes: Vec<InternetBlockChange>,
) -> Result<DashboardPayload, String> {
    let router_url = state.cfg.lock().await.router_url.clone();
    let local_ip = detect_local_ip(&router_url);

    // Persist optional manual label when adding via "+ Block MAC"
    {
        let mut cfg = state.cfg.lock().await;
        let mut changed = false;
        for c in &changes {
            if c.save_label.unwrap_or(false) {
                let trimmed = c.hostname.trim();
                if !trimmed.is_empty() {
                    if let Ok(norm) = normalize_mac(&c.mac) {
                        if !is_placeholder_name(trimmed, &norm) {
                            cfg.device_names.insert(norm, trimmed.to_string());
                            changed = true;
                        }
                    }
                }
            }
        }
        if changed {
            let _ = save_config(&cfg);
        }
    }

    let tuples: Vec<(String, String, bool)> = changes
        .into_iter()
        .map(|c| (c.mac, c.hostname, c.block))
        .collect();
    let outcome = {
        let mut client = state.dito.lock().await;
        client.set_internet_blocks(&tuples, &local_ip).await?
    };
    Ok(build_dashboard(
        &state,
        outcome.state,
        false,
        Some(outcome.sessions_reset),
        outcome.notice,
    )
    .await)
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
    Ok(build_dashboard(&state, router, false, None, None).await)
}

#[tauri::command]
async fn open_dito_admin(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("dito-admin") {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }
    let router_url = normalize_router_url(&state.cfg.lock().await.router_url);
    let full = format!("{router_url}/common/home.html");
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
