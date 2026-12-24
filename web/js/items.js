// The bonus item catalogue: fruits, candy and cookies. Each item has a
// procedural drawing (unit coordinates, radius about 0.42, centred on the
// origin), a score value, a spawn weight and an optional effect that the
// game applies when it is eaten.

import { TAU } from './util.js';
import { N_ } from './i18n.js';

function grad(ctx, x0, y0, r0, x1, y1, r1, stops) {
  const g = ctx.createRadialGradient(x0, y0, r0, x1, y1, r1);
  stops.forEach(([o, c]) => g.addColorStop(o, c));
  return g;
}

function shine(ctx, x, y, rx, ry, a = 0.7) {
  ctx.save();
  ctx.fillStyle = `rgba(255,255,255,${a})`;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, -0.6, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function leaf(ctx, x, y, len, ang, col = '#3fbf3f') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.5, -len * 0.45, len, 0);
  ctx.quadraticCurveTo(len * 0.5, len * 0.45, 0, 0);
  ctx.fill();
  ctx.restore();
}

function ball(ctx, x, y, r, light, mid, dark) {
  ctx.fillStyle = grad(ctx, x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r, [[0, light], [0.5, mid], [1, dark]]);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function wrapperEnds(ctx, col) {
  ctx.fillStyle = col;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * 0.2, 0);
    ctx.lineTo(s * 0.42, -0.17);
    ctx.lineTo(s * 0.38, 0);
    ctx.lineTo(s * 0.42, 0.17);
    ctx.closePath();
    ctx.fill();
  }
}

function cookieBase(ctx, r, light, dark) {
  ctx.fillStyle = grad(ctx, -0.1, -0.12, 0.02, 0, 0, r, [[0, light], [1, dark]]);
  ctx.beginPath();
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * TAU;
    const rr = r * (1 + 0.04 * Math.sin(i * 3.7));
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.fill();
}

function star(ctx, x, y, r1, r2, n = 5, rot = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? r2 : r1;
    const a = rot + (i * Math.PI) / n;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}

// ---------------------------------------------------------------- catalogue

