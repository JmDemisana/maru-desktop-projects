use serde::{Deserialize, Serialize};

use crate::board::{Board, Pair, Placement, BLUE, GREEN, RED, YELLOW};
use crate::evaluator::CoachGoal;
use crate::patterns::{assess_gtr, diagnose_board, GtrStage};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillTrack {
    pub key: String,
    pub title: String,
    pub subtitle: String,
    pub concept_points: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DrillSpec {
    pub id: String,
    pub skill_key: String,
    pub title: String,
    pub difficulty: u8, // 1..=3
    pub objective: String,
    pub why_it_matters: String,
    pub hint: String,
    pub board_cells: Vec<u8>,
    pub opponent_cells: Vec<u8>,
    pub incoming_garbage: u32,
    pub queue: Vec<Pair>,
    pub moves_required: usize,
    pub goal: CoachGoal,
    pub ideal_moves: Vec<Placement>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DrillCheckResult {
    pub passed: bool,
    pub failed: bool,
    pub message: String,
    pub detail: String,
}

pub fn all_skill_tracks() -> Vec<SkillTrack> {
    vec![
        SkillTrack {
            key: "planning_ahead".to_string(),
            title: "Planning Ahead (Tsumo Reading)".to_string(),
            subtitle: "Read Active + Next 1 + Next 2 as one connected sequence".to_string(),
            concept_points: vec![
                "Never judge a pair in isolation: look at Next 1 and Next 2 to pick where each color belongs.".to_string(),
                "Avoid unnecessary split drops (chigiri) early so you move faster and keep columns clean.".to_string(),
                "Place setup puyos under Column 3 one turn early so your GTR hook drops cleanly on Next.".to_string(),
            ],
        },
        SkillTrack {
            key: "gtr_foundation".to_string(),
            title: "GTR Foundation".to_string(),
            subtitle: "Build the iconic L trigger and split 2+2 hook safely".to_string(),
            concept_points: vec![
                "Hook color sits at (Col 1 Row 1, Col 2 Row 1) plus (Col 2 Row 3, Col 3 Row 2).".to_string(),
                "Trigger color forms an L at (Col 1 Row 2, Col 2 Row 2, Col 1 Row 3) holding the hook apart.".to_string(),
                "Never bury Col 1 with an orphan color or put the hook color directly on top of (Col 2 Row 3).".to_string(),
            ],
        },
        SkillTrack {
            key: "transitions".to_string(),
            title: "Transitions (Orikaeshi & 2nd Floor)".to_string(),
            subtitle: "Turn the corner with a Zabuton cushion without choking Column 3".to_string(),
            concept_points: vec![
                "A Zabuton (cushion) sits across Row 4 over GTR using a fresh 3rd color.".to_string(),
                "Drop the 4th trigger color on Col 1 Row 5 above the cushion so clearing the cushion fires GTR.".to_string(),
                "Never isolate Column 3 (the death column) high above Columns 4 to 6.".to_string(),
            ],
        },
        SkillTrack {
            key: "key_puyos".to_string(),
            title: "Key Puyo Timing".to_string(),
            subtitle: "Know when to leave a link open and when to drop the bridging key".to_string(),
            concept_points: vec![
                "A key puyo stays suspended without popping immediately, bridging two links once the color below clears.".to_string(),
                "Watch for Early Pop Hazards: touching a 3 group in your tail destroys your entire main chain.".to_string(),
                "Leaving a key open lets you safely stack above it until you decide to lock in the extension.".to_string(),
            ],
        },
        SkillTrack {
            key: "stalling".to_string(),
            title: "Stalling & Midgame Pokes".to_string(),
            subtitle: "Fire quick 2 chains and clean digs without touching your main chain".to_string(),
            concept_points: vec![
                "A good stall (1 to 2 chain) buys frames or cancels a small harass while preserving your GTR underneath.".to_string(),
                "Use Columns 5 and 6 or the upper 2nd floor for quick pokes away from your Col 1 trigger.".to_string(),
                "When digging garbage, clear adjacent nuisance cleanly instead of panic burning your main build.".to_string(),
            ],
        },
        SkillTrack {
            key: "counter_vs_accept".to_string(),
            title: "Counter vs Accept Garbage".to_string(),
            subtitle: "Master Puyo Puyo Tetris nuisance math (Sousai vs Uke)".to_string(),
            concept_points: vec![
                "1 row = 6 nuisance, 1 Rock = 30 nuisance. Never burn a 4+ chain against a tiny 1 row poke!".to_string(),
                "Check the opponent board: if they still hold a big chain, accepting 1 row cleanly often wins.".to_string(),
                "If your current counter falls short of incoming garbage, spend 1 turn dropping a key to overpower it.".to_string(),
            ],
        },
    ]
}

fn empty_vec() -> Vec<u8> {
    Board::new().to_vec()
}

pub fn all_curated_drills() -> Vec<DrillSpec> {
    let gtr_3chain = Board::from_rows_top_down(&["RBG...", "RRBG..", "BBGG.."]);
    let gtr_zabuton_no_key = Board::from_rows_top_down(&["YYY...", "RBG...", "RRBG..", "BBGG.."]);
    let gtr_zabuton_ready = Board::from_rows_top_down(&[
        "R.....",
        "YYY...",
        "RBG...",
        "RRBG..",
        "BBGG..",
    ]);
    let gtr_2nd_floor_base = Board::from_rows_top_down(&[
        "R.....",
        "YYY...",
        "RBGB..",
        "RRBG..",
        "BBGG..",
    ]);
    let col3_choked_board = Board::from_rows_top_down(&[
        "..Y...",
        "..G...",
        "..R...",
        "..Y...",
        "RBG...",
        "RRBG..",
        "BBGG..",
    ]);
    let hold_key_board = Board::from_rows_top_down(&[
        "RBGY..",
        "RRBGY.",
        "BBGGYY",
    ]);
    let tail_key_board = Board::from_rows_top_down(&[
        "RBG...",
        "RRBGY.",
        "BBGGYY",
    ]);
    let stall_2chain_board = Board::from_rows_top_down(&[
        ".....Y",
        "RBG.BB",
        "RRBGYB",
        "BBGGYY",
    ]);
    let stall_dig_board = Board::from_rows_top_down(&[
        "RBG.O.",
        "RRBGYY",
        "BBGGOY",
    ]);
    let counter_tall_board = Board::from_rows_top_down(&[
        "R.....",
        "YYY...",
        "RBG...",
        "RRBG..",
        "BBGG..",
        "OOOOOO",
        "OOOOOO",
        "OOOOOO",
        "OOOOOO",
    ]);
    let opponent_spent = Board::from_rows_top_down(&["..G...", ".RG..."]);

    vec![
        // === Track 1: Planning Ahead ===
        DrillSpec {
            id: "plan_aa_ab".to_string(),
            skill_key: "planning_ahead".to_string(),
            title: "AA Opening Into GTR".to_string(),
            difficulty: 1,
            objective: "Read all 3 opening pairs (B/B, R/R, R/B) to build a clean 6/7 GTR foundation with zero early pops.".to_string(),
            why_it_matters: "Stairs tutorials ignore your Next queue. Seeing B/B + R/R + R/B immediately screams flat GTR hook + L trigger on Columns 1 and 2!".to_string(),
            hint: "Place B/B flat on Cols 1 & 2, then R/R flat directly above it, then R/B flat on top (Red on Col 1, Blue on Col 2).".to_string(),
            board_cells: empty_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(BLUE, BLUE), Pair::new(RED, RED), Pair::new(RED, BLUE)],
            moves_required: 3,
            goal: CoachGoal::BalancedGtr,
            ideal_moves: vec![Placement::new(0, 1), Placement::new(0, 1), Placement::new(0, 1)],
        },
        DrillSpec {
            id: "plan_ab_ac".to_string(),
            skill_key: "planning_ahead".to_string(),
            title: "AB AC Zero Chigiri Opening".to_string(),
            difficulty: 1,
            objective: "Place R/B, R/G, and B/G cleanly with zero split drops (chigiri) and at least 3 paired color connections.".to_string(),
            why_it_matters: "Split drops waste precious frames in Puyo Puyo Tetris. Reading Next 1 and Next 2 lets every pair land flat or paired!".to_string(),
            hint: "Lay R/B flat on Cols 2 & 3, then drop R/G vertically on Col 2 (Red bottom), then B/G vertically on Col 3 (Blue bottom).".to_string(),
            board_cells: empty_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(RED, BLUE), Pair::new(RED, GREEN), Pair::new(BLUE, GREEN)],
            moves_required: 3,
            goal: CoachGoal::PlanAhead,
            ideal_moves: vec![Placement::new(1, 1), Placement::new(1, 0), Placement::new(2, 0)],
        },
        DrillSpec {
            id: "plan_next2_hook".to_string(),
            skill_key: "planning_ahead".to_string(),
            title: "Place Today for Next 1's Hook".to_string(),
            difficulty: 2,
            objective: "Use G/Y right now to prepare Column 3's floor so Next 1 (B/B) locks in a complete 7/7 GTR hook!".to_string(),
            why_it_matters: "Weak players dump off-colors randomly in Col 6. Strong players notice B/B coming next and place a floor puyo at Col 3 Row 1 first!".to_string(),
            hint: "Place G/Y flat across Cols 3 & 4 first, then drop B/B flat across Cols 2 & 3 to finish the 2+2 Blue hook!".to_string(),
            board_cells: Board::from_rows_top_down(&["R.....", "RR....", "BB...."]).to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(GREEN, YELLOW), Pair::new(BLUE, BLUE)],
            moves_required: 2,
            goal: CoachGoal::BalancedGtr,
            ideal_moves: vec![Placement::new(2, 1), Placement::new(1, 1)],
        },

        // === Track 2: GTR Foundation ===
        DrillSpec {
            id: "gtr_complete_hook".to_string(),
            skill_key: "gtr_foundation".to_string(),
            title: "Lock the 2+2 GTR Hook".to_string(),
            difficulty: 1,
            objective: "Complete the split 2+2 Blue hook across Columns 2 and 3 without touching the bottom Blues.".to_string(),
            why_it_matters: "GTR works because the 3 Red L-trigger puyos separate your 4 Blues until the exact turn you fire Red.".to_string(),
            hint: "Place B/B horizontally across Cols 2 & 3 so Blue lands at (Col 2 Row 3) and (Col 3 Row 2).".to_string(),
            board_cells: Board::from_rows_top_down(&["R.....", "RR....", "BBG..."]).to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(BLUE, BLUE)],
            moves_required: 1,
            goal: CoachGoal::BalancedGtr,
            ideal_moves: vec![Placement::new(1, 1)],
        },
        DrillSpec {
            id: "gtr_protect_trigger".to_string(),
            skill_key: "gtr_foundation".to_string(),
            title: "Protect Your L Trigger".to_string(),
            difficulty: 2,
            objective: "Place the awkward Y/G pair without burying your Red trigger on Column 1 and keeping your 3 chain live.".to_string(),
            why_it_matters: "Dumping a single random color onto Col 1 Row 4 kills your firing speed and forces awkward digs later.".to_string(),
            hint: "Send Y/G to the right side tail (Cols 5 & 6) so Col 1 stays completely open for Red or a real 2-puyo cushion.".to_string(),
            board_cells: gtr_3chain.to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(YELLOW, GREEN)],
            moves_required: 1,
            goal: CoachGoal::BalancedGtr,
            ideal_moves: vec![Placement::new(4, 1)],
        },
        DrillSpec {
            id: "gtr_avoid_conflict".to_string(),
            skill_key: "gtr_foundation".to_string(),
            title: "Dodge the GTR Color Conflict".to_string(),
            difficulty: 2,
            objective: "Place B/Y without colliding Blue into your Blue GTR hook (Col 2 Row 3) while keeping your 3 chain intact.".to_string(),
            why_it_matters: "Touching your hook color on Row 4 creates a dead lump that blocks your transition or causes premature pops.".to_string(),
            hint: "Keep Blue off Col 2! Place B/Y on Cols 5 & 6 (or put Yellow on Col 1 and Blue away on Col 5/6 if splitting).".to_string(),
            board_cells: gtr_3chain.to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(BLUE, YELLOW)],
            moves_required: 1,
            goal: CoachGoal::BalancedGtr,
            ideal_moves: vec![Placement::new(4, 1)],
        },

        // === Track 3: Transitions ===
        DrillSpec {
            id: "trans_zabuton".to_string(),
            skill_key: "transitions".to_string(),
            title: "Lay the Zabuton Cushion".to_string(),
            difficulty: 1,
            objective: "Lay a Yellow Zabuton cushion across Cols 1 & 2, then drop the 4th Red key on Col 1 Row 5 to build a 4 chain transition!".to_string(),
            why_it_matters: "The Zabuton is how GTR turns the corner cleanly from the 1st floor onto the 2nd floor without burying your trigger.".to_string(),
            hint: "Move 1: Y/Y flat on Cols 1 & 2. Move 2: R/Y flat on Cols 1 & 2 (Red left on Col 1 Row 5, Yellow right on Col 2 Row 5).".to_string(),
            board_cells: gtr_3chain.to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(YELLOW, YELLOW), Pair::new(RED, YELLOW)],
            moves_required: 2,
            goal: CoachGoal::Transition,
            ideal_moves: vec![Placement::new(0, 1), Placement::new(0, 1)],
        },
        DrillSpec {
            id: "trans_second_floor".to_string(),
            skill_key: "transitions".to_string(),
            title: "Link the 2nd Floor Into GTR".to_string(),
            difficulty: 3,
            objective: "Use G/Y and G/G to stack a 2nd floor Green link that drops Yellow onto your cushion, upgrading to a 5 chain!".to_string(),
            why_it_matters: "Once your transition key is set, chaining right-to-left across the 2nd floor is how you scale from 4 chains to 8+ chains.".to_string(),
            hint: "Move 1: G/Y vertically in Col 2 (Green bottom, Yellow top). Move 2: G/G vertically in Col 3 so 3 Greens hold the 4th Yellow suspended!".to_string(),
            board_cells: gtr_2nd_floor_base.to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(GREEN, YELLOW), Pair::new(GREEN, GREEN)],
            moves_required: 2,
            goal: CoachGoal::Transition,
            ideal_moves: vec![Placement::new(1, 0), Placement::new(2, 0)],
        },
        DrillSpec {
            id: "trans_save_col3".to_string(),
            skill_key: "transitions".to_string(),
            title: "Rescue a Choked Column 3".to_string(),
            difficulty: 2,
            objective: "Column 3 is dangerously tall! Place Y/G and R/B onto Columns 4 to 6 without raising Col 3 or losing your 3 chain.".to_string(),
            why_it_matters: "Column 3 is the death column. Keeping a U shape (outer sides higher, Col 3 open) keeps you alive against midgame garbage.".to_string(),
            hint: "Keep both pairs completely off Col 3! Flatten Cols 4, 5, and 6 so your board stabilizes cleanly.".to_string(),
            board_cells: col3_choked_board.to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(YELLOW, GREEN), Pair::new(RED, BLUE)],
            moves_required: 2,
            goal: CoachGoal::Transition,
            ideal_moves: vec![Placement::new(4, 1), Placement::new(3, 1)],
        },

        // === Track 4: Key Puyos ===
        DrillSpec {
            id: "key_bridge_chain".to_string(),
            skill_key: "key_puyos".to_string(),
            title: "Drop the Transition Key Puyo".to_string(),
            difficulty: 1,
            objective: "Right now Yellow only fires a 1 chain. Drop the missing suspended Red key puyo to unlock the full 4 chain!".to_string(),
            why_it_matters: "Recognizing missing keys lets you spot when 1 single puyo turns a dead 1 chain into a lethal 4+ chain.".to_string(),
            hint: "Place R/G flat on Cols 1 & 2 (Red on Col 1 Row 5 above Yellow). It stays suspended until Yellow clears!".to_string(),
            board_cells: gtr_zabuton_no_key.to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(RED, GREEN)],
            moves_required: 1,
            goal: CoachGoal::KeyPuyo,
            ideal_moves: vec![Placement::new(0, 1)],
        },
        DrillSpec {
            id: "key_hold_dont_pop".to_string(),
            skill_key: "key_puyos".to_string(),
            title: "Hold the Key — Do Not Pop Early!".to_string(),
            difficulty: 2,
            objective: "Avoid the Yellow early pop hazard on Columns 5 & 6! Place Y/B without popping early and keep your 4 chain alive.".to_string(),
            why_it_matters: "Touching a 3 group in your tail with a stray color pops a weak 1 chain and completely deletes your chain ending.".to_string(),
            hint: "Do NOT drop Yellow on Col 5 or 6! Put Y/B vertically on Col 4 (Yellow bottom onto Row 4, Blue top) or flat across Cols 3 & 4.".to_string(),
            board_cells: hold_key_board.to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(YELLOW, BLUE)],
            moves_required: 1,
            goal: CoachGoal::KeyPuyo,
            ideal_moves: vec![Placement::new(3, 0)],
        },
        DrillSpec {
            id: "key_tail_extension".to_string(),
            skill_key: "key_puyos".to_string(),
            title: "Insert a Suspended Tail Key".to_string(),
            difficulty: 2,
            objective: "Your GTR is a 3 chain right now. Place a suspended Yellow key on Column 4 above Green to extend it to a 4 chain!".to_string(),
            why_it_matters: "Tail keys sit quietly on top of earlier chain colors, waiting to fall into your right-side 3-group for free chain length.".to_string(),
            hint: "Drop Y/B vertically on Col 4 (Yellow bottom at Col 4 Row 3 right above Green, Blue on top).".to_string(),
            board_cells: tail_key_board.to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(YELLOW, BLUE)],
            moves_required: 1,
            goal: CoachGoal::KeyPuyo,
            ideal_moves: vec![Placement::new(3, 0)],
        },

        // === Track 5: Stalling & Midgame Pokes ===
        DrillSpec {
            id: "stall_2chain_top".to_string(),
            skill_key: "stalling".to_string(),
            title: "Quick 2 Chain Stall on the Side".to_string(),
            difficulty: 1,
            objective: "Fire a fast 2 chain stall on Columns 5 & 6 while keeping your 3 chain GTR completely untouched on the left!".to_string(),
            why_it_matters: "Stalling with a fast 2 chain disrupts the opponent's timing and buys you frames without spending your real main chain.".to_string(),
            hint: "Drop B/G vertically in Col 5 (Blue bottom at Col 5 Row 4) to trigger Blue -> Yellow on the right!".to_string(),
            board_cells: stall_2chain_board.to_vec(),
            opponent_cells: gtr_3chain.to_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(BLUE, GREEN)],
            moves_required: 1,
            goal: CoachGoal::StallHarass,
            ideal_moves: vec![Placement::new(4, 0)],
        },
        DrillSpec {
            id: "stall_buy_frames".to_string(),
            skill_key: "stalling".to_string(),
            title: "Cancel a Harass Without Burning GTR".to_string(),
            difficulty: 2,
            objective: "5 incoming garbage is heading your way! Cancel it with your right-side 2 chain stall and keep your GTR intact.".to_string(),
            why_it_matters: "Offsetting small attacks with side pokes lets you hold onto your main chain until the opponent runs out of counterplay.".to_string(),
            hint: "Drop B/G vertically in Col 5 (Blue bottom) to fire a 2 chain (5 nuisance) that cancels the threat cleanly.".to_string(),
            board_cells: stall_2chain_board.to_vec(),
            opponent_cells: gtr_zabuton_ready.to_vec(),
            incoming_garbage: 5,
            queue: vec![Pair::new(BLUE, GREEN)],
            moves_required: 1,
            goal: CoachGoal::StallHarass,
            ideal_moves: vec![Placement::new(4, 0)],
        },
        DrillSpec {
            id: "stall_clean_dig".to_string(),
            skill_key: "stalling".to_string(),
            title: "Tempo Dig Without Touching GTR".to_string(),
            difficulty: 2,
            objective: "Clear at least 2 nuisance puyos on the right side cleanly while keeping your left-side 3 chain GTR completely safe!".to_string(),
            why_it_matters: "After accepting a small harass, surgical single-color digs reclaim board height without wasting your main trigger.".to_string(),
            hint: "Drop Y/B vertically in Col 6 (Yellow bottom onto the 3 Yellows) to scrub both adjacent garbage puyos!".to_string(),
            board_cells: stall_dig_board.to_vec(),
            opponent_cells: empty_vec(),
            incoming_garbage: 0,
            queue: vec![Pair::new(YELLOW, BLUE)],
            moves_required: 1,
            goal: CoachGoal::StallHarass,
            ideal_moves: vec![Placement::new(5, 0)],
        },

        // === Track 6: Counter vs Accept Garbage ===
        DrillSpec {
            id: "cva_accept_harass".to_string(),
            skill_key: "counter_vs_accept".to_string(),
            title: "Accept the 1 Row Harass! (Uke)".to_string(),
            difficulty: 1,
            objective: "6 garbage (1 row) is incoming, and your opponent STILL holds a 4 chain! Do NOT panic fire: accept it cleanly on the right.".to_string(),
            why_it_matters: "Beginner panic-firing wastes a 4 chain against 1 row, handing the opponent a free win when they counter your empty board!".to_string(),
            hint: "Keep Y/G away from your Yellow cushion trigger! Drop Y/G cleanly on Cols 5 & 6 and eat the 1 row safely.".to_string(),
            board_cells: gtr_zabuton_ready.to_vec(),
            opponent_cells: gtr_zabuton_ready.to_vec(),
            incoming_garbage: 6,
            queue: vec![Pair::new(YELLOW, GREEN)],
            moves_required: 1,
            goal: CoachGoal::BalancedGtr,
            ideal_moves: vec![Placement::new(4, 1)],
        },
        DrillSpec {
            id: "cva_counter_midgame".to_string(),
            skill_key: "counter_vs_accept".to_string(),
            title: "Counter a Lethal 4 Row Attack!".to_string(),
            difficulty: 2,
            objective: "24 garbage (4 rows) is dropping and your board is high while the opponent is empty! Fire your 4 chain counter NOW!".to_string(),
            why_it_matters: "Accepting 4 rows at height 8 tops out Column 3 instantly. When the opponent is spent, firing a 32-nuisance counter wins on the spot!".to_string(),
            hint: "Drop Y/G vertically in Col 3 (Yellow bottom onto your Zabuton cushion) to unleash a 4 chain (32 nuisance)!".to_string(),
            board_cells: counter_tall_board.to_vec(),
            opponent_cells: opponent_spent.to_vec(),
            incoming_garbage: 24,
            queue: vec![Pair::new(YELLOW, GREEN)],
            moves_required: 1,
            goal: CoachGoal::FireMain,
            ideal_moves: vec![Placement::new(2, 0)],
        },
        DrillSpec {
            id: "cva_extend_then_fire".to_string(),
            skill_key: "counter_vs_accept".to_string(),
            title: "Extend +1 Before Countering a Rock!".to_string(),
            difficulty: 3,
            objective: "A 30-nuisance Rock arrives in 2 turns! Turn 1: drop the Red transition key (do NOT fire yet). Turn 2: fire Yellow for 32+ nuisance!".to_string(),
            why_it_matters: "When you have 1 grace turn before garbage drops, spending that turn on a key puyo turns a losing offset into a winning counter!".to_string(),
            hint: "Move 1: R/G flat on Cols 1 & 2 (Red at Col 1 Row 5!). Move 2: Y/B vertically on Col 3 (Yellow bottom) to fire the 4 chain (32 nuisance)!".to_string(),
            board_cells: gtr_zabuton_no_key.to_vec(),
            opponent_cells: opponent_spent.to_vec(),
            incoming_garbage: 30,
            queue: vec![Pair::new(RED, GREEN), Pair::new(YELLOW, BLUE)],
            moves_required: 2,
            goal: CoachGoal::KeyPuyo,
            ideal_moves: vec![Placement::new(0, 1), Placement::new(2, 0)],
        },
    ]
}

