use serde::{Deserialize, Serialize};

use crate::board::{Board, Pair, Placement};
use crate::evaluator::{recommend_moves, CoachGoal};
use crate::patterns::{find_stall_options, find_triggers};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiStyle {
    Beginner,
    Harasser,
    GtrBuilder,
    MidgameTactician,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiMoveDecision {
    pub placement: Placement,
    pub intent: String,
    pub will_fire_chains: u32,
    pub will_send_nuisance: u32,
}

/// Computes an AI sparring move on the opponent board so Senpai gets authentic midgame harasses and counters!
pub fn choose_ai_move(
    ai_board: &Board,
    active: Pair,
    next1: Option<Pair>,
    incoming_garbage: u32,
    style: AiStyle,
    elapsed_secs: u32,
) -> AiMoveDecision {
    let triggers = find_triggers(ai_board, elapsed_secs);
    let max_pot = triggers.first().map(|t| t.chains).unwrap_or(0);
    let col3_h = ai_board.col_height(2);

    // Emergency defense if facing lethal incoming garbage or high board!
    if incoming_garbage >= 12 || col3_h >= 8 {
        let fire_recs = recommend_moves(ai_board, active, next1, None, CoachGoal::FireMain, elapsed_secs);
        if let Some(best) = fire_recs.first() {
            if best.resulting_chains >= 2 {
                let mut sim = *ai_board;
                let _ = sim.apply_placement(active, best.placement);
                let res = sim.resolve_chains(false, elapsed_secs, false);
                return AiMoveDecision {
                    placement: best.placement,
                    intent: format!("Countering with a {}-chain!", res.chains),
                    will_fire_chains: res.chains,
                    will_send_nuisance: res.nuisance,
                };
            }
        }
    }

    // Harasser & MidgameTactician actively look for quick 2-chain harasses when safe!
    if matches!(style, AiStyle::Harasser | AiStyle::MidgameTactician) && ai_board.color_count() >= 10 {
        let stalls = find_stall_options(ai_board, active, elapsed_secs);
        if let Some(st) = stalls.first() {
            let should_poke = match style {
                AiStyle::Harasser => st.stall_chains >= 2 || (st.stall_chains == 1 && st.stall_nuisance >= 4),
                AiStyle::MidgameTactician => st.stall_chains == 2 && st.preserved_main_chains >= 3,
                _ => false,
            };
            if should_poke {
                return AiMoveDecision {
                    placement: st.placement,
                    intent: format!("Midgame poke ({}-chain harass)!", st.stall_chains),
                    will_fire_chains: st.stall_chains,
                    will_send_nuisance: st.stall_nuisance,
                };
            }
        }
    }

    // Main chain firing threshold by personality
    let fire_threshold = match style {
        AiStyle::Beginner => 3,
        AiStyle::Harasser => 4,
        AiStyle::GtrBuilder => 5,
        AiStyle::MidgameTactician => 6,
    };
    if max_pot >= fire_threshold {
        let fire_recs = recommend_moves(ai_board, active, next1, None, CoachGoal::FireMain, elapsed_secs);
        if let Some(best) = fire_recs.first() {
            if best.resulting_chains >= fire_threshold {
                let mut sim = *ai_board;
                let _ = sim.apply_placement(active, best.placement);
                let res = sim.resolve_chains(false, elapsed_secs, false);
                return AiMoveDecision {
                    placement: best.placement,
                    intent: format!("Unleashing {}-chain main!", res.chains),
                    will_fire_chains: res.chains,
                    will_send_nuisance: res.nuisance,
                };
            }
        }
    }

    // Otherwise build cleanly
    let goal = match style {
        AiStyle::Beginner => CoachGoal::PlanAhead,
        AiStyle::Harasser => CoachGoal::PlanAhead,
        AiStyle::GtrBuilder => CoachGoal::BalancedGtr,
        AiStyle::MidgameTactician => CoachGoal::Transition,
    };

    let look_next = match style {
        AiStyle::Beginner => None,
        _ => next1,
    };

    let recs = recommend_moves(ai_board, active, look_next, None, goal, elapsed_secs);
    let fallback_pl = Placement::new(2, 0);
    let picked_pl = match style {
        AiStyle::Beginner if recs.len() > 1 => recs[1].placement,
        _ => recs.first().map(|r| r.placement).unwrap_or(fallback_pl),
    };

    let mut sim = *ai_board;
    let _ = sim.apply_placement(active, picked_pl);
    let res = sim.resolve_chains(false, elapsed_secs, false);

    AiMoveDecision {
        placement: picked_pl,
        intent: if res.chains > 0 {
            format!("Fires {}-chain", res.chains)
        } else {
            "Building chain...".to_string()
        },
        will_fire_chains: res.chains,
        will_send_nuisance: res.nuisance,
    }
}
