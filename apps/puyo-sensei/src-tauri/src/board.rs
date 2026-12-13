use serde::{Deserialize, Serialize};

pub const COLS: usize = 6;
pub const VISIBLE_ROWS: usize = 12;
pub const GHOST_ROW: usize = 12; // 13th row (0-indexed)
pub const ROWS: usize = 14; // 0..11 visible, 12 ghost, 13 hidden vanishing row
pub const BOARD_LEN: usize = COLS * ROWS;

pub const EMPTY: u8 = 0;
pub const RED: u8 = 1;
pub const GREEN: u8 = 2;
pub const BLUE: u8 = 3;
pub const YELLOW: u8 = 4;
pub const GARBAGE: u8 = 5;

pub const DEATH_COL: usize = 2; // Column 3 (1-indexed)
pub const DEATH_ROW: usize = 11; // Row 12 (1-indexed)

/// Standard Puyo Puyo Tetris / Tsu chain power table (1-indexed, index 0 unused).
pub const CHAIN_POWER: [u32; 20] = [
    0, 0, 8, 16, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 480, 512,
];

/// Color bonus by distinct popped colors in one chain step.
pub const COLOR_BONUS: [u32; 6] = [0, 0, 3, 6, 12, 24];

/// All Clear bonus points in Puyo Puyo Tetris (= 30 nuisance at target 70).
pub const ALL_CLEAR_BONUS: u32 = 2100;

/// Maximum nuisance puyos that drop in a single turn (1 Rock = 30).
pub const MAX_GARBAGE_PER_DROP: u32 = 30;

#[inline]
pub fn group_bonus(group_size: usize) -> u32 {
    match group_size {
        0..=4 => 0,
        5 => 2,
        6 => 3,
        7 => 4,
        8 => 5,
        9 => 6,
        10 => 7,
        _ => 10,
    }
}

