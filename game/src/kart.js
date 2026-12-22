// Karts: arcade drift physics (velocity split into forward / lateral grip),
// the racer roster, and the AI driver that follows the racing line.

import { clamp, angleDelta } from './rng.js';
import { nearestIndex, sampleAt, surfaceAt } from './track.js';

export const RACERS = [
  { name: 'YOU',        body: '#e63b2e', trim: '#ffd94d', helmet: '#f7f7f7', skill: 1.0 },
  { name: 'Ziggy',      body: '#2563eb', trim: '#ffffff', helmet: '#ffd94d', skill: 0.985 },
  { name: 'Momo',       body: '#ec4899', trim: '#ffffff', helmet: '#7dd3fc', skill: 0.972 },
  { name: 'Capt. Kelp', body: '#0d9488', trim: '#fde68a', helmet: '#134e4a', skill: 0.965 },
  { name: 'Nova',       body: '#7c3aed', trim: '#f0abfc', helmet: '#1e1b4b', skill: 0.955 },
  { name: 'Biscuit',    body: '#d97706', trim: '#fff7ed', helmet: '#7c2d12', skill: 0.945 },
  { name: 'Pepper',     body: '#16a34a', trim: '#fef08a', helmet: '#14532d', skill: 0.935 },
  { name: 'Orbit',      body: '#475569', trim: '#38bdf8', helmet: '#e2e8f0', skill: 0.925 },
];

const TOP_SPEED = 448;
const BOOST_SPEED = 648;
const ACCEL = 330;

export class Kart {
  constructor(roster, isPlayer) {
    this.name = roster.name;
    this.body = roster.body;
    this.trim = roster.trim;
    this.helmet = roster.helmet;
    this.skill = roster.skill;
    this.isPlayer = isPlayer;
    this.reset(0, 0, 0, 0);
  }

  reset(x, y, angle, sampleIndex) {
    this.x = x; this.y = y; this.angle = angle;
    this.vx = 0; this.vy = 0;
    this.sampleIndex = sampleIndex;
    this.progress = 0;          // unwrapped centreline samples from the grid
    this.lap = 1;
    this.position = 8;
    this.surface = 'road';
    this.boostTime = 0;
    this.spinTime = 0;
    this.shieldTime = 0;
    this.drifting = false;
    this.driftCharge = 0;
    this.driftDir = 0;
    this.item = null;
    this.roulette = 0;
    this.finished = false;
    this.finishTime = null;
    this.lapStart = 0;
    this.bestLap = null;
    this.lastLap = null;
    this.wrongWay = false;
    this.steerVis = 0;
    this.aiOffset = 0;
    this.aiOffsetTarget = 0;
    this.aiTimer = 0;
    this.itemTimer = 0;
    this.padCooldown = 0;
  }

  get speed() { return Math.hypot(this.vx, this.vy); }
  get forwardSpeed() { return this.vx * Math.cos(this.angle) + this.vy * Math.sin(this.angle); }

  // control: { throttle: -1..1, steer: -1..1, drift: bool }
  drive(control, dt, track) {
    const fx = Math.cos(this.angle), fy = Math.sin(this.angle);
    let fwd = this.vx * fx + this.vy * fy;
    let lat = -this.vx * fy + this.vy * fx;

    if (this.spinTime > 0) {
      this.spinTime -= dt;
      this.angle += dt * 11 * (this.spinTime > 0.25 ? 1 : this.spinTime / 0.25);
      fwd *= Math.exp(-2.6 * dt);
      lat *= Math.exp(-2.6 * dt);
      this.vx = fx * fwd - fy * lat;
      this.vy = fy * fwd + fx * lat;
      this.integrate(dt, track);
      return;
    }

    const boosting = this.boostTime > 0;
    if (boosting) this.boostTime -= dt;
    let top = (boosting ? BOOST_SPEED : TOP_SPEED) * (this.isPlayer ? 1 : this.skill + (this.skillBoost || 0));
    if (this.surface === 'rough') top *= 0.42;
    if (this.surface === 'dirt') top *= 0.82;

    // Steering bites harder at speed, and much harder while drifting.
    const speedRatio = clamp(Math.abs(fwd) / TOP_SPEED, 0, 1.3);
    const wantDrift = control.drift && Math.abs(control.steer) > 0.25 && fwd > 190;
    if (wantDrift && !this.drifting) { this.drifting = true; this.driftDir = Math.sign(control.steer); this.driftCharge = 0; }
    if (this.drifting) {
      if (!control.drift || fwd < 120) {
        if (this.driftCharge > 0.55) this.boostTime = Math.max(this.boostTime, 0.55 + this.driftCharge * 0.5);
        this.drifting = false; this.driftCharge = 0;
      } else {
        this.driftCharge = Math.min(1.4, this.driftCharge + dt);
      }
    }
    const turnRate = (this.drifting ? 2.55 : 1.95) * clamp(speedRatio * 1.6, 0, 1);
    this.angle += control.steer * turnRate * dt * (fwd < -5 ? -1 : 1);
    this.steerVis += (control.steer - this.steerVis) * Math.min(1, dt * 10);

    // Re-split velocity along the (possibly new) heading, then grip kills
    // lateral slide — weakly while drifting, which is what makes the slide.
    const nfx = Math.cos(this.angle), nfy = Math.sin(this.angle);
    fwd = this.vx * nfx + this.vy * nfy;
    lat = -this.vx * nfy + this.vy * nfx;
    const grip = this.drifting ? 2.1 : (this.surface === 'dirt' ? 5.5 : 8.5);
    lat *= Math.exp(-grip * dt);

    if (control.throttle > 0) {
      const pull = ACCEL * control.throttle * clamp(1 - fwd / (top * 1.12), 0.06, 1);
      fwd += pull * dt;
    } else if (control.throttle < 0) {
      fwd += (fwd > 12 ? -560 : -210) * dt; // brake, then reverse
      fwd = Math.max(fwd, -150);
    }
    if (boosting) fwd += 520 * dt;
    const drag = this.surface === 'rough' ? 1.15 : 0.22;
    fwd *= Math.exp(-drag * dt * (control.throttle > 0 ? 0.35 : 1));
    if (fwd > top) fwd += (top - fwd) * Math.min(1, dt * 1.6);

    this.vx = nfx * fwd - nfy * lat;
    this.vy = nfy * fwd + nfx * lat;
    this.integrate(dt, track);
  }

