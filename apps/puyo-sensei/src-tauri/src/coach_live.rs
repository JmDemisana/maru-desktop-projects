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
pub struct LiveTurnGuidance {
    pub action_badge: String,
    pub badge_tone: String, // "sky" | "gold" | "mint" | "coral" | "lav"
    pub mood: String,       // "happy" | "sparkle" | "thinking" | "sweat" | "cheer"
    pub coach_line: String,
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
            accent: "#45a2ff".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_gtr_builder".to_string(),
            number: 2,
            skill_key: "gtr_foundation".to_string(),
            title: "Build GTR Live".to_string(),
            subtitle: "Toss off-colors right, lock the 2+2 hook".to_string(),
            goal_text: "Build a real 7/7 GTR core from scratch using random RNG without burying Col 1.".to_string(),
            rng_note: "Empty board + random RNG! Bad colors go cleanly to Cols 4-6.".to_string(),
            icon: "🏰".to_string(),
            accent: "#ff5778".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_transition".to_string(),
            number: 3,
            skill_key: "transitions".to_string(),
            title: "Turn the Corner".to_string(),
            subtitle: "Zabuton cushion & 2nd floor from RNG".to_string(),
            goal_text: "Throw extra colors to the right until you complete a 4+ chain GTR transition!".to_string(),
            rng_note: "Randomly colored GTR + random RNG every single run!".to_string(),
            icon: "🌈".to_string(),
            accent: "#ffd23f".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_key_puyo".to_string(),
            number: 4,
            skill_key: "key_puyos".to_string(),
            title: "Hunt the Key Puyo".to_string(),
            subtitle: "Hold links open & drop the key on time".to_string(),
            goal_text: "Survive random off-colors without popping early, then drop a key to reach 4+ chains!".to_string(),
            rng_note: "Randomly colored board + random RNG! Wait patiently for your key.".to_string(),
            icon: "🔑".to_string(),
            accent: "#b47cff".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_stalling".to_string(),
            number: 5,
            skill_key: "stalling".to_string(),
            title: "Side Stall Master".to_string(),
            subtitle: "Turn trash colors into a 2-chain poke".to_string(),
            goal_text: "Stack random colors on Cols 5-6 and fire a 2+ chain stall while keeping your 3+ chain GTR safe!".to_string(),
            rng_note: "Randomly colored GTR + random RNG! Turn right-side drops into ammo.".to_string(),
            icon: "⚡".to_string(),
            accent: "#2cd488".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_counter_vs_accept".to_string(),
            number: 6,
            skill_key: "counter_vs_accept".to_string(),
            title: "Counter vs Eat".to_string(),
            subtitle: "Live Battle with real garbage timing".to_string(),
            goal_text: "Play a live random-RNG battle: eat small 1-row pokes, counter big attacks, or KO your rival!".to_string(),
            rng_note: "Full live random RNG match with real-time tactical callouts!".to_string(),
            icon: "🛡️".to_string(),
            accent: "#ff9442".to_string(),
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

/// Generates a fresh, color-randomized starting setup for any of the 6 Live RNG Dojo Stages!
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

/// Real-time pre-drop coaching for random RNG!
/// Reads the board + Active + Next 1 + Next 2 as soon as a piece spawns, and tells the player
/// whether to build GTR, toss bad colors cleanly to the right (Cols 4-6), drop a Key Puyo, stall, or counter/accept!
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

