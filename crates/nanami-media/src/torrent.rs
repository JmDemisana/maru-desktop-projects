use axum::body::Body;
use axum::extract::{Path as AxumPath, State as AxumState};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use librqbit::api::TorrentIdOrHash;
use librqbit::{AddTorrent, AddTorrentOptions, Api, Session, SessionOptions};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::sync::{Mutex, Notify};
use tokio_util::io::ReaderStream;

const VIDEO_EXTS: &[&str] = &["mkv", "mp4", "webm", "m4v", "avi", "ts", "mov"];
const MIN_FREE_DISK_BYTES: u64 = 256 * 1024 * 1024;

fn shared_download_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let built = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("Download HTTP client error: {e}"))?;
    Ok(CLIENT.get_or_init(|| built))
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveStreamInfo {
    pub torrent_id: usize,
    pub file_idx: usize,
    pub stream_url: String,
    pub file_name: String,
    pub file_size: u64,
}

#[derive(Clone, Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ActiveStreamStats {
    pub progress_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub download_speed_mbps: f64,
    pub peers: usize,
    pub state: String,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub bytes: u64,
    pub total: u64,
    pub speed_bps: u64,
    pub peers: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadItem {
    pub key: String,
    pub series_id: String,
    pub title: String,
    pub kind: String,
    pub poster: Option<String>,
    pub season: Option<i32>,
    pub episode: Option<i32>,
    pub episode_title: Option<String>,
    /// QUEUED | DOWNLOADING | PAUSED | WAITING_FOR_NETWORK | COMPLETE | FAILED | CANCELLED
    pub state: String,
    pub message: Option<String>,
    pub file_path: Option<String>,
    pub progress: Option<DownloadProgress>,
    pub covered_episodes: Vec<i32>,
    pub segment_label: Option<String>,
    pub source_key: Option<String>,
    pub requested_at: u64,
    #[serde(default)]
    pub metadata: serde_json::Value,
    #[serde(default)]
    pub magnet_uri: Option<String>,
    #[serde(default)]
    pub direct_url: Option<String>,
    #[serde(default)]
    pub preferred_file_idx: Option<usize>,
    #[serde(default)]
    pub filename_hint: Option<String>,
}

struct ActiveStreamMeta {
    torrent_id: usize,
    magnet_uri: String,
    file_idx: usize,
    file_name: String,
}

struct EngineInner {
    session: Arc<Session>,
    api: Api,
    http_port: u16,
    active_stream: Option<ActiveStreamMeta>,
    vault_dir: PathBuf,
    downloads: Vec<DownloadItem>,
    app: Option<AppHandle>,
}

pub struct TorrentEngine {
    cache_dir: PathBuf,
    vault_dir: PathBuf,
    inner: Arc<Mutex<Option<EngineInner>>>,
    stream_gen: Arc<AtomicU64>,
    queue_notify: Arc<Notify>,
    app_handle: Arc<std::sync::Mutex<Option<AppHandle>>>,
}

enum DownloadOutcome {
    Complete(PathBuf, u64),
    Paused,
    Cancelled,
    WaitingForNetwork(String),
    Failed(String),
}

fn sanitize_key(key: &str) -> String {
    key.replace([':', '/', '\\', '*', '?', '"', '<', '>', '|'], "_")
}

fn emit_downloads_snapshot(app: Option<&AppHandle>, downloads: &[DownloadItem]) {
    if let Some(a) = app {
        let _ = a.emit("vault:downloads-updated", downloads);
    }
}

