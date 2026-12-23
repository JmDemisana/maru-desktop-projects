use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use uuid::Uuid;

use crate::metadata::steam_cdn_urls;
use crate::models::{GameEntry, Platform};

pub fn detect_steam_path() -> Option<String> {
    #[cfg(windows)]
    {
        use winreg::enums::*;
        use winreg::RegKey;
        if let Ok(hkcu) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam") {
            if let Ok(path) = hkcu.get_value::<String, _>("SteamPath") {
                let p = PathBuf::from(&path);
                if p.is_dir() {
                    return Some(p.to_string_lossy().to_string());
                }
            }
        }
    }

    let candidates = [
        r"C:\Program Files (x86)\Steam",
        r"C:\Program Files\Steam",
        r"D:\Steam",
        r"D:\Games\Steam",
    ];
    for c in candidates {
        if Path::new(c).is_dir() {
            return Some(c.to_string());
        }
    }
    None
}

pub fn detect_locale_emulator_path() -> Option<String> {
    let candidates = [
        r"C:\Tools\LocaleEmulator\LEProc.exe",
        r"C:\Program Files\Locale Emulator\LEProc.exe",
        r"C:\Program Files (x86)\Locale Emulator\LEProc.exe",
        r"D:\Tools\LocaleEmulator\LEProc.exe",
        r"D:\LocaleEmulator\LEProc.exe",
    ];
    for c in candidates {
        if Path::new(c).is_file() {
            return Some(c.to_string());
        }
    }
    None
}

/// Extracts all `"path" "..."` entries from Steam's `libraryfolders.vdf`.
pub fn parse_library_folders_vdf(content: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim();
        let parts: Vec<&str> = trimmed.split('"').collect();
        // Format: "path"   "D:\\SteamLibrary"
        if parts.len() >= 4 && parts[1].eq_ignore_ascii_case("path") {
            let raw = parts[3].replace("\\\\", "\\");
            if !raw.is_empty() {
                paths.push(PathBuf::from(raw));
            }
        }
    }
    paths
}

/// Extracts flat key/value string pairs from a Steam `appmanifest_*.acf` file.
pub fn parse_acf_manifest(content: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in content.lines() {
        let trimmed = line.trim();
        let parts: Vec<&str> = trimmed.split('"').collect();
        if parts.len() >= 4 {
            let key = parts[1].to_lowercase();
            let val = parts[3].replace("\\\\", "\\");
            map.entry(key).or_insert(val);
        }
    }
    map
}