    // 1. Evaluate stage completion & progress bar first!
    let (progress_pct, progress_label, stage_cleared, clear_message) = match stage_id {
        "live_plan_ahead" => {
            let chain_part = (pot_chains.min(3) * 24) as u8;
            let move_part = (moves_played.min(6) * 5) as u8;
            let pct = (chain_part + move_part).min(100);
            let cleared = pot_chains >= 3 && moves_played >= 5 && total_chigiri <= 2 && !board.is_topped_out();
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
                "True random-RNG GTR locked! {} trigger -> {} hook with a clean Col 1!",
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
                format!("Cushion Ready! Need {} on Col 1", color_name(gtr.trigger_color))
            } else {
                "Waiting for Cushion Color".to_string()
            };
            let msg = format!(
                "Silky corner turn! Your {} cushion now fires a {}-chain straight into GTR!",
                color_name(gtr.cushion_color),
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
                format!("Key Dropped! ({}-ch Ready)", pot_chains)
            } else if let Some(k) = diag.key_opportunities.first() {
                format!("Hunting Key: {} on Col {}", color_name(k.color), k.col + 1)
            } else {
                format!("Chain Ready: {}/4", pot_chains)
            };
            let msg = format!(
                "Boom! You tossed off-colors patiently and dropped the exact key to unlock a {}-chain!",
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
                format!("Right Side Ammo · GTR: {}-ch", pot_chains)
            };
            let msg = format!(
                "Clean side poke! You fired a {}-chain stall from random right-side colors while keeping your {}-chain GTR alive!",
                max_stall_cleared, pot_chains
            );
            (pct, label, cleared, msg)
        }
        "live_counter_vs_accept" => {
            let cleared = tactical_wins >= 3;
            let pct = ((tactical_wins.min(3) * 100) / 3) as u8;
            let label = format!("Smart Calls: {}/3", tactical_wins);
            let msg = "Midgame Mastery! You read incoming garbage like a real Tsu player!".to_string();
            (pct, label, cleared, msg)
        }
        _ => {
            let pct = ((pot_chains.min(6) * 100) / 6) as u8;
            let label = format!("Chain Ready: {} ch", pot_chains);
            (pct, label, false, String::new())
        }
    };

    // 2. If incoming garbage is active, Counter vs Accept overrides with live tactical callout!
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
                    "Only {} garbage ({:.1} rows) incoming! Toss {} cleanly to the right and EAT it so you save your {}-chain!",
                    incoming_garbage,
                    tac.incoming_rows,
                    pair_label(active),
                    tac.player_main_chains.max(pot_chains)
                ),
                true,
            ),
            TacticalAction::Stall => (
                "QUICK STALL!".to_string(),
                "gold".to_string(),
                "sparkle".to_string(),
                format!(
                    "Don't waste your main chain! Fire a quick side stall with {} to trim the {} incoming garbage!",
                    pair_label(active),
                    incoming_garbage
                ),
                false,
            ),
            TacticalAction::ExtendAndCounter => (
                "EXTEND +1 FIRST!".to_string(),
                "lav".to_string(),
                "sparkle".to_string(),
                format!(
                    "Drop {} to boost your chain +1 first, then crush the {} incoming attack next turn!",
                    pair_label(active),
                    incoming_garbage
                ),
                false,
            ),
            TacticalAction::FireMain => (
                "COUNTER NOW!".to_string(),
                "coral".to_string(),
                "cheer".to_string(),
                format!(
                    "{} garbage is too heavy to eat! Unleash your counter with {} right now!",
                    incoming_garbage,
                    pair_label(active)
                ),
                false,
            ),
        };

        return LiveTurnGuidance {
            action_badge: badge,
            badge_tone: tone,
            mood,
            coach_line: line,
            recommended_placement: rec_pl,
            throw_to_side: toss,
            stage_progress_pct: progress_pct,
            stage_progress_label: progress_label,
            stage_cleared,
            clear_message,
        };
    }

    // 3. Otherwise compute live lookahead recommendation for this random piece!
    let recs = recommend_moves(board, active, next1, next2, goal, elapsed_secs);
    let best = recs.first();
    let best_pl = best.map(|r| r.placement);
    let lands_right = best_pl
        .and_then(|pl| pl.columns())
        .map(|(ax, cx, _)| ax >= 3 && cx >= 3)
        .unwrap_or(false);

    // Check if active piece holds a live Key Puyo!
    let matching_key = diag
        .key_opportunities
        .iter()
        .find(|k| k.color == active.axis || k.color == active.child);

    // Check if active piece holds an Early Pop Hazard!
    let matching_hazard = diag
        .early_pop_hazards
        .iter()
        .find(|h| h.color == active.axis || h.color == active.child);

    // Check if stage is Stalling and a real 2-chain stall is fireable right now!
    if stage_id == "live_stalling" || goal == CoachGoal::StallHarass {
        let stalls = find_stall_options(board, active, elapsed_secs);
        if let Some(st) = stalls.iter().find(|s| s.stall_chains >= 2) {
            return LiveTurnGuidance {
                action_badge: "FIRE 2-CHAIN STALL!".to_string(),
                badge_tone: "mint".to_string(),
                mood: "cheer".to_string(),
                coach_line: format!(
                    "Boom! Drop {} on Col {} to fire a crisp 2-chain poke while keeping your {}-chain GTR totally untouched!",
                    pair_label(active),
                    st.placement.col + 1,
                    st.preserved_main_chains
                ),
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
                "Toss {} over onto Cols 5 and 6 to pair up a quick 2-chain poke without touching your left GTR!",
                pair_label(active)
            ),
            recommended_placement: best_pl,
            throw_to_side: true,
            stage_progress_pct: progress_pct,
            stage_progress_label: progress_label,
            stage_cleared,
            clear_message,
        };
    }

    // Key Puyo spotlight!
    if let Some(kp) = matching_key {
        return LiveTurnGuidance {
            action_badge: "KEY PUYO HERE! 🔑".to_string(),
            badge_tone: "lav".to_string(),
            mood: "sparkle".to_string(),
            coach_line: format!(
                "Yes! {} arrived! Drop {} onto Col {} (stays suspended!) to boost your chain from {} to {} chains!",
                color_name(kp.color),
                color_name(kp.color),
                kp.col + 1,
                kp.base_chains,
                kp.extended_chains
            ),
            recommended_placement: best_pl,
            throw_to_side: false,
            stage_progress_pct: progress_pct,
            stage_progress_label: progress_label,
            stage_cleared,
            clear_message,
        };
    }

    // Early Pop Hazard warning!
    if let Some(hz) = matching_hazard {
        if stage_id == "live_key_puyo" || pot_chains >= 3 {
            return LiveTurnGuidance {
                action_badge: "HOLD IT! DON'T POP!".to_string(),
                badge_tone: "coral".to_string(),
                mood: "sweat".to_string(),
                coach_line: format!(
                    "Careful with {}! Dropping {} on Col {} pops early and shrinks your {}-chain! Toss it cleanly to another column!",
                    pair_label(active),
                    color_name(hz.color),
                    hz.col + 1,
                    hz.ruined_chains_from
                ),
                recommended_placement: best_pl,
                throw_to_side: lands_right,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }
    }

    // Live GTR & Transition RNG Coaching ("Throw bad colors to the right for now!")
    if stage_id == "live_gtr_builder" || stage_id == "live_transition" || goal == CoachGoal::BalancedGtr || goal == CoachGoal::Transition {
        let hook = gtr.hook_color;
        let trig = gtr.trigger_color;
        let has_hook = hook != EMPTY && (active.axis == hook || active.child == hook);
        let has_trig = trig != EMPTY && (active.axis == trig || active.child == trig);

        // Case A: GTR is still being built (core < 7), we already picked hook/trigger colors, and RNG gave us off-colors!
        if gtr.core_matches >= 2 && gtr.core_matches < 7 && !has_hook && !has_trig {
            // Check if Col 3 Row 1 (2,0) still needs a floor seat!
            let needs_col3_seat = board.col_height(2) == 0;
            let next_has_hook = next1.map_or(false, |n| n.axis == hook || n.child == hook);
            let line = if needs_col3_seat && next_has_hook {
                format!(
                    "{} aren't your {}/{} GTR colors, perfect! Drop one on Col 3 Row 1 as the floor seat because {} is coming NEXT!",
                    pair_label(active),
                    color_name(trig),
                    color_name(hook),
                    color_name(hook)
                )
            } else {
                format!(
                    "{} don't match your {}/{} GTR yet! Toss them over to the right (Cols 4-6) for now to start a clean tail while waiting!",
                    pair_label(active),
                    color_name(trig),
                    color_name(hook)
                )
            };
            return LiveTurnGuidance {
                action_badge: if needs_col3_seat && next_has_hook {
                    "SET COL 3 SEAT!".to_string()
                } else {
                    "TOSS TO RIGHT →".to_string()
                },
                badge_tone: "gold".to_string(),
                mood: "thinking".to_string(),
                coach_line: line,
                recommended_placement: best_pl,
                throw_to_side: true,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }

        // Case B: GTR core complete (7/7), working on Zabuton cushion & transition key!
        if gtr.core_matches >= 6 && !gtr.transition_key_placed {
            if gtr.cushion_ready && has_trig {
                return LiveTurnGuidance {
                    action_badge: "DROP TRANSITION KEY!".to_string(),
                    badge_tone: "mint".to_string(),
                    mood: "cheer".to_string(),
                    coach_line: format!(
                        "There's your {}! Drop {} on Col 1 Row 5 right above your {} cushion to lock the 2nd floor transition!",
                        color_name(trig),
                        color_name(trig),
                        color_name(gtr.cushion_color)
                    ),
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
                        "Keep {} off Row 4 so it doesn't collide with your GTR! Toss {} cleanly to Cols 4-6 while waiting for a fresh cushion color!",
                        color_name(if has_hook { hook } else { trig }),
                        pair_label(active)
                    ),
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
                    action_badge: "START CUSHION! ☁".to_string(),
                    badge_tone: "sky".to_string(),
                    mood: "sparkle".to_string(),
                    coach_line: format!(
                        "Fresh colors ({})! Start your Row 4 Zabuton cushion across Cols 1-2 (keep Col 1 & 2 matching!), or park extras on the right!",
                        pair_label(active)
                    ),
                    recommended_placement: best_pl,
                    throw_to_side: false,
                    stage_progress_pct: progress_pct,
                    stage_progress_label: progress_label,
                    stage_cleared,
                    clear_message,
                };
            }
        }

        // Case C: Needed GTR color arrived while building!
        if gtr.core_matches > 0 && gtr.core_matches < 7 && (has_hook || has_trig) {
            return LiveTurnGuidance {
                action_badge: "GTR COLOR HERE! ✨".to_string(),
                badge_tone: "mint".to_string(),
                mood: "sparkle".to_string(),
                coach_line: format!(
                    "Nice RNG! {} has what your GTR needs ({}/7)! {}",
                    pair_label(active),
                    gtr.core_matches,
                    best.map(|b| b.reason.as_str()).unwrap_or("Place cleanly on Cols 1-3!")
                ),
                recommended_placement: best_pl,
                throw_to_side: false,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }

        // Case D: Empty board opening!
        if gtr.stage == GtrStage::Empty {
            let next_str = next1
                .map(|n| format!(" (NEXT is {})", pair_label(n)))
                .unwrap_or_default();
            return LiveTurnGuidance {
                action_badge: "SEED YOUR GTR!".to_string(),
                badge_tone: "sky".to_string(),
                mood: "happy".to_string(),
                coach_line: format!(
                    "Fresh random start{}! Place {} flat on Cols 1-2 to pick your starting colors, and any off-colors later go straight to Cols 4-6!",
                    next_str,
                    pair_label(active)
                ),
                recommended_placement: best_pl,
                throw_to_side: false,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }
    }

    // Generic smart lookahead fallback for any stage / Free Play!
    if lands_right && gtr.core_matches >= 3 {
        return LiveTurnGuidance {
            action_badge: "TOSS TO RIGHT →".to_string(),
            badge_tone: "gold".to_string(),
            mood: "happy".to_string(),
            coach_line: format!(
                "No rush on the left! Park {} neatly over on the right side (Cols 4-6) to keep your trigger clear and grow your tail!",
                pair_label(active)
            ),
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
    let fallback_line = best
        .map(|b| b.reason.clone())
        .unwrap_or_else(|| "Keep your columns smooth and watch Next!".to_string());

    LiveTurnGuidance {
        action_badge: if can_fire_big {
            format!("{}-CHAIN ARMED! 🔥", pot_chains)
        } else {
            "BUILD CLEANLY".to_string()
        },
        badge_tone: if can_fire_big { "coral" } else { "sky" }.to_string(),
        mood: if can_fire_big { "sparkle" } else { "happy" }.to_string(),
        coach_line: fallback_line,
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
        // Player seeded Red/Blue GTR (5/7 core), Col 3 already has floor puyo so (2,0) isn't empty
        let b = Board::from_rows_top_down(&[
            "R.....",
            "RR....",
            "BBG...",
        ]);
        // RNG gives off-colors: Yellow/Green (neither Red nor Blue!)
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
        assert!(g.throw_to_side, "Expected coach to recommend tossing off-colors right: {:?}", g);
        assert!(
            g.action_badge.contains("RIGHT") || g.coach_line.contains("right"),
            "Expected explicit toss-to-right message: {:?}",
            g
        );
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
