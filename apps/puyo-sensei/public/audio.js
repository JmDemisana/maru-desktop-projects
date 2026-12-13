// Bubbly arcade Web Audio synth for Puyo Sensei (musical pops, squishy boings, and victory jingles).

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

  tone(freq, duration = 0.09, type = "sine", gainVal = 0.08, delay = 0, slideTo = null) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, t + duration);
    }
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(gainVal, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.025);
  }

  move() {
    this.tone(310, 0.032, "sine", 0.04, 0, 350);
  }

  rotate() {
    this.tone(460, 0.055, "sine", 0.055, 0, 620);
  }

  lock() {
    // Cute jelly plop!
    this.tone(240, 0.075, "sine", 0.075, 0, 145);
  }

  chainPop(step) {
    // Bright arcade major/pentatonic sparkle climb!
    const scale = [392, 440, 494, 523, 587, 659, 784, 880, 988, 1046, 1175, 1319];
    const base = scale[Math.min(Math.max(step - 1, 0), scale.length - 1)];
    this.tone(base, 0.16, "sine", 0.11, 0, base * 1.06);
    this.tone(base * 1.5, 0.14, "triangle", 0.065, 0.035);
    if (step >= 3) {
      this.tone(base * 2, 0.16, "sine", 0.055, 0.065);
    }
  }

  garbageDrop() {
    this.tone(160, 0.16, "triangle", 0.08, 0, 92);
    this.tone(125, 0.18, "sine", 0.06, 0.05, 72);
  }

  passDrill() {
    this.tone(523, 0.11, "sine", 0.095, 0);
    this.tone(659, 0.11, "sine", 0.095, 0.09);
    this.tone(784, 0.13, "sine", 0.1, 0.18);
    this.tone(1046, 0.24, "triangle", 0.09, 0.27);
  }

  blunder() {
    // Playful comical jelly wobble instead of harsh error buzz
    this.tone(290, 0.12, "triangle", 0.065, 0, 210);
    this.tone(215, 0.16, "triangle", 0.06, 0.1, 155);
  }
}

export const sound = new PuyoAudio();
