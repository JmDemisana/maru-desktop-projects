use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::UdpSocket;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredDeviceInfo {
    pub ip: String,
    pub friendly_name: String,
    pub model: String,
    pub category: String, // "pc", "camera", "tv", "printer", "tablet", "phone", "device"
}

/// Runs Fing-style zero-admin local LAN probes in parallel to resolve real friendly
/// device names (SSDP/UPnP XML, Chromecast eureka_info, Brother/HTTP titles, NetBIOS,
/// Linklemo UDP 20190, and local Windows COMPUTERNAME).
pub async fn discover_lan_names(ips: &[String], local_ip: &str) -> HashMap<String, DiscoveredDeviceInfo> {
    let mut results: HashMap<String, DiscoveredDeviceInfo> = HashMap::new();

    // 1. Local PC name via environment variable
    if !local_ip.is_empty() {
        let pc_name = std::env::var("COMPUTERNAME")
            .or_else(|_| std::env::var("HOSTNAME"))
            .unwrap_or_else(|_| "This PC".to_string());
        results.insert(
            local_ip.to_string(),
            DiscoveredDeviceInfo {
                ip: local_ip.to_string(),
                friendly_name: pc_name,
                model: "Windows PC".to_string(),
                category: "pc".to_string(),
            },
        );
    }

    let http = Client::builder()
        .timeout(Duration::from_millis(1200))
        .build()
        .unwrap_or_else(|_| Client::new());

    // 2. Run UDP probes (SSDP, NetBIOS, Linklemo 20190) on blocking pool
    let ips_clone: Vec<String> = ips.to_vec();
    let local_clone = local_ip.to_string();
    let (ssdp_locs, nb_names, linklemo_ips) = tokio::task::spawn_blocking(move || {
        let ssdp = probe_ssdp_locations();
        let nb = probe_netbios(&ips_clone, &local_clone);
        let cams = probe_linklemo_ips(&ips_clone);
        (ssdp, nb, cams)
    })
    .await
    .unwrap_or_default();

    // 3. Query SSDP XML descriptions + Chromecast 8008 + Printer HTTP titles concurrently
    let mut join_set = tokio::task::JoinSet::new();

    for (ip, loc) in ssdp_locs {
        if ip == local_ip {
            continue;
        }
        let c = http.clone();
        join_set.spawn(async move { fetch_ssdp_xml(&c, &ip, &loc).await });
    }

    for ip in ips {
        if ip.is_empty() || ip == local_ip {
            continue;
        }
        let ip_s = ip.clone();
        let c = http.clone();
        join_set.spawn(async move { probe_http_identity(&c, &ip_s).await });
    }

    while let Some(res) = join_set.join_next().await {
        if let Ok(Some(info)) = res {
            if info.ip == local_ip {
                continue;
            }
            let replace = match results.get(&info.ip) {
                None => true,
                Some(prev) => prev.friendly_name.is_empty() || info.model.len() > prev.model.len(),
            };
            if replace {
                results.insert(info.ip.clone(), info);
            }
        }
    }

    // 4. Fill NetBIOS names where HTTP/SSDP didn't provide a nicer name
    for (ip, name) in nb_names {
        if ip == local_ip {
            continue;
        }
        results.entry(ip.clone()).or_insert_with(|| DiscoveredDeviceInfo {
            ip,
            friendly_name: name,
            model: "Windows / SMB".to_string(),
            category: "pc".to_string(),
        });
    }

    // 5. Mark Linklemo surveillance cameras detected on UDP 20190
    for ip in linklemo_ips {
        results.insert(
            ip.clone(),
            DiscoveredDeviceInfo {
                ip,
                friendly_name: String::new(), // numbered Camera 1 / Camera 2 deterministically in UI/backend
                model: "Linklemo WiFi Camera".to_string(),
                category: "camera".to_string(),
            },
        );
    }

    results
}

/// Returns true if a hostname or label is only a fallback placeholder (raw MAC,
/// `dev_XXXXXX`, `Unknown Device N`, `Blocked Device N`, or empty).
pub fn is_placeholder_name(name: &str, mac: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return true;
    }
    let upper = trimmed.to_uppercase();
    let mac_upper = mac.trim().to_uppercase();
    let mac_compact = mac_upper.replace(':', "");
    if upper == mac_upper || upper.replace('-', ":") == mac_upper || upper == mac_compact {
        return true;
    }
    if upper.len() == 17 && (upper.matches(':').count() == 5 || upper.matches('-').count() == 5) {
        return true;
    }
    if upper.starts_with("DEV_") && upper.len() == 10 && upper[4..].chars().all(|c| c.is_ascii_hexdigit()) {
        return true;
    }
    if let Some(rest) = upper.strip_prefix("UNKNOWN DEVICE ") {
        if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
            return true;
        }
    }
    if let Some(rest) = upper.strip_prefix("BLOCKED DEVICE ") {
        if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
            return true;
        }
    }
    false
}

