import { COLS, drawPuyoCell, EMPTY } from "./renderer.js";

function parseBoard(rowsTopDown) {
  const cells = new Array(84).fill(0);
  const map = { R: 1, G: 2, B: 3, Y: 4, O: 5 };
  const total = rowsTopDown.length;
  for (let i = 0; i < total; i++) {
    const y = total - 1 - i;
    const line = rowsTopDown[i];
    for (let x = 0; x < Math.min(COLS, line.length); x++) {
      cells[y * COLS + x] = map[line[x]] || 0;
    }
  }
  return cells;
}

export const STAGE_LESSONS = {
  live_plan_ahead: {
    title: "Stage 1: Read NEXT & Avoid Cliff Splits!",
    slides: [
      {
        heading: "What Is a Split Drop (Chigiri)?",
        caption: "Sideways across UNEVEN columns splits your pair apart = slow fall lag!",
        bullets: [
          "If Col 2 is taller than Col 3 and you lay a pair SIDEWAYS across both, one Puyo catches on the cliff while the other drops separately (a Split / Chigiri).",
          "Two easy ways to land TOGETHER with ZERO split: drop VERTICALLY in one column, OR lay sideways across two columns of the SAME height!",
          "Splits aren't illegal (sometimes you need one to save a chain!), just avoid splitting carelessly so you build faster and cleaner.",
        ],
        frames: [
          {
            label: "CLIFF SPLIT (Slow!): Sideways across Col 2 (tall) & Col 3 (empty)!",
            cells: parseBoard(["......", "......", "......", ".B....", ".G....", ".GR..."]),
            highlight: [[1, 2], [2, 0]],
            duration: 1900,
          },
          {
            label: "CLEAN DROP #1: Drop VERTICALLY in one column -> Zero Split!",
            cells: parseBoard(["......", "......", "......", "......", ".GB...", ".GR..."]),
            highlight: [[2, 0], [2, 1]],
            duration: 1800,
          },
          {
            label: "CLEAN DROP #2: Sideways across SAME-HEIGHT columns -> Zero Split!",
            cells: parseBoard(["......", "......", "......", "......", ".G....", ".G.RB."]),
            highlight: [[3, 0], [4, 0]],
            duration: 1800,
          },
        ],
      },
      {
        heading: "Read ACTIVE + NEXT Together!",
        caption: "Check your NEXT pair BEFORE deciding where to put your current piece!",
        bullets: [
          "Look for colors shared between your falling piece and NEXT.",
          "If BOTH your piece and NEXT contain Red, put Red where NEXT's Red can land right on top of it!",
          "Keeping columns similar in height makes it easy to drop NEXT cleanly without cliff splits.",
        ],
        frames: [
          {
            label: "Active: R/B · NEXT: R/G -> Both share Red!",
            cells: parseBoard(["......", "......", "......", "......", ".RB..."]),
            highlight: [[1, 0], [2, 0]],
            duration: 1500,
          },
          {
            label: "NEXT (R/G) drops vertically onto Col 2 -> instant 2 Reds + Green!",
            cells: parseBoard(["......", "......", "......", ".G....", ".R....", ".RB..."]),
            highlight: [[1, 1], [1, 2]],
            duration: 1600,
          },
          {
            label: "THEN (B/G) stacks cleanly on Col 3 -> Zero Splits & Chain Started!",
            cells: parseBoard(["......", "......", "......", ".GG...", ".RB...", ".RB..."]),
            highlight: [[2, 1], [2, 2]],
            duration: 1800,
          },
        ],
      },
      {
        heading: "The 3 Board Zones & Your Goal",
        caption: "Build a 3+ chain cleanly with 4 no-split drops!",
        bullets: [
          "Cols 1-2 (Left): Main Chain Corner · Col 3 (Center): Keep LOW (Danger X!) · Cols 4-6 (Right): Tail & Extra Colors.",
          "To build a 3-chain: trap 2-3 Puyos of one color under a second color, then stack the first color on top so popping the top drops into 4!",
          "Goal: Land 4 clean no-split drops (vertical or same-height cols) and reach a 3+ Chain Ready board. Tap 💡 Hint anytime!",
        ],
        frames: [
          {
            label: "Cols 1-2 = Corner · Col 3 = Danger · Cols 4-6 = Tail",
            cells: parseBoard(["......", "......", "R.....", "RR..YG", "BBG.YG"]),
            zoneHighlight: "zones",
            duration: 2100,
          },
          {
            label: "Example 3-Chain Ready: Red -> Blue -> Green!",
            cells: parseBoard(["......", "......", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 2], [0, 1], [1, 1]],
            duration: 2000,
          },
        ],
      },
    ],
  },

  live_gtr_builder: {
    title: "Stage 2: GTR History, Foot & Sock, and Traps!",
    slides: [
      {
        heading: "History: What Is GTR & Why Does Everyone Use It?",
        caption: "Great Tanaka's Rensa — devised by first-generation Puyo legend Tanaka!",
        bullets: [
          "First-gen pioneer Tanaka shook up classic Puyo tournaments with a compact 3x3 left corner that beat rigid Stairs & Sandwich.",
          "Modern GTR builds a flat 5-6 chain 1st floor: 2 links on GTR + 1 link on the JOINT (Col 3) + 2-3 links on the TAIL (Cols 4-6).",
          "Unlike Tetris (with 15+ openers), GTR is Puyo's #1 universal setup because it keeps the 1st floor flat, grants huge tail color freedom, and turns effortlessly onto Floor 2!",
        ],
        frames: [
          {
            label: "Modern GTR: 2 on Corner + 1 on Joint (Green) + Flat Tail!",
            cells: parseBoard(["......", "......", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 2], [1, 2], [2, 2]],
            duration: 2100,
          },
          {
            label: "Flat 1st Floor turns smoothly onto Floor 2 (4, 6, 10+ Chains!)",
            cells: parseBoard(["......", "R.....", "YYY...", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 3], [1, 3], [2, 3], [0, 4]],
            duration: 2100,
          },
        ],
      },
      {
        heading: "Picture a Foot Wearing a Sock!",
        caption: "The easiest way to see GTR forever — using ANY 2 colors!",
        bullets: [
          "THE SOCK (4 Blue): Sole under the foot (Cols 1-2 Row 1) + cuff over toes (Col 2 Row 3) + toe-cap (Col 3 Row 2).",
          "THE FOOT (3 Red): L-shape tucked INSIDE the sock (ankle C1R3, heel C1R2, toes pointing right at C2R2)!",
          "COL 3 SEAT: Put ANY non-Sock color at Col 3 Row 1 so the sock's toe-cap has a floor to stand on!",
        ],
        frames: [
          {
            label: "Step 1: Bottom of the Sock (2 Blue on Cols 1-2 Row 1)",
            cells: parseBoard(["......", "......", "......", "......", "BB...."]),
            highlight: [[0, 0], [1, 0]],
            duration: 1500,
          },
          {
            label: "Step 2: Slide the Red FOOT inside the Sock! (L-shape)",
            cells: parseBoard(["......", "......", "R.....", "RR....", "BB...."]),
            highlight: [[0, 1], [1, 1], [0, 2]],
            duration: 1600,
          },
          {
            label: "Step 3: Col 3 Seat + Wrap Top & Toe-Cap of the Sock = GTR!",
            cells: parseBoard(["......", "......", "RB....", "RRB...", "BBG..."]),
            highlight: [[1, 2], [2, 1]],
            duration: 2000,
          },
        ],
      },
      {
        heading: "Pull the Foot Out -> The Sock Snaps Shut!",
        caption: "Watch WHY wrapping a Sock around a Foot automatically chains!",
        bullets: [
          "While the Red Foot sits inside, the 4 Blue Sock pieces are held apart (can't pop early!).",
          "Drop a 4th Red on Col 1 to pull the Red Foot out!",
          "The top of the Blue Sock drops 1 cell into the empty heel — snapping ALL 4 Blues together!",
        ],
        frames: [
          {
            label: "1. Pull the Red FOOT out! (Drop 4th Red on Col 1)",
            cells: parseBoard(["......", "R.....", "RB....", "RRB...", "BBG..."]),
            flash: [[0, 1], [1, 1], [0, 2], [0, 3]],
            duration: 1200,
          },
          {
            label: "2. Top of the Blue SOCK drops straight down into the heel!",
            cells: parseBoard(["......", "......", "......", ".BB...", "BBG..."]),
            highlight: [[1, 1]],
            duration: 1100,
          },
          {
            label: "3. 2 CHAIN!! All 4 pieces of the Sock snap together & pop!",
            cells: parseBoard(["......", "......", "......", ".BB...", "BBG..."]),
            flash: [[0, 0], [1, 0], [1, 1], [2, 1]],
            duration: 1100,
          },
          {
            label: "4. And the Col 3 seat drops straight into your right-side tail!",
            cells: parseBoard(["......", "......", "......", "......", "..G..."]),
            highlight: [[2, 0]],
            duration: 1100,
          },
        ],
      },
      {
        heading: "DANGER TRAPS: Don't Leak Your Sock Color Right!",
        caption: "The #1 way players accidentally blow up their own GTR!",
        bullets: [
          "TRAP 1 — Col 3 Seat = Sock Color: Putting Blue on Col 3 Row 1 connects to your bottom Blues and pops early!",
          "TRAP 2 — Adjacent Right Col (Col 4 Row 2) = Sock Color: Putting Blue right beside your toe-cap (C3R2) fuses Col 4 into your Sock so any stray Blue explodes it!",
          "TRAP 3 — Sock on Row 4 (C2R4 / C3R3): Never stack extra Sock pieces directly above your cuff/toe-cap!",
        ],
        frames: [
          {
            label: "TRAP 1: Sock color on Col 3 Seat -> POPS YOUR SOCK EARLY!",
            cells: parseBoard(["......", "......", "RB....", "RRB...", "BBB..."]),
            flash: [[0, 0], [1, 0], [2, 0], [2, 1]],
            duration: 1600,
          },
          {
            label: "TRAP 2: Sock color on Col 4 Row 2 touches your toe-cap -> DANGER!",
            cells: parseBoard(["......", "......", "RB....", "RRBB..", "BBGG.."]),
            highlight: [[2, 1], [3, 1]],
            duration: 1700,
          },
          {
            label: "SAFE FIX: Park extra Sock colors far right on Col 5 or Col 6!",
            cells: parseBoard(["......", "......", "RB....", "RRBG.B", "BBGG.B"]),
            highlight: [[5, 0], [5, 1]],
            duration: 1800,
          },
        ],
      },
      {
        heading: "Pro Considerations for Awkward Pieces!",
        caption: "How to build GTR cleanly on EVERY opening!",
        bullets: [
          "Any 2 colors work: your first 2 colors on Cols 1-2 pick your Sock & Foot.",
          "Toss off-colors neatly to Cols 4-6 (pair them cleanly for a tail — don't make chaotic junk!).",
          "Never bury Col 1's ankle with a stray color, and never tower Col 3 (the Death Column!) above the walls.",
        ],
        frames: [
          {
            label: "Off-colors (Green/Yellow)? Pair them cleanly on Cols 4-6!",
            cells: parseBoard(["......", "......", "R.....", "RR..YG", "BBG.YG"]),
            zoneHighlight: "right",
            duration: 1800,
          },
          {
            label: "Wait calmly for your Sock color -> Clean 7/7 GTR + Tail Ready!",
            cells: parseBoard(["......", "......", "RB..YG", "RRB.YG", "BBG.YG"]),
            highlight: [[1, 2], [2, 1]],
            duration: 1800,
          },
        ],
      },
    ],
  },

  live_transition: {
    title: "Stage 3: Transitions (Zabuton & The 4th-Color Rule)",
    slides: [
      {
        heading: "How Do Chains Turn Onto Floor 2?",
        caption: "Use the 4th unused color for a flat Lateral-I Cushion (Zabuton)!",
        bullets: [
          "Your 1st-floor GTR uses 3 colors (2 on Foot/Sock + 1 on the Joint).",
          "4TH-COLOR RULE: Lay the unused 4th color (Yellow here) flat across Row 4 on Cols 1-3 for ZERO color conflicts!",
          "Then perch ONE 4th Foot color (Red) on Col 1 Row 5 right above the cushion!",
        ],
        frames: [
          {
            label: "Start with a 3-Chain GTR (Red -> Blue -> Green)",
            cells: parseBoard(["......", "......", "RBG...", "RRBG..", "BBGG.."]),
            duration: 1300,
          },
          {
            label: "Lay 3 Yellows on Row 4 = Zabuton Cushion!",
            cells: parseBoard(["......", "YYY...", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 3], [1, 3], [2, 3]],
            duration: 1600,
          },
          {
            label: "Put ONE 4th Red on Col 1 Row 5 above Yellow!",
            cells: parseBoard(["R.....", "YYY...", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 4]],
            duration: 1800,
          },
        ],
      },
      {
        heading: "Watch the 4-Chain Corner Turn Fire!",
        caption: "Clearing the Cushion drops your 4th Trigger straight into GTR!",
        bullets: [
          "1. Trigger Yellow on Row 4 -> the Cushion clears cleanly!",
          "2. The Red sitting on Col 1 Row 5 falls straight onto your Red L-Trigger!",
          "3. Red -> Blue Hook -> Green Tail all chain automatically!",
        ],
        frames: [
          {
            label: "1. Fire Yellow Cushion (Row 4)!",
            cells: parseBoard(["R.Y...", "YYY...", "RBG...", "RRBG..", "BBGG.."]),
            flash: [[0, 3], [1, 3], [2, 3], [2, 4]],
            duration: 1100,
          },
          {
            label: "2. Red falls straight onto Red L-Trigger -> 2 CHAIN!",
            cells: parseBoard(["......", "R.....", "RBG...", "RRBG..", "BBGG.."]),
            flash: [[0, 1], [1, 1], [0, 2], [0, 3]],
            duration: 1100,
          },
          {
            label: "3. Blue Hook bridges -> 3 CHAIN!",
            cells: parseBoard(["......", "......", "..G...", ".BBG..", "BBGG.."]),
            flash: [[0, 0], [1, 0], [1, 1], [2, 1]],
            duration: 1100,
          },
          {
            label: "4. Green Tail drops -> 4 CHAIN CORNER TURN!!",
            cells: parseBoard(["......", "......", "......", "..GG..", "..GG.."]),
            flash: [[2, 0], [3, 0], [2, 1], [3, 1]],
            duration: 1300,
          },
        ],
      },
      {
        heading: "Turn the Corner Yourself!",
        caption: "Your GTR colors vary every run so you learn the shape, not fixed colors!",
        bullets: [
          "Toss off-colors (especially your Hook & Trigger colors!) to Cols 4-6.",
          "Lay a matching fresh 3rd color across Cols 1-2 Row 4.",
          "Drop ONE Trigger color on Col 1 Row 5 above it -> Stage Clear!",
        ],
        frames: [
          {
            label: "Toss Trigger/Hook extras right until Cushion is ready!",
            cells: parseBoard(["R.....", "YYY...", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 3], [1, 3], [0, 4]],
            duration: 2000,
          },
        ],
      },
    ],
  },

  live_key_puyo: {
    title: "Stage 4: Making Keys & Drop Timing",
    slides: [
      {
        heading: "Why Chains Die Early (Missing Key!)",
        caption: "Look what happens if Yellow fires without the Red Key above it!",
        bullets: [
          "Here Yellow clears cleanly — but Red only has 3 Puyos below it!",
          "Because nothing falls onto Red, the chain stops dead at a 1-chain!",
          "A Key Puyo is that 1 missing puyo suspended ABOVE an earlier color.",
        ],
        frames: [
          {
            label: "No Red on Col 1 Row 5... firing Yellow:",
            cells: parseBoard(["..Y...", "YYY...", "RBG...", "RRBG..", "BBGG.."]),
            flash: [[0, 3], [1, 3], [2, 3], [2, 4]],
            duration: 1200,
          },
          {
            label: "Uh-oh! Red stays stuck at 3 — chain died at 1!",
            cells: parseBoard(["......", "......", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 1], [1, 1], [0, 2]],
            duration: 1600,
          },
        ],
      },
      {
        heading: "Make a Key — Notice It Stays Suspended!",
        caption: "A Key Puyo sits quietly WITHOUT popping early!",
        bullets: [
          "Drop 1 Red onto Col 1 Row 5 right above Yellow — it does NOT pop!",
          "Because Yellow sits in between, the Red Key waits patiently.",
          "Now when Yellow fires, the Key drops in and unlocks a 4-CHAIN!",
        ],
        frames: [
          {
            label: "Drop 1 Red on Col 1 Row 5 -> Stays Suspended!",
            cells: parseBoard(["R.....", "YYY...", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 4]],
            duration: 1500,
          },
          {
            label: "Now Yellow -> Red -> Blue -> Green = 4 CHAIN!!",
            cells: parseBoard(["R.Y...", "YYY...", "RBG...", "RRBG..", "BBGG.."]),
            flash: [[0, 3], [1, 3], [2, 3], [2, 4]],
            duration: 1200,
          },
        ],
      },
      {
        heading: "The Midgame Key Toggle Secret!",
        caption: "Leaving the Col 1 Key OUT gives you a built-in Harass vs Main switch!",
        bullets: [
          "While the 4th Red Key is NOT on Col 1 yet, you can fire your 2nd floor as a midgame harass WITHOUT touching your GTR underneath!",
          "The moment you drop that 1 Red Key onto Col 1 Row 5, your 2nd floor + 1st floor fuse into a massive Main Chain!",
          "Stay patient: toss off-colors to Cols 4-6 until your Key arrives, then drop it to hit 4+ chains!",
        ],
        frames: [
          {
            label: "Wait patiently, toss extras right, then drop the Key!",
            cells: parseBoard(["R...BG", "YYY.BG", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 4]],
            duration: 2000,
          },
        ],
      },
    ],
  },

  live_extension: {
    title: "Stage 5: Multiple Transitions & Trigger Conversion!",
    slides: [
      {
        heading: "Why Stack Multiple Transitions on Cols 1-3?",
        caption: "Convert your old trigger into a NEW Key — and avoid a left-side hole!",
        bullets: [
          "If you only build horizontally right, you leave a giant dead hole on Cols 1-2 when climbing to Floor 3!",
          "1. Place a NEW trigger color (Green!) right ON TOP of Yellow (Col 2 Row 5).",
          "2. Trap 1 Yellow RIGHT ON TOP of Green (Col 2 Row 6) — your old trigger becomes a NEW suspended Key!",
        ],
        frames: [
          {
            label: "Current 4-Chain: Yellow on Row 4 is your trigger",
            cells: parseBoard(["......", "......", "R.....", "YYY...", "RBGB..", "RRBG..", "BBGG.."]),
            highlight: [[0, 3], [1, 3], [2, 3]],
            duration: 1400,
          },
          {
            label: "Put Green on Col 2 + Trap 1 Yellow ABOVE Green!",
            cells: parseBoard(["......", ".Y....", "RG....", "YYY...", "RBGB..", "RRBG..", "BBGG.."]),
            highlight: [[1, 4], [1, 5]],
            duration: 1700,
          },
          {
            label: "Add 2 more Greens on Col 3 -> Green is your NEW Trigger!",
            cells: parseBoard(["......", ".YG...", "RGG...", "YYY...", "RBGB..", "RRBG..", "BBGG.."]),
            highlight: [[1, 4], [2, 4], [2, 5]],
            duration: 1900,
          },
        ],
      },
      {
        heading: "Watch New Trigger -> Old Trigger (Key!) -> 5 CHAIN!",
        caption: "Your new Green trigger pops & drops your trapped Yellow key!",
        bullets: [
          "1. Drop 4th Green on Col 3 -> NEW Trigger (Green) clears!",
          "2. The trapped Yellow on Col 2 Row 6 drops straight onto Yellow -> 2 CHAIN!",
          "3. Yellow drops Red -> Red -> Blue -> Green -> 5 CHAIN!!",
        ],
        frames: [
          {
            label: "1. Fire NEW Trigger (Green) on Col 3!",
            cells: parseBoard(["..G...", ".YG...", "RGG...", "YYY...", "RBGB..", "RRBG..", "BBGG.."]),
            flash: [[1, 4], [2, 4], [2, 5], [2, 6]],
            duration: 1100,
          },
          {
            label: "2. Trapped Yellow Key drops onto Row 4 -> 2 CHAIN!",
            cells: parseBoard(["......", "......", "RY....", "YYY...", "RBGB..", "RRBG..", "BBGG.."]),
            flash: [[0, 3], [1, 3], [2, 3], [1, 4]],
            duration: 1100,
          },
          {
            label: "3. Red Key drops onto GTR -> 3 CHAIN!",
            cells: parseBoard(["......", "......", "......", "R.....", "RBGB..", "RRBG..", "BBGG.."]),
            flash: [[0, 1], [1, 1], [0, 2], [0, 3]],
            duration: 1100,
          },
          {
            label: "4. Blue Hook -> 5. Green Tail = 5 CHAIN EXTENSION!!",
            cells: parseBoard(["......", "......", "......", "......", "..GB..", ".BBG..", "BBGG.."]),
            flash: [[0, 0], [1, 0], [1, 1], [2, 1]],
            duration: 1300,
          },
        ],
      },
      {
        heading: "Repeat Forever: Turn 5-Chain Into 6-Chain!",
        caption: "Put Blue on top of Green + trap 4th Green on top of Blue!",
        bullets: [
          "Every extension is the EXACT same move: New Color below + 1 Old Trigger above!",
          "In Stage 5, convert your Row 4 trigger into a 5+ Chain yourself!",
          "Toss off-colors cleanly to Cols 5-6 so your 2nd floor stays open!",
        ],
        frames: [
          {
            label: "Same trick again: Put Blue + trapped Green on top -> 6 CHAIN!",
            cells: parseBoard(["..G...", ".YBB..", "RGGB..", "YYY...", "RBGB..", "RRBG..", "BBGG.."]),
            highlight: [[2, 6], [2, 5], [3, 5], [3, 4]],
            duration: 2200,
          },
        ],
      },
    ],
  },

  live_tail_extension: {
    title: "Stage 6: GTR Joints, Col 6 Anchor & Avalanche Tails!",
    slides: [
      {
        heading: "In GTR, Tailing Is Everything — Master the Y-Joint!",
        caption: "Connect Col 3's Joint color into a flat right-side tail (no Col 6 holes!)",
        bullets: [
          "THE Y-JOINT (Green at C3R1, C4R1, C4R2 + C3R3) is the most flexible GTR joint — it keeps the floor flat for Cols 4-6!",
          "COL 6 ANCHOR TIP: Stacking 3 matching Puyos at Col 6 (or Cols 5-6) makes tailing effortless regardless of which joint you use!",
          "Never leave a dead hole at Col 6 (like rigid 2-2 Stairs) — keep the right end flat so you can build Avalanche & Floor 2 transitions!",
        ],
        frames: [
          {
            label: "3-Chain GTR on left · 3 Yellows waiting on Cols 5-6",
            cells: parseBoard(["......", "......", "RBG...", "RRBGY.", "BBGGYY"]),
            highlight: [[4, 0], [5, 0], [4, 1]],
            duration: 1900,
          },
        ],
      },
      {
        heading: "Drop 1 Suspended Tail Key Above Col 4!",
        caption: "Place Yellow directly above Green — watch it bridge into a 4-Chain!",
        bullets: [
          "Drop 1 Yellow onto Col 4 Row 3 (sitting right on top of Green!).",
          "It does NOT touch the 3 Yellows on Cols 5-6, so it stays suspended!",
          "When GTR pops Red -> Blue -> Green, that Yellow falls to Row 1 -> 4 CHAIN!",
        ],
        frames: [
          {
            label: "Drop 1 Yellow on Col 4 Row 3 -> Stays Suspended!",
            cells: parseBoard(["......", "......", "RBGY..", "RRBGY.", "BBGGYY"]),
            highlight: [[3, 2]],
            duration: 1500,
          },
          {
            label: "Red -> Blue -> Green clears -> Col 4 Yellow drops to Row 1!",
            cells: parseBoard(["......", "......", "......", "....Y.", "...YYY"]),
            flash: [[3, 0], [4, 0], [5, 0], [4, 1]],
            duration: 1400,
          },
        ],
      },
      {
        heading: "Keep Extending the Back End (4-ch -> 5-ch)!",
        caption: "Stack another key color above Yellow for free extra links!",
        bullets: [
          "Warning: NEVER touch the 3 waiting Yellows on Cols 5-6 early!",
          "Toss unrelated colors cleanly onto Col 6 or Col 5 top while waiting.",
          "Drop your suspended Back-End Key on Col 4 to hit 4+ Chains -> Stage Clear!",
        ],
        frames: [
          {
            label: "Add another key on top of Yellow -> easy 5-Chain Tail!",
            cells: parseBoard(["......", "...R..", "RBGY..", "RRBGYR", "BBGGYY"]),
            highlight: [[3, 2], [3, 3]],
            duration: 2100,
          },
        ],
      },
    ],
  },

  live_stalling: {
    title: "Stage 7: Midgame Stalls & Side Pokes",
    slides: [
      {
        heading: "Turn Your Right Side Into Midgame Ammo!",
        caption: "Left (Cols 1-4) = Protected GTR · Right (Cols 5-6) = Poke Zone!",
        bullets: [
          "Pair random right-side drops into a fast 2-chain poke!",
          "A quick 2-chain sends ~5 garbage to cancel small pokes or stall your rival!",
          "Best part: your left-side GTR stays 100% untouched underneath!",
        ],
        frames: [
          {
            label: "Left GTR protected · Right side prepped for 2-chain!",
            cells: parseBoard([".....Y", "RBG.BB", "RRBGYB", "BBGGYY"]),
            zoneHighlight: "right",
            duration: 2000,
          },
        ],
      },
      {
        heading: "Watch a Clean Side 2-Chain Stall!",
        caption: "Fires 5 garbage while leaving your 3-Chain GTR intact!",
        bullets: [
          "1. Drop Blue on Col 5 to fire the Blue group on the right!",
          "2. Top Yellow falls down to pop the Yellows -> 2-Chain (+5 garbage)!",
          "3. NEVER let a spare top puyo match your Col 4 GTR tail color!",
        ],
        frames: [
          {
            label: "1. Fire Blue on Col 5!",
            cells: parseBoard(["....BY", "RBG.BB", "RRBGYB", "BBGGYY"]),
            flash: [[4, 2], [5, 2], [5, 1], [4, 3]],
            duration: 1100,
          },
          {
            label: "2. Yellow drops & pops -> 2-Chain Stall (+5 Garbage)!",
            cells: parseBoard(["......", "RBG...", "RRBGYY", "BBGGYY"]),
            flash: [[4, 0], [5, 0], [4, 1], [5, 1]],
            duration: 1200,
          },
          {
            label: "3. Left GTR (Red -> Blue -> Green) is 100% intact!",
            cells: parseBoard(["......", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 2], [0, 1], [1, 1]],
            duration: 1500,
          },
        ],
      },
      {
        heading: "Build & Fire Your Own Side Stall!",
        caption: "Turn right-side colors into fast midgame ammo!",
        bullets: [
          "Stack extra colors on Cols 5 & 6 to craft a clean 2-chain.",
          "Fire that 2+ chain while keeping your left 3+ chain GTR alive!",
          "Watch the color sitting on Col 4 so your stall doesn't chain into GTR!",
        ],
        frames: [
          {
            label: "Keep Cols 1-4 safe and craft a 2-chain on Cols 5-6!",
            cells: parseBoard(["......", "RBG...", "RRBG..", "BBGG.."]),
            zoneHighlight: "right",
            duration: 2000,
          },
        ],
      },
    ],
  },

  live_counter_vs_accept: {
    title: "Stage 8: Counter vs Eat Garbage (Sousai vs Uke)",
    slides: [
      {
        heading: "Know Your Garbage Sizes!",
        caption: "Don't panic just because you see garbage above your board!",
        bullets: [
          "1 Large Ojama = 6 Garbage = 1 Single Row (Totally safe if your stack is low!).",
          "1 Red Rock = 30 Garbage = 5 Full Rows (Usually lethal if you don't counter!).",
          "Rule #1: NEVER panic-fire a 4+ chain just to block 1 tiny row!",
        ],
        frames: [
          {
            label: "1 Row (6 Ojama) on a low board? Totally survivable!",
            cells: parseBoard(["......", "OOOOOO", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 3], [1, 3], [2, 3], [3, 3], [4, 3], [5, 3]],
            duration: 2200,
          },
        ],
      },
      {
        heading: "When to EAT (Uke) vs COUNTER (Sousai)",
        caption: "Always glance at the Rival's board before pulling your trigger!",
        bullets: [
          "EAT (Uke): Incoming is 1-2 rows, your Col 3 is low, AND Rival still has a big chain ready.",
          "STALL: You have a cheap 2-chain poke to cancel a harass without burning main.",
          "COUNTER: Incoming is 3+ rows OR Rival's board is spent -> fire & crush them!",
        ],
        frames: [
          {
            label: "Tall Board + 4 Rows Coming -> FIRE YOUR 4-CHAIN COUNTER!",
            cells: parseBoard(["R.Y...", "YYY...", "RBG...", "RRBG..", "BBGG..", "OOOOOO"]),
            flash: [[0, 4], [1, 4], [2, 4], [2, 5]],
            duration: 2000,
          },
        ],
      },
      {
        heading: "Enter Live Battle (Use ⚡ Counter? Anytime!)",
        caption: "Score 3 Smart Calls or KO your Rival to clear Stage 8!",
        bullets: [
          "Play live against the Harasser CPU.",
          "Whenever garbage appears, hit ⚡ Counter? to freeze time & inspect all 4 branches!",
          "Make 3 smart Eat / Counter / Stall calls (or KO the Rival) to win!",
        ],
        frames: [
          {
            label: "Ready? Watch incoming garbage & stay calm!",
            cells: parseBoard(["R.....", "YYY...", "RBG...", "RRBG..", "BBGG.."]),
            duration: 2000,
          },
        ],
      },
    ],
  },
};

