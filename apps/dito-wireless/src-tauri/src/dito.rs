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
const MAX_WIFI_BLACKLIST: usize = 8;
const MAX_INTERNET_BLACKLIST: usize = 64;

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

impl DitoClient {
    pub fn new(base_url: String) -> Self {
        let http = Client::builder()
            .cookie_store(true)
            .timeout(Duration::from_secs(8))
            .build()
            .expect("failed to build reqwest client");
        Self {
            http,
            base_url: base_url.trim_end_matches('/').to_string(),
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
        let clean_url = base_url.trim().trim_end_matches('/').to_string();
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

    /// Block or unblock MACs from WiFi Access (/action/wifi_set_macfilter_params).
    /// Completely disconnects devices from WiFi (up to 8 MACs).
    pub async fn set_wifi_blocks(
        &mut self,
        changes: &[(String, bool)],
    ) -> Result<DitoRouterState, String> {
        let state = self.get_state().await?;
        let mut deny = state.wifi_blacklist;

        for (raw_mac, block) in changes {
            let mac = normalize_mac(raw_mac)?;
            if *block {
                if !deny.iter().any(|m| m.eq_ignore_ascii_case(&mac)) {
                    if deny.len() >= MAX_WIFI_BLACKLIST {
                        return Err(format!(
                            "WiFi Access Blacklist is full ({MAX_WIFI_BLACKLIST}/{MAX_WIFI_BLACKLIST} slots). Remove a MAC or use Block from Internet Access (64 slots)."
                        ));
                    }
                    deny.push(mac);
                }
            } else {
                deny.retain(|m| !m.eq_ignore_ascii_case(&mac));
            }
        }

        let payload = if deny.is_empty() {
            json!({
                "wifi_macfilter_mode": "acl_disable"
            })
        } else {
            json!({
                "wifi_macfilter_mode": "deny",
                "wifi_macfilter_deny_list": deny.join(";")
            })
        };

        let resp = self
            .call_authed("/action/wifi_set_macfilter_params", &payload)
            .await?;
        let ret = resp.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
        if ret != 0 {
            return Err(format!("Router rejected WiFi blacklist update (retcode={ret})"));
        }
        self.get_state().await
    }

    /// Block or unblock MACs from Internet Access (/action/router_set_macfilter_params).
    /// Blocks WAN/Internet while keeping local LAN alive (up to 64 MACs).
    pub async fn set_internet_blocks(
        &mut self,
        changes: &[(String, String, bool)],
    ) -> Result<DitoRouterState, String> {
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

        for (raw_mac, raw_host, block) in changes {
            let mac = normalize_mac(raw_mac)?;
            let clean_host = sanitize_hostname(raw_host, &mac);

            if *block {
                if let Some(entry) = existing.iter().find(|e| e.mac.eq_ignore_ascii_case(&mac)) {
                    if !entry.enabled {
                        let info = format!("{},{},{},enable", entry.id, clean_host, mac);
                        self.call_authed(
                            "/action/router_set_macfilter_params",
                            &json!({
                                "rt_obj_opt_type": "modify",
                                "rt_obj_value_info": info
                            }),
                        )
                        .await?;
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
                        mac,
                        enabled: true,
                    });
                }
            } else if let Some(pos) = existing.iter().position(|e| e.mac.eq_ignore_ascii_case(&mac)) {
                let entry = existing.remove(pos);
                used_ids.retain(|&id| id != entry.id);
                let r = self
                    .call_authed(
                        "/action/router_set_macfilter_params",
                        &json!({
                            "rt_obj_opt_type": "del",
                            "rt_obj_value_info": entry.id.to_string()
                        }),
                    )
                    .await?;
                let ret = r.get("retcode").and_then(|v| v.as_i64()).unwrap_or(-1);
                if ret != 0 {
                    return Err(format!("Failed to remove {mac} from Internet Blacklist (retcode={ret})"));
                }
            }
        }

        self.get_state().await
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

pub fn is_reboot_disconnect_ok(err: &str) -> bool {
    !err.starts_with("Router HTTP ")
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

fn sanitize_hostname(raw: &str, fallback_mac: &str) -> String {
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
    fn reboot_disconnect_check_rejects_http_errors() {
        assert!(!is_reboot_disconnect_ok("Router HTTP 403 on /action/reboot"));
        assert!(!is_reboot_disconnect_ok("Router HTTP 500 on /action/reboot"));
        assert!(is_reboot_disconnect_ok("Empty response from /action/reboot"));
        assert!(is_reboot_disconnect_ok("Router request /action/reboot failed: connection reset"));
    }
}