/// Evaluates whether the player's resulting board & cumulative stats pass a curated drill!
/// Uses true structural Puyo rules so ANY strategically sound placement passes.
pub fn check_drill_outcome(
    drill_id: &str,
    board_after: &Board,
    moves_played: usize,
    total_chains_fired: u32,
    max_single_chain: u32,
    total_nuisance_fired: u32,
    total_garbage_cleared: u32,
    total_chigiri: usize,
) -> DrillCheckResult {
    let diag = diagnose_board(board_after, 0);
    let gtr = assess_gtr(board_after);
    let pot_chains = diag.best_trigger.as_ref().map(|t| t.chains).unwrap_or(0);

    if board_after.is_topped_out() {
        return DrillCheckResult {
            passed: false,
            failed: true,
            message: "Topped out on Column 3!".to_string(),
            detail: "Keep Column 3 Row 12 open and try again.".to_string(),
        };
    }

    match drill_id {
        "plan_aa_ab" => {
            if moves_played < 3 {
                return pending_msg("Keep going! Finish placing all 3 opening pairs.");
            }
            if gtr.core_matches >= 5 && !gtr.trigger_buried && !gtr.color_conflict && total_chains_fired == 0 {
                pass_msg("Clean GTR opening!", "You read all 3 pairs together and seeded both the Blue hook and Red L trigger cleanly.")
            } else {
                fail_msg("Not quite a clean GTR seed yet.", "Aim for B/B flat on Cols 1-2, R/R on top, then R/B with Red on Col 1 and Blue on Col 2.")
            }
        }
        "plan_ab_ac" => {
            if moves_played < 3 {
                return pending_msg("Place the remaining opening pairs with zero split drops.");
            }
            // Count adjacent same-color pairs
            let mut adj = 0u32;
            for y in 0..6 {
                for x in 0..6 {
                    let c = board_after.get(x, y);
                    if (1..=4).contains(&c) {
                        if x + 1 < 6 && board_after.get(x + 1, y) == c {
                            adj += 1;
                        }
                        if y + 1 < 6 && board_after.get(x, y + 1) == c {
                            adj += 1;
                        }
                    }
                }
            }
            if total_chigiri == 0 && adj >= 3 && total_chains_fired == 0 {
                pass_msg("Zero Chigiri perfection!", "Every pair landed cleanly with strong color pairs and zero wasted drop frames.")
            } else {
                fail_msg("Watch out for split drops or scattered colors.", "Keep total chigiri at 0 and group matching colors together using Next 1 & Next 2.")
            }
        }
        "plan_next2_hook" => {
            if moves_played < 2 {
                return pending_msg("Nice setup! Now drop B/B to lock the 2+2 hook.");
            }
            if gtr.core_matches == 7 && gtr.trigger_accessible && total_chains_fired == 0 {
                pass_msg("Great lookahead!", "Setting the Col 3 floor one turn early let Next 1 drop straight into a 7/7 GTR hook.")
            } else {
                fail_msg("GTR hook isn't complete yet.", "Drop G/Y onto Cols 3 & 4 first so Col 3 Row 2 is ready for B/B!")
            }
        }
        "gtr_complete_hook" => {
            if gtr.core_matches == 7 && gtr.stage == GtrStage::GtrComplete && total_chains_fired == 0 {
                pass_msg("7/7 GTR Hook locked!", "Your 4 Blues stay safely split by the Red L trigger until firing time.")
            } else {
                fail_msg("Hook missed the 2+2 geometry.", "Place B/B horizontally across Cols 2 & 3 so Blue sits at (Col 2 Row 3) and (Col 3 Row 2).")
            }
        }
        "gtr_protect_trigger" => {
            if !gtr.trigger_buried && pot_chains >= 3 && total_chains_fired == 0 {
                pass_msg("Trigger protected!", "Col 1 stayed clean and your 3 chain GTR is still completely live.")
            } else {
                fail_msg("Your GTR trigger got buried or disrupted!", "Keep orphan colors off Col 1 so your Red trigger stays open.")
            }
        }
        "gtr_avoid_conflict" => {
            if !gtr.color_conflict && !gtr.trigger_buried && pot_chains >= 3 && total_chains_fired == 0 {
                pass_msg("Zero color conflicts!", "You kept Blue away from the Blue GTR hook and preserved your full 3 chain.")
            } else {
                fail_msg("Blue collided with your GTR hook!", "Never stack your hook color right onto Col 2 Row 4 or Col 3 Row 3.")
            }
        }
        "trans_zabuton" => {
            if moves_played < 2 {
                return pending_msg("Cushion down! Now drop the 4th Red key on Col 1 Row 5.");
            }
            if gtr.transition_key_placed && pot_chains >= 4 && total_chains_fired == 0 {
                pass_msg("Textbook Zabuton transition!", "Clearing your Yellow cushion now drops the 4th Red straight onto GTR for a 4 chain!")
            } else {
                fail_msg("Transition link isn't connected yet.", "Put Y/Y on Cols 1-2 Row 4, then R on Col 1 Row 5 and Y on Col 2 Row 5.")
            }
        }
        "trans_second_floor" => {
            if moves_played < 2 {
                return pending_msg("One more pair: stack the Green 2nd floor link!");
            }
            if pot_chains >= 5 && !gtr.col3_choked && total_chains_fired == 0 {
                pass_msg("5 Chain 2nd Floor Transition!", "You turned the corner cleanly onto the 2nd floor without choking Column 3.")
            } else {
                fail_msg("2nd floor didn't reach a clean 5 chain.", "Put G bottom / Y top in Col 2, then G/G vertically in Col 3 so Green drops Yellow onto your cushion!")
            }
        }
        "trans_save_col3" => {
            if moves_played < 2 {
                return pending_msg("Good start! Place the second pair away from Col 3 too.");
            }
            if diag.heights[2] <= 7 && pot_chains >= 3 && total_chains_fired == 0 {
                pass_msg("Column 3 stabilized!", "You flattened the right side cleanly instead of piling onto the death column.")
            } else {
                fail_msg("Column 3 grew too tall or your chain broke!", "Keep both pairs on Columns 4 to 6 and protect your left GTR.")
            }
        }
        "key_bridge_chain" => {
            if total_chains_fired == 0 && pot_chains >= 4 {
                pass_msg("Key Puyo bridged!", "That single suspended Red turned a 1 chain into a full 4 chain without popping early.")
            } else {
                fail_msg("Chain isn't bridged to 4 yet.", "Place Red onto Col 1 Row 5 above Yellow so it falls onto your Red L trigger when Yellow clears!")
            }
        }
        "key_hold_dont_pop" => {
            if total_chains_fired == 0 && pot_chains >= 4 && !gtr.trigger_buried {
                pass_msg("Disciplined hold!", "You dodged the early pop hazard on Cols 5-6 and kept the entire 4 chain intact.")
            } else {
                fail_msg("Watch out! You either popped Yellow early or buried Col 1.", "Keep Yellow off Cols 5-6 (try Col 4 vertically with Yellow bottom)!")
            }
        }
        "key_tail_extension" => {
            if total_chains_fired == 0 && pot_chains >= 4 {
                pass_msg("Clean tail key!", "Dropping Yellow onto Col 4 Row 3 stays suspended above Green and upgrades your GTR to a 4 chain!")
            } else {
                fail_msg("Tail didn't extend to 4 chains yet.", "Place Yellow directly on top of Green in Column 4 without touching the 3 Yellows on Cols 5-6.")
            }
        }
        "stall_2chain_top" => {
            if max_single_chain == 2 && pot_chains >= 3 {
                pass_msg("Crisp 2 Chain Stall!", "You fired a fast 2 chain off Columns 5-6 while keeping your 3 chain GTR untouched!")
            } else {
                fail_msg("Either missed the 2 chain or broke your GTR.", "Drop Blue on Col 5 Row 4 to pop Blue -> Yellow on the right without touching Cols 1-4.")
            }
        }
        "stall_buy_frames" => {
            if max_single_chain == 2 && total_nuisance_fired >= 5 && pot_chains >= 3 {
                pass_msg("Harass canceled cleanly!", "Your side 2 chain generated 5 nuisance to erase the attack while saving your GTR!")
            } else {
                fail_msg("Need to cancel the 5 incoming nuisance cleanly.", "Fire the right-side Blue -> Yellow 2 chain (Col 5) without touching your left GTR.")
            }
        }
        "stall_clean_dig" => {
            if total_garbage_cleared >= 2 && pot_chains >= 3 {
                pass_msg("Surgical tempo dig!", "You cleared the garbage on the right side cleanly while keeping your GTR ready to fire.")
            } else {
                fail_msg("Didn't clear the right-side garbage cleanly.", "Drop Yellow onto Col 6 Row 3 to pop Yellow and scrub both adjacent nuisance puyos!")
            }
        }
        "cva_accept_harass" => {
            let mut after_g = *board_after;
            after_g.drop_garbage(6, 1337);
            if total_chains_fired == 0 && !after_g.is_topped_out() {
                pass_msg("Smart Uke (Accept)!", "Eating 1 row keeps your 4 chain threat alive instead of panic firing into an opponent who still holds a 4 chain!")
            } else {
                fail_msg("Don't panic fire against a 1 row harass!", "Place Y/G safely on Columns 5-6 so you don't trigger Yellow early.")
            }
        }
        "cva_counter_midgame" => {
            if max_single_chain >= 4 && total_nuisance_fired >= 24 {
                pass_msg("Winning Counter (Sousai)!", "Your 4 chain generated 32 nuisance, erasing all 24 incoming garbage and sending 8 back onto an empty board!")
            } else {
                fail_msg("Accepting 4 rows here tops out!", "Unleash your 4 chain immediately by dropping Yellow onto Col 3!")
            }
        }
        "cva_extend_then_fire" => {
            if moves_played == 1 {
                if total_chains_fired == 0 && pot_chains >= 4 {
                    return pending_msg("Key dropped! Your 4 chain (32 nuisance) is now armed — fire Yellow next turn!");
                } else {
                    return fail_msg("Wait! Drop the Red key on Turn 1 first before firing!", "Place Red on Col 1 Row 5 without popping, then fire Yellow on Turn 2.");
                }
            }
            if max_single_chain >= 4 && total_nuisance_fired >= 30 {
                pass_msg("Masterclass +1 Extension Counter!", "Spending Turn 1 on the Red key upgraded your counter to 32 nuisance, crushing the 30-nuisance Rock!")
            } else {
                fail_msg("Counter fell short of the 30-nuisance Rock.", "Turn 1: Red on Col 1 Row 5. Turn 2: Yellow on Col 3 to unleash the full 4 chain!")
            }
        }
        _ => pass_msg("Drill complete!", "Nice placement!"),
    }
}

