use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct KnownDevice {
    pub display_name: String,
    pub raw_hostname: String,
    pub model: String,
    pub category: String,
    pub last_ip: String,
    pub last_ssid: String,
    pub last_seen: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default = "default_router_url")]
    pub router_url: String,
    #[serde(default = "default_username")]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub remember_credentials: bool,
    #[serde(default)]
    pub device_names: HashMap<String, String>,
    #[serde(default)]
    pub known_devices: HashMap<String, KnownDevice>,
}

fn default_router_url() -> String {
    "http://192.168.8.1".to_string()
}

fn default_username() -> String {
    "admin".to_string()
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            router_url: default_router_url(),
            username: default_username(),
            password: String::new(),
            remember_credentials: false,
            device_names: HashMap::new(),
            known_devices: HashMap::new(),
        }
    }
}

pub fn config_path() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(base)
        .join("DitoWirelessManagement")
        .join("config.json")
}

fn normalize_mac_key(raw: &str) -> String {
    raw.trim().replace('-', ":").to_uppercase()
}

fn normalize_config(mut cfg: AppConfig) -> AppConfig {
    let mut norm_names = HashMap::new();
    for (k, v) in cfg.device_names {
        let key = normalize_mac_key(&k);
        let val = v.trim().to_string();
        if !key.is_empty() && !val.is_empty() {
            norm_names.insert(key, val);
        }
    }
    cfg.device_names = norm_names;

    let mut norm_known = HashMap::new();
    for (k, v) in cfg.known_devices {
        let key = normalize_mac_key(&k);
        if !key.is_empty() {
            norm_known.insert(key, v);
        }
    }
    cfg.known_devices = norm_known;
    cfg
}

pub fn load_config() -> AppConfig {
    let path = config_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(cfg) = serde_json::from_str::<AppConfig>(&raw) {
            return normalize_config(cfg);
        }
    }
    AppConfig::default()
}

pub fn save_config(cfg: &AppConfig) -> Result<(), String> {
    let path = config_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut to_write = normalize_config(cfg.clone());
    if !to_write.remember_credentials {
        to_write.password.clear();
    }
    let json = serde_json::to_string_pretty(&to_write).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}
