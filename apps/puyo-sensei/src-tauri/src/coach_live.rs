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
            title: "Plan Ahead".to_string(),
            subtitle: "Read NEXT & Avoid Cliff Splits".to_string(),
            goal_text: "Land 4 clean no-split drops (vertical or same-height cols), read NEXT together, and build a 3+ chain ready board!".to_string(),
            rng_note: "Fresh Board".to_string(),
            icon: "🔭".to_string(),
            accent: "#2492ff".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_gtr_builder".to_string(),
            number: 2,
            skill_key: "gtr_foundation".to_string(),
            title: "What Is GTR?".to_string(),
            subtitle: "A Foot Wearing a Sock (King Setup!)".to_string(),
            goal_text: "Build a clean 7/7 GTR corner yourself while tossing off-colors to the right.".to_string(),
            rng_note: "Fresh Board".to_string(),
            icon: "🏰".to_string(),
            accent: "#f23855".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_transition".to_string(),
            number: 3,
            skill_key: "transitions".to_string(),
            title: "Transitions".to_string(),
            subtitle: "Zabuton Cushion & Floor 2 Turn".to_string(),
            goal_text: "Lay a fresh 3rd-color cushion over GTR & drop your 4th Foot color on Col 1 Row 5.".to_string(),
            rng_note: "GTR Corner".to_string(),
            icon: "🌈".to_string(),
            accent: "#ffd426".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_key_puyo".to_string(),
            number: 4,
            skill_key: "key_puyos".to_string(),
            title: "Making Keys".to_string(),
            subtitle: "Suspend Keys & Dodge Early Pops".to_string(),
            goal_text: "Toss off-colors aside cleanly, then drop a suspended Key Puyo to unlock 4+ chains!".to_string(),
            rng_note: "Suspended Key".to_string(),
            icon: "🔑".to_string(),
            accent: "#8a4fe0".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_extension".to_string(),
            number: 5,
            skill_key: "transitions".to_string(),
            title: "Extend on Top!".to_string(),
            subtitle: "New Trigger Pops Old Trigger -> New Key".to_string(),
            goal_text: "Convert your Row 4 trigger into a suspended key beneath a NEW trigger to hit 5+ chains!".to_string(),
            rng_note: "Trigger Conversion".to_string(),
            icon: "🚀".to_string(),
            accent: "#ff5c93".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_tail_extension".to_string(),
            number: 6,
            skill_key: "key_puyos".to_string(),
            title: "Tail Extensions".to_string(),
            subtitle: "Turn Right-Side Trash Into +1/+2 Links".to_string(),
            goal_text: "Keep GTR safe on the left while inserting a suspended back-end tail key to hit 4+ chains!".to_string(),
            rng_note: "Rensa Bi Tail".to_string(),
            icon: "🌊".to_string(),
            accent: "#00a6c7".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_stalling".to_string(),
            number: 7,
            skill_key: "stalling".to_string(),
            title: "Midgame Stalls".to_string(),
            subtitle: "Quick 2-Chain Pokes Without Breaking GTR".to_string(),
            goal_text: "Build & fire a 2+ chain poke on Cols 5-6 while keeping your 3+ chain GTR untouched!".to_string(),
            rng_note: "Side Poke".to_string(),
            icon: "⚡".to_string(),
            accent: "#16a85c".to_string(),
            has_rival: false,
        },
        LiveStageInfo {
            id: "live_counter_vs_accept".to_string(),
            number: 8,
            skill_key: "counter_vs_accept".to_string(),
            title: "Counter vs Eat".to_string(),
            subtitle: "Live Battle · Sousai vs Uke Math".to_string(),
            goal_text: "Eat 1-row pokes, stall or extend when short, counter heavy attacks, or KO your rival!".to_string(),
            rng_note: "VS CPU Battle".to_string(),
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
    let gtr_4chain_extend = Board::from_rows_top_down(&[
        "R.....",
        "YYY...",
        "RBGB..",
        "RRBG..",
        "BBGG..",
    ]);
    let gtr_tail_setup = Board::from_rows_top_down(&[
        "RBG...",
        "RRBGY.",
        "BBGGYY",
    ]);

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
        "live_extension" => (
            permute_board_colors(&gtr_4chain_extend, seed),
            empty,
            0,
            CoachGoal::Transition,
        ),
        "live_tail_extension" => (
            permute_board_colors(&gtr_tail_setup, seed),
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

/// Checks whether the player has started a new trigger color on Row 5 (y=4, cols 1..=2)
/// above their Row 4 Cushion (`cush`), and whether an old-trigger key sits above it!
fn inspect_extension_progress(board: &Board, cush: u8) -> (u8, bool) {
    if cush == EMPTY {
        return (EMPTY, false);
    }
    let mut new_trig_color = EMPTY;
    let mut key_trapped = false;
    for x in 1..=2 {
        let c4 = board.get(x, 4);
        if (RED..=YELLOW).contains(&c4) && c4 != cush {
            new_trig_color = c4;
            if board.get(x, 5) == cush || board.get(x, 6) == cush {
                key_trapped = true;
            }
        }
    }
    (new_trig_color, key_trapped)
}

fn build_checklist(
    board: &Board,
    stage_id: &str,
    pot_chains: u32,
    max_chain_fired: u32,
    moves_played: usize,
    total_chigiri: usize,
    max_stall_cleared: u32,
    tactical_wins: u32,
) -> Vec<ChecklistStep> {
    let best_chain = pot_chains.max(max_chain_fired);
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
            let hook_lbl = if hook != EMPTY { color_name(hook) } else { "Sock" };
            let trig_lbl = if trig != EMPTY { color_name(trig) } else { "Foot" };
            vec![
                ChecklistStep {
                    label: format!("Sock Sole: 2 {} at Cols 1-2 Row 1 ({}/2)", hook_lbl, floor_hook_count),
                    done: s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: format!("L-Shaped Foot: 3 {} inside Sock ({}/3)", trig_lbl, trig_count),
                    done: s2,
                    active: s1 && !s2,
                },
                ChecklistStep {
                    label: format!(
                        "Col 3 Seat + Wrap Sock Top & Toe (C2R3 & C3R2: {}/2)",
                        upper_hook_count
                    ),
                    done: s3,
                    active: s1 && s2 && !s3,
                },
            ]
        }
        "live_transition" => {
            let s1 = gtr.cushion_ready || max_chain_fired >= 4;
            let s2 = gtr.transition_key_placed || max_chain_fired >= 4;
            let s3 = best_chain >= 4 && s2;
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
                    label: format!("Reach or fire 4+ Chain (Best: {} ch)", best_chain),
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
            let s2 = best_chain >= 4;
            vec![
                ChecklistStep {
                    label: "Keep tail safe: toss non-key colors to Cols 4-6".to_string(),
                    done: s1 && (best_chain >= 1 || s2),
                    active: !s1,
                },
                ChecklistStep {
                    label: format!("Drop suspended Key: {}", key_hint),
                    done: s2,
                    active: !s2,
                },
                ChecklistStep {
                    label: format!("Reach or fire a 4+ Chain ({}/4)", best_chain.min(4)),
                    done: s2,
                    active: false,
                },
            ]
        }
        "live_extension" => {
            let cush = gtr.cushion_color;
            let cush_lbl = if cush != EMPTY { color_name(cush) } else { "Old Trigger" };
            let (new_trig, key_trapped) = inspect_extension_progress(board, cush);
            let s1 = new_trig != EMPTY || best_chain >= 5;
            let s2 = key_trapped || best_chain >= 5;
            let s3 = best_chain >= 5;
            let new_lbl = if new_trig != EMPTY { color_name(new_trig) } else { "New Trigger" };
            vec![
                ChecklistStep {
                    label: format!("Place a NEW color ({}) on Row 5 above {}", new_lbl, cush_lbl),
                    done: s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: format!("Trap 1 {} ABOVE {} as a NEW suspended Key!", cush_lbl, new_lbl),
                    done: s2,
                    active: s1 && !s2,
                },
                ChecklistStep {
                    label: format!("Complete 3 {} -> Reach or fire 5+ Chain ({}/5 ch)", new_lbl, best_chain.min(5)),
                    done: s3,
                    active: s1 && s2 && !s3,
                },
            ]
        }
        "live_tail_extension" => {
            let diag = diagnose_board(board, 0);
            let tail_color = board.get(4, 0);
            let tail_lbl = if tail_color != EMPTY { color_name(tail_color) } else { "Tail Color" };
            let s1 = (gtr.core_matches >= 6 && !gtr.trigger_buried) || max_chain_fired >= 4;
            let s2 = best_chain >= 4;
            let s3 = (pot_chains >= 4 && diag.tail_density >= 2) || max_chain_fired >= 4;
            vec![
                ChecklistStep {
                    label: "Keep Left GTR safe & do NOT touch the 3-group on Cols 5-6!".to_string(),
                    done: s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: format!("Drop 1 suspended {} key on Col 4 above your Green/Tail link", tail_lbl),
                    done: s2,
                    active: s1 && !s2,
                },
                ChecklistStep {
                    label: format!("Upgrade GTR from 3-ch to 4+ Chain via the Tail ({}/4 ch)", best_chain.min(4)),
                    done: s3,
                    active: s1 && !s3,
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
            let clean_drops = moves_played.saturating_sub(total_chigiri);
            let col3_h = board.col_height(2);
            let s1 = clean_drops >= 4;
            let s2 = moves_played >= 4 && col3_h <= 5;
            let s3 = best_chain >= 3;
            vec![
                ChecklistStep {
                    label: format!(
                        "Land 4 clean no-split drops: vertical or even cols ({}/4)",
                        clean_drops.min(4)
                    ),
                    done: s1,
                    active: !s1,
                },
                ChecklistStep {
                    label: format!(
                        "Keep Danger Col 3 low (under Row 6 — now Row {})",
                        col3_h
                    ),
                    done: s2,
                    active: col3_h > 5,
                },
                ChecklistStep {
                    label: format!("Build or fire 3+ Chain ({}/3 ch)", best_chain.min(3)),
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
    max_chain_fired: u32,
    elapsed_secs: u32,
) -> LiveTurnGuidance {
    let diag = diagnose_board(board, elapsed_secs);
    let gtr = assess_gtr(board);
    let pot_chains = diag.best_trigger.as_ref().map(|t| t.chains).unwrap_or(0);
    let best_chain = pot_chains.max(max_chain_fired);
    let checklist = build_checklist(
        board,
        stage_id,
        pot_chains,
        max_chain_fired,
        moves_played,
        total_chigiri,
        max_stall_cleared,
        tactical_wins,
    );

    // 1. Evaluate stage completion & progress bar
    let (progress_pct, progress_label, stage_cleared, clear_message) = match stage_id {
        "live_plan_ahead" => {
            let clean_drops = moves_played.saturating_sub(total_chigiri);
            let chain_part = (best_chain.min(3) * 20) as u8;
            let clean_part = (clean_drops.min(4) * 10) as u8;
            let pct = (chain_part + clean_part).min(100);
            let cleared = best_chain >= 3 && clean_drops >= 4 && !board.is_topped_out();
            let label = format!(
                "Chain: {}/3 · Clean Drops: {}/4",
                best_chain.min(3),
                clean_drops.min(4)
            );
            let msg = format!(
                "Awesome planning! You read NEXT cleanly ({} no-split drops) and hit a {}-chain!",
                clean_drops, best_chain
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
                "Clean GTR built! Your {} Foot sits safely inside your 4 {} Sock Puyos!",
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
            let cleared = ((gtr.transition_key_placed && pot_chains >= 4 && !gtr.col3_choked)
                || max_chain_fired >= 4)
                && !board.is_topped_out();
            if cleared {
                pct = 100;
            }
            let label = if cleared {
                format!("Transition Cleared! ({}-ch)", best_chain)
            } else if gtr.transition_key_placed {
                format!("Transition Linked! ({}-ch)", pot_chains)
            } else if gtr.cushion_ready {
                format!("Cushion Set! Need {} on Col 1", color_name(gtr.trigger_color))
            } else {
                "Lay Row 4 Cushion (3rd Color)".to_string()
            };
            let msg = if max_chain_fired >= 4 {
                format!(
                    "Silky corner turn! You linked and fired a full {}-chain through your GTR transition!",
                    max_chain_fired
                )
            } else {
                format!(
                    "Silky corner turn! Clearing your {} Zabuton now drops {} straight into GTR for a {}-chain!",
                    color_name(gtr.cushion_color),
                    color_name(gtr.trigger_color),
                    pot_chains
                )
            };
            (pct, label, cleared, msg)
        }
        "live_key_puyo" => {
            let cleared = best_chain >= 4 && !board.is_topped_out();
            let pct = if cleared {
                100
            } else if !diag.key_opportunities.is_empty() {
                55
            } else {
                30
            };
            let label = if max_chain_fired >= 4 {
                format!("Key Fired! ({}-Chain!!)", max_chain_fired)
            } else if cleared {
                format!("Key Linked! ({}-ch Ready)", pot_chains)
            } else if let Some(k) = diag.key_opportunities.first() {
                format!("Waiting for Key Color: {}", color_name(k.color))
            } else {
                format!("Chain: {}/4", best_chain)
            };
            let msg = if max_chain_fired >= 4 {
                format!(
                    "Boom!! You bridged the suspended key and fired a real {}-chain!!",
                    max_chain_fired
                )
            } else {
                format!(
                    "Boom! You stayed patient through off-colors and dropped the floating key to unlock a {}-chain!",
                    pot_chains
                )
            };
            (pct, label, cleared, msg)
        }
        "live_extension" => {
            let (new_trig, key_trapped) = inspect_extension_progress(board, gtr.cushion_color);
            let cleared = best_chain >= 5 && !board.is_topped_out();
            let pct = if cleared {
                100
            } else if key_trapped {
                75
            } else if new_trig != EMPTY {
                45
            } else {
                20
            };
            let label = if cleared {
                format!("Extended to {}-Chain!", best_chain)
            } else if key_trapped {
                format!("Key Trapped! Add {} to hit 5-ch!", color_name(new_trig))
            } else {
                format!("Chain: {}/5 (Convert Row 4 Trigger!)", best_chain)
            };
            let msg = format!(
                "Real Trigger Conversion!! You wrapped your former trigger into a new suspended key beneath a brand-new trigger for a {}-chain!",
                best_chain
            );
            (pct, label, cleared, msg)
        }
        "live_tail_extension" => {
            let cleared = ((pot_chains >= 4 && !gtr.trigger_buried) || max_chain_fired >= 4)
                && !board.is_topped_out();
            let pct = if cleared {
                100
            } else if pot_chains >= 3 {
                45
            } else {
                20
            };
            let label = if cleared {
                format!("Tail Linked! ({}-ch)", best_chain)
            } else {
                format!("GTR 3-ch -> Add Back-End Key ({}/4)", best_chain)
            };
            let msg = format!(
                "Awesome Rensa Bi! That suspended back-end key turned your right side into a real {}-chain!",
                best_chain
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

    // 2. Live incoming garbage -> Counter vs Eat concept coaching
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

    // 3. Lookahead calculation (kept for on-demand Hint button & off-color detection)
    let recs = recommend_moves(board, active, next1, next2, goal, elapsed_secs);
    let best_pl = recs.first().map(|r| r.placement);
    let lands_right = best_pl
        .and_then(|pl| pl.columns())
        .map(|(ax, cx, _)| ax >= 3 && cx >= 3)
        .unwrap_or(false);

    // Stage 5: Trigger Conversion / Extending on Top!
    if stage_id == "live_extension" && pot_chains < 5 {
        let cush = gtr.cushion_color;
        let cush_lbl = if cush != EMPTY { color_name(cush) } else { "Row 4 Trigger" };
        let (new_trig, key_trapped) = inspect_extension_progress(board, cush);
        let has_cush = cush != EMPTY && (active.axis == cush || active.child == cush);

        if new_trig == EMPTY {
            if active.axis == cush && active.child == cush {
                return LiveTurnGuidance {
                    action_badge: "DON'T FIRE EARLY!".to_string(),
                    badge_tone: "coral".to_string(),
                    mood: "sweat".to_string(),
                    coach_line: format!(
                        "Double {} would fire your 4-chain immediately if dropped on Row 4! Toss it over to Cols 5-6 — we want a FRESH color on top of {} first!",
                        cush_lbl, cush_lbl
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
            if has_cush {
                let other = if active.axis == cush { active.child } else { active.axis };
                return LiveTurnGuidance {
                    action_badge: "CONVERT TRIGGER NOW! 🚀".to_string(),
                    badge_tone: "lav".to_string(),
                    mood: "cheer".to_string(),
                    coach_line: format!(
                        "Jackpot pair ({})! Stand it vertically on Col 2 with {} on the BOTTOM (new trigger!) and {} on TOP (your old trigger trapped as a NEW suspended key)!",
                        pair_label(active),
                        color_name(other),
                        cush_lbl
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
            return LiveTurnGuidance {
                action_badge: "START NEW TRIGGER!".to_string(),
                badge_tone: "sky".to_string(),
                mood: "sparkle".to_string(),
                coach_line: format!(
                    "Great fresh colors ({})! Put one on Col 2/3 Row 5 right above your {} cushion — that starts your NEW trigger! Next we'll trap 1 {} ABOVE it!",
                    pair_label(active),
                    cush_lbl,
                    cush_lbl
                ),
                checklist,
                recommended_placement: best_pl,
                throw_to_side: false,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        } else {
            let new_lbl = color_name(new_trig);
            let has_new = active.axis == new_trig || active.child == new_trig;
            if !key_trapped && has_cush {
                return LiveTurnGuidance {
                    action_badge: "TRAP OLD TRIGGER AS KEY! 🔑".to_string(),
                    badge_tone: "mint".to_string(),
                    mood: "cheer".to_string(),
                    coach_line: format!(
                        "{} arrived! Place ONE {} directly ON TOP of your {} on Col 2/3 — it stays suspended as your NEW KEY without firing early!",
                        cush_lbl, cush_lbl, new_lbl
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
            if has_new {
                return LiveTurnGuidance {
                    action_badge: "FINISH NEW TRIGGER! 🚀".to_string(),
                    badge_tone: "mint".to_string(),
                    mood: "sparkle".to_string(),
                    coach_line: format!(
                        "{} (your new trigger!) arrived! Group 3 {}s together beside Col 2-3 so popping {} drops your trapped {} key for a 5-chain!",
                        new_lbl, new_lbl, new_lbl, cush_lbl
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
            return LiveTurnGuidance {
                action_badge: "TOSS TO RIGHT →".to_string(),
                badge_tone: "gold".to_string(),
                mood: "thinking".to_string(),
                coach_line: format!(
                    "{} aren't your {} new trigger or {} key yet! Toss them over to Cols 5-6 so your 2nd floor stays wide open!",
                    pair_label(active),
                    new_lbl,
                    cush_lbl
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
    }

    let matching_key = diag
        .key_opportunities
        .iter()
        .find(|k| k.color == active.axis || k.color == active.child);
    let matching_hazard = diag
        .early_pop_hazards
        .iter()
        .find(|h| h.color == active.axis || h.color == active.child);

    // Stage 7: Stalling principle coaching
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

    // Key Puyo concept spotlight (Stage 4, Stage 6 Tail Extensions, and Free Play!)
    if let Some(kp) = matching_key {
        let is_tail = kp.col >= 3;
        return LiveTurnGuidance {
            action_badge: if is_tail {
                "TAIL KEY ARRIVED! 🌊".to_string()
            } else {
                "KEY COLOR ARRIVED! 🔑".to_string()
            },
            badge_tone: "lav".to_string(),
            mood: "sparkle".to_string(),
            coach_line: if is_tail {
                format!(
                    "Back-end Key Puyo! Dropping {} onto Col {} (above your earlier chain color!) stays suspended and adds +1 full link to the BACK of your GTR ({} -> {} chains)!",
                    color_name(kp.color),
                    kp.col + 1,
                    kp.base_chains,
                    kp.extended_chains
                )
            } else {
                format!(
                    "Remember how Key Puyos work: dropping {} on top of the color that clears BEFORE it stays suspended, bridging your chain from {} to {} chains!",
                    color_name(kp.color),
                    kp.base_chains,
                    kp.extended_chains
                )
            },
            checklist,
            recommended_placement: best_pl,
            throw_to_side: false,
            stage_progress_pct: progress_pct,
            stage_progress_label: progress_label,
            stage_cleared,
            clear_message,
        };
    }

    // Early Pop Hazard warning
    if let Some(hz) = matching_hazard {
        if stage_id == "live_key_puyo" || stage_id == "live_tail_extension" || pot_chains >= 3 {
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

    // GTR & Transition concept coaching
    if stage_id == "live_gtr_builder"
        || stage_id == "live_transition"
        || goal == CoachGoal::BalancedGtr
        || goal == CoachGoal::Transition
    {
        let hook = gtr.hook_color;
        let trig = gtr.trigger_color;
        let has_hook = hook != EMPTY && (active.axis == hook || active.child == hook);
        let has_trig = trig != EMPTY && (active.axis == trig || active.child == trig);

        // Immediately catch an accidental Sock leak on Col 3 Seat / Adjacent Col 4 Row 2 / Row 4!
        if gtr.color_conflict && hook != EMPTY {
            return LiveTurnGuidance {
                action_badge: "SOCK COLOR LEAK! ⚠️".to_string(),
                badge_tone: "coral".to_string(),
                mood: "sweat".to_string(),
                coach_line: format!(
                    "Careful! {} touched your Sock from Col 3 Seat, adjacent Col 4 Row 2, or Row 4 — that risks popping your Sock early! Tap Undo (U) and park extra {} over on Col 5 or 6 instead!",
                    color_name(hook),
                    color_name(hook)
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

        if gtr.stage == GtrStage::Empty {
            let next_str = next1
                .map(|n| format!(" (NEXT is {})", pair_label(n)))
                .unwrap_or_default();
            return LiveTurnGuidance {
                action_badge: "STEP 1: PICK HOOK COLOR!".to_string(),
                badge_tone: "sky".to_string(),
                mood: "happy".to_string(),
                coach_line: format!(
                    "Start GTR with {}!{} Put 2 matching Puyos flat on Cols 1-2 Row 1 as your Hook base — or if split, seed Col 1 & Col 2 and let NEXT decide your Hook!",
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

        if gtr.core_matches > 0 && gtr.core_matches < 7 && (has_hook || has_trig) {
            let floor_hook_done = board.get(0, 0) == hook && board.get(1, 0) == hook;
            let trig_done =
                board.get(0, 1) == trig && board.get(1, 1) == trig && board.get(0, 2) == trig;
            let seat_empty = board.col_height(2) == 0;
            let line = if !floor_hook_done && has_hook {
                format!(
                    "Your Sock color ({}) is here! Put 2 {}s on the floor (Cols 1 & 2 Row 1) as the sole of the sock!",
                    color_name(hook),
                    color_name(hook)
                )
            } else if !trig_done && has_trig {
                format!(
                    "Your Foot color ({}) arrived! Shape 3 {}s into the L-shaped Foot inside your {} Sock (ankle C1R3, heel C1R2, toes C2R2)!",
                    color_name(trig),
                    color_name(trig),
                    color_name(hook)
                )
            } else if seat_empty && has_hook {
                format!(
                    "Careful with {}! Col 3 Row 1 is still empty — NEVER drop your Sock color ({}) on Col 3 Row 1 or it touches your bottom Sock and pops early! Put {} on Col 2 Row 3 or toss it to Col 5-6 until a DIFFERENT color sits at Col 3 Row 1!",
                    pair_label(active),
                    color_name(hook),
                    color_name(hook)
                )
            } else {
                format!(
                    "Your Sock color ({}) arrived! Wrap the cuff & toe-cap at Col 2 Row 3 & Col 3 Row 2 — and keep extra {} OFF adjacent Col 4 Row 2 so it never pops early!",
                    color_name(hook),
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
                    action_badge: "TOSS TO COL 5-6 →".to_string(),
                    badge_tone: "gold".to_string(),
                    mood: "thinking".to_string(),
                    coach_line: format!(
                        "Watch out! Keep {} away from Row 4 AND adjacent Col 4 Row 2 (right next to your {} Sock toe-cap!) so nothing fuses early — park {} safely on Cols 5-6!",
                        pair_label(active),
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

    // Stage 1: Concrete NEXT lookahead + cliff split coaching!
    if stage_id == "live_plan_ahead" {
        let clean_drops = moves_played.saturating_sub(total_chigiri);
        let heights = board.heights();
        let mut biggest_cliff: (usize, usize) = (0, 0);
        for x in 0..5 {
            let diff = heights[x].abs_diff(heights[x + 1]);
            if diff > biggest_cliff.1 {
                biggest_cliff = (x, diff);
            }
        }
        let shared_with_next = next1.and_then(|n| {
            if active.axis == n.axis || active.axis == n.child {
                Some(active.axis)
            } else if active.child == n.axis || active.child == n.child {
                Some(active.child)
            } else {
                None
            }
        });

        if pot_chains >= 3 && clean_drops < 4 {
            let rem = 4 - clean_drops;
            return LiveTurnGuidance {
                action_badge: format!("{} CLEAN DROP{} LEFT!", rem, if rem == 1 { "" } else { "S" }),
                badge_tone: "mint".to_string(),
                mood: "cheer".to_string(),
                coach_line: format!(
                    "Your {}-chain is already ready! Land {} more clean drop{} (stand {} vertically in one column, or sideways across two SAME-height columns) to clear Stage 1!",
                    pot_chains,
                    rem,
                    if rem == 1 { "" } else { "s" },
                    pair_label(active)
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

        if clean_drops >= 4 && pot_chains < 3 {
            let how_line = match pot_chains {
                0 => format!(
                    "Clean drops done! Now build a chain with {}: put 2-3 of one color down low, lay a DIFFERENT color right on top of it, then perch 1-2 of the bottom color above that so popping the top drops into 4!",
                    pair_label(active)
                ),
                1 => format!(
                    "1-chain spotted! To make it a 2-chain with {}, stack a second color beside or underneath your trigger so clearing link 1 drops link 2 together!",
                    pair_label(active)
                ),
                _ => format!(
                    "2-chain ready! Just 1 more link to clear Stage 1 — use {} to trap a 3rd color above or behind your 2-chain (or tap 💡 Hint to see a 3-chain idea)!",
                    pair_label(active)
                ),
            };
            return LiveTurnGuidance {
                action_badge: if pot_chains == 2 {
                    "ONE MORE LINK! (2/3)".to_string()
                } else {
                    "LINK INTO A 3-CHAIN!".to_string()
                },
                badge_tone: "sky".to_string(),
                mood: "sparkle".to_string(),
                coach_line: how_line,
                checklist,
                recommended_placement: best_pl,
                throw_to_side: lands_right,
                stage_progress_pct: progress_pct,
                stage_progress_label: progress_label,
                stage_cleared,
                clear_message,
            };
        }

        if let Some(sh) = shared_with_next {
            let n_lbl = next1.map(pair_label).unwrap_or_default();
            return LiveTurnGuidance {
                action_badge: format!("NEXT SHARES {}!", color_name(sh).to_uppercase()),
                badge_tone: "mint".to_string(),
                mood: "sparkle".to_string(),
                coach_line: format!(
                    "Lookahead match! Both {} and NEXT ({}) have {}! Drop vertically (or across two equal-height cols for zero split) so NEXT's {} can connect right onto it!",
                    pair_label(active),
                    n_lbl,
                    color_name(sh),
                    color_name(sh)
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

        if active.axis == active.child {
            let n_note = next1
                .map(|n| format!(" NEXT is {} — check which side wants them!", pair_label(n)))
                .unwrap_or_default();
            return LiveTurnGuidance {
                action_badge: format!("DOUBLE {}!", color_name(active.axis).to_uppercase()),
                badge_tone: "sky".to_string(),
                mood: "happy".to_string(),
                coach_line: format!(
                    "Easy zero-split pair ({})! Stand it vertically in one column or lay it across two equal-height columns to start a clean color group!{}",
                    pair_label(active),
                    n_note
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

        if biggest_cliff.1 >= 2 {
            return LiveTurnGuidance {
                action_badge: "WATCH THE CLIFF!".to_string(),
                badge_tone: "gold".to_string(),
                mood: "thinking".to_string(),
                coach_line: format!(
                    "Careful of the height gap between Col {} and Col {}! Dropping sideways over uneven heights causes a slow split drop — drop {} vertically or fill the lower side cleanly!",
                    biggest_cliff.0 + 1,
                    biggest_cliff.0 + 2,
                    pair_label(active)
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

        let n_lbl = next1
            .map(|n| format!(" NEXT is {}.", pair_label(n)))
            .unwrap_or_default();
        return LiveTurnGuidance {
            action_badge: "CLEAN DROP & PAIR!".to_string(),
            badge_tone: "sky".to_string(),
            mood: "happy".to_string(),
            coach_line: format!(
                "Drop {} vertically in one column or sideways on two same-height columns (no split!), pairing matching colors on Cols 1-2 or 4-6 while keeping Col 3 low!{}",
                pair_label(active),
                n_lbl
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
            0,
        );
        assert!(g.throw_to_side);
        assert_eq!(g.checklist.len(), 3);
        assert!(g.action_badge.contains("RIGHT") || g.coach_line.contains("Cols 4-6"));
    }

    #[test]
    fn test_trigger_conversion_stage_detects_new_trigger_and_trapped_key() {
        // 4-chain GTR + Zabuton ready (Yellow on Row 4)
        let b = Board::from_rows_top_down(&[
            "R.....",
            "YYY...",
            "RBGB..",
            "RRBG..",
            "BBGG..",
        ]);
        // RNG deals (GREEN, YELLOW) — ideal Trigger Conversion pair!
        let g = compute_live_turn_guidance(
            &b,
            &Board::new(),
            Pair::new(GREEN, YELLOW),
            Some(Pair::new(GREEN, GREEN)),
            None,
            "live_extension",
            CoachGoal::Transition,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
        );
        assert!(
            g.action_badge.contains("CONVERT"),
            "Expected Trigger Conversion callout for (Green, Yellow): {:?}",
            g
        );
    }

    #[test]
    fn test_stage1_plan_ahead_shared_next_and_non_bricking_clean_drops() {
        let b = Board::from_rows_top_down(&["RBG...", "RRBG..", "BBGG.."]);
        // Even if player had 5 earlier splits, landing 4 clean drops (9 moves - 5 splits = 4) + 3-chain clears!
        let g = compute_live_turn_guidance(
            &b,
            &Board::new(),
            Pair::new(BLUE, YELLOW),
            Some(Pair::new(BLUE, RED)),
            Some(Pair::new(GREEN, RED)),
            "live_plan_ahead",
            CoachGoal::PlanAhead,
            0,
            9,
            5,
            0,
            0,
            0,
            0,
        );
        assert!(g.stage_cleared, "Stage 1 should recover and clear once 4 clean drops + 3-chain are met");
        assert!(g.action_badge.contains("BLUE"), "Expected shared NEXT Blue callout: {:?}", g);
    }

    #[test]
    fn test_stage4_clears_when_player_fires_4chain_all_clear() {
        // Empty board right after firing a 4-chain All Clear!
        let g = compute_live_turn_guidance(
            &Board::new(),
            &Board::new(),
            Pair::new(RED, YELLOW),
            Some(Pair::new(GREEN, GREEN)),
            None,
            "live_key_puyo",
            CoachGoal::KeyPuyo,
            0,
            4,
            0,
            0,
            0,
            4,
            0,
        );
        assert!(g.stage_cleared, "Stage 4 must clear when player fires a 4-chain All Clear: {:?}", g);
        assert_eq!(g.stage_progress_pct, 100);
    }

    #[test]
    fn test_all_8_live_rng_stages_generate_clean_boards() {
        let stages = all_live_stages();
        assert_eq!(stages.len(), 8);
        for stage in stages {
            let setup = create_live_stage_setup(&stage.id, 12345);
            let mut b = Board::from_vec(&setup.board_cells);
            assert!(!b.is_topped_out());
            let res = b.resolve_chains(false, 0, false);
            assert_eq!(res.chains, 0, "Live stage {} started with auto-pop!", stage.id);
        }
    }
}
