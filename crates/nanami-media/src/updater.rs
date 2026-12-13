use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::io::Write;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Debug)]
pub struct AppUpdaterConfig {
    pub app_name: String,
    pub current_version: String,
    pub latest_tag: String,
    pub exe_asset_name: String,
    pub rotator_tag: String,
    pub rotator_exe_asset_name: String,
    pub repo: String,
}

impl AppUpdaterConfig {
    pub fn meta_url_for(&self, tag: &str) -> String {
        format!(
            "https://github.com/{}/releases/download/{}/update.json",
            self.repo, tag
        )
    }

    pub fn exe_url_for(&self, tag: &str, asset: &str) -> String {
        format!(
            "https://github.com/{}/releases/download/{}/{}",
            self.repo, tag, asset
        )
    }

    pub fn releases_url_for(&self, tag: &str) -> String {
        format!("https://github.com/{}/releases/tag/{}", self.repo, tag)
    }

    pub fn is_rotator_build(&self) -> bool {
        self.current_version.to_ascii_lowercase().contains("-rotator.")
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteUpdateMeta {
    version: String,
    #[serde(default)]
    tag: String,
    #[serde(default)]
    sha256: String,
    #[serde(default)]
    exe_size: u64,
    #[serde(default)]
    headline: Option<String>,
    #[serde(default)]
    notes: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub tag: String,
    pub channel: String,
    pub sha256: String,
    pub exe_size: u64,
    pub asset_name: String,
    pub download_url: String,
    pub release_url: String,
    pub headline: Option<String>,
    pub notes: Vec<String>,
}

fn parse_semver(raw: &str) -> Option<(u64, u64, u64, u8, u64)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let without_build = trimmed.split('+').next()?.trim();
    let mut split_pre = without_build.splitn(2, '-');
    let core = split_pre.next()?.trim();
    let pre = split_pre.next().map(str::trim).filter(|s| !s.is_empty());

    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;

    let (is_stable, pre_num) = match pre {
        None => (1u8, 0u64),
        Some(p) => {
            let num = p
                .rsplit(['.', '-', '_'])
                .find_map(|tok| tok.parse::<u64>().ok())
                .unwrap_or(0);
            (0u8, num)
        }
    };
    Some((major, minor, patch, is_stable, pre_num))
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    match (parse_semver(latest), parse_semver(current)) {
        (Some(l), Some(c)) => l.cmp(&c) == Ordering::Greater,
        _ => false,
    }
}

fn is_valid_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

struct StreamingSha256 {
    h: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_bytes: u64,
}

impl StreamingSha256 {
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

    fn new() -> Self {
        Self {
            h: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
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
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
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

pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = StreamingSha256::new();
    hasher.update(data);
    hasher.finalize_hex()
}

async fn fetch_channel_meta(
    cfg: &AppUpdaterConfig,
    tag: &str,
    asset: &str,
    channel: &str,
) -> Result<UpdateCheckResult, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent(format!("{}/{}", cfg.app_name, cfg.current_version))
        .build()
        .map_err(|e| format!("Updater HTTP error: {e}"))?;

    let resp = client
        .get(cfg.meta_url_for(tag))
        .send()
        .await
        .map_err(|e| format!("Could not check updates: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Update server returned HTTP {}", resp.status()));
    }
    let meta: RemoteUpdateMeta = resp
        .json()
        .await
        .map_err(|e| format!("Invalid update metadata: {e}"))?;
    let latest = meta.version.trim().to_string();
    let has_update = is_newer_version(&latest, &cfg.current_version);
    let resolved_tag = if meta.tag.is_empty() {
        tag.to_string()
    } else {
        meta.tag
    };
    Ok(UpdateCheckResult {
        current_version: cfg.current_version.clone(),
        latest_version: latest,
        has_update,
        tag: resolved_tag.clone(),
        channel: channel.to_string(),
        sha256: meta.sha256.trim().to_lowercase(),
        exe_size: meta.exe_size,
        asset_name: asset.to_string(),
        download_url: cfg.exe_url_for(tag, asset),
        release_url: cfg.releases_url_for(&resolved_tag),
        headline: meta.headline,
        notes: meta.notes,
    })
}

pub async fn check_for_update(cfg: &AppUpdaterConfig) -> Result<UpdateCheckResult, String> {
    if cfg.is_rotator_build() && !cfg.rotator_tag.is_empty() {
        let stable = fetch_channel_meta(cfg, &cfg.latest_tag, &cfg.exe_asset_name, "stable").await;
        let rotator =
            fetch_channel_meta(cfg, &cfg.rotator_tag, &cfg.rotator_exe_asset_name, "rotator").await;
        return match (stable, rotator) {
            (Ok(s), Ok(r)) => {
                if is_newer_version(&s.latest_version, &r.latest_version) {
                    Ok(s)
                } else {
                    Ok(r)
                }
            }
            (Ok(s), Err(_)) => Ok(s),
            (Err(_), Ok(r)) => Ok(r),
            (Err(e), Err(_)) => Err(e),
        };
    }
    fetch_channel_meta(cfg, &cfg.latest_tag, &cfg.exe_asset_name, "stable").await
}

pub async fn check_for_rotator_update(cfg: &AppUpdaterConfig) -> Result<UpdateCheckResult, String> {
    fetch_channel_meta(cfg, &cfg.rotator_tag, &cfg.rotator_exe_asset_name, "rotator").await
}

pub async fn download_verified_installer(
    cfg: &AppUpdaterConfig,
    expected_sha256: &str,
    download_url: Option<&str>,
    asset_name: Option<&str>,
    app: Option<&AppHandle>,
) -> Result<PathBuf, String> {
    if !is_valid_sha256_hex(expected_sha256) {
        return Err("Missing or invalid SHA-256 checksum for installer.".into());
    }
    let url = download_url
        .filter(|u| u.starts_with("https://github.com/"))
        .map(String::from)
        .unwrap_or_else(|| cfg.exe_url_for(&cfg.latest_tag, &cfg.exe_asset_name));
    let file_name = asset_name
        .filter(|a| !a.trim().is_empty() && !a.contains(['/', '\\', ':']))
        .unwrap_or(&cfg.exe_asset_name);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
        .user_agent(format!("{}/{}", cfg.app_name, cfg.current_version))
        .build()
        .map_err(|e| format!("Download HTTP error: {e}"))?;

    let mut resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Failed to download installer: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Installer download returned HTTP {}", resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let dest = std::env::temp_dir().join(file_name);
    let tmp = std::env::temp_dir().join(format!("{file_name}.part"));
    let _ = std::fs::remove_file(&tmp);

    let mut file =
        std::fs::File::create(&tmp).map_err(|e| format!("Could not create temp installer: {e}"))?;
    let mut hasher = StreamingSha256::new();
    let mut written: u64 = 0;
    let mut last_pct: i32 = -1;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Failed while reading installer: {e}"))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("Failed writing installer: {e}"))?;
        hasher.update(&chunk);
        written += chunk.len() as u64;
        if total > 0 {
            let pct = ((written as f64 / total as f64) * 100.0).clamp(0.0, 99.0) as i32;
            if pct != last_pct && (pct % 4 == 0 || pct >= 99) {
                last_pct = pct;
                if let Some(a) = app {
                    let _ = a.emit(
                        "updater:progress",
                        serde_json::json!({ "percent": pct, "bytes": written, "total": total }),
                    );
                }
            }
        }
    }
    file.flush()
        .map_err(|e| format!("Failed flushing installer: {e}"))?;
    drop(file);