/// Numeric IPv4 sort key so 192.168.8.20 sorts before 192.168.8.105.
pub fn ipv4_sort_key(ip: &str) -> (u8, u8, u8, u8, u8) {
    let parts: Vec<&str> = ip.trim().split('.').collect();
    if parts.len() == 4 {
        if let (Ok(a), Ok(b), Ok(c), Ok(d)) = (
            parts[0].parse::<u8>(),
            parts[1].parse::<u8>(),
            parts[2].parse::<u8>(),
            parts[3].parse::<u8>(),
        ) {
            return (0, a, b, c, d);
        }
    }
    (1, 255, 255, 255, 255)
}

fn has_word_token(upper: &str, token: &str) -> bool {
    upper
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|part| part == token)
}

/// Resolves well-known model codes, hostnames, and MAC prefixes into clean human names.
pub fn infer_from_hostname_and_mac(hostname: &str, mac: &str) -> (Option<String>, Option<String>, String) {
    let h = hostname.trim();
    let hu = h.to_uppercase();
    let mu = mac.trim().to_uppercase();

    // Linklemo cameras (rtthread / C8:47:8C:*)
    if hu == "RTTHREAD" || mu.starts_with("C8:47:8C:") {
        return (None, Some("Linklemo WiFi Camera".to_string()), "camera".to_string());
    }

    // Exact & prefix model codes
    if hu == "SLG-W09" || hu.starts_with("SLG-W") {
        return (Some("Huawei MatePad 11.5S".to_string()), Some(h.to_string()), "tablet".to_string());
    }
    if hu == "Z2577" {
        return (Some("ZTE Blade V80 Max".to_string()), Some(h.to_string()), "phone".to_string());
    }
    if hu.starts_with("BRW") && hu.len() >= 12 {
        return (Some("Brother Printer".to_string()), Some(h.to_string()), "printer".to_string());
    }
    if hu.contains("IPCAM") || hu.contains("CCTV") || has_word_token(&hu, "CAM") || has_word_token(&hu, "CAMERA") {
        return (Some(humanize_hostname(h)), Some("IP Camera".to_string()), "camera".to_string());
    }
    if hu.contains("MATEPAD") || hu.starts_with("BAH") || hu.starts_with("DBY") || hu.starts_with("BTK") {
        return (Some(humanize_hostname(h)), Some("Huawei Tablet".to_string()), "tablet".to_string());
    }
    if has_word_token(&hu, "TAB") || hu.contains("IPAD") || hu.contains("TABLET") {
        return (Some(humanize_hostname(h)), Some("Tablet".to_string()), "tablet".to_string());
    }
    if hu.contains("BRAVIA") || hu.contains("CHROMECAST") || hu.contains("ANDROIDTV") || has_word_token(&hu, "TV") {
        return (Some(humanize_hostname(h)), Some("Smart TV".to_string()), "tv".to_string());
    }
    if hu.contains("REDMI") || hu.contains("POCO") || hu.contains("XIAOMI") {
        return (Some(humanize_hostname(h)), Some("Xiaomi / Redmi".to_string()), "phone".to_string());
    }
    if hu.contains("IPHONE")
        || has_word_token(&hu, "PHONE")
        || hu.starts_with("SM-")
        || hu.contains("GALAXY")
        || hu.contains("OPPO")
        || hu.contains("VIVO")
        || hu.contains("REALME")
        || hu.contains("PIXEL")
        || hu.contains("ONEPLUS")
        || hu.contains("TECNO")
        || hu.contains("INFINIX")
    {
        return (Some(humanize_hostname(h)), Some("Smartphone".to_string()), "phone".to_string());
    }
    if hu.contains("DESKTOP")
        || hu.contains("LAPTOP")
        || hu.contains("MACBOOK")
        || hu.starts_with("WIN-")
        || has_word_token(&hu, "PC")
    {
        return (Some(humanize_hostname(h)), Some("Computer".to_string()), "pc".to_string());
    }

    // Ignore hostnames that are just raw MAC addresses or dev_XXXXXX fallbacks
    if !is_placeholder_name(h, &mu) {
        return (Some(humanize_hostname(h)), None, "device".to_string());
    }

    // Vendor fallback from OUI prefix
    let vendor = lookup_oui_vendor(&mu);
    (None, vendor.map(|s| s.to_string()), "device".to_string())
}

pub fn humanize_hostname(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    // "John-Marc-s-Tab-A8" -> "John-Marc's Tab A8", "Redmi-Note-14" -> "Redmi Note 14"
    s = s.replace("-s-", "'s ");
    if !s.contains(' ') && s.matches('-').count() >= 2 {
        s = s.replace('-', " ");
    }
    s.replace('_', " ")
}

