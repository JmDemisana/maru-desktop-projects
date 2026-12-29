use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use hmac::{Hmac, Mac};
use md5::Md5;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

type HmacMd5 = Hmac<Md5>;

const CHARSET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const LOGIN_HMAC_KEY: &[u8] = b"0123456789";
pub const MAX_WIFI_BLACKLIST: usize = 8;
pub const MAX_INTERNET_BLACKLIST: usize = 64;
const SESSION_RESET_PULSE_MS: u64 = 1500;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DitoHost {
    pub hostname: String,
    pub mac: String,
    pub ip: String,
    pub conn_type: String,
    pub ssid: String,
    pub uptime: u64,
    pub online_time: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InternetBlockEntry {
    pub id: usize,
    pub hostname: String,
    pub mac: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DitoRouterState {
    pub connected: bool,
    pub router_url: String,
    pub hosts: Vec<DitoHost>,
    pub wifi_mode: String,
    pub wifi_blacklist: Vec<String>,
    pub wifi_max_slots: usize,
    pub internet_mode: String,
    pub internet_blacklist: Vec<InternetBlockEntry>,
    pub internet_max_slots: usize,
}

#[derive(Debug, Clone)]
pub struct InternetBlockOutcome {
    pub state: DitoRouterState,
    pub sessions_reset: bool,
    pub notice: Option<String>,
}

pub struct DitoClient {
    http: Client,
    pub base_url: String,
    username: String,
    password: String,
    prikey_hex: String,
    ts_hex: String,
    ts_start: u64,
    logged_in: bool,
}

pub fn normalize_router_url(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return "http://192.168.8.1".to_string();
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    }
}

pub fn extract_router_host(url: &str) -> String {
    let normalized = normalize_router_url(url);
    let without_scheme = normalized
        .strip_prefix("http://")
        .or_else(|| normalized.strip_prefix("https://"))
        .unwrap_or(&normalized);
    let host_port = without_scheme.split('/').next().unwrap_or("192.168.8.1");
    host_port.split(':').next().unwrap_or("192.168.8.1").to_string()
}

impl DitoClient {
    pub fn new(base_url: String) -> Self {
        let http = Client::builder()
            .cookie_store(true)
            .timeout(Duration::from_secs(8))
            .build()
            .expect("failed to build reqwest client");
        Self {
            http,
            base_url: normalize_router_url(&base_url),
            username: String::new(),
            password: String::new(),
            prikey_hex: String::new(),
            ts_hex: String::new(),
            ts_start: 0,
            logged_in: false,
        }
    }

    async fn sync_prikey(&mut self) -> Result<(), String> {
        let url = format!("{}/goform/sync", self.base_url);
        let resp = self
            .http
            .post(&url)
            .header("Content-Type", "application/x-mgdata")
            .body("")
            .send()
            .await
            .map_err(|e| format!("Cannot reach DITO router at {}: {e}", self.base_url))?;
        let hdr = resp
            .headers()
            .get("X-MG-Private")
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| "Router did not return X-MG-Private header".to_string())?;
        self.update_prikey(hdr)?;
        Ok(())
    }

    fn update_prikey(&mut self, hdr: &str) -> Result<(), String> {
        let mut parts = hdr.split('x');
        let key = parts.next().unwrap_or("").trim();
        let ts = parts.next().unwrap_or("").trim();
        if key.is_empty() || ts.is_empty() {
            return Err(format!("Malformed X-MG-Private header: {hdr}"));
        }
        self.prikey_hex = key.to_string();
        self.ts_hex = ts.to_string();
        self.ts_start = now_secs();
        Ok(())
    }

    pub async fn login(
        &mut self,
        base_url: &str,
        username: &str,
        password: &str,
    ) -> Result<(), String> {
        let clean_url = normalize_router_url(base_url);
        if clean_url != self.base_url {
            self.http = Client::builder()
                .cookie_store(true)
                .timeout(Duration::from_secs(8))
                .build()
                .map_err(|e| e.to_string())?;
            self.base_url = clean_url;
        }
        self.username = username.trim().to_string();
        self.password = password.trim().to_string();
        self.perform_login().await
    }

    async fn perform_login(&mut self) -> Result<(), String> {
        if self.username.is_empty() || self.password.is_empty() {
            return Err("Enter your DITO router username and password first".to_string());
        }
        self.sync_prikey().await?;
        let payload = json!({
            "username": hmac_md5_hex(LOGIN_HMAC_KEY, self.username.as_bytes()),
            "password": hmac_md5_hex(LOGIN_HMAC_KEY, self.password.as_bytes()),
        });
        let resp = self.call_raw("/goform/login", &payload).await?;
        let ret = resp.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
        if ret == 0 {
            self.logged_in = true;
            Ok(())
        } else {
            self.logged_in = false;
            if let Some(rem) = resp.get("remain_times").and_then(|v| v.as_i64()) {
                Err(format!("Invalid DITO router login ({rem} attempts remaining)"))
            } else {
                Err(format!("DITO router login failed (retcode={ret})"))
            }
        }
    }

    async fn call_raw(&mut self, path: &str, payload: &Value) -> Result<Value, String> {
        let json_str = serde_json::to_string(payload).map_err(|e| e.to_string())?;
        let encoded = mg_encode(&json_str, &self.prikey_hex, &self.ts_hex, self.ts_start)?;
        let url = format!("{}{}", self.base_url, path);
        let resp = self
            .http
            .post(&url)
            .header("Content-Type", "application/x-mgdata")
            .body(encoded)
            .send()
            .await
            .map_err(|e| format!("Router request {path} failed: {e}"))?;

        let status = resp.status();
        let next_hdr = resp
            .headers()
            .get("X-MG-Private")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        let body = resp.text().await.map_err(|e| e.to_string())?;

        if let Some(h) = next_hdr {
            let _ = self.update_prikey(&h);
        }
        if !status.is_success() {
            return Err(format!("Router HTTP {} on {path}", status.as_u16()));
        }
        let trimmed = body.trim();
        if trimmed.is_empty() {
            return Err(format!("Empty response from {path}"));
        }
        if trimmed.starts_with('{') {
            return serde_json::from_str(trimmed).map_err(|e| e.to_string());
        }
        let decoded = mg_decode(trimmed, &self.prikey_hex)?;
        let start = decoded
            .find('{')
            .ok_or_else(|| "Router session expired or returned non-JSON payload".to_string())?;
        serde_json::from_str(&decoded[start..]).map_err(|e| format!("JSON parse error: {e}"))
    }

    async fn call_authed(&mut self, path: &str, payload: &Value) -> Result<Value, String> {
        if !self.logged_in {
            self.perform_login().await?;
        }
        match self.call_raw(path, payload).await {
            Ok(v) if v.get("retcode").and_then(|r| r.as_i64()) == Some(0) => Ok(v),
            _ => {
                self.perform_login().await?;
                self.call_raw(path, payload).await
            }
        }
    }

    pub async fn get_state(&mut self) -> Result<DitoRouterState, String> {
        let hosts_resp = self
            .call_authed("/action/router_get_hosts_info", &json!({}))
            .await?;

        let mut hosts = Vec::new();
        if let Some(arr) = hosts_resp
            .get("data")
            .and_then(|d| d.get("rt_hosts_list"))
            .and_then(|v| v.as_array())
        {
            for item in arr {
                let mac = item
                    .get("rt_hosts_mac")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_uppercase();
                if mac.is_empty() {
                    continue;
                }
                hosts.push(DitoHost {
                    hostname: item
                        .get("rt_hosts_hostname")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string(),
                    mac,
                    ip: item
                        .get("rt_hosts_ip")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string(),
                    conn_type: item
                        .get("rt_hosts_type")
                        .and_then(|v| v.as_str())
                        .unwrap_or("wifi")
                        .to_string(),
                    ssid: item
                        .get("rt_hosts_ssid")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string(),
                    uptime: item
                        .get("rt_hosts_uptime")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0),
                    online_time: item
                        .get("rt_hosts_online_time")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string(),
                });
            }
        }
        hosts.sort_by(|a, b| a.ip.cmp(&b.ip));

        // Fetch both separate blacklists:
        // 1) WiFi Access Blacklist (wifi_macfilter_mode + wifi_macfilter_deny_list, max 8)
        // 2) Internet Access Blacklist (rt_macfilter_type + rt_macfilter_black_0..63, max 64)
        let mut keys = vec![
            "wifi_macfilter_mode".to_string(),
            "wifi_macfilter_deny_list".to_string(),
            "rt_macfilter_type".to_string(),
        ];
        for i in 0..MAX_INTERNET_BLACKLIST {
            keys.push(format!("rt_macfilter_black_{i}"));
        }
        let mgdb = self
            .call_authed("/action/get_mgdb_params", &json!({ "keys": keys }))
            .await?;
        let data = mgdb.get("data").cloned().unwrap_or_else(|| json!({}));

        let wifi_mode = data
            .get("wifi_macfilter_mode")
            .and_then(|v| v.as_str())
            .unwrap_or("acl_disable")
            .to_string();
        let wifi_blacklist: Vec<String> = data
            .get("wifi_macfilter_deny_list")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .split(';')
            .map(|s| s.trim().to_uppercase())
            .filter(|s| !s.is_empty())
            .collect();

        let internet_mode = data
            .get("rt_macfilter_type")
            .and_then(|v| v.as_str())
            .unwrap_or("disablefilter")
            .to_string();

        let mut internet_blacklist = Vec::new();
        for i in 0..MAX_INTERNET_BLACKLIST {
            let key = format!("rt_macfilter_black_{i}");
            let raw = data.get(&key).and_then(|v| v.as_str()).unwrap_or("").trim();
            if raw.is_empty() {
                continue;
            }
            let parts: Vec<&str> = raw.split(',').collect();
            if parts.len() >= 4 {
                let id = parts[0].trim().parse::<usize>().unwrap_or(i);
                let status = parts[parts.len() - 1].trim();
                let mac = parts[parts.len() - 2].trim().to_uppercase();
                let host = parts[1..parts.len() - 2]
                    .join(",")
                    .replace("&#39;", ",")
                    .replace("&amp;", "&");
                internet_blacklist.push(InternetBlockEntry {
                    id,
                    hostname: host,
                    mac,
                    enabled: status.eq_ignore_ascii_case("enable"),
                });
            }
        }

        Ok(DitoRouterState {
            connected: true,
            router_url: self.base_url.clone(),
            hosts,
            wifi_mode,
            wifi_blacklist,
            wifi_max_slots: MAX_WIFI_BLACKLIST,
            internet_mode,
            internet_blacklist,
            internet_max_slots: MAX_INTERNET_BLACKLIST,
        })
    }

    async fn apply_wifi_acl(&mut self, mode: &str, deny: &[String]) -> Result<(), String> {
        if mode != "deny" || deny.is_empty() {
            // Try clearing deny list along with disabling ACL; fall back to mode-only if router rejects empty list
            let resp = self
                .call_authed(
                    "/action/wifi_set_macfilter_params",
                    &json!({
                        "wifi_macfilter_mode": "acl_disable",
                        "wifi_macfilter_deny_list": ""
                    }),
                )
                .await;
            let ok = resp
                .as_ref()
                .ok()
                .and_then(|v| v.get("retcode").and_then(|r| r.as_i64()))
                == Some(0);
            if ok {
                return Ok(());
            }
            let fallback = self
                .call_authed(
                    "/action/wifi_set_macfilter_params",
                    &json!({
                        "wifi_macfilter_mode": "acl_disable"
                    }),
                )
                .await?;
            let ret = fallback.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
            if ret != 0 {
                return Err(format!("Router rejected WiFi blacklist disable (retcode={ret})"));
            }
            return Ok(());
        }

        let resp = self
            .call_authed(
                "/action/wifi_set_macfilter_params",
                &json!({
                    "wifi_macfilter_mode": "deny",
                    "wifi_macfilter_deny_list": deny.join(";")
                }),
            )
            .await?;
        let ret = resp.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
        if ret != 0 {
            return Err(format!("Router rejected WiFi blacklist update (retcode={ret})"));
        }
        Ok(())
    }

    /// Block or unblock MACs from WiFi Access (/action/wifi_set_macfilter_params).
    /// Completely disconnects devices from WiFi (up to 8 MACs).
    pub async fn set_wifi_blocks(
        &mut self,
        changes: &[(String, bool)],
    ) -> Result<DitoRouterState, String> {
        let state = self.get_state().await?;
        // Only carry forward existing deny_list entries when deny mode is actually active.
        // Otherwise stale entries left over after acl_disable would get silently re-blocked!
        let mut deny = active_wifi_blacklist(&state);

        for (raw_mac, block) in changes {
            let mac = normalize_mac(raw_mac)?;
            if *block {
                if !deny.iter().any(|m| m.eq_ignore_ascii_case(&mac)) {
                    if deny.len() >= MAX_WIFI_BLACKLIST {
                        return Err(format!(
                            "WiFi Access Blacklist is full ({MAX_WIFI_BLACKLIST}/{MAX_WIFI_BLACKLIST} slots). Remove a MAC or use Block Internet (64 slots)."
                        ));
                    }
                    deny.push(mac);
                }
            } else {
                deny.retain(|m| !m.eq_ignore_ascii_case(&mac));
            }
        }

        if deny.is_empty() {
            self.apply_wifi_acl("acl_disable", &[]).await?;
        } else {
            self.apply_wifi_acl("deny", &deny).await?;
        }
        self.get_state().await
    }

    /// Block or unblock MACs from Internet Access (/action/router_set_macfilter_params).
    /// Blocks WAN/Internet (IPv4 + IPv6) while keeping local LAN alive (up to 64 MACs).
    /// Because DITO CPE iptables places `ACCEPT state RELATED,ESTABLISHED` above
    /// `FORWARD_MACFILTE` / `FORWARD_MACFILTE6`, newly blocked online WiFi clients
    /// (excluding self) receive a brief 1.5s surgical hostapd ACL deauth pulse so their
    /// already-open TCP/UDP/QUIC/P2P streams drop immediately without disturbing other clients.
    pub async fn set_internet_blocks(
        &mut self,
        changes: &[(String, String, bool)],
        self_ip: &str,
    ) -> Result<InternetBlockOutcome, String> {
        let mut state = self.get_state().await?;

        let adding_any = changes.iter().any(|(_, _, block)| *block);
        if adding_any && state.internet_mode != "blacklist" {
            let sw = self
                .call_authed(
                    "/action/router_set_macfilter_params",
                    &json!({
                        "rt_obj_opt_type": "switch",
                        "rt_macfilter_type": "blacklist"
                    }),
                )
                .await?;
            let ret = sw.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
            if ret != 0 {
                return Err(format!("Could not enable Internet Blacklist mode (retcode={ret})"));
            }
            state = self.get_state().await?;
        }

        let mut used_ids: Vec<usize> = state.internet_blacklist.iter().map(|e| e.id).collect();
        let mut existing = state.internet_blacklist.clone();
        let mut newly_blocked_macs: Vec<String> = Vec::new();

        for (raw_mac, raw_host, block) in changes {
            let mac = normalize_mac(raw_mac)?;
            let clean_host = sanitize_hostname(raw_host, &mac);

            if *block {
                if let Some(entry) = existing.iter_mut().find(|e| e.mac.eq_ignore_ascii_case(&mac)) {
                    if !entry.enabled {
                        let info = format!("{},{},{},enable", entry.id, clean_host, mac);
                        let r = self
                            .call_authed(
                                "/action/router_set_macfilter_params",
                                &json!({
                                    "rt_obj_opt_type": "modify",
                                    "rt_obj_value_info": info
                                }),
                            )
                            .await?;
                        let ret = r.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
                        if ret != 0 {
                            return Err(format!("Failed to enable {mac} in Internet Blacklist (retcode={ret})"));
                        }
                        entry.enabled = true;
                        entry.hostname = clean_host;
                    }
                } else {
                    let slot = (0..MAX_INTERNET_BLACKLIST)
                        .find(|i| !used_ids.contains(i))
                        .ok_or_else(|| "Internet Access Blacklist is full (64/64 slots)".to_string())?;
                    used_ids.push(slot);
                    let info = format!("{},{},{},enable", slot, clean_host, mac);
                    let r = self
                        .call_authed(
                            "/action/router_set_macfilter_params",
                            &json!({
                                "rt_obj_opt_type": "add",
                                "rt_obj_value_info": info
                            }),
                        )
                        .await?;
                    let ret = r.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
                    if ret != 0 {
                        return Err(format!("Failed to add {mac} to Internet Blacklist (retcode={ret})"));
                    }
                    existing.push(InternetBlockEntry {
                        id: slot,
                        hostname: clean_host,
                        mac: mac.clone(),
                        enabled: true,
                    });
                }
                if !newly_blocked_macs.iter().any(|m| m.eq_ignore_ascii_case(&mac)) {
                    newly_blocked_macs.push(mac);
                }
            } else {
                // Remove ALL matching entries (in case duplicates exist from router web UI)
                let matching_ids: Vec<usize> = existing
                    .iter()
                    .filter(|e| e.mac.eq_ignore_ascii_case(&mac))
                    .map(|e| e.id)
                    .collect();
                for entry_id in matching_ids {
                    let r = self
                        .call_authed(
                            "/action/router_set_macfilter_params",
                            &json!({
                                "rt_obj_opt_type": "del",
                                "rt_obj_value_info": entry_id.to_string()
                            }),
                        )
                        .await?;
                    let ret = r.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
                    if ret != 0 {
                        return Err(format!("Failed to remove {mac} from Internet Blacklist (retcode={ret})"));
                    }
                    existing.retain(|e| e.id != entry_id);
                    used_ids.retain(|&id| id != entry_id);
                }
            }
        }

        // Surgical session-reset pulse for newly blocked online WiFi devices (never self!)
        let mut sessions_reset = false;
        let mut notice: Option<String> = None;

        if !newly_blocked_macs.is_empty() {
            let active_wifi = active_wifi_blacklist(&state);
            let to_kick: Vec<String> = newly_blocked_macs
                .iter()
                .filter(|mac| {
                    let is_already_wifi_blocked = active_wifi.iter().any(|m| m.eq_ignore_ascii_case(mac));
                    if is_already_wifi_blocked {
                        return false;
                    }
                    state.hosts.iter().any(|h| {
                        h.mac.eq_ignore_ascii_case(mac)
                            && h.conn_type.eq_ignore_ascii_case("wifi")
                            && (self_ip.is_empty() || h.ip != self_ip)
                    })
                })
                .cloned()
                .collect();

            if !to_kick.is_empty() {
                if state.wifi_mode == "acl_disable" || state.wifi_mode == "deny" {
                    let orig_mode = state.wifi_mode.clone();
                    let orig_deny = active_wifi;
                    let free_slots = MAX_WIFI_BLACKLIST.saturating_sub(orig_deny.len());
                    if free_slots > 0 {
                        let mut pulse_ok = true;
                        for chunk in to_kick.chunks(free_slots) {
                            let mut temp_deny = orig_deny.clone();
                            temp_deny.extend(chunk.iter().cloned());
                            if self.apply_wifi_acl("deny", &temp_deny).await.is_ok() {
                                tokio::time::sleep(Duration::from_millis(SESSION_RESET_PULSE_MS)).await;
                                // Always restore prior WiFi ACL with retries
                                let mut restored = false;
                                for _ in 0..3 {
                                    if self.apply_wifi_acl(&orig_mode, &orig_deny).await.is_ok() {
                                        restored = true;
                                        break;
                                    }
                                    tokio::time::sleep(Duration::from_millis(400)).await;
                                }
                                if !restored {
                                    pulse_ok = false;
                                }
                            } else {
                                pulse_ok = false;
                            }
                        }
                        if pulse_ok {
                            sessions_reset = true;
                        } else {
                            notice = Some("Internet blocked; reconnect device to drop active sessions".to_string());
                        }
                    } else {
                        notice = Some("Internet blocked (WiFi blacklist 8/8 full; reconnect device to drop active sessions)".to_string());
                    }
                } else {
                    notice = Some("Internet blocked (WiFi whitelist active; reconnect device to drop active sessions)".to_string());
                }
            }
        }

        let fresh = self.get_state().await?;
        Ok(InternetBlockOutcome {
            state: fresh,
            sessions_reset,
            notice,
        })
    }

    /// Reboots the DITO Home WiFi router (/action/reboot).
    /// Refreshes login first so reachability, session cookie, and X-MG-Private key are valid.
    /// Treats a mid-request socket drop/empty body/timeout as success because the router can cut
    /// WiFi immediately upon accepting the reboot command.
    pub async fn reboot_router(&mut self) -> Result<(), String> {
        self.perform_login().await?;
        match self.call_raw("/action/reboot", &json!({})).await {
            Ok(resp) => {
                let ret = resp.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
                if ret == 0 {
                    self.logged_in = false;
                    Ok(())
                } else {
                    Err(format!("Router rejected WiFi restart (retcode={ret})"))
                }
            }
            Err(err) => {
                if is_reboot_disconnect_ok(&err) {
                    self.logged_in = false;
                    Ok(())
                } else {
                    Err(err)
                }
            }
        }
    }
}

