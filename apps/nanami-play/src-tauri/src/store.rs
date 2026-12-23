use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::importers::{detect_locale_emulator_path, detect_steam_path};
use crate::models::{AppSettings, GameEntry, LibraryState, Platform};

pub fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn data_dir() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("NanamiPlay")
}

pub fn library_path() -> PathBuf {
    data_dir().join("library.json")
}

pub fn load_library() -> LibraryState {
    let path = library_path();
    let mut state: LibraryState = fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();

    ensure_default_settings(&mut state.settings);
    state
}

pub fn save_library(state: &LibraryState) -> Result<(), String> {
    let dir = data_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create config dir: {e}"))?;
    let path = library_path();
    let tmp = dir.join("library.json.tmp");
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Failed to serialize library: {e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("Failed to write temp library: {e}"))?;
    if path.exists() {
        let _ = fs::remove_file(&path);
    }
    fs::rename(&tmp, &path).map_err(|e| format!("Failed to save library: {e}"))?;
    Ok(())
}

fn ensure_default_settings(settings: &mut AppSettings) {
    if settings.steam_path.trim().is_empty() {
        if let Some(p) = detect_steam_path() {
            settings.steam_path = p;
        }
    }
    if settings.locale_emulator_path.trim().is_empty() {
        if let Some(p) = detect_locale_emulator_path() {
            settings.locale_emulator_path = p;
        }
    }
    if settings.vn_folders.is_empty() {
        let default_vn = PathBuf::from(r"D:\vn");
        if default_vn.is_dir() {
            settings.vn_folders.push(default_vn.to_string_lossy().to_string());
        }
    }
}

/// Merges discovered games into existing state without clobbering user edits, custom art, notes, or playtime.
pub fn merge_discovered_games(existing: &mut Vec<GameEntry>, incoming: Vec<GameEntry>) -> (usize, usize) {
    let mut added = 0usize;
    let mut updated = 0usize;

    for item in incoming {
        let match_idx = existing.iter().position(|g| {
            if g.platform == Platform::Steam && item.platform == Platform::Steam {
                g.steam_appid.is_some() && g.steam_appid == item.steam_appid
            } else {
                !g.launch_target.is_empty()
                    && g.launch_target.eq_ignore_ascii_case(&item.launch_target)
            }
        });

        if let Some(idx) = match_idx {
            let g = &mut existing[idx];
            g.installed = true;
            if g.install_dir.is_empty() && !item.install_dir.is_empty() {
                g.install_dir = item.install_dir;
            }
            if g.cover_url.is_empty() && !item.cover_url.is_empty() {
                g.cover_url = item.cover_url;
            }
            if g.hero_url.is_empty() && !item.hero_url.is_empty() {
                g.hero_url = item.hero_url;
            }
            if g.logo_url.is_empty() && !item.logo_url.is_empty() {
                g.logo_url = item.logo_url;
            }
            if g.header_url.is_empty() && !item.header_url.is_empty() {
                g.header_url = item.header_url;
            }
            if g.last_played.is_none() && item.last_played.is_some() {
                g.last_played = item.last_played;
            }
            updated += 1;
        } else {
            existing.push(item);
            added += 1;
        }
    }

    existing.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    (added, updated)
}