pub fn scan_steam_games(steam_root: &str) -> Vec<GameEntry> {
    let mut results = Vec::new();
    let root = PathBuf::from(steam_root);
    if !root.is_dir() {
        return results;
    }

    let mut lib_roots = vec![root.clone()];
    let vdf_path = root.join("steamapps").join("libraryfolders.vdf");
    if let Ok(vdf) = fs::read_to_string(&vdf_path) {
        for p in parse_library_folders_vdf(&vdf) {
            if !lib_roots.iter().any(|existing| existing == &p) {
                lib_roots.push(p);
            }
        }
    }

    let mut seen_appids = std::collections::HashSet::new();

    for lib in lib_roots {
        let steamapps = lib.join("steamapps");
        let Ok(entries) = fs::read_dir(&steamapps) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.starts_with("appmanifest_") || !name.ends_with(".acf") {
                continue;
            }
            let Ok(raw) = fs::read_to_string(entry.path()) else {
                continue;
            };
            let kv = parse_acf_manifest(&raw);
            let Some(appid_str) = kv.get("appid") else {
                continue;
            };
            let Ok(appid) = appid_str.parse::<u64>() else {
                continue;
            };
            // Skip Steamworks Common Redistributables (228980)
            if appid == 228980 || !seen_appids.insert(appid) {
                continue;
            }
            let title = kv
                .get("name")
                .cloned()
                .unwrap_or_else(|| format!("Steam App {appid}"));
            let install_sub = kv.get("installdir").cloned().unwrap_or_default();
            let install_dir = if install_sub.is_empty() {
                String::new()
            } else {
                steamapps
                    .join("common")
                    .join(install_sub)
                    .to_string_lossy()
                    .to_string()
            };
            let last_played = kv
                .get("lastplayed")
                .and_then(|s| s.parse::<u64>().ok())
                .filter(|&ts| ts > 0);

            let (cover_url, hero_url, logo_url, header_url) = steam_cdn_urls(appid);

            results.push(GameEntry {
                id: Uuid::new_v4().to_string(),
                title,
                platform: Platform::Steam,
                launch_target: appid.to_string(),
                install_dir,
                working_dir: String::new(),
                launch_args: String::new(),
                use_locale_emulator: false,
                steam_appid: Some(appid),
                vndb_id: None,
                description: String::new(),
                developer: String::new(),
                publisher: String::new(),
                release_date: String::new(),
                genres: Vec::new(),
                cover_url,
                hero_url,
                logo_url,
                header_url,
                screenshots: Vec::new(),
                playtime_seconds: 0,
                last_played,
                favorite: false,
                collections: vec!["Steam".to_string()],
                notes: String::new(),
                installed: true,
            });
        }
    }

    results
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct EpicManifest {
    display_name: Option<String>,
    catalog_namespace: Option<String>,
    catalog_item_id: Option<String>,
    app_name: Option<String>,
    install_location: Option<String>,
    launch_executable: Option<String>,
    #[serde(default)]
    is_incomplete_install: bool,
}

pub fn parse_epic_manifest(raw: &str) -> Option<GameEntry> {
    let m: EpicManifest = serde_json::from_str(raw).ok()?;
    if m.is_incomplete_install {
        return None;
    }
    let title = m.display_name?.trim().to_string();
    if title.is_empty() {
        return None;
    }
    let install_dir = m.install_location.unwrap_or_default();
    let launch_target = match (m.catalog_namespace, m.catalog_item_id, m.app_name) {
        (Some(ns), Some(item), Some(app)) if !ns.is_empty() && !item.is_empty() && !app.is_empty() => {
            format!("com.epicgames.launcher://apps/{ns}%3A{item}%3A{app}?action=launch&silent=true")
        }
        _ => {
            if let Some(exe) = m.launch_executable {
                PathBuf::from(&install_dir)
                    .join(exe)
                    .to_string_lossy()
                    .to_string()
            } else {
                return None;
            }
        }
    };

    Some(GameEntry {
        id: Uuid::new_v4().to_string(),
        title,
        platform: Platform::Epic,
        launch_target,
        install_dir,
        working_dir: String::new(),
        launch_args: String::new(),
        use_locale_emulator: false,
        steam_appid: None,
        vndb_id: None,
        description: String::new(),
        developer: String::new(),
        publisher: String::new(),
        release_date: String::new(),
        genres: Vec::new(),
        cover_url: String::new(),
        hero_url: String::new(),
        logo_url: String::new(),
        header_url: String::new(),
        screenshots: Vec::new(),
        playtime_seconds: 0,
        last_played: None,
        favorite: false,
        collections: vec!["Epic Games".to_string()],
        notes: String::new(),
        installed: true,
    })
}

pub fn scan_epic_games() -> Vec<GameEntry> {
    let mut results = Vec::new();
    let manifests_dir = PathBuf::from(r"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests");
    let Ok(entries) = fs::read_dir(&manifests_dir) else {
        return results;
    };
    for entry in entries.flatten() {
        if entry.path().extension().and_then(|e| e.to_str()) != Some("item") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(entry.path()) {
            if let Some(game) = parse_epic_manifest(&raw) {
                results.push(game);
            }
        }
    }
    results
}

