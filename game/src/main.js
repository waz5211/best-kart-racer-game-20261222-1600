// Prism Coast Grand Prix — race orchestration: states (title demo,
// countdown, racing, results), input, particles, lap/position bookkeeping,
// and the ?demo=1 autopilot / ?shot=… staged scenes used for screenshots.

import { makeRng, clamp, angleDelta, ordinal } from './rng.js';
import { TRACKS, buildTrack, pointAt, sampleAt } from './track.js';
import { RACERS, Kart, aiControl } from './kart.js';
import { ItemField } from './items.js';
import { drawWorld, makeCamera } from './render.js';
import { drawHud, drawTitle, drawResults } from './hud.js';
import { SoundEngine } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const params = new URLSearchParams(location.search);

function fitCanvas() {
  const scale = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = Math.floor(W * scale) + 'px';
  canvas.style.height = Math.floor(H * scale) + 'px';
}
addEventListener('resize', fitCanvas);
fitCanvas();

class Game {
  constructor() {
    this.sound = new SoundEngine();
    this.rng = makeRng(20261222);
    this.selectedTrack = 0;
    this.totalLaps = 3;
    this.time = 0;
    this.buttons = [];
    this.keys = new Set();
    this.paused = false;
    this.demo = params.has('demo');
    this.loadTrack(0);
    this.setupTitleDemo();
    this.bindInput();
  }

  loadTrack(index) {
    this.selectedTrack = index;
    this.track = buildTrack(TRACKS[index], 7 + index);
    this.items = new ItemField(this.track);
    this.karts = RACERS.map((roster, i) => new Kart(roster, i === 0));
    this.particles = [];
    this.camera = makeCamera();
    this.banner = null;
    this.raceTime = 0;
  }

  placeOnGrid(playerSlot = 5) {
    // Two columns behind the start line; the player starts mid-pack.
    const order = this.karts.filter((k) => !k.isPlayer);
    order.splice(playerSlot, 0, this.karts[0]);
    order.forEach((kart, slot) => {
      const row = Math.floor(slot / 2);
      const lateral = slot % 2 === 0 ? -46 : 46;
      const index = -15 - row * 11;
      const p = pointAt(this.track, index, lateral);
      kart.reset(p.x, p.y, p.angle, ((index % this.track.count) + this.track.count) % this.track.count);
      kart.progress = index;
      kart.position = slot + 1;
      kart.aiOffset = lateral * 0.6;
      kart.aiOffsetTarget = lateral * 0.6;
    });
    this.items.reset(this.track);
    this.particles = [];
    this.raceTime = 0;
    this.updatePositions();
    this.snapCamera(this.karts[0]);
  }

  setupTitleDemo() {
    this.state = 'title';
    this.placeOnGrid(3);
    this.state = 'title';
    // Let the demo race get going so the title has action behind it.
    for (let i = 0; i < 60 * 7; i++) this.stepRace(1 / 60, true);
  }

  startRace() {
    this.loadTrack(this.selectedTrack);
    this.placeOnGrid(5);
    this.state = 'countdown';
    this.countdown = 3.6;
    this.lastBeep = 4;
    this.paused = false;
    this.showBanner(this.track.def.name.toUpperCase(), `${this.totalLaps} laps · good luck!`, 2.2);
  }

  showBanner(text, sub, seconds, colour) {
    this.banner = { text, sub, time: seconds, total: seconds, colour };
  }

  snapCamera(kart) {
    this.camera.x = kart.x;
    this.camera.y = kart.y;
    this.camera.angle = kart.angle;
  }