  integrate(dt, track) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    const near = nearestIndex(track, this.x, this.y, this.sampleIndex);
    let delta = near.index - this.sampleIndex;
    if (delta > track.count / 2) delta -= track.count;
    if (delta < -track.count / 2) delta += track.count;
    this.progress += delta;
    this.sampleIndex = near.index;
    this.centreDistance = near.distance;
    this.surface = surfaceAt(track, this.x, this.y, near.distance);
    const s = sampleAt(track, near.index);
    this.wrongWay = this.forwardSpeed > 90 &&
      (Math.cos(this.angle) * s.tx + Math.sin(this.angle) * s.ty) < -0.35;
    if (this.shieldTime > 0) this.shieldTime -= dt;
    if (this.padCooldown > 0) this.padCooldown -= dt;
  }

  hitByItem() {
    if (this.shieldTime > 0) { this.shieldTime = 0; return 'blocked'; }
    if (this.spinTime > 0) return 'already';
    this.spinTime = 1.15;
    this.drifting = false;
    this.driftCharge = 0;
    return 'spun';
  }
}

// AI driver: aim at a point up the centreline with a wandering lateral
// offset, lift off for curvature ahead, mild rubber-banding toward the
// player's pace so races stay close.
export function aiControl(kart, track, dt, playerProgress, rng) {
  kart.aiTimer -= dt;
  if (kart.aiTimer <= 0) {
    kart.aiTimer = 1.6 + rng() * 2.2;
    kart.aiOffsetTarget = (rng() * 2 - 1) * (track.width / 2 - 34);
  }
  kart.aiOffset += (kart.aiOffsetTarget - kart.aiOffset) * Math.min(1, dt * 0.7);

  const lookAhead = 26 + kart.speed * 0.055;
  const target = sampleAt(track, kart.sampleIndex + lookAhead);
  const tx = target.x + target.nx * kart.aiOffset;
  const ty = target.y + target.ny * kart.aiOffset;
  const want = Math.atan2(ty - kart.y, tx - kart.x);
  const diff = angleDelta(kart.angle, want);
  const steer = clamp(diff * 2.4, -1, 1);

  let curveAhead = 0;
  for (const ahead of [18, 34, 52, 74]) {
    curveAhead = Math.max(curveAhead, sampleAt(track, kart.sampleIndex + ahead).curve);
  }
  let throttle = 1;
  if (curveAhead > 0.55 && kart.speed > 330) throttle = 0.25;
  else if (curveAhead > 0.38 && kart.speed > 395) throttle = 0.55;
  if (Math.abs(diff) > 1.1) throttle = Math.min(throttle, 0.2);

  // Rubber band: trailing AI gets a whisper of pace, leaders ease off.
  const gap = (playerProgress - kart.progress) / track.count; // in laps
  kart.skillBoost = clamp(gap * 0.05, -0.018, 0.03);

  const drift = Math.abs(diff) > 0.42 && kart.speed > 300 && curveAhead > 0.3;
  return { throttle, steer, drift };
}