pub fn scan_gog_games() -> Vec<GameEntry> {
    let mut results = Vec::new();
    #[cfg(windows)]
    {
        use winreg::enums::*;
        use winreg::RegKey;
        let paths = [
            r"SOFTWARE\WOW6432Node\GOG.com\Games",
            r"SOFTWARE\GOG.com\Games",
        ];
        let mut seen = std::collections::HashSet::new();
        for sub in paths {
            let Ok(root) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(sub) else {
                continue;
            };
            for key_name in root.enum_keys().flatten() {
                if !seen.insert(key_name.clone()) {
                    continue;
                }
                let Ok(game_key) = root.open_subkey(&key_name) else {
                    continue;
                };
                let title: String = game_key
                    .get_value("gameName")
                    .or_else(|_| game_key.get_value("GAMENAME"))
                    .unwrap_or_default();
                let exe: String = game_key
                    .get_value("exe")
                    .or_else(|_| game_key.get_value("EXE"))
                    .unwrap_or_default();
                let work_dir: String = game_key
                    .get_value("workingDir")
                    .or_else(|_| game_key.get_value("PATH"))
                    .unwrap_or_default();
                if title.trim().is_empty() || exe.trim().is_empty() {
                    continue;
                }
                results.push(GameEntry {
                    id: Uuid::new_v4().to_string(),
                    title: title.trim().to_string(),
                    platform: Platform::Gog,
                    launch_target: exe,
                    install_dir: work_dir.clone(),
                    working_dir: work_dir,
                    launch_args: String::new(),
                    use_locale_emulator: false,
                    steam_appid: None,
                    vndb_id: None,
                    description: String::new(),
                    developer: String::new(),
                    publisher: String::new(),
                    release_date: String::new(),
                    genres: Vec::new(),
                    cover_url: String::new(),
                    hero_url: String::new(),
                    logo_url: String::new(),
                    header_url: String::new(),
                    screenshots: Vec::new(),
                    playtime_seconds: 0,
                    last_played: None,
                    favorite: false,
                    collections: vec!["GOG".to_string()],
                    notes: String::new(),
                    installed: true,
                });
            }
        }
    }
    results
}

pub fn scan_itch_games() -> Vec<GameEntry> {
    let mut results = Vec::new();
    let Some(cfg) = dirs::config_dir() else {
        return results;
    };
    let apps_dir = cfg.join("itch").join("apps");
    if apps_dir.is_dir() {
        results.extend(scan_folder_for_games(&apps_dir, Platform::Itch));
    }
    results
}

/// Checks whether an EXE filename is a utility/uninstaller/redist that should be ignored.
pub fn is_ignored_exe(file_name: &str) -> bool {
    let lower = file_name.to_lowercase();
    let blocked_substrings = [
        "unins",
        "uninstall",
        "setup",
        "redist",
        "vcredist",
        "dxsetup",
        "crashhandler",
        "unitycrash",
        "ue4prereq",
        "ueprereq",
        "directx",
        "dotnet",
        "updater",
        "helper",
        "config",
        "settings",
        "benchmark",
        "report",
    ];
    blocked_substrings.iter().any(|b| lower.contains(b))
}

/// Picks the best candidate `.exe` inside a single game directory.
pub fn pick_best_exe_in_dir(dir: &Path) -> Option<PathBuf> {
    let folder_name = dir
        .file_name()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let mut candidates: Vec<(i32, PathBuf)> = Vec::new();

    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file()
                && path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("exe"))
                    .unwrap_or(false)
            {
                let fname = path
                    .file_name()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default();
                if is_ignored_exe(&fname) {
                    continue;
                }
                let stem = path
                    .file_stem()
                    .map(|s| s.to_string_lossy().to_lowercase())
                    .unwrap_or_default();
                let mut score = 10;
                if !folder_name.is_empty() && (stem == folder_name || folder_name.contains(&stem)) {
                    score += 25;
                }
                if let Ok(meta) = fs::metadata(&path) {
                    if meta.len() > 2_000_000 {
                        score += 10;
                    }
                }
                candidates.push((score, path));
            }
        }
    }

    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    candidates.into_iter().next().map(|(_, p)| p)
}