fn pending_msg(msg: &str) -> DrillCheckResult {
    DrillCheckResult {
        passed: false,
        failed: false,
        message: msg.to_string(),
        detail: String::new(),
    }
}

fn pass_msg(msg: &str, detail: &str) -> DrillCheckResult {
    DrillCheckResult {
        passed: true,
        failed: false,
        message: msg.to_string(),
        detail: detail.to_string(),
    }
}

fn fail_msg(msg: &str, detail: &str) -> DrillCheckResult {
    DrillCheckResult {
        passed: false,
        failed: true,
        message: msg.to_string(),
        detail: detail.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_all_18_drills_start_clean_and_ideal_solutions_pass() {
        let drills = all_curated_drills();
        assert_eq!(drills.len(), 18, "Expected 18 curated drills across 6 skills");

        for drill in &drills {
            // 1. Verify initial board has zero unintended immediate pops and is not topped out
            let mut init = Board::from_vec(&drill.board_cells);
            assert!(
                !init.is_topped_out(),
                "Drill {} starts topped out!",
                drill.id
            );
            let pre_res = init.resolve_chains(false, 0, false);
            assert_eq!(
                pre_res.chains, 0,
                "Drill {} has unintended auto-pop on initial board!",
                drill.id
            );

            // 2. Replay the drill's ideal solution and assert the structural validator passes!
            assert_eq!(
                drill.ideal_moves.len(),
                drill.moves_required,
                "Drill {} ideal_moves length mismatch",
                drill.id
            );

            let mut sim = Board::from_vec(&drill.board_cells);
            let mut total_chains = 0u32;
            let mut max_chain = 0u32;
            let mut total_nuis = 0u32;
            let mut total_garb = 0u32;
            let mut total_chigiri = 0usize;

            for (idx, &pl) in drill.ideal_moves.iter().enumerate() {
                let pair = drill.queue[idx];
                let (chigiri, _, _) = sim
                    .apply_placement(pair, pl)
                    .unwrap_or_else(|| panic!("Drill {} move {} illegal: {:?}", drill.id, idx, pl));
                total_chigiri += chigiri;
                let res = sim.resolve_chains(false, 0, false);
                total_chains += res.chains;
                max_chain = max_chain.max(res.chains);
                total_nuis += res.nuisance;
                total_garb += res.total_cleared_garbage;

                let chk = check_drill_outcome(
                    &drill.id,
                    &sim,
                    idx + 1,
                    total_chains,
                    max_chain,
                    total_nuis,
                    total_garb,
                    total_chigiri,
                );
                if idx + 1 < drill.moves_required {
                    assert!(
                        !chk.failed,
                        "Drill {} failed prematurely on move {}: {:?}",
                        drill.id,
                        idx + 1,
                        chk
                    );
                } else {
                    assert!(
                        chk.passed,
                        "Drill {} ideal solution did NOT pass validator! Result: {:?}",
                        drill.id,
                        chk
                    );
                }
            }
        }
    }
}
