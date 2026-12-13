use serde::{Deserialize, Serialize};

use crate::board::{Board, ChainResult, Pair, Placement, COLS, EMPTY, RED, VISIBLE_ROWS, YELLOW};

pub fn color_name(c: u8) -> &'static str {
    match c {
        1 => "Red",
        2 => "Green",
        3 => "Blue",
        4 => "Yellow",
        5 => "Garbage",
        _ => "Empty",
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GtrStage {
    Empty,
    Opening,
    HookStarted,
    TriggerSet,
    GtrComplete,
    TransitionReady,
    Broken,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GtrAssessment {
    /// "left" or "right" depending on which side matches GTR stronger.
    pub side: String,
    pub stage: GtrStage,
    /// Number of core 7 GTR cells matched (0..=7).
    pub core_matches: u8,
    pub trigger_color: u8,
    pub hook_color: u8,
    pub cushion_color: u8,
    pub trigger_accessible: bool,
    pub trigger_buried: bool,
    pub cushion_ready: bool,
    pub transition_key_placed: bool,
    pub color_conflict: bool,
    pub col3_height: usize,
    pub col3_choked: bool,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TriggerCandidate {
    pub col: usize,
    pub row: usize,
    pub color: u8,
    pub chains: u32,
    pub score: u32,
    pub nuisance: u32,
    pub all_clear: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyOpportunity {
    pub col: usize,
    pub row: usize,
    pub color: u8,
    pub base_chains: u32,
    pub extended_chains: u32,
    pub nuisance_gain: i32,
    pub trigger_col: usize,
    pub trigger_color: u8,
    pub explanation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EarlyPopHazard {
    pub col: usize,
    pub color: u8,
    pub ruined_chains_from: u32,
    pub ruined_chains_to: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StallOption {
    pub placement: Placement,
    pub stall_chains: u32,
    pub stall_nuisance: u32,
    pub preserved_main_chains: u32,
    pub preserved_main_nuisance: u32,
    pub explanation: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoardDiagnosis {
    pub heights: [usize; COLS],
    pub gtr: GtrAssessment,
    pub best_trigger: Option<TriggerCandidate>,
    pub secondary_triggers: Vec<TriggerCandidate>,
    pub key_opportunities: Vec<KeyOpportunity>,
    pub early_pop_hazards: Vec<EarlyPopHazard>,
    pub height_variance: f32,
    pub tail_density: u32,
    pub garbage_count: usize,
    pub danger_level: u8, // 0 = safe, 1 = caution, 2 = danger, 3 = critical
    pub live_tips: Vec<String>,
}

/// Evaluate left-side or mirrored right-side canonical GTR geometry:
/// Row 4 (y=3): [Cushion D] [Cushion D] [Cushion D]   (+ optional Transition Key A at (0,4))
/// Row 3 (y=2): [Trigger A] [Hook B   ] [Tail C   ]
/// Row 2 (y=1): [Trigger A] [Trigger A] [Hook B   ]
/// Row 1 (y=0): [Hook B   ] [Hook B   ] [Tail C   ]
fn assess_gtr_side(board: &Board, mirrored: bool) -> GtrAssessment {
    let map_x = |x: usize| if mirrored { COLS - 1 - x } else { x };
    let get = |x: usize, y: usize| board.get(map_x(x), y);

    let c00 = get(0, 0);
    let c10 = get(1, 0);
    let c01 = get(0, 1);
    let c11 = get(1, 1);
    let c02 = get(0, 2);
    let c12 = get(1, 2);
    let c21 = get(2, 1);
    let c03 = get(0, 3);
    let c13 = get(1, 3);
    let c23 = get(2, 3);
    let c04 = get(0, 4);

    // Infer best hook color B from (0,0), (1,0), (1,2), (2,1)
    let hook_cells = [c00, c10, c12, c21];
    let trig_cells = [c01, c11, c02];

    let mut best_a = EMPTY;
    let mut best_b = EMPTY;
    let mut best_matches = 0u8;

    for a in RED..=YELLOW {
        let a_hits = trig_cells.iter().filter(|&&v| v == a).count() as u8;
        for b in RED..=YELLOW {
            if a == b {
                continue;
            }
            let b_hits = hook_cells.iter().filter(|&&v| v == b).count() as u8;
            let total = a_hits + b_hits;
            if total > best_matches
                || (total == best_matches && a_hits > 0 && b_hits > 0 && (best_a == EMPTY || best_b == EMPTY))
            {
                best_matches = total;
                best_a = a;
                best_b = b;
            }
        }
    }

    // Check if core cells have wrong foreign colors blocking them
    let foreign_in_hook = hook_cells
        .iter()
        .filter(|&&v| v != EMPTY && v != best_b)
        .count();
    let foreign_in_trig = trig_cells
        .iter()
        .filter(|&&v| v != EMPTY && v != best_a)
        .count();
    let has_foreign_block = (foreign_in_hook + foreign_in_trig) >= 2 && best_matches < 5;

    // Color conflict checks:
    // - Cushion (0,3) matching Trigger A causes premature pop
    // - (1,3) matching Hook B causes hook interference
    // - (2,2) matching Hook B merges into (2,1)
    // - (2,0) matching Hook B (Col 3 Seat = Sock!) touches (1,0) and fuses bottom sock early!
    // - (3,1) matching Hook B (Adjacent Right Col 4 Row 2 = Sock!) touches toe-cap (2,1) and causes accidental pops!
    let c20 = get(2, 0);
    let c22 = get(2, 2);
    let c31 = get(3, 1);
    let mut color_conflict = false;
    let mut sock_adjacent_leak = false;
    if best_a != EMPTY && c03 == best_a && c02 == best_a {
        color_conflict = true;
    }
    if best_b != EMPTY {
        if (c13 == best_b && c12 == best_b) || (c22 == best_b && c21 == best_b) {
            color_conflict = true;
            sock_adjacent_leak = true;
        }
        if c20 == best_b && (c10 == best_b || c21 == best_b) {
            color_conflict = true;
            sock_adjacent_leak = true;
        }
        if c31 == best_b && c21 == best_b {
            color_conflict = true;
            sock_adjacent_leak = true;
        }
    }

    // Cushion detection (Zabuton): (0,3) & (1,3) same color D != A, D != B (optionally (2,3) or (0,4))
    let mut cushion_color = EMPTY;
    let mut cushion_ready = false;
    if (RED..=YELLOW).contains(&c03) && c03 != best_a {
        if c13 == c03 && c03 != best_b {
            cushion_color = c03;
            cushion_ready = true;
        } else if c13 == EMPTY && c23 == EMPTY {
            cushion_color = c03;
        }
    } else if (RED..=YELLOW).contains(&c13) && c13 != best_b && c23 == c13 {
        cushion_color = c13;
        cushion_ready = true;
    }

    // Transition key check: 4th Trigger A sitting at (0,4) above Cushion D at (0,3)!
    let transition_key_placed =
        cushion_ready && best_a != EMPTY && c03 == cushion_color && c04 == best_a;

    // Trigger accessibility check
    let h0 = board.col_height(map_x(0));
    let trig_hits = trig_cells.iter().filter(|&&v| v == best_a).count();
    let hook_hits = hook_cells.iter().filter(|&&v| v == best_b).count();

    let trigger_accessible = if trig_hits == 0 {
        true
    } else if c03 == EMPTY {
        // Col 0 directly open above (0,2)
        true
    } else if cushion_ready && (c04 == EMPTY || c04 == best_a) {
        // Cleanly turning onto the 2nd floor via cushion!
        true
    } else {
        false
    };

    let trigger_buried = trig_hits >= 2
        && !trigger_accessible
        && h0 >= 4
        && !(cushion_ready && transition_key_placed);

    let col3_height = board.col_height(2);
    let col4_height = board.col_height(3);
    let col3_choked = col3_height >= 8 || (col3_height >= 6 && col3_height > col4_height + 3);

    let stage = if board.color_count() == 0 {
        GtrStage::Empty
    } else if has_foreign_block || color_conflict {
        GtrStage::Broken
    } else if best_matches >= 6 && cushion_ready && transition_key_placed {
        GtrStage::TransitionReady
    } else if best_matches >= 6 && hook_hits >= 3 && trig_hits == 3 {
        GtrStage::GtrComplete
    } else if trig_hits >= 2 && hook_hits >= 2 {
        GtrStage::TriggerSet
    } else if hook_hits >= 2 || best_matches >= 2 {
        GtrStage::HookStarted
    } else {
        GtrStage::Opening
    };

    let side_label = if mirrored { "right" } else { "left" };
    let summary = match stage {
        GtrStage::Empty => "Clean board: read your first two pairs before locking in a shape.".to_string(),
        GtrStage::Opening => "Early opening: pair matching colors on cols 1 and 2 to seed the GTR hook.".to_string(),
        GtrStage::HookStarted => format!(
            "Hook seeded with {} ({}/7 GTR core). Build the {} L trigger on cols 1 and 2 next.",
            color_name(best_b),
            best_matches,
            if best_a != EMPTY { color_name(best_a) } else { "second color" }
        ),
        GtrStage::TriggerSet => format!(
            "GTR L trigger ({}) taking shape ({}/7 core). Finish the {} hook at col 2 row 3 and col 3 row 2.",
            color_name(best_a),
            best_matches,
            color_name(best_b)
        ),
        GtrStage::GtrComplete => {
            if trigger_buried {
                format!(
                    "GTR core complete, but your {} trigger on col 1 is buried! Clear above it or build a proper cushion.",
                    color_name(best_a)
                )
            } else if cushion_ready {
                format!(
                    "Solid GTR ({} -> {}) with {} cushion started! Drop {} on col 1 row 5 to link the 2nd floor.",
                    color_name(best_a),
                    color_name(best_b),
                    color_name(cushion_color),
                    color_name(best_a)
                )
            } else {
                format!(
                    "Clean GTR core ({} trigger -> {} hook)! Start your cushion on row 4 (avoid {} on col 1 and {} on col 2).",
                    color_name(best_a),
                    color_name(best_b),
                    color_name(best_a),
                    color_name(best_b)
                )
            }
        }
        GtrStage::TransitionReady => format!(
            "Full GTR transition active ({} cushion -> {} trigger -> {} hook)! Extend cleanly onto the 2nd floor.",
            color_name(cushion_color),
            color_name(best_a),
            color_name(best_b)
        ),
        GtrStage::Broken => {
            if sock_adjacent_leak {
                format!(
                    "Sock color leak! {} touched your Sock from Col 3 Seat, Col 4 Row 2, or Row 4 — keep extra {} away from your Sock's toe-cap so it doesn't fuse or pop early!",
                    color_name(best_b),
                    color_name(best_b)
                )
            } else if color_conflict {
                format!(
                    "Color conflict in {} GTR! Keep cushion colors separate from {} Foot and {} Sock.",
                    side_label,
                    color_name(best_a),
                    color_name(best_b)
                )
            } else {
                "Non GTR or interrupted corner: keep your trigger open or pivot into a clean midboard tail.".to_string()
            }
        }
    };

    GtrAssessment {
        side: side_label.to_string(),
        stage,
        core_matches: best_matches,
        trigger_color: best_a,
        hook_color: best_b,
        cushion_color,
        trigger_accessible,
        trigger_buried,
        cushion_ready,
        transition_key_placed,
        color_conflict,
        col3_height,
        col3_choked,
        summary,
    }
}

pub fn assess_gtr(board: &Board) -> GtrAssessment {
    let left = assess_gtr_side(board, false);
    let right = assess_gtr_side(board, true);
    if right.core_matches > left.core_matches + 1 {
        right
    } else {
        left
    }
}

/// Scans all 6 columns x 4 colors for single puyo fireable chains.
pub fn find_triggers(board: &Board, elapsed_secs: u32) -> Vec<TriggerCandidate> {
    let mut triggers = Vec::new();
    for col in 0..COLS {
        let h = board.col_height(col);
        if h >= VISIBLE_ROWS {
            continue;
        }
        for color in RED..=YELLOW {
            // Fast adjacency pre-check: dropping `color` at (col, h) can only pop if at least 1 neighbor matches `color`!
            let has_same_neighbor = (h > 0 && board.get(col, h - 1) == color)
                || (col > 0 && board.get(col - 1, h) == color)
                || (col + 1 < COLS && board.get(col + 1, h) == color);
            if !has_same_neighbor {
                continue;
            }
            let mut sim = *board;
            sim.set(col, h, color);
            let res = sim.resolve_chains(false, elapsed_secs, false);
            if res.chains > 0 {
                triggers.push(TriggerCandidate {
                    col,
                    row: h,
                    color,
                    chains: res.chains,
                    score: res.total_score,
                    nuisance: res.nuisance,
                    all_clear: res.all_clear,
                });
            }
        }
    }
    triggers.sort_by(|a, b| {
        b.chains
            .cmp(&a.chains)
            .then_with(|| b.nuisance.cmp(&a.nuisance))
            .then_with(|| b.score.cmp(&a.score))
    });
    triggers
}

/// Detects single puyo suspended Key Puyos: dropping 1 non-firing puyo at (k_col, k_color)
/// increases the board's fireable main chain by >= +1 chain (or >= +18 nuisance).
pub fn find_key_opportunities(
    board: &Board,
    base_triggers: &[TriggerCandidate],
    elapsed_secs: u32,
) -> Vec<KeyOpportunity> {
    let base_best = base_triggers.first();
    let base_chains = base_best.map(|t| t.chains).unwrap_or(0);
    let base_nuisance = base_best.map(|t| t.nuisance).unwrap_or(0);

    let mut keys = Vec::new();

    for k_col in 0..COLS {
        let kh = board.col_height(k_col);
        if kh >= VISIBLE_ROWS {
            continue;
        }
        for k_color in RED..=YELLOW {
            let mut after_key = *board;
            after_key.set(k_col, kh, k_color);
            let immediate = after_key.resolve_chains(false, elapsed_secs, false);
            // A true Key Puyo stays suspended without firing prematurely!
            if immediate.chains > 0 {
                continue;
            }

            // Test firing from existing top triggers AND from any new trigger adjacent to k_col
            let mut best_ext: Option<TriggerCandidate> = None;
            let mut tested = [[false; 5]; COLS];

            // Candidate trigger columns: top 3 base triggers + all columns (fast pre-check skips non-adjacent)
            for t in base_triggers.iter().take(4) {
                let tc = t.col;
                let tcol = t.color;
                if tested[tc][tcol as usize] {
                    continue;
                }
                tested[tc][tcol as usize] = true;
                let th = after_key.col_height(tc);
                if th >= VISIBLE_ROWS {
                    continue;
                }
                let mut sim = after_key;
                sim.set(tc, th, tcol);
                let res = sim.resolve_chains(false, elapsed_secs, false);
                if res.chains > 0 {
                    let cand = TriggerCandidate {
                        col: tc,
                        row: th,
                        color: tcol,
                        chains: res.chains,
                        score: res.total_score,
                        nuisance: res.nuisance,
                        all_clear: res.all_clear,
                    };
                    if best_ext.as_ref().map_or(true, |b| {
                        (cand.chains, cand.nuisance) > (b.chains, b.nuisance)
                    }) {
                        best_ext = Some(cand);
                    }
                }
            }

            // Also check triggering on k_col itself (e.g., key sits on top and enables a new trigger) or neighbor columns
            for tc in 0..COLS {
                let th = after_key.col_height(tc);
                if th >= VISIBLE_ROWS {
                    continue;
                }
                for tcol in RED..=YELLOW {
                    if tested[tc][tcol as usize] {
                        continue;
                    }
                    let has_adj = (th > 0 && after_key.get(tc, th - 1) == tcol)
                        || (tc > 0 && after_key.get(tc - 1, th) == tcol)
                        || (tc + 1 < COLS && after_key.get(tc + 1, th) == tcol);
                    if !has_adj {
                        continue;
                    }
                    tested[tc][tcol as usize] = true;
                    let mut sim = after_key;
                    sim.set(tc, th, tcol);
                    let res = sim.resolve_chains(false, elapsed_secs, false);
                    if res.chains > 0 {
                        let cand = TriggerCandidate {
                            col: tc,
                            row: th,
                            color: tcol,
                            chains: res.chains,
                            score: res.total_score,
                            nuisance: res.nuisance,
                            all_clear: res.all_clear,
                        };
                        if best_ext.as_ref().map_or(true, |b| {
                            (cand.chains, cand.nuisance) > (b.chains, b.nuisance)
                        }) {
                            best_ext = Some(cand);
                        }
                    }
                }
            }

            if let Some(ext) = best_ext {
                let chain_gain = ext.chains as i32 - base_chains as i32;
                let nuisance_gain = ext.nuisance as i32 - base_nuisance as i32;
                if (chain_gain >= 1 && ext.chains >= 3) || (chain_gain == 0 && nuisance_gain >= 24 && ext.chains >= 3) {
                    let explanation = format!(
                        "Drop {} in Col {} (stays suspended!) to bridge your chain from {} to {} chains (+{} nuisance when firing {} in Col {}).",
                        color_name(k_color),
                        k_col + 1,
                        base_chains,
                        ext.chains,
                        nuisance_gain.max(0),
                        color_name(ext.color),
                        ext.col + 1
                    );
                    keys.push(KeyOpportunity {
                        col: k_col,
                        row: kh,
                        color: k_color,
                        base_chains,
                        extended_chains: ext.chains,
                        nuisance_gain,
                        trigger_col: ext.col,
                        trigger_color: ext.color,
                        explanation,
                    });
                }
            }
        }
    }

    keys.sort_by(|a, b| {
        b.extended_chains
            .cmp(&a.extended_chains)
            .then_with(|| b.nuisance_gain.cmp(&a.nuisance_gain))
    });
    keys.truncate(4);
    keys
}

/// Finds single drops that pop a weak 1-chain and ruin a 3+ chain potential.
pub fn find_early_pop_hazards(
    board: &Board,
    base_triggers: &[TriggerCandidate],
    elapsed_secs: u32,
) -> Vec<EarlyPopHazard> {
    let base_chains = base_triggers.first().map(|t| t.chains).unwrap_or(0);
    if base_chains < 3 {
        return Vec::new();
    }

    let mut hazards = Vec::new();
    for t in base_triggers {
        if t.chains <= 2 {
            let mut sim = *board;
            sim.set(t.col, t.row, t.color);
            let _ = sim.resolve_chains(false, elapsed_secs, false);
            let after_best = find_triggers(&sim, elapsed_secs)
                .first()
                .map(|x| x.chains)
                .unwrap_or(0);
            if after_best + 2 <= base_chains {
                hazards.push(EarlyPopHazard {
                    col: t.col,
                    color: t.color,
                    ruined_chains_from: base_chains,
                    ruined_chains_to: after_best,
                });
            }
        }
    }
    hazards.truncate(4);
    hazards
}

/// Finds placements of `pair` that fire a quick 1 or 2 chain stall while preserving the main chain underneath!
pub fn find_stall_options(board: &Board, pair: Pair, elapsed_secs: u32) -> Vec<StallOption> {
    let base_triggers = find_triggers(board, elapsed_secs);
    let base_main = base_triggers.first().map(|t| t.chains).unwrap_or(0);
    let mut stalls = Vec::new();

    for pl in board.legal_placements(pair) {
        let mut sim = *board;
        if sim.apply_placement(pair, pl).is_none() {
            continue;
        }
        let res = sim.resolve_chains(false, elapsed_secs, false);
        if res.chains >= 1
            && res.chains <= 2
            && (res.nuisance >= 1 || res.total_cleared_garbage >= 2)
            && !sim.is_topped_out()
        {
            let after_triggers = find_triggers(&sim, elapsed_secs);
            let rem_chains = after_triggers.first().map(|t| t.chains).unwrap_or(0);
            let rem_nuisance = after_triggers.first().map(|t| t.nuisance).unwrap_or(0);
            let preserves_main = if base_main >= 3 {
                rem_chains >= base_main.saturating_sub(1)
            } else {
                rem_chains >= 2 || res.chains == 2
            };
            if preserves_main {
                let explanation = format!(
                    "Fires a quick {}-chain ({} nuisance) to buy time while keeping a {}-chain main threat intact!",
                    res.chains, res.nuisance, rem_chains
                );
                stalls.push(StallOption {
                    placement: pl,
                    stall_chains: res.chains,
                    stall_nuisance: res.nuisance,
                    preserved_main_chains: rem_chains,
                    preserved_main_nuisance: rem_nuisance,
                    explanation,
                });
            }
        }
    }

    stalls.sort_by(|a, b| {
        b.preserved_main_chains
            .cmp(&a.preserved_main_chains)
            .then_with(|| b.stall_nuisance.cmp(&a.stall_nuisance))
    });
    stalls.truncate(4);
    stalls
}

pub fn height_variance(heights: &[usize; COLS]) -> f32 {
    let mean = heights.iter().sum::<usize>() as f32 / COLS as f32;
    let var = heights
        .iter()
        .map(|&h| {
            let d = h as f32 - mean;
            d * d
        })
        .sum::<f32>()
        / COLS as f32;
    var.sqrt()
}

pub fn diagnose_board(board: &Board, elapsed_secs: u32) -> BoardDiagnosis {
    let heights = board.heights();
    let gtr = assess_gtr(board);
    let triggers = find_triggers(board, elapsed_secs);
    let best_trigger = triggers.first().cloned();
    let secondary_triggers = triggers.iter().skip(1).take(3).cloned().collect();
    let key_opportunities = find_key_opportunities(board, &triggers, elapsed_secs);
    let early_pop_hazards = find_early_pop_hazards(board, &triggers, elapsed_secs);
    let var = height_variance(&heights);

    // Count connected pairs/triples in cols 3..6 as a proxy for tail density
    let mut tail_density = 0u32;
    for y in 0..VISIBLE_ROWS {
        for x in 3..COLS {
            let c = board.get(x, y);
            if (RED..=YELLOW).contains(&c) {
                if x + 1 < COLS && board.get(x + 1, y) == c {
                    tail_density += 1;
                }
                if y + 1 < VISIBLE_ROWS && board.get(x, y + 1) == c {
                    tail_density += 1;
                }
            }
        }
    }

    let garbage_count = board.garbage_count();
    let col3_h = heights[2];
    let max_h = *heights.iter().max().unwrap_or(&0);
    let danger_level = if col3_h >= 10 || max_h >= 12 {
        3
    } else if col3_h >= 8 || max_h >= 10 {
        2
    } else if col3_h >= 6 || gtr.trigger_buried {
        1
    } else {
        0
    };

    let mut live_tips = Vec::new();
    live_tips.push(gtr.summary.clone());
    if let Some(ref bt) = best_trigger {
        live_tips.push(format!(
            "Live trigger ready: {} in Col {} fires a {}-chain ({} nuisance{}).",
            color_name(bt.color),
            bt.col + 1,
            bt.chains,
            bt.nuisance,
            if bt.all_clear { ", All Clear!" } else { "" }
        ));
    }
    if let Some(top_key) = key_opportunities.first() {
        live_tips.push(top_key.explanation.clone());
    }
    if gtr.col3_choked {
        live_tips.push(
            "Warning: Column 3 is getting tall! Keep your death column lower than columns 1, 2, 5, and 6."
                .to_string(),
        );
    }

    BoardDiagnosis {
        heights,
        gtr,
        best_trigger,
        secondary_triggers,
        key_opportunities,
        early_pop_hazards,
        height_variance: var,
        tail_density,
        garbage_count,
        danger_level,
        live_tips,
    }
}

/// Simulate firing a specific single-puyo trigger and return the full step-by-step ChainResult for UI preview!
pub fn simulate_trigger_preview(
    board: &Board,
    col: usize,
    color: u8,
    elapsed_secs: u32,
) -> ChainResult {
    let mut sim = *board;
    if sim.col_height(col) >= VISIBLE_ROWS {
        return ChainResult::empty();
    }
    sim.set(col, sim.col_height(col), color);
    sim.resolve_chains(true, elapsed_secs, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::{BLUE, RED, YELLOW};

    #[test]
    fn test_gtr_with_zabuton_transition_and_key_detection() {
        // Canonical GTR + Zabuton without the 4th Red transition key yet:
        // y=3: Y Y Y . . .  (Cushion Yellow!)
        // y=2: R B G . . .  (GTR Trigger R, Hook B, Tail G)
        // y=1: R R B G . .  (GTR Trigger R, Hook B, Tail G)
        // y=0: B B G G . .  (GTR Hook B, Tail G)
        let b = Board::from_rows_top_down(&[
            "YYY...",
            "RBG...",
            "RRBG..",
            "BBGG..",
        ]);

        let gtr = assess_gtr(&b);
        assert_eq!(gtr.side, "left");
        assert_eq!(gtr.core_matches, 7);
        assert_eq!(gtr.trigger_color, RED);
        assert_eq!(gtr.hook_color, BLUE);
        assert_eq!(gtr.cushion_color, YELLOW);
        assert!(gtr.cushion_ready);
        assert!(!gtr.transition_key_placed);
        assert!(gtr.trigger_accessible);

        // Without (0,4)=R, firing Yellow at (2,4) only gives a 1-chain!
        let triggers = find_triggers(&b, 0);
        let best_before = triggers.first().unwrap();
        assert_eq!(best_before.chains, 1);

        // Key Puyo detector MUST discover that dropping RED at Col 0 (0,4) bridges Yellow -> Red -> Blue -> Green into a 4-chain!!
        let keys = find_key_opportunities(&b, &triggers, 0);
        let has_red_col0_key = keys
            .iter()
            .any(|k| k.col == 0 && k.color == RED && k.extended_chains == 4);
        assert!(
            has_red_col0_key,
            "Expected key detector to find Red at Col 1 extending chain to 4, got: {:?}",
            keys
        );

        // Now place Red at (0,4) and confirm GTR reaches TransitionReady and fires 4-chain!
        let mut b2 = b;
        b2.drop_single(0, RED);
        let gtr2 = assess_gtr(&b2);
        assert_eq!(gtr2.stage, GtrStage::TransitionReady);
        assert!(gtr2.transition_key_placed);

        let preview = simulate_trigger_preview(&b2, 2, YELLOW, 0);
        assert_eq!(preview.chains, 4);
    }

    #[test]
    fn test_buried_trigger_detection() {
        // Put unrelated Green & Yellow directly on top of col 0 without forming a cushion
        let b = Board::from_rows_top_down(&[
            "Y.....",
            "G.....",
            "RB....",
            "RRB...",
            "BB....",
        ]);
        let gtr = assess_gtr(&b);
        assert!(gtr.trigger_buried, "Expected buried trigger to be detected: {:?}", gtr);
    }

    #[test]
    fn test_gtr_sock_adjacent_right_column_conflict() {
        // Putting Blue (Sock color) at Col 4 Row 2 (3,1) right next to Sock toe-cap (2,1) MUST trigger color_conflict!
        let b = Board::from_rows_top_down(&[
            "RB....",
            "RRBB..",
            "BBGG..",
        ]);
        let gtr = assess_gtr(&b);
        assert!(
            gtr.color_conflict,
            "Expected adjacent right column Sock leak (Col 4 Row 2) to trigger color_conflict: {:?}",
            gtr
        );
    }
}
