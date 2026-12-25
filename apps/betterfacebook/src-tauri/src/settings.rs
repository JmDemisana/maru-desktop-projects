use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const DEFAULT_FB_ORIGIN: &str = "https://www.facebook.com";
#[cfg(target_os = "windows")]
const E2EE_CLEAN_MARKER: &str = ".bf-e2ee-v3-clean";
#[cfg(target_os = "windows")]
const LEGACY_E2EE_CLEAN_MARKER: &str = ".bf-e2ee-v2-clean";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountProfile {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BetterFacebookSettings {
    // Multi-Account Isolated Sessions
    pub active_account_id: String,
    pub accounts: Vec<AccountProfile>,
    pub preferred_fb_origin: String,

    // Feed Layout & Cleanliness
    pub feed_columns: u8,
    pub block_ads: bool,
    pub hide_suggested: bool,
    pub hide_reels: bool,
    pub hide_stories: bool,
    pub hide_friend_request_notifs: bool,

    // Playback & System Behavior
    pub block_autoplay: bool,
    pub close_to_tray: bool,
    pub sidebar_collapsed: bool,
}

/// Minimal settings projection exposed to the remote `fb` WebView so third-party/page scripts
/// never see other account slot IDs or real names.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FbSettingsView {
    pub active_account_name: String,
    pub preferred_fb_origin: String,
    pub feed_columns: u8,
    pub block_ads: bool,
    pub hide_suggested: bool,
    pub hide_reels: bool,
    pub hide_stories: bool,
    pub hide_friend_request_notifs: bool,
    pub block_autoplay: bool,
    pub sidebar_collapsed: bool,
}

impl From<&BetterFacebookSettings> for FbSettingsView {
    fn from(s: &BetterFacebookSettings) -> Self {
        let active_name = s
            .accounts
            .iter()
            .find(|a| a.id == s.active_account_id)
            .or_else(|| s.accounts.first())
            .map(|a| a.name.clone())
            .unwrap_or_else(|| "Personal".to_string());
        Self {
            active_account_name: active_name,
            preferred_fb_origin: s.preferred_fb_origin.clone(),
            feed_columns: s.feed_columns,
            block_ads: s.block_ads,
            hide_suggested: s.hide_suggested,
            hide_reels: s.hide_reels,
            hide_stories: s.hide_stories,
            hide_friend_request_notifs: s.hide_friend_request_notifs,
            block_autoplay: s.block_autoplay,
            sidebar_collapsed: s.sidebar_collapsed,
        }
    }
}

impl Default for BetterFacebookSettings {
    fn default() -> Self {
        Self {
            active_account_id: "account-1".to_string(),
            accounts: vec![AccountProfile {
                id: "account-1".to_string(),
                name: "Account 1".to_string(),
            }],
            preferred_fb_origin: DEFAULT_FB_ORIGIN.to_string(),
            feed_columns: 1,
            block_ads: true,
            hide_suggested: true,
            hide_reels: true,
            hide_stories: false,
            hide_friend_request_notifs: true,
            block_autoplay: true,
            close_to_tray: true,
            sidebar_collapsed: false,
        }
    }
}

pub fn normalize_fb_origin(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/').to_ascii_lowercase();
    if trimmed == "https://web.facebook.com" || trimmed == "web.facebook.com" {
        "https://web.facebook.com".to_string()
    } else {
        DEFAULT_FB_ORIGIN.to_string()
    }
}

#[cfg(target_os = "windows")]
pub fn config_dir_early() -> PathBuf {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        PathBuf::from(appdata).join("com.maru.betterfacebook")
    } else if let Some(home) = std::env::var_os("USERPROFILE") {
        PathBuf::from(home)
            .join("AppData")
            .join("Roaming")
            .join("com.maru.betterfacebook")
    } else {
        PathBuf::from(".betterfacebook")
    }
}

#[cfg(not(target_os = "windows"))]
pub fn config_dir_early() -> PathBuf {
    std::env::temp_dir().join("com.maru.betterfacebook")
}

#[cfg(target_os = "windows")]
pub fn local_data_dir_early() -> PathBuf {
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        PathBuf::from(local).join("com.maru.betterfacebook")
    } else {
        config_dir_early().join("local")
    }
}

#[cfg(not(target_os = "windows"))]
pub fn local_data_dir_early() -> PathBuf {
    config_dir_early().join("local")
}

