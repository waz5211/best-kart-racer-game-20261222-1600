// Rendering: the world is drawn top-down with the camera rotated so the
// player's kart always points up-screen — kerbs, checkers, item boxes,
// boost pads, scenery, detailed karts and particles, all canvas vector art.

import { clamp } from './rng.js';
import { sampleAt } from './track.js';

export function makeCamera() {
  return { x: 0, y: 0, angle: -Math.PI / 2, zoom: 1.18, shake: 0 };
}

function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >> 13)) | 0;
  return ((h * 1274126177) >>> 0) / 4294967296;
}

export function drawWorld(ctx, game, w, h) {
  const { track, camera, time } = game;
  const pal = track.def.palette;
  ctx.fillStyle = pal.groundDark;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w / 2, h / 2 + 40);
  const shakeX = camera.shake > 0 ? (Math.random() - 0.5) * camera.shake : 0;
  const shakeY = camera.shake > 0 ? (Math.random() - 0.5) * camera.shake : 0;
  ctx.translate(shakeX, shakeY);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.rotate(-camera.angle - Math.PI / 2);
  ctx.translate(-camera.x, -camera.y);

  const viewR = Math.hypot(w, h) / 2 / camera.zoom + 160;
  const near = (x, y, pad = 0) => Math.abs(x - camera.x) < viewR + pad && Math.abs(y - camera.y) < viewR + pad;

  drawGround(ctx, track, camera, viewR);
  drawShortcut(ctx, track);
  drawRoad(ctx, track, camera, viewR);
  drawStartLine(ctx, track);
  drawBoostPads(ctx, track, time);
  drawScenery(ctx, track, near, time, camera.angle);
  drawGrandstand(ctx, track, time);
  drawBillboards(ctx, track);
  drawSlicks(ctx, game.items);
  drawItemBoxes(ctx, game.items, time);
  drawOrbs(ctx, game.items, time);
  drawParticles(ctx, game.particles, 'under');
  const sorted = [...game.karts].sort((a, b) => a.y - b.y);
  for (const kart of sorted) drawKart(ctx, kart, time);
  drawParticles(ctx, game.particles, 'over');
  drawGantry(ctx, track);
  ctx.restore();
}

