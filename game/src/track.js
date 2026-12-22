// Track definitions and geometry: closed Catmull-Rom splines sampled into a
// centreline with tangents, normals and curvature, plus the furniture that
// lives on a track (item-box rows, boost pads, a dirt shortcut, scenery).

import { makeRng, rngRange, clamp } from './rng.js';

export const TRACK_WIDTH = 196;

export const TRACKS = [
  {
    id: 'prism-coast',
    name: 'Prism Coast',
    tagline: 'Seaside sweepers, a lighthouse hairpin and a sandy shortcut.',
    palette: {
      ground: '#3f9e57', groundDark: '#35854a', speckle: '#2f7a42', flower: '#ffd94d',
      asphalt: '#454b57', asphaltEdge: '#f4f6f8', kerbA: '#e23b3b', kerbB: '#f7f7f7',
      water: '#1f8fc4', sand: '#ecd28f', tree: '#1e6b34', treeTop: '#2c8a46',
      rock: '#8d97a3', dirt: '#b98a52', banner: '#0e6ba8',
    },
    points: [
      [260, 1520], [920, 1520], [1580, 1440], [2040, 1120], [2140, 660],
      [1880, 280], [1480, 190], [1220, 440], [1420, 730], [1080, 930],
      [640, 880], [360, 1120],
    ],
    shortcut: [0.475, 0.615], // spline fractions the dirt chord joins
    scenery: 'coast',
  },
  {
    id: 'ember-canyon',
    name: 'Ember Canyon',
    tagline: 'Red-rock switchbacks over a river gorge. Mind the drop-offs.',
    palette: {
      ground: '#c96f3b', groundDark: '#b25f30', speckle: '#a3542a', flower: '#f2c14e',
      asphalt: '#4a423e', asphaltEdge: '#ffe9c9', kerbA: '#f2c14e', kerbB: '#7a3b22',
      water: '#2a7fa8', sand: '#e8b06a', tree: '#3d7a3a', treeTop: '#57a047',
      rock: '#9c5a3c', dirt: '#8a5a34', banner: '#a83a14',
    },
    points: [
      [300, 1480], [980, 1560], [1660, 1380], [2060, 980], [1920, 520],
      [1460, 640], [1240, 300], [820, 200], [480, 420], [700, 780],
      [430, 1080],
    ],
    shortcut: [0.40, 0.545],
    scenery: 'canyon',
  },
];

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

export function buildTrack(def, seed) {
  const pts = def.points.map(([x, y]) => [x * 1.28, y * 1.28]);
  const per = 46;
  const samples = [];
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[(i + pts.length - 1) % pts.length];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const p3 = pts[(i + 2) % pts.length];
    for (let j = 0; j < per; j++) {
      const [x, y] = catmullRom(p0, p1, p2, p3, j / per);
      samples.push({ x, y, tx: 0, ty: 0, nx: 0, ny: 0, curve: 0, dist: 0 });
    }
  }
  const n = samples.length;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const a = samples[i], b = samples[(i + 1) % n];
    a.dist = total;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  for (let i = 0; i < n; i++) {
    const prev = samples[(i + n - 3) % n], next = samples[(i + 3) % n];
    const dx = next.x - prev.x, dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const s = samples[i];
    s.tx = dx / len; s.ty = dy / len;
    s.nx = -s.ty; s.ny = s.tx;
    const ahead = samples[(i + 14) % n];
    const turn = Math.atan2(ahead.ty, ahead.tx) - Math.atan2(s.ty, s.tx);
    s.curve = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
  }
  const track = {
    def, samples, count: n, length: total, width: TRACK_WIDTH,
    bounds: boundsOf(samples),
    itemRows: [], boostPads: [], scenery: [], shortcut: null,
  };
  placeFurniture(track, seed);
  return track;
}

function boundsOf(samples) {
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const s of samples) {
    minX = Math.min(minX, s.x); minY = Math.min(minY, s.y);
    maxX = Math.max(maxX, s.x); maxY = Math.max(maxY, s.y);
  }
  return { minX: minX - 420, minY: minY - 420, maxX: maxX + 420, maxY: maxY + 420 };
}