pub fn profile_webview_dir(account_id: &str) -> PathBuf {
    let base = local_data_dir_early();
    let safe_id: String = account_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if safe_id.is_empty() || safe_id == "account-1" {
        // Preserves existing default session at %LOCALAPPDATA%\com.maru.betterfacebook\EBWebView
        base
    } else {
        base.join("profiles").join(safe_id)
    }
}

#[cfg(target_os = "windows")]
pub fn eb_webview_dir(account_id: &str) -> PathBuf {
    profile_webview_dir(account_id).join("EBWebView")
}

fn is_valid_account_id(id: &str) -> bool {
    id.strip_prefix("account-")
        .is_some_and(|number| !number.is_empty() && number.bytes().all(|c| c.is_ascii_digit()))
}

fn remove_dir_all_retry(path: &Path) -> Result<(), String> {
    for attempt in 0..15 {
        match fs::remove_dir_all(path) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
            Err(e)
                if attempt < 14
                    && (e.kind() == ErrorKind::PermissionDenied
                        || matches!(e.raw_os_error(), Some(32) | Some(5))) =>
            {
                std::thread::sleep(Duration::from_millis(160));
            }
            Err(e) => return Err(format!("Could not remove {}: {e}", path.display())),
        }
    }
    Ok(())
}

fn remove_dir_best_effort(path: &Path) -> Result<(), String> {
    if remove_dir_all_retry(path).is_ok() {
        return Ok(());
    }
    let Ok(entries) = fs::read_dir(path) else {
        return if path.exists() {
            Err(format!("Could not read {}", path.display()))
        } else {
            Ok(())
        };
    };
    let mut last_err: Option<String> = None;
    for entry in entries.flatten() {
        let child = entry.path();
        let res = if child.is_dir() {
            remove_dir_best_effort(&child)
        } else {
            fs::remove_file(&child)
                .map_err(|e| format!("Could not remove {}: {e}", child.display()))
        };
        if let Err(err) = res {
            last_err = Some(err);
        }
    }
    let _ = fs::remove_dir(path);
    match last_err {
        Some(err) => Err(err),
        None => Ok(()),
    }
}

pub fn wipe_profile(id: &str) -> Result<(), String> {
    if !is_valid_account_id(id) {
        return Err("Invalid account profile ID".to_string());
    }
    #[cfg(target_os = "windows")]
    let dir = if id == "account-1" {
        eb_webview_dir(id)
    } else {
        profile_webview_dir(id)
    };
    #[cfg(not(target_os = "windows"))]
    let dir = profile_webview_dir(id);
    remove_dir_all_retry(&dir).map_err(|e| format!("Could not clear the account session: {e}"))
}