fn check_free_disk_space(dir: &Path, needed_bytes: u64) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    unsafe {
        use windows::core::PCWSTR;
        use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let _ = std::fs::create_dir_all(dir);
        let wide: Vec<u16> = dir
            .to_string_lossy()
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let mut free_avail: u64 = 0;
        if GetDiskFreeSpaceExW(
            PCWSTR::from_raw(wide.as_ptr()),
            Some(&mut free_avail),
            None,
            None,
        )
        .is_ok()
        {
            let required = needed_bytes.saturating_add(MIN_FREE_DISK_BYTES);
            if free_avail < required {
                let free_mb = free_avail / (1024 * 1024);
                let req_mb = required / (1024 * 1024);
                return Err(format!(
                    "Not enough free disk space ({free_mb} MB free, need at least {req_mb} MB)."
                ));
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (dir, needed_bytes);
    }
    Ok(())
}

async fn has_internet_connectivity() -> bool {
    let Ok(client) = shared_download_client() else {
        return false;
    };
    let probes = [
        "https://1.1.1.1/cdn-cgi/trace",
        "https://connectivitycheck.gstatic.com/generate_204",
    ];
    for url in probes {
        if let Ok(Ok(resp)) =
            tokio::time::timeout(Duration::from_secs(4), client.get(url).send()).await
        {
            if resp.status().as_u16() < 500 {
                return true;
            }
        }
    }
    false
}

impl TorrentEngine {
    pub fn new(app_data_dir: PathBuf) -> Self {
        let cache_dir = app_data_dir.join("stream_cache");
        let vault_dir = app_data_dir.join("offline_vault");
        Self {
            cache_dir,
            vault_dir,
            inner: Arc::new(Mutex::new(None)),
            stream_gen: Arc::new(AtomicU64::new(0)),
            queue_notify: Arc::new(Notify::new()),
            app_handle: Arc::new(std::sync::Mutex::new(None)),
        }
    }

    pub fn attach_app(&self, app: AppHandle) {
        if let Ok(mut guard) = self.app_handle.lock() {
            *guard = Some(app.clone());
        }
        let inner = self.inner.clone();
        tauri::async_runtime::spawn(async move {
            if let Some(eng) = inner.lock().await.as_mut() {
                eng.app = Some(app);
            }
        });
    }

    pub fn vault_dir_path(&self) -> PathBuf {
        let _ = std::fs::create_dir_all(&self.vault_dir);
        self.vault_dir.clone()
    }

    async fn ensure_started(&self) -> Result<(), String> {
        let mut guard = self.inner.lock().await;
        if guard.is_some() {
            return Ok(());
        }
        let _ = std::fs::create_dir_all(&self.cache_dir);
        let _ = std::fs::create_dir_all(&self.vault_dir);

        let mut opts = SessionOptions::default();
        opts.fastresume = true;
        opts.persistence = None;

        let session = Session::new_with_opts(self.cache_dir.clone(), opts)
            .await
            .map_err(|e| format!("Could not start torrent engine: {e}"))?;
        let api = Api::new(session.clone(), None);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Could not bind local streaming server: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Could not read streaming port: {e}"))?
            .port();
        let router = Router::new()
            .route("/torrents/{id}/stream/{file_id}", get(handle_stream_request))
            .with_state(api.clone());
        tokio::spawn(async move {
            let _ = axum::serve(listener, router).await;
        });

        let mut downloads = load_vault_index(&self.vault_dir);
        let mut has_pending = false;
        for d in &mut downloads {
            if d.state == "DOWNLOADING" || d.state == "QUEUED" {
                if d.direct_url.is_some() || d.magnet_uri.is_some() {
                    d.state = "WAITING_FOR_NETWORK".into();
                    d.message = Some("Resuming automatically when connected…".into());
                    has_pending = true;
                } else {
                    d.state = "FAILED".into();
                    d.message = Some("Download interrupted. Click Retry to start again.".into());
                }
            } else if d.state == "WAITING_FOR_NETWORK" {
                has_pending = true;
            } else if d.state == "COMPLETE" {
                let valid = d
                    .file_path
                    .as_deref()
                    .map(|p| Path::new(p).is_file())
                    .unwrap_or(false);
                if !valid {
                    d.state = "FAILED".into();
                    d.message = Some("Saved file missing on disk.".into());
                }
            }
        }
        let _ = save_vault_index(&self.vault_dir, &downloads);

        let app = self.app_handle.lock().ok().and_then(|g| g.clone());
        *guard = Some(EngineInner {
            session,
            api,
            http_port: port,
            active_stream: None,
            vault_dir: self.vault_dir.clone(),
            downloads,
            app,
        });
        drop(guard);

        // Spawn single-concurrency download queue processor + disconnect auto-resume monitor
        let worker_inner = self.inner.clone();
        let worker_vault = self.vault_dir.clone();
        let worker_notify = self.queue_notify.clone();
        tokio::spawn(async move {
            run_download_queue_worker(worker_inner, worker_vault, worker_notify).await;
        });

        let monitor_inner = self.inner.clone();
        let monitor_notify = self.queue_notify.clone();
        tokio::spawn(async move {
            run_network_resume_monitor(monitor_inner, monitor_notify).await;
        });

        if has_pending {
            self.queue_notify.notify_one();
        }
        Ok(())
    }

    pub async fn start_stream(
        &self,
        magnet_uri: String,
        preferred_file_idx: Option<usize>,
        filename_hint: Option<String>,
        season: Option<i32>,
        episode: Option<i32>,
    ) -> Result<ActiveStreamInfo, String> {
        self.ensure_started().await?;
        let my_gen = self.stream_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let (api, session, port, prev_id) = {
            let mut guard = self.inner.lock().await;
            let eng = guard.as_mut().ok_or("Torrent engine unavailable")?;
            (
                eng.api.clone(),
                eng.session.clone(),
                eng.http_port,
                eng.active_stream.take().map(|m| m.torrent_id),
            )
        };

        if let Some(old_id) = prev_id {
            let _ = session.delete(TorrentIdOrHash::Id(old_id), true).await;
        }

        let list_opts = AddTorrentOptions {
            list_only: true,
            ..Default::default()
        };
        let listed = api
            .api_add_torrent(AddTorrent::from_url(&magnet_uri), Some(list_opts))
            .await
            .map_err(|e| format!("Could not resolve torrent metadata: {e}"))?;

        if self.stream_gen.load(Ordering::SeqCst) != my_gen {
            return Err("Stream cancelled.".into());
        }

        let files = listed.details.files.unwrap_or_default();
        let chosen_idx = choose_video_file_index(
            &files
                .iter()
                .map(|f| (f.name.as_str(), f.length))
                .collect::<Vec<_>>(),
            preferred_file_idx,
            filename_hint.as_deref(),
            season,
            episode,
        )?;
        let chosen_name = files
            .get(chosen_idx)
            .map(|f| f.name.clone())
            .unwrap_or_else(|| "video.mkv".into());
        let chosen_size = files.get(chosen_idx).map(|f| f.length).unwrap_or(0);

        let add_opts = AddTorrentOptions {
            overwrite: true,
            only_files: Some(vec![chosen_idx]),
            ..Default::default()
        };
        let added = api
            .api_add_torrent(AddTorrent::from_url(&magnet_uri), Some(add_opts))
            .await
            .map_err(|e| format!("Could not start torrent stream: {e}"))?;
        let torrent_id = added
            .id
            .ok_or_else(|| "Torrent engine did not return a stream ID.".to_string())?;

        if self.stream_gen.load(Ordering::SeqCst) != my_gen {
            let _ = session.delete(TorrentIdOrHash::Id(torrent_id), true).await;
            return Err("Stream cancelled.".into());
        }

        {
            let mut guard = self.inner.lock().await;
            if let Some(eng) = guard.as_mut() {
                if self.stream_gen.load(Ordering::SeqCst) != my_gen {
                    drop(guard);
                    let _ = session.delete(TorrentIdOrHash::Id(torrent_id), true).await;
                    return Err("Stream cancelled.".into());
                }
                eng.active_stream = Some(ActiveStreamMeta {
                    torrent_id,
                    magnet_uri,
                    file_idx: chosen_idx,
                    file_name: chosen_name.clone(),
                });
            }
        }

        Ok(ActiveStreamInfo {
            torrent_id,
            file_idx: chosen_idx,
            stream_url: format!("http://127.0.0.1:{port}/torrents/{torrent_id}/stream/{chosen_idx}"),
            file_name: chosen_name,
            file_size: chosen_size,
        })
    }

    pub async fn stop_stream(&self) -> Result<(), String> {
        self.stream_gen.fetch_add(1, Ordering::SeqCst);
        let (session, prev_id) = {
            let mut guard = self.inner.lock().await;
            let Some(eng) = guard.as_mut() else {
                return Ok(());
            };
            (eng.session.clone(), eng.active_stream.take().map(|m| m.torrent_id))
        };
        if let Some(id) = prev_id {
            let _ = session.delete(TorrentIdOrHash::Id(id), true).await;
        }
        Ok(())
    }

    /// Promotes the active torrent stream into an offline download without colliding on librqbit's
    /// duplicate infohash restriction, preserving already-downloaded cache files when present.
    pub async fn promote_active_stream_to_download(
        &self,
        mut item: DownloadItem,
    ) -> Result<DownloadItem, String> {
        self.ensure_started().await?;
        let (session, active_meta) = {
            let mut guard = self.inner.lock().await;
            let eng = guard.as_mut().ok_or("Torrent engine unavailable")?;
            (eng.session.clone(), eng.active_stream.take())
        };
        if let Some(meta) = active_meta {
            self.stream_gen.fetch_add(1, Ordering::SeqCst);
            // Remove from session while keeping cached file on disk briefly so we can move into staging
            let _ = session.delete(TorrentIdOrHash::Id(meta.torrent_id), false).await;
            let safe_key = sanitize_key(&item.key);
            let staging = self.vault_dir.join(format!(".dl_{safe_key}"));
            let _ = std::fs::create_dir_all(&staging);
            let cached_file = self.cache_dir.join(&meta.file_name);
            if cached_file.is_file() {
                let target = staging.join(&meta.file_name);
                if let Some(parent) = target.parent() {
                    let _ = std::fs::create_dir_all(parent);
                }
                let _ = std::fs::rename(&cached_file, &target);
            }
            item.magnet_uri = Some(meta.magnet_uri.clone());
            item.preferred_file_idx = Some(meta.file_idx);
            item.filename_hint = Some(meta.file_name.clone());
            return self
                .start_download(
                    item,
                    Some(meta.magnet_uri),
                    None,
                    Some(meta.file_idx),
                    Some(meta.file_name),
                )
                .await;
        }
        let magnet = item.magnet_uri.clone();
        let direct = item.direct_url.clone();
        let fidx = item.preferred_file_idx;
        let fhint = item.filename_hint.clone();
        self.start_download(item, magnet, direct, fidx, fhint).await
    }

    pub async fn stream_stats(&self, torrent_id: usize) -> Result<ActiveStreamStats, String> {
        let api = {
            let guard = self.inner.lock().await;
            let eng = guard.as_ref().ok_or("Torrent engine not started")?;
            eng.api.clone()
        };
        let stats = api
            .api_stats_v1(TorrentIdOrHash::Id(torrent_id))
            .map_err(|e| format!("Stats unavailable: {e}"))?;
        let total = stats.total_bytes.max(1);
        let pct = ((stats.progress_bytes as f64 / total as f64) * 100.0).clamp(0.0, 100.0);
        let (speed_mbps, peers) = stats
            .live
            .as_ref()
            .map(|l| (l.download_speed.mbps, l.snapshot.peer_stats.live as usize))
            .unwrap_or((0.0, 0));
        Ok(ActiveStreamStats {
            progress_bytes: stats.progress_bytes,
            total_bytes: stats.total_bytes,
            percent: pct,
            download_speed_mbps: speed_mbps,
            peers,
            state: format!("{:?}", stats.state),
            error: stats.error,
        })
    }

    pub async fn list_downloads(&self) -> Result<Vec<DownloadItem>, String> {
        self.ensure_started().await?;
        let guard = self.inner.lock().await;
        Ok(guard
            .as_ref()
            .map(|e| e.downloads.clone())
            .unwrap_or_default())
    }

    pub async fn get_completed_file(
        &self,
        key: &str,
        series_id: &str,
        season: Option<i32>,
        episode: Option<i32>,
    ) -> Result<Option<DownloadItem>, String> {
        self.ensure_started().await?;
        let guard = self.inner.lock().await;
        let Some(eng) = guard.as_ref() else {
            return Ok(None);
        };
        let has_file = |d: &DownloadItem| {
            d.file_path
                .as_deref()
                .map(|p| Path::new(p).is_file())
                .unwrap_or(false)
        };
        if let Some(exact) = eng
            .downloads
            .iter()
            .find(|d| d.key == key && d.state == "COMPLETE" && has_file(d))
        {
            return Ok(Some(exact.clone()));
        }
        if let Some(ep) = episode {
            if !series_id.is_empty() {
                if let Some(multi) = eng.downloads.iter().find(|d| {
                    d.state == "COMPLETE"
                        && d.series_id == series_id
                        && (season.is_none() || d.season == season)
                        && d.covered_episodes.contains(&ep)
                        && has_file(d)
                }) {
                    return Ok(Some(multi.clone()));
                }
            }
        }
        Ok(None)
    }

    pub async fn start_download(
        &self,
        mut item: DownloadItem,
        magnet_uri: Option<String>,
        direct_url: Option<String>,
        preferred_file_idx: Option<usize>,
        filename_hint: Option<String>,
    ) -> Result<DownloadItem, String> {
        self.ensure_started().await?;
        check_free_disk_space(&self.vault_dir, 0)?;

        item.magnet_uri = magnet_uri.or(item.magnet_uri);
        item.direct_url = direct_url.or(item.direct_url);
        item.preferred_file_idx = preferred_file_idx.or(item.preferred_file_idx);
        item.filename_hint = filename_hint.or(item.filename_hint);
        if item.magnet_uri.is_none() && item.direct_url.is_none() {
            return Err("No downloadable stream URL or magnet provided.".into());
        }

        {
            let mut guard = self.inner.lock().await;
            let eng = guard.as_mut().ok_or("Torrent engine unavailable")?;
            if let (Some(src_key), Some(s), Some(ep)) =
                (item.source_key.as_deref(), item.season, item.episode)
            {
                if let Some(existing) = eng.downloads.iter_mut().find(|d| {
                    d.state == "COMPLETE"
                        && d.series_id == item.series_id
                        && d.season == Some(s)
                        && d.source_key.as_deref() == Some(src_key)
                }) {
                    if let Some(base_ep) = existing.episode {
                        if !existing.covered_episodes.contains(&base_ep) {
                            existing.covered_episodes.push(base_ep);
                        }
                    }
                    if !existing.covered_episodes.contains(&ep) {
                        existing.covered_episodes.push(ep);
                    }
                    existing.covered_episodes.sort();
                    existing.covered_episodes.dedup();
                    let cloned = existing.clone();
                    let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
                    emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
                    return Ok(cloned);
                }
            }
            if let Some(existing) = eng.downloads.iter().find(|d| {
                d.key == item.key && (d.state == "DOWNLOADING" || d.state == "QUEUED")
            }) {
                return Ok(existing.clone());
            }
            item.state = "QUEUED".into();
            item.message = Some("Queued for download…".into());
            eng.downloads.retain(|d| d.key != item.key);
            eng.downloads.push(item.clone());
            let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
            emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
        }

        self.queue_notify.notify_one();
        Ok(item)
    }

    pub async fn pause_download(&self, key: &str) -> Result<bool, String> {
        self.ensure_started().await?;
        let mut guard = self.inner.lock().await;
        let eng = guard.as_mut().ok_or("Vault unavailable")?;
        if let Some(d) = eng.downloads.iter_mut().find(|d| d.key == key) {
            if matches!(
                d.state.as_str(),
                "DOWNLOADING" | "QUEUED" | "WAITING_FOR_NETWORK"
            ) {
                d.state = "PAUSED".into();
                d.message = Some("Paused. Progress preserved.".into());
                if let Some(p) = d.progress.as_mut() {
                    p.speed_bps = 0;
                    p.peers = 0;
                }
                let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
                emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub async fn resume_download(&self, key: &str) -> Result<bool, String> {
        self.ensure_started().await?;
        let changed = {
            let mut guard = self.inner.lock().await;
            let eng = guard.as_mut().ok_or("Vault unavailable")?;
            if let Some(d) = eng.downloads.iter_mut().find(|d| d.key == key) {
                if matches!(
                    d.state.as_str(),
                    "PAUSED" | "WAITING_FOR_NETWORK" | "FAILED" | "CANCELLED"
                ) && (d.direct_url.is_some() || d.magnet_uri.is_some())
                {
                    d.state = "QUEUED".into();
                    d.message = Some("Queued to resume…".into());
                    let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
                    emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
                    true
                } else {
                    false
                }
            } else {
                false
            }
        };
        if changed {
            self.queue_notify.notify_one();
        }
        Ok(changed)
    }

    pub async fn resume_all_downloads(&self) -> Result<usize, String> {
        self.ensure_started().await?;
        let count = {
            let mut guard = self.inner.lock().await;
            let eng = guard.as_mut().ok_or("Vault unavailable")?;
            let mut resumed = 0usize;
            for d in &mut eng.downloads {
                if matches!(d.state.as_str(), "PAUSED" | "WAITING_FOR_NETWORK" | "FAILED")
                    && (d.direct_url.is_some() || d.magnet_uri.is_some())
                {
                    d.state = "QUEUED".into();
                    d.message = Some("Queued to resume…".into());
                    resumed += 1;
                }
            }
            if resumed > 0 {
                let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
                emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
            }
            resumed
        };
        if count > 0 {
            self.queue_notify.notify_one();
        }
        Ok(count)
    }

    pub async fn cancel_download(&self, key: &str) -> Result<bool, String> {
        self.ensure_started().await?;
        let mut guard = self.inner.lock().await;
        let eng = guard.as_mut().ok_or("Vault unavailable")?;
        if let Some(pos) = eng.downloads.iter().position(|d| d.key == key) {
            let was_active = eng.downloads[pos].state == "DOWNLOADING";
            if was_active {
                eng.downloads[pos].state = "CANCELLED".into();
                eng.downloads[pos].message = Some("Cancelling…".into());
                let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
                emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
                return Ok(true);
            }
            let removed = eng.downloads.remove(pos);
            cleanup_staging_files(&eng.vault_dir, &removed.key, removed.file_path.as_deref());
            let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
            emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
            return Ok(true);
        }
        Ok(false)
    }

    pub async fn delete_download(&self, key: &str) -> Result<bool, String> {
        self.ensure_started().await?;
        let mut guard = self.inner.lock().await;
        let eng = guard.as_mut().ok_or("Vault unavailable")?;
        if let Some(pos) = eng.downloads.iter().position(|d| d.key == key) {
            let removed = eng.downloads.remove(pos);
            cleanup_staging_files(&eng.vault_dir, &removed.key, removed.file_path.as_deref());
            let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
            emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
            return Ok(true);
        }
        Ok(false)
    }

    pub async fn delete_series_downloads(&self, series_id: &str) -> Result<usize, String> {
        self.ensure_started().await?;
        let mut guard = self.inner.lock().await;
        let eng = guard.as_mut().ok_or("Vault unavailable")?;
        let mut removed_count = 0usize;
        let vault_dir = eng.vault_dir.clone();
        eng.downloads.retain(|d| {
            if d.series_id == series_id {
                cleanup_staging_files(&vault_dir, &d.key, d.file_path.as_deref());
                removed_count += 1;
                false
            } else {
                true
            }
        });
        let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
        emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
        Ok(removed_count)
    }
}

fn cleanup_staging_files(vault_dir: &Path, key: &str, final_path: Option<&str>) {
    if let Some(path) = final_path {
        let _ = std::fs::remove_file(path);
    }
    let safe = sanitize_key(key);
    let _ = std::fs::remove_dir_all(vault_dir.join(format!(".dl_{safe}")));
    for ext in VIDEO_EXTS {
        let _ = std::fs::remove_file(vault_dir.join(format!("{safe}.{ext}.part")));
    }
    let _ = std::fs::remove_file(vault_dir.join(format!("{safe}.part")));
}

async fn run_network_resume_monitor(
    inner: Arc<Mutex<Option<EngineInner>>>,
    notify: Arc<Notify>,
) {
    loop {
        tokio::time::sleep(Duration::from_secs(8)).await;
        let has_waiting = {
            let guard = inner.lock().await;
            guard
                .as_ref()
                .map(|e| e.downloads.iter().any(|d| d.state == "WAITING_FOR_NETWORK"))
                .unwrap_or(false)
        };
        if !has_waiting {
            continue;
        }
        if has_internet_connectivity().await {
            let mut changed = false;
            {
                let mut guard = inner.lock().await;
                if let Some(eng) = guard.as_mut() {
                    for d in &mut eng.downloads {
                        if d.state == "WAITING_FOR_NETWORK"
                            && (d.direct_url.is_some() || d.magnet_uri.is_some())
                        {
                            d.state = "QUEUED".into();
                            d.message = Some("Connection restored · Resuming…".into());
                            changed = true;
                        }
                    }
                    if changed {
                        let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
                        emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
                    }
                }
            }
            if changed {
                notify.notify_one();
            }
        }
    }
}

async fn run_download_queue_worker(
    inner: Arc<Mutex<Option<EngineInner>>>,
    vault_dir: PathBuf,
    notify: Arc<Notify>,
) {
    loop {
        let next_job = {
            let mut guard = inner.lock().await;
            let Some(eng) = guard.as_mut() else {
                break;
            };
            if let Some(d) = eng.downloads.iter_mut().find(|d| d.state == "QUEUED") {
                d.state = "DOWNLOADING".into();
                d.message = Some("Connecting to source…".into());
                let cloned = d.clone();
                let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
                emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
                Some(cloned)
            } else {
                None
            }
        };

        let Some(job) = next_job else {
            notify.notified().await;
            continue;
        };

        let outcome = if let Some(url) = job.direct_url.as_deref() {
            download_direct_to_vault(&vault_dir, &job.key, url, inner.clone()).await
        } else if let Some(magnet) = job.magnet_uri.as_deref() {
            download_torrent_to_vault(
                inner.clone(),
                &vault_dir,
                &job.key,
                magnet,
                job.preferred_file_idx,
                job.filename_hint.as_deref(),
                job.season,
                job.episode,
            )
            .await
        } else {
            DownloadOutcome::Failed("No downloadable stream URL or magnet provided.".into())
        };

        let mut guard = inner.lock().await;
        if let Some(eng) = guard.as_mut() {
            match outcome {
                DownloadOutcome::Complete(saved_path, size) => {
                    if let Some(entry) = eng.downloads.iter_mut().find(|d| d.key == job.key) {
                        entry.state = "COMPLETE".into();
                        entry.message = None;
                        entry.file_path = Some(saved_path.to_string_lossy().into_owned());
                        entry.progress = Some(DownloadProgress {
                            bytes: size,
                            total: size,
                            speed_bps: 0,
                            peers: 0,
                        });
                    }
                }
                DownloadOutcome::Paused => {
                    if let Some(entry) = eng.downloads.iter_mut().find(|d| d.key == job.key) {
                        entry.state = "PAUSED".into();
                        entry.message = Some("Paused. Progress preserved.".into());
                        if let Some(p) = entry.progress.as_mut() {
                            p.speed_bps = 0;
                            p.peers = 0;
                        }
                    }
                }
                DownloadOutcome::Cancelled => {
                    eng.downloads.retain(|d| d.key != job.key);
                    cleanup_staging_files(&eng.vault_dir, &job.key, None);
                }
                DownloadOutcome::WaitingForNetwork(reason) => {
                    if let Some(entry) = eng.downloads.iter_mut().find(|d| d.key == job.key) {
                        if entry.state == "DOWNLOADING" {
                            entry.state = "WAITING_FOR_NETWORK".into();
                            entry.message = Some(reason);
                            if let Some(p) = entry.progress.as_mut() {
                                p.speed_bps = 0;
                                p.peers = 0;
                            }
                        }
                    }
                    // Also move queued batch siblings cleanly to WAITING_FOR_NETWORK so disconnects never fail-cascade!
                    for d in &mut eng.downloads {
                        if d.state == "QUEUED" {
                            d.state = "WAITING_FOR_NETWORK".into();
                            d.message = Some("Waiting for internet (auto-resumes)…".into());
                        }
                    }
                }
                DownloadOutcome::Failed(err) => {
                    if let Some(entry) = eng.downloads.iter_mut().find(|d| d.key == job.key) {
                        if entry.state == "DOWNLOADING" {
                            entry.state = "FAILED".into();
                            entry.message = Some(err);
                            if let Some(p) = entry.progress.as_mut() {
                                p.speed_bps = 0;
                                p.peers = 0;
                            }
                        }
                    }
                }
            }
            let _ = save_vault_index(&eng.vault_dir, &eng.downloads);
            emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
        }
    }
}

fn infer_direct_ext(url: &str, content_type: Option<&str>) -> &'static str {
    let lower_path = url.split('?').next().unwrap_or(url).to_lowercase();
    for ext in VIDEO_EXTS {
        if lower_path.ends_with(&format!(".{ext}")) {
            return ext;
        }
    }
    if let Some(ct) = content_type {
        let ct_l = ct.to_lowercase();
        if ct_l.contains("matroska") {
            return "mkv";
        }
        if ct_l.contains("webm") {
            return "webm";
        }
    }
    "mp4"
}

async fn current_item_state(inner: &Arc<Mutex<Option<EngineInner>>>, key: &str) -> Option<String> {
    let guard = inner.lock().await;
    guard
        .as_ref()
        .and_then(|e| e.downloads.iter().find(|d| d.key == key).map(|d| d.state.clone()))
}

async fn download_direct_to_vault(
    vault_dir: &Path,
    key: &str,
    url: &str,
    inner_arc: Arc<Mutex<Option<EngineInner>>>,
) -> DownloadOutcome {
    let client = match shared_download_client() {
        Ok(c) => c,
        Err(e) => return DownloadOutcome::Failed(e),
    };
    let safe_key = sanitize_key(key);
    let initial_ext = infer_direct_ext(url, None);
    let part_path = vault_dir.join(format!("{safe_key}.{initial_ext}.part"));
    let existing_len = std::fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);

    let mut req = client.get(url);
    if existing_len > 0 {
        req = req.header(header::RANGE, format!("bytes={existing_len}-"));
    }

    let mut resp = match tokio::time::timeout(Duration::from_secs(20), req.send()).await {
        Ok(Ok(r)) => r,
        Ok(Err(e)) => {
            if e.is_connect() || e.is_timeout() || e.is_request() || !has_internet_connectivity().await {
                return DownloadOutcome::WaitingForNetwork(
                    "Connection lost · Waiting for internet (auto-resumes)…".into(),
                );
            }
            return DownloadOutcome::Failed(format!("Network error: {e}"));
        }
        Err(_) => {
            return DownloadOutcome::WaitingForNetwork(
                "Connection timed out · Waiting for internet (auto-resumes)…".into(),
            );
        }
    };

    if resp.status() == StatusCode::RANGE_NOT_SATISFIABLE && existing_len > 0 {
        // Server rejects range (likely already complete or size changed): retry from 0 cleanly
        let _ = std::fs::remove_file(&part_path);
        match tokio::time::timeout(Duration::from_secs(20), client.get(url).send()).await {
            Ok(Ok(r)) => resp = r,
            _ => {
                return DownloadOutcome::WaitingForNetwork(
                    "Connection interrupted · Waiting for internet…".into(),
                );
            }
        }
    }

    let status = resp.status();
    if status.as_u16() >= 500 || status == StatusCode::TOO_MANY_REQUESTS {
        return DownloadOutcome::WaitingForNetwork(format!(
            "Server busy (HTTP {status}) · Retrying automatically…"
        ));
    }
    if !status.is_success() && status != StatusCode::PARTIAL_CONTENT {
        return DownloadOutcome::Failed(format!("Download server returned HTTP {status}."));
    }

    let resumed = status == StatusCode::PARTIAL_CONTENT && existing_len > 0;
    let content_len = resp.content_length().unwrap_or(0);
    let total = if resumed && content_len > 0 {
        existing_len + content_len
    } else {
        content_len
    };
    let ext = infer_direct_ext(
        url,
        resp.headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok()),
    );
    let active_part = vault_dir.join(format!("{safe_key}.{ext}.part"));
    if active_part != part_path && part_path.is_file() {
        let _ = std::fs::rename(&part_path, &active_part);
    }

    if total > 0 {
        let remaining = total.saturating_sub(if resumed { existing_len } else { 0 });
        if let Err(e) = check_free_disk_space(vault_dir, remaining) {
            return DownloadOutcome::Failed(e);
        }
    }

    let mut file = if resumed {
        match tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&active_part)
            .await
        {
            Ok(f) => f,
            Err(e) => return DownloadOutcome::Failed(format!("File open failed: {e}")),
        }
    } else {
        match tokio::fs::File::create(&active_part).await {
            Ok(f) => f,
            Err(e) => return DownloadOutcome::Failed(format!("File create failed: {e}")),
        }
    };

    let mut written: u64 = if resumed { existing_len } else { 0 };
    let mut window_bytes: u64 = 0;
    let mut window_start = Instant::now();
    let mut last_emit = Instant::now();
    let mut last_speed: u64 = 0;

    loop {
        if let Some(st) = current_item_state(&inner_arc, key).await {
            if st == "PAUSED" {
                let _ = file.flush().await;
                return DownloadOutcome::Paused;
            }
            if st != "DOWNLOADING" {
                drop(file);
                let _ = tokio::fs::remove_file(&active_part).await;
                return DownloadOutcome::Cancelled;
            }
        } else {
            drop(file);
            let _ = tokio::fs::remove_file(&active_part).await;
            return DownloadOutcome::Cancelled;
        }

        let next_chunk = tokio::time::timeout(Duration::from_secs(25), resp.chunk()).await;
        let chunk = match next_chunk {
            Ok(Ok(Some(c))) => c,
            Ok(Ok(None)) => break,
            Ok(Err(_)) | Err(_) => {
                let _ = file.flush().await;
                return DownloadOutcome::WaitingForNetwork(
                    "Connection dropped · Progress saved, auto-resuming…".into(),
                );
            }
        };

        if let Err(e) = file.write_all(&chunk).await {
            return DownloadOutcome::Failed(format!("Disk write error: {e}"));
        }
        let n = chunk.len() as u64;
        written += n;
        window_bytes += n;

        let elapsed = window_start.elapsed();
        if elapsed >= Duration::from_millis(650) {
            last_speed = ((window_bytes as f64) / elapsed.as_secs_f64().max(0.1)) as u64;
            window_bytes = 0;
            window_start = Instant::now();
        }

        if last_emit.elapsed() >= Duration::from_millis(700) {
            last_emit = Instant::now();
            let mut guard = inner_arc.lock().await;
            if let Some(eng) = guard.as_mut() {
                if let Some(d) = eng.downloads.iter_mut().find(|d| d.key == key) {
                    let denom = total.max(written).max(1);
                    let pct = ((written as f64 / denom as f64) * 100.0).clamp(0.0, 99.0) as u64;
                    d.message = Some(format!("Downloading… {pct}%"));
                    d.progress = Some(DownloadProgress {
                        bytes: written,
                        total: total.max(written),
                        speed_bps: last_speed,
                        peers: 1,
                    });
                }
                emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
            }
        }
    }

    if let Err(e) = file.flush().await {
        return DownloadOutcome::Failed(format!("Disk flush error: {e}"));
    }
    drop(file);

    // Integrity check: never mark a truncated stream COMPLETE!
    if total > 0 && written < total {
        return DownloadOutcome::WaitingForNetwork(format!(
            "Transfer interrupted ({}/{} MB) · Auto-resuming…",
            written / (1024 * 1024),
            total / (1024 * 1024)
        ));
    }
    if written < 1024 {
        let _ = std::fs::remove_file(&active_part);
        return DownloadOutcome::Failed("Downloaded file was empty or invalid.".into());
    }

    let final_dest = vault_dir.join(format!("{safe_key}.{ext}"));
    let _ = std::fs::remove_file(&final_dest);
    if let Err(e) = std::fs::rename(&active_part, &final_dest)
        .or_else(|_| std::fs::copy(&active_part, &final_dest).map(|_| ()))
    {
        return DownloadOutcome::Failed(format!("Failed saving completed download: {e}"));
    }
    let _ = std::fs::remove_file(&active_part);
    DownloadOutcome::Complete(final_dest, written)
}