export function sampleAt(track, index) {
  const n = track.count;
  return track.samples[((Math.round(index) % n) + n) % n];
}

export function pointAt(track, index, lateral) {
  const s = sampleAt(track, index);
  return { x: s.x + s.nx * lateral, y: s.y + s.ny * lateral, angle: Math.atan2(s.ty, s.tx) };
}

// Nearest centreline sample to (x, y), searched in a window around `hint`
// so a kart can never teleport its progress across the infield.
export function nearestIndex(track, x, y, hint) {
  const n = track.count;
  let best = hint, bestD = Infinity;
  for (let k = -46; k <= 46; k++) {
    const i = ((hint + k) % n + n) % n;
    const s = track.samples[i];
    const d = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
    if (d < bestD) { bestD = d; best = i; }
  }
  return { index: best, distance: Math.sqrt(bestD) };
}

export function nearestIndexAnywhere(track, x, y) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < track.count; i += 2) {
    const s = track.samples[i];
    const d = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
    if (d < bestD) { bestD = d; best = i; }
  }
  return nearestIndex(track, x, y, best);
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

// 'road' | 'dirt' (the shortcut) | 'rough' (off track, slows you down)
export function surfaceAt(track, x, y, centreDistance) {
  if (centreDistance <= track.width / 2) return 'road';
  const sc = track.shortcut;
  if (sc && distanceToSegment(x, y, sc.ax, sc.ay, sc.bx, sc.by) <= 62) return 'dirt';
  return 'rough';
}

function placeFurniture(track, seed) {
  const rng = makeRng(seed * 7919 + 13);
  const n = track.count;
  // Item-box rows: four across the road, five rows around the lap.
  for (const frac of [0.14, 0.34, 0.52, 0.71, 0.88]) {
    const idx = Math.floor(frac * n);
    const row = [];
    for (const lateral of [-66, -22, 22, 66]) {
      const p = pointAt(track, idx, lateral);
      row.push({ x: p.x, y: p.y, index: idx, lateral, active: true, respawn: 0, phase: rng() * 6.28 });
    }
    track.itemRows.push(row);
  }
  // Boost pads on straights and at the shortcut mouth.
  for (const frac of [0.055, 0.30, 0.63, 0.80]) {
    const idx = Math.floor(frac * n);
    for (const lateral of [-44, 44]) {
      const p = pointAt(track, idx, lateral);
      track.boostPads.push({ x: p.x, y: p.y, angle: p.angle, index: idx });
    }
  }
  const [fa, fb] = track.def.shortcut;
  const a = sampleAt(track, fa * n), b = sampleAt(track, fb * n);
  track.shortcut = { ax: a.x, ay: a.y, bx: b.x, by: b.y };
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  track.boostPads.push({ x: mid.x, y: mid.y, angle: Math.atan2(b.y - a.y, b.x - a.x), index: -1 });
  track.shortcutSign = { x: a.x + a.nx * (track.width / 2 + 46), y: a.y + a.ny * (track.width / 2 + 46) };

  // Scenery scattered off the road: trees / cacti, rocks, flowers, ponds.
  const bnd = track.bounds;
  let placed = 0, guard = 0;
  while (placed < 340 && guard++ < 6000) {
    const x = rngRange(rng, bnd.minX, bnd.maxX);
    const y = rngRange(rng, bnd.minY, bnd.maxY);
    const near = nearestIndexAnywhere(track, x, y);
    if (near.distance < track.width / 2 + 54) continue;
    if (distanceToSegment(x, y, track.shortcut.ax, track.shortcut.ay, track.shortcut.bx, track.shortcut.by) < 110) continue;
    const roll = rng();
    const kind = roll < 0.52 ? 'tree' : roll < 0.72 ? 'rock' : roll < 0.94 ? 'flowers' : 'pond';
    track.scenery.push({ kind, x, y, size: rngRange(rng, 16, kind === 'pond' ? 92 : 40), phase: rng() * 6.28 });
    placed++;
  }
  track.scenery.sort((p, q) => p.y - q.y);
}
