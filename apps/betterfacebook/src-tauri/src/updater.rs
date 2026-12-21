use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::path::PathBuf;
use std::time::Duration;

pub const CURRENT_VERSION: &str = env!("BF_BUILD_VERSION");
pub const CURRENT_BUILD_LABEL: &str = env!("BF_BUILD_LABEL");
const CURRENT_VERSION_CODE_STR: &str = env!("BF_VERSION_CODE");
const UPDATE_META_URL: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/download/betterfacebook-latest/update.json";
const UPDATE_EXE_URL: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/download/betterfacebook-latest/BetterFacebook-latest-x64-setup.exe";
pub const RELEASES_URL: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/tag/betterfacebook-latest";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteUpdateMeta {
    version: String,
    #[serde(default)]
    display_label: String,
    #[serde(default)]
    version_code: u64,
    #[serde(default)]
    tag: String,
    #[serde(default)]
    sha256: String,
    #[serde(default)]
    exe_size: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub current_label: String,
    pub latest_version: String,
    pub latest_label: String,
    pub has_update: bool,
    pub tag: String,
    pub sha256: String,
    pub exe_size: u64,
    pub download_url: String,
    pub release_url: String,
}

fn current_version_code() -> u64 {
    CURRENT_VERSION_CODE_STR.parse::<u64>().unwrap_or(0)
}

fn parse_release_version(raw: &str) -> Option<(u8, u64, u64, u64)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    // "Release 6" or "r6" or "6"
    let release_candidate = trimmed
        .strip_prefix("Release ")
        .or_else(|| trimmed.strip_prefix("release "))
        .or_else(|| trimmed.strip_prefix('r'))
        .or_else(|| trimmed.strip_prefix('R'))
        .unwrap_or(trimmed)
        .trim();
    if !release_candidate.is_empty() && release_candidate.bytes().all(|b| b.is_ascii_digit()) {
        let rel = release_candidate.parse::<u64>().ok()?;
        return Some((1, rel, 999, 0));
    }

    // "Rotator 6-01"
    if let Some(rest) = trimmed
        .strip_prefix("Rotator ")
        .or_else(|| trimmed.strip_prefix("rotator "))
    {
        if let Some((rel_s, seq_s)) = rest.trim().split_once('-') {
            let rel = rel_s.trim().parse::<u64>().ok()?;
            let seq = seq_s.trim().parse::<u64>().ok()?;
            return Some((1, rel, seq, 0));
        }
    }

    // "6-rotator.01"
    if let Some((rel_s, seq_s)) = trimmed.split_once("-rotator.") {
        if !rel_s.contains('.') {
            let rel = rel_s.trim().parse::<u64>().ok()?;
            let seq = seq_s.trim().parse::<u64>().ok()?;
            return Some((1, rel, seq, 0));
        }
    }

    // Legacy semver "1.0.4" / "v1.0.4" (always older than Release N scheme epoch=1)
    let core = trimmed
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()?
        .trim();
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((0, major, minor, patch))
}

fn format_display_label(raw_version: &str, explicit_label: &str) -> String {
    let explicit = explicit_label.trim();
    if !explicit.is_empty() {
        return explicit.to_string();
    }
    let trimmed = raw_version.trim();
    if !trimmed.is_empty() && trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return format!("Release {trimmed}");
    }
    if let Some((rel_s, seq_s)) = trimmed.split_once("-rotator.") {
        if !rel_s.contains('.') {
            return format!("Rotator {rel_s}-{seq_s}");
        }
    }
    trimmed.to_string()
}

pub fn is_newer_version(latest: &str, latest_code: u64, current: &str, current_code: u64) -> bool {
    if latest_code > 0 && current_code > 0 {
        return latest_code > current_code;
    }
    match (parse_release_version(latest), parse_release_version(current)) {
        (Some(l), Some(c)) => l.cmp(&c) == Ordering::Greater,
        _ => false,
    }
}

fn is_valid_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

// Pure RFC 6234 SHA-256 (avoids adding external crypto crate dependencies).
pub fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for (i, word) in chunk.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write;
        let _ = write!(&mut out, "{word:08x}");
    }
    out
}

fn build_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(format!("BetterFacebook/{CURRENT_VERSION}"))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Could not initialize updater client: {e}"))
}

pub async fn fetch_latest_update_info() -> Result<UpdateCheckResult, String> {
    let client = build_client(15)?;
    let resp = client
        .get(UPDATE_META_URL)
        .send()
        .await
        .map_err(|e| format!("Could not reach update server: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Update server returned HTTP {}", resp.status().as_u16()));
    }
    let meta: RemoteUpdateMeta = resp
        .json()
        .await
        .map_err(|e| format!("Invalid update metadata: {e}"))?;
    let latest_version = meta.version.trim().to_string();
    let latest_label = format_display_label(&latest_version, &meta.display_label);
    let has_update = is_newer_version(
        &latest_version,
        meta.version_code,
        CURRENT_VERSION,
        current_version_code(),
    );
    let tag = if meta.tag.trim().is_empty() {
        if !latest_version.is_empty() && latest_version.bytes().all(|b| b.is_ascii_digit()) {
            format!("betterfacebook-r{latest_version}")
        } else {
            format!("betterfacebook-v{latest_version}")
        }
    } else {
        meta.tag.trim().to_string()
    };
    let release_url = format!(
        "https://github.com/JmDemisana/maru-desktop-projects/releases/tag/{tag}"
    );
    Ok(UpdateCheckResult {
        current_version: CURRENT_VERSION.to_string(),
        current_label: CURRENT_BUILD_LABEL.to_string(),
        latest_version,
        latest_label,
        has_update,
        tag,
        sha256: meta.sha256.trim().to_ascii_lowercase(),
        exe_size: meta.exe_size,
        download_url: UPDATE_EXE_URL.to_string(),
        release_url,
    })
}

pub async fn download_and_verify_installer(info: &UpdateCheckResult) -> Result<PathBuf, String> {
    if !info.has_update {
        return Err("BetterFacebook is already up to date.".to_string());
    }
    if !is_valid_sha256_hex(&info.sha256) {
        return Err("Update metadata is missing a valid SHA-256 checksum.".to_string());
    }
    let client = build_client(180)?;
    let resp = client
        .get(&info.download_url)
        .send()
        .await
        .map_err(|e| format!("Could not download update installer: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Download failed with HTTP {}", resp.status().as_u16()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading update installer: {e}"))?;
    if bytes.is_empty() {
        return Err("Downloaded update installer was empty.".to_string());
    }

    let actual_sha = sha256_hex(&bytes);
    if !actual_sha.eq_ignore_ascii_case(&info.sha256) {
        return Err("Update checksum mismatch. Download aborted for safety.".to_string());
    }

    let safe_ver: String = info
        .latest_version
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-')
        .collect();
    let installer_path = std::env::temp_dir().join(format!(
        "BetterFacebook-update-{}-{}.exe",
        if safe_ver.is_empty() { "latest" } else { &safe_ver },
        std::process::id()
    ));
    std::fs::write(&installer_path, &bytes)
        .map_err(|e| format!("Could not save update installer: {e}"))?;
    Ok(installer_path)
}