#[allow(clippy::too_many_arguments)]
async fn download_torrent_to_vault(
    inner_arc: Arc<Mutex<Option<EngineInner>>>,
    vault_dir: &Path,
    key: &str,
    magnet: &str,
    preferred_file_idx: Option<usize>,
    filename_hint: Option<&str>,
    season: Option<i32>,
    episode: Option<i32>,
) -> DownloadOutcome {
    let (api, session) = {
        let guard = inner_arc.lock().await;
        let Some(eng) = guard.as_ref() else {
            return DownloadOutcome::Failed("Engine unavailable".into());
        };
        (eng.api.clone(), eng.session.clone())
    };

    let listed = match tokio::time::timeout(
        Duration::from_secs(35),
        api.api_add_torrent(
            AddTorrent::from_url(magnet),
            Some(AddTorrentOptions {
                list_only: true,
                ..Default::default()
            }),
        ),
    )
    .await
    {
        Ok(Ok(l)) => l,
        Ok(Err(e)) => {
            if !has_internet_connectivity().await {
                return DownloadOutcome::WaitingForNetwork(
                    "Offline · Waiting for internet (auto-resumes)…".into(),
                );
            }
            return DownloadOutcome::Failed(format!("Could not read torrent metadata: {e}"));
        }
        Err(_) => {
            if !has_internet_connectivity().await {
                return DownloadOutcome::WaitingForNetwork(
                    "Connection lost · Waiting for internet (auto-resumes)…".into(),
                );
            }
            return DownloadOutcome::WaitingForNetwork(
                "Metadata timed out · Retrying when peers respond…".into(),
            );
        }
    };

    let files = listed.details.files.unwrap_or_default();
    let chosen_idx = match choose_video_file_index(
        &files
            .iter()
            .map(|f| (f.name.as_str(), f.length))
            .collect::<Vec<_>>(),
        preferred_file_idx,
        filename_hint,
        season,
        episode,
    ) {
        Ok(i) => i,
        Err(e) => return DownloadOutcome::Failed(e),
    };
    let chosen_name = files
        .get(chosen_idx)
        .map(|f| f.name.clone())
        .unwrap_or_else(|| "video.mkv".into());
    let chosen_size = files.get(chosen_idx).map(|f| f.length).unwrap_or(0);
    let ext = Path::new(&chosen_name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("mkv")
        .to_lowercase();

    let safe_key = sanitize_key(key);
    let staging = vault_dir.join(format!(".dl_{safe_key}"));
    let _ = std::fs::create_dir_all(&staging);

    let existing_bytes = find_largest_video_in_dir(&staging)
        .and_then(|p| std::fs::metadata(p).ok())
        .map(|m| m.len())
        .unwrap_or(0);
    if let Err(e) = check_free_disk_space(vault_dir, chosen_size.saturating_sub(existing_bytes)) {
        return DownloadOutcome::Failed(e);
    }

    let added = match api
        .api_add_torrent(
            AddTorrent::from_url(magnet),
            Some(AddTorrentOptions {
                overwrite: true,
                only_files: Some(vec![chosen_idx]),
                output_folder: Some(staging.to_string_lossy().into_owned()),
                ..Default::default()
            }),
        )
        .await
    {
        Ok(a) => a,
        Err(e) => {
            if !has_internet_connectivity().await {
                return DownloadOutcome::WaitingForNetwork(
                    "Offline · Waiting for internet (auto-resumes)…".into(),
                );
            }
            return DownloadOutcome::Failed(format!("Could not start download: {e}"));
        }
    };
    let Some(tid) = added.id else {
        return DownloadOutcome::Failed("Missing download torrent ID.".into());
    };

    let mut last_progress_bytes: u64 = 0;
    let mut last_progress_at = Instant::now();

    loop {
        tokio::time::sleep(Duration::from_millis(850)).await;
        match current_item_state(&inner_arc, key).await.as_deref() {
            Some("DOWNLOADING") => {}
            Some("PAUSED") => {
                // Keep staging files on disk so Resume continues right where it left off!
                let _ = session.delete(TorrentIdOrHash::Id(tid), false).await;
                return DownloadOutcome::Paused;
            }
            _ => {
                let _ = session.delete(TorrentIdOrHash::Id(tid), true).await;
                let _ = std::fs::remove_dir_all(&staging);
                return DownloadOutcome::Cancelled;
            }
        }

        let stats = match api.api_stats_v1(TorrentIdOrHash::Id(tid)) {
            Ok(s) => s,
            Err(e) => {
                let _ = session.delete(TorrentIdOrHash::Id(tid), false).await;
                if !has_internet_connectivity().await {
                    return DownloadOutcome::WaitingForNetwork(
                        "Connection interrupted · Progress preserved, auto-resuming…".into(),
                    );
                }
                return DownloadOutcome::Failed(format!("Download interrupted: {e}"));
            }
        };

        if let Some(err_msg) = stats.error {
            let _ = session.delete(TorrentIdOrHash::Id(tid), false).await;
            if !has_internet_connectivity().await {
                return DownloadOutcome::WaitingForNetwork(
                    "Connection lost · Progress preserved, auto-resuming…".into(),
                );
            }
            return DownloadOutcome::Failed(format!("Torrent error: {err_msg}"));
        }

        let (speed_bps, peers) = stats
            .live
            .as_ref()
            .map(|l| {
                (
                    (l.download_speed.mbps * 125_000.0) as u64,
                    l.snapshot.peer_stats.live as usize,
                )
            })
            .unwrap_or((0, 0));

        if stats.progress_bytes > last_progress_bytes || speed_bps >= 4_096 {
            last_progress_bytes = stats.progress_bytes;
            last_progress_at = Instant::now();
        } else {
            let stall_limit = if last_progress_bytes == 0 {
                Duration::from_secs(45)
            } else {
                Duration::from_secs(60)
            };
            if last_progress_at.elapsed() >= stall_limit {
                let _ = session.delete(TorrentIdOrHash::Id(tid), false).await;
                if !has_internet_connectivity().await {
                    return DownloadOutcome::WaitingForNetwork(
                        "Connection lost · Progress preserved, auto-resuming…".into(),
                    );
                }
                return DownloadOutcome::WaitingForNetwork(
                    "Download stalled · Progress preserved, retrying automatically…".into(),
                );
            }
        }

        {
            let mut guard = inner_arc.lock().await;
            if let Some(eng) = guard.as_mut() {
                if let Some(d) = eng.downloads.iter_mut().find(|d| d.key == key) {
                    let pct = if stats.total_bytes > 0 {
                        ((stats.progress_bytes as f64 / stats.total_bytes as f64) * 100.0)
                            .clamp(0.0, 99.0) as u64
                    } else {
                        0
                    };
                    d.message = Some(if pct == 0 && peers == 0 {
                        "Finding peers…".into()
                    } else {
                        format!("Downloading… {pct}%")
                    });
                    d.progress = Some(DownloadProgress {
                        bytes: stats.progress_bytes,
                        total: stats.total_bytes,
                        speed_bps,
                        peers,
                    });
                }
                emit_downloads_snapshot(eng.app.as_ref(), &eng.downloads);
            }
        }

        if stats.finished {
            break;
        }
    }

    let _ = session.delete(TorrentIdOrHash::Id(tid), false).await;
    let Some(source_file) = find_largest_video_in_dir(&staging) else {
        return DownloadOutcome::Failed("Downloaded video file not found.".into());
    };
    let size = std::fs::metadata(&source_file)
        .map(|m| m.len())
        .unwrap_or(0);
    let final_dest = vault_dir.join(format!("{safe_key}.{ext}"));
    let _ = std::fs::remove_file(&final_dest);
    if let Err(e) = std::fs::rename(&source_file, &final_dest)
        .or_else(|_| std::fs::copy(&source_file, &final_dest).map(|_| ()))
    {
        return DownloadOutcome::Failed(format!("Failed to save downloaded video: {e}"));
    }
    let _ = std::fs::remove_dir_all(&staging);
    DownloadOutcome::Complete(final_dest, size)
}

fn find_largest_video_in_dir(dir: &Path) -> Option<PathBuf> {
    let mut best: Option<(PathBuf, u64)> = None;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&cur) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.is_file() {
                let ext = path
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_lowercase();
                if VIDEO_EXTS.contains(&ext.as_str()) {
                    let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
                    if best.as_ref().map(|(_, b)| len > *b).unwrap_or(true) {
                        best = Some((path, len));
                    }
                }
            }
        }
    }
    best.map(|(p, _)| p)
}

