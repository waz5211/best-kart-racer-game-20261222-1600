// Prism Coast Grand Prix — the conductor of the whole show.
//
// This module owns everything that is about *the race* rather than about
// a single kart or a single pixel: the state machine (attract-mode title,
// countdown lights, live racing, results podium), keyboard and pointer
// input, the pause menu, lap and position bookkeeping, the commentary
// feed that narrates overtakes and item hits, per-race statistics for
// the results screen, and the particle layer. The heavy lifting lives
// elsewhere — physics in kart.js, items in items.js, drawing in
// render.js and hud.js — so what follows is mostly glue, timing and
// judgement calls about when things should happen.
//
// Two URL switches exist for screenshots and demos: ?demo=1 hands the
// player's kart to the autopilot, and ?shot=grid|race|finish|results
// stages a deterministic scene by fast-forwarding the real simulation.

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

const PAUSE_OPTIONS = [
  { id: 'resume', label: 'Resume race' },
  { id: 'restart', label: 'Restart race' },
  { id: 'reset', label: 'Reset kart to track' },
  { id: 'mute', label: 'Toggle sound' },
  { id: 'title', label: 'Quit to title' },
];

class Game {
  constructor() {
    this.sound = new SoundEngine();
    // One seeded generator for the whole session: demo races, item
    // timers and confetti all draw from it, which keeps the staged
    // screenshot scenes reproducible run after run.
    this.rng = makeRng(20261222);
    this.selectedTrack = 0;
    this.totalLaps = 3;
    this.time = 0;               // wall-clock seconds since boot (UI pulses)
    this.buttons = [];           // rebuilt by hud.js every frame
    this.keys = new Set();
    this.paused = false;
    this.pauseSelection = 0;     // highlighted row in the pause menu
    this.demo = params.has('demo');
    this.feed = [];              // short commentary lines, newest last
    this.stats = this.freshStats();
    this.loadTrack(0);
    this.setupTitleDemo();
    this.bindInput();
  }

  // Counters the results screen brags about. Reset on every grid-up so
  // a rematch never inherits the previous race's heroics.
  freshStats() {
    return {
      itemsUsed: 0, itemsLanded: 0, timesSpun: 0, shieldsBlocked: 0,
      driftBoosts: 0, padsHit: 0, overtakes: 0, bestPosition: 8,
      topSpeedKmh: 0, lapTimes: [],
    };
  }

  // Push a line onto the commentary feed. Lines age out in frame();
  // the feed is capped so a chaotic final lap cannot flood the HUD.
  announce(text, colour = '#ffffff') {
    this.feed.push({ text, colour, born: this.time });
    if (this.feed.length > 5) this.feed.splice(0, this.feed.length - 5);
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
    this.finishTimer = null;
    this.lastKnownPosition = null;
    this.pendingPosition = null; // position awaiting confirmation
    this.pendingPositionTime = 0;
    this.gapAhead = null;        // seconds to the kart in front (HUD)
    this.gapBehind = null;       // seconds to the kart behind (HUD)
  }