pub fn active_wifi_blacklist(state: &DitoRouterState) -> Vec<String> {
    if state.wifi_mode != "deny" {
        return Vec::new();
    }
    let mut out = Vec::new();
    for m in &state.wifi_blacklist {
        let up = m.trim().to_uppercase();
        if !up.is_empty() && !out.contains(&up) {
            out.push(up);
        }
    }
    out
}

pub fn is_reboot_disconnect_ok(err: &str) -> bool {
    !err.starts_with("Router HTTP ") && !err.starts_with("Router rejected WiFi restart")
}

pub fn normalize_mac(raw: &str) -> Result<String, String> {
    let cleaned = raw.trim().replace('-', ":").to_uppercase();
    let parts: Vec<&str> = cleaned.split(':').collect();
    if parts.len() != 6 || parts.iter().any(|p| p.len() != 2 || !p.chars().all(|c| c.is_ascii_hexdigit())) {
        return Err(format!("Invalid MAC address: {raw}"));
    }
    if cleaned == "00:00:00:00:00:00" || cleaned == "FF:FF:FF:FF:FF:FF" {
        return Err(format!("Reserved MAC address not allowed: {cleaned}"));
    }
    Ok(cleaned)
}

pub fn sanitize_hostname(raw: &str, fallback_mac: &str) -> String {
    let filtered: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || *c == ' ')
        .take(28)
        .collect();
    if filtered.trim().is_empty() {
        format!("dev_{}", &fallback_mac.replace(':', "")[6..])
    } else {
        filtered.trim().to_string()
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn hmac_md5_hex(key: &[u8], msg: &[u8]) -> String {
    let mut mac = HmacMd5::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(msg);
    let bytes = mac.finalize().into_bytes();
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn mg_encode(text: &str, secret_hex: &str, ts_hex: &str, ts_start: u64) -> Result<String, String> {
    let ts_base = u64::from_str_radix(ts_hex, 16).map_err(|e| format!("bad ts_hex: {e}"))?;
    let elapsed = now_secs().saturating_sub(ts_start);
    let ts_now = format!("{:x}", ts_base.wrapping_add(elapsed));
    let message = format!("{ts_now}:{text}");
    let b64 = B64.encode(message.as_bytes());
    let p16 = u32::from_str_radix(secret_hex, 16).map_err(|e| format!("bad prikey: {e}"))? as usize;

    let first = CHARSET[b64.len() % CHARSET.len()] as char;
    let mut buf: Vec<u8> = Vec::with_capacity(4 + b64.len());
    for i in 0..4 {
        let idx = ((p16 >> (i * 8)) & 0xFF) % CHARSET.len();
        buf.push(CHARSET[idx]);
    }
    buf.extend_from_slice(b64.as_bytes());
    let len = buf.len();
    for i in 0..4 {
        let num = ((p16 >> (i * 8)) & 0xFF) % len;
        buf.swap(num, i % len);
    }
    let mut out = String::with_capacity(1 + len);
    out.push(first);
    out.push_str(std::str::from_utf8(&buf).map_err(|e| e.to_string())?);
    Ok(out)
}

pub fn mg_decode(encoded: &str, secret_hex: &str) -> Result<String, String> {
    if encoded.len() < 6 {
        return Err("Encrypted payload too short".to_string());
    }
    let p16 = u32::from_str_radix(secret_hex, 16).map_err(|e| format!("bad prikey: {e}"))? as usize;
    let mut buf = encoded.as_bytes()[1..].to_vec();
    let len = buf.len();
    for i in (0..4).rev() {
        let num = ((p16 >> (i * 8)) & 0xFF) % len;
        buf.swap(num, i % len);
    }
    let raw = B64.decode(&buf[4..]).map_err(|e| format!("base64 decode failed: {e}"))?;
    Ok(String::from_utf8_lossy(&raw).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_decode_roundtrip() {
        let secret = "4bcdc80a";
        let ts = "5f7f5";
        let payload = r#"{"retcode":0,"test":"dito"}"#;
        let enc = mg_encode(payload, secret, ts, now_secs()).unwrap();
        let dec = mg_decode(&enc, secret).unwrap();
        assert!(dec.ends_with(payload), "decoded was {dec}");
    }

    #[test]
    fn normalize_mac_validates_format() {
        assert_eq!(normalize_mac("c8-47-8c-a4-05-12").unwrap(), "C8:47:8C:A4:05:12");
        assert!(normalize_mac("bad-mac").is_err());
        assert!(normalize_mac("ff:ff:ff:ff:ff:ff").is_err());
    }

    #[test]
    fn normalize_router_url_and_host_work() {
        assert_eq!(normalize_router_url("192.168.8.1"), "http://192.168.8.1");
        assert_eq!(normalize_router_url("  https://192.168.1.1/ "), "https://192.168.1.1");
        assert_eq!(normalize_router_url(""), "http://192.168.8.1");
        assert_eq!(extract_router_host("http://192.168.8.1:8080/common"), "192.168.8.1");
    }

    #[test]
    fn active_wifi_blacklist_ignores_stale_entries_when_disabled() {
        let st = DitoRouterState {
            connected: true,
            router_url: "http://192.168.8.1".into(),
            hosts: vec![],
            wifi_mode: "acl_disable".into(),
            wifi_blacklist: vec!["AA:BB:CC:DD:EE:FF".into()],
            wifi_max_slots: MAX_WIFI_BLACKLIST,
            internet_mode: "disablefilter".into(),
            internet_blacklist: vec![],
            internet_max_slots: MAX_INTERNET_BLACKLIST,
        };
        assert!(active_wifi_blacklist(&st).is_empty());
    }

    #[test]
    fn reboot_disconnect_check_rejects_http_and_retcode_errors() {
        assert!(!is_reboot_disconnect_ok("Router HTTP 403 on /action/reboot"));
        assert!(!is_reboot_disconnect_ok("Router HTTP 500 on /action/reboot"));
        assert!(!is_reboot_disconnect_ok("Router rejected WiFi restart (retcode=1)"));
        assert!(is_reboot_disconnect_ok("Empty response from /action/reboot"));
        assert!(is_reboot_disconnect_ok("Router request /action/reboot failed: connection reset"));
    }
}
