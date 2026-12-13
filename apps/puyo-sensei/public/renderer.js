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
  [RED]: { fill: "#ff4d6d", deep: "#cc2244", rim: "#961430", hi: "#ffb3c1", glow: "rgba(255,77,109,0.5)", name: "Red" },
  [GREEN]: { fill: "#2cd488", deep: "#189e60", rim: "#0f7344", hi: "#a8f7d1", glow: "rgba(44,212,136,0.5)", name: "Green" },
  [BLUE]: { fill: "#3da5ff", deep: "#1d74db", rim: "#14519c", hi: "#b3dcff", glow: "rgba(61,165,255,0.5)", name: "Blue" },
  [YELLOW]: { fill: "#ffd23f", deep: "#d99d14", rim: "#9e6d06", hi: "#fff1ad", glow: "rgba(255,210,63,0.55)", name: "Yellow" },
  [GARBAGE]: { fill: "#c6d2eb", deep: "#8d9ec2", rim: "#637294", hi: "#ffffff", glow: "rgba(210,224,255,0.4)", name: "Garbage" },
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
 * Cute expressive Puyo Coach mascot SVG (Carbuncle-inspired golden star-jelly buddy!)
 * moods: "happy" | "sparkle" | "thinking" | "sweat" | "cheer"
 */