function drawGround(ctx, track, camera, viewR) {
  const pal = track.def.palette;
  const b = track.bounds;
  ctx.fillStyle = pal.ground;
  ctx.fillRect(b.minX - 600, b.minY - 600, b.maxX - b.minX + 1200, b.maxY - b.minY + 1200);
  // Mown stripes + speckle, hashed per cell so the ground is stable.
  const cell = 150;
  const x0 = Math.floor((camera.x - viewR) / cell), x1 = Math.ceil((camera.x + viewR) / cell);
  const y0 = Math.floor((camera.y - viewR) / cell), y1 = Math.ceil((camera.y + viewR) / cell);
  for (let gx = x0; gx <= x1; gx++) {
    for (let gy = y0; gy <= y1; gy++) {
      if ((gx + gy) % 2 === 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.045)';
        ctx.fillRect(gx * cell, gy * cell, cell, cell);
      }
      const r = hash2(gx, gy);
      ctx.fillStyle = pal.speckle;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.arc(gx * cell + r * cell, gy * cell + hash2(gy, gx) * cell, 3 + r * 5, 0, 6.29);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
}

function strokeCentreline(ctx, track, camera, viewR, width, colourFor) {
  const n = track.count;
  ctx.lineCap = 'round';
  ctx.lineWidth = width;
  for (let i = 0; i < n; i += 2) {
    const a = track.samples[i];
    if (Math.abs(a.x - camera.x) > viewR || Math.abs(a.y - camera.y) > viewR) continue;
    const b = track.samples[(i + 2) % n];
    ctx.strokeStyle = colourFor(i);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
}

function drawRoad(ctx, track, camera, viewR) {
  const pal = track.def.palette;
  // Kerbs: alternating blocks peeking out from under the asphalt edge.
  strokeCentreline(ctx, track, camera, viewR, track.width + 30,
    (i) => (Math.floor(i / 7) % 2 === 0 ? pal.kerbA : pal.kerbB));
  strokeCentreline(ctx, track, camera, viewR, track.width, () => pal.asphalt);
  // Painted edge lines.
  for (const side of [-1, 1]) {
    ctx.strokeStyle = pal.asphaltEdge;
    ctx.lineWidth = 5;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i <= track.count; i += 3) {
      const s = sampleAt(track, i);
      const x = s.x + s.nx * side * (track.width / 2 - 9);
      const y = s.y + s.ny * side * (track.width / 2 - 9);
      if (Math.abs(x - camera.x) > viewR || Math.abs(y - camera.y) > viewR) { pen = false; continue; }
      if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // Centre dashes.
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  for (let i = 0; i < track.count; i += 16) {
    const s = track.samples[i];
    if (Math.abs(s.x - camera.x) > viewR || Math.abs(s.y - camera.y) > viewR) continue;
    ctx.beginPath();
    ctx.moveTo(s.x - s.tx * 16, s.y - s.ty * 16);
    ctx.lineTo(s.x + s.tx * 16, s.y + s.ty * 16);
    ctx.stroke();
  }
}

function drawShortcut(ctx, track) {
  const pal = track.def.palette;
  const sc = track.shortcut;
  ctx.lineCap = 'round';
  ctx.strokeStyle = pal.dirt;
  ctx.lineWidth = 118;
  ctx.beginPath(); ctx.moveTo(sc.ax, sc.ay); ctx.lineTo(sc.bx, sc.by); ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,0.16)';
  ctx.lineWidth = 118;
  ctx.setLineDash([4, 26]);
  ctx.beginPath(); ctx.moveTo(sc.ax, sc.ay); ctx.lineTo(sc.bx, sc.by); ctx.stroke();
  ctx.setLineDash([]);
  // Wooden sign at the mouth.
  const sign = track.shortcutSign;
  ctx.save();
  ctx.translate(sign.x, sign.y);
  ctx.rotate(Math.atan2(sc.by - sc.ay, sc.bx - sc.ax));
  ctx.fillStyle = '#6b4423';
  ctx.fillRect(-4, -4, 8, 34);
  ctx.fillStyle = '#a4713a';
  roundRect(ctx, -62, -30, 124, 34, 6); ctx.fill();
  ctx.strokeStyle = '#6b4423'; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#fff7e0';
  ctx.font = 'bold 19px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('SHORTCUT →', 0, -12);
  ctx.restore();
}

function drawStartLine(ctx, track) {
  const s = sampleAt(track, 0);
  const cols = 8, rows = 3, cellW = track.width / cols, cellH = 15;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(Math.atan2(s.ty, s.tx));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#111827' : '#f8fafc';
      ctx.fillRect(-cellH * rows / 2 + r * cellH, -track.width / 2 + c * cellW, cellH, cellW);
    }
  }
  ctx.restore();
}

