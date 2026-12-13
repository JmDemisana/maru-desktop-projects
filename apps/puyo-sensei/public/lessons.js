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
    title: "Stage 1: Reading Random RNG",
    slides: [
      {
        heading: "Stop Looking at Just 1 Piece!",
        caption: "Look at ACTIVE + NEXT together before you drop.",
        bullets: [
          "Every piece you drop shapes the floor for NEXT and THEN.",
          "Dropping flat across matching heights avoids slow split drops (chigiri).",
          "In real matches, smooth flat columns let you react twice as fast!",
        ],
        frames: [
          {
            label: "Active: R/B · NEXT: R/G",
            cells: parseBoard(["......", "......", "......", "......", ".RB..."]),
            highlight: [[1, 0], [2, 0]],
            duration: 1400,
          },
          {
            label: "NEXT (R/G) lands flat on Col 2!",
            cells: parseBoard(["......", "......", "......", ".G....", ".R....", ".RB..."]),
            highlight: [[1, 1], [1, 2]],
            duration: 1500,
          },
          {
            label: "THEN (B/G) connects cleanly with 0 splits!",
            cells: parseBoard(["......", "......", "......", ".GG...", ".RB...", ".RB..."]),
            highlight: [[2, 1], [2, 2]],
            duration: 1700,
          },
        ],
      },
      {
        heading: "The 3 Zones of Every Puyo Board",
        caption: "Know where good colors vs off-colors go!",
        bullets: [
          "Cols 1-2 (Left): Your main Chain Corner (GTR / Trigger).",
          "Col 3 (Center): The Seat & Death Column — never pile it sky-high!",
          "Cols 4-6 (Right): Your Safe Tail & Off-Color Dump zone!",
        ],
        frames: [
          {
            label: "Cols 1-2 = Corner · Col 3 = Danger · Cols 4-6 = Tail",
            cells: parseBoard(["......", "......", "R.....", "RR..YG", "BBG.YG"]),
            zoneHighlight: "zones",
            duration: 2400,
          },
        ],
      },
      {
        heading: "Now Build It Yourself (No Ghost!)",
        caption: "Real random 4-color RNG — you make the calls!",
        bullets: [
          "Goal: Reach a 3+ Chain Ready board in 5+ drops with at most 2 split drops.",
          "Auto Ghost is OFF so your brain learns to read NEXT & THEN naturally.",
          "Stuck? Tap 💡 Hint for a one-turn peek anytime!",
        ],
        frames: [
          {
            label: "Clean 3-Chain Ready with Zero Splits!",
            cells: parseBoard(["......", "......", "RBG...", "RRBG..", "BBGG.."]),
            highlight: [[0, 2], [0, 1], [1, 1]],
            duration: 2000,
          },
        ],
      },
    ],
  },

  live_gtr_builder: {
    title: "Stage 2: What Is GTR & How to Set It Up",
    slides: [
      {
        heading: "What Does GTR Actually Mean?",
        caption: "Great Tanaka Rensa: 7 Puyos using ANY 2 colors!",
        bullets: [
          "1. Floor Hook (2 Blue): Put 2 matching Puyos on Cols 1 & 2 Row 1.",
          "2. L-Trigger (3 Red): Build a 3-puyo L right above them (acts like a wall!).",
          "3. Upper Hook (2 Blue): Put 1 on Col 2 Row 3 & 1 on Col 3 Row 2 (on any Col 3 seat!).",
        ],
        frames: [
          {
            label: "Step 1: 2 Hook Puyos on bottom (Cols 1-2)",
            cells: parseBoard(["......", "......", "......", "......", "BB...."]),
            highlight: [[0, 0], [1, 0]],
            duration: 1500,
          },
          {
            label: "Step 2: 3 Trigger Puyos form an L-Wall!",
            cells: parseBoard(["......", "......", "R.....", "RR....", "BB...."]),
            highlight: [[0, 1], [1, 1], [0, 2]],
            duration: 1600,
          },
          {
            label: "Step 3: Col 3 Seat + 2 Upper Hook Puyos = GTR!",
            cells: parseBoard(["......", "......", "RB....", "RRB...", "BBG..."]),
            highlight: [[1, 2], [2, 1]],
            duration: 2000,
          },
        ],
      },
      {
        heading: "Watch WHY GTR Chains Together!",
        caption: "See how clearing the Red L-Wall drops Blue into all 4!",
        bullets: [
          "The 4 Blue Hook Puyos are split (2 + 1 + 1) so they CANNOT pop early.",
          "When you drop a 4th Red on Col 1, the Red L pops away!",
          "Col 2's Blue falls 1 space straight down — bridging ALL 4 Blues!",
        ],
        frames: [
          {
            label: "Drop 4th Red on Col 1 -> Red L-Trigger Pops!",
            cells: parseBoard(["......", "R.....", "RB....", "RRB...", "BBG..."]),
            flash: [[0, 1], [1, 1], [0, 2], [0, 3]],
            duration: 1200,
          },
          {
            label: "Col 2 Blue drops 1 cell & bridges ALL 4 Blues!",
            cells: parseBoard(["......", "......", "......", ".BB...", "BBG..."]),
            highlight: [[1, 1]],
            duration: 1100,
          },
          {
            label: "2 CHAIN!! All 4 Hook Blues Pop Together!",
            cells: parseBoard(["......", "......", "......", ".BB...", "BBG..."]),
            flash: [[0, 0], [1, 0], [1, 1], [2, 1]],
            duration: 1100,
          },
          {
            label: "And Col 3's Green drops right into your right-side tail!",
            cells: parseBoard(["......", "......", "......", "......", "..G..."]),
            highlight: [[2, 0]],
            duration: 1100,
          },
        ],
      },
      {
        heading: "How to Build GTR With Random RNG!",
        caption: "The secret PPT never tells you: TOSS OFF-COLORS RIGHT!",
        bullets: [
          "Whatever 2 colors you start with on Cols 1-2 become your Hook & Trigger!",
          "Got a 3rd or 4th color? Put 1 on Col 3 Row 1 (seat), and toss extras to Cols 4-6!",
          "NEVER dump random colors onto Col 1 or you bury your L-Trigger!",
        ],
        frames: [
          {
            label: "Bad RNG (Green/Yellow)? Toss them to Cols 4-6!",
            cells: parseBoard(["......", "......", "R.....", "RR..YG", "BBG.YG"]),
            zoneHighlight: "right",
            duration: 1800,
          },
          {
            label: "Wait calmly until Blue arrives -> 7/7 GTR Complete!",
            cells: parseBoard(["......", "......", "RB..YG", "RRB.YG", "BBG.YG"]),
            highlight: [[1, 2], [2, 1]],
            duration: 1800,
          },
        ],
      },
    ],
  },

  live_transition: {
    title: "Stage 3: Turning the Corner (Zabuton)",
    slides: [
      {
        heading: "How Do Chains Turn Onto Floor 2?",
        caption: "Lay a flat 3rd-color Cushion (Zabuton) on Row 4!",
        bullets: [
          "Once GTR is built, you can't just stack forever to the right.",
          "Lay a fresh 3rd color (here Yellow) flat across Row 4 on Cols 1 & 2.",
          "NEVER use your Trigger or Hook color on Row 4 — they will fuse and ruin GTR!",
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
        heading: "Build a Corner Turn With Random RNG!",
        caption: "Your GTR colors shuffle randomly every run!",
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
    title: "Stage 4: Key Puyos & Exact Drop Timing",
    slides: [
      {
        heading: "Why Chains Die Early (Missing Key!)",
        caption: "Look what happens if Yellow fires without the Red Key above it!",
        bullets: [
          "Here Yellow clears cleanly — but Red only has 3 Puyos below it!",
          "Because nothing falls onto Red, the chain stops dead at a 1-chain!",
          "That single missing Red on Col 1 Row 5 is called a Key Puyo.",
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
        heading: "Drop the Key — Notice It Stays Suspended!",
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
        heading: "Hunt Your Key With Random RNG!",
        caption: "Stay patient through off-colors & dodge Early Pops!",
        bullets: [
          "Toss unrelated RNG colors neatly to Cols 4-6 while waiting for your Key color.",
          "Don't accidentally fire Yellow early before the Key is placed!",
          "Drop the Key Puyo onto Col 1 Row 5 to unlock 4+ chains -> Stage Clear!",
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

  live_stalling: {
    title: "Stage 5: Midgame Stalling & Side Pokes",
    slides: [
      {
        heading: "Turn Your Right-Side Drops Into Ammo!",
        caption: "Left (Cols 1-4) = Main GTR · Right (Cols 5-6) = Poke Zone!",
        bullets: [
          "Instead of dumping random colors chaotically on Cols 5-6...",
          "Pair them into a fast 2-chain poke sitting off to the side!",
          "A quick 2-chain sends ~5 garbage to cancel small pokes or stall your rival!",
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
        caption: "Fires 5 garbage while leaving your 3-Chain GTR untouched!",
        bullets: [
          "1. Drop Blue on Col 5 to fire the Blue group on the right!",
          "2. Top Yellow falls down to pop the Yellows -> 2-Chain (5 garbage)!",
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
        caption: "Random GTR colors + Random RNG!",
        bullets: [
          "Stack your random colors on Cols 5 & 6 to craft a real 2-chain.",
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
    title: "Stage 6: Counter vs Eat Garbage (Sousai vs Uke)",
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
        caption: "Score 3 Smart Calls or KO your Rival to clear Stage 6!",
        bullets: [
          "Play live with real random RNG against the Harasser CPU.",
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

/**
 * Renders one animated Chalkboard frame onto a 6x7 miniature lesson canvas!
 */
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

  // Classic Puyo cobalt checkered board
  for (let r = 0; r < rowsToShow; r++) {
    for (let c = 0; c < COLS; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? "#13224a" : "#182b5c";
      ctx.fillRect(ox + c * S, oy + r * S, S, S);
    }
  }

  // Optional zone highlight overlays!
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

  // Column numbers
  ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
  ctx.font = `900 ${Math.round(S * 0.28)}px "Segoe UI Rounded", sans-serif`;
  ctx.textAlign = "center";
  for (let x = 0; x < COLS; x++) {
    ctx.fillText(String(x + 1), ox + x * S + S * 0.5, H - 3);
  }
}
