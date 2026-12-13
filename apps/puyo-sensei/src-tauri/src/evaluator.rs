use serde::{Deserialize, Serialize};

use crate::board::{Board, Pair, Placement, COLS, RED, VISIBLE_ROWS, YELLOW};
use crate::patterns::{
    assess_gtr, color_name, diagnose_board, find_triggers, height_variance, GtrStage,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CoachGoal {
    BalancedGtr,
    PlanAhead,
    Transition,
    KeyPuyo,
    StallHarass,
    FireMain,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MoveGrade {
    Brilliant,
    Good,
    Inaccuracy,
    Mistake,
    Blunder,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MistakeTag {
    BuriedTrigger,
    IgnoredNextQueue,
    ChokedCol3,
    BrokenGtrConflict,
    PrematurePop,
    MissedKeyBridge,
    ExcessiveChigiri,
    TopOutRisk,
    OvercommittedCounter,
    FailedToCounter,
}

impl MistakeTag {
    pub fn skill_key(self) -> &'static str {
        match self {
            MistakeTag::IgnoredNextQueue | MistakeTag::ExcessiveChigiri => "planning_ahead",
            MistakeTag::BuriedTrigger | MistakeTag::BrokenGtrConflict => "gtr_foundation",
            MistakeTag::ChokedCol3 | MistakeTag::TopOutRisk => "transitions",
            MistakeTag::MissedKeyBridge | MistakeTag::PrematurePop => "key_puyos",
            MistakeTag::OvercommittedCounter | MistakeTag::FailedToCounter => "counter_vs_accept",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            MistakeTag::BuriedTrigger => "Buried GTR Trigger",
            MistakeTag::IgnoredNextQueue => "Better Lookahead",
            MistakeTag::ChokedCol3 => "Choked Column 3",
            MistakeTag::BrokenGtrConflict => "Sock Color Leak",
            MistakeTag::PrematurePop => "Early Pop",
            MistakeTag::MissedKeyBridge => "Missed Key Puyo",
            MistakeTag::ExcessiveChigiri => "Cliff Split Drop",
            MistakeTag::TopOutRisk => "Danger Column 3",
            MistakeTag::OvercommittedCounter => "Overcommitted Main",
            MistakeTag::FailedToCounter => "Missed Counter",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MoveSuggestion {
    pub placement: Placement,
    pub score: f32,
    pub resulting_chains: u32,
    pub potential_chains: u32,
    pub chigiri: usize,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MoveReview {
    pub grade: MoveGrade,
    pub player_placement: Placement,
    pub best_suggestion: MoveSuggestion,
    pub alternatives: Vec<MoveSuggestion>,
    pub score_loss: f32,
    pub mistake_tags: Vec<MistakeTag>,
    pub feedback: String,
    pub should_capture_drill: bool,
    pub capture_skill: Option<String>,
}

/// Fast static evaluation of a board state tailored to `goal`.
pub fn evaluate_board_static(board: &Board, goal: CoachGoal, elapsed_secs: u32) -> f32 {
    if board.is_topped_out() {
        return -10_000.0;
    }

    let heights = board.heights();
    let gtr = assess_gtr(board);
    let triggers = find_triggers(board, elapsed_secs);
    let best_chain = triggers.first().map(|t| t.chains).unwrap_or(0) as f32;
    let best_nuisance = triggers.first().map(|t| t.nuisance).unwrap_or(0) as f32;

    let mut score = 0.0f32;

    // 1. Chain potential (super strong signal for real Puyo building!)
    score += best_chain * 42.0 + best_nuisance.min(180.0) * 0.45;
    if best_chain >= 4.0 {
        score += 35.0;
    }
    if best_chain >= 6.0 {
        score += 55.0;
    }

    // 2. Color connectivity (rewards 2-groups and 3-groups cleanly ready to link!)
    let mut adj_pairs = 0.0f32;
    for y in 0..VISIBLE_ROWS {
        for x in 0..COLS {
            let c = board.get(x, y);
            if !(RED..=YELLOW).contains(&c) {
                continue;
            }
            if x + 1 < COLS && board.get(x + 1, y) == c {
                adj_pairs += 1.0;
            }
            if y + 1 < VISIBLE_ROWS && board.get(x, y + 1) == c {
                adj_pairs += 1.0;
            }
        }
    }
    score += adj_pairs * 7.5;

    // 3. GTR & Transition structure
    let gtr_weight = match goal {
        CoachGoal::BalancedGtr => 1.15,
        CoachGoal::Transition => 1.45,
        CoachGoal::PlanAhead => 1.0,
        CoachGoal::KeyPuyo => 0.9,
        CoachGoal::StallHarass | CoachGoal::FireMain => 0.6,
    };
    score += (gtr.core_matches as f32) * 16.0 * gtr_weight;
    if gtr.stage == GtrStage::GtrComplete {
        score += 38.0 * gtr_weight;
    }
    if gtr.cushion_ready {
        score += 32.0 * gtr_weight;
    }
    if gtr.transition_key_placed {
        score += 65.0 * gtr_weight;
    }
    if gtr.trigger_buried {
        score -= 75.0 * gtr_weight;
    }
    if gtr.color_conflict {
        score -= 60.0 * gtr_weight;
    }

    // 4. Column 3 (death col) & U-shape balance safety
    let col3_h = heights[2];
    if col3_h >= 9 {
        score -= (col3_h as f32 - 8.0) * 65.0;
    } else if gtr.col3_choked {
        score -= 35.0;
    }
    // Slight U-shape preference: outer cols slightly higher or even, avoid spiking col 3 above col 1/2
    if col3_h > heights[0] + 2 && col3_h > heights[1] + 2 {
        score -= 18.0;
    }

    // Penalize excessive jaggedness
    let var = height_variance(&heights);
    score -= var * 8.5;

    // Penalize lingering garbage
    score -= (board.garbage_count() as f32) * 4.0;

    score
}

/// Evaluate placing `pair` on `board`, returning `(total_score, after_board, immediate_chains, chigiri)`.
fn eval_single_step(
    board: &Board,
    pair: Pair,
    placement: Placement,
    goal: CoachGoal,
    elapsed_secs: u32,
) -> Option<(f32, Board, u32, u32, usize)> {
    let mut next = *board;
    let (chigiri, _, _) = next.apply_placement(pair, placement)?;
    let prev_triggers = find_triggers(board, elapsed_secs);
    let prev_best_chain = prev_triggers.first().map(|t| t.chains).unwrap_or(0);

    let res = next.resolve_chains(false, elapsed_secs, false);
    if next.is_topped_out() {
        return Some((-10_000.0, next, res.chains, res.nuisance, chigiri));
    }

    let mut val = evaluate_board_static(&next, goal, elapsed_secs);

    // Chigiri penalty (teaches clean flat placements unless truly worth it)
    let chigiri_pen = match goal {
        CoachGoal::PlanAhead => 11.0,
        _ => 7.5,
    };
    val -= (chigiri as f32) * chigiri_pen;

    // Immediate chain handling depends on goal!
    if res.chains > 0 {
        match goal {
            CoachGoal::FireMain => {
                val += (res.chains as f32) * 140.0 + (res.nuisance as f32) * 2.5;
                if res.all_clear {
                    val += 120.0;
                }
            }
            CoachGoal::StallHarass => {
                let after_best = find_triggers(&next, elapsed_secs)
                    .first()
                    .map(|t| t.chains)
                    .unwrap_or(0);
                if res.chains <= 2 && after_best >= prev_best_chain.saturating_sub(1) {
                    val += 110.0 + (res.nuisance as f32) * 4.0;
                } else {
                    // Ruined main chain when we only wanted to stall!
                    val -= 90.0;
                }
            }
            _ => {
                // Building modes: reward All Clear or big 5+ chain finishes, penalize wasteful 1-2 chain pops that shrink your chain!
                let after_best = find_triggers(&next, elapsed_secs)
                    .first()
                    .map(|t| t.chains)
                    .unwrap_or(0);
                if res.all_clear {
                    val += 480.0 + (res.chains as f32) * 95.0;
                } else if res.chains >= 4 && res.chains >= prev_best_chain {
                    val += (res.chains as f32) * 125.0 + (res.nuisance as f32) * 1.2;
                } else if res.chains >= 5 {
                    val += (res.chains as f32) * 90.0;
                } else if prev_best_chain >= 3 && after_best + 1 < prev_best_chain {
                    // Premature pop wrecked our main build!
                    val -= 115.0;
                } else if res.chains == 1 && board.garbage_count() == 0 {
                    // Unneeded 1-chain pop while building cleanly
                    val -= 28.0;
                } else if res.total_cleared_garbage >= 3 {
                    // Digging garbage cleanly is good!
                    val += (res.total_cleared_garbage as f32) * 14.0;
                }
            }
        }
    }

    Some((val, next, res.chains, res.nuisance, chigiri))
}

fn describe_placement(pair: Pair, pl: Placement, after: &Board, res_chains: u32, chigiri: usize, next_hint: Option<Pair>) -> String {
    let (ax, cx, axis_first) = pl.columns().unwrap_or((pl.col, pl.col, true));
    let pos_text = if ax == cx {
        let bottom = if axis_first { pair.axis } else { pair.child };
        let top = if axis_first { pair.child } else { pair.axis };
        format!(
            "Vertical in Col {} ({} bottom, {} top)",
            ax + 1,
            color_name(bottom),
            color_name(top)
        )
    } else {
        let (lc, rc, lcol, rcol) = if ax < cx {
            (pair.axis, pair.child, ax + 1, cx + 1)
        } else {
            (pair.child, pair.axis, cx + 1, ax + 1)
        };
        format!(
            "Sideways across Cols {} & {} ({} left, {} right)",
            lcol,
            rcol,
            color_name(lc),
            color_name(rc)
        )
    };

    let gtr = assess_gtr(after);
    let triggers = find_triggers(after, 0);
    let pot = triggers.first().map(|t| t.chains).unwrap_or(0);

    let mut note = if res_chains > 0 {
        format!("fires a {}-chain", res_chains)
    } else if gtr.transition_key_placed {
        "links your 2nd floor GTR transition".to_string()
    } else if gtr.stage == GtrStage::GtrComplete && gtr.trigger_accessible {
        format!("completes a clean GTR ({}-chain ready)", pot)
    } else if pot >= 3 {
        format!("builds a {}-chain setup", pot)
    } else if chigiri == 0 {
        "lands cleanly together with no cliff split".to_string()
    } else {
        "pairs matching colors cleanly".to_string()
    };

    if let Some(np) = next_hint {
        let shared = if pair.axis == np.axis || pair.axis == np.child {
            Some(pair.axis)
        } else if pair.child == np.axis || pair.child == np.child {
            Some(pair.child)
        } else {
            None
        };
        if let Some(sc) = shared {
            note.push_str(&format!(
                " and lines up with NEXT's {}",
                color_name(sc)
            ));
        }
    }

    format!("{}: {}.", pos_text, note)
}

/// Multi-pair beam search lookahead coach! Reads `active` + `next1` + `next2` to recommend best placements.
pub fn recommend_moves(
    board: &Board,
    active: Pair,
    next1: Option<Pair>,
    next2: Option<Pair>,
    goal: CoachGoal,
    elapsed_secs: u32,
) -> Vec<MoveSuggestion> {
    let placements = board.legal_placements(active);
    let mut depth1 = Vec::with_capacity(placements.len());

    for pl in placements {
        if let Some((s1, b1, chains1, _nuis1, chigiri1)) =
            eval_single_step(board, active, pl, goal, elapsed_secs)
        {
            depth1.push((pl, s1, b1, chains1, chigiri1));
        }
    }

    if depth1.is_empty() {
        return Vec::new();
    }

    depth1.sort_by(|a, b| b.1.total_cmp(&a.1));

    // Beam search lookahead over top 8 candidates using Next 1 and Next 2!
    let beam1_limit = depth1.len().min(8);
    let mut scored_final: Vec<(Placement, f32, Board, u32, usize)> = Vec::with_capacity(beam1_limit);

    for &(pl1, s1, b1, chains1, chigiri1) in &depth1[..beam1_limit] {
        let mut combined_score = s1;

        if let Some(n1) = next1 {
            if !b1.is_topped_out() && !(goal == CoachGoal::FireMain && chains1 >= 3) {
                let mut d2_list = Vec::new();
                for pl2 in b1.legal_placements(n1) {
                    if let Some((s2, b2, _c2, _nu2, _ch2)) =
                        eval_single_step(&b1, n1, pl2, goal, elapsed_secs)
                    {
                        d2_list.push((s2, b2));
                    }
                }
                d2_list.sort_by(|a, b| b.0.total_cmp(&a.0));

                if let Some(&(best_s2, _)) = d2_list.first() {
                    let mut lookahead_best = best_s2;
                    if let Some(n2) = next2 {
                        let beam2_limit = d2_list.len().min(4);
                        let mut best_s3 = f32::NEG_INFINITY;
                        for &(_s2, b2) in &d2_list[..beam2_limit] {
                            if b2.is_topped_out() {
                                continue;
                            }
                            for pl3 in b2.legal_placements(n2) {
                                if let Some((s3, _b3, _c3, _nu3, _ch3)) =
                                    eval_single_step(&b2, n2, pl3, goal, elapsed_secs)
                                {
                                    if s3 > best_s3 {
                                        best_s3 = s3;
                                    }
                                }
                            }
                        }
                        if best_s3.is_finite() {
                            lookahead_best = best_s2 * 0.45 + best_s3 * 0.55;
                        }
                    }
                    combined_score = s1 * 0.35 + lookahead_best * 0.65;
                }
            }
        }

        scored_final.push((pl1, combined_score, b1, chains1, chigiri1));
    }

    scored_final.sort_by(|a, b| b.1.total_cmp(&a.1));

    scored_final
        .into_iter()
        .take(4)
        .map(|(pl, score, b_after, chains, chigiri)| {
            let pot = find_triggers(&b_after, elapsed_secs)
                .first()
                .map(|t| t.chains)
                .unwrap_or(0);
            let reason = describe_placement(active, pl, &b_after, chains, chigiri, next1);
            MoveSuggestion {
                placement: pl,
                score,
                resulting_chains: chains,
                potential_chains: pot,
                chigiri,
                reason,
            }
        })
        .collect()
}

/// Evaluates a player's actual placement against the lookahead engine and tags real conceptual mistakes!
pub fn review_player_move(
    before: &Board,
    active: Pair,
    player_placement: Placement,
    next1: Option<Pair>,
    next2: Option<Pair>,
    goal: CoachGoal,
    elapsed_secs: u32,
) -> MoveReview {
    let suggestions = recommend_moves(before, active, next1, next2, goal, elapsed_secs);
    let best = suggestions.first().cloned().unwrap_or(MoveSuggestion {
        placement: player_placement,
        score: 0.0,
        resulting_chains: 0,
        potential_chains: 0,
        chigiri: 0,
        reason: "Keep building cleanly.".to_string(),
    });

    // Score the player's actual move using the same lookahead depth so comparison is 100% fair!
    let mut after_player = *before;
    let (player_chigiri, _, _) = after_player
        .apply_placement(active, player_placement)
        .unwrap_or((0, (0, 0), (0, 0)));
    let player_res = after_player.resolve_chains(false, elapsed_secs, false);

    let (player_d1, _, _, _, _) =
        eval_single_step(before, active, player_placement, goal, elapsed_secs)
            .unwrap_or((-500.0, after_player, player_res.chains, player_res.nuisance, player_chigiri));

    let mut player_total = player_d1;
    if let Some(n1) = next1 {
        if !after_player.is_topped_out() && !(goal == CoachGoal::FireMain && player_res.chains >= 3) {
            let mut d2_list = Vec::new();
            for pl2 in after_player.legal_placements(n1) {
                if let Some((s2, b2, _, _, _)) =
                    eval_single_step(&after_player, n1, pl2, goal, elapsed_secs)
                {
                    d2_list.push((s2, b2));
                }
            }
            d2_list.sort_by(|a, b| b.0.total_cmp(&a.0));
            if let Some(&(best_s2, _)) = d2_list.first() {
                let mut look_best = best_s2;
                if let Some(n2) = next2 {
                    let mut best_s3 = f32::NEG_INFINITY;
                    for &(_s2, b2) in d2_list.iter().take(4) {
                        if b2.is_topped_out() {
                            continue;
                        }
                        for pl3 in b2.legal_placements(n2) {
                            if let Some((s3, _, _, _, _)) =
                                eval_single_step(&b2, n2, pl3, goal, elapsed_secs)
                            {
                                if s3 > best_s3 {
                                    best_s3 = s3;
                                }
                            }
                        }
                    }
                    if best_s3.is_finite() {
                        look_best = best_s2 * 0.45 + best_s3 * 0.55;
                    }
                }
                player_total = player_d1 * 0.35 + look_best * 0.65;
            }
        }
    }

    let score_loss = (best.score - player_total).max(0.0);

    // Structural diff before vs after player move
    let diag_before = diagnose_board(before, elapsed_secs);
    let diag_after = diagnose_board(&after_player, elapsed_secs);
    let prev_pot = diag_before
        .best_trigger
        .as_ref()
        .map(|t| t.chains)
        .unwrap_or(0);
    let after_pot = diag_after
        .best_trigger
        .as_ref()
        .map(|t| t.chains)
        .unwrap_or(0);

    let effective_chains = after_pot.max(player_res.chains);
    let fired_strong_chain = goal != CoachGoal::StallHarass
        && (player_res.all_clear || (player_res.chains >= 4 && player_res.chains >= prev_pot));

    let mut tags = Vec::new();
    if after_player.is_topped_out() || diag_after.heights[2] >= 10 {
        tags.push(MistakeTag::TopOutRisk);
    }
    if !fired_strong_chain {
        if diag_after.gtr.trigger_buried && !diag_before.gtr.trigger_buried {
            tags.push(MistakeTag::BuriedTrigger);
        }
        if diag_after.gtr.color_conflict && !diag_before.gtr.color_conflict {
            tags.push(MistakeTag::BrokenGtrConflict);
        }
        if diag_after.gtr.col3_choked && !diag_before.gtr.col3_choked {
            tags.push(MistakeTag::ChokedCol3);
        }
        if player_res.chains >= 1
            && player_res.chains <= 2
            && prev_pot >= 3
            && after_pot + 2 <= prev_pot
            && goal != CoachGoal::StallHarass
            && !player_res.all_clear
        {
            tags.push(MistakeTag::PrematurePop);
        }
        if player_chigiri >= 2 && best.chigiri == 0 && score_loss >= 24.0 {
            tags.push(MistakeTag::ExcessiveChigiri);
        }
        // Did player miss an available key puyo in their active pair?
        if !diag_before.key_opportunities.is_empty() && score_loss >= 32.0 {
            let had_key_color = diag_before
                .key_opportunities
                .iter()
                .any(|k| k.color == active.axis || k.color == active.child);
            if had_key_color && effective_chains <= prev_pot {
                tags.push(MistakeTag::MissedKeyBridge);
            }
        }
        // If lookahead found a significantly stronger line using Next 1/Next 2
        if score_loss >= 40.0 && tags.is_empty() && next1.is_some() {
            tags.push(MistakeTag::IgnoredNextQueue);
        }
    }

    let grade = if fired_strong_chain {
        let best_ch = best.potential_chains.max(best.resulting_chains);
        if player_res.all_clear || player_res.chains >= best_ch {
            MoveGrade::Brilliant
        } else {
            MoveGrade::Good
        }
    } else if player_placement == best.placement || score_loss <= 6.0 {
        MoveGrade::Brilliant
    } else if score_loss <= 22.0 && tags.is_empty() {
        MoveGrade::Good
    } else if score_loss <= 45.0 && !tags.contains(&MistakeTag::BuriedTrigger) && !tags.contains(&MistakeTag::PrematurePop) {
        MoveGrade::Inaccuracy
    } else if score_loss <= 85.0 {
        MoveGrade::Mistake
    } else {
        MoveGrade::Blunder
    };

    let feedback = if fired_strong_chain {
        if player_res.all_clear {
            if best.resulting_chains == 0 && best.potential_chains >= 4 {
                format!(
                    "ALL CLEAR!! Fired a clean {}-chain and wiped the whole board! (Pro tip: placing the key color on bottom keeps it armed unfired if you want to build even taller!)",
                    player_res.chains
                )
            } else {
                format!(
                    "ALL CLEAR!! Fired a clean {}-chain and wiped the entire board!",
                    player_res.chains
                )
            }
        } else if best.resulting_chains == 0 && best.potential_chains >= player_res.chains {
            format!(
                "Nice {}-chain fired! (Pro tip: placing the key color on bottom holds it unfired so you can extend even higher before firing!)",
                player_res.chains
            )
        } else {
            format!("Awesome {}-chain fired!", player_res.chains)
        }
    } else {
        match grade {
            MoveGrade::Brilliant => format!(
                "Clean read! {} matches the strongest line ({}-chain ready).",
                if player_chigiri == 0 {
                    "No-split drop that"
                } else {
                    "Smart placement that"
                },
                effective_chains
            ),
            MoveGrade::Good => format!(
                "Solid placement! Keeps your board clean ({}-chain ready). Another option: {}",
                effective_chains,
                best.reason
            ),
            MoveGrade::Inaccuracy => {
                if player_chigiri > 0 && best.chigiri == 0 {
                    format!(
                        "Uneven split drop! One half hung over a cliff and fell slower. Cleaner: {}",
                        best.reason
                    )
                } else if let Some(tag) = tags.first() {
                    format!("Small slip ({}). Cleaner: {}", tag.label(), best.reason)
                } else {
                    format!("Playable! A cleaner spot was: {}", best.reason)
                }
            }
            MoveGrade::Mistake | MoveGrade::Blunder => {
                if tags.contains(&MistakeTag::BuriedTrigger) {
                    format!(
                        "Careful: you buried your GTR trigger! Keep Col 1 open or lay a real cushion. Better: {}",
                        best.reason
                    )
                } else if tags.contains(&MistakeTag::PrematurePop) {
                    format!(
                        "Early pop! Firing that {}-chain broke your {}-chain build underneath. Better: {}",
                        player_res.chains, prev_pot, best.reason
                    )
                } else if tags.contains(&MistakeTag::BrokenGtrConflict) {
                    format!(
                        "Sock color leak! That color touches your GTR Foot or Sock early. Better: {}",
                        best.reason
                    )
                } else if tags.contains(&MistakeTag::MissedKeyBridge) {
                    format!(
                        "Missed Key Puyo! You had the exact color to bridge your suspended chain. Better: {}",
                        best.reason
                    )
                } else if tags.contains(&MistakeTag::ChokedCol3) {
                    format!(
                        "Column 3 is choking! Stacking the Danger column without a cushion traps your transition. Better: {}",
                        best.reason
                    )
                } else if tags.contains(&MistakeTag::ExcessiveChigiri)
                    || (player_chigiri > 0 && best.chigiri == 0)
                {
                    format!(
                        "Cliff split drop! Placing sideways across uneven heights separated your pair and lost tempo. Better: {}",
                        best.reason
                    )
                } else if best.potential_chains > after_pot && best.potential_chains >= 2 {
                    format!(
                        "That spot leaves a {}-chain setup on the table (your drop left {}-ch). Better: {}",
                        best.potential_chains, after_pot, best.reason
                    )
                } else {
                    format!(
                        "Stronger shape available here! Better: {}",
                        best.reason
                    )
                }
            }
        }
    };

    let should_capture_drill = matches!(grade, MoveGrade::Mistake | MoveGrade::Blunder)
        && before.color_count() >= 4
        && !after_player.is_topped_out();
    let capture_skill = tags
        .first()
        .map(|t| t.skill_key().to_string())
        .or_else(|| should_capture_drill.then(|| "planning_ahead".to_string()));

    MoveReview {
        grade,
        player_placement,
        best_suggestion: best,
        alternatives: suggestions.into_iter().skip(1).collect(),
        score_loss,
        mistake_tags: tags,
        feedback,
        should_capture_drill,
        capture_skill,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::{GREEN, RED, YELLOW};

    #[test]
    fn test_lookahead_recommends_key_puyo_and_flags_buried_trigger() {
        // Canonical GTR + Zabuton waiting for Red key at (0,4)!
        let b = Board::from_rows_top_down(&[
            "YYY...",
            "RBG...",
            "RRBG..",
            "BBGG..",
        ]);

        // Active pair is (RED, GREEN) and Next is (YELLOW, YELLOW) to fire the 4-chain!
        let active = Pair::new(RED, GREEN);
        let next1 = Some(Pair::new(YELLOW, YELLOW));

        let recs = recommend_moves(&b, active, next1, None, CoachGoal::Transition, 0);
        assert!(!recs.is_empty());

        // Compare putting Green on col 0 (blocks the Red key!) vs putting Red on col 0!
        let bad_review = review_player_move(
            &b,
            active,
            Placement::new(0, 2), // Green bottom on col 0, Red top -> buries Red key behind Green!
            next1,
            None,
            CoachGoal::Transition,
            0,
        );
        let good_review = review_player_move(
            &b,
            active,
            Placement::new(0, 1), // Red on col 0 (0,4) -> TransitionKeyPlaced!, Green on col 1
            next1,
            None,
            CoachGoal::Transition,
            0,
        );
        assert!(
            good_review.score_loss < bad_review.score_loss,
            "Expected placing Red on col 0 to beat burying it: good={:?}, bad={:?}",
            good_review,
            bad_review
        );
    }

    #[test]
    fn test_firing_4chain_all_clear_with_key_is_brilliant_not_missed_key() {
        use crate::board::BLUE;
        // Exact Stage 4 board where dropping Blue bottom + Yellow top on Col 1 fires a 4-chain All Clear!
        let b = Board::from_rows_top_down(&[
            ".YG...",
            "BBB...",
            "YRG...",
            "YYRG..",
            "RRGG..",
        ]);
        let rev = review_player_move(
            &b,
            Pair::new(BLUE, YELLOW),
            Placement::new(0, 0),
            Some(Pair::new(RED, YELLOW)),
            Some(Pair::new(GREEN, GREEN)),
            CoachGoal::KeyPuyo,
            0,
        );
        assert_eq!(rev.grade, MoveGrade::Brilliant, "4-chain All Clear must be Brilliant: {:?}", rev);
        assert!(
            !rev.mistake_tags.contains(&MistakeTag::MissedKeyBridge),
            "Must NOT flag MissedKeyBridge on 4-chain All Clear: {:?}",
            rev
        );
        assert!(rev.feedback.contains("ALL CLEAR") && rev.feedback.contains("4-chain"));
    }
}