export function renderMascotSvg(mood = "happy", size = 96) {
  const blush = `<ellipse cx="33" cy="64" rx="6" ry="3.5" fill="#ff7d9b" opacity="0.72"/><ellipse cx="67" cy="64" rx="6" ry="3.5" fill="#ff7d9b" opacity="0.72"/>`;

  let eyes = "";
  let mouth = "";
  let extra = "";

  if (mood === "sparkle" || mood === "cheer") {
    eyes = `
      <path d="M31 53 L36 47 L41 53 L36 59 Z" fill="#1d1b38"/>
      <circle cx="35" cy="51" r="2" fill="#fff"/>
      <path d="M59 53 L64 47 L69 53 L64 59 Z" fill="#1d1b38"/>
      <circle cx="63" cy="51" r="2" fill="#fff"/>
    `;
    mouth = `<path d="M43 62 Q50 72 57 62 Z" fill="#ff5778" stroke="#1d1b38" stroke-width="2" stroke-linejoin="round"/>`;
    extra = `
      <path d="M16 24 L19 16 L22 24 L30 27 L22 30 L19 38 L16 30 L8 27 Z" fill="#fff1a8"/>
      <path d="M82 18 L84 12 L86 18 L92 20 L86 22 L84 28 L82 22 L76 20 Z" fill="#7ef7be"/>
    `;
  } else if (mood === "sweat") {
    eyes = `
      <path d="M31 50 L41 55 M41 50 L31 55" stroke="#1d1b38" stroke-width="3" stroke-linecap="round"/>
      <path d="M59 50 L69 55 M69 50 L59 55" stroke="#1d1b38" stroke-width="3" stroke-linecap="round"/>
    `;
    mouth = `<path d="M44 65 Q50 60 56 65" fill="none" stroke="#1d1b38" stroke-width="2.6" stroke-linecap="round"/>`;
    extra = `<path d="M77 36 Q83 45 77 50 Q71 45 77 36 Z" fill="#73c5ff" stroke="#1d74db" stroke-width="1.5"/>`;
  } else if (mood === "thinking") {
    eyes = `
      <circle cx="36" cy="52" r="5" fill="#1d1b38"/><circle cx="38" cy="50" r="2" fill="#fff"/>
      <circle cx="64" cy="52" r="5" fill="#1d1b38"/><circle cx="66" cy="50" r="2" fill="#fff"/>
    `;
    mouth = `<ellipse cx="52" cy="64" rx="4" ry="3.2" fill="#ff5778"/>`;
    extra = `<text x="77" y="34" font-size="18" font-weight="900" fill="#fff1a8">?</text>`;
  } else {
    // happy default
    eyes = `
      <ellipse cx="36" cy="53" rx="5.2" ry="6" fill="#1d1b38"/><circle cx="34.5" cy="50.5" r="2.2" fill="#fff"/>
      <ellipse cx="64" cy="53" rx="5.2" ry="6" fill="#1d1b38"/><circle cx="62.5" cy="50.5" r="2.2" fill="#fff"/>
    `;
    mouth = `<path d="M43 62 Q50 69 57 62" fill="none" stroke="#1d1b38" stroke-width="2.8" stroke-linecap="round"/>`;
    extra = `<path d="M80 22 L82 16 L84 22 L90 24 L84 26 L82 32 L80 26 L74 24 Z" fill="#fff1a8"/>`;
  }

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <radialGradient id="pb-${mood}" cx="38%" cy="30%" r="68%">
          <stop offset="0%" stop-color="#fff4ad"/>
          <stop offset="55%" stop-color="#ffd23f"/>
          <stop offset="100%" stop-color="#f09c1f"/>
        </radialGradient>
      </defs>
      <!-- Cute floppy ears -->
      <ellipse cx="26" cy="28" rx="9" ry="18" transform="rotate(-24 26 28)" fill="url(#pb-${mood})" stroke="#8f5a08" stroke-width="3"/>
      <ellipse cx="74" cy="28" rx="9" ry="18" transform="rotate(24 74 28)" fill="url(#pb-${mood})" stroke="#8f5a08" stroke-width="3"/>
      <!-- Plump jelly body -->
      <path d="M18 62 C18 36 30 24 50 24 C70 24 82 36 82 62 C82 80 68 88 50 88 C32 88 18 80 18 62 Z"
            fill="url(#pb-${mood})" stroke="#8f5a08" stroke-width="3.2"/>
      <!-- Forehead ruby gem -->
      <path d="M50 31 L55 37 L50 43 L45 37 Z" fill="#ff4d6d" stroke="#8c1630" stroke-width="1.6"/>
      <!-- Specular jelly shine -->
      <ellipse cx="35" cy="36" rx="9" ry="4.5" transform="rotate(-22 35 36)" fill="#ffffff" opacity="0.62"/>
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

  spawnBurst(cx, cy, color, count = 8) {
    const pal = PALETTE[color] || PALETTE[YELLOW];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const speed = 70 + Math.random() * 140;
      this.items.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 45,
        size: 3.5 + Math.random() * 5,
        color: i % 2 === 0 ? pal.fill : pal.hi,
        star: i % 3 === 0,
        life: 0,
        maxLife: 380 + Math.random() * 240,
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
      p.vy += 340 * dt;
      const alpha = 1 - p.life / p.maxLife;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      if (p.star) {
        drawFourPointStar(ctx, p.x, p.y, p.size * (0.7 + 0.4 * alpha));
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
        ctx.fill();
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

  // Jelly connector bridges to adjacent same-color neighbors
  if (cells && color >= RED && color <= YELLOW && by !== undefined && by < VISIBLE_ROWS) {
    ctx.fillStyle = pal.fill;
    const bridge = r * 0.92;
    if (bx + 1 < COLS && boardGet(cells, bx + 1, by) === color) {
      ctx.fillRect(cx, cy - bridge * 0.5, size * 0.54, bridge);
    }
    if (bx - 1 >= 0 && boardGet(cells, bx - 1, by) === color) {
      ctx.fillRect(cx - size * 0.54, cy - bridge * 0.5, size * 0.54, bridge);
    }
    if (by + 1 < VISIBLE_ROWS && boardGet(cells, bx, by + 1) === color) {
      ctx.fillRect(cx - bridge * 0.5, cy - size * 0.54, bridge, size * 0.54);
    }
    if (by - 1 >= 0 && boardGet(cells, bx, by - 1) === color) {
      ctx.fillRect(cx - bridge * 0.5, cy, bridge, size * 0.54);
    }
  }

  // Apply gentle landing squish around bottom edge of blob
  ctx.translate(cx, cy + r * (1 - sy));
  ctx.scale(sx, sy);

  // Glossy shaded jelly gradient
  const grad = ctx.createRadialGradient(-r * 0.28, -r * 0.34, r * 0.12, 0, 0, r * 1.05);
  grad.addColorStop(0, pal.hi);
  grad.addColorStop(0.35, pal.fill);
  grad.addColorStop(1, pal.deep);

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.6, size * 0.065);
  ctx.strokeStyle = pal.rim;
  ctx.stroke();

  // Candy top highlight
  ctx.beginPath();
  ctx.ellipse(-r * 0.3, -r * 0.38, r * 0.27, r * 0.15, -0.45, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
  ctx.fill();

  if (color === GARBAGE) {
    // Glassy Ojama jelly bubble
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.48, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(r * 0.14, r * 0.14, r * 0.16, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
    ctx.fill();
  } else if (opts.colorblind) {
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#141833";
    ctx.lineWidth = 1.6;
    const sr = r * 0.43;
    ctx.beginPath();
    if (color === RED) {
      ctx.arc(0, 1, sr * 0.82, 0, Math.PI * 2);
    } else if (color === GREEN) {
      ctx.rect(-sr * 0.72, -sr * 0.72, sr * 1.44, sr * 1.44);
    } else if (color === BLUE) {
      ctx.moveTo(0, -sr);
      ctx.lineTo(sr, 0);
      ctx.lineTo(0, sr);
      ctx.lineTo(-sr, 0);
      ctx.closePath();
    } else if (color === YELLOW) {
      ctx.moveTo(0, -sr);
      ctx.lineTo(sr * 0.95, sr * 0.82);
      ctx.lineTo(-sr * 0.95, sr * 0.82);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  } else if (!opts.minimal) {
    // Distinct charming Puyo faces with natural async blink!
    const hash = ((bx ?? 1) * 73 + (by ?? 2) * 199 + color * 37) % 4200;
    const blinkPhase = (nowMs + hash) % 4200;
    const blinking = blinkPhase > 4070;
    const panicked = opts.panicked;

    const er = r * 0.24;
    const eyeY = -r * 0.03;

    if (blinking && !panicked) {
      ctx.strokeStyle = "#181d38";
      ctx.lineWidth = Math.max(1.6, size * 0.055);
      ctx.lineCap = "round";
      for (const dir of [-1, 1]) {
        const ex = dir * r * 0.3;
        ctx.beginPath();
        ctx.moveTo(ex - er * 0.75, eyeY);
        ctx.quadraticCurveTo(ex, eyeY - er * 0.65, ex + er * 0.75, eyeY);
        ctx.stroke();
      }
    } else {
      for (const dir of [-1, 1]) {
        const ex = dir * r * 0.3;
        ctx.beginPath();
        ctx.ellipse(ex, eyeY, er, panicked ? er * 1.25 : er * 1.08, 0, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();

        const pr = panicked ? er * 0.38 : er * 0.56;
        ctx.beginPath();
        ctx.arc(ex + dir * er * 0.1, eyeY + er * 0.08, pr, 0, Math.PI * 2);
        ctx.fillStyle = "#171c36";
        ctx.fill();

        // Catchlight sparkle inside eye
        ctx.beginPath();
        ctx.arc(ex - er * 0.14, eyeY - er * 0.2, pr * 0.42, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
      }
    }

    // Subtle color-unique expression touch
    if (panicked) {
      ctx.beginPath();
      ctx.arc(0, r * 0.36, r * 0.13, 0, Math.PI * 2);
      ctx.fillStyle = "#171c36";
      ctx.fill();
    } else if (color === RED || color === YELLOW) {
      ctx.strokeStyle = "#171c36";
      ctx.lineWidth = Math.max(1.3, size * 0.042);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(0, r * 0.22, r * 0.16, 0.2, Math.PI - 0.2);
      ctx.stroke();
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

  // Cozy starlight arcade well gradient
  const wellGrad = ctx.createLinearGradient(0, 0, 0, H);
  wellGrad.addColorStop(0, "#171d42");
  wellGrad.addColorStop(1, "#0f132e");
  ctx.fillStyle = wellGrad;
  ctx.fillRect(0, 0, W, H);

  // 13th ghost row tinted header band
  ctx.fillStyle = "rgba(180, 124, 255, 0.14)";
  ctx.fillRect(0, 0, W, S);

  // Ghost row starry dashed divider
  ctx.strokeStyle = "rgba(255, 224, 102, 0.36)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(0, S);
  ctx.lineTo(W, S);
  ctx.stroke();
  ctx.setLineDash([]);

  // Soft alternating column stripes for easy visual column counting!
  for (let x = 0; x < COLS; x++) {
    if (x % 2 === 1) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.025)";
      ctx.fillRect(x * S, S, S, H - S);
    }
  }

  // Live "TOSS TO RIGHT ->" safe dump-zone glow on Columns 4-6 when RNG gives off-colors!
  if (state.throwToSide && !state.isOpponent) {
    const lanePulse = 0.08 + 0.06 * Math.sin(nowMs * 0.006);
    ctx.save();
    ctx.fillStyle = `rgba(255, 210, 63, ${lanePulse})`;
    ctx.fillRect(3 * S, S, 3 * S, H - S);
    ctx.strokeStyle = "rgba(255, 210, 63, 0.45)";
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(3 * S, S);
    ctx.lineTo(3 * S, H);
    ctx.stroke();
    ctx.setLineDash([]);

    // Floating ribbon label over Cols 4-6
    ctx.fillStyle = "rgba(38, 26, 2, 0.82)";
    ctx.beginPath();
    ctx.roundRect(3 * S + 10, S + 8, 3 * S - 20, 24, 99);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 210, 63, 0.72)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = "#ffe68a";
    ctx.font = `900 ${Math.round(S * 0.25)}px "Segoe UI Rounded", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("TOSS RIGHT →", 4.5 * S, S + 20);
    ctx.restore();
  }

  // Soft grid dots
  ctx.fillStyle = "rgba(174, 185, 230, 0.12)";
  for (let x = 1; x < COLS; x++) {
    for (let y = 2; y < DISPLAY_ROWS; y++) {
      ctx.beginPath();
      ctx.arc(x * S, y * S, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Friendly column numbers along floor
  ctx.fillStyle = "rgba(220, 227, 255, 0.42)";
  ctx.font = `800 ${Math.round(S * 0.25)}px "Segoe UI Rounded", sans-serif`;
  ctx.textAlign = "center";
  for (let x = 0; x < COLS; x++) {
    ctx.fillText(String(x + 1), x * S + S * 0.5, H - 3);
  }

  // Glowing animated Death Square X at Column 3 Row 12
  {
    const dx = 2 * S + S * 0.5;
    const dy = S + S * 0.5;
    const pulseX = 0.72 + 0.28 * Math.sin(nowMs * 0.005);
    const xr = S * 0.23;
    ctx.save();
    ctx.globalAlpha = pulseX;
    ctx.strokeStyle = "#ff5778";
    ctx.lineWidth = Math.max(2.6, S * 0.09);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(dx - xr, dy - xr);
    ctx.lineTo(dx + xr, dy + xr);
    ctx.moveTo(dx + xr, dy - xr);
    ctx.lineTo(dx - xr, dy + xr);
    ctx.stroke();
    ctx.restore();
  }

  // Soft glowing GTR blueprint bubbles (cute & welcoming instead of CAD boxes!)
  if (state.showGtrOverlay && !state.isOpponent) {
    const gtrSlots = [
      { x: 0, y: 0, sym: "◆", color: "rgba(61, 165, 255, 0.52)" },
      { x: 1, y: 0, sym: "◆", color: "rgba(61, 165, 255, 0.52)" },
      { x: 1, y: 2, sym: "◆", color: "rgba(61, 165, 255, 0.52)" },
      { x: 2, y: 1, sym: "◆", color: "rgba(61, 165, 255, 0.52)" },
      { x: 0, y: 1, sym: "★", color: "rgba(255, 87, 120, 0.56)" },
      { x: 1, y: 1, sym: "★", color: "rgba(255, 87, 120, 0.56)" },
      { x: 0, y: 2, sym: "★", color: "rgba(255, 87, 120, 0.56)" },
      { x: 0, y: 3, sym: "☁", color: "rgba(255, 210, 63, 0.45)" },
      { x: 1, y: 3, sym: "☁", color: "rgba(255, 210, 63, 0.45)" },
      { x: 0, y: 4, sym: "🔑", color: "rgba(255, 210, 63, 0.5)" },
    ];
    ctx.save();
    for (const slot of gtrSlots) {
      if (boardGet(state.cells, slot.x, slot.y) !== EMPTY) continue;
      const sx = slot.x * S + S * 0.5;
      const sy = (12 - slot.y) * S + S * 0.5;
      ctx.strokeStyle = slot.color;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, S * 0.36, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = slot.color;
      ctx.font = `700 ${Math.round(S * 0.28)}px "Segoe UI Emoji", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(slot.sym, sx, sy + 1);
    }
    ctx.restore();
  }

  // Placed board Puyos with squish bounce + panic wobble on tall stacks!
  const cells = state.cells;
  const flashSet = state.flashSet || null;
  const bounceAge = state.lastBounceMs ? nowMs - state.lastBounceMs : 9999;
  const bounceFactor =
    bounceAge < 280 ? Math.sin((bounceAge / 280) * Math.PI * 2) * (1 - bounceAge / 280) * 0.14 : 0;

  for (let x = 0; x < COLS; x++) {
    const ch = colHeight(cells, x);
    const colPanicked = ch >= 9;
    for (let y = 0; y <= GHOST_ROW; y++) {
      const c = boardGet(cells, x, y);
      if (c === EMPTY) continue;
      const wobble = colPanicked ? Math.sin(nowMs * 0.025 + x * 2 + y) * 1.4 : 0;
      const cx = x * S + S * 0.5 + wobble;
      const cy = (12 - y) * S + S * 0.5;
      const isGhostRow = y === GHOST_ROW;
      const sx = 1 + bounceFactor;
      const sy = 1 - bounceFactor;

      drawPuyoCell(ctx, cx, cy, S, c, {
        cells,
        bx: x,
        by: y,
        alpha: isGhostRow ? 0.68 : 1,
        colorblind: state.colorblind,
        scaleX: sx,
        scaleY: sy,
        nowMs,
        panicked: colPanicked && !state.isOpponent,
      });

      if (flashSet && flashSet.has(`${x},${y}`)) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, S * 0.48, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255, 255, 255, 0.82)";
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Sparkling Fire Trigger & Key Puyo Badges!
  const pulse = 0.72 + 0.28 * Math.sin(nowMs * 0.007);
  if (state.showKeyBadges && state.diagnosis && !state.isOpponent) {
    const diag = state.diagnosis;

    if (diag.best_trigger && diag.best_trigger.chains >= 2) {
      const bt = diag.best_trigger;
      const tx = bt.col * S + S * 0.5;
      const ty = (12 - bt.row) * S + S * 0.5;
      const pal = PALETTE[bt.color];
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = pal ? pal.hi : "#ffffff";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(tx, ty, S * 0.38, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "rgba(18, 22, 48, 0.88)";
      ctx.beginPath();
      ctx.roundRect(bt.col * S + 4, (12 - bt.row) * S + S * 0.28, S - 8, S * 0.44, 7);
      ctx.fill();
      ctx.fillStyle = pal ? pal.hi : "#fff";
      ctx.font = `900 ${Math.round(S * 0.24)}px "Segoe UI Rounded", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`🔥${bt.chains}`, tx, ty);
      ctx.restore();
    }

    for (const kp of (diag.key_opportunities || []).slice(0, 2)) {
      const kx = kp.col * S + S * 0.5;
      const ky = (12 - kp.row) * S + S * 0.5;
      const pal = PALETTE[kp.color];
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = "#ffd23f";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(kx, ky, S * 0.39, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "rgba(38, 26, 2, 0.9)";
      ctx.beginPath();
      ctx.roundRect(kp.col * S + 4, (12 - kp.row) * S + S * 0.28, S - 8, S * 0.44, 7);
      ctx.fill();
      ctx.fillStyle = pal ? pal.hi : "#ffe68a";
      ctx.font = `900 ${Math.round(S * 0.22)}px "Segoe UI Rounded", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("KEY", kx, ky);
      ctx.restore();
    }
  }

  // Sparkling Coach Hint Ghost!
  if (state.hintGhost && state.activePair && !state.isOpponent) {
    const { col, rot } = state.hintGhost;
    const landing = computeGhostLanding(cells, col, rot);
    if (landing) {
      const [ax, ay, cx, cy] = landing;
      ctx.save();
      ctx.globalAlpha = 0.55 + 0.25 * pulse;
      drawPuyoCell(ctx, ax * S + S * 0.5, (12 - ay) * S + S * 0.5, S, state.activePair.axis, {
        alpha: 0.6,
        colorblind: state.colorblind,
        nowMs,
      });
      drawPuyoCell(ctx, cx * S + S * 0.5, (12 - cy) * S + S * 0.5, S, state.activePair.child, {
        alpha: 0.6,
        colorblind: state.colorblind,
        nowMs,
      });
      ctx.strokeStyle = "#ffe066";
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

  // Active Falling Pair + Soft Ghost Landing Preview
  if (state.activePiece && !state.animatingChain && !state.previewMode) {
    const p = state.activePiece;
    const landing = computeGhostLanding(cells, p.x, p.rot);
    if (landing) {
      const [gax, gay, gcx, gcy] = landing;
      drawPuyoCell(ctx, gax * S + S * 0.5, (12 - gay) * S + S * 0.5, S, p.axis, {
        alpha: 0.28,
        colorblind: state.colorblind,
        minimal: true,
      });
      drawPuyoCell(ctx, gcx * S + S * 0.5, (12 - gcy) * S + S * 0.5, S, p.child, {
        alpha: 0.28,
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
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(axisPx, axisPy, S * 0.47, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawPuyoCell(ctx, childPx, childPy, S, p.child, { colorblind: state.colorblind, nowMs });
  }

  // Sparkly Chain Pop Particles!
  if (state.particles) {
    state.particles.updateAndDraw(ctx, state.dtMs || 16);
  }
}

/**
 * Renders a cute crisp miniature board preview for Lesson cards and Rematch Lab cards!
 */
export function renderMiniBoard(canvas, cells, colorblind = false) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  const rowsToShow = 9;
  const S = Math.min(W / COLS, H / rowsToShow);
  const ox = (W - S * COLS) * 0.5;
  const oy = H - S * rowsToShow;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#111633";
  ctx.fillRect(0, 0, W, H);

  for (let x = 0; x < COLS; x++) {
    if (x % 2 === 1) {
      ctx.fillStyle = "rgba(255,255,255,0.03)";
      ctx.fillRect(ox + x * S, 0, S, H);
    }
  }

  let hasAny = false;
  for (let y = 0; y < rowsToShow; y++) {
    for (let x = 0; x < COLS; x++) {
      const c = boardGet(cells, x, y);
      if (c === EMPTY) continue;
      hasAny = true;
      drawPuyoCell(ctx, ox + x * S + S * 0.5, oy + (rowsToShow - 1 - y) * S + S * 0.5, S, c, {
        cells,
        bx: x,
        by: y,
        minimal: true,
        colorblind,
      });
    }
  }

  if (!hasAny) {
    ctx.fillStyle = "rgba(174, 185, 230, 0.45)";
    ctx.font = `800 10px "Segoe UI Rounded", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("FRESH", W * 0.5, H * 0.45);
    ctx.fillText("BOARD", W * 0.5, H * 0.6);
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
    el.innerHTML = `<span style="font-size:11.5px;color:#aeb9e6;font-weight:700;">✨ Clear Sky</span>`;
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
  num.style.color = "#ff9cb0";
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
 * Full-screen animated arcade starscape + glossy floating Puyos behind the entire game!
 */
export class GameBackdropRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.stars = [];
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
    this.stars = Array.from({ length: 58 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 1.2 + Math.random() * 2.4,
      phase: Math.random() * Math.PI * 2,
      speed: 0.002 + Math.random() * 0.004,
    }));
    this.floaters = Array.from({ length: 16 }, (_, i) => ({
      x: Math.random() * W,
      y: Math.random() * H,
      size: 34 + (i % 4) * 14,
      color: (i % 4) + 1,
      vx: (Math.random() - 0.5) * 18,
      vy: -14 - Math.random() * 20,
      wobblePhase: Math.random() * Math.PI * 2,
      alpha: 0.16 + (i % 3) * 0.06,
    }));
  }

  render(nowMs, dtMs, isTitleScreen = false) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const dt = dtMs / 1000;

    // Deep starry twilight sky gradient
    const g = ctx.createRadialGradient(W * 0.5, H * 0.22, 40, W * 0.5, H * 0.55, Math.max(W, H) * 0.82);
    g.addColorStop(0, "#2d3478");
    g.addColorStop(0.45, "#191e48");
    g.addColorStop(1, "#0d1028");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // Subtle arcade horizon floor perspective lines on Title/Stage screens
    ctx.save();
    ctx.strokeStyle = "rgba(110, 150, 255, 0.09)";
    ctx.lineWidth = 1;
    const step = 64;
    const offset = (nowMs * 0.015) % step;
    for (let y = offset; y < H; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.restore();

    // Twinkling stars
    ctx.save();
    for (const st of this.stars) {
      const a = 0.22 + 0.55 * (0.5 + 0.5 * Math.sin(nowMs * st.speed + st.phase));
      ctx.globalAlpha = a;
      ctx.fillStyle = "#fff5cc";
      drawFourPointStar(ctx, st.x, st.y, st.r * 2.1);
    }
    ctx.restore();

    // Gently rising bubbly glossy Puyos!
    const alphaScale = isTitleScreen ? 1.45 : 0.65;
    for (const fl of this.floaters) {
      fl.x += (fl.vx + Math.sin(nowMs * 0.0012 + fl.wobblePhase) * 10) * dt;
      fl.y += fl.vy * dt;
      if (fl.y < -fl.size) {
        fl.y = H + fl.size;
        fl.x = Math.random() * W;
      }
      if (fl.x < -fl.size) fl.x = W + fl.size;
      if (fl.x > W + fl.size) fl.x = -fl.size;

      drawPuyoCell(ctx, fl.x, fl.y, fl.size, fl.color, {
        alpha: Math.min(0.45, fl.alpha * alphaScale),
        nowMs,
      });
    }
  }
}
