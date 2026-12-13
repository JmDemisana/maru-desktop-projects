export const COLS = 6;
export const VISIBLE_ROWS = 12;
export const GHOST_ROW = 12;
export const DISPLAY_ROWS = 13;

export const EMPTY = 0;
export const RED = 1;
export const GREEN = 2;
export const BLUE = 3;
export const YELLOW = 4;
export const GARBAGE = 5;

export const PALETTE = {
  [RED]: { fill: "#ff3d5a", shade: "#d41e3c", rim: "#7a0c20", hi: "#ffb8c4", name: "Red" },
  [GREEN]: { fill: "#20cc68", shade: "#0f9949", rim: "#085729", hi: "#a8f7c6", name: "Green" },
  [BLUE]: { fill: "#2a96ff", shade: "#146bd1", rim: "#0d3d85", hi: "#b3dcff", name: "Blue" },
  [YELLOW]: { fill: "#ffd624", shade: "#e09f00", rim: "#825500", hi: "#fff4b3", name: "Yellow" },
  [GARBAGE]: { fill: "#dceaff", shade: "#a8c0e6", rim: "#3f5885", hi: "#ffffff", name: "Garbage" },
};

export function boardGet(cells, x, y) {
  if (x < 0 || x >= COLS || y < 0 || y >= 14) return EMPTY;
  return cells[y * COLS + x] || EMPTY;
}

export function colHeight(cells, x) {
  for (let y = 13; y >= 0; y--) {
    if (boardGet(cells, x, y) !== EMPTY) return y + 1;
  }
  return 0;
}

/**
 * Authentic cel-shaded Carbuncle-inspired golden Puyo Coach mascot SVG (crisp 2D anime ink!)
 */
