// All sound is synthesised with WebAudio: engine, effects and a cheerful
// bass-and-arpeggio music loop. Nothing loads from a file.

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.musicTimer = 0;
    this.musicStep = 0;
  }

  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    // Engine: two detuned saws through a low-pass, pitch follows speed.
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    const sub = this.ctx.createOscillator();
    sub.type = 'square';
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 900;
    this.engineOsc.connect(filter); sub.connect(filter);
    filter.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engineOsc.start(); sub.start();
    this.engineSub = sub;
  }

  setEngine(speedRatio, racing) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const freq = 55 + speedRatio * 165;
    this.engineOsc.frequency.setTargetAtTime(freq, t, 0.05);
    this.engineSub.frequency.setTargetAtTime(freq / 2, t, 0.05);
    this.engineGain.gain.setTargetAtTime(racing && !this.muted ? 0.045 + speedRatio * 0.05 : 0, t, 0.08);
  }

  tone(freq, dur, type = 'sine', vol = 0.18, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain); gain.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  noise(dur, vol = 0.2, freq = 1200, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass'; filter.frequency.value = freq;
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter); filter.connect(gain); gain.connect(this.master);
    src.start(t0);
  }

  countBeep(final) { this.tone(final ? 880 : 440, final ? 0.5 : 0.18, 'square', 0.16); }
  pickup() { this.tone(660, 0.09, 'triangle', 0.2); this.tone(990, 0.12, 'triangle', 0.2, null, 0.07); }
  itemReady() { this.tone(1175, 0.14, 'triangle', 0.18); }
  boost() { this.noise(0.45, 0.25, 900); this.tone(300, 0.4, 'sawtooth', 0.08, 900); }
  launch() { this.tone(500, 0.3, 'sawtooth', 0.1, 1400); }
  hit() { this.noise(0.25, 0.3, 300); this.tone(160, 0.35, 'square', 0.16, 60); }
  shieldPop() { this.tone(1400, 0.2, 'sine', 0.2, 500); }
  driftSpark() { this.noise(0.08, 0.05, 3000); }
  lap() { this.tone(784, 0.12, 'triangle', 0.2); this.tone(1047, 0.2, 'triangle', 0.2, null, 0.1); }
  fanfare() {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) =>
      this.tone(f, 0.32, 'triangle', 0.22, null, i * 0.16));
  }

  // A bouncy I–V–vi–IV loop in C major, stepped from the game loop.
  updateMusic(dt, playing) {
    if (!this.ctx || this.muted || !playing) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = 0.21;
    const bass = [131, 98, 110, 87];
    const arp = [523, 659, 784, 659, 494, 587, 784, 587, 440, 523, 659, 523, 349, 440, 523, 440];
    const step = this.musicStep++;
    if (step % 4 === 0) this.tone(bass[(step / 4 | 0) % 4], 0.8, 'triangle', 0.14);
    if (step % 2 === 0) this.tone(arp[step % 16], 0.18, 'square', 0.035);
  }
}
