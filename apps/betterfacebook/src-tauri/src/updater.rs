use crate::settings;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const CURRENT_VERSION: &str = env!("BF_BUILD_VERSION");
pub const CURRENT_BUILD_LABEL: &str = env!("BF_BUILD_LABEL");
const CURRENT_VERSION_CODE_STR: &str = env!("BF_VERSION_CODE");

const REPO_DOWNLOAD_PREFIX: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/download/";
const STABLE_META_URL: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/download/betterfacebook-latest/update.json";
const STABLE_EXE_URL: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/download/betterfacebook-latest/BetterFacebook-latest-x64-setup.exe";
const ROTATOR_META_URL: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/download/betterfacebook-rotator/update.json";
const ROTATOR_EXE_URL: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/download/betterfacebook-rotator/BetterFacebook-rotator-x64-setup.exe";
pub const RELEASES_URL: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/tag/betterfacebook-latest";
pub const ROTATOR_RELEASES_URL: &str =
    "https://github.com/JmDemisana/maru-desktop-projects/releases/tag/betterfacebook-rotator";

const MAX_INSTALLER_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpdateChannel {
    Stable,
    Rotator,
}

impl UpdateChannel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Rotator => "rotator",
        }
    }

    fn meta_url(self) -> &'static str {
        match self {
            Self::Stable => STABLE_META_URL,
            Self::Rotator => ROTATOR_META_URL,
        }
    }

    fn exe_url(self) -> &'static str {
        match self {
            Self::Stable => STABLE_EXE_URL,
            Self::Rotator => ROTATOR_EXE_URL,
        }
    }
}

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
    pub channel: String,
    pub is_rotator_build: bool,
    pub tag: String,
    pub sha256: String,
    pub exe_size: u64,
    pub download_url: String,
    pub release_url: String,
}

pub fn is_current_rotator_build() -> bool {
    CURRENT_VERSION.to_ascii_lowercase().contains("-rotator.")
}

fn current_version_code() -> u64 {
    CURRENT_VERSION_CODE_STR.parse::<u64>().unwrap_or(0)
}

/// Canonical version tuple (Global Option 1: Release N -> Rotator N-MM -> Release N+1):
/// - Release N (stable): `(1, N, 0, 0)`
/// - Rotator N-MM (testing): `(1, N, 1, MM)`
/// - Legacy SemVer X.Y.Z: `(0, X, Y, Z)` (strictly older than epoch 1)
fn parse_release_version(raw: &str) -> Option<(u8, u64, u64, u64)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    // "Release 7" or "r7" or "7"
    let release_candidate = trimmed
        .strip_prefix("Release ")
        .or_else(|| trimmed.strip_prefix("release "))
        .or_else(|| trimmed.strip_prefix('r'))
        .or_else(|| trimmed.strip_prefix('R'))
        .unwrap_or(trimmed)
        .trim();
    if !release_candidate.is_empty() && release_candidate.bytes().all(|b| b.is_ascii_digit()) {
        let rel = release_candidate.parse::<u64>().ok()?;
        return Some((1, rel, 0, 0));
    }

    // "Rotator 7-01"
    if let Some(rest) = trimmed
        .strip_prefix("Rotator ")
        .or_else(|| trimmed.strip_prefix("rotator "))
    {
        if let Some((rel_s, seq_s)) = rest.trim().split_once('-') {
            let rel = rel_s.trim().parse::<u64>().ok()?;
            let seq = seq_s.trim().parse::<u64>().ok()?;
            return Some((1, rel, 1, seq));
        }
    }

    // "7-rotator.01"
    if let Some((rel_s, seq_s)) = trimmed.split_once("-rotator.") {
        if !rel_s.contains('.') {
            let rel = rel_s.trim().parse::<u64>().ok()?;
            let seq = seq_s.trim().parse::<u64>().ok()?;
            return Some((1, rel, 1, seq));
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
    // Always compare parsed epochs/tuples FIRST so legacy v1.0.x (epoch=0, code=10004)
    // can never look newer than Release N / Rotator N-MM (epoch=1) and seq >= 999 never collides.
    if let (Some(l), Some(c)) = (parse_release_version(latest), parse_release_version(current)) {
        return match l.cmp(&c) {
            Ordering::Greater => true,
            Ordering::Less => false,
            Ordering::Equal => latest_code > 0 && current_code > 0 && latest_code > current_code,
        };
    }
    latest_code > 0 && current_code > 0 && latest_code > current_code
}

fn is_valid_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn sanitize_tag(raw: &str) -> Option<String> {
    let t = raw.trim();
    if !t.is_empty()
        && t.len() <= 80
        && t.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        Some(t.to_string())
    } else {
        None
    }
}