export const ITEMS = [
  // ------------------------------------------------------------- fruits
  { id: 'cherry', name: N_('Cherries'), kind: 'fruit', points: 100, weight: 10, minLevel: 1, color: '#ff3b4f', desc: N_('100 points'),
    draw(ctx) {
      ctx.strokeStyle = '#5a3';
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.moveTo(-0.16, 0.12); ctx.quadraticCurveTo(-0.05, -0.2, 0.12, -0.36);
      ctx.moveTo(0.18, 0.16); ctx.quadraticCurveTo(0.15, -0.15, 0.12, -0.36);
      ctx.stroke();
      leaf(ctx, 0.12, -0.36, 0.2, -0.3);
      ball(ctx, -0.17, 0.17, 0.17, '#ff9aa5', '#e0182e', '#7a0010');
      ball(ctx, 0.18, 0.2, 0.17, '#ff9aa5', '#e0182e', '#7a0010');
      shine(ctx, -0.22, 0.11, 0.05, 0.03);
      shine(ctx, 0.13, 0.14, 0.05, 0.03);
    } },
  { id: 'strawberry', name: N_('Strawberry'), kind: 'fruit', points: 300, weight: 9, minLevel: 1, color: '#ff4060', desc: N_('300 points'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, -0.1, -0.1, 0.02, 0, 0.05, 0.42, [[0, '#ff8aa0'], [0.6, '#e8193c'], [1, '#8a0a1e']]);
      ctx.beginPath();
      ctx.moveTo(0, 0.4);
      ctx.bezierCurveTo(-0.45, 0.1, -0.38, -0.3, 0, -0.25);
      ctx.bezierCurveTo(0.38, -0.3, 0.45, 0.1, 0, 0.4);
      ctx.fill();
      ctx.fillStyle = '#ffe680';
      for (const [x, y] of [[-0.15, -0.08], [0.05, -0.1], [0.18, 0], [-0.05, 0.05], [-0.18, 0.08], [0.1, 0.12], [-0.03, 0.22], [0.02, -0.15 + 0.13]])
        { ctx.beginPath(); ctx.ellipse(x, y, 0.025, 0.035, 0, 0, TAU); ctx.fill(); }
      for (let i = 0; i < 5; i++) leaf(ctx, 0, -0.26, 0.2, -Math.PI / 2 + (i - 2) * 0.55, '#2fae3a');
    } },
  { id: 'orange', name: N_('Orange'), kind: 'fruit', points: 500, weight: 8, minLevel: 1, color: '#ff9a1f', desc: N_('500 points'),
    draw(ctx) {
      ball(ctx, 0, 0.04, 0.36, '#ffd38a', '#ff8c00', '#a34a00');
      ctx.fillStyle = 'rgba(120,50,0,0.25)';
      for (let i = 0; i < 18; i++) { const a = i * 2.4, r = 0.1 + (i % 5) * 0.05; ctx.beginPath(); ctx.arc(Math.cos(a) * r, 0.04 + Math.sin(a) * r, 0.012, 0, TAU); ctx.fill(); }
      leaf(ctx, 0.02, -0.3, 0.22, -0.5);
      shine(ctx, -0.14, -0.1, 0.08, 0.05);
    } },
  { id: 'apple', name: N_('Apple'), kind: 'fruit', points: 700, weight: 7, minLevel: 2, color: '#ff3030', desc: N_('700 points'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, -0.12, -0.08, 0.03, 0, 0.05, 0.42, [[0, '#ff9a8a'], [0.55, '#e01e1e'], [1, '#6e0505']]);
      ctx.beginPath();
      ctx.moveTo(0, -0.2);
      ctx.bezierCurveTo(-0.2, -0.36, -0.48, -0.15, -0.36, 0.14);
      ctx.bezierCurveTo(-0.28, 0.4, -0.08, 0.42, 0, 0.36);
      ctx.bezierCurveTo(0.08, 0.42, 0.28, 0.4, 0.36, 0.14);
      ctx.bezierCurveTo(0.48, -0.15, 0.2, -0.36, 0, -0.2);
      ctx.fill();
      ctx.strokeStyle = '#5a3a1a'; ctx.lineWidth = 0.05;
      ctx.beginPath(); ctx.moveTo(0, -0.2); ctx.quadraticCurveTo(0.02, -0.32, 0.07, -0.4); ctx.stroke();
      leaf(ctx, 0.05, -0.34, 0.2, -0.4);
      shine(ctx, -0.18, -0.06, 0.07, 0.04);
    } },
  { id: 'grapes', name: N_('Grapes'), kind: 'fruit', points: 1000, weight: 6, minLevel: 3, color: '#9b4dff', desc: N_('1000 points'),
    draw(ctx) {
      const pts = [[-0.16, -0.16], [0, -0.18], [0.16, -0.16], [-0.09, 0], [0.08, 0], [-0.17, 0.01 + 0.01], [0.17, 0.02], [-0.06, 0.15], [0.07, 0.15], [0, 0.29]];
      for (const [x, y] of pts) ball(ctx, x, y + 0.04, 0.1, '#d9b0ff', '#7a2fd6', '#330a66');
      leaf(ctx, 0, -0.28, 0.24, -0.6, '#46b346');
      ctx.strokeStyle = '#5a3a1a'; ctx.lineWidth = 0.04;
      ctx.beginPath(); ctx.moveTo(0, -0.18); ctx.lineTo(0, -0.38); ctx.stroke();
    } },
  { id: 'watermelon', name: N_('Watermelon'), kind: 'fruit', points: 2000, weight: 4, minLevel: 4, color: '#ff4d6d', desc: N_('2000 points'),
    draw(ctx) {
      ctx.save(); ctx.translate(0, -0.08);
      ctx.fillStyle = '#1f8a3a';
      ctx.beginPath(); ctx.arc(0, 0, 0.42, 0, Math.PI); ctx.fill();
      ctx.fillStyle = '#c8f5b0';
      ctx.beginPath(); ctx.arc(0, 0, 0.36, 0, Math.PI); ctx.fill();
      ctx.fillStyle = grad(ctx, 0, 0, 0.02, 0, 0, 0.33, [[0, '#ff8098'], [1, '#e8153c']]);
      ctx.beginPath(); ctx.arc(0, 0, 0.32, 0, Math.PI); ctx.fill();
      ctx.fillStyle = '#1a0a0a';
      for (const [x, y] of [[-0.18, 0.08], [0, 0.18], [0.18, 0.08], [-0.08, 0.06], [0.09, 0.07]]) { ctx.beginPath(); ctx.ellipse(x, y, 0.025, 0.04, 0, 0, TAU); ctx.fill(); }
      ctx.restore();
    } },
  { id: 'pineapple', name: N_('Pineapple'), kind: 'fruit', points: 3000, weight: 3, minLevel: 5, color: '#ffc928', desc: N_('3000 points'),
    draw(ctx) {
      for (let i = 0; i < 5; i++) leaf(ctx, 0, -0.14, 0.28, -Math.PI / 2 + (i - 2) * 0.35, i % 2 ? '#2b9b38' : '#45c44f');
      ctx.fillStyle = grad(ctx, -0.08, 0, 0.02, 0, 0.1, 0.32, [[0, '#ffe98a'], [0.6, '#f2b01e'], [1, '#9a6200']]);
      ctx.beginPath(); ctx.ellipse(0, 0.12, 0.24, 0.3, 0, 0, TAU); ctx.fill();
      ctx.save(); ctx.clip();
      ctx.strokeStyle = 'rgba(120,70,0,0.55)'; ctx.lineWidth = 0.025;
      for (let i = -4; i <= 4; i++) {
        ctx.beginPath(); ctx.moveTo(-0.3, i * 0.1 - 0.2); ctx.lineTo(0.3, i * 0.1 + 0.2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0.3, i * 0.1 - 0.2); ctx.lineTo(-0.3, i * 0.1 + 0.2); ctx.stroke();
      }
      ctx.restore();
    } },
  { id: 'goldpear', name: N_('Golden Pear'), kind: 'fruit', points: 5000, weight: 1, minLevel: 6, color: '#ffe066', desc: N_('5000 points. Rare!'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, -0.1, -0.05, 0.02, 0, 0.1, 0.4, [[0, '#fffbe0'], [0.45, '#ffd700'], [1, '#9a6a00']]);
      ctx.beginPath();
      ctx.moveTo(0, -0.3);
      ctx.bezierCurveTo(-0.14, -0.3, -0.12, -0.05, -0.28, 0.12);
      ctx.bezierCurveTo(-0.4, 0.38, 0.4, 0.38, 0.28, 0.12);
      ctx.bezierCurveTo(0.12, -0.05, 0.14, -0.3, 0, -0.3);
      ctx.fill();
      ctx.strokeStyle = '#5a3a1a'; ctx.lineWidth = 0.045;
      ctx.beginPath(); ctx.moveTo(0, -0.3); ctx.lineTo(0.04, -0.42); ctx.stroke();
      shine(ctx, -0.12, 0.05, 0.05, 0.1, 0.8);
      ctx.fillStyle = '#fff';
      star(ctx, 0.2, -0.2, 0.07, 0.025, 4); ctx.fill();
    } },
  { id: 'banana', name: N_('Banana'), kind: 'fruit', points: 200, weight: 6, minLevel: 1, color: '#ffe135', effect: 'speed', duration: 8, desc: N_('Speed boost for 8 seconds'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, 0, -0.1, 0.05, 0, 0, 0.45, [[0, '#fff6a0'], [0.7, '#ffd60a'], [1, '#b08a00']]);
      ctx.beginPath();
      ctx.moveTo(-0.36, -0.2);
      ctx.quadraticCurveTo(-0.2, 0.38, 0.36, 0.12);
      ctx.quadraticCurveTo(-0.08, 0.2, -0.28, -0.24);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#5a3a1a';
      ctx.beginPath(); ctx.arc(-0.33, -0.23, 0.04, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(0.36, 0.12, 0.025, 0, TAU); ctx.fill();
    } },
  { id: 'lemon', name: N_('Sour Lemon'), kind: 'fruit', points: 250, weight: 5, minLevel: 2, color: '#fff44f', effect: 'slow', duration: 8, desc: N_('Enemies move at half speed for 8 seconds'),
    draw(ctx) {
      ctx.save(); ctx.rotate(-0.4);
      ctx.fillStyle = grad(ctx, -0.1, -0.08, 0.02, 0, 0, 0.4, [[0, '#ffffc8'], [0.6, '#f7e017'], [1, '#a38f00']]);
      ctx.beginPath(); ctx.ellipse(0, 0, 0.36, 0.26, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-0.37, 0, 0.06, 0.05, 0, 0, TAU); ctx.ellipse(0.37, 0, 0.06, 0.05, 0, 0, TAU); ctx.fill();
      ctx.restore();
      leaf(ctx, 0.15, -0.2, 0.18, -0.9);
      shine(ctx, -0.1, -0.08, 0.08, 0.04);
    } },
  { id: 'chili', name: N_('Fire Chili'), kind: 'fruit', points: 400, weight: 3, minLevel: 4, color: '#ff2a00', effect: 'speed', duration: 12, desc: N_('Big speed boost for 12 seconds'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, -0.1, -0.1, 0.02, 0, 0, 0.45, [[0, '#ff9a7a'], [0.5, '#ff2200'], [1, '#7a0a00']]);
      ctx.beginPath();
      ctx.moveTo(-0.25, -0.22);
      ctx.bezierCurveTo(-0.05, -0.32, 0.3, -0.1, 0.34, 0.36);
      ctx.bezierCurveTo(0.12, 0.1, -0.2, 0.02, -0.3, -0.1);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#2b9b38';
      ctx.beginPath(); ctx.ellipse(-0.3, -0.2, 0.09, 0.06, 0.6, 0, TAU); ctx.fill();
      ctx.strokeStyle = '#2b9b38'; ctx.lineWidth = 0.05;
      ctx.beginPath(); ctx.moveTo(-0.34, -0.24); ctx.quadraticCurveTo(-0.42, -0.36, -0.32, -0.42); ctx.stroke();
      shine(ctx, -0.05, -0.18, 0.08, 0.03);
    } },

  // ------------------------------------------------------------- candy
  { id: 'heart', name: N_('Heart Candy'), kind: 'candy', points: 100, weight: 6, minLevel: 1, color: '#ff4f8b', effect: 'heal', desc: N_('Restores one heart of health'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, -0.12, -0.15, 0.02, 0, 0, 0.45, [[0, '#ffc2d6'], [0.5, '#ff2f6e'], [1, '#8a0033']]);
      ctx.beginPath();
      ctx.moveTo(0, 0.36);
      ctx.bezierCurveTo(-0.5, 0.02, -0.3, -0.42, 0, -0.16);
      ctx.bezierCurveTo(0.3, -0.42, 0.5, 0.02, 0, 0.36);
      ctx.fill();
      shine(ctx, -0.16, -0.12, 0.08, 0.05);
    } },
  { id: 'lollipop', name: N_('Star Lollipop'), kind: 'candy', points: 500, weight: 2, minLevel: 3, color: '#ff66ff', effect: 'star', duration: 8, desc: N_('Invincible rainbow mode: smash any enemy for 8 seconds'),
    draw(ctx, t = 0) {
      ctx.strokeStyle = '#f5f5f5'; ctx.lineWidth = 0.07;
      ctx.beginPath(); ctx.moveTo(0, 0.05); ctx.lineTo(0, 0.44); ctx.stroke();
      ctx.save(); ctx.translate(0, -0.1); ctx.rotate(t * 2);
      const cols = ['#ff3b3b', '#ffb300', '#ffee00', '#3bff6a', '#3bc4ff', '#b03bff'];
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = cols[i];
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 0.3, (i / 6) * TAU, ((i + 1) / 6) * TAU); ctx.fill();
      }
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(0, 0, 0.08, 0, TAU); ctx.fill();
      ctx.restore();
      shine(ctx, -0.12, -0.22, 0.07, 0.04, 0.6);
    } },
  { id: 'candycane', name: N_('Candy Cane'), kind: 'candy', points: 300, weight: 4, minLevel: 2, color: '#ff3355', effect: 'magnet', duration: 10, desc: N_('Dot magnet for 10 seconds'),
    draw(ctx) {
      const path = () => { ctx.beginPath(); ctx.moveTo(0.05, 0.4); ctx.lineTo(0.05, -0.12); ctx.arc(-0.08, -0.12, 0.13, 0, Math.PI, true); };
      ctx.lineCap = 'round';
      ctx.lineWidth = 0.14; ctx.strokeStyle = '#ffffff'; path(); ctx.stroke();
      ctx.setLineDash([0.07, 0.07]); ctx.strokeStyle = '#e8102e'; path(); ctx.stroke();
      ctx.setLineDash([]);
    } },
  { id: 'gumdrop', name: N_('Shield Gumdrop'), kind: 'candy', points: 300, weight: 4, minLevel: 2, color: '#3be3ff', effect: 'shield', desc: N_('A bubble shield that absorbs one hit'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, -0.1, -0.15, 0.02, 0, 0, 0.42, [[0, '#d6fbff'], [0.5, '#21c6ff'], [1, '#00507a']]);
      ctx.beginPath(); ctx.moveTo(-0.34, 0.3); ctx.quadraticCurveTo(-0.38, -0.36, 0, -0.36); ctx.quadraticCurveTo(0.38, -0.36, 0.34, 0.3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      for (let i = 0; i < 14; i++) { const a = i * 2.1; ctx.fillRect(Math.cos(a) * 0.22 - 0.015, Math.sin(a) * 0.2 - 0.015, 0.03, 0.03); }
      shine(ctx, -0.14, -0.18, 0.07, 0.04);
    } },
  { id: 'peppermint', name: N_('Ice Peppermint'), kind: 'candy', points: 400, weight: 3, minLevel: 3, color: '#ff5d73', effect: 'freeze', duration: 5, desc: N_('Freezes every enemy for 5 seconds'),
    draw(ctx, t = 0) {
      wrapperEnds(ctx, 'rgba(220,240,255,0.85)');
      ctx.save(); ctx.rotate(t);
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 0.24, 0, TAU); ctx.fill();
      ctx.fillStyle = '#e8102e';
      for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 0.24, (i / 6) * TAU, (i / 6) * TAU + 0.45); ctx.fill(); }
      ctx.restore();
      shine(ctx, -0.08, -0.1, 0.06, 0.035);
    } },
  { id: 'chocolate', name: N_('Chocolate Bar'), kind: 'candy', points: 300, weight: 4, minLevel: 2, color: '#7b3f00', effect: 'double', duration: 15, desc: N_('Double points for 15 seconds'),
    draw(ctx) {
      ctx.fillStyle = '#c0c4cc';
      ctx.fillRect(-0.3, 0.02, 0.6, 0.3);
      ctx.fillStyle = '#d32f2f';
      ctx.fillRect(-0.3, 0.08, 0.6, 0.24);
      ctx.fillStyle = '#ffd54f'; ctx.font = 'bold 0.14px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('x2', 0, 0.2);
      ctx.fillStyle = grad(ctx, -0.1, -0.2, 0.02, 0, -0.1, 0.4, [[0, '#a0643c'], [1, '#4a2208']]);
      ctx.fillRect(-0.28, -0.34, 0.56, 0.38);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 0.02;
      for (let x = -0.14; x <= 0.15; x += 0.14) { ctx.beginPath(); ctx.moveTo(x, -0.34); ctx.lineTo(x, 0.04); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(-0.28, -0.15); ctx.lineTo(0.28, -0.15); ctx.stroke();
    } },
  { id: 'bonbon', name: N_('Bomb Bonbon'), kind: 'candy', points: 500, weight: 2, minLevel: 5, color: '#ff8a00', effect: 'bomb', desc: N_('Blasts every enemy back to its lair'),
    draw(ctx, t = 0) {
      ball(ctx, 0, 0.06, 0.3, '#888', '#2a2a2a', '#000');
      ctx.fillStyle = '#ff4fa3';
      ctx.beginPath(); ctx.arc(0, 0.06, 0.3, -2.4, -0.7); ctx.lineTo(0, 0.06); ctx.fill();
      ctx.strokeStyle = '#c8a070'; ctx.lineWidth = 0.05;
      ctx.beginPath(); ctx.moveTo(0.14, -0.2); ctx.quadraticCurveTo(0.22, -0.36, 0.32, -0.32); ctx.stroke();
      ctx.fillStyle = (t * 8) % 2 < 1 ? '#ffee00' : '#ff5500';
      star(ctx, 0.33, -0.33, 0.1, 0.04, 6); ctx.fill();
      shine(ctx, -0.12, -0.06, 0.07, 0.04, 0.5);
    } },
  { id: 'cottoncandy', name: N_('Cotton Candy'), kind: 'candy', points: 250, weight: 4, minLevel: 3, color: '#ffa6e0', effect: 'repel', duration: 8, desc: N_('Enemies flee from you for 8 seconds'),
    draw(ctx) {
      ctx.fillStyle = '#f2e6d0';
      ctx.beginPath(); ctx.moveTo(-0.05, 0.42); ctx.lineTo(0.05, 0.42); ctx.lineTo(0.02, 0); ctx.lineTo(-0.02, 0); ctx.fill();
      for (const [x, y, r, c] of [[-0.14, -0.06, 0.17, '#ffb3e6'], [0.14, -0.06, 0.17, '#b3d9ff'], [0, -0.2, 0.2, '#ffc6ec'], [0, 0.02, 0.16, '#e0c6ff']])
        ball(ctx, x, y, r, '#ffffff', c, c);
    } },

  // ------------------------------------------------------------- cookies
  { id: 'chipcookie', name: N_('Choc-Chip Cookie'), kind: 'cookie', points: 500, weight: 6, minLevel: 1, color: '#c8873f', effect: 'heal', desc: N_('500 points and one heart of health'),
    draw(ctx) {
      cookieBase(ctx, 0.36, '#e8b878', '#8a5420');
      ctx.fillStyle = '#3a1a08';
      for (const [x, y] of [[-0.15, -0.12], [0.1, -0.18], [0.18, 0.06], [-0.05, 0.05], [-0.18, 0.14], [0.06, 0.2], [0.0, -0.02 - 0.1]])
        { ctx.beginPath(); ctx.ellipse(x, y, 0.045, 0.035, x * 4, 0, TAU); ctx.fill(); }
    } },
  { id: 'goldcookie', name: N_('Golden Cookie'), kind: 'cookie', points: 1000, weight: 1.2, minLevel: 2, color: '#ffd700', effect: 'life', desc: N_('Extra life!'),
    draw(ctx, t = 0) {
      cookieBase(ctx, 0.36, '#fff4b0', '#c99700');
      ctx.fillStyle = '#7a5600'; ctx.font = 'bold 0.2px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('1UP', 0, 0.02);
      ctx.fillStyle = `rgba(255,255,255,${0.5 + 0.5 * Math.sin(t * 6)})`;
      star(ctx, 0.24, -0.24, 0.09, 0.03, 4); ctx.fill();
    } },
  { id: 'fortune', name: N_('Fortune Cookie'), kind: 'cookie', points: 300, weight: 3, minLevel: 2, color: '#f0c070', effect: 'fortune', desc: N_('A random power… what will fate bring?'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, -0.05, -0.1, 0.02, 0, 0, 0.42, [[0, '#ffe3a8'], [0.7, '#e3a548'], [1, '#9a6018']]);
      ctx.beginPath();
      ctx.moveTo(-0.38, 0.08);
      ctx.quadraticCurveTo(-0.3, -0.34, 0, -0.18);
      ctx.quadraticCurveTo(0.3, -0.34, 0.38, 0.08);
      ctx.quadraticCurveTo(0.1, 0.1, 0, 0.28);
      ctx.quadraticCurveTo(-0.1, 0.1, -0.38, 0.08);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillRect(0.02, 0.12, 0.28, 0.07);
      ctx.fillStyle = '#d33'; ctx.fillRect(0.08, 0.145, 0.14, 0.015);
    } },
  { id: 'donut', name: N_('Vacuum Donut'), kind: 'cookie', points: 400, weight: 4, minLevel: 2, color: '#ff7eb6', effect: 'vacuum', desc: N_('Slurps up every dot nearby'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, 0, 0, 0.1, 0, 0, 0.4, [[0, '#f0c080'], [1, '#a8642a']]);
      ctx.beginPath(); ctx.arc(0, 0, 0.38, 0, TAU); ctx.arc(0, 0, 0.12, 0, TAU, true); ctx.fill();
      ctx.fillStyle = '#ff6fb0';
      ctx.beginPath();
      for (let i = 0; i <= 30; i++) { const a = (i / 30) * TAU, r = 0.32 + 0.03 * Math.sin(i * 2.3); ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      ctx.arc(0, 0, 0.15, 0, TAU, true); ctx.fill();
      const cols = ['#fff', '#5ef1ff', '#ffe066', '#7dff7a'];
      ctx.lineWidth = 0.03; ctx.lineCap = 'round';
      for (let i = 0; i < 14; i++) {
        const a = i * 0.9, r = 0.18 + (i % 3) * 0.05;
        ctx.strokeStyle = cols[i % 4];
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); ctx.lineTo(Math.cos(a) * r + 0.04 * Math.cos(i), Math.sin(a) * r + 0.04 * Math.sin(i)); ctx.stroke();
      }
    } },
  { id: 'cupcake', name: N_('Cupcake'), kind: 'cookie', points: 1500, weight: 2, minLevel: 4, color: '#ff9ed2', effect: 'fullheal', desc: N_('1500 points and full health'),
    draw(ctx) {
      ctx.fillStyle = '#5ec8ff';
      ctx.beginPath(); ctx.moveTo(-0.26, 0.02); ctx.lineTo(0.26, 0.02); ctx.lineTo(0.18, 0.4); ctx.lineTo(-0.18, 0.4); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.15)'; ctx.lineWidth = 0.02;
      for (let x = -0.15; x <= 0.16; x += 0.075) { ctx.beginPath(); ctx.moveTo(x * 1.3, 0.04); ctx.lineTo(x, 0.38); ctx.stroke(); }
      for (const [x, y, r] of [[-0.16, -0.02, 0.14], [0.16, -0.02, 0.14], [0, -0.1, 0.17], [0, -0.26, 0.1]]) ball(ctx, x, y, r, '#fff', '#ffb3d9', '#e076aa');
      ball(ctx, 0.02, -0.38, 0.06, '#ff9a9a', '#e0102e', '#800');
    } },
  { id: 'gingerbread', name: N_('Gingerbread Decoy'), kind: 'cookie', points: 300, weight: 3, minLevel: 3, color: '#b5651d', effect: 'decoy', duration: 8, desc: N_('Leaves a decoy that enemies chase for 8 seconds'),
    draw(ctx) {
      ctx.fillStyle = grad(ctx, -0.05, -0.1, 0.02, 0, 0, 0.45, [[0, '#d88a44'], [1, '#7a3e10']]);
      ctx.beginPath(); ctx.arc(0, -0.24, 0.13, 0, TAU); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-0.1, -0.13); ctx.lineTo(-0.34, -0.05); ctx.lineTo(-0.3, 0.06); ctx.lineTo(-0.12, 0.02);
      ctx.lineTo(-0.22, 0.38); ctx.lineTo(-0.08, 0.4); ctx.lineTo(0, 0.2); ctx.lineTo(0.08, 0.4); ctx.lineTo(0.22, 0.38);
      ctx.lineTo(0.12, 0.02); ctx.lineTo(0.3, 0.06); ctx.lineTo(0.34, -0.05); ctx.lineTo(0.1, -0.13); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff';
      for (const [x, y] of [[-0.05, -0.26], [0.05, -0.26], [0, 0], [0, 0.1]]) { ctx.beginPath(); ctx.arc(x, y, 0.025, 0, TAU); ctx.fill(); }
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.025;
      ctx.beginPath(); ctx.arc(0, -0.22, 0.06, 0.4, Math.PI - 0.4); ctx.stroke();
    } },
  { id: 'starcookie', name: N_('Star Cookie'), kind: 'cookie', points: 500, weight: 3, minLevel: 2, color: '#ffe95c', effect: 'power', desc: N_('Works like a power orb: enemies become edible'),
    draw(ctx, t = 0) {
      ctx.save(); ctx.rotate(Math.sin(t * 2) * 0.2);
      ctx.fillStyle = grad(ctx, -0.1, -0.1, 0.02, 0, 0, 0.45, [[0, '#fff7c0'], [0.6, '#f5c542'], [1, '#a37400']]);
      star(ctx, 0, 0.02, 0.42, 0.2); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.03; ctx.setLineDash([0.04, 0.04]);
      star(ctx, 0, 0.02, 0.3, 0.14); ctx.stroke(); ctx.setLineDash([]);
      ctx.restore();
    } },
  { id: 'macaron', name: N_('Time Macaron'), kind: 'cookie', points: 600, weight: 2, minLevel: 6, color: '#b9a7ff', effect: 'timeslow', duration: 10, desc: N_('Slows down time for everyone but you for 10 seconds'),
    draw(ctx) {
      ball(ctx, 0, -0.12, 0.3, '#f0e8ff', '#b9a7ff', '#6a50c8');
      ctx.fillStyle = '#fff8e8'; ctx.fillRect(-0.28, -0.02, 0.56, 0.08);
      ball(ctx, 0, 0.14, 0.3, '#f0e8ff', '#b9a7ff', '#6a50c8');
      ctx.fillStyle = '#b9a7ff';
      ctx.fillRect(-0.3, -0.1, 0.6, 0.06);
      ctx.fillRect(-0.3, 0.08, 0.6, 0.06);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.03;
      ctx.beginPath(); ctx.arc(0, -0.2, 0.08, 0, TAU); ctx.moveTo(0, -0.2); ctx.lineTo(0, -0.26); ctx.moveTo(0, -0.2); ctx.lineTo(0.05, -0.2); ctx.stroke();
    } },
];

