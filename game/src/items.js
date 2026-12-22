// Items: glowing pickup boxes on the track, the position-weighted roulette
// that fills your slot, and what each item does when fired — turbo boosts,
// a homing seeker orb, a dropped oil slick and a shield bubble.

import { clamp } from './rng.js';

export const ITEMS = {
  boost:  { label: 'TURBO',   icon: '»', colour: '#f97316' },
  triple: { label: 'TRIPLE TURBO', icon: '»»', colour: '#ef4444' },
  orb:    { label: 'SEEKER ORB', icon: '◎', colour: '#a855f7' },
  slick:  { label: 'OIL SLICK', icon: '●', colour: '#334155' },
  shield: { label: 'SHIELD',  icon: '⬡', colour: '#06b6d4' },
};

// Comeback weighting: the further back you are, the stronger the pull.
export function rollItem(position, fieldSize, rng) {
  const backness = fieldSize <= 1 ? 0 : (position - 1) / (fieldSize - 1);
  const table = [
    ['slick', 26 - backness * 16],
    ['shield', 20 - backness * 6],
    ['boost', 30],
    ['orb', 8 + backness * 22],
    ['triple', 2 + backness * 20],
  ];
  let total = 0;
  for (const [, w] of table) total += w;
  let roll = rng() * total;
  for (const [id, w] of table) { roll -= w; if (roll <= 0) return id; }
  return 'boost';
}

export class ItemField {
  constructor(track) {
    this.boxes = track.itemRows.flat();
    this.orbs = [];    // { x, y, angle, owner, target, life }
    this.slicks = [];  // { x, y, owner, age }
  }

  reset(track) {
    this.boxes = track.itemRows.flat();
    for (const box of this.boxes) { box.active = true; box.respawn = 0; }
    this.orbs = [];
    this.slicks = [];
  }

  // Returns the kart that picked a box up this step, if any (for sound).
  update(dt, karts, rng, events) {
    for (const box of this.boxes) {
      if (!box.active) {
        box.respawn -= dt;
        if (box.respawn <= 0) box.active = true;
        continue;
      }
      for (const kart of karts) {
        if (kart.finished || kart.item || kart.roulette > 0) continue;
        const d2 = (kart.x - box.x) ** 2 + (kart.y - box.y) ** 2;
        if (d2 < 34 * 34) {
          box.active = false;
          box.respawn = 6;
          kart.roulette = 0.85;
          kart.pendingItem = rollItem(kart.position, karts.length, rng);
          events.push({ type: 'pickup', kart });
          break;
        }
      }
    }
    for (const kart of karts) {
      if (kart.roulette > 0) {
        kart.roulette -= dt;
        if (kart.roulette <= 0) {
          kart.item = kart.pendingItem;
          kart.pendingItem = null;
          events.push({ type: 'item-ready', kart });
        }
      }
    }
    this.updateOrbs(dt, karts, events);
    this.updateSlicks(dt, karts, events);
  }

  updateOrbs(dt, karts, events) {
    for (const orb of this.orbs) {
      orb.life -= dt;
      // Re-acquire: nearest kart ahead of the owner that is not finished.
      if (!orb.target || orb.target.finished) {
        orb.target = null;
        let best = Infinity;
        for (const kart of karts) {
          if (kart === orb.owner || kart.finished) continue;
          const ahead = kart.progress - orb.owner.progress;
          if (ahead > -4 && ahead < best) { best = ahead; orb.target = kart; }
        }
      }
      if (orb.target) {
        const want = Math.atan2(orb.target.y - orb.y, orb.target.x - orb.x);
        let diff = want - orb.angle;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        orb.angle += clamp(diff, -2.6 * dt, 2.6 * dt);
      }
      orb.x += Math.cos(orb.angle) * 690 * dt;
      orb.y += Math.sin(orb.angle) * 690 * dt;
      for (const kart of karts) {
        if (kart === orb.owner || kart.finished || orb.life <= 0) continue;
        if ((kart.x - orb.x) ** 2 + (kart.y - orb.y) ** 2 < 36 * 36) {
          orb.life = 0;
          events.push({ type: 'hit', kart, result: kart.hitByItem(), x: orb.x, y: orb.y });
        }
      }
    }
    this.orbs = this.orbs.filter((o) => o.life > 0);
  }

  updateSlicks(dt, karts, events) {
    for (const slick of this.slicks) {
      slick.age += dt;
      if (slick.age < 0.8) continue; // grace for the kart that dropped it
      for (const kart of karts) {
        if (kart.finished) continue;
        if ((kart.x - slick.x) ** 2 + (kart.y - slick.y) ** 2 < 30 * 30) {
          slick.age = 999;
          events.push({ type: 'hit', kart, result: kart.hitByItem(), x: slick.x, y: slick.y });
          break;
        }
      }
    }
    this.slicks = this.slicks.filter((s) => s.age < 26);
  }

  useItem(kart, events) {
    if (!kart.item || kart.finished) return false;
    const item = kart.item;
    if (item === 'boost') {
      kart.boostTime = Math.max(kart.boostTime, 1.15);
      kart.item = null;
    } else if (item === 'triple') {
      kart.boostTime = Math.max(kart.boostTime, 1.15);
      kart.tripleLeft = (kart.tripleLeft || 3) - 1;
      if (kart.tripleLeft <= 0) { kart.item = null; kart.tripleLeft = 0; }
    } else if (item === 'orb') {
      this.orbs.push({
        x: kart.x + Math.cos(kart.angle) * 40,
        y: kart.y + Math.sin(kart.angle) * 40,
        angle: kart.angle, owner: kart, target: null, life: 7,
      });
      kart.item = null;
    } else if (item === 'slick') {
      this.slicks.push({
        x: kart.x - Math.cos(kart.angle) * 44,
        y: kart.y - Math.sin(kart.angle) * 44,
        owner: kart, age: 0,
      });
      kart.item = null;
    } else if (item === 'shield') {
      kart.shieldTime = 9;
      kart.item = null;
    }
    events.push({ type: 'use', kart, item });
    return true;
  }
}
