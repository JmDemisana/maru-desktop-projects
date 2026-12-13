use serde::{Deserialize, Serialize};

use crate::board::{Board, Pair, Placement, MAX_GARBAGE_PER_DROP};
use crate::evaluator::{evaluate_board_static, recommend_moves, CoachGoal};
use crate::patterns::{assess_gtr, find_key_opportunities, find_stall_options, find_triggers};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TacticalAction {
    Accept,
    Stall,
    ExtendAndCounter,
    FireMain,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BranchOutcome {
    pub action: TacticalAction,
    pub label: String,
    pub available: bool,
    pub recommended_placement: Option<Placement>,
    pub chains_fired: u32,
    pub nuisance_generated: u32,
    pub net_garbage_sent: u32,
    pub net_garbage_received: u32,
    pub survives: bool,
    pub remaining_main_chains: u32,
    pub tactical_score: f32,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TacticalAnalysis {
    pub incoming_garbage: u32,
    pub incoming_rows: f32,
    pub opponent_remaining_chains: u32,
    pub player_main_chains: u32,
    pub player_main_nuisance: u32,
    pub recommended_action: TacticalAction,
    pub headline: String,
    pub explanation: String,
    pub branches: Vec<BranchOutcome>,
}

/// Simulates all 4 competitive Puyo Puyo Tetris midgame responses to incoming nuisance:
/// 1. Accept (Uke): eat the garbage cleanly and keep your main chain alive
/// 2. Stall (Saisoku): fire a quick 1 or 2 chain without breaking your main chain
/// 3. Extend & Counter: drop a key puyo or add a link to overpower next turn
/// 4. Fire Main (Honsen): unleash your main chain immediately to offset and counter
pub fn analyze_counter_vs_accept(
    player_board: &Board,
    opponent_board: &Board,
    incoming_garbage: u32,
    active: Pair,
    next1: Option<Pair>,
    elapsed_secs: u32,
) -> TacticalAnalysis {
    let opp_triggers = find_triggers(opponent_board, elapsed_secs);
    let opp_rem_chains = opp_triggers.first().map(|t| t.chains).unwrap_or(0);
    let opp_rem_nuisance = opp_triggers.first().map(|t| t.nuisance).unwrap_or(0);

    let player_triggers = find_triggers(player_board, elapsed_secs);
    let player_main_chains = player_triggers.first().map(|t| t.chains).unwrap_or(0);
    let player_main_nuisance = player_triggers.first().map(|t| t.nuisance).unwrap_or(0);

    let effective_drop = incoming_garbage.min(MAX_GARBAGE_PER_DROP);
    let incoming_rows = incoming_garbage as f32 / 6.0;

    // --- Branch 1: Accept Garbage (Uke) ---
    let accept_branch = {
        let mut best_accept: Option<(Placement, Board, f32)> = None;
        for pl in player_board.legal_placements(active) {
            let mut sim = *player_board;
            if sim.apply_placement(active, pl).is_none() {
                continue;
            }
            let res = sim.resolve_chains(false, elapsed_secs, false);
            if res.chains > 0 || sim.is_topped_out() {
                continue;
            }
            let mut after_garbage = sim;
            after_garbage.drop_garbage(effective_drop, 1337);
            let survives = !after_garbage.is_topped_out();
            let col3_h = after_garbage.col_height(2);
            let gtr = assess_gtr(&after_garbage);
            let rem_best = find_triggers(&after_garbage, elapsed_secs)
                .first()
                .map(|t| t.chains)
                .unwrap_or(0);

            let mut sc = if survives { 120.0 } else { -1000.0 };
            sc -= (effective_drop as f32) * 8.5;
            if col3_h >= 10 {
                sc -= 140.0;
            } else if col3_h >= 8 {
                sc -= 55.0;
            }
            sc += (rem_best as f32) * 28.0;
            if !gtr.trigger_buried && gtr.core_matches >= 5 {
                sc += 35.0;
            }
            // Big bonus for accepting tiny 1-2 row harasses when you hold a big main chain & opponent still has ammo!
            if incoming_garbage <= 12 && player_main_chains >= 4 && survives && col3_h <= 8 {
                sc += 95.0;
                if opp_rem_chains >= 3 {
                    sc += 55.0;
                }
            }
            if best_accept.as_ref().map_or(true, |b| sc > b.2) {
                best_accept = Some((pl, after_garbage, sc));
            }
        }

        if let Some((pl, after_g, sc)) = best_accept {
            let survives = !after_g.is_topped_out();
            let rem = find_triggers(&after_g, elapsed_secs)
                .first()
                .map(|t| t.chains)
                .unwrap_or(0);
            let summary = if !survives {
                format!(
                    "Lethal! Accepting {} nuisance ({:.1} rows) tops out Column 3.",
                    incoming_garbage, incoming_rows
                )
            } else if incoming_garbage <= 12 {
                format!(
                    "Clean Uke! Eat {:.1} rows safely (Col 3 reaches height {}) and save your {}-chain main threat for later.",
                    incoming_rows,
                    after_g.col_height(2),
                    player_main_chains.max(rem)
                )
            } else {
                format!(
                    "Heavy damage: accepting {:.1} rows pushes Col 3 to height {} and buries part of your board.",
                    incoming_rows,
                    after_g.col_height(2)
                )
            };
            BranchOutcome {
                action: TacticalAction::Accept,
                label: "Accept Garbage (Uke)".to_string(),
                available: true,
                recommended_placement: Some(pl),
                chains_fired: 0,
                nuisance_generated: 0,
                net_garbage_sent: 0,
                net_garbage_received: effective_drop,
                survives,
                remaining_main_chains: rem,
                tactical_score: sc,
                summary,
            }
        } else {
            BranchOutcome {
                action: TacticalAction::Accept,
                label: "Accept Garbage (Uke)".to_string(),
                available: false,
                recommended_placement: None,
                chains_fired: 0,
                nuisance_generated: 0,
                net_garbage_sent: 0,
                net_garbage_received: effective_drop,
                survives: false,
                remaining_main_chains: 0,
                tactical_score: -999.0,
                summary: "No safe non-firing placement available.".to_string(),
            }
        }
    };

    // --- Branch 2: Stall / Quick 1-2 Chain Offset (Saisoku) ---
    let stall_branch = {
        let stalls = find_stall_options(player_board, active, elapsed_secs);
        if let Some(best_stall) = stalls.first() {
            let net_recv = incoming_garbage.saturating_sub(best_stall.stall_nuisance);
            let net_sent = best_stall.stall_nuisance.saturating_sub(incoming_garbage);

            let mut sim = *player_board;
            let _ = sim.apply_placement(active, best_stall.placement);
            let _ = sim.resolve_chains(false, elapsed_secs, false);
            if net_recv > 0 {
                sim.drop_garbage(net_recv.min(MAX_GARBAGE_PER_DROP), 2025);
            }
            let survives = !sim.is_topped_out();

            let mut sc = if survives { 130.0 } else { -800.0 };
            sc += (best_stall.preserved_main_chains as f32) * 38.0;
            sc += (net_sent as f32) * 4.5;
            sc -= (net_recv as f32) * 7.5;
            if net_recv == 0 && best_stall.preserved_main_chains >= 3 {
                sc += 85.0; // Completely canceled a harass WITHOUT burning main chain = dream midgame!
            }

            let summary = if net_recv == 0 {
                format!(
                    "Textbook stall! Your quick {}-chain ({} nuisance) cancels all {} incoming garbage and sends {} back while preserving a {}-chain main!",
                    best_stall.stall_chains,
                    best_stall.stall_nuisance,
                    incoming_garbage,
                    net_sent,
                    best_stall.preserved_main_chains
                )
            } else {
                format!(
                    "Partial offset: {}-chain trims incoming garbage from {} down to {} while keeping a {}-chain main alive.",
                    best_stall.stall_chains,
                    incoming_garbage,
                    net_recv,
                    best_stall.preserved_main_chains
                )
            };

            BranchOutcome {
                action: TacticalAction::Stall,
                label: "Stall / Small Offset".to_string(),
                available: true,
                recommended_placement: Some(best_stall.placement),
                chains_fired: best_stall.stall_chains,
                nuisance_generated: best_stall.stall_nuisance,
                net_garbage_sent: net_sent,
                net_garbage_received: net_recv,
                survives,
                remaining_main_chains: best_stall.preserved_main_chains,
                tactical_score: sc,
                summary,
            }
        } else {
            BranchOutcome {
                action: TacticalAction::Stall,
                label: "Stall / Small Offset".to_string(),
                available: false,
                recommended_placement: None,
                chains_fired: 0,
                nuisance_generated: 0,
                net_garbage_sent: 0,
                net_garbage_received: effective_drop,
                survives: false,
                remaining_main_chains: player_main_chains,
                tactical_score: -500.0,
                summary: "No clean 1 or 2 chain stall available that preserves your main chain.".to_string(),
            }
        }
    };

    // --- Branch 3: Extend +1 / Drop Key Then Counter ---
    let extend_branch = {
        let keys = find_key_opportunities(player_board, &player_triggers, elapsed_secs);
        let mut best_ext: Option<(Placement, u32, u32, f32)> = None;

        for pl in player_board.legal_placements(active) {
            let mut sim = *player_board;
            if sim.apply_placement(active, pl).is_none() {
                continue;
            }
            let res = sim.resolve_chains(false, elapsed_secs, false);
            if res.chains > 0 || sim.is_topped_out() {
                continue;
            }
            let new_triggers = find_triggers(&sim, elapsed_secs);
            let new_c = new_triggers.first().map(|t| t.chains).unwrap_or(0);
            let new_n = new_triggers.first().map(|t| t.nuisance).unwrap_or(0);

            // Check if next1 can actually fire this extended chain!
            let next_can_fire = if let Some(n1) = next1 {
                new_triggers
                    .iter()
                    .take(2)
                    .any(|t| t.color == n1.axis || t.color == n1.child)
            } else {
                true
            };

            if (new_c > player_main_chains || new_n >= player_main_nuisance + 18) && new_c >= 4 {
                let mut sc = 110.0 + (new_c as f32) * 34.0 + (new_n as f32) * 2.2;
                if incoming_garbage > player_main_nuisance && new_n >= incoming_garbage {
                    // Extending bridges an underpowered counter into a FULL winning counter!
                    sc += 140.0;
                }
                if !next_can_fire {
                    sc -= 55.0;
                }
                if best_ext.as_ref().map_or(true, |b| sc > b.3) {
                    best_ext = Some((pl, new_c, new_n, sc));
                }
            }
        }

        if let Some((pl, ext_c, ext_n, sc)) = best_ext {
            let net_sent = ext_n.saturating_sub(incoming_garbage);
            let net_recv = incoming_garbage.saturating_sub(ext_n);
            let key_hint = if !keys.is_empty() {
                "by dropping your suspended key puyo"
            } else {
                "by adding one more chain link"
            };
            let summary = format!(
                "Power jump! Spend 1 turn {} to upgrade from {}-chain ({} nuisance) to {}-chain ({} nuisance), sending {} net back!",
                key_hint, player_main_chains, player_main_nuisance, ext_c, ext_n, net_sent
            );
            BranchOutcome {
                action: TacticalAction::ExtendAndCounter,
                label: "Extend +1 & Counter".to_string(),
                available: true,
                recommended_placement: Some(pl),
                chains_fired: ext_c,
                nuisance_generated: ext_n,
                net_garbage_sent: net_sent,
                net_garbage_received: net_recv,
                survives: true,
                remaining_main_chains: ext_c,
                tactical_score: sc,
                summary,
            }
        } else {
            BranchOutcome {
                action: TacticalAction::ExtendAndCounter,
                label: "Extend +1 & Counter".to_string(),
                available: false,
                recommended_placement: None,
                chains_fired: 0,
                nuisance_generated: 0,
                net_garbage_sent: 0,
                net_garbage_received: effective_drop,
                survives: false,
                remaining_main_chains: player_main_chains,
                tactical_score: -450.0,
                summary: "Active pair does not immediately extend your main chain by +1.".to_string(),
            }
        }
    };

    // --- Branch 4: Fire Main Chain Now (Honsen) ---
    let fire_branch = {
        let mut best_fire: Option<(Placement, u32, u32, Board, f32)> = None;
        for pl in player_board.legal_placements(active) {
            let mut sim = *player_board;
            if sim.apply_placement(active, pl).is_none() {
                continue;
            }
            let res = sim.resolve_chains(false, elapsed_secs, false);
            if res.chains < 2 {
                continue;
            }
            let net_sent = res.nuisance.saturating_sub(incoming_garbage);
            let net_recv = incoming_garbage.saturating_sub(res.nuisance);
            let mut after_g = sim;
            if net_recv > 0 {
                after_g.drop_garbage(net_recv.min(MAX_GARBAGE_PER_DROP), 999);
            }
            let survives = !after_g.is_topped_out();

            let mut sc = if survives { 100.0 } else { -900.0 };
            sc += (net_sent as f32) * 5.2;
            sc -= (net_recv as f32) * 9.0;
            if net_sent >= 18 && opp_rem_chains <= 2 {
                sc += 110.0; // Punishes a spent opponent!
            }
            // Penalize panic-firing a big main chain into a tiny 1-row harass when opponent still holds a big threat!
            if incoming_garbage <= 10 && res.chains >= 3 && opp_rem_chains >= 4 && net_sent < opp_rem_nuisance {
                sc -= 130.0;
            }
            sc += evaluate_board_static(&after_g, CoachGoal::BalancedGtr, elapsed_secs) * 0.15;

            if best_fire.as_ref().map_or(true, |b| sc > b.4) {
                best_fire = Some((pl, res.chains, res.nuisance, after_g, sc));
            }
        }

        if let Some((pl, chains, nuis, after_g, sc)) = best_fire {
            let net_sent = nuis.saturating_sub(incoming_garbage);
            let net_recv = incoming_garbage.saturating_sub(nuis);
            let survives = !after_g.is_topped_out();
            let rem = find_triggers(&after_g, elapsed_secs)
                .first()
                .map(|t| t.chains)
                .unwrap_or(0);
            let summary = if incoming_garbage <= 10 && opp_rem_chains >= 4 && net_sent < opp_rem_nuisance {
                format!(
                    "Overcommit trap! Firing your {}-chain ({} nuisance) clears {} garbage, but opponent still holds a {}-chain ({} nuisance) to counter you back!",
                    chains, nuis, incoming_garbage, opp_rem_chains, opp_rem_nuisance
                )
            } else if net_sent >= 12 {
                format!(
                    "Winning counter! Your {}-chain generates {} nuisance, cancels all {}, and blasts {} net garbage back!",
                    chains, nuis, incoming_garbage, net_sent
                )
            } else if net_recv == 0 {
                format!(
                    "Full offset: your {}-chain ({} nuisance) neutralizes the {} incoming attack.",
                    chains, nuis, incoming_garbage
                )
            } else {
                format!(
                    "Underpowered counter: {}-chain ({} nuisance) still leaves {} garbage hitting your board!",
                    chains, nuis, net_recv
                )
            };

            BranchOutcome {
                action: TacticalAction::FireMain,
                label: "Fire Main Chain Now".to_string(),
                available: true,
                recommended_placement: Some(pl),
                chains_fired: chains,
                nuisance_generated: nuis,
                net_garbage_sent: net_sent,
                net_garbage_received: net_recv,
                survives,
                remaining_main_chains: rem,
                tactical_score: sc,
                summary,
            }
        } else {
            BranchOutcome {
                action: TacticalAction::FireMain,
                label: "Fire Main Chain Now".to_string(),
                available: false,
                recommended_placement: None,
                chains_fired: 0,
                nuisance_generated: 0,
                net_garbage_sent: 0,
                net_garbage_received: effective_drop,
                survives: false,
                remaining_main_chains: player_main_chains,
                tactical_score: -600.0,
                summary: "Active pair cannot trigger your main chain immediately.".to_string(),
            }
        }
    };

    let mut branches = vec![accept_branch, stall_branch, extend_branch, fire_branch];
    let best = branches
        .iter()
        .filter(|b| b.available)
        .max_by(|a, b| a.tactical_score.total_cmp(&b.tactical_score))
        .cloned()
        .unwrap_or_else(|| branches[0].clone());

    // Keep consistent UI order: Accept, Stall, Extend, Fire Main
    let headline = match best.action {
        TacticalAction::Accept => "Best Play: ACCEPT the Garbage (Uke)".to_string(),
        TacticalAction::Stall => "Best Play: STALL with a Small Offset".to_string(),
        TacticalAction::ExtendAndCounter => "Best Play: EXTEND +1 Before Firing".to_string(),
        TacticalAction::FireMain => "Best Play: COUNTER with Main Chain Now!".to_string(),
    };

    let explanation = best.summary.clone();
    // Ensure unused recommend_moves warning doesn't fire if needed elsewhere
    let _ = recommend_moves;

    // Sort a copy or keep fixed order
    branches.sort_by_key(|b| match b.action {
        TacticalAction::Accept => 0,
        TacticalAction::Stall => 1,
        TacticalAction::ExtendAndCounter => 2,
        TacticalAction::FireMain => 3,
    });

    TacticalAnalysis {
        incoming_garbage,
        incoming_rows,
        opponent_remaining_chains: opp_rem_chains,
        player_main_chains,
        player_main_nuisance,
        recommended_action: best.action,
        headline,
        explanation,
        branches,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::{BLUE, GREEN, RED, YELLOW};

    #[test]
    fn test_accept_small_harass_over_panic_firing() {
        // Player has a 4-chain GTR+Zabuton ready on Col 1..3 (Yellow triggers Y->R->B->G)
        let player = Board::from_rows_top_down(&[
            "R.....",
            "YYY...",
            "RBG...",
            "RRBG..",
            "BBGG..",
        ]);
        // Opponent STILL holds a 4-chain threat ready!
        let opponent = Board::from_rows_top_down(&[
            "R.....",
            "YYY...",
            "RBG...",
            "RRBG..",
            "BBGG..",
        ]);
        // Incoming tiny 6 nuisance (1 row), active pair (YELLOW, GREEN) could panic-fire 4-chain immediately!
        let analysis = analyze_counter_vs_accept(
            &player,
            &opponent,
            6,
            Pair::new(YELLOW, GREEN),
            Some(Pair::new(BLUE, RED)),
            0,
        );
        assert_eq!(
            analysis.recommended_action,
            TacticalAction::Accept,
            "Expected coach to recommend ACCEPT against tiny 1-row harass while opponent holds big chain: {:?}",
            analysis
        );
    }
}