function drawBoostPads(ctx, track, time) {
  for (const pad of track.boostPads) {
    ctx.save();
    ctx.translate(pad.x, pad.y);
    ctx.rotate(pad.angle);
    const pulse = 0.75 + 0.25 * Math.sin(time * 6 + pad.x * 0.01);
    ctx.fillStyle = 'rgba(249,115,22,0.28)';
    roundRect(ctx, -34, -30, 68, 60, 10); ctx.fill();
    ctx.strokeStyle = `rgba(255,214,64,${pulse})`;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    for (const off of [-18, 2, 22]) {
      ctx.beginPath();
      ctx.moveTo(off - 10, -20); ctx.lineTo(off + 8, 0); ctx.lineTo(off - 10, 20);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawScenery(ctx, track, near, time, cameraAngle) {
  const pal = track.def.palette;
  for (const item of track.scenery) {
    if (!near(item.x, item.y, 140)) continue;
    if (item.kind === 'pond') {
      ctx.fillStyle = pal.water;
      ctx.beginPath(); ctx.ellipse(item.x, item.y, item.size, item.size * 0.62, item.phase, 0, 6.29); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath(); ctx.ellipse(item.x - item.size * 0.3, item.y - item.size * 0.18, item.size * 0.4, item.size * 0.16, item.phase, 0, 6.29); ctx.fill();
    } else if (item.kind === 'flowers') {
      for (let k = 0; k < 9; k++) {
        const a = hash2((item.x | 0) + k * 31, item.y | 0) * 6.28;
        const r = hash2(item.x | 0, (item.y | 0) + k * 17) * item.size;
        ctx.fillStyle = k % 2 ? pal.flower : '#ffffff';
        ctx.beginPath();
        ctx.arc(item.x + Math.cos(a) * r, item.y + Math.sin(a) * r, 4, 0, 6.29);
        ctx.fill();
      }
    } else if (item.kind === 'rock') {
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.beginPath(); ctx.ellipse(item.x + 5, item.y + 7, item.size, item.size * 0.7, 0, 0, 6.29); ctx.fill();
      ctx.fillStyle = pal.rock;
      ctx.beginPath();
      for (let k = 0; k < 7; k++) {
        const a = item.phase + k / 7 * Math.PI * 2;
        const r = item.size * (0.72 + hash2(item.x | 0, k) * 0.4);
        const px = item.x + Math.cos(a) * r, py = item.y + Math.sin(a) * r * 0.8;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath(); ctx.ellipse(item.x - item.size * 0.25, item.y - item.size * 0.3, item.size * 0.4, item.size * 0.22, -0.5, 0, 6.29); ctx.fill();
    } else if (track.def.scenery === 'canyon') {
      drawCactus(ctx, item, pal, cameraAngle);
    } else {
      drawTree(ctx, item, pal, time);
    }
  }
}

function drawTree(ctx, item, pal, time) {
  const sway = Math.sin(time * 1.3 + item.phase) * 1.6;
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  ctx.beginPath(); ctx.ellipse(item.x + 8, item.y + 10, item.size * 1.05, item.size * 0.8, 0, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#6b4423';
  ctx.beginPath(); ctx.arc(item.x, item.y, item.size * 0.18, 0, 6.29); ctx.fill();
  for (const [ox, oy, r, col] of [
    [0, 0, 1, pal.tree], [-0.45, -0.3, 0.68, pal.treeTop],
    [0.45, -0.25, 0.62, pal.treeTop], [0, -0.55, 0.55, pal.treeTop],
  ]) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(item.x + ox * item.size + sway, item.y + oy * item.size, item.size * r, 0, 6.29);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath(); ctx.arc(item.x - item.size * 0.3 + sway, item.y - item.size * 0.45, item.size * 0.34, 0, 6.29); ctx.fill();
}

function drawCactus(ctx, item, pal, cameraAngle) {
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  ctx.beginPath(); ctx.ellipse(item.x + 7, item.y + 9, item.size * 0.8, item.size * 0.55, 0, 0, 6.29); ctx.fill();
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(cameraAngle + Math.PI / 2); // stand upright on screen
  ctx.fillStyle = pal.tree;
  const s = item.size;
  roundRect(ctx, -s * 0.22, -s * 0.95, s * 0.44, s * 1.5, s * 0.22); ctx.fill();
  roundRect(ctx, -s * 0.72, -s * 0.55, s * 0.3, s * 0.62, s * 0.15); ctx.fill();
  roundRect(ctx, s * 0.42, -s * 0.75, s * 0.3, s * 0.72, s * 0.15); ctx.fill();
  ctx.fillStyle = '#f472b6';
  ctx.beginPath(); ctx.arc(0, -s * 0.98, s * 0.13, 0, 6.29); ctx.fill();
  ctx.restore();
}

function drawGrandstand(ctx, track, time) {
  const s = sampleAt(track, -26);
  const side = 1;
  const cx = s.x + s.nx * side * (track.width / 2 + 120);
  const cy = s.y + s.ny * side * (track.width / 2 + 120);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.atan2(s.ty, s.tx));
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  roundRect(ctx, -150, -52, 300, 116, 10); ctx.fill();
  ctx.fillStyle = '#e8edf2';
  roundRect(ctx, -156, -64, 300, 116, 10); ctx.fill();
  const crowd = ['#e63b2e', '#2563eb', '#ffd94d', '#ec4899', '#16a34a', '#f8fafc', '#7c3aed'];
  for (let row = 0; row < 5; row++) {
    for (let seat = 0; seat < 26; seat++) {
      const bounce = Math.abs(Math.sin(time * 5 + seat * 1.7 + row)) * 3;
      ctx.fillStyle = crowd[(seat * 3 + row * 5) % crowd.length];
      ctx.beginPath();
      ctx.arc(-140 + seat * 11, -44 + row * 20 - bounce, 4.4, 0, 6.29);
      ctx.fill();
    }
  }
  ctx.fillStyle = track.def.palette.banner;
  roundRect(ctx, -156, 44, 300, 26, 6); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 17px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(track.def.name.toUpperCase() + ' GRAND PRIX', -6, 58);
  ctx.restore();
}

function drawBillboards(ctx, track) {
  const words = ['TURBO!', 'DRIFT → BOOST', 'MIND THE ORB', 'PRISM GP'];
  words.forEach((word, i) => {
    const s = sampleAt(track, (0.22 + i * 0.19) * track.count);
    const side = i % 2 === 0 ? 1 : -1;
    const x = s.x + s.nx * side * (track.width / 2 + 74);
    const y = s.y + s.ny * side * (track.width / 2 + 74);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(s.ty, s.tx) + (side < 0 ? Math.PI : 0));
    ctx.fillStyle = '#334155';
    ctx.fillRect(-5, 18, 10, 30);
    ctx.fillStyle = i % 2 ? '#f97316' : '#0e6ba8';
    roundRect(ctx, -86, -30, 172, 52, 8); ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4; ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(word, 0, -3);
    ctx.restore();
  });
}

function drawGantry(ctx, track) {
  const s = sampleAt(track, 0);
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(Math.atan2(s.ty, s.tx));
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#1f2937';
    ctx.fillRect(-9, side * (track.width / 2 + 16) - 9, 18, 18);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath(); ctx.arc(0, side * (track.width / 2 + 16), 6, 0, 6.29); ctx.fill();
  }
  ctx.fillStyle = track.def.palette.banner;
  roundRect(ctx, -26, -track.width / 2 - 8, 52, track.width + 16, 8); ctx.fill();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.stroke();
  ctx.save();
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 27px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('★ ' + track.def.name.toUpperCase() + ' ★', 0, 1);
  ctx.restore();
  ctx.restore();
}

function drawItemBoxes(ctx, items, time) {
  for (const box of items.boxes) {
    if (!box.active) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 2;
      roundRect(ctx, box.x - 15, box.y - 15, 30, 30, 7); ctx.stroke();
      continue;
    }
    const bob = Math.sin(time * 3.2 + box.phase) * 4;
    const spin = Math.sin(time * 2.4 + box.phase) * 0.35;
    ctx.save();
    ctx.translate(box.x, box.y + bob);
    ctx.rotate(spin);
    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 44);
    glow.addColorStop(0, 'rgba(255,217,77,0.75)');
    glow.addColorStop(1, 'rgba(255,217,77,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 0, 44, 0, 6.29); ctx.fill();
    const grad = ctx.createLinearGradient(-19, -19, 19, 19);
    grad.addColorStop(0, '#38bdf8'); grad.addColorStop(0.55, '#a855f7'); grad.addColorStop(1, '#ec4899');
    ctx.fillStyle = grad;
    roundRect(ctx, -19, -19, 38, 38, 9); ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.5; ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 27px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 2);
    ctx.restore();
  }
}

