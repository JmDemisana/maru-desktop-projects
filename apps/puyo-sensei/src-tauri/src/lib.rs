pub mod ai_opponent;
pub mod board;
pub mod coach_live;
pub mod curriculum;
pub mod evaluator;
pub mod patterns;
pub mod profile;
pub mod tactics;

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::ai_opponent::{choose_ai_move, AiMoveDecision, AiStyle};
use crate::board::{Board, ChainResult, Pair, Placement};
use crate::coach_live::{
    all_live_stages, compute_live_turn_guidance, create_live_stage_setup, LiveStageInfo,
    LiveStageSetup, LiveTurnGuidance,
};
use crate::curriculum::{
    all_curated_drills, all_skill_tracks, check_drill_outcome, DrillCheckResult, DrillSpec,
    SkillTrack,
};
use crate::evaluator::{
    recommend_moves, review_player_move, CoachGoal, MoveGrade, MoveReview, MoveSuggestion,
};
use crate::patterns::{diagnose_board, simulate_trigger_preview, BoardDiagnosis};
use crate::profile::{
    load_profile, save_profile, Keybinds, PersonalMistakeDrill, UserProfile,
};
use crate::tactics::{analyze_counter_vs_accept, TacticalAnalysis};

struct AppState {
    profile: Mutex<UserProfile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BootstrapPayload {
    pub profile: UserProfile,
    pub recommended_skill: String,
    pub tracks: Vec<SkillTrack>,
    pub drills: Vec<DrillSpec>,
    pub live_stages: Vec<LiveStageInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StepPlacementResponse {
    pub board_after: Vec<u8>,
    pub chain: ChainResult,
    pub chigiri: usize,
    pub topped_out: bool,
    pub diagnosis: BoardDiagnosis,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReviewAndRecordResponse {
    pub review: MoveReview,
    pub profile: UserProfile,
    pub recommended_skill: String,
}

#[tauri::command]
fn get_bootstrap(state: State<'_, AppState>) -> BootstrapPayload {
    let prof = state.profile.lock().unwrap().clone();
    let rec = prof.recommended_skill();
    BootstrapPayload {
        profile: prof,
        recommended_skill: rec,
        tracks: all_skill_tracks(),
        drills: all_curated_drills(),
        live_stages: all_live_stages(),
    }
}

#[tauri::command]
fn start_live_stage(stage_id: String, seed: u64) -> LiveStageSetup {
    create_live_stage_setup(&stage_id, seed)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn get_live_turn_guidance(
    board_cells: Vec<u8>,
    opponent_cells: Vec<u8>,
    active: Pair,
    next1: Option<Pair>,
    next2: Option<Pair>,
    stage_id: String,
    goal: CoachGoal,
    incoming_garbage: u32,
    moves_played: usize,
    total_chigiri: usize,
    max_stall_cleared: u32,
    tactical_wins: u32,
    max_chain_fired: u32,
    elapsed_secs: u32,
) -> LiveTurnGuidance {
    let b = Board::from_vec(&board_cells);
    let opp = Board::from_vec(&opponent_cells);
    compute_live_turn_guidance(
        &b,
        &opp,
        active,
        next1,
        next2,
        &stage_id,
        goal,
        incoming_garbage,
        moves_played,
        total_chigiri,
        max_stall_cleared,
        tactical_wins,
        max_chain_fired,
        elapsed_secs,
    )
}

#[tauri::command]
fn mark_live_stage_cleared(
    state: State<'_, AppState>,
    stage_id: String,
    skill_key: String,
) -> Result<(UserProfile, String), String> {
    let mut prof = state.profile.lock().unwrap();
    prof.mark_drill_completed(&stage_id, &skill_key);
    let _ = save_profile(&prof);
    let rec = prof.recommended_skill();
    Ok((prof.clone(), rec))
}

#[tauri::command]
fn save_keybinds(state: State<'_, AppState>, keybinds: Keybinds) -> Result<UserProfile, String> {
    let mut prof = state.profile.lock().unwrap();
    prof.keybinds = keybinds;
    save_profile(&prof)?;
    Ok(prof.clone())
}

#[tauri::command]
fn apply_move_and_diagnose(
    board_cells: Vec<u8>,
    pair: Pair,
    placement: Placement,
    elapsed_secs: u32,
    all_clear_pending: bool,
) -> Result<StepPlacementResponse, String> {
    let mut b = Board::from_vec(&board_cells);
    let (chigiri, _, _) = b
        .apply_placement(pair, placement)
        .ok_or_else(|| "Illegal placement".to_string())?;
    let chain = b.resolve_chains(true, elapsed_secs, all_clear_pending);
    let topped_out = b.is_topped_out();
    let diagnosis = diagnose_board(&b, elapsed_secs);

    Ok(StepPlacementResponse {
        board_after: b.to_vec(),
        chain,
        chigiri,
        topped_out,
        diagnosis,
    })
}

#[tauri::command]
fn diagnose_board_state(board_cells: Vec<u8>, elapsed_secs: u32) -> BoardDiagnosis {
    let b = Board::from_vec(&board_cells);
    diagnose_board(&b, elapsed_secs)
}

#[tauri::command]
fn get_move_hint(
    board_cells: Vec<u8>,
    active: Pair,
    next1: Option<Pair>,
    next2: Option<Pair>,
    goal: CoachGoal,
    elapsed_secs: u32,
) -> Vec<MoveSuggestion> {
    let b = Board::from_vec(&board_cells);
    recommend_moves(&b, active, next1, next2, goal, elapsed_secs)
}

#[tauri::command]
fn preview_chain_trigger(
    board_cells: Vec<u8>,
    col: usize,
    color: u8,
    elapsed_secs: u32,
) -> ChainResult {
    let b = Board::from_vec(&board_cells);
    simulate_trigger_preview(&b, col, color, elapsed_secs)
}

#[tauri::command]
fn review_move_and_update_profile(
    state: State<'_, AppState>,
    board_before: Vec<u8>,
    active: Pair,
    player_placement: Placement,
    next1: Option<Pair>,
    next2: Option<Pair>,
    goal: CoachGoal,
    elapsed_secs: u32,
    chains_fired: u32,
    capture_board: Option<Vec<u8>>,
    capture_queue: Option<Vec<Pair>>,
    incoming_garbage: u32,
    now_ms: u64,
) -> Result<ReviewAndRecordResponse, String> {
    let b = Board::from_vec(&board_before);
    let review = review_player_move(
        &b,
        active,
        player_placement,
        next1,
        next2,
        goal,
        elapsed_secs,
    );

    let mut prof = state.profile.lock().unwrap();
    prof.total_moves_coached += 1;
    if chains_fired > prof.best_chain_ever {
        prof.best_chain_ever = chains_fired;
    }

    let primary_skill = review
        .capture_skill
        .as_deref()
        .unwrap_or(match goal {
            CoachGoal::BalancedGtr => "gtr_foundation",
            CoachGoal::PlanAhead => "planning_ahead",
            CoachGoal::Transition => "transitions",
            CoachGoal::KeyPuyo => "key_puyos",
            CoachGoal::StallHarass => "stalling",
            CoachGoal::FireMain => "counter_vs_accept",
        });

    match review.grade {
        MoveGrade::Brilliant => prof.record_skill_delta(primary_skill, 2.2, false),
        MoveGrade::Good => prof.record_skill_delta(primary_skill, 1.0, false),
        MoveGrade::Inaccuracy => prof.record_skill_delta(primary_skill, -0.8, false),
        MoveGrade::Mistake => prof.record_skill_delta(primary_skill, -2.5, true),
        MoveGrade::Blunder => prof.record_skill_delta(primary_skill, -4.5, true),
    }

    // Automatically capture personal Mistake Replay Drill (2 moves before the blunder if provided!)
    if review.should_capture_drill {
        let drill_board = capture_board.unwrap_or_else(|| board_before.clone());
        let mut drill_queue = capture_queue.unwrap_or_default();
        if drill_queue.is_empty() {
            drill_queue.push(active);
            if let Some(n1) = next1 {
                drill_queue.push(n1);
            }
            if let Some(n2) = next2 {
                drill_queue.push(n2);
            }
        }
        let tag_label = review
            .mistake_tags
            .first()
            .map(|t| t.label().to_string())
            .unwrap_or_else(|| "Missed Better Lookahead".to_string());
        let id = format!("mistake_{}", now_ms);
        prof.add_personal_mistake(PersonalMistakeDrill {
            id,
            created_at_ms: now_ms,
            skill_key: primary_skill.to_string(),
            tag_label,
            summary: review.feedback.clone(),
            board_cells: drill_board,
            queue: drill_queue,
            incoming_garbage,
            best_col: review.best_suggestion.placement.col,
            best_rot: review.best_suggestion.placement.rot,
            resolved: false,
        });
    }

    let _ = save_profile(&prof);
    let rec = prof.recommended_skill();

    Ok(ReviewAndRecordResponse {
        review,
        profile: prof.clone(),
        recommended_skill: rec,
    })
}

#[tauri::command]
fn check_drill(
    state: State<'_, AppState>,
    drill_id: String,
    skill_key: String,
    board_after: Vec<u8>,
    moves_played: usize,
    total_chains_fired: u32,
    max_single_chain: u32,
    total_nuisance_fired: u32,
    total_garbage_cleared: u32,
    total_chigiri: usize,
) -> Result<(DrillCheckResult, UserProfile, String), String> {
    let b = Board::from_vec(&board_after);
    let res = check_drill_outcome(
        &drill_id,
        &b,
        moves_played,
        total_chains_fired,
        max_single_chain,
        total_nuisance_fired,
        total_garbage_cleared,
        total_chigiri,
    );

    let mut prof = state.profile.lock().unwrap();
    if res.passed {
        prof.mark_drill_completed(&drill_id, &skill_key);
        let _ = save_profile(&prof);
    } else if res.failed {
        prof.record_skill_delta(&skill_key, -1.5, true);
        let _ = save_profile(&prof);
    }
    let rec = prof.recommended_skill();
    Ok((res, prof.clone(), rec))
}

#[tauri::command]
fn resolve_personal_mistake(
    state: State<'_, AppState>,
    mistake_id: String,
) -> Result<(UserProfile, String), String> {
    let mut prof = state.profile.lock().unwrap();
    let mut skill_hit = None;
    for pm in &mut prof.personal_mistakes {
        if pm.id == mistake_id && !pm.resolved {
            pm.resolved = true;
            skill_hit = Some(pm.skill_key.clone());
        }
    }
    if let Some(sk) = skill_hit {
        prof.record_skill_delta(&sk, 8.0, false);
    }
    let _ = save_profile(&prof);
    let rec = prof.recommended_skill();
    Ok((prof.clone(), rec))
}

#[tauri::command]
fn analyze_tactical_decision(
    player_board: Vec<u8>,
    opponent_board: Vec<u8>,
    incoming_garbage: u32,
    active: Pair,
    next1: Option<Pair>,
    elapsed_secs: u32,
) -> TacticalAnalysis {
    let pb = Board::from_vec(&player_board);
    let ob = Board::from_vec(&opponent_board);
    analyze_counter_vs_accept(&pb, &ob, incoming_garbage, active, next1, elapsed_secs)
}

#[tauri::command]
fn get_ai_move(
    ai_board: Vec<u8>,
    active: Pair,
    next1: Option<Pair>,
    incoming_garbage: u32,
    style: AiStyle,
    elapsed_secs: u32,
) -> AiMoveDecision {
    let b = Board::from_vec(&ai_board);
    choose_ai_move(&b, active, next1, incoming_garbage, style, elapsed_secs)
}

#[tauri::command]
fn drop_nuisance_on_board(board_cells: Vec<u8>, count: u32, seed: u64) -> (Vec<u8>, u32, bool) {
    let mut b = Board::from_vec(&board_cells);
    let dropped = b.drop_garbage(count, seed);
    let topped = b.is_topped_out();
    (b.to_vec(), dropped, topped)
}

#[tauri::command]
fn reset_skill_profile(state: State<'_, AppState>) -> Result<(UserProfile, String), String> {
    let mut prof = state.profile.lock().unwrap();
    let saved_keys = prof.keybinds.clone();
    *prof = UserProfile::default();
    prof.keybinds = saved_keys;
    save_profile(&prof)?;
    let rec = prof.recommended_skill();
    Ok((prof.clone(), rec))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_profile = load_profile();
    tauri::Builder::default()
        .manage(AppState {
            profile: Mutex::new(initial_profile),
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            start_live_stage,
            get_live_turn_guidance,
            mark_live_stage_cleared,
            save_keybinds,
            apply_move_and_diagnose,
            diagnose_board_state,
            get_move_hint,
            preview_chain_trigger,
            review_move_and_update_profile,
            check_drill,
            resolve_personal_mistake,
            analyze_tactical_decision,
            get_ai_move,
            drop_nuisance_on_board,
            reset_skill_profile,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Puyo Sensei");
}