fn lookup_oui_vendor(mac_upper: &str) -> Option<&'static str> {
    if mac_upper.len() < 8 {
        return None;
    }
    match &mac_upper[..8] {
        "C8:47:8C" => Some("Linklemo Camera"),
        "30:03:C8" | "20:2B:20" => Some("Cloud Network / Smart Device"),
        "00:1B:A9" | "B4:22:00" | "3C:2A:F4" => Some("Brother Printer"),
        "B4:62:2E" => Some("DITO Router"),
        "DC:A6:32" | "E4:5F:01" | "B8:27:EB" => Some("Raspberry Pi"),
        "FC:F5:C4" | "24:6F:28" | "30:AE:A4" => Some("Espressif IoT"),
        _ => {
            // Check locally-administered (randomized privacy MAC) bit (bit 1 of first byte)
            if let Ok(first_byte) = u8::from_str_radix(&mac_upper[..2], 16) {
                if (first_byte & 0x02) != 0 {
                    return Some("Phone / Tablet (Private MAC)");
                }
            }
            None
        }
    }
}

fn probe_ssdp_locations() -> Vec<(String, String)> {
    let mut found = HashMap::new();
    let Ok(sock) = UdpSocket::bind("0.0.0.0:0") else {
        return Vec::new();
    };
    let _ = sock.set_read_timeout(Some(Duration::from_millis(250)));
    let req = b"M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 1\r\nST: ssdp:all\r\n\r\n";
    let _ = sock.send_to(req, "239.255.255.250:1900");

    let mut buf = [0u8; 4096];
    let end = Instant::now() + Duration::from_millis(900);
    while Instant::now() < end {
        match sock.recv_from(&mut buf) {
            Ok((n, addr)) => {
                let text = String::from_utf8_lossy(&buf[..n]);
                for line in text.lines() {
                    if line.to_ascii_lowercase().starts_with("location:") {
                        let url = line[9..].trim().to_string();
                        if url.starts_with("http://") {
                            found.insert(addr.ip().to_string(), url);
                        }
                    }
                }
            }
            Err(_) => break,
        }
    }
    found.into_iter().collect()
}

fn probe_netbios(ips: &[String], local_ip: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Ok(sock) = UdpSocket::bind("0.0.0.0:0") else {
        return out;
    };
    let _ = sock.set_read_timeout(Some(Duration::from_millis(160)));
    let pkt: &[u8] = b"\xab\xcd\x00\x00\x00\x01\x00\x00\x00\x00\x00\x00\x20CKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\x00\x00\x21\x00\x01";

    for ip in ips {
        if ip == local_ip || ip.is_empty() {
            continue;
        }
        let _ = sock.send_to(pkt, format!("{ip}:137"));
    }

    let mut buf = [0u8; 1024];
    let end = Instant::now() + Duration::from_millis(550);
    while Instant::now() < end {
        match sock.recv_from(&mut buf) {
            Ok((n, addr)) if n > 57 => {
                let count = buf[56] as usize;
                if count > 0 && 57 + 15 <= n {
                    let raw = String::from_utf8_lossy(&buf[57..57 + 15]).trim().to_string();
                    if !raw.is_empty() && raw.chars().all(|c| c.is_ascii_graphic() || c == ' ') {
                        out.insert(addr.ip().to_string(), raw);
                    }
                }
            }
            _ => break,
        }
    }
    out
}

fn probe_linklemo_ips(ips: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let Ok(sock) = UdpSocket::bind("0.0.0.0:0") else {
        return out;
    };
    let _ = sock.set_broadcast(true);
    let _ = sock.set_read_timeout(Some(Duration::from_millis(180)));
    let ping: &[u8] = b"\x51\x70\x48\x04\x01\xa8\x14\x0c";
    let _ = sock.send_to(ping, "255.255.255.255:20190");
    for ip in ips {
        if !ip.is_empty() {
            let _ = sock.send_to(ping, format!("{ip}:20190"));
        }
    }
    let mut buf = [0u8; 2048];
    let end = Instant::now() + Duration::from_millis(650);
    while Instant::now() < end {
        match sock.recv_from(&mut buf) {
            Ok((n, addr)) if n >= 6 && buf[0] == 0x51 && buf[1] == 0x70 => {
                let ip = addr.ip().to_string();
                if !out.contains(&ip) {
                    out.push(ip);
                }
            }
            _ => break,
        }
    }
    out
}