/// Puyo Puyo Tetris target points per nuisance puyo, including 96s Margin Time scaling.
pub fn target_points(elapsed_secs: u32) -> u32 {
    if elapsed_secs < 96 {
        return 70;
    }
    let stage = (elapsed_secs - 96) / 16;
    const TABLE: [u32; 10] = [52, 34, 26, 17, 13, 8, 4, 2, 1, 1];
    TABLE[(stage as usize).min(TABLE.len() - 1)]
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Pair {
    pub axis: u8,
    pub child: u8,
}

impl Pair {
    pub const fn new(axis: u8, child: u8) -> Self {
        Self { axis, child }
    }

    pub const fn is_mono(self) -> bool {
        self.axis == self.child
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Placement {
    /// Column of the axis (pivot) puyo: 0..6.
    pub col: usize,
    /// Rotation: 0 = child Up, 1 = child Right, 2 = child Down, 3 = child Left.
    pub rot: u8,
}

impl Placement {
    pub const fn new(col: usize, rot: u8) -> Self {
        Self { col, rot }
    }

    /// Returns (axis_col, child_col, axis_drops_first).
    pub fn columns(self) -> Option<(usize, usize, bool)> {
        match self.rot {
            0 => (self.col < COLS).then_some((self.col, self.col, true)),
            1 => (self.col + 1 < COLS).then_some((self.col, self.col + 1, true)),
            2 => (self.col < COLS).then_some((self.col, self.col, false)),
            3 => (self.col > 0 && self.col < COLS).then_some((self.col, self.col - 1, true)),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChainStep {
    pub step: u32,
    pub cleared_cells: Vec<(usize, usize, u8)>,
    pub cleared_garbage: Vec<(usize, usize)>,
    pub colors: u32,
    pub chain_power: u32,
    pub group_bonus: u32,
    pub color_bonus: u32,
    pub step_score: u32,
    pub board_after: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChainResult {
    pub chains: u32,
    pub total_score: u32,
    pub total_cleared_color: u32,
    pub total_cleared_garbage: u32,
    pub nuisance: u32,
    pub all_clear: bool,
    pub steps: Vec<ChainStep>,
}

impl ChainResult {
    pub fn empty() -> Self {
        Self {
            chains: 0,
            total_score: 0,
            total_cleared_color: 0,
            total_cleared_garbage: 0,
            nuisance: 0,
            all_clear: false,
            steps: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Board {
    /// Stored column-major or row-major? Row-major `cells[y * COLS + x]` with `y = 0` at bottom.
    pub cells: [u8; BOARD_LEN],
}

impl Default for Board {
    fn default() -> Self {
        Self::new()
    }
}

impl Board {
    pub const fn new() -> Self {
        Self {
            cells: [EMPTY; BOARD_LEN],
        }
    }

    pub fn from_vec(v: &[u8]) -> Self {
        let mut b = Self::new();
        let n = v.len().min(BOARD_LEN);
        b.cells[..n].copy_from_slice(&v[..n]);
        b
    }

    pub fn to_vec(&self) -> Vec<u8> {
        self.cells.to_vec()
    }

    /// Build a board from top-to-bottom ASCII rows (6 chars each: `.` empty, `R` red, `G` green, `B` blue, `Y` yellow, `O` garbage).
    pub fn from_rows_top_down(rows: &[&str]) -> Self {
        let mut b = Self::new();
        let total = rows.len();
        for (i, line) in rows.iter().enumerate() {
            let y = total - 1 - i;
            if y >= ROWS {
                continue;
            }
            for (x, ch) in line.chars().take(COLS).enumerate() {
                let val = match ch {
                    'R' | 'r' | '1' => RED,
                    'G' | 'g' | '2' => GREEN,
                    'B' | 'b' | '3' => BLUE,
                    'Y' | 'y' | '4' => YELLOW,
                    'O' | 'o' | 'X' | '5' => GARBAGE,
                    _ => EMPTY,
                };
                b.set(x, y, val);
            }
        }
        b.apply_gravity();
        b
    }

    #[inline]
    pub fn get(&self, x: usize, y: usize) -> u8 {
        if x < COLS && y < ROWS {
            self.cells[y * COLS + x]
        } else {
            EMPTY
        }
    }

    #[inline]
    pub fn set(&mut self, x: usize, y: usize, val: u8) {
        if x < COLS && y < ROWS {
            self.cells[y * COLS + x] = val;
        }
    }

    #[inline]
    pub fn col_height(&self, x: usize) -> usize {
        if x >= COLS {
            return 0;
        }
        for y in (0..ROWS).rev() {
            if self.cells[y * COLS + x] != EMPTY {
                return y + 1;
            }
        }
        0
    }

    pub fn heights(&self) -> [usize; COLS] {
        let mut h = [0usize; COLS];
        for x in 0..COLS {
            h[x] = self.col_height(x);
        }
        h
    }

    pub fn total_puyos(&self) -> usize {
        self.cells.iter().filter(|&&c| c != EMPTY).count()
    }

    pub fn color_count(&self) -> usize {
        self.cells
            .iter()
            .filter(|&&c| (RED..=YELLOW).contains(&c))
            .count()
    }

    pub fn garbage_count(&self) -> usize {
        self.cells.iter().filter(|&&c| c == GARBAGE).count()
    }

    pub fn is_empty_visible(&self) -> bool {
        for y in 0..=GHOST_ROW {
            for x in 0..COLS {
                if self.get(x, y) != EMPTY {
                    return false;
                }
            }
        }
        true
    }

    pub fn is_topped_out(&self) -> bool {
        self.get(DEATH_COL, DEATH_ROW) != EMPTY
    }

    /// Compact each column downward and vanish anything pushed into row 13 (14th row).
    pub fn apply_gravity(&mut self) {
        for x in 0..COLS {
            let mut write_y = 0usize;
            for read_y in 0..ROWS {
                let c = self.cells[read_y * COLS + x];
                if c != EMPTY {
                    self.cells[read_y * COLS + x] = EMPTY;
                    if write_y <= GHOST_ROW {
                        self.cells[write_y * COLS + x] = c;
                        write_y += 1;
                    }
                }
            }
        }
    }

    /// Drops a single puyo onto column `x`. Returns landing `y` if within ghost row (0..=12).
    pub fn drop_single(&mut self, x: usize, color: u8) -> Option<usize> {
        if x >= COLS || color == EMPTY {
            return None;
        }
        let h = self.col_height(x);
        if h > GHOST_ROW {
            // 14th row vanishes per PPT rules
            return None;
        }
        self.set(x, h, color);
        Some(h)
    }

    /// Checks whether a column is reachable from spawn column 2 (no intermediate column completely plugged through ghost row).
    pub fn is_col_reachable(&self, target_col: usize) -> bool {
        if target_col == DEATH_COL {
            return true;
        }
        if target_col < DEATH_COL {
            for c in (target_col + 1)..DEATH_COL {
                if self.col_height(c) >= VISIBLE_ROWS + 1 {
                    return false;
                }
            }
        } else {
            for c in (DEATH_COL + 1)..target_col {
                if self.col_height(c) >= VISIBLE_ROWS + 1 {
                    return false;
                }
            }
        }
        true
    }

    /// Drop a pair at `placement`. Returns `Some((chigiri_diff, (ax, ay), (cx, cy)))` if legal.
    pub fn apply_placement(
        &mut self,
        pair: Pair,
        placement: Placement,
    ) -> Option<(usize, (usize, usize), (usize, usize))> {
        let (ax, cx, axis_first) = placement.columns()?;
        if !self.is_col_reachable(ax) || !self.is_col_reachable(cx) {
            return None;
        }

        let ha = self.col_height(ax);
        let hc = self.col_height(cx);
        let chigiri_diff = if ax != cx { ha.abs_diff(hc) } else { 0 };

        let (ay, cy) = if axis_first {
            let ay = self.drop_single(ax, pair.axis).unwrap_or(GHOST_ROW + 1);
            let cy = self.drop_single(cx, pair.child).unwrap_or(GHOST_ROW + 1);
            (ay, cy)
        } else {
            let cy = self.drop_single(cx, pair.child).unwrap_or(GHOST_ROW + 1);
            let ay = self.drop_single(ax, pair.axis).unwrap_or(GHOST_ROW + 1);
            (ay, cy)
        };

        // At least one puyo must land inside playable/ghost range
        if ay > GHOST_ROW && cy > GHOST_ROW {
            return None;
        }
        Some((chigiri_diff, (ax, ay.min(GHOST_ROW)), (cx, cy.min(GHOST_ROW))))
    }

    /// Enumerate all canonical legal placements for `pair`.
    pub fn legal_placements(&self, pair: Pair) -> Vec<Placement> {
        let mut list = Vec::with_capacity(22);
        for col in 0..COLS {
            if self.is_col_reachable(col) && self.col_height(col) <= GHOST_ROW {
                list.push(Placement::new(col, 0));
                if !pair.is_mono() {
                    list.push(Placement::new(col, 2));
                }
            }
        }
        for col in 0..(COLS - 1) {
            if self.is_col_reachable(col)
                && self.is_col_reachable(col + 1)
                && (self.col_height(col) <= GHOST_ROW || self.col_height(col + 1) <= GHOST_ROW)
            {
                list.push(Placement::new(col, 1));
                if !pair.is_mono() {
                    list.push(Placement::new(col + 1, 3));
                }
            }
        }
        list
    }

    /// Resolve all chains on the board with exact PPT Tsu rules.
    /// If `record_steps` is false, skips cloning per-step boards for ultra-fast lookahead search!
    pub fn resolve_chains(
        &mut self,
        record_steps: bool,
        elapsed_secs: u32,
        all_clear_pending: bool,
    ) -> ChainResult {
        self.apply_gravity();

        let mut chains = 0u32;
        let mut total_score = 0u32;
        let mut total_cleared_color = 0u32;
        let mut total_cleared_garbage = 0u32;
        let mut steps = Vec::new();

        let mut visited = [false; COLS * VISIBLE_ROWS];
        let mut stack = [(0usize, 0usize); COLS * VISIBLE_ROWS];
        let mut group = [(0usize, 0usize); COLS * VISIBLE_ROWS];
        let mut to_clear = [false; BOARD_LEN];

        loop {
            visited.fill(false);
            to_clear.fill(false);

            let mut cleared_color_count = 0usize;
            let mut group_bonus_sum = 0u32;
            let mut color_mask = 0u8;
            let mut step_cleared_cells = if record_steps { Vec::new() } else { Vec::new() };

            // Only rows 0..VISIBLE_ROWS participate in 4+ popping (13th ghost row does not pop!)
            for y in 0..VISIBLE_ROWS {
                for x in 0..COLS {
                    let idx = y * COLS + x;
                    if visited[idx] {
                        continue;
                    }
                    let c = self.cells[idx];
                    if !(RED..=YELLOW).contains(&c) {
                        continue;
                    }

                    // Iterative DFS flood-fill
                    let mut sp = 0usize;
                    let mut gp = 0usize;
                    stack[sp] = (x, y);
                    sp += 1;
                    visited[idx] = true;

                    while sp > 0 {
                        sp -= 1;
                        let (cx, cy) = stack[sp];
                        group[gp] = (cx, cy);
                        gp += 1;

                        const DIRS: [(isize, isize); 4] = [(-1, 0), (1, 0), (0, -1), (0, 1)];
                        for (dx, dy) in DIRS {
                            let nx = cx as isize + dx;
                            let ny = cy as isize + dy;
                            if nx >= 0
                                && nx < COLS as isize
                                && ny >= 0
                                && ny < VISIBLE_ROWS as isize
                            {
                                let ux = nx as usize;
                                let uy = ny as usize;
                                let nidx = uy * COLS + ux;
                                if !visited[nidx] && self.cells[nidx] == c {
                                    visited[nidx] = true;
                                    stack[sp] = (ux, uy);
                                    sp += 1;
                                }
                            }
                        }
                    }

                    if gp >= 4 {
                        color_mask |= 1 << (c - 1);
                        group_bonus_sum += group_bonus(gp);
                        cleared_color_count += gp;
                        for &(gx, gy) in &group[..gp] {
                            to_clear[gy * COLS + gx] = true;
                            if record_steps {
                                step_cleared_cells.push((gx, gy, c));
                            }
                        }
                    }
                }
            }

            if cleared_color_count == 0 {
                break;
            }

            chains += 1;

            // Clear orthogonally adjacent garbage (including garbage sitting on ghost row y = 12 above a popped y = 11 puyo!)
            let mut step_cleared_garbage = Vec::new();
            let mut garbage_cleared_this_step = 0usize;
            for y in 0..VISIBLE_ROWS {
                for x in 0..COLS {
                    if !to_clear[y * COLS + x] {
                        continue;
                    }
                    const DIRS: [(isize, isize); 4] = [(-1, 0), (1, 0), (0, -1), (0, 1)];
                    for (dx, dy) in DIRS {
                        let nx = x as isize + dx;
                        let ny = y as isize + dy;
                        if nx >= 0
                            && nx < COLS as isize
                            && ny >= 0
                            && ny <= GHOST_ROW as isize
                        {
                            let ux = nx as usize;
                            let uy = ny as usize;
                            let nidx = uy * COLS + ux;
                            if self.cells[nidx] == GARBAGE && !to_clear[nidx] {
                                to_clear[nidx] = true;
                                garbage_cleared_this_step += 1;
                                if record_steps {
                                    step_cleared_garbage.push((ux, uy));
                                }
                            }
                        }
                    }
                }
            }

            // Erase cleared cells
            for idx in 0..BOARD_LEN {
                if to_clear[idx] {
                    self.cells[idx] = EMPTY;
                }
            }
            self.apply_gravity();

            let distinct_colors = color_mask.count_ones() as usize;
            let cp = CHAIN_POWER[(chains as usize).min(CHAIN_POWER.len() - 1)];
            let cb = COLOR_BONUS[distinct_colors.min(COLOR_BONUS.len() - 1)];
            let mult = (cp + group_bonus_sum + cb).clamp(1, 999);
            let step_score = (cleared_color_count as u32) * 10 * mult;

            total_score += step_score;
            total_cleared_color += cleared_color_count as u32;
            total_cleared_garbage += garbage_cleared_this_step as u32;

            if record_steps {
                steps.push(ChainStep {
                    step: chains,
                    cleared_cells: step_cleared_cells,
                    cleared_garbage: step_cleared_garbage,
                    colors: distinct_colors as u32,
                    chain_power: cp,
                    group_bonus: group_bonus_sum,
                    color_bonus: cb,
                    step_score,
                    board_after: self.to_vec(),
                });
            }
        }

        let effective_score = if chains > 0 && all_clear_pending {
            total_score + ALL_CLEAR_BONUS
        } else {
            total_score
        };
        let tp = target_points(elapsed_secs);
        let nuisance = effective_score / tp;
        let all_clear = chains > 0 && self.is_empty_visible();

        ChainResult {
            chains,
            total_score: effective_score,
            total_cleared_color,
            total_cleared_garbage,
            nuisance,
            all_clear,
            steps,
        }
    }

    /// Drops `count` nuisance puyos (capped at 30 per turn in PPT).
    /// Full rows drop cleanly; remainder distributes across distinct columns deterministically from `seed`.
    pub fn drop_garbage(&mut self, count: u32, seed: u64) -> u32 {
        let actual = count.min(MAX_GARBAGE_PER_DROP);
        let full_rows = (actual / COLS as u32) as usize;
        let remainder = (actual % COLS as u32) as usize;

        for _ in 0..full_rows {
            for x in 0..COLS {
                let _ = self.drop_single(x, GARBAGE);
            }
        }

        if remainder > 0 {
            let mut cols = [0usize, 1, 2, 3, 4, 5];
            let mut s = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            for i in (1..COLS).rev() {
                s = s.wrapping_mul(6364136223846793005).wrapping_add(1);
                let j = ((s >> 33) as usize) % (i + 1);
                cols.swap(i, j);
            }
            for &x in &cols[..remainder] {
                let _ = self.drop_single(x, GARBAGE);
            }
        }

        self.apply_gravity();
        actual
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_basic_4_chain_stairs_ppt_scoring() {
        // Classic 2-step + 3-step stairs test:
        // Col 0: R, R, R (rows 0..2), G (row 3)
        // Col 1: G, G, G (rows 0..2), B (row 3)
        // Col 2: B, B, B (rows 0..2), Y (row 3)
        // Col 3: Y, Y, Y (rows 0..2)
        // Drop R on Col 0 -> triggers 4-chain (R -> G -> B -> Y)
        let mut b = Board::from_rows_top_down(&[
            "GBY...",
            "RGBY..",
            "RGBY..",
            "RGBY..",
        ]);
        // Wait: top-down row 3 is G B Y . . ., row 2..0 is R G B Y
        // Let's drop R on col 0: wait col 0 has R,R,R,G so R on col 0 sits on G!
        // For stairs, R trigger is on top of G, wait: in classic stairs, col 0 has 3 R on bottom and 1 G on top?
        // No! If G is on top of R, popping R drops G onto col 0 (still only 1 G in col 0, needs col 1 to hold 3 G at rows 0..2, so G falls to row 0 and touches col 1 row 0!).
        // Let's verify! Col 0: y0=R, y1=R, y2=R, y3=G. Wait if we drop R on col 0, R lands at y4 (doesn't touch y2 R!).
        // Instead drop R on col 0 BEFORE G, or put R at (1,3) or test with 4 R already at col 0!
        b = Board::from_rows_top_down(&[
            "G.....",
            "R.....",
            "RGBY..",
            "RGBY..",
            "RGBY..",
        ]);
        // Col 0: y0=R, y1=R, y2=R, y3=R (4 R!), y4=G -> R pops, G falls to y0 touching Col 1 (y0..2 G)!
        // Wait: G at col 0 is y4, after R clears G lands at y0 -> touches col 1 y0 G -> 4 G pop!
        // Let's put B on col 1 top (y3) and Y on col 2 top (y3)!
        b = Board::from_rows_top_down(&[
            "G.....",
            "RBY...",
            "RGBY..",
            "RGBY..",
            "RGBY..",
        ]);
        // Col 0: R,R,R,R,G -> 4 R pop (step 1: 40 pts)
        // G falls to (0,0) connecting to Col 1 (1,0..2) G -> 4 G pop (step 2: 40 * 8 = 320 pts)
        // B at (1,3) falls to (1,0) connecting to Col 2 (2,0..2) B -> 4 B pop (step 3: 40 * 16 = 640 pts)
        // Y at (2,3) falls to (2,0) connecting to Col 3 (3,0..2) Y -> 4 Y pop (step 4: 40 * 32 = 1280 pts)
        // Total = 40 + 320 + 640 + 1280 = 2280 pts -> All Clear!
        // Nuisance = 2280 / 70 = 32!
        let res = b.resolve_chains(true, 0, false);
        assert_eq!(res.chains, 4);
        assert_eq!(res.total_score, 2280);
        assert_eq!(res.nuisance, 32);
        assert!(res.all_clear);
        assert_eq!(res.steps.len(), 4);
    }

    #[test]
    fn test_ghost_row_does_not_pop() {
        let mut b = Board::new();
        // Fill col 0 up to y=9 with garbage, then 3 Reds at y=9,10,11 and 1 Red at y=12 (ghost row)
        for y in 0..9 {
            b.set(0, y, GARBAGE);
        }
        b.set(0, 9, RED);
        b.set(0, 10, RED);
        b.set(0, 11, RED);
        b.set(0, 12, RED); // ghost row: must NOT connect to pop!
        let res = b.resolve_chains(false, 0, false);
        assert_eq!(res.chains, 0);
    }

    #[test]
    fn test_adjacent_garbage_clears_and_nuisance_drop() {
        let mut b = Board::from_rows_top_down(&[
            "O.....",
            "RRRR..",
        ]);
        let res = b.resolve_chains(true, 0, false);
        assert_eq!(res.chains, 1);
        assert_eq!(res.total_cleared_garbage, 1);
        assert!(b.is_empty_visible());

        let dropped = b.drop_garbage(8, 42);
        assert_eq!(dropped, 8);
        assert_eq!(b.garbage_count(), 8);
    }
}