#[cfg(target_os = "windows")]
pub fn purge_poison_caches_on_startup(account_id: &str) {
    if !is_valid_account_id(account_id) {
        return;
    }
    let default_dir = eb_webview_dir(account_id).join("Default");
    // Only remove Service Worker registration/script caches & Shared Dictionary before WebView2 boots.
    // NEVER delete `Service Worker/CacheStorage` (Messenger stores `media_storage_v2_*` there via
    // `window.caches`, tracked by `WebStorage/QuotaManager`), `IndexedDB`, `Local Storage`,
    // `Session Storage`, `File System`, `WebStorage`, or Cookies.
    for rel in [
        "Service Worker\\Database",
        "Service Worker\\ScriptCache",
        "Shared Dictionary",
    ] {
        let target = default_dir.join(rel);
        if target.exists() {
            let _ = if rel == "Service Worker\\Database" {
                remove_dir_all_retry(&target)
            } else {
                remove_dir_best_effort(&target)
            };
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn purge_poison_caches_on_startup(_account_id: &str) {}

#[cfg(target_os = "windows")]
pub fn purge_messenger_worker_caches(account_id: &str) -> Result<(), String> {
    if !is_valid_account_id(account_id) {
        return Err("Invalid account profile ID".to_string());
    }
    let default_dir = eb_webview_dir(account_id).join("Default");
    // Lightweight Messenger transition hygiene: ONLY clears Service Worker registrations/scripts
    // and Shared Dictionary while keeping HTTP Cache, compiled WASM/JS Code Cache, AND
    // `Service Worker/CacheStorage` (`media_storage_v2_*`) intact so Messenger boots fast and
    // stays in sync with Chromium's QuotaManager.
    for rel in [
        "Service Worker\\Database",
        "Service Worker\\ScriptCache",
        "Shared Dictionary",
    ] {
        let target = default_dir.join(rel);
        if target.exists() {
            let res = if rel == "Service Worker\\Database" {
                remove_dir_all_retry(&target)
            } else {
                remove_dir_best_effort(&target)
            };
            if let Err(err) = res {
                eprintln!("Non-fatal cache cleanup warning for {rel}: {err}");
            }
        }
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn purge_messenger_worker_caches(_account_id: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn repair_e2ee_storage(account_id: &str) -> Result<(), String> {
    if !is_valid_account_id(account_id) {
        return Err("Invalid account profile ID".to_string());
    }
    let eb = eb_webview_dir(account_id);
    let default_dir = eb.join("Default");
    // Soft repair only. Never touch IndexedDB, Local/Session Storage, OPFS (`File System`),
    // WebStorage, or `Service Worker/CacheStorage` (`media_storage_v2_*`): Messenger keeps its
    // E2EE device key, Secure Storage recovery state, and Cache API media store there.
    // Everything cleared below is a pure rebuildable cache.
    let mut critical_err: Option<String> = None;
    for rel in [
        "Service Worker\\Database",
        "Service Worker\\ScriptCache",
        "Shared Dictionary",
        "Code Cache",
        "Cache",
        "blob_storage",
    ] {
        let target = default_dir.join(rel);
        if !target.exists() {
            continue;
        }
        let res = if rel == "Service Worker\\Database" {
            remove_dir_all_retry(&target)
        } else {
            remove_dir_best_effort(&target)
        };
        if let Err(err) = res {
            eprintln!("Cache cleanup warning for {rel}: {err}");
            if matches!(
                rel,
                "Service Worker\\Database" | "Service Worker\\ScriptCache" | "Shared Dictionary"
            ) && critical_err.is_none()
            {
                critical_err = Some(err);
            }
        }
    }
    if let Some(err) = critical_err {
        return Err(err);
    }
    let _ = fs::remove_file(eb.join(LEGACY_E2EE_CLEAN_MARKER));
    fs::create_dir_all(&eb).map_err(|e| format!("Could not create WebView directory: {e}"))?;
    fs::write(eb.join(E2EE_CLEAN_MARKER), b"ok")
        .map_err(|e| format!("Could not write E2EE marker: {e}"))?;
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn repair_e2ee_storage(_account_id: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn ensure_e2ee_migrated(account_id: &str) {
    if !is_valid_account_id(account_id) {
        return;
    }
    let eb = eb_webview_dir(account_id);
    let marker = eb.join(E2EE_CLEAN_MARKER);
    if marker.exists() {
        return;
    }
    // Never wipe an existing profile on a marker bump. Older builds did that and silently
    // destroyed Messenger's Secure Storage device key, which is exactly why the PIN kept
    // "disappearing". Only stamp the marker; existing storage is always preserved.
    let _ = fs::create_dir_all(&eb);
    let _ = fs::write(&marker, b"ok");
    let _ = fs::remove_file(eb.join(LEGACY_E2EE_CLEAN_MARKER));
}

#[cfg(target_os = "windows")]
pub fn ensure_all_e2ee_migrated(settings: &BetterFacebookSettings) {
    ensure_e2ee_migrated("account-1");
    ensure_e2ee_migrated(&settings.active_account_id);
    for account in &settings.accounts {
        ensure_e2ee_migrated(&account.id);
    }
}

#[cfg(not(target_os = "windows"))]
pub fn ensure_all_e2ee_migrated(_settings: &BetterFacebookSettings) {}

pub fn settings_file_path() -> PathBuf {
    let dir = config_dir_early();
    let _ = fs::create_dir_all(&dir);
    dir.join("settings.json")
}

fn read_settings_with_retry(path: &Path) -> Result<String, std::io::Error> {
    for attempt in 0..6 {
        match fs::read_to_string(path) {
            Ok(raw) => return Ok(raw),
            Err(e) if e.kind() == ErrorKind::NotFound => return Err(e),
            Err(e)
                if attempt < 5
                    && (e.kind() == ErrorKind::PermissionDenied
                        || matches!(e.raw_os_error(), Some(32) | Some(5))) =>
            {
                std::thread::sleep(Duration::from_millis(45));
            }
            Err(e) => return Err(e),
        }
    }
    fs::read_to_string(path)
}

pub fn load_early() -> BetterFacebookSettings {
    let path = settings_file_path();
    let raw = match read_settings_with_retry(&path) {
        Ok(raw) => raw,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            let fresh = BetterFacebookSettings::default();
            #[cfg(target_os = "windows")]
            let fresh = BetterFacebookSettings {
                preferred_fb_origin: detect_existing_origin(&fresh.active_account_id),
                ..fresh
            };
            let _ = save_early(&fresh);
            return fresh;
        }
        Err(err) => {
            // Never overwrite an existing settings.json on transient lock/permission errors.
            eprintln!("Could not read settings.json ({err}); using in-memory defaults without overwriting.");
            let fallback = BetterFacebookSettings::default();
            #[cfg(target_os = "windows")]
            let fallback = BetterFacebookSettings {
                preferred_fb_origin: detect_existing_origin(&fallback.active_account_id),
                ..fallback
            };
            return fallback;
        }
    };

    let mut cfg: BetterFacebookSettings = match serde_json::from_str(&raw) {
        Ok(parsed) => parsed,
        Err(err) => {
            eprintln!("settings.json was malformed ({err}); backing up and using safe defaults.");
            if !raw.trim().is_empty() {
                let backup = path.with_extension("json.corrupt");
                let _ = fs::copy(&path, &backup);
            }
            let fallback = BetterFacebookSettings::default();
            #[cfg(target_os = "windows")]
            let fallback = BetterFacebookSettings {
                preferred_fb_origin: detect_existing_origin(&fallback.active_account_id),
                ..fallback
            };
            fallback
        }
    };

    let mut seen = HashSet::new();
    cfg.accounts
        .retain(|account| is_valid_account_id(&account.id) && seen.insert(account.id.clone()));
    if cfg.accounts.is_empty() {
        cfg.accounts.push(AccountProfile {
            id: "account-1".to_string(),
            name: "Account 1".to_string(),
        });
    }
    if !cfg.accounts.iter().any(|a| a.id == cfg.active_account_id) {
        cfg.active_account_id = cfg.accounts[0].id.clone();
    }
    cfg.preferred_fb_origin = normalize_fb_origin(&cfg.preferred_fb_origin);
    cfg.feed_columns = cfg.feed_columns.clamp(1, 3);
    cfg
}

#[cfg(target_os = "windows")]
fn dir_latest_mtime(dir: &Path) -> Option<SystemTime> {
    let mut best = fs::metadata(dir).ok()?.modified().ok();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(modified) = entry.metadata().and_then(|m| m.modified()) {
                best = Some(best.map_or(modified, |prev| prev.max(modified)));
            }
        }
    }
    best
}

#[cfg(target_os = "windows")]
fn detect_existing_origin(account_id: &str) -> String {
    let indexed = eb_webview_dir(account_id).join("Default").join("IndexedDB");
    let web_dir = indexed.join("https_web.facebook.com_0.indexeddb.leveldb");
    let www_dir = indexed.join("https_www.facebook.com_0.indexeddb.leveldb");
    let has_web = web_dir.exists();
    let has_www = www_dir.exists();
    if has_web && !has_www {
        return "https://web.facebook.com".to_string();
    }
    if has_web && has_www {
        if let (Some(web_t), Some(www_t)) = (dir_latest_mtime(&web_dir), dir_latest_mtime(&www_dir))
        {
            if web_t >= www_t {
                return "https://web.facebook.com".to_string();
            }
        }
    }
    DEFAULT_FB_ORIGIN.to_string()
}

pub fn save_early(settings: &BetterFacebookSettings) -> Result<(), String> {
    let path = settings_file_path();
    let temp = path.with_extension(format!("{}.tmp", std::process::id()));
    let raw = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    if let Err(error) = fs::write(&temp, raw) {
        let _ = fs::remove_file(&temp);
        return Err(error.to_string());
    }
    for attempt in 0..5 {
        match fs::rename(&temp, &path) {
            Ok(()) => return Ok(()),
            Err(error)
                if attempt < 4
                    && (error.kind() == ErrorKind::PermissionDenied
                        || matches!(error.raw_os_error(), Some(32) | Some(5))) =>
            {
                std::thread::sleep(Duration::from_millis(30));
            }
            Err(error) => {
                let _ = fs::remove_file(&temp);
                return Err(error.to_string());
            }
        }
    }
    Ok(())
}