struct StreamingSha256 {
    h: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bytes: u64,
}

impl StreamingSha256 {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    fn new() -> Self {
        Self {
            h: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
                0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_bytes: 0,
        }
    }

    fn compress(h: &mut [u32; 8], chunk: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            let j = i * 4;
            w[i] = u32::from_be_bytes([chunk[j], chunk[j + 1], chunk[j + 2], chunk[j + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = *h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(Self::K[i])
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

    fn update(&mut self, mut data: &[u8]) {
        self.total_bytes = self.total_bytes.wrapping_add(data.len() as u64);
        if self.buf_len > 0 {
            let need = 64 - self.buf_len;
            let take = need.min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                Self::compress(&mut self.h, &block);
                self.buf_len = 0;
            }
        }
        for chunk in data.chunks_exact(64) {
            let mut block = [0u8; 64];
            block.copy_from_slice(chunk);
            Self::compress(&mut self.h, &block);
        }
        let rem = data.chunks_exact(64).remainder();
        if !rem.is_empty() {
            self.buf[..rem.len()].copy_from_slice(rem);
            self.buf_len = rem.len();
        }
    }

    fn finalize_hex(mut self) -> String {
        let bit_len = self.total_bytes.wrapping_mul(8);
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            self.buf[self.buf_len..64].fill(0);
            let block = self.buf;
            Self::compress(&mut self.h, &block);
            self.buf_len = 0;
        }
        self.buf[self.buf_len..56].fill(0);
        self.buf[56..64].copy_from_slice(&bit_len.to_be_bytes());
        let block = self.buf;
        Self::compress(&mut self.h, &block);
        self.h.iter().map(|word| format!("{word:08x}")).collect()
    }
}

fn build_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .user_agent(format!("BetterFacebook/{CURRENT_VERSION}"))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Could not initialize updater client: {e}"))
}

pub async fn fetch_update_info(channel: UpdateChannel) -> Result<UpdateCheckResult, String> {
    let client = build_client(15)?;
    let resp = client
        .get(channel.meta_url())
        .send()
        .await
        .map_err(|e| format!("Could not reach update server: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Update server returned HTTP {}",
            resp.status().as_u16()
        ));
    }
    let meta: RemoteUpdateMeta = resp
        .json()
        .await
        .map_err(|e| format!("Invalid update metadata: {e}"))?;
    let latest_version = meta.version.trim().to_string();
    let latest_label = format_display_label(&latest_version, &meta.display_label);
    let current_code = current_version_code();
    let on_rotator = is_current_rotator_build();
    let has_update = match channel {
        UpdateChannel::Stable => {
            is_newer_version(&latest_version, meta.version_code, CURRENT_VERSION, current_code)
                || (on_rotator
                    && meta.version_code >= current_code
                    && !latest_version.eq_ignore_ascii_case(CURRENT_VERSION))
        }
        UpdateChannel::Rotator => {
            is_newer_version(&latest_version, meta.version_code, CURRENT_VERSION, current_code)
        }
    };
    let fallback_tag = match channel {
        UpdateChannel::Rotator => "betterfacebook-rotator".to_string(),
        UpdateChannel::Stable => {
            if !latest_version.is_empty() && latest_version.bytes().all(|b| b.is_ascii_digit()) {
                format!("betterfacebook-r{latest_version}")
            } else {
                "betterfacebook-latest".to_string()
            }
        }
    };
    let tag = sanitize_tag(&meta.tag).unwrap_or(fallback_tag);
    let release_url = format!("https://github.com/JmDemisana/maru-desktop-projects/releases/tag/{tag}");
    Ok(UpdateCheckResult {
        current_version: CURRENT_VERSION.to_string(),
        current_label: CURRENT_BUILD_LABEL.to_string(),
        latest_version,
        latest_label,
        has_update,
        channel: channel.as_str().to_string(),
        is_rotator_build: is_current_rotator_build(),
        tag,
        sha256: meta.sha256.trim().to_ascii_lowercase(),
        exe_size: meta.exe_size,
        download_url: channel.exe_url().to_string(),
        release_url,
    })
}

pub async fn fetch_latest_update_info() -> Result<UpdateCheckResult, String> {
    fetch_update_info(UpdateChannel::Stable).await
}