function drawSlicks(ctx, items) {
  for (const slick of items.slicks) {
    ctx.fillStyle = 'rgba(15,23,42,0.88)';
    ctx.beginPath(); ctx.ellipse(slick.x, slick.y, 30, 22, slick.x * 0.01, 0, 6.29); ctx.fill();
    ctx.fillStyle = 'rgba(125,211,252,0.5)';
    ctx.beginPath(); ctx.ellipse(slick.x - 9, slick.y - 6, 12, 5, -0.5, 0, 6.29); ctx.fill();
  }
}

function drawOrbs(ctx, items, time) {
  for (const orb of items.orbs) {
    const glow = ctx.createRadialGradient(orb.x, orb.y, 2, orb.x, orb.y, 40);
    glow.addColorStop(0, 'rgba(216,180,254,0.95)');
    glow.addColorStop(0.45, 'rgba(168,85,247,0.75)');
    glow.addColorStop(1, 'rgba(168,85,247,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(orb.x, orb.y, 40, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#f5d0fe';
    ctx.beginPath(); ctx.arc(orb.x, orb.y, 13, 0, 6.29); ctx.fill();
    ctx.strokeStyle = '#7e22ce'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(orb.x, orb.y, 21, 8, time * 7, 0, 6.29);
    ctx.stroke();
  }
}

export function drawKart(ctx, kart, time, scale = 1) {
  ctx.save();
  ctx.translate(kart.x, kart.y);
  ctx.scale(scale, scale);
  // Shadow + boost flames sit under the body, unrotated offset.
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath(); ctx.ellipse(4, 7, 30, 21, kart.angle, 0, 6.29); ctx.fill();
  ctx.rotate(kart.angle);
  if (kart.boostTime > 0) {
    const flick = 26 + Math.sin(time * 40 + kart.x) * 9;
    for (const oy of [-9, 9]) {
      const flame = ctx.createLinearGradient(-24, oy, -24 - flick - 22, oy);
      flame.addColorStop(0, '#fff7cc');
      flame.addColorStop(0.35, '#fbbf24');
      flame.addColorStop(1, 'rgba(249,115,22,0)');
      ctx.fillStyle = flame;
      ctx.beginPath();
      ctx.moveTo(-22, oy - 6); ctx.lineTo(-24 - flick - 22, oy); ctx.lineTo(-22, oy + 6);
      ctx.closePath(); ctx.fill();
    }
  }
  // Wheels (front pair turns with steering).
  ctx.fillStyle = '#111827';
  for (const [wx, wy, front] of [[17, -19, 1], [17, 19, 1], [-17, -20, 0], [-17, 20, 0]]) {
    ctx.save();
    ctx.translate(wx, wy);
    if (front) ctx.rotate(kart.steerVis * 0.45);
    roundRect(ctx, -10, -6, 20, 12, 5); ctx.fill();
    ctx.fillStyle = '#9ca3af';
    ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#111827';
    ctx.restore();
  }
  // Body shell with nose cone and side pods.
  const bodyGrad = ctx.createLinearGradient(0, -20, 0, 20);
  bodyGrad.addColorStop(0, kart.body);
  bodyGrad.addColorStop(0.5, lighten(kart.body, 0.22));
  bodyGrad.addColorStop(1, kart.body);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(30, 0);
  ctx.quadraticCurveTo(28, -15, 12, -17);
  ctx.lineTo(-14, -19);
  ctx.quadraticCurveTo(-26, -18, -26, -8);
  ctx.lineTo(-26, 8);
  ctx.quadraticCurveTo(-26, 18, -14, 19);
  ctx.lineTo(12, 17);
  ctx.quadraticCurveTo(28, 15, 30, 0);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2; ctx.stroke();
  // Racing stripe + nose number roundel.
  ctx.fillStyle = kart.trim;
  ctx.fillRect(-24, -4, 34, 8);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(19, 0, 8.5, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 11px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(kart.position || ''), 19, 0.5);
  // Seat, driver torso, helmet with visor stripe.
  ctx.fillStyle = '#1f2937';
  roundRect(ctx, -20, -11, 22, 22, 7); ctx.fill();
  ctx.fillStyle = kart.body;
  ctx.beginPath(); ctx.arc(-8, 0, 10.5, 0, 6.29); ctx.fill();
  ctx.fillStyle = kart.helmet;
  ctx.beginPath(); ctx.arc(-6, 0, 9, 0, 6.29); ctx.fill();
  ctx.fillStyle = kart.trim;
  ctx.fillRect(-14, -2.4, 17, 4.8);
  ctx.fillStyle = 'rgba(17,24,39,0.85)';
  ctx.beginPath(); ctx.ellipse(0.5, 0, 4.6, 6.4, 0, -1.2, 1.2); ctx.fill();
  // Rear spoiler.
  ctx.fillStyle = kart.trim;
  roundRect(ctx, -31, -21, 8, 42, 3); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.restore();

  if (kart.shieldTime > 0) {
    ctx.save();
    ctx.translate(kart.x, kart.y);
    ctx.scale(scale, scale);
    ctx.strokeStyle = 'rgba(103,232,249,0.9)';
    ctx.fillStyle = 'rgba(103,232,249,0.16)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 40 + Math.sin(time * 5) * 2.5, 0, 6.29); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  if (kart.spinTime > 0) {
    ctx.save();
    ctx.translate(kart.x, kart.y - 40 * scale);
    ctx.fillStyle = '#ffd94d';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('✦ ✦ ✦', Math.sin(time * 14) * 4, 0);
    ctx.restore();
  }
}

function drawParticles(ctx, particles, layer) {
  for (const p of particles) {
    if (p.layer !== layer) continue;
    const alpha = clamp(p.life / p.maxLife, 0, 1);
    ctx.globalAlpha = alpha * (p.alpha ?? 1);
    ctx.fillStyle = p.colour;
    if (p.shape === 'rect') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot || 0);
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    } else {
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 6.29); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function lighten(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * amount);
  return `rgb(${mix(n >> 16 & 255)},${mix(n >> 8 & 255)},${mix(n & 255)})`;
}