  placeOnGrid(playerSlot = 5) {
    // Staggered two-column grid behind the line. The player slots in
    // mid-pack by default: close enough to smell the lead, far enough
    // back that the first corner is a genuine fight. Rivals keep their
    // roster order around the player so the grid looks the same on
    // every visit to a track.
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
      // Start each AI on its own side of the road; the wander logic in
      // kart.js takes over once the lights go out.
      kart.aiOffset = lateral * 0.6;
      kart.aiOffsetTarget = lateral * 0.6;
      kart.itemTimer = 0.8 + this.rng() * 2.6;
    });
    this.items.reset(this.track);
    this.particles = [];
    this.feed = [];
    this.stats = this.freshStats();
    this.raceTime = 0;
    this.finishTimer = null;
    this.updatePositions();
    this.lastKnownPosition = this.karts[0].position;
    this.stats.bestPosition = this.karts[0].position;
    this.snapCamera(this.karts[0]);
  }

  setupTitleDemo() {
    this.state = 'title';
    this.placeOnGrid(3);
    this.state = 'title';
    this.paused = false;
    // Fast-forward seven seconds so the title screen opens on a race
    // already in full swing instead of a frozen grid.
    for (let i = 0; i < 60 * 7; i++) this.stepRace(1 / 60, true);
    this.feed = []; // the demo's overtakes are not the player's story
  }

  startRace() {
    this.loadTrack(this.selectedTrack);
    this.placeOnGrid(5);
    this.state = 'countdown';
    this.countdown = 3.6;
    this.lastBeep = 4;
    this.paused = false;
    this.pauseSelection = 0;
    this.showBanner(this.track.def.name.toUpperCase(),
      `${this.totalLaps} lap${this.totalLaps === 1 ? '' : 's'} · ${this.karts.length} karts · good luck!`, 2.2);
    this.announce(`${this.track.def.name} — lights out soon`, '#ffd94d');
  }

  // Seconds between two karts, estimated from centreline samples.
  // Samples are roughly 11 world units apart and a kart at racing
  // pace covers about 40 of them a second, which is close enough for
  // a HUD gap readout that only needs one decimal place.
  gapSeconds(ahead, behind) {
    if (!ahead || !behind) return null;
    const samples = ahead.progress - behind.progress;
    if (samples < 0) return null;
    return samples / 40;
  }

  refreshGaps() {
    const order = [...this.karts].sort((a, b) => a.position - b.position);
    const me = order.findIndex((k) => k.isPlayer);
    this.gapAhead = me > 0 ? this.gapSeconds(order[me - 1], order[me]) : null;
    this.gapBehind = me >= 0 && me < order.length - 1
      ? this.gapSeconds(order[me], order[me + 1]) : null;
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

      // The pause menu swallows navigation keys first: while it is up,
      // arrows move the highlight instead of steering a frozen kart.
      if (this.paused && this.state === 'racing') {
        if (key === 'arrowup' || key === 'w') {
          this.pauseSelection = (this.pauseSelection + PAUSE_OPTIONS.length - 1) % PAUSE_OPTIONS.length;
          return;
        }
        if (key === 'arrowdown' || key === 's') {
          this.pauseSelection = (this.pauseSelection + 1) % PAUSE_OPTIONS.length;
          return;
        }
        if (key === 'enter' || key === ' ') {
          this.choosePauseOption(PAUSE_OPTIONS[this.pauseSelection].id);
          return;
        }
        if (key === 'p' || key === 'escape') { this.paused = false; return; }
      }

      if (key === 'm') {
        this.sound.muted = !this.sound.muted;
        this.announce(this.sound.muted ? 'Sound off' : 'Sound on', '#7dd3fc');
      }
      if ((key === 'p' || key === 'escape') && this.state === 'racing') {
        this.paused = true;
        this.pauseSelection = 0;
      }
      if (key === ' ' || key === 'e') this.usePlayerItem();
      if (key === 'r' && this.state === 'racing' && !this.paused) this.resetPlayerToTrack();
      if (key === 'enter') {
        if (this.state === 'title' || this.state === 'results') this.startRace();
      }
      if (this.state === 'title') {
        if (key === 'arrowleft' || key === 'a') this.switchTrack(0);
        if (key === 'arrowright' || key === 'd') this.switchTrack(1);
        if (key === '1') this.totalLaps = 1;
        if (key === '3') this.totalLaps = 3;
        if (key === '5') this.totalLaps = 5;
      }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    // Losing focus mid-race should not mean driving into a wall while
    // the player answers the door: auto-pause and drop held keys.
    addEventListener('blur', () => {
      this.keys.clear();
      if (this.state === 'racing') { this.paused = true; this.pauseSelection = 0; }
    });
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
      if (this.state === 'racing' && !this.paused) this.usePlayerItem();
    });
  }

  choosePauseOption(id) {
    if (id === 'resume') {
      this.paused = false;
    } else if (id === 'restart') {
      this.startRace();
    } else if (id === 'reset') {
      this.paused = false;
      this.resetPlayerToTrack();
      this.announce('Back on the racing line', '#7dd3fc');
    } else if (id === 'mute') {
      this.sound.muted = !this.sound.muted;
      this.announce(this.sound.muted ? 'Sound off' : 'Sound on', '#7dd3fc');
    } else if (id === 'title') {
      this.paused = false;
      this.loadTrack(this.selectedTrack);
      this.setupTitleDemo();
    }
  }

  switchTrack(index) {
    if (index === this.selectedTrack) return;
    this.loadTrack(index);
    this.setupTitleDemo();
  }

  pressButton(action) {
    if (action.startsWith('track-')) this.switchTrack(Number(action.slice(6)));
    else if (action.startsWith('laps-')) this.totalLaps = Number(action.slice(5));
    else if (action.startsWith('pause-')) this.choosePauseOption(action.slice(6));
    else if (action === 'start' || action === 'again') this.startRace();
    else if (action === 'title') { this.loadTrack(this.selectedTrack); this.setupTitleDemo(); }
  }

  usePlayerItem() {
    if (this.state !== 'racing' || this.paused) return;
    const events = [];
    if (this.items.useItem(this.karts[0], events)) this.handleEvents(events);
  }

  resetPlayerToTrack() {
    // Drop the player back onto the centreline facing the right way,
    // rolling at a gentle pace so the reset feels like a rescue
    // marshal's push rather than a full stop.
    const player = this.karts[0];
    const p = pointAt(this.track, player.sampleIndex, 0);
    player.x = p.x; player.y = p.y; player.angle = p.angle;
    player.vx = Math.cos(p.angle) * 90;
    player.vy = Math.sin(p.angle) * 90;
    player.spinTime = 0;
    player.drifting = false;
    player.driftCharge = 0;
    this.spawnBurst(player.x, player.y, '#7dd3fc', 12);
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

  // Should this AI kart fire its item right now? A flat random timer
  // made rivals waste seeker orbs while leading and burn turbos into
  // hairpins, so the decision now reads the race: defensive items come
  // out when someone is close behind, orbs only when a target is
  // genuinely ahead within reach, and turbos wait for a straight.
  aiWantsToFire(kart) {
    const order = [...this.karts].sort((a, b) => a.position - b.position);
    const slot = order.findIndex((k) => k === kart);
    const ahead = slot > 0 ? order[slot - 1] : null;
    const behind = slot < order.length - 1 ? order[slot + 1] : null;
    const gapAhead = ahead ? ahead.progress - kart.progress : Infinity;
    const gapBehind = behind ? kart.progress - behind.progress : Infinity;
    const curve = sampleAt(this.track, kart.sampleIndex + 30).curve;
    switch (kart.item) {
      case 'shield':
        // Pop it when a chaser is close enough to be a threat, or
        // after holding it a while — an unused shield helps nobody.
        return gapBehind < 90 || kart.itemTimer < -4;
      case 'slick':
        return gapBehind < 70 && curve < 0.45;
      case 'orb':
        return gapAhead > 12 && gapAhead < 260;
      case 'boost':
      case 'triple':
        return curve < 0.32 && kart.spinTime <= 0;
      default:
        return true;
    }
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
        if (kart.isPlayer) kart.skill = 1.012; // autopilot drives a touch sharper
        if (kart.item && !kart.finished) {
          kart.itemTimer -= dt;
          if (kart.itemTimer <= 0 && this.aiWantsToFire(kart)) {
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
    this.refreshGaps();
    this.handleEvents(events);
    this.updateParticles(dt);
    if (this.state === 'racing' || autopilotAll) this.raceTime += dt;

    if (this.state === 'racing') {
      // Player bookkeeping for the feed and the results screen. Stats
      // count even under the autopilot (demo and staged scenes should
      // still tell a truthful story); only the commentary is muted
      // when nobody human is holding the wheel.
      const kmh = Math.round(Math.abs(player.forwardSpeed) * 0.36);
      if (kmh > this.stats.topSpeedKmh) this.stats.topSpeedKmh = kmh;
      if (player.position < this.stats.bestPosition) {
        this.stats.bestPosition = player.position;
      }
      // Position changes only count once they stick for most of a
      // second: karts running door-to-door swap the order several
      // times a corner, and counting every flicker would inflate
      // both the overtake tally and the commentary feed.
      if (this.lastKnownPosition == null) {
        this.lastKnownPosition = player.position;
      } else if (player.position === this.lastKnownPosition) {
        this.pendingPosition = null;
        this.pendingPositionTime = 0;
      } else {
        if (this.pendingPosition !== player.position) {
          this.pendingPosition = player.position;
          this.pendingPositionTime = 0;
        }
        this.pendingPositionTime += dt;
        if (this.pendingPositionTime >= 0.8) {
          if (player.position < this.lastKnownPosition) {
            this.stats.overtakes += this.lastKnownPosition - player.position;
            if (!autopilotAll) this.announce(`Up to ${ordinal(player.position)}!`, '#4ade80');
          } else if (player.spinTime <= 0 && !autopilotAll) {
            this.announce(`Down to ${ordinal(player.position)}`, '#fca5a5');
          }
          this.lastKnownPosition = player.position;
          this.pendingPosition = null;
          this.pendingPositionTime = 0;
        }
      }
    }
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
    if (lapProgress <= kart.lap || kart.finished) return;
    kart.lap = lapProgress;
    const lapTime = this.raceTime - kart.lapStart;
    // The opening partial lap (grid to line) is not a real lap time;
    // only record laps that started on the line.
    const isRealLap = kart.lapStart > 0 || lapTime > 5;
    let newBest = false;
    if (isRealLap) {
      kart.lastLap = lapTime;
      if (kart.bestLap == null || lapTime < kart.bestLap) {
        kart.bestLap = lapTime;
        newBest = kart.lap > 2; // lap 1 is always a "best" by default
      }
      if (kart.isPlayer) this.stats.lapTimes.push(lapTime);
    }
    kart.lapStart = this.raceTime;
    if (kart.lap > this.totalLaps) {
      kart.finished = true;
      kart.finishTime = this.raceTime;
      events.push({ type: 'finish', kart });
      return;
    }
    if (kart.isPlayer && this.state === 'racing') {
      if (kart.lap === this.totalLaps && this.totalLaps > 1) {
        this.showBanner('FINAL LAP!', 'Bring it home!', 2.0, '#f97316');
        this.announce('Final lap — empty the tank', '#f97316');
      } else if (newBest) {
        this.showBanner('LAP ' + kart.lap, 'New personal best!', 1.6, '#4ade80');
      } else {
        this.showBanner('LAP ' + kart.lap, '', 1.4, '#ffffff');
      }
      this.sound.lap();
    } else if (!kart.isPlayer && kart.lap === this.totalLaps && this.state === 'racing') {
      this.announce(`${kart.name} starts the final lap`, '#e5e7eb');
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
      const mine = kart.isPlayer && this.state === 'racing';
      if (event.type === 'pickup' && kart.isPlayer) this.sound.pickup();
      if (event.type === 'item-ready' && kart.isPlayer) this.sound.itemReady();
      if (event.type === 'use') {
        if (event.item === 'boost' || event.item === 'triple') this.sound.boost();
        if (event.item === 'orb') this.sound.launch();
        if (mine) {
          this.stats.itemsUsed++;
          this.spawnBurst(kart.x, kart.y, '#ffd94d', 10);
        } else if (event.item === 'orb' && this.state === 'racing') {
          // Warn the player when a rival looses a seeker: hearing it
          // coming is half the defence.
          this.announce(`${kart.name} fired a seeker orb!`, '#c4b5fd');
        }
      }
      if (event.type === 'pad' && kart.isPlayer) {
        this.sound.boost();
        if (mine) this.stats.padsHit++;
      }
      if (event.type === 'drift-boost' && kart.isPlayer) {
        this.sound.boost();
        if (mine) this.stats.driftBoosts++;
      }
      if (event.type === 'hit') {
        this.spawnBurst(event.x, event.y, event.result === 'blocked' ? '#67e8f9' : '#fbbf24', 16);
        if (event.result === 'blocked') this.sound.shieldPop(); else this.sound.hit();
        if (mine) {
          this.camera.shake = 14;
          if (event.result === 'spun') {
            this.stats.timesSpun++;
            this.showBanner('SPUN OUT!', '', 1.1, '#ef4444');
          }
          if (event.result === 'blocked') {
            this.stats.shieldsBlocked++;
            this.showBanner('SHIELD BLOCKED IT!', '', 1.2, '#67e8f9');
          }
        } else if (this.state === 'racing' && event.result === 'spun') {
          this.stats.itemsLanded++;
          this.announce(`${kart.name} spun out!`, '#fbbf24');
        }
      }
      if (event.type === 'finish') {
        this.spawnConfetti(kart.x, kart.y);
        if (kart.isPlayer) {
          this.updatePositions();
          this.refreshGaps();
          const verdict = kart.position === 1 ? 'Champion of the coast!'
            : kart.position <= 3 ? 'On the podium!' : 'What a race!';
          this.showBanner('🏁 FINISH — ' + ordinal(kart.position).toUpperCase() + '!',
            verdict, 3.2);
          this.sound.fanfare();
          this.finishTimer = 3.4;
        } else if (this.state === 'racing') {
          this.announce(`${kart.name} finished ${ordinal(kart.position)}`, '#e5e7eb');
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
    if (this.banner && this.banner.time > 0) this.banner.time -= dt;
    // Commentary lines live for five seconds, then fade from the feed.
    this.feed = this.feed.filter((line) => this.time - line.born < 5);
    if (this.state === 'title') {
      this.stepRace(dt, true);
      // The attract race loops forever behind the menu.
      if (this.karts.every((k) => k.finished)) {
        this.placeOnGrid(3);
        this.state = 'title';
      }
    } else if (this.state === 'countdown') {
      this.countdown -= dt;
      const beep = Math.ceil(this.countdown);
      if (beep !== this.lastBeep && beep >= 0 && beep <= 3) {
        this.lastBeep = beep;
        this.sound.countBeep(beep === 0);
      }
      // Let players rev on the grid: held throttle shakes the kart a
      // little and spins up the engine note, but nobody moves early.
      const player = this.karts[0];
      if (this.playerControl().throttle > 0) {
        player.x += (this.rng() - 0.5) * 1.6;
        player.y += (this.rng() - 0.5) * 1.6;
      }
      this.updateParticles(dt);
      if (this.countdown <= 0) {
        this.state = 'racing';
        for (const kart of this.karts) kart.lapStart = 0;
        this.raceTime = 0;
        this.showBanner('GO!', '', 1.0, '#4ade80');
        this.announce('Lights out — go go go!', '#4ade80');
      }
    } else if (this.state === 'racing') {
      if (!this.paused) {
        // Two physics substeps keep kart-to-kart collisions stable at
        // boost speed without paying for a full fixed-timestep loop.
        const steps = 2;
        for (let i = 0; i < steps; i++) this.stepRace(dt / steps, false);
        if (this.finishTimer != null) {
          this.finishTimer -= dt;
          if (this.finishTimer <= 0) {
            this.finishTimer = null;
            this.settleResults();
            this.state = 'results';
            this.feed = [];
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
