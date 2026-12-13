use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::board::Pair;

pub const ALL_SKILLS: [&str; 6] = [
    "planning_ahead",
    "gtr_foundation",
    "transitions",
    "key_puyos",
    "stalling",
    "counter_vs_accept",
];

fn default_feel_preset() -> String {
    "ppt".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Keybinds {
    pub preset: String, // "arrows" | "asd" | "custom"
    #[serde(default = "default_feel_preset")]
    pub feel_preset: String, // "ppt" | "champions" | "custom"
    pub move_left: String,
    pub move_right: String,
    pub soft_drop: String,
    pub hard_drop: String,
    pub rotate_ccw: String,
    pub rotate_cw: String,
    pub preview_chain: String,
    pub undo_move: String,
    pub hard_drop_enabled: bool,
    pub das_ms: u32,
    pub arr_ms: u32,
    pub colorblind_shapes: bool,
    pub show_gtr_overlay: bool,
    pub show_key_badges: bool,
    pub sound_enabled: bool,
}

impl Default for Keybinds {
    fn default() -> Self {
        Self {
            preset: "arrows".to_string(),
            feel_preset: "ppt".to_string(),
            move_left: "ArrowLeft".to_string(),
            move_right: "ArrowRight".to_string(),
            soft_drop: "ArrowDown".to_string(),
            hard_drop: "Space".to_string(),
            rotate_ccw: "KeyZ".to_string(),
            rotate_cw: "KeyX".to_string(),
            preview_chain: "Tab".to_string(),
            undo_move: "KeyU".to_string(),
            hard_drop_enabled: false, // Authentic Puyo Puyo Tetris default (toggleable with 1 click!)
            das_ms: 133, // PPT ~8 frames at 60Hz (Champions classic is 167ms / 10f)
            arr_ms: 20,  // PPT ~1.2 frames (Champions classic is 33ms / 2f)
            colorblind_shapes: false,
            show_gtr_overlay: true,
            show_key_badges: true,
            sound_enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillMetric {
    pub mastery: f32, // 0.0 ..= 100.0
    pub drills_completed: u32,
    pub good_moves: u32,
    pub mistakes: u32,
    pub streak: u32,
}

impl Default for SkillMetric {
    fn default() -> Self {
        Self {
            mastery: 20.0,
            drills_completed: 0,
            good_moves: 0,
            mistakes: 0,
            streak: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersonalMistakeDrill {
    pub id: String,
    pub created_at_ms: u64,
    pub skill_key: String,
    pub tag_label: String,
    pub summary: String,
    pub board_cells: Vec<u8>,
    pub queue: Vec<Pair>,
    pub incoming_garbage: u32,
    pub best_col: usize,
    pub best_rot: u8,
    pub resolved: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserProfile {
    pub skills: HashMap<String, SkillMetric>,
    pub completed_drills: Vec<String>,
    pub personal_mistakes: Vec<PersonalMistakeDrill>,
    pub keybinds: Keybinds,
    pub total_moves_coached: u64,
    pub best_chain_ever: u32,
}

impl Default for UserProfile {
    fn default() -> Self {
        let mut skills = HashMap::new();
        for key in ALL_SKILLS {
            skills.insert(key.to_string(), SkillMetric::default());
        }
        Self {
            skills,
            completed_drills: Vec::new(),
            personal_mistakes: Vec::new(),
            keybinds: Keybinds::default(),
            total_moves_coached: 0,
            best_chain_ever: 0,
        }
    }
}

impl UserProfile {
    pub fn ensure_all_skills(&mut self) {
        for key in ALL_SKILLS {
            self.skills.entry(key.to_string()).or_default();
        }
    }

    pub fn record_skill_delta(&mut self, skill_key: &str, delta: f32, was_mistake: bool) {
        self.ensure_all_skills();
        let entry = self
            .skills
            .entry(skill_key.to_string())
            .or_default();
        entry.mastery = (entry.mastery + delta).clamp(0.0, 100.0);
        if was_mistake {
            entry.mistakes += 1;
            entry.streak = 0;
        } else {
            entry.good_moves += 1;
            entry.streak += 1;
        }
    }

    pub fn mark_drill_completed(&mut self, drill_id: &str, skill_key: &str) {
        self.ensure_all_skills();
        if !self.completed_drills.iter().any(|d| d == drill_id) {
            self.completed_drills.push(drill_id.to_string());
        }
        let entry = self
            .skills
            .entry(skill_key.to_string())
            .or_default();
        entry.drills_completed += 1;
        entry.mastery = (entry.mastery + 12.0).clamp(0.0, 100.0);
        entry.streak += 1;
    }

    pub fn add_personal_mistake(&mut self, drill: PersonalMistakeDrill) {
        // Keep the latest 24 unresolved/recent personal drills so Mistake Lab stays sharp
        self.personal_mistakes.insert(0, drill);
        if self.personal_mistakes.len() > 24 {
            self.personal_mistakes.truncate(24);
        }
    }

    /// Adaptive Recommendation: picks the skill with highest mistake pressure / lowest mastery!
    pub fn recommended_skill(&self) -> String {
        let mut weakest = "planning_ahead".to_string();
        let mut lowest_priority_score = f32::INFINITY;
        for &key in &ALL_SKILLS {
            let m = self.skills.get(key).cloned().unwrap_or_default();
            // Lower score = higher priority to train next!
            let unresolved_count = self
                .personal_mistakes
                .iter()
                .filter(|pm| !pm.resolved && pm.skill_key == key)
                .count() as f32;
            let priority = m.mastery - unresolved_count * 12.0 - (m.mistakes as f32 * 1.5);
            if priority < lowest_priority_score {
                lowest_priority_score = priority;
                weakest = key.to_string();
            }
        }
        weakest
    }
}

pub fn profile_path() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("PuyoSensei").join("profile.json")
}

pub fn load_profile() -> UserProfile {
    let path = profile_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut prof) = serde_json::from_str::<UserProfile>(&raw) {
            prof.ensure_all_skills();
            return prof;
        }
    }
    UserProfile::default()
}

pub fn save_profile(profile: &UserProfile) -> Result<(), String> {
    let path = profile_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create profile dir: {}", e))?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(profile)
        .map_err(|e| format!("Failed to serialize profile: {}", e))?;
    fs::write(&tmp, json).map_err(|e| format!("Failed to write temp profile: {}", e))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed to save profile: {}", e))?;
    Ok(())
}