  bindInput() {
    addEventListener('keydown', (e) => {
      const key = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
      this.sound.unlock();
      if (e.repeat) return;
      this.keys.add(key);
      if (key === 'm') this.sound.muted = !this.sound.muted;
      if ((key === 'p' || key === 'escape') && this.state === 'racing') this.paused = !this.paused;
      if (key === ' ' || key === 'e') this.usePlayerItem();
      if (key === 'r' && this.state === 'racing') this.resetPlayerToTrack();
      if (key === 'enter') {
        if (this.state === 'title') this.startRace();
        else if (this.state === 'results') this.startRace();
      }
      if (this.state === 'title') {
        if (key === 'arrowleft' || key === 'a') this.switchTrack(0);
        if (key === 'arrowright' || key === 'd') this.switchTrack(1);
      }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    canvas.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) * W / rect.width;
      const y = (e.clientY - rect.top) * H / rect.height;
      for (const button of this.buttons) {
        if (x >= button.x && x <= button.x + button.w && y >= button.y && y <= button.y + button.h) {
          this.pressButton(button.action);
          return;
        }
      }
      if (this.state === 'racing') this.usePlayerItem();
    });
  }

  switchTrack(index) {
    if (index === this.selectedTrack) return;
    this.loadTrack(index);
    this.setupTitleDemo();
  }

  pressButton(action) {
    if (action.startsWith('track-')) this.switchTrack(Number(action.slice(6)));
    else if (action.startsWith('laps-')) this.totalLaps = Number(action.slice(5));
    else if (action === 'start' || action === 'again') this.startRace();
    else if (action === 'title') { this.loadTrack(this.selectedTrack); this.setupTitleDemo(); }
  }

  usePlayerItem() {
    if (this.state !== 'racing' || this.paused) return;
    const events = [];
    if (this.items.useItem(this.karts[0], events)) this.handleEvents(events);
  }

  resetPlayerToTrack() {
    const player = this.karts[0];
    const p = pointAt(this.track, player.sampleIndex, 0);
    player.x = p.x; player.y = p.y; player.angle = p.angle;
    player.vx = 0; player.vy = 0; player.spinTime = 0;
    this.snapCamera(player);
  }

  playerControl() {
    const k = this.keys;
    const throttle = (k.has('arrowup') || k.has('w') ? 1 : 0) - (k.has('arrowdown') || k.has('s') ? 1 : 0);
    const steer = (k.has('arrowright') || k.has('d') ? 1 : 0) - (k.has('arrowleft') || k.has('a') ? 1 : 0);
    return { throttle, steer, drift: k.has('shift') };
  }

  updatePositions() {
    const sorted = [...this.karts].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    sorted.forEach((kart, i) => { kart.position = i + 1; });
  }

  stepRace(dt, autopilotAll) {
    const events = [];
    const player = this.karts[0];
    for (const kart of this.karts) {
      let control;
      if (kart.isPlayer && !autopilotAll && !this.demo) {
        control = this.playerControl();
      } else {
        control = aiControl(kart, this.track, dt, player.progress, this.rng);
        if (kart.isPlayer) { kart.skill = 1.012; }
        // AI fires items after a human-ish delay.
        if (kart.item && !kart.finished) {
          kart.itemTimer -= dt;
          if (kart.itemTimer <= 0) {
            kart.itemTimer = 1 + this.rng() * 3.5;
            this.items.useItem(kart, events);
          }
        } else if (!kart.item) {
          kart.itemTimer = 0.8 + this.rng() * 2.6;
        }
      }
      const wasDrifting = kart.drifting;
      const chargeBefore = kart.driftCharge;
      kart.drive(control, dt, this.track);
      if (wasDrifting && !kart.drifting && chargeBefore > 0.55) {
        events.push({ type: 'drift-boost', kart });
      }
      if (kart.drifting) this.spawnDriftSmoke(kart);
      if (kart.boostTime > 0) this.spawnBoostTrail(kart);
      this.checkBoostPads(kart, events);
      this.checkLap(kart, events);
    }
    this.collideKarts();
    this.items.update(dt, this.karts, this.rng, events);
    this.updatePositions();
    this.handleEvents(events);
    this.updateParticles(dt);
    if (this.state === 'racing' || autopilotAll) this.raceTime += dt;
  }

  checkBoostPads(kart, events) {
    if (kart.padCooldown > 0 || kart.finished) return;
    for (const pad of this.track.boostPads) {
      if ((kart.x - pad.x) ** 2 + (kart.y - pad.y) ** 2 < 40 * 40) {
        kart.boostTime = Math.max(kart.boostTime, 1.0);
        kart.padCooldown = 1.6;
        events.push({ type: 'pad', kart });
        return;
      }
    }
  }

  checkLap(kart, events) {
    const lapProgress = Math.floor(kart.progress / this.track.count) + 1;
    if (lapProgress > kart.lap && !kart.finished) {
      kart.lap = lapProgress;
      const lapTime = this.raceTime - kart.lapStart;
      if (kart.lapStart > 0 || lapTime > 5) {
        kart.lastLap = lapTime;
        if (kart.bestLap == null || lapTime < kart.bestLap) kart.bestLap = lapTime;
      }
      kart.lapStart = this.raceTime;
      if (kart.lap > this.totalLaps) {
        kart.finished = true;
        kart.finishTime = this.raceTime;
        events.push({ type: 'finish', kart });
      } else if (kart.isPlayer && this.state === 'racing') {
        if (kart.lap === this.totalLaps) this.showBanner('FINAL LAP!', 'Bring it home!', 2.0, '#f97316');
        else this.showBanner('LAP ' + kart.lap, '', 1.4, '#ffffff');
        this.sound.lap();
      }
    }
  }

  collideKarts() {
    for (let i = 0; i < this.karts.length; i++) {
      for (let j = i + 1; j < this.karts.length; j++) {
        const a = this.karts[i], b = this.karts[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 52 * 52 || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const push = (52 - d) / 2;
        const nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          a.vx += nx * rel * 0.55; a.vy += ny * rel * 0.55;
          b.vx -= nx * rel * 0.55; b.vy -= ny * rel * 0.55;
        }
      }
    }
  }

  handleEvents(events) {
    for (const event of events) {
      const kart = event.kart;
      if (event.type === 'pickup' && kart.isPlayer) this.sound.pickup();
      if (event.type === 'item-ready' && kart.isPlayer) this.sound.itemReady();
      if (event.type === 'use') {
        if (event.item === 'boost' || event.item === 'triple') this.sound.boost();
        if (event.item === 'orb') this.sound.launch();
        if (kart.isPlayer) this.spawnBurst(kart.x, kart.y, '#ffd94d', 10);
      }
      if (event.type === 'pad' && kart.isPlayer) this.sound.boost();
      if (event.type === 'drift-boost' && kart.isPlayer) this.sound.boost();
      if (event.type === 'hit') {
        this.spawnBurst(event.x, event.y, event.result === 'blocked' ? '#67e8f9' : '#fbbf24', 16);
        if (event.result === 'blocked') this.sound.shieldPop(); else this.sound.hit();
        if (kart.isPlayer) {
          this.camera.shake = 14;
          if (event.result === 'spun') this.showBanner('SPUN OUT!', '', 1.1, '#ef4444');
          if (event.result === 'blocked') this.showBanner('SHIELD BLOCKED IT!', '', 1.2, '#67e8f9');
        }
      }
      if (event.type === 'finish') {
        this.spawnConfetti(kart.x, kart.y);
        if (kart.isPlayer) {
          this.updatePositions();
          this.showBanner('🏁 FINISH — ' + ordinal(kart.position).toUpperCase() + '!',
            kart.position === 1 ? 'Champion of the coast!' : 'What a race!', 3.2);
          this.sound.fanfare();
          this.finishTimer = 3.4;
        }
      }
    }
  }

  spawnDriftSmoke(kart) {
    const back = kart.angle + Math.PI;
    this.particles.push({
      x: kart.x + Math.cos(back) * 20 + (this.rng() - 0.5) * 18,
      y: kart.y + Math.sin(back) * 20 + (this.rng() - 0.5) * 18,
      vx: -kart.vx * 0.25, vy: -kart.vy * 0.25,
      life: 0.55, maxLife: 0.55, size: 7 + this.rng() * 7,
      colour: kart.driftCharge > 0.55 ? '#7dd3fc' : '#e5e7eb',
      layer: 'under', alpha: 0.55,
    });
  }

  spawnBoostTrail(kart) {
    this.particles.push({
      x: kart.x - Math.cos(kart.angle) * 30,
      y: kart.y - Math.sin(kart.angle) * 30,
      vx: -kart.vx * 0.4 + (this.rng() - 0.5) * 40,
      vy: -kart.vy * 0.4 + (this.rng() - 0.5) * 40,
      life: 0.32, maxLife: 0.32, size: 6 + this.rng() * 6,
      colour: this.rng() < 0.5 ? '#fbbf24' : '#f97316',
      layer: 'under', alpha: 0.8,
    });
  }

  spawnBurst(x, y, colour, count) {
    for (let i = 0; i < count; i++) {
      const a = this.rng() * Math.PI * 2;
      const speed = 60 + this.rng() * 190;
      this.particles.push({
        x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        life: 0.5, maxLife: 0.5, size: 4 + this.rng() * 4,
        colour, layer: 'over', alpha: 0.95,
      });
    }
  }

  spawnConfetti(x, y) {
    const colours = ['#e63b2e', '#ffd94d', '#38bdf8', '#ec4899', '#16a34a', '#a855f7'];
    for (let i = 0; i < 130; i++) {
      const a = this.rng() * Math.PI * 2;
      const speed = 90 + this.rng() * 330;
      this.particles.push({
        x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 60,
        life: 1.6 + this.rng(), maxLife: 2.4, size: 7 + this.rng() * 7,
        colour: colours[i % colours.length], layer: 'over', shape: 'rect',
        rot: this.rng() * 6.28, alpha: 1,
      });
    }
  }

  updateParticles(dt) {
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= Math.exp(-1.6 * dt); p.vy *= Math.exp(-1.6 * dt);
      if (p.rot != null) p.rot += dt * 7;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  updateCamera(dt) {
    const focus = this.state === 'title'
      ? [...this.karts].sort((a, b) => b.progress - a.progress)[0]
      : this.karts[0];
    const lead = 90;
    const tx = focus.x + Math.cos(focus.angle) * lead * clamp(focus.speed / 448, 0, 1);
    const ty = focus.y + Math.sin(focus.angle) * lead * clamp(focus.speed / 448, 0, 1);
    const blend = Math.min(1, dt * 4.5);
    this.camera.x += (tx - this.camera.x) * blend;
    this.camera.y += (ty - this.camera.y) * blend;
    this.camera.angle += angleDelta(this.camera.angle, focus.angle) * Math.min(1, dt * 3.2);
    const targetZoom = focus.boostTime > 0 ? 1.06 : 1.18;
    this.camera.zoom += (targetZoom - this.camera.zoom) * Math.min(1, dt * 2.4);
    if (this.camera.shake > 0) this.camera.shake = Math.max(0, this.camera.shake - dt * 42);
  }

  frame(dt) {
    this.time += dt;
    if (this.banner) this.banner.time -= dt;
    if (this.state === 'title') {
      this.stepRace(dt, true);
      // Loop the demo forever.
      if (this.karts.every((k) => k.finished)) this.placeOnGrid(3);
    } else if (this.state === 'countdown') {
      this.countdown -= dt;
      const beep = Math.ceil(this.countdown);
      if (beep !== this.lastBeep && beep >= 0 && beep <= 3) {
        this.lastBeep = beep;
        this.sound.countBeep(beep === 0);
      }
      this.updateParticles(dt);
      if (this.countdown <= 0) {
        this.state = 'racing';
        for (const kart of this.karts) kart.lapStart = 0;
        this.showBanner('GO!', '', 1.0, '#4ade80');
      }
    } else if (this.state === 'racing') {
      if (!this.paused) {
        const steps = 2;
        for (let i = 0; i < steps; i++) this.stepRace(dt / steps, false);
        if (this.finishTimer != null) {
          this.finishTimer -= dt;
          if (this.finishTimer <= 0) {
            this.finishTimer = null;
            this.settleResults();
            this.state = 'results';
          }
        }
      }
    } else if (this.state === 'results') {
      this.updateParticles(dt);
      if (this.rng() < dt * 2.2) {
        const p = this.karts[0];
        this.spawnConfetti(p.x + (this.rng() - 0.5) * 500, p.y + (this.rng() - 0.5) * 300);
      }
    }
    this.updateCamera(dt);
    const player = this.karts[0];
    this.sound.setEngine(clamp(Math.abs(player.forwardSpeed) / 560, 0, 1),
      this.state === 'racing' || this.state === 'countdown');
    this.sound.updateMusic(dt, this.state !== 'title' || true);

    drawWorld(ctx, this, W, H);
    this.buttons = [];
    if (this.state === 'title') drawTitle(ctx, this, W, H);
    else if (this.state === 'results') drawResults(ctx, this, W, H);
    else drawHud(ctx, this, W, H);
  }

  settleResults() {
    // Anyone still out gets a projected time from their remaining distance.
    for (const kart of this.karts) {
      if (!kart.finished) {
        const remaining = this.totalLaps * this.track.count - kart.progress;
        kart.finishTime = this.raceTime + Math.max(0, remaining) * 0.055;
        kart.finished = true;
      }
    }
    this.updatePositions();
  }
}

