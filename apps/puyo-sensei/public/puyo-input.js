import { boardGet, COLS, EMPTY, GHOST_ROW, rotOffset } from "./renderer.js";
import { sound } from "./audio.js";

/**
 * Generates an authentic Puyo Puyo Tetris 4-color Tsumo queue.
 * First 2 pairs only draw from 3 colors to prevent dead 4-color starts (standard PPT/Tsu pool rule).
 */
export function generatePptQueue(count = 64) {
  const queue = [];
  const colors = [1, 2, 3, 4];
  // Shuffle colors so the opening 3 colors vary every game
  for (let i = colors.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [colors[i], colors[j]] = [colors[j], colors[i]];
  }
  for (let i = 0; i < count; i++) {
    const poolSize = i < 2 ? 3 : 4;
    const axis = colors[Math.floor(Math.random() * poolSize)];
    const child = colors[Math.floor(Math.random() * poolSize)];
    queue.push({ axis, child });
  }
  return queue;
}

export class PptPieceController {
  constructor(getBoardCells, getKeybinds, onLock) {
    this.getBoardCells = getBoardCells;
    this.getKeybinds = getKeybinds;
    this.onLock = onLock;

    this.piece = null;
    this.heldKeys = new Set();
    this.dasDir = 0;
    this.dasTimer = 0;
    this.arrTimer = 0;

    this.lockTimer = 0;
    this.lockResets = 0;
    this.lastFailedRotDir = 0;
    this.lastFailedRotTime = 0;
    this.active = false;
  }

  spawn(pair) {
    if (!pair) {
      this.piece = null;
      return;
    }
    this.piece = {
      axis: pair.axis,
      child: pair.child,
      x: 2,
      y: 11.6,
      rot: 0,
    };
    this.lockTimer = 0;
    this.lockResets = 0;
  }

  clearInput() {
    this.heldKeys.clear();
    this.dasDir = 0;
    this.dasTimer = 0;
    this.arrTimer = 0;
  }

  isCellFree(x, yInt) {
    if (x < 0 || x >= COLS || yInt < 0) return false;
    if (yInt > GHOST_ROW) return true;
    return boardGet(this.getBoardCells(), x, yInt) === EMPTY;
  }

  canOccupy(x, yFloat, rot) {
    const [ox, oy] = rotOffset(rot);
    const ay = Math.floor(yFloat + 0.001);
    const cy = Math.floor(yFloat + oy + 0.001);
    return this.isCellFree(x, ay) && this.isCellFree(x + ox, cy);
  }

  isGrounded() {
    if (!this.piece) return false;
    const p = this.piece;
    const [ox, oy] = rotOffset(p.rot);
    const ayBelow = Math.floor(p.y - 0.04);
    const cyBelow = Math.floor(p.y + oy - 0.04);
    if (p.rot === 0) {
      return !this.isCellFree(p.x, ayBelow);
    }
    if (p.rot === 2) {
      return !this.isCellFree(p.x, cyBelow);
    }
    return !this.isCellFree(p.x, ayBelow) || !this.isCellFree(p.x + ox, cyBelow);
  }

  tryMoveHorizontal(dx) {
    if (!this.piece) return false;
    const p = this.piece;
    if (this.canOccupy(p.x + dx, p.y, p.rot)) {
      p.x += dx;
      sound.move();
      if (this.isGrounded() && this.lockResets < 8) {
        this.lockTimer = 0;
        this.lockResets++;
      }
      return true;
    }
    return false;
  }

  tryRotate(dir, nowMs) {
    // dir = +1 (CW), -1 (CCW)
    if (!this.piece) return false;
    const p = this.piece;
    const nextRot = (p.rot + (dir > 0 ? 1 : 3)) % 4;

    // 1. Direct rotation
    if (this.canOccupy(p.x, p.y, nextRot)) {
      p.rot = nextRot;
      sound.rotate();
      this.onRotateSuccess();
      return true;
    }

    // 2. Wall kicks (horizontal push away from wall or stack)
    if (nextRot === 1 && this.canOccupy(p.x - 1, p.y, nextRot)) {
      p.x -= 1;
      p.rot = nextRot;
      sound.rotate();
      this.onRotateSuccess();
      return true;
    }
    if (nextRot === 3 && this.canOccupy(p.x + 1, p.y, nextRot)) {
      p.x += 1;
      p.rot = nextRot;
      sound.rotate();
      this.onRotateSuccess();
      return true;
    }

    // 3. Floor kick (rotating child downward pushes axis up 1 cell)
    if (nextRot === 2 && this.canOccupy(p.x, Math.floor(p.y) + 1, nextRot)) {
      p.y = Math.floor(p.y) + 1;
      p.rot = nextRot;
      sound.rotate();
      this.onRotateSuccess();
      return true;
    }

    // 4. PPT Quick Turn (Double-tap 180 flip when squeezed between two columns!)
    if (p.rot === 0 || p.rot === 2) {
      if (this.lastFailedRotDir === dir && nowMs - this.lastFailedRotTime <= 380) {
        const flipRot = (p.rot + 2) % 4;
        if (this.canOccupy(p.x, p.y, flipRot)) {
          p.rot = flipRot;
          this.lastFailedRotTime = 0;
          sound.rotate();
          this.onRotateSuccess();
          return true;
        }
        if (flipRot === 2 && this.canOccupy(p.x, Math.floor(p.y) + 1, flipRot)) {
          p.y = Math.floor(p.y) + 1;
          p.rot = flipRot;
          this.lastFailedRotTime = 0;
          sound.rotate();
          this.onRotateSuccess();
          return true;
        }
      }
      this.lastFailedRotDir = dir;
      this.lastFailedRotTime = nowMs;
    }

    return false;
  }