export function renderMascotSvg(mood = "happy", size = 96) {
  const blush = `<ellipse cx="32" cy="64" rx="6.5" ry="3.6" fill="#ff7392" opacity="0.82"/><ellipse cx="68" cy="64" rx="6.5" ry="3.6" fill="#ff7392" opacity="0.82"/>`;

  let eyes = "";
  let mouth = "";
  let extra = "";

  if (mood === "sparkle" || mood === "cheer") {
    eyes = `
      <ellipse cx="36" cy="53" rx="6" ry="7.2" fill="#172e6b"/>
      <circle cx="34" cy="49.5" r="2.7" fill="#fff"/>
      <circle cx="38.5" cy="55.5" r="1.4" fill="#fff"/>
      <ellipse cx="64" cy="53" rx="6" ry="7.2" fill="#172e6b"/>
      <circle cx="62" cy="49.5" r="2.7" fill="#fff"/>
      <circle cx="66.5" cy="55.5" r="1.4" fill="#fff"/>
    `;
    mouth = `<path d="M42 61 Q50 73 58 61 Z" fill="#ff4763" stroke="#172e6b" stroke-width="2.4" stroke-linejoin="round"/>`;
    extra = `
      <path d="M14 23 L17 14 L20 23 L29 26 L20 29 L17 38 L14 29 L5 26 Z" fill="#ff3d5a" stroke="#172e6b" stroke-width="1.6"/>
      <path d="M84 18 L86 11 L88 18 L95 20 L88 22 L86 29 L84 22 L77 20 Z" fill="#2a96ff" stroke="#172e6b" stroke-width="1.6"/>
    `;
  } else if (mood === "sweat") {
    eyes = `
      <path d="M30 50 L41 56 M41 50 L30 56" stroke="#172e6b" stroke-width="3.4" stroke-linecap="round"/>
      <path d="M59 50 L70 56 M70 50 L59 56" stroke="#172e6b" stroke-width="3.4" stroke-linecap="round"/>
    `;
    mouth = `<path d="M43 66 Q50 60 57 66" fill="none" stroke="#172e6b" stroke-width="3" stroke-linecap="round"/>`;
    extra = `<path d="M80 33 Q87 44 80 50 Q73 44 80 33 Z" fill="#52c4ff" stroke="#172e6b" stroke-width="2.2"/>`;
  } else if (mood === "thinking") {
    eyes = `
      <ellipse cx="36" cy="52" rx="5.4" ry="6.2" fill="#172e6b"/><circle cx="38" cy="49.5" r="2.2" fill="#fff"/>
      <ellipse cx="64" cy="52" rx="5.4" ry="6.2" fill="#172e6b"/><circle cx="66" cy="49.5" r="2.2" fill="#fff"/>
    `;
    mouth = `<ellipse cx="52" cy="64" rx="4.2" ry="3.4" fill="#ff4763" stroke="#172e6b" stroke-width="2"/>`;
    extra = `<text x="77" y="34" font-size="22" font-weight="900" fill="#ff7e29" stroke="#172e6b" stroke-width="1.2">?</text>`;
  } else {
    eyes = `
      <ellipse cx="36" cy="53" rx="5.5" ry="6.6" fill="#172e6b"/><circle cx="34.2" cy="50" r="2.4" fill="#fff"/>
      <ellipse cx="64" cy="53" rx="5.5" ry="6.6" fill="#172e6b"/><circle cx="62.2" cy="50" r="2.4" fill="#fff"/>
    `;
    mouth = `<path d="M43 62 Q50 70 57 62" fill="none" stroke="#172e6b" stroke-width="3" stroke-linecap="round"/>`;
    extra = `<path d="M82 20 L84 13 L86 20 L93 22 L86 24 L84 31 L82 24 L75 22 Z" fill="#ffd624" stroke="#172e6b" stroke-width="1.6"/>`;
  }

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">
      <!-- Floppy cel-shaded ears -->
      <ellipse cx="25" cy="28" rx="9.5" ry="19" transform="rotate(-26 25 28)" fill="#ffd624" stroke="#172e6b" stroke-width="3.6"/>
      <ellipse cx="75" cy="28" rx="9.5" ry="19" transform="rotate(26 75 28)" fill="#ffd624" stroke="#172e6b" stroke-width="3.6"/>
      <!-- Plump Puyo-style body -->
      <path d="M16 64 C16 36 28 24 50 24 C72 24 84 36 84 64 C84 82 70 89 50 89 C30 89 16 82 16 64 Z"
            fill="#ffd624" stroke="#172e6b" stroke-width="3.8"/>
      <!-- Crisp cel shadow band along lower rim -->
      <path d="M21 71 C26 83 38 86 50 86 C62 86 74 83 79 71 C74 78 62 81 50 81 C38 81 26 78 21 71 Z"
            fill="#e8a700"/>
      <!-- Forehead ruby gem -->
      <path d="M50 30 L56 37 L50 44 L44 37 Z" fill="#ff3d5a" stroke="#172e6b" stroke-width="2.2"/>
      <!-- Flat anime shine -->
      <ellipse cx="34" cy="36" rx="8.5" ry="4.2" transform="rotate(-22 34 36)" fill="#ffffff" opacity="0.85"/>
      ${blush}
      ${eyes}
      ${mouth}
      ${extra}
    </svg>
  `;
}

export class ParticleSystem {
  constructor() {
    this.items = [];
  }

  spawnBurst(cx, cy, color, count = 9) {
    const pal = PALETTE[color] || PALETTE[YELLOW];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = 75 + Math.random() * 145;
      this.items.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 50,
        size: 4 + Math.random() * 5.2,
        color: i % 2 === 0 ? pal.fill : pal.hi,
        star: i % 2 === 0,
        life: 0,
        maxLife: 380 + Math.random() * 220,
      });
    }
  }

  updateAndDraw(ctx, dtMs) {
    if (this.items.length === 0) return;
    const dt = dtMs / 1000;
    const next = [];
    ctx.save();
    for (const p of this.items) {
      p.life += dtMs;
      if (p.life >= p.maxLife) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 360 * dt;
      const alpha = 1 - p.life / p.maxLife;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.strokeStyle = "#172e6b";
      ctx.lineWidth = 1.4;
      if (p.star) {
        drawFourPointStar(ctx, p.x, p.y, p.size * (0.75 + 0.35 * alpha));
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      next.push(p);
    }
    ctx.restore();
    this.items = next;
  }
}

function drawFourPointStar(ctx, cx, cy, r) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx, cy, cx + r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy + r);
  ctx.quadraticCurveTo(cx, cy, cx - r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy - r);
  ctx.fill();
}

/**
 * Traces the iconic plump flat-bottomed Puyo Puyo pudding silhouette centered at (0,0)!
 */
function tracePuyoSilhouette(ctx, r) {
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.94);
  ctx.bezierCurveTo(r * 0.62, -r * 0.94, r * 1.04, -r * 0.35, r * 1.0, r * 0.34);
  ctx.bezierCurveTo(r * 0.96, r * 0.84, r * 0.56, r * 0.96, 0, r * 0.96);
  ctx.bezierCurveTo(-r * 0.56, r * 0.96, -r * 0.96, r * 0.84, -r * 1.0, r * 0.34);
  ctx.bezierCurveTo(-r * 1.04, -r * 0.35, -r * 0.62, -r * 0.94, 0, -r * 0.94);
  ctx.closePath();
}

export function drawPuyoCell(ctx, cx, cy, size, color, opts = {}) {
  const pal = PALETTE[color];
  if (!pal) return;
  const r = size * 0.44;
  const alpha = opts.alpha ?? 1;
  const cells = opts.cells;
  const bx = opts.bx;
  const by = opts.by;
  const sx = opts.scaleX ?? 1;
  const sy = opts.scaleY ?? 1;
  const nowMs = opts.nowMs ?? 0;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Authentic cel-shaded gooey jelly bridges connecting same-color orthogonal neighbors!
  if (cells && color >= RED && color <= YELLOW && by !== undefined && by < VISIBLE_ROWS) {
    const bw = r * 1.05;
    const outlineW = Math.max(2, size * 0.08);

    const drawBridge = (x1, y1, w, h) => {
      ctx.fillStyle = pal.rim;
      ctx.fillRect(x1 - outlineW * 0.35, y1 - outlineW * 0.35, w + outlineW * 0.7, h + outlineW * 0.7);
      ctx.fillStyle = pal.fill;
      ctx.fillRect(x1, y1, w, h);
    };

    if (bx + 1 < COLS && boardGet(cells, bx + 1, by) === color) {
      drawBridge(cx, cy - bw * 0.44, size * 0.55, bw * 0.88);
    }
    if (bx - 1 >= 0 && boardGet(cells, bx - 1, by) === color) {
      drawBridge(cx - size * 0.55, cy - bw * 0.44, size * 0.55, bw * 0.88);
    }
    if (by + 1 < VISIBLE_ROWS && boardGet(cells, bx, by + 1) === color) {
      drawBridge(cx - bw * 0.44, cy - size * 0.55, bw * 0.88, size * 0.55);
    }
    if (by - 1 >= 0 && boardGet(cells, bx, by - 1) === color) {
      drawBridge(cx - bw * 0.44, cy, bw * 0.88, size * 0.55);
    }
  }

  // Springy landing squish anchored near bottom edge
  ctx.translate(cx, cy + r * 0.92 * (1 - sy));
  ctx.scale(sx, sy);

  // Plump Puyo cel-shaded body
  tracePuyoSilhouette(ctx, r);
  ctx.fillStyle = color === GARBAGE ? "rgba(224, 240, 255, 0.86)" : pal.fill;
  ctx.fill();

  // Crisp flat anime crescent shadow along the bottom inside silhouette
  ctx.save();
  tracePuyoSilhouette(ctx, r * 0.95);
  ctx.clip();
  ctx.beginPath();
  ctx.arc(0, r * 0.98, r * 1.12, Math.PI, 0, false);
  ctx.fillStyle = pal.shade;
  ctx.globalAlpha = alpha * (color === GARBAGE ? 0.55 : 0.75);
  ctx.fill();
  ctx.restore();

  // Thick cel-shaded outer ink stroke
  tracePuyoSilhouette(ctx, r);
  ctx.lineWidth = Math.max(1.8, size * 0.075);
  ctx.strokeStyle = pal.rim;
  ctx.stroke();

  // Sharp anime glossy crescent highlight on upper-left dome
  ctx.beginPath();
  ctx.ellipse(-r * 0.34, -r * 0.44, r * 0.25, r * 0.13, -0.55, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-r * 0.56, -r * 0.2, r * 0.08, 0, Math.PI * 2);
  ctx.fill();

  if (color === GARBAGE) {
    // Classic worried translucent Ojama Puyo expression!
    ctx.strokeStyle = "#3f5885";
    ctx.lineWidth = Math.max(1.5, size * 0.055);
    ctx.lineCap = "round";
    for (const dir of [-1, 1]) {
      const ex = dir * r * 0.32;
      ctx.beginPath();
      ctx.arc(ex, 0, r * 0.2, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ex, r * 0.02, r * 0.07, 0, Math.PI * 2);
      ctx.fillStyle = "#3f5885";
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(0, r * 0.42, r * 0.14, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (opts.colorblind) {
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#172e6b";
    ctx.lineWidth = 1.8;
    const sr = r * 0.42;
    ctx.beginPath();
    if (color === RED) {
      ctx.arc(0, r * 0.08, sr * 0.82, 0, Math.PI * 2);
    } else if (color === GREEN) {
      ctx.rect(-sr * 0.72, -sr * 0.65, sr * 1.44, sr * 1.44);
    } else if (color === BLUE) {
      ctx.moveTo(0, -sr * 0.92);
      ctx.lineTo(sr, r * 0.06);
      ctx.lineTo(0, sr * 1.02);
      ctx.lineTo(-sr, r * 0.06);
      ctx.closePath();
    } else if (color === YELLOW) {
      ctx.moveTo(0, -sr * 0.92);
      ctx.lineTo(sr * 0.96, sr * 0.82);
      ctx.lineTo(-sr * 0.96, sr * 0.82);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  } else if (!opts.minimal) {
    // Classic Puyo Puyo Tsu / PPT color-distinct anime eyes!
    const hash = ((bx ?? 1) * 73 + (by ?? 2) * 199 + color * 37) % 4400;
    const blinking = (nowMs + hash) % 4400 > 4270;
    const panicked = opts.panicked;
    const eyeY = -r * 0.02;

    if (blinking && !panicked) {
      ctx.strokeStyle = "#172e6b";
      ctx.lineWidth = Math.max(1.8, size * 0.06);
      ctx.lineCap = "round";
      for (const dir of [-1, 1]) {
        const ex = dir * r * 0.32;
        ctx.beginPath();
        ctx.moveTo(ex - r * 0.18, eyeY);
        ctx.quadraticCurveTo(ex, eyeY - r * 0.16, ex + r * 0.18, eyeY);
        ctx.stroke();
      }
    } else {
      for (const dir of [-1, 1]) {
        const ex = dir * r * 0.32;
        const rx = color === GREEN ? r * 0.25 : r * 0.22;
        const ry = panicked ? r * 0.3 : color === BLUE ? r * 0.27 : color === YELLOW ? r * 0.21 : r * 0.26;
        const tilt = color === YELLOW ? dir * -0.22 : color === RED ? dir * 0.14 : 0;

        ctx.save();
        ctx.translate(ex, eyeY);
        ctx.rotate(tilt);

        // Crisp white eye sclera with dark ink rim
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = Math.max(1.2, size * 0.04);
        ctx.strokeStyle = pal.rim;
        ctx.stroke();

        // Pupil looking playfully toward center
        const pr = panicked ? rx * 0.38 : rx * 0.56;
        ctx.beginPath();
        ctx.arc(-dir * rx * 0.14, ry * 0.08, pr, 0, Math.PI * 2);
        ctx.fillStyle = "#132048";
        ctx.fill();

        // Anime sparkle catchlight
        ctx.beginPath();
        ctx.arc(-dir * rx * 0.22, -ry * 0.2, pr * 0.42, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();

        ctx.restore();
      }
    }

    if (panicked) {
      ctx.beginPath();
      ctx.ellipse(0, r * 0.42, r * 0.14, r * 0.18, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#172e6b";
      ctx.fill();
    }
  }

  ctx.restore();
}

export function renderBoard(canvas, state) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const S = W / COLS;
  const nowMs = state.nowMs || 0;

  ctx.clearRect(0, 0, W, H);

  // Classic Puyo Puyo Champions tournament cobalt checkered board well (maximum color pop!)
  for (let row = 0; row < DISPLAY_ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      if (row === 0) {
        // 13th ghost row tinted light slate-sky band
        ctx.fillStyle = (row + col) % 2 === 0 ? "#243a73" : "#2b4382";
      } else {
        ctx.fillStyle = (row + col) % 2 === 0 ? "#13224a" : "#182b5c";
      }
      ctx.fillRect(col * S, row * S, S, S);
    }
  }

  // Crisp bright ceiling divider below 13th ghost row
  ctx.strokeStyle = "#ffd624";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(0, S);
  ctx.lineTo(W, S);
  ctx.stroke();
  ctx.setLineDash([]);

  // Live "TOSS RIGHT ->" arcade lane highlight over Cols 4-6 when RNG deals off-colors!
  if (state.throwToSide && !state.isOpponent) {
    const lanePulse = 0.13 + 0.07 * Math.sin(nowMs * 0.007);
    ctx.save();
    ctx.fillStyle = `rgba(255, 214, 36, ${lanePulse})`;
    ctx.fillRect(3 * S, S, 3 * S, H - S);
    ctx.strokeStyle = "#ffd624";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([7, 4]);
    ctx.beginPath();
    ctx.moveTo(3 * S, S);
    ctx.lineTo(3 * S, H);
    ctx.stroke();
    ctx.setLineDash([]);

    // Bold comic sticker pill over Cols 4-6
    ctx.fillStyle = "#ffd624";
    ctx.strokeStyle = "#172e6b";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(3 * S + 8, S + 8, 3 * S - 16, 26, 99);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#172e6b";
    ctx.font = `900 ${Math.round(S * 0.25)}px "Segoe UI Rounded", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("TOSS RIGHT →", 4.5 * S, S + 21);
    ctx.restore();
  }

  // Crisp column numbers at bottom (1..6)
  ctx.fillStyle = "rgba(255, 255, 255, 0.42)";
  ctx.font = `900 ${Math.round(S * 0.25)}px "Segoe UI Rounded", sans-serif`;
  ctx.textAlign = "center";
  for (let x = 0; x < COLS; x++) {
    ctx.fillText(String(x + 1), x * S + S * 0.5, H - 3);
  }

  // Iconic bold red Puyo Puyo X at Column 3 Row 12!
  {
    const dx = 2 * S + S * 0.5;
    const dy = S + S * 0.5;
    const pulseX = 0.78 + 0.22 * Math.sin(nowMs * 0.006);
    const xr = S * 0.25;
    ctx.save();
    ctx.globalAlpha = pulseX;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(5.5, S * 0.16);
    ctx.beginPath();
    ctx.moveTo(dx - xr, dy - xr);
    ctx.lineTo(dx + xr, dy + xr);
    ctx.moveTo(dx + xr, dy - xr);
    ctx.lineTo(dx - xr, dy + xr);
    ctx.stroke();

    ctx.strokeStyle = "#ff3d5a";
    ctx.lineWidth = Math.max(3, S * 0.09);
    ctx.stroke();
    ctx.restore();
  }

  // Color-Adaptive GTR Blueprint Circles (tints to YOUR own chosen Hook & Trigger colors!)
  if (state.showGtrOverlay && !state.isOpponent) {
    const gtr = state.diagnosis?.gtr;
    const hookCol = gtr?.hook_color ? PALETTE[gtr.hook_color]?.hi : "rgba(128, 200, 255, 0.85)";
    const trigCol = gtr?.trigger_color ? PALETTE[gtr.trigger_color]?.hi : "rgba(255, 130, 152, 0.88)";
    const cushCol = gtr?.cushion_color ? PALETTE[gtr.cushion_color]?.hi : "rgba(255, 224, 92, 0.78)";
    const seatCol = "rgba(220, 232, 255, 0.65)";

    const gtrSlots = [
      { x: 0, y: 0, sym: "SOCK", color: hookCol },
      { x: 1, y: 0, sym: "SOCK", color: hookCol },
      { x: 2, y: 0, sym: "SEAT", color: seatCol },
      { x: 1, y: 2, sym: "SOCK", color: hookCol },
      { x: 2, y: 1, sym: "SOCK", color: hookCol },
      { x: 0, y: 1, sym: "FOOT", color: trigCol },
      { x: 1, y: 1, sym: "FOOT", color: trigCol },
      { x: 0, y: 2, sym: "FOOT", color: trigCol },
      { x: 0, y: 3, sym: "CUSH", color: cushCol },
      { x: 1, y: 3, sym: "CUSH", color: cushCol },
      { x: 0, y: 4, sym: "4TH", color: trigCol },
    ];
    ctx.save();
    for (const slot of gtrSlots) {
      if (boardGet(state.cells, slot.x, slot.y) !== EMPTY) continue;
      const sx = slot.x * S + S * 0.5;
      const sy = (12 - slot.y) * S + S * 0.5;
      ctx.strokeStyle = slot.color;
      ctx.globalAlpha = 0.72;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(sx, sy, S * 0.39, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = slot.color;
      ctx.font = `900 ${Math.round(S * 0.19)}px "Segoe UI Rounded", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(slot.sym, sx, sy);
    }
    ctx.restore();
  }

  // Placed board Puyos with authentic squish bounce & tall-stack jiggle!
  const cells = state.cells;
  const flashSet = state.flashSet || null;
  const bounceAge = state.lastBounceMs ? nowMs - state.lastBounceMs : 9999;
  const bounceFactor =
    bounceAge < 290 ? Math.sin((bounceAge / 290) * Math.PI * 2) * (1 - bounceAge / 290) * 0.16 : 0;

  for (let x = 0; x < COLS; x++) {
    const ch = colHeight(cells, x);
    const colPanicked = ch >= 9;
    for (let y = 0; y <= GHOST_ROW; y++) {
      const c = boardGet(cells, x, y);
      if (c === EMPTY) continue;
      const wobble = colPanicked ? Math.sin(nowMs * 0.028 + x * 2 + y) * 1.5 : 0;
      const cx = x * S + S * 0.5 + wobble;
      const cy = (12 - y) * S + S * 0.5;
      const isGhostRow = y === GHOST_ROW;

      drawPuyoCell(ctx, cx, cy, S, c, {
        cells,
        bx: x,
        by: y,
        alpha: isGhostRow ? 0.7 : 1,
        colorblind: state.colorblind,
        scaleX: 1 + bounceFactor,
        scaleY: 1 - bounceFactor,
        nowMs,
        panicked: colPanicked && !state.isOpponent,
      });

      if (flashSet && flashSet.has(`${x},${y}`)) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, S * 0.48, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Sparkling Fire Trigger & Key Puyo Badges
  const pulse = 0.78 + 0.22 * Math.sin(nowMs * 0.008);
  if (state.showKeyBadges && state.diagnosis && !state.isOpponent) {
    const diag = state.diagnosis;

    if (diag.best_trigger && diag.best_trigger.chains >= 2) {
      const bt = diag.best_trigger;
      const tx = bt.col * S + S * 0.5;
      const ty = (12 - bt.row) * S + S * 0.5;
      const pal = PALETTE[bt.color];
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = pal ? pal.fill : "#ff3d5a";
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.roundRect(bt.col * S + 4, (12 - bt.row) * S + S * 0.25, S - 8, S * 0.5, 99);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = bt.color === YELLOW ? "#172e6b" : "#ffffff";
      ctx.font = `900 ${Math.round(S * 0.25)}px "Segoe UI Rounded", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`🔥${bt.chains}`, tx, ty);
      ctx.restore();
    }

    for (const kp of (diag.key_opportunities || []).slice(0, 2)) {
      const kx = kp.col * S + S * 0.5;
      const ky = (12 - kp.row) * S + S * 0.5;
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = "#ffd624";
      ctx.strokeStyle = "#172e6b";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.roundRect(kp.col * S + 4, (12 - kp.row) * S + S * 0.25, S - 8, S * 0.5, 99);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#172e6b";
      ctx.font = `900 ${Math.round(S * 0.22)}px "Segoe UI Rounded", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("KEY!", kx, ky);
      ctx.restore();
    }
  }

  // Sparkling Coach Hint Ghost
  if (state.hintGhost && state.activePair && !state.isOpponent) {
    const { col, rot } = state.hintGhost;
    const landing = computeGhostLanding(cells, col, rot);
    if (landing) {
      const [ax, ay, cx, cy] = landing;
      ctx.save();
      ctx.globalAlpha = 0.6 + 0.25 * pulse;
      drawPuyoCell(ctx, ax * S + S * 0.5, (12 - ay) * S + S * 0.5, S, state.activePair.axis, {
        alpha: 0.62,
        colorblind: state.colorblind,
        nowMs,
      });
      drawPuyoCell(ctx, cx * S + S * 0.5, (12 - cy) * S + S * 0.5, S, state.activePair.child, {
        alpha: 0.62,
        colorblind: state.colorblind,
        nowMs,
      });
      ctx.strokeStyle = "#ffd624";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(ax * S + S * 0.5, (12 - ay) * S + S * 0.5, S * 0.46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx * S + S * 0.5, (12 - cy) * S + S * 0.5, S * 0.46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Active Falling Pair + Ghost Landing Preview
  if (state.activePiece && !state.animatingChain && !state.previewMode) {
    const p = state.activePiece;
    const landing = computeGhostLanding(cells, p.x, p.rot);
    if (landing) {
      const [gax, gay, gcx, gcy] = landing;
      drawPuyoCell(ctx, gax * S + S * 0.5, (12 - gay) * S + S * 0.5, S, p.axis, {
        alpha: 0.3,
        colorblind: state.colorblind,
        minimal: true,
      });
      drawPuyoCell(ctx, gcx * S + S * 0.5, (12 - gcy) * S + S * 0.5, S, p.child, {
        alpha: 0.3,
        colorblind: state.colorblind,
        minimal: true,
      });
    }

    const [offX, offY] = rotOffset(p.rot);
    const axisPx = p.x * S + S * 0.5;
    const axisPy = (12 - p.y) * S + S * 0.5;
    const childPx = (p.x + offX) * S + S * 0.5;
    const childPy = (12 - (p.y + offY)) * S + S * 0.5;

    drawPuyoCell(ctx, axisPx, axisPy, S, p.axis, { colorblind: state.colorblind, nowMs });
    // Classic subtle white pivot ring around the axis puyo
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(axisPx, axisPy, S * 0.48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawPuyoCell(ctx, childPx, childPy, S, p.child, { colorblind: state.colorblind, nowMs });
  }

  if (state.particles) {
    state.particles.updateAndDraw(ctx, state.dtMs || 16);
  }
}

export function renderMiniBoard(canvas, cells, colorblind = false) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const rowsToShow = 9;
  const S = Math.min(W / COLS, H / rowsToShow);
  const ox = (W - S * COLS) * 0.5;
  const oy = H - S * rowsToShow;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#13224a";
  ctx.fillRect(0, 0, W, H);

  for (let y = 0; y < rowsToShow; y++) {
    for (let x = 0; x < COLS; x++) {
      if ((x + y) % 2 === 1) {
        ctx.fillStyle = "#182b5c";
        ctx.fillRect(ox + x * S, oy + (rowsToShow - 1 - y) * S, S, S);
      }
      const c = boardGet(cells, x, y);
      if (c === EMPTY) continue;
      drawPuyoCell(ctx, ox + x * S + S * 0.5, oy + (rowsToShow - 1 - y) * S + S * 0.5, S, c, {
        cells,
        bx: x,
        by: y,
        minimal: true,
        colorblind,
      });
    }
  }
}

export function renderNextPair(canvas, pair, colorblind = false) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!pair) return;
  const S = Math.min(canvas.width * 0.86, canvas.height * 0.46);
  const cx = canvas.width * 0.5;
  drawPuyoCell(ctx, cx, canvas.height * 0.28, S, pair.child, { colorblind });
  drawPuyoCell(ctx, cx, canvas.height * 0.72, S, pair.axis, { colorblind });
}

export function renderNuisanceTray(el, count) {
  el.innerHTML = "";
  if (!count || count <= 0) {
    el.innerHTML = `<span style="font-size:11px;color:#37508c;font-weight:900;">CLEAR!</span>`;
    return;
  }
  let rem = count;
  const tiers = [
    { val: 720, cls: "nuis-crown", txt: "♛" },
    { val: 360, cls: "nuis-moon", txt: "☾" },
    { val: 180, cls: "nuis-star", txt: "★" },
    { val: 30, cls: "nuis-rock", txt: "R" },
    { val: 6, cls: "nuis-large", txt: "" },
    { val: 1, cls: "nuis-small", txt: "" },
  ];
  let shown = 0;
  for (const t of tiers) {
    while (rem >= t.val && shown < 8) {
      const span = document.createElement("span");
      span.className = `nuis-icon ${t.cls}`;
      span.textContent = t.txt;
      el.appendChild(span);
      rem -= t.val;
      shown++;
    }
  }
  const num = document.createElement("span");
  num.style.marginLeft = "4px";
  num.style.fontWeight = "900";
  num.style.color = "#b81a34";
  num.textContent = `${count}`;
  el.appendChild(num);
}

export function rotOffset(rot) {
  switch (rot) {
    case 0: return [0, 1];
    case 1: return [1, 0];
    case 2: return [0, -1];
    case 3: return [-1, 0];
    default: return [0, 1];
  }
}

export function computeGhostLanding(cells, col, rot) {
  if (rot === 0) {
    if (col < 0 || col >= COLS) return null;
    const h = colHeight(cells, col);
    return [col, Math.min(h, GHOST_ROW), col, Math.min(h + 1, GHOST_ROW)];
  }
  if (rot === 2) {
    if (col < 0 || col >= COLS) return null;
    const h = colHeight(cells, col);
    return [col, Math.min(h + 1, GHOST_ROW), col, Math.min(h, GHOST_ROW)];
  }
  if (rot === 1) {
    if (col < 0 || col + 1 >= COLS) return null;
    const h0 = colHeight(cells, col);
    const h1 = colHeight(cells, col + 1);
    return [col, Math.min(h0, GHOST_ROW), col + 1, Math.min(h1, GHOST_ROW)];
  }
  if (rot === 3) {
    if (col <= 0 || col >= COLS) return null;
    const h0 = colHeight(cells, col);
    const h1 = colHeight(cells, col - 1);
    return [col, Math.min(h0, GHOST_ROW), col - 1, Math.min(h1, GHOST_ROW)];
  }
  return null;
}

/**
 * Authentic Sunny Cel-Shaded SEGA Puyo Puyo Sky Backdrop:
 * Cerulean sky, spinning pastel sunburst rays, drifting fluffy clouds & playful bouncing teardrop Puyos!
 */
export class GameBackdropRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.clouds = [];
    this.floaters = [];
    this.resize();
    this.seedEntities();
  }

  resize() {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  }

  seedEntities() {
    const W = this.canvas.width || 1280;
    const H = this.canvas.height || 820;
    this.clouds = Array.from({ length: 7 }, (_, i) => ({
      x: (W / 6) * i + Math.random() * 80,
      y: 70 + (i % 4) * (H * 0.2),
      scale: 0.75 + (i % 3) * 0.32,
      speed: 10 + (i % 3) * 6,
    }));
    this.floaters = Array.from({ length: 12 }, (_, i) => ({
      x: Math.random() * W,
      y: Math.random() * H,
      size: 38 + (i % 3) * 14,
      color: (i % 4) + 1,
      vx: (Math.random() - 0.5) * 14,
      vy: -16 - Math.random() * 18,
      phase: Math.random() * Math.PI * 2,
    }));
  }

  drawCloud(ctx, x, y, s) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    // Soft pale-blue underside cel shadow
    ctx.fillStyle = "#c9edff";
    ctx.beginPath();
    ctx.arc(-36, 12, 26, 0, Math.PI * 2);
    ctx.arc(0, 8, 34, 0, Math.PI * 2);
    ctx.arc(38, 12, 25, 0, Math.PI * 2);
    ctx.fill();

    // Crisp fluffy white top puffs
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(-36, 5, 25, 0, Math.PI * 2);
    ctx.arc(-6, -4, 34, 0, Math.PI * 2);
    ctx.arc(28, 2, 28, 0, Math.PI * 2);
    ctx.arc(44, 9, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  render(nowMs, dtMs, isTitleScreen = false) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const dt = dtMs / 1000;

    // 1. Bright sunny Puyo Puyo sky gradient!
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#2aa8ff");
    sky.addColorStop(0.55, "#74d8ff");
    sky.addColorStop(1, "#d9f7ff");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // 2. Gentle spinning pastel arcade sunburst rays!
    ctx.save();
    ctx.translate(W * 0.5, isTitleScreen ? H * 0.36 : H * 0.5);
    ctx.rotate(nowMs * 0.00018);
    const rayCount = 16;
    const maxR = Math.hypot(W, H);
    ctx.fillStyle = isTitleScreen ? "rgba(255, 255, 255, 0.16)" : "rgba(255, 255, 255, 0.1)";
    for (let i = 0; i < rayCount; i++) {
      const a0 = (i * 2 * Math.PI) / rayCount;
      const a1 = a0 + Math.PI / rayCount;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, maxR, a0, a1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 3. Soft diagonal pastel polka dots (classic SEGA Puyo wallpaper texture!)
    ctx.save();
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    const dotStep = 56;
    for (let y = 20; y < H; y += dotStep) {
      const shift = (Math.floor(y / dotStep) % 2) * (dotStep * 0.5);
      for (let x = shift; x < W; x += dotStep) {
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    // 4. Fluffy drifting cel-shaded clouds
    for (const c of this.clouds) {
      c.x += c.speed * dt;
      if (c.x > W + 120) c.x = -120;
      this.drawCloud(ctx, c.x, c.y, c.scale);
    }

    // 5. Rolling green pastel hills ribbon along bottom horizon!
    ctx.save();
    ctx.fillStyle = "#5ed684";
    ctx.strokeStyle = "#172e6b";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-20, H + 10);
    ctx.quadraticCurveTo(W * 0.25, H - 72, W * 0.52, H - 28);
    ctx.quadraticCurveTo(W * 0.78, H + 8, W + 20, H - 56);
    ctx.lineTo(W + 20, H + 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 6. Cheerful bouncing teardrop Puyos drifting happily in the sky!
    const alpha = isTitleScreen ? 0.85 : 0.32;
    for (const fl of this.floaters) {
      fl.x += (fl.vx + Math.sin(nowMs * 0.0014 + fl.phase) * 12) * dt;
      fl.y += fl.vy * dt;
      if (fl.y < -fl.size) {
        fl.y = H + fl.size;
        fl.x = Math.random() * W;
      }
      if (fl.x < -fl.size) fl.x = W + fl.size;
      if (fl.x > W + fl.size) fl.x = -fl.size;

      drawPuyoCell(ctx, fl.x, fl.y, fl.size, fl.color, { alpha, nowMs });
    }
  }
}