pub fn choose_video_file_index(
    files: &[(&str, u64)],
    preferred_file_idx: Option<usize>,
    filename_hint: Option<&str>,
    season: Option<i32>,
    episode: Option<i32>,
) -> Result<usize, String> {
    let videos: Vec<usize> = files
        .iter()
        .enumerate()
        .filter_map(|(idx, (name, len))| {
            let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
            if *len > 0 && VIDEO_EXTS.contains(&ext.as_str()) {
                Some(idx)
            } else {
                None
            }
        })
        .collect();
    if videos.is_empty() {
        return Err("This torrent has no supported video files.".into());
    }
    if let Some(idx) = preferred_file_idx {
        if videos.contains(&idx) {
            return Ok(idx);
        }
    }
    if let Some(hint) = filename_hint {
        let base = hint.rsplit(['/', '\\']).next().unwrap_or(hint);
        if let Some(&idx) = videos.iter().find(|&&i| {
            let fname = files[i].0.rsplit(['/', '\\']).next().unwrap_or(files[i].0);
            fname.eq_ignore_ascii_case(base)
        }) {
            return Ok(idx);
        }
    }
    if let (Some(s), Some(ep)) = (season, episode) {
        if let Some(idx) = videos
            .iter()
            .copied()
            .filter(|&i| matches_episode_filename(files[i].0, s, ep))
            .max_by_key(|&i| files[i].1)
        {
            return Ok(idx);
        }
    }
    videos
        .into_iter()
        .max_by_key(|&i| files[i].1)
        .ok_or_else(|| "Could not pick a video file.".into())
}

