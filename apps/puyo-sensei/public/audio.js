// Lightweight Web Audio synth for crisp Puyo Puyo sound feedback (zero audio asset files).

class PuyoAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  ensureCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone(freq, duration = 0.08, type = "sine", gainVal = 0.08, delay = 0) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(gainVal, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  move() {
    this.tone(240, 0.035, "triangle", 0.045);
  }

  rotate() {
    this.tone(420, 0.05, "sine", 0.055);
  }

  lock() {
    this.tone(150, 0.065, "triangle", 0.07);
  }

  chainPop(step) {
    // Classic rising pentatonic/major pitch climb per chain step
    const scale = [330, 392, 440, 523, 587, 659, 784, 880, 1046, 1175, 1318, 1568];
    const base = scale[Math.min(Math.max(step - 1, 0), scale.length - 1)];
    this.tone(base, 0.14, "sine", 0.11);
    this.tone(base * 1.5, 0.12, "triangle", 0.06, 0.03);
  }

  garbageDrop() {
    this.tone(110, 0.18, "sawtooth", 0.07);
    this.tone(88, 0.2, "triangle", 0.06, 0.06);
  }

  passDrill() {
    this.tone(523, 0.11, "sine", 0.09, 0);
    this.tone(659, 0.11, "sine", 0.09, 0.09);
    this.tone(784, 0.18, "sine", 0.11, 0.18);
  }

  blunder() {
    this.tone(210, 0.12, "sawtooth", 0.055, 0);
    this.tone(165, 0.16, "sawtooth", 0.055, 0.1);
  }
}

export const sound = new PuyoAudio();
