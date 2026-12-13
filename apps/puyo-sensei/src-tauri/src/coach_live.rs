use serde::{Deserialize, Serialize};

use crate::board::{Board, Pair, Placement, BLUE, EMPTY, GREEN, RED, YELLOW};
use crate::evaluator::{recommend_moves, CoachGoal};
use crate::patterns::{
    assess_gtr, color_name, diagnose_board, find_stall_options, find_triggers, GtrStage,
};
use crate::tactics::{analyze_counter_vs_accept, TacticalAction};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiveStageInfo {
    pub id: String,
    pub number: u8,
    pub skill_key: String,
    pub title: String,
    pub subtitle: String,
    pub goal_text: String,
    pub rng_note: String,
    pub icon: String,
    pub accent: String,
    pub has_rival: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiveStageSetup {
    pub stage: LiveStageInfo,
    pub board_cells: Vec<u8>,
    pub opponent_cells: Vec<u8>,
    pub incoming_garbage: u32,
    pub goal: CoachGoal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChecklistStep {
    pub label: String,
    pub done: bool,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LiveTurnGuidance {
    pub action_badge: String,
    pub badge_tone: String, // "sky" | "gold" | "mint" | "coral" | "lav"
    pub mood: String,       // "happy" | "sparkle" | "thinking" | "sweat" | "cheer"
    pub coach_line: String,
    pub checklist: Vec<ChecklistStep>,
    pub recommended_placement: Option<Placement>,
    pub throw_to_side: bool,
    pub stage_progress_pct: u8,
    pub stage_progress_label: String,
    pub stage_cleared: bool,
    pub clear_message: String,
}

pub fn all_live_stages() -> Vec<LiveStageInfo> {
    vec![
        LiveStageInfo {
            id: "live_plan_ahead".to_string(),
            number: 1,
            skill_key: "planning_ahead".to_string(),
            title: "Read the RNG".to_string(),
            subtitle: "Plan with Active + Next + Then".to_string(),
            goal_text: "Build a 3+ chain ready board with random pieces and at most 2 split drops.".to_string(),
            rng_note: "100% Random 4-Color RNG from an empty board!".to_string(),
            icon: "🔭".to_string(),
            accent: "#2492ff".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_gtr_builder".to_string(),
            number: 2,
            skill_key: "gtr_foundation".to_string(),
            title: "Build GTR Live".to_string(),
            subtitle: "Learn what GTR is & build it yourself".to_string(),
            goal_text: "Build a real 7/7 GTR core from scratch using random RNG without burying Col 1.".to_string(),
            rng_note: "Empty board + random RNG! Toss off-colors to Cols 4-6.".to_string(),
            icon: "🏰".to_string(),
            accent: "#f23855".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_transition".to_string(),
            number: 3,
            skill_key: "transitions".to_string(),
            title: "Turn the Corner".to_string(),
            subtitle: "Zabuton cushion & 2nd floor from RNG".to_string(),
            goal_text: "Lay a fresh 3rd-color cushion over GTR & drop your 4th Trigger color on Col 1 Row 5!".to_string(),
            rng_note: "Randomly colored GTR + random RNG every run!".to_string(),
            icon: "🌈".to_string(),
            accent: "#ffd426".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_key_puyo".to_string(),
            number: 4,
            skill_key: "key_puyos".to_string(),
            title: "Hunt the Key Puyo".to_string(),
            subtitle: "Suspend a floating key without popping early".to_string(),
            goal_text: "Toss non-key colors aside cleanly, then drop a suspended Key Puyo to unlock 4+ chains!".to_string(),
            rng_note: "Randomly colored board + random RNG! Wait patiently for your key.".to_string(),
            icon: "🔑".to_string(),
            accent: "#8a4fe0".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_stalling".to_string(),
            number: 5,
            skill_key: "stalling".to_string(),
            title: "Side Stall Master".to_string(),
            subtitle: "Turn right-side colors into a 2-chain poke".to_string(),
            goal_text: "Build & fire a 2+ chain poke on Cols 5-6 while keeping your 3+ chain GTR untouched!".to_string(),
            rng_note: "Randomly colored GTR + random RNG! Turn right-side drops into ammo.".to_string(),
            icon: "⚡".to_string(),
            accent: "#16a85c".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_counter_vs_accept".to_string(),
            number: 6,
            skill_key: "counter_vs_accept".to_string(),
            title: "Counter vs Eat".to_string(),
            subtitle: "Live Battle with real garbage math".to_string(),
            goal_text: "Play a live random-RNG battle: eat 1-row pokes, counter heavy attacks, or KO your rival!".to_string(),
            rng_note: "Full live random RNG match with Sousai vs Uke coaching!".to_string(),
            icon: "🛡️".to_string(),
            accent: "#ff7e29".to_string(),
            has_rival: true,
        },
    ]
}

fn permute_board_colors(board: &Board, seed: u64) -> Board {
    let mut map = [RED, GREEN, BLUE, YELLOW];
    let mut s = seed
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407);
    for i in (1..4).rev() {
        s = s.wrapping_mul(6364136223846793005).wrapping_add(1);
        let j = ((s >> 33) as usize) % (i + 1);
        map.swap(i, j);
    }
    let mut out = *board;
    for cell in &mut out.cells {
        if *cell >= RED && *cell <= YELLOW {
            *cell = map[(*cell - 1) as usize];
        }
    }
    out
}

pub fn create_live_stage_setup(stage_id: &str, seed: u64) -> LiveStageSetup {
    let stages = all_live_stages();
    let stage = stages
        .iter()
        .find(|s| s.id == stage_id)
        .cloned()
        .unwrap_or_else(|| stages[0].clone());

    let empty = Board::new();
    let gtr_3chain = Board::from_rows_top_down(&["RBG...", "RRBG..", "BBGG.."]);
    let gtr_no_key = Board::from_rows_top_down(&["YYY...", "RBG...", "RRBG..", "BBGG.."]);

    let (board, opponent, incoming, goal) = match stage.id.as_str() {
        "live_plan_ahead" => (empty, empty, 0, CoachGoal::PlanAhead),
        "live_gtr_builder" => (empty, empty, 0, CoachGoal::BalancedGtr),
        "live_transition" => (
            permute_board_colors(&gtr_3chain, seed),
            empty,
            0,
            CoachGoal::Transition,
        ),
        "live_key_puyo" => (
            permute_board_colors(&gtr_no_key, seed),
            empty,
            0,
            CoachGoal::KeyPuyo,
        ),
        "live_stalling" => (
            permute_board_colors(&gtr_3chain, seed),
            permute_board_colors(&gtr_3chain, seed.wrapping_add(17)),
            0,
            CoachGoal::StallHarass,
        ),
        "live_counter_vs_accept" => (empty, empty, 0, CoachGoal::BalancedGtr),
        _ => (empty, empty, 0, CoachGoal::BalancedGtr),
    };

    LiveStageSetup {
        stage,
        board_cells: board.to_vec(),
        opponent_cells: opponent.to_vec(),
        incoming_garbage: incoming,
        goal,
    }
}

fn pair_label(p: Pair) -> String {
    if p.axis == p.child {
        format!("Double {}", color_name(p.axis))
    } else {
        format!("{}/{}", color_name(p.axis), color_name(p.child))
    }
}

fn build_checklist(
    board: &Board,
    stage_id: &str,
    pot_chains: u32,
    moves_played: usize,
    total_chigiri: usize,
    max_stall_cleared: u32,
    tactical_wins: u32,
) -> Vec<ChecklistStep> {
    let gtr = assess_gtr(board);
    let hook = gtr.hook_color;
    let trig = gtr.trigger_color;

    let floor_hook_count =
        (board.get(0, 0) != EMPTY && board.get(0, 0) == hook) as u8
            + (board.get(1, 0) != EMPTY && board.get(1, 0) == hook) as u8;
    let trig_count = (board.get(0, 1) != EMPTY && board.get(0, 1) == trig) as u8
        + (board.get(1, 1) != EMPTY && board.get(1, 1) == trig) as u8
        + (board.get(0, 2) != EMPTY && board.get(0, 2) == trig) as u8;
    let seat_ready = board.get(2, 0) != EMPTY;
    let upper_hook_count =
        (board.get(1, 2) != EMPTY && board.get(1, 2) == hook) as u8
            + (board.get(2, 1) != EMPTY && board.get(2, 1) == hook) as u8;

    match stage_id {
        "live_gtr_builder" => {
            let s1 = floor_hook_count == 2;
            let s2 = trig_count == 3;
            let s3 = seat_ready && upper_hook_count == 2;
            let hook_lbl = if hook != EMPTY { color_name(hook) } else { "Hook" };
            let trig_lbl = if trig != EMPTY { color_name(trig) } else { "Trigger" };
            vec![
                ChecklistStep {
                    label: format!("Floor Hook: 2 {} at Cols 1-2 Row 1 ({}/2)", hook_lbl, floor_hook_count),
                    done: s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: format!("L-Trigger: 3 {} above Hook ({}/3)", trig_lbl, trig_count),
                    done: s2,
                    active: s1 && !s2,
                },
                ChecklistStep {
                    label: format!(
                        "Col 3 Seat + 2 Upper {} at C2R3 & C3R2 ({}/2)",
                        hook_lbl, upper_hook_count
                    ),
                    done: s3,
                    active: s1 && s2 && !s3,
                },
            ]
        }
        "live_transition" => {
            let s1 = gtr.cushion_ready;
            let s2 = gtr.transition_key_placed;
            let s3 = pot_chains >= 4 && s2;
            let trig_lbl = if trig != EMPTY { color_name(trig) } else { "Trigger" };
            let cush_lbl = if gtr.cushion_color != EMPTY {
                color_name(gtr.cushion_color)
            } else {
                "3rd Color"
            };
            vec![
                ChecklistStep {
                    label: format!("Lay {} Cushion across Row 4 (Cols 1-2)", cush_lbl),
                    done: s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: format!("Drop 4th {} on Col 1 Row 5 above Cushion", trig_lbl),
                    done: s2,
                    active: s1 && !s2,
                },
                ChecklistStep {
                    label: format!("Confirm 4+ Chain Ready (Now: {} ch)", pot_chains),
                    done: s3,
                    active: s1 && s2 && !s3,
                },
            ]
        }
        "live_key_puyo" => {
            let diag = diagnose_board(board, 0);
            let key_hint = diag
                .key_opportunities
                .first()
                .map(|k| format!("{} (stays suspended!)", color_name(k.color)))
                .unwrap_or_else(|| "Missing Bridge Color".to_string());
            let s1 = moves_played >= 1;
            let s2 = pot_chains >= 4;
            vec![
                ChecklistStep {
                    label: "Keep tail safe: toss non-key colors to Cols 4-6".to_string(),
                    done: s1 && pot_chains >= 1,
                    active: !s1,
                },
                ChecklistStep {
                    label: format!("Drop suspended Key: {}", key_hint),
                    done: s2,
                    active: !s2,
                },
                ChecklistStep {
                    label: format!("Reach 4+ Chain Ready without popping early ({}/4)", pot_chains),
                    done: s2,
                    active: false,
                },
            ]
        }
        "live_stalling" => {
            let diag = diagnose_board(board, 0);
            let s1 = pot_chains >= 3;
            let s2 = diag.tail_density >= 3 || max_stall_cleared >= 2;
            let s3 = max_stall_cleared >= 2 && s1;
            vec![
                ChecklistStep {
                    label: format!("Protect Left GTR intact ({} ch ready)", pot_chains),
                    done: s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: "Pair up random colors on Cols 5 & 6 (2-chain poke)".to_string(),
                    done: s2,
                    active: s1 && !s2,
                },
                ChecklistStep {
                    label: "Fire 2+ Chain Stall on the right without breaking GTR!".to_string(),
                    done: s3,
                    active: s1 && s2 && !s3,
                },
            ]
        }
        "live_plan_ahead" => {
            let s1 = moves_played >= 5;
            let s2 = total_chigiri <= 2;
            let s3 = pot_chains >= 3;
            vec![
                ChecklistStep {
                    label: format!("Keep drops flat: splits used {}/2 max", total_chigiri),
                    done: s2 && s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: format!("Place 5+ pairs reading NEXT & THEN ({}/5)", moves_played.min(5)),
                    done: s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: format!("Build 3+ Chain Threat ({}/3 ch)", pot_chains.min(3)),
                    done: s3,
                    active: s1 && !s3,
                },
            ]
        }
        "live_counter_vs_accept" => {
            vec![
                ChecklistStep {
                    label: "Eat 1-row pokes (6 garbage) if low & rival holds ammo".to_string(),
                    done: tactical_wins >= 1,
                    active: tactical_wins == 0,
                },
                ChecklistStep {
                    label: "Counter heavy 3+ row attacks or empty rivals!".to_string(),
                    done: tactical_wins >= 2,
                    active: tactical_wins == 1,
                },
                ChecklistStep {
                    label: format!("Score 3 Smart Calls or KO Rival ({}/3)", tactical_wins.min(3)),
                    done: tactical_wins >= 3,
                    active: tactical_wins == 2,
                },
            ]
        }
        _ => {
            let s1 = gtr.core_matches >= 5;
            let s2 = gtr.cushion_ready;
            let s3 = pot_chains >= 4;
            vec![
                ChecklistStep {
                    label: format!("Build Corner Structure (GTR {}/7)", gtr.core_matches),
                    done: s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: "Keep Col 1 Trigger open or lay Row 4 Cushion".to_string(),
                    done: s2,
                    active: s1 && !s2,
                },
                ChecklistStep {
                    label: format!("Grow Main Chain ({} ch ready)", pot_chains),
                    done: s3,
                    active: s1 && s2 && !s3,
                },
            ]
        }
    }
}

/// Real-time concept-driven coaching for random RNG!
/// Teaches the player WHY and HOW to think about the current random pair instead of spoon-feeding a shadow!
#[allow(clippy::too_many_arguments)]
pub fn compute_live_turn_guidance(
    board: &Board,
    opponent_board: &Board,
    active: Pair,
    next1: Option<Pair>,
    next2: Option<Pair>,
    stage_id: &str,
    goal: CoachGoal,
    incoming_garbage: u32,
    moves_played: usize,
    total_chigiri: usize,
    max_stall_cleared: u32,
    tactical_wins: u32,
    elapsed_secs: u32,
) -> LiveTurnGuidance {
    let diag = diagnose_board(board, elapsed_secs);
    let gtr = assess_gtr(board);
    let pot_chains = diag.best_trigger.as_ref().map(|t| t.chains).unwrap_or(0);
    let checklist = build_checklist(
        board,
        stage_id,
        pot_chains,
        moves_played,
        total_chigiri,
        max_stall_cleared,
        tactical_wins,
    );

    // 1. Evaluate stage completion & progress bar
    let (progress_pct, progress_label, stage_cleared, clear_message) = match stage_id {
        "live_plan_ahead" => {
            let chain_part = (pot_chains.min(3) * 24) as u8;
            let move_part = (moves_played.min(6) * 5) as u8;
            let pct = (chain_part + move_part).min(100);
            let cleared =
                pot_chains >= 3 && moves_played >= 5 && total_chigiri <= 2 && !board.is_topped_out();
            let label = format!("Chain Ready: {}/3 · Splits: {}/2", pot_chains, total_chigiri);
            let msg = format!(
                "Awesome RNG reading! You built a {}-chain threat cleanly with only {} split drop{}!",
                pot_chains,
                total_chigiri,
                if total_chigiri == 1 { "" } else { "s" }
            );
            (if cleared { 100 } else { pct }, label, cleared, msg)
        }
        "live_gtr_builder" => {
            let pct = ((gtr.core_matches as u32 * 100) / 7).min(100) as u8;
            let cleared = gtr.core_matches == 7
                && gtr.trigger_accessible
                && !gtr.trigger_buried
                && !gtr.color_conflict;
            let label = format!("GTR Core: {}/7", gtr.core_matches);
            let msg = format!(
                "You built a real GTR yourself from random RNG! {} L-Trigger holds your 4 {} Hook Puyos apart cleanly!",
                color_name(gtr.trigger_color),
                color_name(gtr.hook_color)
            );
            (if cleared { 100 } else { pct }, label, cleared, msg)
        }
        "live_transition" => {
            let mut pct = if gtr.cushion_ready { 55 } else { 20 };
            if gtr.transition_key_placed {
                pct = 85;
            }
            let cleared = gtr.transition_key_placed && pot_chains >= 4 && !gtr.col3_choked;
            if cleared {
                pct = 100;
            }
            let label = if gtr.transition_key_placed {
                format!("Transition Linked! ({}-ch)", pot_chains)
            } else if gtr.cushion_ready {
                format!("Cushion Set! Need {} on Col 1", color_name(gtr.trigger_color))
            } else {
                "Lay Row 4 Cushion (3rd Color)".to_string()
            };
            let msg = format!(
                "Silky corner turn! Clearing your {} Zabuton now drops {} straight into your GTR for a {}-chain!",
                color_name(gtr.cushion_color),
                color_name(gtr.trigger_color),
                pot_chains
            );
            (pct, label, cleared, msg)
        }
        "live_key_puyo" => {
            let cleared = pot_chains >= 4 && !board.is_topped_out();
            let pct = if cleared {
                100
            } else if !diag.key_opportunities.is_empty() {
                55
            } else {
                30
            };
            let label = if cleared {
                format!("Key Linked! ({}-ch Ready)", pot_chains)
            } else if let Some(k) = diag.key_opportunities.first() {
                format!("Waiting for Key Color: {}", color_name(k.color))
            } else {
                format!("Chain Ready: {}/4", pot_chains)
            };
            let msg = format!(
                "Boom! You stayed patient through random off-colors and dropped the floating key to unlock a {}-chain!",
                pot_chains
            );
            (pct, label, cleared, msg)
        }
        "live_stalling" => {
            let cleared = max_stall_cleared >= 2 && pot_chains >= 3;
            let pct = if cleared {
                100
            } else {
                (25 + (diag.tail_density.min(6) * 10) as u8).min(85)
            };
            let label = if cleared {
                "2-Chain Stall Fired!".to_string()
            } else {
                format!("Right Ammo · GTR: {}-ch", pot_chains)
            };
            let msg = format!(
                "Clean side poke! You fired a {}-chain stall from right-side colors while keeping your {}-chain GTR alive!",
                max_stall_cleared, pot_chains
            );
            (pct, label, cleared, msg)
        }
        "live_counter_vs_accept" => {
            let cleared = tactical_wins >= 3;
            let pct = ((tactical_wins.min(3) * 100) / 3) as u8;
            let label = format!("Smart Calls: {}/3", tactical_wins);
            let msg = "Midgame Mastery! You read garbage threats like a real Tsu player!".to_string();
            (pct, label, cleared, msg)
        }
        _ => {
            let pct = ((pot_chains.min(6) * 100) / 6) as u8;
            let label = format!("Chain Ready: {} ch", pot_chains);
            (pct, label, false, String::new())
        }
    };

    // 2. Live incoming garbage -> Counter vs Eat concept coaching!
    if incoming_garbage > 0 {
        let tac = analyze_counter_vs_accept(
            board,
            opponent_board,
            incoming_garbage,
            active,
            next1,
            elapsed_secs,
        );
        let best_branch = tac
            .branches
            .iter()
            .find(|b| b.action == tac.recommended_action);
        let rec_pl = best_branch.and_then(|b| b.recommended_placement);

        let (badge, tone, mood, line, toss) = match tac.recommended_action {
            TacticalAction::Accept => (
                "EAT THE GARBAGE!".to_string(),
                "mint".to_string(),
                "happy".to_string(),
                format!(
                    "Only {} garbage ({:.1} rows) incoming! Why eat it? Your board is safe, and burning your {}-chain now wastes your win condition. Park {} cleanly on the right!",
                    incoming_garbage,
                    tac.incoming_rows,
                    tac.player_main_chains.max(pot_chains),
                    pair_label(active)
                ),
                true,
            ),
            TacticalAction::Stall => (
                "QUICK STALL!".to_string(),
                "gold".to_string(),
                "sparkle".to_string(),
                format!(
                    "You can trim those {} garbage with a small 1-2 chain poke WITHOUT touching your main build underneath!",
                    incoming_garbage
                ),
                false,
            ),
            TacticalAction::ExtendAndCounter => (
                "EXTEND +1 FIRST!".to_string(),
                "lav".to_string(),
                "sparkle".to_string(),
                format!(
                    "Your current chain is slightly short of {} garbage! Use {} to drop one more link/key first, then crush it next turn!",
                    incoming_garbage,
                    pair_label(active)
                ),
                false,
            ),
            TacticalAction::FireMain => (
                "COUNTER NOW!".to_string(),
                "coral".to_string(),
                "cheer".to_string(),
                format!(
                    "{} garbage ({:.1} rows) is too heavy to eat safely! Pull your trigger now to offset it and blast leftovers back!",
                    incoming_garbage,
                    tac.incoming_rows
                ),
                false,
            ),
        };

        return LiveTurnGuidance {
            action_badge: badge,
            badge_tone: tone,
            mood,
            coach_line: line,
            checklist,
            recommended_placement: rec_pl,
            throw_to_side: toss,
            stage_progress_pct: progress_pct,
            stage_progress_label: progress_label,
            stage_cleared,
            clear_message,
        };
    }

    // 3. Lookahead calculation (kept for on-demand Hint button & off-color detection!)
    let recs = recommend_moves(board, active, next1, next2, goal, elapsed_secs);
    let best_pl = recs.first().map(|r| r.placement);
    let lands_right = best_pl
        .and_then(|pl| pl.columns())
        .map(|(ax, cx, _)| ax >= 3 && cx >= 3)
        .unwrap_or(false);

    let matching_key = diag
        .key_opportunities
        .iter()
        .find(|k| k.color == active.axis || k.color == active.child);
    let matching_hazard = diag
        .early_pop_hazards
        .iter()
        .find(|h| h.color == active.axis || h.color == active.child);

    // Stage 5: Stalling principle coaching
    if stage_id == "live_stalling" || goal == CoachGoal::StallHarass {
        let stalls = find_stall_options(board, active, elapsed_secs);
        if let Some(st) = stalls.iter().find(|s| s.stall_chains >= 2) {
            return LiveTurnGuidance {
                action_badge: "FIRE 2-CHAIN STALL!".to_string(),
                badge_tone: "mint".to_string(),
                mood: "cheer".to_string(),
                coach_line: format!(
                    "Your right-side 2-chain is live! Fire it with {} on Cols 5-6 — just make sure the spare puyo doesn't fall into your GTR tail!",
                    pair_label(active)
                ),
                checklist,
                recommended_placement: Some(st.placement),
                throw_to_side: false,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }
        return LiveTurnGuidance {
            action_badge: "STACK RIGHT (COLS 5-6) →".to_string(),
            badge_tone: "sky".to_string(),
            mood: "thinking".to_string(),
            coach_line: format!(
                "Think of Cols 5 & 6 as your poke zone: stack {} there to pair up a quick 2-chain while keeping your left GTR totally untouched!",
                pair_label(active)
            ),
            checklist,
            recommended_placement: best_pl,
            throw_to_side: true,
            stage_progress_pct: progress_pct,
            stage_progress_label: progress_label,
            stage_cleared,
            clear_message,
        };
    }

    // Key Puyo concept spotlight
    if let Some(kp) = matching_key {
        return LiveTurnGuidance {
            action_badge: "KEY COLOR ARRIVED! 🔑".to_string(),
            badge_tone: "lav".to_string(),
            mood: "sparkle".to_string(),
            coach_line: format!(
                "Remember how Key Puyos work: dropping {} on top of the color that clears BEFORE it stays suspended, bridging your chain from {} to {} chains!",
                color_name(kp.color),
                kp.base_chains,
                kp.extended_chains
            ),
            checklist,
            recommended_placement: best_pl,
            throw_to_side: false,
            stage_progress_pct: progress_pct,
            stage_progress_label: progress_label,
            stage_cleared,
            clear_message,
        };
    }

    // Early Pop Hazard concept warning
    if let Some(hz) = matching_hazard {
        if stage_id == "live_key_puyo" || pot_chains >= 3 {
            return LiveTurnGuidance {
                action_badge: "WATCH FOR EARLY POP!".to_string(),
                badge_tone: "coral".to_string(),
                mood: "sweat".to_string(),
                coach_line: format!(
                    "Heads up! You have 3 {}s waiting in your chain on Col {}. Dropping {} there now pops a weak 1-chain and breaks your {}-chain — send it somewhere safe!",
                    color_name(hz.color),
                    hz.col + 1,
                    color_name(hz.color),
                    hz.ruined_chains_from
                ),
                checklist,
                recommended_placement: best_pl,
                throw_to_side: lands_right,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }
    }

    // GTR & Transition concept coaching (teaches the WHY & STRUCTURE, never just coordinates!)
    if stage_id == "live_gtr_builder"
        || stage_id == "live_transition"
        || goal == CoachGoal::BalancedGtr
        || goal == CoachGoal::Transition
    {
        let hook = gtr.hook_color;
        let trig = gtr.trigger_color;
        let has_hook = hook != EMPTY && (active.axis == hook || active.child == hook);
        let has_trig = trig != EMPTY && (active.axis == trig || active.child == trig);

        // Empty board: explain how GTR picks its colors dynamically from RNG!
        if gtr.stage == GtrStage::Empty {
            let next_str = next1
                .map(|n| format!(" (NEXT is {})", pair_label(n)))
                .unwrap_or_default();
            return LiveTurnGuidance {
                action_badge: "STEP 1: PICK HOOK COLOR!".to_string(),
                badge_tone: "sky".to_string(),
                mood: "happy".to_string(),
                coach_line: format!(
                    "Start GTR with {}!{} Put 2 matching Puyos flat on Cols 1-2 Row 1 as your Hook base — or if split, seed Col 1 & Col 2 and let NEXT decide which color is your Hook!",
                    pair_label(active),
                    next_str
                ),
                checklist,
                recommended_placement: best_pl,
                throw_to_side: false,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }

        // Off-colors while building GTR -> explain WHY we throw them right (or use as Col 3 seat!)
        if gtr.core_matches >= 2 && gtr.core_matches < 7 && !has_hook && !has_trig {
            let needs_col3_seat = board.col_height(2) == 0;
            let line = if needs_col3_seat {
                format!(
                    "{} aren't your {} Hook or {} Trigger — awesome! Drop 1 on Col 3 Row 1 as the floor seat (so your upper {} Hook can perch at Col 3 Row 2!) and spill the other right!",
                    pair_label(active),
                    color_name(hook),
                    color_name(trig),
                    color_name(hook)
                )
            } else {
                format!(
                    "{} don't belong in your {}/{} GTR! Throw them neatly over to Cols 4-6 to start a tail while you wait — never bury Col 1 with off-colors!",
                    pair_label(active),
                    color_name(trig),
                    color_name(hook)
                )
            };
            return LiveTurnGuidance {
                action_badge: if needs_col3_seat {
                    "SET COL 3 SEAT!".to_string()
                } else {
                    "TOSS TO RIGHT →".to_string()
                },
                badge_tone: "gold".to_string(),
                mood: "thinking".to_string(),
                coach_line: line,
                checklist,
                recommended_placement: best_pl,
                throw_to_side: !needs_col3_seat,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }

        // Needed GTR color arrived -> explain the exact GTR role!
        if gtr.core_matches > 0 && gtr.core_matches < 7 && (has_hook || has_trig) {
            let floor_hook_done = board.get(0, 0) == hook && board.get(1, 0) == hook;
            let trig_done =
                board.get(0, 1) == trig && board.get(1, 1) == trig && board.get(0, 2) == trig;
            let line = if !floor_hook_done && has_hook {
                format!(
                    "Your Hook color ({}) is here! Put 2 {}s on the bottom floor (Cols 1 & 2 Row 1) to anchor GTR!",
                    color_name(hook),
                    color_name(hook)
                )
            } else if !trig_done && has_trig {
                format!(
                    "Your Trigger color ({}) arrived! Shape 3 {}s into an L-wall on Cols 1-2 above your {} Hook so the Hook stays split until firing!",
                    color_name(trig),
                    color_name(trig),
                    color_name(hook)
                )
            } else {
                format!(
                    "Your Hook color ({}) arrived! Place the upper 2 {}s at Col 2 Row 3 & Col 3 Row 2 — when {} pops, Col 2 drops straight down to link all 4 {}s!",
                    color_name(hook),
                    color_name(hook),
                    color_name(trig),
                    color_name(hook)
                )
            };
            return LiveTurnGuidance {
                action_badge: "GTR COLOR HERE!".to_string(),
                badge_tone: "mint".to_string(),
                mood: "sparkle".to_string(),
                coach_line: line,
                checklist,
                recommended_placement: best_pl,
                throw_to_side: false,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }

        // GTR Complete -> teach the Zabuton Cushion & Transition Key concept!
        if gtr.core_matches >= 6 && !gtr.transition_key_placed {
            if gtr.cushion_ready && has_trig {
                return LiveTurnGuidance {
                    action_badge: "DROP 4TH TRIGGER!".to_string(),
                    badge_tone: "mint".to_string(),
                    mood: "cheer".to_string(),
                    coach_line: format!(
                        "Here's your {}! Place ONE {} on Col 1 Row 5 right above your {} Zabuton — clearing the cushion will drop it onto your L-trigger!",
                        color_name(trig),
                        color_name(trig),
                        color_name(gtr.cushion_color)
                    ),
                    checklist,
                    recommended_placement: best_pl,
                    throw_to_side: false,
                    stage_progress_pct: progress_pct,
                    stage_progress_label: progress_label,
                    stage_cleared,
                    clear_message,
                };
            }
            if !gtr.cushion_ready && (has_hook || has_trig) && lands_right {
                return LiveTurnGuidance {
                    action_badge: "TOSS TO RIGHT →".to_string(),
                    badge_tone: "gold".to_string(),
                    mood: "thinking".to_string(),
                    coach_line: format!(
                        "Don't put {} or {} on Row 4 or it will collide with GTR! Toss {} neatly to Cols 4-6 while waiting for a fresh 3rd cushion color!",
                        color_name(trig),
                        color_name(hook),
                        pair_label(active)
                    ),
                    checklist,
                    recommended_placement: best_pl,
                    throw_to_side: true,
                    stage_progress_pct: progress_pct,
                    stage_progress_label: progress_label,
                    stage_cleared,
                    clear_message,
                };
            }
            if !gtr.cushion_ready && !has_hook && !has_trig {
                return LiveTurnGuidance {
                    action_badge: "LAY ZABUTON CUSHION!".to_string(),
                    badge_tone: "sky".to_string(),
                    mood: "sparkle".to_string(),
                    coach_line: format!(
                        "Fresh 3rd color ({})! Lay matching Puyos across Row 4 (Cols 1-2) as your Zabuton cushion so your 2nd floor can turn the corner cleanly!",
                        pair_label(active)
                    ),
                    checklist,
                    recommended_placement: best_pl,
                    throw_to_side: false,
                    stage_progress_pct: progress_pct,
                    stage_progress_label: progress_label,
                    stage_cleared,
                    clear_message,
                };
            }
        }
    }

    if lands_right && gtr.core_matches >= 3 {
        return LiveTurnGuidance {
            action_badge: "TOSS TO RIGHT →".to_string(),
            badge_tone: "gold".to_string(),
            mood: "happy".to_string(),
            coach_line: format!(
                "No need to crowd the left corner! Park {} neatly on Cols 4-6 to grow your chain tail and keep Col 1 breathing!",
                pair_label(active)
            ),
            checklist,
            recommended_placement: best_pl,
            throw_to_side: true,
            stage_progress_pct: progress_pct,
            stage_progress_label: progress_label,
            stage_cleared,
            clear_message,
        };
    }

    let triggers = find_triggers(board, elapsed_secs);
    let can_fire_big = triggers.first().map(|t| t.chains).unwrap_or(0) >= 4;
    let next_note = next1
        .map(|n| format!(" Look ahead to NEXT ({}) before deciding!", pair_label(n)))
        .unwrap_or_default();

    LiveTurnGuidance {
        action_badge: if can_fire_big {
            format!("{}-CHAIN ARMED! 🔥", pot_chains)
        } else {
            "PLAN WITH NEXT!".to_string()
        },
        badge_tone: if can_fire_big { "coral" } else { "sky" }.to_string(),
        mood: if can_fire_big { "sparkle" } else { "happy" }.to_string(),
        coach_line: format!(
            "Place {} cleanly to pair matching colors and keep column heights smooth!{}",
            pair_label(active),
            next_note
        ),
        checklist,
        recommended_placement: best_pl,
        throw_to_side: lands_right,
        stage_progress_pct: progress_pct,
        stage_progress_label: progress_label,
        stage_cleared,
        clear_message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_live_coach_says_toss_bad_colors_to_right_during_gtr() {
        let b = Board::from_rows_top_down(&["R.....", "RR....", "BBG..."]);
        let g = compute_live_turn_guidance(
            &b,
            &Board::new(),
            Pair::new(YELLOW, GREEN),
            Some(Pair::new(BLUE, BLUE)),
            Some(Pair::new(RED, YELLOW)),
            "live_gtr_builder",
            CoachGoal::BalancedGtr,
            0,
            3,
            0,
            0,
            0,
            0,
        );
        assert!(g.throw_to_side);
        assert_eq!(g.checklist.len(), 3);
        assert!(g.action_badge.contains("RIGHT") || g.coach_line.contains("Cols 4-6"));
    }

    #[test]
    fn test_all_6_live_rng_stages_generate_clean_boards() {
        for stage in all_live_stages() {
            let setup = create_live_stage_setup(&stage.id, 12345);
            let mut b = Board::from_vec(&setup.board_cells);
            assert!(!b.is_topped_out());
            let res = b.resolve_chains(false, 0, false);
            assert_eq!(res.chains, 0, "Live stage {} started with auto-pop!", stage.id);
        }
    }
}