/// Scans a parent folder whose immediate subdirectories each represent a game or visual novel.
pub fn scan_folder_for_games(root: &Path, platform: Platform) -> Vec<GameEntry> {
    let mut results = Vec::new();
    let Ok(entries) = fs::read_dir(root) else {
        return results;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let dir_name = path
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        if dir_name.starts_with('.') || dir_name.starts_with('_') {
            continue;
        }
        let Some(exe_path) = pick_best_exe_in_dir(&path) else {
            continue;
        };

        let collection = match platform {
            Platform::Vn => "Visual Novels",
            Platform::Itch => "itch.io",
            _ => "Standalone",
        };

        results.push(GameEntry {
            id: Uuid::new_v4().to_string(),
            title: dir_name,
            platform: platform.clone(),
            launch_target: exe_path.to_string_lossy().to_string(),
            install_dir: path.to_string_lossy().to_string(),
            working_dir: path.to_string_lossy().to_string(),
            launch_args: String::new(),
            use_locale_emulator: platform == Platform::Vn,
            steam_appid: None,
            vndb_id: None,
            description: String::new(),
            developer: String::new(),
            publisher: String::new(),
            release_date: String::new(),
            genres: Vec::new(),
            cover_url: String::new(),
            hero_url: String::new(),
            logo_url: String::new(),
            header_url: String::new(),
            screenshots: Vec::new(),
            playtime_seconds: 0,
            last_played: None,
            favorite: false,
            collections: vec![collection.to_string()],
            notes: String::new(),
            installed: true,
        });
    }

    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_steam_library_folders_vdf() {
        let sample = r#"
"libraryfolders"
{
	"0"
	{
		"path"		"C:\\Program Files (x86)\\Steam"
	}
	"1"
	{
		"path"		"D:\\SteamLibrary"
	}
}
"#;
        let libs = parse_library_folders_vdf(sample);
        assert_eq!(libs.len(), 2);
        assert_eq!(libs[0], PathBuf::from(r"C:\Program Files (x86)\Steam"));
        assert_eq!(libs[1], PathBuf::from(r"D:\SteamLibrary"));
    }

    #[test]
    fn parses_steam_acf_manifest() {
        let acf = r#"
"AppState"
{
	"appid"		"367520"
	"name"		"Hollow Knight"
	"installdir"		"Hollow Knight"
	"LastPlayed"		"1734000000"
}
"#;
        let kv = parse_acf_manifest(acf);
        assert_eq!(kv.get("appid").map(String::as_str), Some("367520"));
        assert_eq!(kv.get("name").map(String::as_str), Some("Hollow Knight"));
        assert_eq!(kv.get("lastplayed").map(String::as_str), Some("1734000000"));
    }

    #[test]
    fn parses_epic_item_manifest() {
        let raw = r#"{
            "DisplayName": "Celeste",
            "CatalogNamespace": "ns1",
            "CatalogItemId": "item2",
            "AppName": "CelesteApp",
            "InstallLocation": "D:\\Epic\\Celeste",
            "LaunchExecutable": "Celeste.exe",
            "IsIncompleteInstall": false
        }"#;
        let g = parse_epic_manifest(raw).expect("should parse epic item");
        assert_eq!(g.title, "Celeste");
        assert_eq!(g.platform, Platform::Epic);
        assert!(g.launch_target.starts_with("com.epicgames.launcher://apps/ns1%3Aitem2%3ACelesteApp"));
    }

    #[test]
    fn filters_utility_exes() {
        assert!(is_ignored_exe("unins000.exe"));
        assert!(is_ignored_exe("UnityCrashHandler64.exe"));
        assert!(is_ignored_exe("vcredist_x64.exe"));
        assert!(!is_ignored_exe("Clannad.exe"));
        assert!(!is_ignored_exe("HatsuneMiku.exe"));
    }
}
