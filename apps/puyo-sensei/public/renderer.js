export const COLS = 6;
export const VISIBLE_ROWS = 12;
export const GHOST_ROW = 12;
export const DISPLAY_ROWS = 13; // y = 0..12

export const EMPTY = 0;
export const RED = 1;
export const GREEN = 2;
export const BLUE = 3;
export const YELLOW = 4;
export const GARBAGE = 5;

export const PALETTE = {
  [RED]: { fill: "#ec445a", rim: "#9d1d31", hi: "#ff9fac", name: "Red" },
  [GREEN]: { fill: "#2bc279", rim: "#167a48", hi: "#9ff0c4", name: "Green" },
  [BLUE]: { fill: "#388ff7", rim: "#1b58a8", hi: "#a3d1ff", name: "Blue" },
  [YELLOW]: { fill: "#f2be2e", rim: "#9c7311", hi: "#ffe89e", name: "Yellow" },
  [GARBAGE]: { fill: "#8c99b0", rim: "#505c70", hi: "#dbe3f0", name: "Garbage" },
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

export function drawPuyoCell(ctx, cx, cy, size, color, opts = {}) {
  const pal = PALETTE[color];
  if (!pal) return;
  const r = size * 0.43;
  const alpha = opts.alpha ?? 1;
  const cells = opts.cells;
  const bx = opts.bx;
  const by = opts.by;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Draw jelly connector bridges to orthogonal same-color neighbors (visible rows only, never garbage)
  if (cells && color >= RED && color <= YELLOW && by !== undefined && by < VISIBLE_ROWS) {
    ctx.fillStyle = pal.fill;
    const bridge = r * 0.85;
    if (bx + 1 < COLS && boardGet(cells, bx + 1, by) === color) {
      ctx.fillRect(cx, cy - bridge * 0.5, size * 0.52, bridge);
    }
    if (bx - 1 >= 0 && boardGet(cells, bx - 1, by) === color) {
      ctx.fillRect(cx - size * 0.52, cy - bridge * 0.5, size * 0.52, bridge);
    }
    if (by + 1 < VISIBLE_ROWS && boardGet(cells, bx, by + 1) === color) {
      ctx.fillRect(cx - bridge * 0.5, cy - size * 0.52, bridge, size * 0.52);
    }
    if (by - 1 >= 0 && boardGet(cells, bx, by - 1) === color) {
      ctx.fillRect(cx - bridge * 0.5, cy, bridge, size * 0.52);
    }
  }

  // Main glossy blob
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = pal.fill;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.06);
  ctx.strokeStyle = pal.rim;
  ctx.stroke();

  // Specular highlight
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.3, cy - r * 0.35, r * 0.28, r * 0.16, -0.5, 0, Math.PI * 2);
  ctx.fillStyle = pal.hi;
  ctx.fill();

  if (color === GARBAGE) {
    // Frosty hollow ring for Ojama garbage
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.45, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 2;
    ctx.stroke();
  } else if (opts.colorblind) {
    // Crisp high-contrast geometric shape for colorblind clarity
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#101521";
    ctx.lineWidth = 1.5;
    const sr = r * 0.42;
    ctx.beginPath();
    if (color === RED) {
      ctx.arc(cx, cy + 1, sr * 0.8, 0, Math.PI * 2);
    } else if (color === GREEN) {
      ctx.rect(cx - sr * 0.72, cy - sr * 0.72, sr * 1.44, sr * 1.44);
    } else if (color === BLUE) {
      ctx.moveTo(cx, cy - sr);
      ctx.lineTo(cx + sr, cy);
      ctx.lineTo(cx, cy + sr);
      ctx.lineTo(cx - sr, cy);
      ctx.closePath();
    } else if (color === YELLOW) {
      ctx.moveTo(cx, cy - sr);
      ctx.lineTo(cx + sr * 0.95, cy + sr * 0.8);
      ctx.lineTo(cx - sr * 0.95, cy + sr * 0.8);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  } else {
    // Cute Puyo eyes
    const er = r * 0.23;
    const eyeY = cy - r * 0.04;
    for (const dir of [-1, 1]) {
      const ex = cx + dir * r * 0.3;
      ctx.beginPath();
      ctx.arc(ex, eyeY, er, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(ex + dir * er * 0.14, eyeY + er * 0.1, er * 0.52, 0, Math.PI * 2);
      ctx.fillStyle = "#131722";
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

  ctx.clearRect(0, 0, W, H);

  // Background & ghost row strip (y = 12 -> top row on canvas)
  ctx.fillStyle = "#0a0d14";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "rgba(44, 55, 79, 0.38)";
  ctx.fillRect(0, 0, W, S);

  // Ghost row separator line
  ctx.strokeStyle = "rgba(155, 167, 190, 0.28)";
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, S);
  ctx.lineTo(W, S);
  ctx.stroke();
  ctx.setLineDash([]);

  // Subtle grid lines
  ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
  ctx.lineWidth = 1;
  for (let x = 1; x < COLS; x++) {
    ctx.beginPath();
    ctx.moveTo(x * S, S);
    ctx.lineTo(x * S, H);
    ctx.stroke();
  }
  for (let y = 2; y < DISPLAY_ROWS; y++) {
    ctx.beginPath();
    ctx.moveTo(0, y * S);
    ctx.lineTo(W, y * S);
    ctx.stroke();
  }

  // Column numbers at bottom edge (1..6)
  ctx.fillStyle = "rgba(154, 167, 190, 0.35)";
  ctx.font = `700 ${Math.round(S * 0.24)}px "Segoe UI", sans-serif`;
  ctx.textAlign = "center";
  for (let x = 0; x < COLS; x++) {
    ctx.fillText(String(x + 1), x * S + S * 0.5, H - 3);
  }

  // Iconic Death Square X at Column 3 Row 12 (x = 2, y = 11 -> canvas row 1)
  {
    const dx = 2 * S + S * 0.5;
    const dy = (12 - 11) * S + S * 0.5;
    const xr = S * 0.24;
    ctx.save();
    ctx.strokeStyle = "rgba(240, 90, 103, 0.65)";
    ctx.lineWidth = Math.max(2, S * 0.08);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(dx - xr, dy - xr);
    ctx.lineTo(dx + xr, dy + xr);
    ctx.moveTo(dx + xr, dy - xr);
    ctx.lineTo(dx - xr, dy + xr);
    ctx.stroke();
    ctx.restore();
  }

  // Optional GTR Blueprint Overlay (shows L-Trigger, 2+2 Hook, Cushion seats softly when learning!)
  if (state.showGtrOverlay && !state.isOpponent) {
    const gtrSlots = [
      { x: 0, y: 0, label: "H", color: "rgba(56, 143, 247, 0.42)" },
      { x: 1, y: 0, label: "H", color: "rgba(56, 143, 247, 0.42)" },
      { x: 1, y: 2, label: "H", color: "rgba(56, 143, 247, 0.42)" },
      { x: 2, y: 1, label: "H", color: "rgba(56, 143, 247, 0.42)" },
      { x: 0, y: 1, label: "T", color: "rgba(236, 68, 90, 0.45)" },
      { x: 1, y: 1, label: "T", color: "rgba(236, 68, 90, 0.45)" },
      { x: 0, y: 2, label: "T", color: "rgba(236, 68, 90, 0.45)" },
      { x: 0, y: 3, label: "C", color: "rgba(242, 190, 46, 0.36)" },
      { x: 1, y: 3, label: "C", color: "rgba(242, 190, 46, 0.36)" },
      { x: 0, y: 4, label: "K", color: "rgba(236, 68, 90, 0.36)" },
    ];
    ctx.save();
    for (const slot of gtrSlots) {
      if (boardGet(state.cells, slot.x, slot.y) !== EMPTY) continue;
      const sx = slot.x * S + 4;
      const sy = (12 - slot.y) * S + 4;
      ctx.strokeStyle = slot.color;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.4;
      ctx.strokeRect(sx, sy, S - 8, S - 8);
      ctx.setLineDash([]);
      ctx.fillStyle = slot.color;
      ctx.font = `700 ${Math.round(S * 0.25)}px "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(slot.label, slot.x * S + S * 0.5, (12 - slot.y) * S + S * 0.5);
    }
    ctx.restore();
  }

  // Placed board cells
  const cells = state.cells;
  const flashSet = state.flashSet || null;
  for (let y = 0; y <= GHOST_ROW; y++) {
    for (let x = 0; x < COLS; x++) {
      const c = boardGet(cells, x, y);
      if (c === EMPTY) continue;
      const cx = x * S + S * 0.5;
      const cy = (12 - y) * S + S * 0.5;
      const isGhostRow = y === GHOST_ROW;
      drawPuyoCell(ctx, cx, cy, S, c, {
        cells,
        bx: x,
        by: y,
        alpha: isGhostRow ? 0.62 : 1,
        colorblind: state.colorblind,
      });

      if (flashSet && flashSet.has(`${x},${y}`)) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, S * 0.45, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Structural Overlay: Key Puyo Badges & Live Trigger Badge!
  const pulse = 0.72 + 0.28 * Math.sin((state.nowMs || 0) * 0.006);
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
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(tx, ty, S * 0.36, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "rgba(13, 16, 23, 0.85)";
      ctx.fillRect(bt.col * S + 3, (12 - bt.row) * S + S * 0.3, S - 6, S * 0.4);
      ctx.fillStyle = pal ? pal.hi : "#fff";
      ctx.font = `800 ${Math.round(S * 0.22)}px "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${bt.chains}CH`, tx, ty);
      ctx.restore();
    }

    for (const kp of (diag.key_opportunities || []).slice(0, 2)) {
      const kx = kp.col * S + S * 0.5;
      const ky = (12 - kp.row) * S + S * 0.5;
      const pal = PALETTE[kp.color];
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = "#ffd573";
      ctx.setLineDash([3, 2]);
      ctx.lineWidth = 2.2;
      ctx.strokeRect(kp.col * S + 4, (12 - kp.row) * S + 4, S - 8, S - 8);
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(24, 20, 10, 0.86)";
      ctx.fillRect(kp.col * S + 4, (12 - kp.row) * S + S * 0.3, S - 8, S * 0.4);
      ctx.fillStyle = pal ? pal.hi : "#ffd573";
      ctx.font = `800 ${Math.round(S * 0.21)}px "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("KEY", kx, ky);
      ctx.restore();
    }
  }

  // Coach Hint Ghost Overlay (recommended move from Rust lookahead!)
  if (state.hintGhost && state.activePair && !state.isOpponent) {
    const { col, rot } = state.hintGhost;
    const landing = computeGhostLanding(cells, col, rot);
    if (landing) {
      const [ax, ay, cx, cy] = landing;
      ctx.save();
      ctx.globalAlpha = 0.5 + 0.25 * pulse;
      drawPuyoCell(ctx, ax * S + S * 0.5, (12 - ay) * S + S * 0.5, S, state.activePair.axis, {
        alpha: 0.55,
        colorblind: state.colorblind,
      });
      drawPuyoCell(ctx, cx * S + S * 0.5, (12 - cy) * S + S * 0.5, S, state.activePair.child, {
        alpha: 0.55,
        colorblind: state.colorblind,
      });
      // Golden glow rings
      ctx.strokeStyle = "#ffd573";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(ax * S + S * 0.5, (12 - ay) * S + S * 0.5, S * 0.44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx * S + S * 0.5, (12 - cy) * S + S * 0.5, S * 0.44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Active Falling Pair + Player Drop Ghost Preview
  if (state.activePiece && !state.animatingChain && !state.previewMode) {
    const p = state.activePiece;
    const landing = computeGhostLanding(cells, p.x, p.rot);
    if (landing) {
      const [gax, gay, gcx, gcy] = landing;
      // Ghost landing markers
      drawPuyoCell(ctx, gax * S + S * 0.5, (12 - gay) * S + S * 0.5, S, p.axis, {
        alpha: 0.28,
        colorblind: state.colorblind,
      });
      drawPuyoCell(ctx, gcx * S + S * 0.5, (12 - gcy) * S + S * 0.5, S, p.child, {
        alpha: 0.28,
        colorblind: state.colorblind,
      });
    }

    // Actual floating active pair
    const [offX, offY] = rotOffset(p.rot);
    const axisPx = p.x * S + S * 0.5;
    const axisPy = (12 - p.y) * S + S * 0.5;
    const childPx = (p.x + offX) * S + S * 0.5;
    const childPy = (12 - (p.y + offY)) * S + S * 0.5;

    // Subtle pivot ring on axis puyo so players always feel rotation center cleanly!
    drawPuyoCell(ctx, axisPx, axisPy, S, p.axis, { colorblind: state.colorblind });
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(axisPx, axisPy, S * 0.46, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    drawPuyoCell(ctx, childPx, childPy, S, p.child, { colorblind: state.colorblind });
  }
}

export function renderNextPair(canvas, pair, colorblind = false) {
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!pair) return;
  const S = Math.min(canvas.width * 0.85, canvas.height * 0.46);
  const cx = canvas.width * 0.5;
  // Child on top, Axis on bottom (matching rot = 0 spawn!)
  drawPuyoCell(ctx, cx, canvas.height * 0.28, S, pair.child, { colorblind });
  drawPuyoCell(ctx, cx, canvas.height * 0.72, S, pair.axis, { colorblind });
}

export function renderNuisanceTray(el, count) {
  el.innerHTML = "";
  if (!count || count <= 0) {
    el.innerHTML = `<span style="font-size:11px;color:#6f7e98;">No garbage</span>`;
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
  num.style.fontWeight = "700";
  num.style.color = "#ff9ba4";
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
