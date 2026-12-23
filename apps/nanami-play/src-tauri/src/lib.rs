mod importers;
mod launcher;
mod metadata;
mod models;
mod store;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::importers::{
    scan_epic_games, scan_folder_for_games, scan_gog_games, scan_itch_games, scan_steam_games,
};
use crate::launcher::{launch_game_entry, open_folder};
use crate::metadata::{
    enrich_game_from_steam, enrich_game_from_vndb, search_steam_store, search_vndb,
};
use crate::models::{
    AppSettings, GameEntry, LibraryState, MetadataSearchResult, Platform, ScanReport,
};
use crate::store::{load_library, merge_discovered_games, save_library};

struct AppState {
    library: Arc<Mutex<LibraryState>>,
}

#[tauri::command]
fn get_library(state: State<'_, AppState>) -> Result<LibraryState, String> {
    let guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    Ok(guard.clone())
}

#[tauri::command]
fn save_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<LibraryState, String> {
    let mut guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    guard.settings = settings;
    save_library(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn scan_installed_platforms(state: State<'_, AppState>) -> Result<(LibraryState, ScanReport), String> {
    let mut guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    let settings = guard.settings.clone();

    let steam = if !settings.steam_path.trim().is_empty() {
        scan_steam_games(&settings.steam_path)
    } else {
        Vec::new()
    };
    let epic = scan_epic_games();
    let gog = scan_gog_games();
    let itch = scan_itch_games();

    let mut vns = Vec::new();
    for dir in &settings.vn_folders {
        vns.extend(scan_folder_for_games(&PathBuf::from(dir), Platform::Vn));
    }
    let mut custom = Vec::new();
    for dir in &settings.custom_game_folders {
        custom.extend(scan_folder_for_games(&PathBuf::from(dir), Platform::Exe));
    }

    let report_counts = (
        steam.len(),
        epic.len(),
        gog.len(),
        itch.len(),
        vns.len(),
        custom.len(),
    );

    let mut all = Vec::new();
    all.extend(steam);
    all.extend(epic);
    all.extend(gog);
    all.extend(itch);
    all.extend(vns);
    all.extend(custom);

    let (added, updated) = merge_discovered_games(&mut guard.games, all);
    save_library(&guard)?;

    let report = ScanReport {
        added,
        updated,
        steam_found: report_counts.0,
        epic_found: report_counts.1,
        gog_found: report_counts.2,
        itch_found: report_counts.3,
        vn_found: report_counts.4,
        custom_found: report_counts.5,
    };

    Ok((guard.clone(), report))
}

#[tauri::command]
fn scan_custom_folder(
    state: State<'_, AppState>,
    folder_path: String,
    as_vn: bool,
) -> Result<(LibraryState, usize), String> {
    let mut guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    let platform = if as_vn { Platform::Vn } else { Platform::Exe };
    let found = scan_folder_for_games(&PathBuf::from(&folder_path), platform);
    let (added, _) = merge_discovered_games(&mut guard.games, found);
    save_library(&guard)?;
    Ok((guard.clone(), added))
}

#[tauri::command]
fn add_or_update_game(state: State<'_, AppState>, mut game: GameEntry) -> Result<LibraryState, String> {
    let mut guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    if game.id.trim().is_empty() {
        game.id = Uuid::new_v4().to_string();
    }
    if let Some(pos) = guard.games.iter().position(|g| g.id == game.id) {
        guard.games[pos] = game;
    } else {
        guard.games.push(game);
    }
    guard
        .games
        .sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    save_library(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn delete_game(state: State<'_, AppState>, game_id: String) -> Result<LibraryState, String> {
    let mut guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    guard.games.retain(|g| g.id != game_id);
    save_library(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn toggle_favorite(state: State<'_, AppState>, game_id: String) -> Result<LibraryState, String> {
    let mut guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    if let Some(g) = guard.games.iter_mut().find(|x| x.id == game_id) {
        g.favorite = !g.favorite;
    }
    save_library(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn launch_game(
    app: AppHandle,
    state: State<'_, AppState>,
    game_id: String,
) -> Result<String, String> {
    let (game, le_path) = {
        let guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
        let g = guard
            .games
            .iter()
            .find(|x| x.id == game_id)
            .cloned()
            .ok_or_else(|| "Game not found".to_string())?;
        (g, guard.settings.locale_emulator_path.clone())
    };
    launch_game_entry(app, Arc::clone(&state.library), game, le_path)
}

#[tauri::command]
fn open_game_folder(state: State<'_, AppState>, game_id: String) -> Result<(), String> {
    let guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    let g = guard
        .games
        .iter()
        .find(|x| x.id == game_id)
        .ok_or_else(|| "Game not found".to_string())?;
    let target = if !g.install_dir.trim().is_empty() {
        &g.install_dir
    } else if !g.working_dir.trim().is_empty() {
        &g.working_dir
    } else {
        &g.launch_target
    };
    open_folder(target)
}

#[tauri::command]
async fn search_metadata(source: String, query: String) -> Result<Vec<MetadataSearchResult>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    match source.as_str() {
        "vndb" => search_vndb(q).await,
        _ => search_steam_store(q).await,
    }
}

#[tauri::command]
async fn apply_steam_metadata(
    state: State<'_, AppState>,
    game_id: String,
    appid: u64,
) -> Result<LibraryState, String> {
    let mut game = {
        let guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
        guard
            .games
            .iter()
            .find(|g| g.id == game_id)
            .cloned()
            .ok_or_else(|| "Game not found".to_string())?
    };

    enrich_game_from_steam(&mut game, appid).await?;

    let mut guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    if let Some(pos) = guard.games.iter().position(|g| g.id == game_id) {
        guard.games[pos] = game;
    }
    save_library(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
async fn apply_vndb_metadata(
    state: State<'_, AppState>,
    game_id: String,
    vndb_id: String,
) -> Result<LibraryState, String> {
    let mut game = {
        let guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
        guard
            .games
            .iter()
            .find(|g| g.id == game_id)
            .cloned()
            .ok_or_else(|| "Game not found".to_string())?
    };

    enrich_game_from_vndb(&mut game, &vndb_id).await?;

    let mut guard = state.library.lock().map_err(|_| "Lock error".to_string())?;
    if let Some(pos) = guard.games.iter().position(|g| g.id == game_id) {
        guard.games[pos] = game;
    }
    save_library(&guard)?;
    Ok(guard.clone())
}

#[tauri::command]
fn pick_exe_file() -> Option<String> {
    rfd::FileDialog::new()
        .add_filter("Executable", &["exe", "bat", "lnk"])
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_folder() -> Option<String> {
    rfd::FileDialog::new()
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial = load_library();
    tauri::Builder::default()
        .manage(AppState {
            library: Arc::new(Mutex::new(initial)),
        })
        .invoke_handler(tauri::generate_handler![
            get_library,
            save_settings,
            scan_installed_platforms,
            scan_custom_folder,
            add_or_update_game,
            delete_game,
            toggle_favorite,
            launch_game,
            open_game_folder,
            search_metadata,
            apply_steam_metadata,
            apply_vndb_metadata,
            pick_exe_file,
            pick_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running Nanami Play");
}
