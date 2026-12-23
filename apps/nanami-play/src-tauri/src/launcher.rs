use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use tauri::{AppHandle, Emitter};

use crate::models::{GameEntry, LibraryState, Platform, SessionEndedEvent};
use crate::store::{now_unix, save_library};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn open_uri(uri: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("cmd")
            .args(["/C", "start", "", uri])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open URI {uri}: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Command::new("xdg-open")
            .arg(uri)
            .spawn()
            .map_err(|e| format!("Failed to open URI {uri}: {e}"))?;
        Ok(())
    }
}

pub fn open_folder(target: &str) -> Result<(), String> {
    let p = Path::new(target);
    let dir = if p.is_file() {
        p.parent().unwrap_or(p)
    } else {
        p
    };
    if !dir.exists() {
        return Err(format!("Folder does not exist: {}", dir.display()));
    }
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
        Ok(())
    }
}

pub fn launch_game_entry(
    app: AppHandle,
    state: Arc<Mutex<LibraryState>>,
    game: GameEntry,
    le_path: String,
) -> Result<String, String> {
    let ts = now_unix();

    // Record last_played immediately
    {
        let mut guard = state.lock().map_err(|_| "State lock poisoned".to_string())?;
        if let Some(g) = guard.games.iter_mut().find(|x| x.id == game.id) {
            g.last_played = Some(ts);
        }
        let _ = save_library(&guard);
    }

    match game.platform {
        Platform::Steam => {
            let appid = game
                .steam_appid
                .map(|id| id.to_string())
                .unwrap_or_else(|| game.launch_target.clone());
            let uri = format!("steam://rungameid/{appid}");
            open_uri(&uri)?;
            Ok(format!("Launched via Steam ({uri})"))
        }
        Platform::Epic if game.launch_target.starts_with("com.epicgames.launcher://") => {
            open_uri(&game.launch_target)?;
            Ok("Launched via Epic Games Launcher".to_string())
        }
        _ => {
            let exe_path = Path::new(&game.launch_target);
            if !exe_path.is_file() {
                return Err(format!("Executable not found: {}", game.launch_target));
            }
            let work_dir = if !game.working_dir.trim().is_empty()
                && Path::new(&game.working_dir).is_dir()
            {
                Path::new(&game.working_dir).to_path_buf()
            } else {
                exe_path
                    .parent()
                    .map(|p| p.to_path_buf())
                    .unwrap_or_else(|| Path::new(".").to_path_buf())
            };

            let mut cmd = if game.use_locale_emulator
                && !le_path.trim().is_empty()
                && Path::new(&le_path).is_file()
            {
                let mut c = Command::new(&le_path);
                c.arg("-run").arg(&game.launch_target);
                c
            } else {
                Command::new(&game.launch_target)
            };

            cmd.current_dir(&work_dir);
            if !game.launch_args.trim().is_empty() {
                for arg in game.launch_args.split_whitespace() {
                    cmd.arg(arg);
                }
            }

            let mut child = cmd
                .spawn()
                .map_err(|e| format!("Failed to launch {}: {e}", game.title))?;

            let game_id = game.id.clone();
            let started = Instant::now();

            // Watch process exit in background to track accurate playtime
            std::thread::spawn(move || {
                let _ = child.wait();
                let elapsed = started.elapsed().as_secs();
                let ended_ts = now_unix();
                if let Ok(mut guard) = state.lock() {
                    if let Some(g) = guard.games.iter_mut().find(|x| x.id == game_id) {
                        g.playtime_seconds = g.playtime_seconds.saturating_add(elapsed);
                        g.last_played = Some(ended_ts);
                        let total = g.playtime_seconds;
                        let _ = save_library(&guard);
                        let _ = app.emit(
                            "game-session-ended",
                            SessionEndedEvent {
                                game_id: game_id.clone(),
                                added_seconds: elapsed,
                                total_seconds: total,
                                last_played: ended_ts,
                            },
                        );
                    }
                }
            });

            let mode = if game.use_locale_emulator && !le_path.trim().is_empty() {
                "Launched with Locale Emulator"
            } else {
                "Launched directly"
            };
            Ok(mode.to_string())
        }
    }
}