  onRotateSuccess() {
    this.lastFailedRotTime = 0;
    if (this.isGrounded() && this.lockResets < 8) {
      this.lockTimer = 0;
      this.lockResets++;
    }
  }

  lockNow() {
    if (!this.piece) return;
    const locked = { col: this.piece.x, rot: this.piece.rot };
    this.piece = null;
    this.lockTimer = 0;
    this.lockResets = 0;
    sound.lock();
    this.onLock(locked);
  }

  handleKeyDown(code, nowMs) {
    if (!this.active || !this.piece) return false;
    const kb = this.getKeybinds();
    const isRepeat = this.heldKeys.has(code);
    this.heldKeys.add(code);

    if (code === kb.move_left && !isRepeat) {
      this.tryMoveHorizontal(-1);
      this.dasDir = -1;
      this.dasTimer = 0;
      this.arrTimer = 0;
      return true;
    }
    if (code === kb.move_right && !isRepeat) {
      this.tryMoveHorizontal(1);
      this.dasDir = 1;
      this.dasTimer = 0;
      this.arrTimer = 0;
      return true;
    }
    if (code === kb.rotate_ccw && !isRepeat) {
      this.tryRotate(-1, nowMs);
      return true;
    }
    if (code === kb.rotate_cw && !isRepeat) {
      this.tryRotate(1, nowMs);
      return true;
    }
    if (code === kb.hard_drop && !isRepeat) {
      if (kb.hard_drop_enabled) {
        this.lockNow();
      }
      return true;
    }
    if (code === kb.soft_drop) {
      return true;
    }
    return false;
  }

  handleKeyUp(code) {
    const kb = this.getKeybinds();
    this.heldKeys.delete(code);
    if (code === kb.move_left && this.dasDir === -1) {
      if (this.heldKeys.has(kb.move_right)) {
        this.dasDir = 1;
        this.dasTimer = 0;
        this.arrTimer = 0;
      } else {
        this.dasDir = 0;
      }
    } else if (code === kb.move_right && this.dasDir === 1) {
      if (this.heldKeys.has(kb.move_left)) {
        this.dasDir = -1;
        this.dasTimer = 0;
        this.arrTimer = 0;
      } else {
        this.dasDir = 0;
      }
    }
  }

  update(dtMs, gravityRowsPerSec = 1.15) {
    if (!this.active || !this.piece) return;
    const kb = this.getKeybinds();

    // DAS / ARR horizontal handling
    if (this.dasDir !== 0) {
      this.dasTimer += dtMs;
      if (this.dasTimer >= kb.das_ms) {
        if (kb.arr_ms <= 0) {
          while (this.tryMoveHorizontal(this.dasDir)) {
            // Instant DAS
          }
        } else {
          this.arrTimer += dtMs;
          while (this.arrTimer >= kb.arr_ms) {
            this.arrTimer -= kb.arr_ms;
            if (!this.tryMoveHorizontal(this.dasDir)) break;
          }
        }
      }
    }

    const softDropping = this.heldKeys.has(kb.soft_drop);
    const isClassicChampions = kb.feel_preset === "champions";
    const softSpeed = isClassicChampions ? 14.0 : 18.5;
    const lockAccel = isClassicChampions ? 4.0 : 5.2;
    const speed = softDropping ? softSpeed : gravityRowsPerSec;
    const step = (speed * dtMs) / 1000;

    if (!this.isGrounded()) {
      const nextY = this.piece.y - step;
      if (this.canOccupy(this.piece.x, nextY, this.piece.rot)) {
        this.piece.y = nextY;
        this.lockTimer = 0;
      } else {
        // Snap neatly onto integer surface
        this.piece.y = Math.floor(this.piece.y);
      }
    } else {
      // Lock delay (soft-drop accelerates lock cleanly per PPT vs Champions feel!)
      this.lockTimer += softDropping ? dtMs * lockAccel : dtMs;
      if (this.lockTimer >= 520) {
        this.lockNow();
      }
    }
  }
}