pub async fn fetch_rotator_update_info() -> Result<UpdateCheckResult, String> {
    fetch_update_info(UpdateChannel::Rotator).await
}

fn cleanup_old_update_files(updates_dir: &std::path::Path) {
    if let Ok(entries) = std::fs::read_dir(updates_dir) {
        for entry in entries.flatten() {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

pub async fn download_and_verify_installer<F>(
    info: &UpdateCheckResult,
    allow_channel_switch: bool,
    mut on_progress: F,
) -> Result<PathBuf, String>
where
    F: FnMut(u8, u64, u64),
{
    if !allow_channel_switch && !info.has_update {
        return Err("BetterFacebook is already up to date.".to_string());
    }
    if !is_valid_sha256_hex(&info.sha256) {
        return Err("Update metadata is missing a valid SHA-256 checksum.".to_string());
    }
    if !info.download_url.starts_with(REPO_DOWNLOAD_PREFIX) {
        return Err("Refused untrusted update download URL.".to_string());
    }
    if info.exe_size > MAX_INSTALLER_BYTES {
        return Err("Update installer exceeds maximum safe download size.".to_string());
    }

    let client = build_client(300)?;
    let mut resp = client
        .get(&info.download_url)
        .send()
        .await
        .map_err(|e| format!("Could not download update installer: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Download failed with HTTP {}",
            resp.status().as_u16()
        ));
    }

    let expected_total = resp.content_length().unwrap_or(info.exe_size);
    if expected_total > MAX_INSTALLER_BYTES {
        return Err("Update installer exceeds maximum safe download size.".to_string());
    }

    let updates_dir = settings::local_data_dir_early().join("updates");
    std::fs::create_dir_all(&updates_dir)
        .map_err(|e| format!("Could not prepare updates directory: {e}"))?;
    cleanup_old_update_files(&updates_dir);

    let safe_ver: String = info
        .latest_version
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-')
        .collect();
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let base_name = format!(
        "BetterFacebook-{}-{}-{}-{nonce}",
        info.channel,
        if safe_ver.is_empty() { "latest" } else { &safe_ver },
        std::process::id()
    );
    let part_path = updates_dir.join(format!("{base_name}.part"));
    let final_path = updates_dir.join(format!("{base_name}.exe"));

    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&part_path)
        .map_err(|e| format!("Could not create temp update file: {e}"))?;

    let mut hasher = StreamingSha256::new();
    let mut written: u64 = 0;
    let mut last_pct: u8 = 255;

    while let Some(chunk) = resp.chunk().await.map_err(|e| {
        let _ = std::fs::remove_file(&part_path);
        format!("Failed reading update installer: {e}")
    })? {
        written = written.saturating_add(chunk.len() as u64);
        if written > MAX_INSTALLER_BYTES {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            return Err("Downloaded update exceeded safety size limit.".to_string());
        }
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            return Err(format!("Could not write update installer: {e}"));
        }
        hasher.update(&chunk);
        if expected_total > 0 {
            let pct = ((written as f64 / expected_total as f64) * 100.0).clamp(0.0, 99.0) as u8;
            if pct != last_pct && (pct % 4 == 0 || pct >= 99) {
                last_pct = pct;
                on_progress(pct, written, expected_total);
            }
        }
    }

    if let Err(e) = file.flush() {
        drop(file);
        let _ = std::fs::remove_file(&part_path);
        return Err(format!("Could not flush update installer: {e}"));
    }
    drop(file);

    if written == 0 {
        let _ = std::fs::remove_file(&part_path);
        return Err("Downloaded update installer was empty.".to_string());
    }
    if info.exe_size > 0 && written != info.exe_size {
        let _ = std::fs::remove_file(&part_path);
        return Err(format!(
            "Update size mismatch (expected {} bytes, got {written} bytes). Download aborted.",
            info.exe_size
        ));
    }

    let actual_sha = hasher.finalize_hex();
    if !actual_sha.eq_ignore_ascii_case(&info.sha256) {
        let _ = std::fs::remove_file(&part_path);
        return Err("Update checksum mismatch. Download aborted for safety.".to_string());
    }

    std::fs::rename(&part_path, &final_path).map_err(|e| {
        let _ = std::fs::remove_file(&part_path);
        format!("Could not finalize verified installer: {e}")
    })?;
    on_progress(100, written, expected_total.max(written));
    Ok(final_path)
}