    let actual_sha = hasher.finalize_hex();
    if !actual_sha.eq_ignore_ascii_case(expected_sha256) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!(
            "Installer SHA-256 mismatch! Expected {expected_sha256}, got {actual_sha}."
        ));
    }
    let _ = std::fs::remove_file(&dest);
    std::fs::rename(&tmp, &dest)
        .or_else(|_| std::fs::copy(&tmp, &dest).map(|_| ()))
        .map_err(|e| format!("Could not stage verified installer: {e}"))?;
    let _ = std::fs::remove_file(&tmp);
    if let Some(a) = app {
        let _ = a.emit(
            "updater:progress",
            serde_json::json!({ "percent": 100, "bytes": written, "total": total.max(written) }),
        );
    }
    Ok(dest)
}

#[cfg(target_os = "windows")]
pub fn launch_installer_and_exit(installer_path: &PathBuf) -> Result<(), String> {
    let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
    let pid = std::process::id();
    let script = format!(
        "Start-Sleep -Milliseconds 700; \
         try {{ Wait-Process -Id {pid} -Timeout 12 -ErrorAction SilentlyContinue }} catch {{}}; \
         $p = Start-Process -FilePath '{installer}' -ArgumentList '/S' -Wait -PassThru; \
         if ($p.ExitCode -eq 0 -and (Test-Path '{exe}')) {{ Start-Process -FilePath '{exe}' }}",
        pid = pid,
        installer = installer_path.display().to_string().replace('\'', "''"),
        exe = exe_path.display().to_string().replace('\'', "''"),
    );
    std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script])
        .spawn()
        .map_err(|e| format!("Could not launch updater helper: {e}"))?;
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn launch_installer_and_exit(_installer_path: &PathBuf) -> Result<(), String> {
    Err("Silent NSIS installer is only supported on Windows.".into())
}

#[cfg(test)]
mod tests {
    use super::{is_newer_version, sha256_hex};

    #[test]
    fn semver_handles_rotator_prereleases() {
        assert!(is_newer_version("1.0.0-rotator.27", "1.0.0-rotator.26"));
        assert!(!is_newer_version("1.0.0-rotator.26", "1.0.0-rotator.26"));
        assert!(is_newer_version("1.0.0", "1.0.0-rotator.26"));
        assert!(!is_newer_version("1.0.0-rotator.26", "1.0.0"));
        assert!(is_newer_version("1.1.0-rotator.1", "1.0.0"));
    }

    #[test]
    fn streaming_sha256_matches_known_vector() {
        assert_eq!(
            sha256_hex(b"hello world"),
            "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9"
        );
    }
}