export const ITEM_BY_ID = Object.fromEntries(ITEMS.map((i) => [i.id, i]));

/** Effects a fortune cookie can roll, with their fortunes. */
export const FORTUNES = [
  ['speed', N_('Swift feet carry you far.')],
  ['magnet', N_('Good things come to you.')],
  ['shield', N_('You are protected today.')],
  ['freeze', N_('Your enemies stand still.')],
  ['double', N_('Fortune doubles your rewards.')],
  ['star', N_('You shine like a star!')],
  ['vacuum', N_('Clear the path ahead.')],
  ['heal', N_('Rest and be well.')],
  ['bomb', N_('Trouble scatters before you.')],
  ['life', N_('A second chance awaits.')],
];

/** Picks an item suitable for level n using spawn weights. */
export function pickItem(r, level, specialsOnly = false) {
  const pool = ITEMS.filter((i) => i.minLevel <= level && (!specialsOnly || i.effect));
  const total = pool.reduce((s, i) => s + i.weight, 0);
  let x = r() * total;
  for (const i of pool) if ((x -= i.weight) <= 0) return i;
  return pool[pool.length - 1];
}

/** The "classic" bonus fruit for a level (appears at dot milestones). */
export function levelFruit(level) {
  const ladder = ['cherry', 'strawberry', 'orange', 'apple', 'grapes', 'watermelon', 'pineapple', 'grapes', 'watermelon', 'pineapple', 'goldpear', 'goldpear'];
  return ITEM_BY_ID[ladder[Math.min(level - 1, ladder.length - 1)]];
}

// Pre-rendered item sprites keyed by id+size.
const spriteCache = new Map();

/** Returns a canvas with the item drawn at the given pixel size. */
export function itemSprite(item, size) {
  const key = item.id + ':' + size;
  let c = spriteCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = Math.ceil(size);
  const ctx = c.getContext('2d');
  ctx.translate(size / 2, size / 2);
  ctx.scale(size, size);
  item.draw(ctx, 0);
  if (spriteCache.size > 300) spriteCache.clear();
  spriteCache.set(key, c);
  return c;
}

/** Items whose drawing animates are drawn live instead of from cache. */
export const ANIMATED = new Set(['lollipop', 'peppermint', 'bonbon', 'goldcookie', 'starcookie']);
