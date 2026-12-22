// Heads-up display and full screens: position, lap counter, standings,
// minimap, item slot, speedometer, countdown lights, banners, the title
// screen with track cards, and the results podium.

import { clamp, formatTime, ordinal } from './rng.js';
import { ITEMS } from './items.js';
import { TRACKS } from './track.js';
import { roundRect, drawKart } from './render.js';

const FONT = 'system-ui, "Segoe UI", sans-serif';

export function panel(ctx, x, y, w, h, alpha = 0.62) {
  ctx.fillStyle = `rgba(8,20,32,${alpha})`;
  roundRect(ctx, x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 1.6; ctx.stroke();
}

export function drawHud(ctx, game, w, h) {
  const player = game.karts[0];
  drawPositionAndLap(ctx, game, player, w);
  drawStandings(ctx, game);
  drawMinimap(ctx, game, w, h);
  drawItemSlot(ctx, game, player, w, h);
  drawSpeedometer(ctx, player, w, h);
  drawBanner(ctx, game, w, h);
  if (game.state === 'countdown') drawCountdown(ctx, game, w, h);
  if (player.wrongWay && game.state === 'racing') {
    ctx.fillStyle = '#ef4444';
    ctx.font = `900 44px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('⚠ WRONG WAY!', w / 2, 150);
  }
  if (game.paused) {
    ctx.fillStyle = 'rgba(4,12,20,0.55)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 54px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('PAUSED', w / 2, h / 2 - 10);
    ctx.font = `600 20px ${FONT}`;
    ctx.fillText('P or Esc to resume · R resets your kart to the track', w / 2, h / 2 + 34);
  }
}

function drawPositionAndLap(ctx, game, player, w) {
  panel(ctx, w - 312, 18, 294, 118);
  ctx.textAlign = 'left';
  ctx.font = `700 15px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillText(game.track.def.name.toUpperCase(), w - 294, 44);
  ctx.font = `600 15px ${FONT}`;
  ctx.fillText('TIME ' + formatTime(game.raceTime), w - 294, 92);
  ctx.fillText('BEST ' + formatTime(player.bestLap), w - 294, 114);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffd94d';
  ctx.font = `900 56px ${FONT}`;
  ctx.fillText(ordinal(player.position), w - 92, 84);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = `700 23px ${FONT}`;
  ctx.fillText('/ ' + game.karts.length, w - 34, 84);
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 24px ${FONT}`;
  ctx.fillText(`LAP ${Math.min(player.lap, game.totalLaps)}/${game.totalLaps}`, w - 34, 118);
}

function drawStandings(ctx, game) {
  panel(ctx, 18, 18, 196, 34 + game.karts.length * 27);
  ctx.fillStyle = '#ffd94d';
  ctx.font = `800 15px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText('STANDINGS', 34, 42);
  const order = [...game.karts].sort((a, b) => a.position - b.position);
  order.forEach((kart, i) => {
    const y = 70 + i * 27;
    if (kart.isPlayer) {
      ctx.fillStyle = 'rgba(255,217,77,0.22)';
      roundRect(ctx, 26, y - 17, 180, 24, 7); ctx.fill();
    }
    ctx.fillStyle = kart.body;
    roundRect(ctx, 34, y - 12, 18, 15, 4); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `${kart.isPlayer ? '800' : '600'} 16px ${FONT}`;
    ctx.fillText(`${kart.position}. ${kart.name}`, 60, y);
    if (kart.item) {
      ctx.fillStyle = ITEMS[kart.item].colour;
      ctx.font = `800 14px ${FONT}`;
      ctx.textAlign = 'right';
      ctx.fillText(ITEMS[kart.item].icon, 200, y);
      ctx.textAlign = 'left';
    }
  });
}

function drawMinimap(ctx, game, w, h) {
  const track = game.track;
  const boxW = 216, boxH = 168, x = 18, y = h - boxH - 18;
  panel(ctx, x, y, boxW, boxH, 0.55);
  const b = track.bounds;
  const scale = Math.min((boxW - 28) / (b.maxX - b.minX), (boxH - 28) / (b.maxY - b.minY));
  const ox = x + boxW / 2 - (b.minX + b.maxX) / 2 * scale;
  const oy = y + boxH / 2 - (b.minY + b.maxY) / 2 * scale;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 7;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  track.samples.forEach((s, i) => {
    if (i % 3) return;
    const px = ox + s.x * scale, py = oy + s.y * scale;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = 'rgba(30,41,59,0.9)';
  ctx.lineWidth = 3.4;
  ctx.stroke();
  const start = track.samples[0];
  ctx.fillStyle = '#ffd94d';
  ctx.fillRect(ox + start.x * scale - 4, oy + start.y * scale - 4, 8, 8);
  for (const kart of game.karts) {
    ctx.fillStyle = kart.body;
    ctx.strokeStyle = kart.isPlayer ? '#ffffff' : 'rgba(0,0,0,0.5)';
    ctx.lineWidth = kart.isPlayer ? 2.4 : 1.2;
    ctx.beginPath();
    ctx.arc(ox + kart.x * scale, oy + kart.y * scale, kart.isPlayer ? 6 : 4.6, 0, 6.29);
    ctx.fill(); ctx.stroke();
  }
}

function drawItemSlot(ctx, game, player, w, h) {
  const size = 104, x = w / 2 - size / 2, y = h - size - 20;
  panel(ctx, x, y, size, size, 0.66);
  ctx.textAlign = 'center';
  if (player.roulette > 0) {
    const ids = Object.keys(ITEMS);
    const id = ids[Math.floor(game.time * 14) % ids.length];
    ctx.fillStyle = ITEMS[id].colour;
    ctx.font = `900 46px ${FONT}`;
    ctx.fillText(ITEMS[id].icon, w / 2, y + 58);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 13px ${FONT}`;
    ctx.fillText('ROLLING…', w / 2, y + 86);
  } else if (player.item) {
    const item = ITEMS[player.item];
    ctx.fillStyle = item.colour;
    ctx.font = `900 50px ${FONT}`;
    ctx.fillText(item.icon, w / 2, y + 60);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 14px ${FONT}`;
    ctx.fillText(item.label, w / 2, y + 86);
    ctx.font = `600 11px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillText('SPACE / click to use', w / 2, y + size + 16 > h ? y - 8 : y + size + 16);
  } else {
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.setLineDash([6, 6]);
    roundRect(ctx, x + 16, y + 16, size - 32, size - 32, 10); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.font = `700 13px ${FONT}`;
    ctx.fillText('ITEM', w / 2, y + 58);
  }
  if (player.driftCharge > 0.12) {
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    roundRect(ctx, x - 30, y - 22, size + 60, 12, 6); ctx.fill();
    ctx.fillStyle = player.driftCharge > 0.55 ? '#38bdf8' : '#fbbf24';
    roundRect(ctx, x - 30, y - 22, (size + 60) * clamp(player.driftCharge / 1.4, 0, 1), 12, 6); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 12px ${FONT}`;
    ctx.fillText(player.driftCharge > 0.55 ? 'DRIFT BOOST READY — RELEASE!' : 'DRIFTING…', w / 2, y - 30);
  }
}

function drawSpeedometer(ctx, player, w, h) {
  const cx = w - 118, cy = h - 104, r = 78;
  panel(ctx, cx - r - 14, cy - r - 14, (r + 14) * 2, (r + 14) * 2, 0.5);
  const kmh = Math.round(Math.abs(player.forwardSpeed) * 0.36);
  const ratio = clamp(kmh / 240, 0, 1);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 13;
  ctx.beginPath(); ctx.arc(cx, cy, r - 12, Math.PI * 0.75, Math.PI * 2.25); ctx.stroke();
  ctx.strokeStyle = player.boostTime > 0 ? '#f97316' : '#38bdf8';
  ctx.beginPath(); ctx.arc(cx, cy, r - 12, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * ratio)); ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = `900 46px ${FONT}`;
  ctx.fillText(String(kmh), cx, cy + 14);
  ctx.font = `700 15px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText('km/h', cx, cy + 38);
}

function drawBanner(ctx, game, w, h) {
  if (!game.banner || game.banner.time <= 0) return;
  const t = game.banner.time;
  const alpha = clamp(Math.min(t * 3, (game.banner.total - t) * 4), 0, 1);
  const scale = 1 + Math.max(0, t - game.banner.total + 0.25) * 1.2;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(w / 2, h * 0.3);
  ctx.scale(scale, scale);
  ctx.font = `900 72px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.lineWidth = 12;
  ctx.strokeStyle = 'rgba(8,20,32,0.85)';
  ctx.strokeText(game.banner.text, 0, 0);
  ctx.fillStyle = game.banner.colour || '#ffd94d';
  ctx.fillText(game.banner.text, 0, 0);
  if (game.banner.sub) {
    ctx.font = `700 26px ${FONT}`;
    ctx.lineWidth = 7;
    ctx.strokeText(game.banner.sub, 0, 44);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(game.banner.sub, 0, 44);
  }
  ctx.restore();
}

function drawCountdown(ctx, game, w, h) {
  const stage = Math.ceil(game.countdown);
  panel(ctx, w / 2 - 150, 30, 300, 92, 0.66);
  for (let i = 0; i < 3; i++) {
    const lit = stage <= 3 - i;
    ctx.fillStyle = lit ? '#ef4444' : 'rgba(255,255,255,0.18)';
    ctx.beginPath(); ctx.arc(w / 2 - 76 + i * 76, 76, 27, 0, 6.29); ctx.fill();
    if (lit) {
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath(); ctx.arc(w / 2 - 84 + i * 76, 67, 9, 0, 6.29); ctx.fill();
    }
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 20px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('GET READY…', w / 2, 152);
}

// ---- Title screen -------------------------------------------------------

export function drawTitle(ctx, game, w, h) {
  ctx.fillStyle = 'rgba(5,18,30,0.42)';
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = 'center';
  ctx.save();
  ctx.translate(w / 2, 128);
  ctx.rotate(-0.02);
  ctx.font = `900 84px ${FONT}`;
  ctx.lineWidth = 16;
  ctx.strokeStyle = 'rgba(5,18,30,0.9)';
  ctx.strokeText('PRISM COAST', 0, 0);
  const grad = ctx.createLinearGradient(-340, 0, 340, 0);
  grad.addColorStop(0, '#38bdf8'); grad.addColorStop(0.5, '#a855f7'); grad.addColorStop(1, '#ec4899');
  ctx.fillStyle = grad;
  ctx.fillText('PRISM COAST', 0, 0);
  ctx.font = `900 52px ${FONT}`;
  ctx.lineWidth = 12;
  ctx.strokeText('GRAND PRIX', 0, 58);
  ctx.fillStyle = '#ffd94d';
  ctx.fillText('GRAND PRIX', 0, 58);
  ctx.restore();
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 20px ${FONT}`;
  ctx.fillText('8 karts · item boxes · drift boosts · a shortcut worth finding', w / 2, 226);

  // Track cards.
  game.buttons = [];
  TRACKS.forEach((def, i) => {
    const cw = 400, ch = 128, x = w / 2 - cw - 16 + i * (cw + 32), y = 262;
    const selected = game.selectedTrack === i;
    ctx.fillStyle = selected ? 'rgba(14,60,92,0.92)' : 'rgba(8,20,32,0.72)';
    roundRect(ctx, x, y, cw, ch, 16); ctx.fill();
    ctx.strokeStyle = selected ? '#ffd94d' : 'rgba(255,255,255,0.35)';
    ctx.lineWidth = selected ? 4 : 2; ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 30px ${FONT}`;
    ctx.fillText(def.name, x + 24, y + 44);
    ctx.font = `500 16px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    wrapText(ctx, def.tagline, x + 24, y + 74, cw - 48, 21);
    if (selected) {
      ctx.fillStyle = '#ffd94d';
      ctx.font = `800 15px ${FONT}`;
      ctx.fillText('● SELECTED', x + 24, y + ch - 16);
    }
    game.buttons.push({ x, y, w: cw, h: ch, action: 'track-' + i });
  });

  // Laps toggle + start button.
  const lapsY = 424;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 19px ${FONT}`;
  ctx.fillText('Race length:', w / 2 - 150, lapsY + 8);
  [1, 3, 5].forEach((laps, i) => {
    const x = w / 2 - 40 + i * 86, y = lapsY - 22;
    ctx.fillStyle = game.totalLaps === laps ? '#ffd94d' : 'rgba(255,255,255,0.16)';
    roundRect(ctx, x, y, 72, 44, 10); ctx.fill();
    ctx.fillStyle = game.totalLaps === laps ? '#1f2937' : '#ffffff';
    ctx.font = `800 19px ${FONT}`;
    ctx.fillText(laps + (laps === 1 ? ' lap' : ' laps'), x + 36, y + 29);
    game.buttons.push({ x, y, w: 72, h: 44, action: 'laps-' + laps });
  });

  const bw = 340, bh = 72, bx = w / 2 - bw / 2, by = 492;
  const pulse = 1 + Math.sin(game.time * 4) * 0.015;
  ctx.save();
  ctx.translate(w / 2, by + bh / 2); ctx.scale(pulse, pulse); ctx.translate(-w / 2, -(by + bh / 2));
  ctx.fillStyle = '#e63b2e';
  roundRect(ctx, bx, by, bw, bh, 16); ctx.fill();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3.5; ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 34px ${FONT}`;
  ctx.fillText('🏁 START RACE', w / 2, by + 48);
  ctx.restore();
  game.buttons.push({ x: bx, y: by, w: bw, h: bh, action: 'start' });

  panel(ctx, w / 2 - 430, 592, 860, 104, 0.66);
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 17.5px ${FONT}`;
  ctx.fillText('Drive: ↑↓←→ or WASD · Drift: SHIFT (release for boost) · Item: SPACE or click', w / 2, 628);
  ctx.fillText('Pause: P · Reset kart: R · Mute: M · Grab ? boxes — trailing racers pull stronger items!', w / 2, 658);
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' ');
  let line = '', yy = y;
  for (const word of words) {
    if (ctx.measureText(line + word).width > maxWidth && line) {
      ctx.fillText(line, x, yy); line = ''; yy += lineHeight;
    }
    line += word + ' ';
  }
  ctx.fillText(line, x, yy);
}

// ---- Results ------------------------------------------------------------

export function drawResults(ctx, game, w, h) {
  ctx.fillStyle = 'rgba(5,18,30,0.58)';
  ctx.fillRect(0, 0, w, h);
  const player = game.karts[0];
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd94d';
  ctx.font = `900 58px ${FONT}`;
  ctx.lineWidth = 11;
  ctx.strokeStyle = 'rgba(5,18,30,0.9)';
  const headline = player.position === 1 ? '🏆 YOU WIN!' : `FINISHED ${ordinal(player.position).toUpperCase()}`;
  ctx.strokeText(headline, w / 2, 92);
  ctx.fillText(headline, w / 2, 92);
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 20px ${FONT}`;
  ctx.fillText(`${game.track.def.name} · ${game.totalLaps} laps · best lap ${formatTime(player.bestLap)}`, w / 2, 128);

  // Podium with the top three karts.
  const order = [...game.karts].sort((a, b) => a.position - b.position);
  const podium = [order[1], order[0], order[2]];
  const heights = [86, 128, 62];
  const labels = ['2nd', '1st', '3rd'];
  podium.forEach((kart, i) => {
    if (!kart) return;
    const x = w / 2 - 300 + i * 300, baseY = 412, ph = heights[i];
    ctx.fillStyle = ['#c0c8d4', '#ffd94d', '#d08a4e'][i];
    roundRect(ctx, x - 110, baseY - ph, 220, ph, 8); ctx.fill();
    ctx.fillStyle = 'rgba(31,41,55,0.85)';
    ctx.font = `900 34px ${FONT}`;
    ctx.fillText(labels[i], x, baseY - ph / 2 + 12);
    const ghost = { ...kart, x, y: baseY - ph - 44, angle: -Math.PI / 2, steerVis: 0, boostTime: 0, spinTime: 0, shieldTime: 0 };
    drawKart(ctx, ghost, game.time, 1.55);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 21px ${FONT}`;
    ctx.fillText(kart.name, x, baseY - ph - 132);
    ctx.font = `600 16px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(formatTime(kart.finishTime), x, baseY - ph - 108);
  });

  // Full table.
  panel(ctx, w / 2 - 330, 420, 660, 196, 0.72);
  order.forEach((kart, i) => {
    const col = i < 4 ? 0 : 1;
    const row = i % 4;
    const x = w / 2 - 300 + col * 330;
    const y = 462 + row * 40;
    ctx.fillStyle = kart.body;
    roundRect(ctx, x, y - 16, 22, 18, 5); ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = kart.isPlayer ? '#ffd94d' : '#ffffff';
    ctx.font = `${kart.isPlayer ? '800' : '600'} 19px ${FONT}`;
    ctx.fillText(`${kart.position}. ${kart.name}`, x + 34, y);
    ctx.textAlign = 'right';
    ctx.fillText(kart.finishTime != null ? formatTime(kart.finishTime) : 'DNF', x + 300, y);
    ctx.textAlign = 'center';
  });

  game.buttons = [];
  const buttons = [['↻ RACE AGAIN', 'again'], ['TITLE', 'title']];
  buttons.forEach(([label, action], i) => {
    const bw = 270, bh = 58, x = w / 2 - bw - 14 + i * (bw + 28), y = 638;
    ctx.fillStyle = i === 0 ? '#e63b2e' : 'rgba(255,255,255,0.16)';
    roundRect(ctx, x, y, bw, bh, 14); ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.6; ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 24px ${FONT}`;
    ctx.fillText(label, x + bw / 2, y + 38);
    game.buttons.push({ x, y, w: bw, h: bh, action });
  });
}