const game = new Game();

// Staged scenes for screenshots: real simulation, fast-forwarded.
function stageShot(kind) {
  if (kind === 'grid') {
    game.startRace();
    game.placeOnGrid(7); // player at the back: whole grid in frame
    game.state = 'countdown';
    game.countdown = 2.4;
    game.banner = null;
    const player = game.karts[0];
    game.snapCamera(player);
    game.camera.x += Math.cos(player.angle) * 170;
    game.camera.y += Math.sin(player.angle) * 170;
    game.camera.zoom = 0.8;
  } else if (kind === 'race') {
    game.startRace();
    game.state = 'racing';
    game.banner = null;
    for (let i = 0; i < 60 * 16; i++) game.stepRace(1 / 60, true);
    const player = game.karts[0];
    player.item = 'orb';
    game.items.useItem(player, []); // seeker orb in flight for the shot
    for (let i = 0; i < 60 * 0.32; i++) game.stepRace(1 / 60, true);
    player.item = 'orb';
    player.boostTime = 1.2;
    game.showBanner('', '', 0);
    game.banner = null;
    game.snapCamera(player);
    game.updateCamera(1);
  } else if (kind === 'finish') {
    game.loadTrack(1);
    game.startRace();
    game.state = 'racing';
    game.banner = null;
    for (let i = 0; i < 60 * 18; i++) game.stepRace(1 / 60, true);
    // Final lap, player leading into the line with two rivals in frame.
    const player = game.karts[0];
    const line = game.totalLaps * game.track.count;
    const place = (kart, samplesBeforeLine, lateral, speed) => {
      kart.finished = false;
      kart.finishTime = null;
      kart.lap = game.totalLaps;
      kart.progress = line - samplesBeforeLine;
      kart.sampleIndex = ((game.track.count - samplesBeforeLine) % game.track.count + game.track.count) % game.track.count;
      const p = pointAt(game.track, -samplesBeforeLine, lateral);
      kart.x = p.x; kart.y = p.y; kart.angle = p.angle;
      kart.vx = Math.cos(p.angle) * speed;
      kart.vy = Math.sin(p.angle) * speed;
      kart.spinTime = 0;
    };
    place(player, 34, -20, 480);
    player.boostTime = 1.4;
    player.item = 'boost';
    const rivals = game.karts.filter((k) => k !== player)
      .sort((a, b) => b.progress - a.progress);
    place(rivals[0], 62, 34, 452);
    place(rivals[1], 88, -38, 446);
    rivals.slice(2).forEach((kart, i) => { kart.progress = line - 200 - i * 90; kart.finished = false; kart.finishTime = null; });
    game.updatePositions();
    for (let i = 0; i < 60 * 0.92; i++) game.stepRace(1 / 60, true);
    if (game.banner) game.banner.time = game.banner.total - 0.35;
    game.snapCamera(player);
    game.updateCamera(1);
  } else if (kind === 'results') {
    game.startRace();
    game.state = 'racing';
    game.banner = null;
    for (let i = 0; i < 60 * 150 && !game.karts[0].finished; i++) game.stepRace(1 / 60, true);
    game.settleResults();
    game.state = 'results';
    game.banner = null;
    game.snapCamera(game.karts[0]);
  }
  game.frame(0.016);
}

const shot = params.get('shot');
if (shot) {
  stageShot(shot);
} else {
  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    game.frame(dt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