export function renderLessonFrame(canvas, frame, nowMs, colorblind = false) {
  if (!canvas || !frame) return;
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const rowsToShow = 7;
  const S = Math.min(W / COLS, H / rowsToShow);
  const ox = (W - S * COLS) * 0.5;
  const oy = H - S * rowsToShow;

  ctx.clearRect(0, 0, W, H);

  for (let r = 0; r < rowsToShow; r++) {
    for (let c = 0; c < COLS; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? "#13224a" : "#182b5c";
      ctx.fillRect(ox + c * S, oy + r * S, S, S);
    }
  }

  if (frame.zoneHighlight === "right") {
    ctx.fillStyle = "rgba(255, 214, 36, 0.18)";
    ctx.fillRect(ox + 3 * S, oy, 3 * S, rowsToShow * S);
    ctx.strokeStyle = "#ffd624";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(ox + 3 * S, oy);
    ctx.lineTo(ox + 3 * S, oy + rowsToShow * S);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (frame.zoneHighlight === "zones") {
    ctx.fillStyle = "rgba(42, 150, 255, 0.2)";
    ctx.fillRect(ox, oy, 2 * S, rowsToShow * S);
    ctx.fillStyle = "rgba(255, 61, 90, 0.22)";
    ctx.fillRect(ox + 2 * S, oy, S, rowsToShow * S);
    ctx.fillStyle = "rgba(255, 214, 36, 0.18)";
    ctx.fillRect(ox + 3 * S, oy, 3 * S, rowsToShow * S);
  }

  const cells = frame.cells || [];
  const flashSet = new Set((frame.flash || []).map(([x, y]) => `${x},${y}`));
  const hiSet = new Set((frame.highlight || []).map(([x, y]) => `${x},${y}`));
  const pulse = 0.65 + 0.35 * Math.sin(nowMs * 0.01);

  for (let y = 0; y < rowsToShow; y++) {
    for (let x = 0; x < COLS; x++) {
      const c = cells[y * COLS + x] || EMPTY;
      if (c === EMPTY) continue;
      const cx = ox + x * S + S * 0.5;
      const cy = oy + (rowsToShow - 1 - y) * S + S * 0.5;

      drawPuyoCell(ctx, cx, cy, S, c, {
        cells,
        bx: x,
        by: y,
        colorblind,
        nowMs,
      });

      if (flashSet.has(`${x},${y}`)) {
        ctx.save();
        ctx.globalAlpha = 0.45 + 0.45 * pulse;
        ctx.beginPath();
        ctx.arc(cx, cy, S * 0.48, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.restore();
      }

      if (hiSet.has(`${x},${y}`)) {
        ctx.save();
        ctx.globalAlpha = pulse;
        ctx.strokeStyle = "#ffd624";
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(cx, cy, S * 0.46, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
  ctx.font = `900 ${Math.round(S * 0.28)}px "Segoe UI Rounded", sans-serif`;
  ctx.textAlign = "center";
  for (let x = 0; x < COLS; x++) {
    ctx.fillText(String(x + 1), ox + x * S + S * 0.5, H - 3);
  }
}
