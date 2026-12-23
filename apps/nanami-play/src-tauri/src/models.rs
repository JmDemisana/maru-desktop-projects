use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Steam,
    Exe,
    Vn,
    Epic,
    Gog,
    Itch,
}

impl Platform {
    pub fn label(&self) -> &'static str {
        match self {
            Platform::Steam => "Steam",
            Platform::Exe => "Standalone EXE",
            Platform::Vn => "Visual Novel",
            Platform::Epic => "Epic Games",
            Platform::Gog => "GOG",
            Platform::Itch => "itch.io",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameEntry {
    pub id: String,
    pub title: String,
    pub platform: Platform,
    /// For Steam: numeric appid string. For Epic: launch URI or exe path. For Exe/Vn/Gog/Itch: exe path.
    pub launch_target: String,
    #[serde(default)]
    pub install_dir: String,
    #[serde(default)]
    pub working_dir: String,
    #[serde(default)]
    pub launch_args: String,
    #[serde(default)]
    pub use_locale_emulator: bool,
    /// Optional Steam AppID attached to ANY game (including non-Steam!) to pull Steam art & info.
    #[serde(default)]
    pub steam_appid: Option<u64>,
    #[serde(default)]
    pub vndb_id: Option<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub developer: String,
    #[serde(default)]
    pub publisher: String,
    #[serde(default)]
    pub release_date: String,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default)]
    pub cover_url: String,
    #[serde(default)]
    pub hero_url: String,
    #[serde(default)]
    pub logo_url: String,
    #[serde(default)]
    pub header_url: String,
    #[serde(default)]
    pub screenshots: Vec<String>,
    #[serde(default)]
    pub playtime_seconds: u64,
    #[serde(default)]
    pub last_played: Option<u64>,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub collections: Vec<String>,
    #[serde(default)]
    pub notes: String,
    #[serde(default = "default_true")]
    pub installed: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub steam_path: String,
    #[serde(default)]
    pub locale_emulator_path: String,
    #[serde(default)]
    pub steamgriddb_api_key: String,
    #[serde(default)]
    pub vn_folders: Vec<String>,
    #[serde(default)]
    pub custom_game_folders: Vec<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            steam_path: String::new(),
            locale_emulator_path: String::new(),
            steamgriddb_api_key: String::new(),
            vn_folders: Vec::new(),
            custom_game_folders: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LibraryState {
    #[serde(default)]
    pub games: Vec<GameEntry>,
    #[serde(default)]
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataSearchResult {
    pub source: String, // "steam" or "vndb"
    pub external_id: String,
    pub title: String,
    pub subtitle: String,
    pub thumbnail_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub added: usize,
    pub updated: usize,
    pub steam_found: usize,
    pub epic_found: usize,
    pub gog_found: usize,
    pub itch_found: usize,
    pub vn_found: usize,
    pub custom_found: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionEndedEvent {
    pub game_id: String,
    pub added_seconds: u64,
    pub total_seconds: u64,
    pub last_played: u64,
}