fn matches_episode_filename(name: &str, season: i32, episode: i32) -> bool {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let exact = format!(
        r"(?i)(?:^|[^a-z0-9])(?:s0*{season}[ ._\-]*e0*{episode}|0*{season}x0*{episode})(?:$|[^0-9])"
    );
    if Regex::new(&exact).map(|r| r.is_match(base)).unwrap_or(false) {
        return true;
    }
    if let Ok(re) = Regex::new(
        r"(?i)(?:^|[^a-z0-9])s0*(\d{1,3})[ ._\-]*e0*(\d{1,3})\s*(?:[-–+&]|to)\s*(?:e0*)?(\d{1,3})(?:$|[^0-9])",
    ) {
        if let Some(cap) = re.captures(base) {
            let s: i32 = cap[1].parse().unwrap_or(-1);
            let a: i32 = cap[2].parse().unwrap_or(-1);
            let b: i32 = cap[3].parse().unwrap_or(-1);
            if s == season && b > a && (b - a) <= 3 && episode >= a && episode <= b {
                return true;
            }
        }
    }
    if let Ok(re) = Regex::new(r"(?i)(?:^|[^a-z0-9])s0*(\d{1,3})((?:[ ._\-]*e0*\d{1,3}){2,4})(?:$|[^0-9])") {
        if let Some(cap) = re.captures(base) {
            let s: i32 = cap[1].parse().unwrap_or(-1);
            if s == season {
                if let Ok(tok) = Regex::new(r"(?i)e0*(\d{1,3})") {
                    let nums: Vec<i32> = tok
                        .captures_iter(&cap[2])
                        .filter_map(|c| c[1].parse().ok())
                        .collect();
                    if let (Some(&min), Some(&max)) = (nums.iter().min(), nums.iter().max()) {
                        if max > min && (max - min) <= 3 && episode >= min && episode <= max {
                            return true;
                        }
                    }
                }
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::{choose_video_file_index, matches_episode_filename};

    #[test]
    fn episode_filename_matching_works_without_lookahead() {
        assert!(matches_episode_filename("Show.S01E01.1080p.mkv", 1, 1));
        assert!(matches_episode_filename("Show.1x02.720p.mkv", 1, 2));
        assert!(!matches_episode_filename("Show.S01E10.1080p.mkv", 1, 1));
        assert!(matches_episode_filename("Show.S01E01-E02.mkv", 1, 2));
        assert!(matches_episode_filename("Show.S02E05E06.mkv", 2, 6));
        let files = [
            ("Season 1/Show.S01E01.mkv", 1_000_000_000u64),
            ("Season 1/Show.S01E02.mkv", 500_000_000u64),
        ];
        assert_eq!(
            choose_video_file_index(&files, None, None, Some(1), Some(2)).unwrap(),
            1
        );
    }
}

async fn handle_stream_request(
    AxumState(api): AxumState<Api>,
    AxumPath((id, file_id)): AxumPath<(usize, usize)>,
    headers: HeaderMap,
) -> Response {
    let tid = TorrentIdOrHash::Id(id);
    let mut stream = match api.api_stream(tid, file_id).await {
        Ok(s) => s,
        Err(e) => return (StatusCode::NOT_FOUND, format!("Stream error: {e}")).into_response(),
    };
    let total_len = stream.len();
    let mut out_headers = HeaderMap::new();
    out_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Ok(mime) = api.torrent_file_mime_type(tid, file_id) {
        out_headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    } else {
        out_headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/octet-stream"),
        );
    }

    let range = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("bytes="))
        .and_then(|v| v.split_once('-'))
        .and_then(|(s, e)| {
            let start = s.parse::<u64>().ok()?;
            let end = if e.is_empty() {
                None
            } else {
                Some(e.parse::<u64>().ok()?.saturating_add(1))
            };
            Some((start, end))
        });

    let (status, reader): (StatusCode, Box<dyn AsyncRead + Send + Unpin>) =
        if let Some((start, end_opt)) = range {
            if start >= total_len || end_opt.is_some_and(|e| e <= start || e > total_len) {
                return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            }
            let end = end_opt.unwrap_or(total_len);
            if stream.seek(SeekFrom::Start(start)).await.is_err() {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
            let to_take = end - start;
            if let Ok(v) = HeaderValue::from_str(&to_take.to_string()) {
                out_headers.insert(header::CONTENT_LENGTH, v);
            }
            if let Ok(v) = HeaderValue::from_str(&format!(
                "bytes {}-{}/{}",
                start,
                end.saturating_sub(1),
                total_len
            )) {
                out_headers.insert(header::CONTENT_RANGE, v);
            }
            (StatusCode::PARTIAL_CONTENT, Box::new(stream.take(to_take)))
        } else {
            if let Ok(v) = HeaderValue::from_str(&total_len.to_string()) {
                out_headers.insert(header::CONTENT_LENGTH, v);
            }
            (StatusCode::OK, Box::new(stream))
        };

    let body_stream = ReaderStream::with_capacity(reader, 65536);
    (status, out_headers, Body::from_stream(body_stream)).into_response()
}

fn load_vault_index(vault_dir: &Path) -> Vec<DownloadItem> {
    let idx = vault_dir.join("index.json");
    let Ok(raw) = std::fs::read_to_string(idx) else {
        return Vec::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_vault_index(vault_dir: &Path, items: &[DownloadItem]) -> Result<(), String> {
    let _ = std::fs::create_dir_all(vault_dir);
    let idx = vault_dir.join("index.json");
    let tmp = vault_dir.join("index.json.tmp");
    let json = serde_json::to_string_pretty(items).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    let mut renamed = false;
    for attempt in 0..3 {
        if std::fs::rename(&tmp, &idx).is_ok() {
            renamed = true;
            break;
        }
        if attempt < 2 {
            std::thread::sleep(Duration::from_millis(15));
        }
    }
    if !renamed {
        std::fs::copy(&tmp, &idx).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(())
}