async fn fetch_ssdp_xml(http: &Client, ip: &str, url: &str) -> Option<DiscoveredDeviceInfo> {
    let xml = http.get(url).send().await.ok()?.text().await.ok()?;
    let friendly = extract_xml_tag(&xml, "friendlyName").unwrap_or_default();
    let model = extract_xml_tag(&xml, "modelName").unwrap_or_default();
    if friendly.is_empty() && model.is_empty() {
        return None;
    }
    let combined = format!("{friendly} {model}").to_ascii_lowercase();
    let category = if combined.contains("tv") || combined.contains("bravia") || combined.contains("chromecast") || combined.contains("cast") {
        "tv"
    } else if combined.contains("printer") || combined.contains("mfc") || combined.contains("brother") || combined.contains("epson") || combined.contains("canon") {
        "printer"
    } else {
        "device"
    };
    Some(DiscoveredDeviceInfo {
        ip: ip.to_string(),
        friendly_name: if friendly.is_empty() { model.clone() } else { friendly },
        model,
        category: category.to_string(),
    })
}

async fn probe_http_identity(http: &Client, ip: &str) -> Option<DiscoveredDeviceInfo> {
    // 1. Chromecast / Android TV XML on port 8008
    if let Some(info) = fetch_ssdp_xml(http, ip, &format!("http://{ip}:8008/ssdp/device-desc.xml")).await {
        return Some(info);
    }
    // 2. Printer / appliance HTTP title on port 80
    if let Ok(resp) = http.get(format!("http://{ip}/")).send().await {
        if let Ok(body) = resp.text().await {
            if let Some(title) = extract_xml_tag(&body, "title") {
                let clean = title.trim().to_string();
                if !clean.is_empty() && clean.len() <= 64 {
                    let lower = clean.to_ascii_lowercase();
                    let cat = if lower.contains("brother") || lower.contains("mfc") || lower.contains("printer") || lower.contains("epson") || lower.contains("hp ") {
                        "printer"
                    } else {
                        "device"
                    };
                    return Some(DiscoveredDeviceInfo {
                        ip: ip.to_string(),
                        friendly_name: clean.clone(),
                        model: clean,
                        category: cat.to_string(),
                    });
                }
            }
        }
    }
    None
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let lower = xml.to_ascii_lowercase();
    let open = format!("<{}>", tag.to_ascii_lowercase());
    let close = format!("</{}>", tag.to_ascii_lowercase());
    let start = lower.find(&open)? + open.len();
    let end = lower[start..].find(&close)? + start;
    let val = xml[start..end].trim();
    if val.is_empty() { None } else { Some(val.to_string()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_known_models_and_cameras() {
        let (name, _, cat) = infer_from_hostname_and_mac("SLG-W09", "32:35:39:7C:AE:FD");
        assert_eq!(name.as_deref(), Some("Huawei MatePad 11.5S"));
        assert_eq!(cat, "tablet");

        let (name2, _, cat2) = infer_from_hostname_and_mac("Z2577", "32:47:C1:FB:24:BA");
        assert_eq!(name2.as_deref(), Some("ZTE Blade V80 Max"));
        assert_eq!(cat2, "phone");

        let (_, _, cat3) = infer_from_hostname_and_mac("rtthread", "C8:47:8C:A4:05:12");
        assert_eq!(cat3, "camera");

        let (name4, _, cat4) = infer_from_hostname_and_mac("Nanami-Phone", "B6:9A:7E:ED:71:0A");
        assert_eq!(name4.as_deref(), Some("Nanami-Phone"));
        assert_eq!(cat4, "phone");
    }

    #[test]
    fn word_boundary_inference_avoids_false_positives() {
        let (_, _, cat_cam) = infer_from_hostname_and_mac("IPCAM-01", "10:20:30:40:50:60");
        assert_eq!(cat_cam, "camera");

        let (_, _, cat_dev) = infer_from_hostname_and_mac("STABLE-NODE", "10:20:30:40:50:60");
        assert_eq!(cat_dev, "device");
    }

    #[test]
    fn placeholder_and_ipv4_sorting_work() {
        assert!(is_placeholder_name("Blocked Device 2", "AA:BB:CC:DD:EE:FF"));
        assert!(is_placeholder_name("dev_DDEEFF", "AA:BB:CC:DD:EE:FF"));
        assert!(is_placeholder_name("AA:BB:CC:DD:EE:FF", "AA:BB:CC:DD:EE:FF"));
        assert!(!is_placeholder_name("House TV", "AA:BB:CC:DD:EE:FF"));

        assert!(ipv4_sort_key("192.168.8.20") < ipv4_sort_key("192.168.8.105"));
        assert!(ipv4_sort_key("192.168.8.105") < ipv4_sort_key(""));
    }

    #[test]
    fn extracts_xml_tags_case_insensitively() {
        let xml = "<root><friendlyName>House TV</friendlyName><MODELNAME>BRAVIA 4K VH21</MODELNAME></root>";
        assert_eq!(extract_xml_tag(xml, "friendlyName").as_deref(), Some("House TV"));
        assert_eq!(extract_xml_tag(xml, "modelName").as_deref(), Some("BRAVIA 4K VH21"));
    }
}
