// Procedural character drawing. Every function draws in "tile units"
// around the origin: the caller translates to the entity centre and scales
// by the tile size, so one unit is one maze tile.

import { TAU, shade, rgba, hsl } from './util.js';

export const GHOST_PALETTES = {
  classic: { ember: '#ff3b3b', bloom: '#ff8ad8', frost: '#3be8ff', moss: '#ffa53b' },
  neon: { ember: '#ff2457', bloom: '#ff4dff', frost: '#24ffe9', moss: '#b6ff24' },
  pastel: { ember: '#ff9e9e', bloom: '#f7b8ff', frost: '#a8ecff', moss: '#ffd6a0' },
  colorblind: { ember: '#d55e00', bloom: '#cc79a7', frost: '#56b4e9', moss: '#f0e442' },
};

const R = 0.62; // character radius in tiles

// shadowBlur is measured in device pixels and ignores the transform, so the
// renderer tells us how many pixels one tile is (0 disables glow).
let glowScale = 20;
export function setGlowScale(v) {
  glowScale = v;
}

// ------------------------------------------------------------------ player

/**
 * opts: color, angle (facing), mouth (0..1 open), t (time), star (rainbow),
 * blink (hidden this frame), shield (bubble alpha), squash, dying (0..1)
 */
export function drawPlayer(ctx, opts) {
  const { angle = 0, mouth = 0.5, t = 0, star = false, shield = 0, squash = 0, dying = 0, glow = true } = opts;
  let color = opts.color || '#ffd23f';
  if (star) color = hsl((t * 360) % 360, 100, 60);
  ctx.save();
  if (dying > 0) {
    // spin, swell and pop
    ctx.rotate(dying * TAU * 2);
    const s = dying < 0.7 ? 1 + dying * 0.4 : (1 - dying) / 0.3 * 1.28;
    ctx.scale(s, s);
  }
  ctx.rotate(angle);
  ctx.scale(1 + squash, 1 - squash);
  const open = dying > 0 ? Math.min(Math.PI * 0.95, 0.4 + dying * Math.PI) : 0.04 + mouth * 0.42 * Math.PI;
  if (glow) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 0.6 * glowScale;
  }
  const g = ctx.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.08, 0, 0, R);
  g.addColorStop(0, shade(color, 0.65));
  g.addColorStop(0.45, color);
  g.addColorStop(1, shade(color, -0.45));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-R * 0.15, 0);
  ctx.arc(0, 0, R, open / 2, TAU - open / 2);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  // mouth interior
  ctx.fillStyle = shade(color, -0.7);
  ctx.beginPath();
  ctx.moveTo(-R * 0.15, 0);
  ctx.arc(0, 0, R * 0.98, open / 2, open / 2 + 0.001);
  ctx.lineTo(R * 0.7 * Math.cos(open / 2), R * 0.7 * Math.sin(open / 2));
  ctx.closePath();
  ctx.fill();
  // eye: always on the upper side of the face
  const flip = Math.cos(angle) < -0.01 ? -1 : 1;
  ctx.scale(1, flip);
  if (dying === 0) {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(R * 0.18, -R * 0.5, R * 0.17, R * 0.2, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#1a1030';
    ctx.beginPath();
    ctx.arc(R * 0.24, -R * 0.5, R * 0.1, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(R * 0.27, -R * 0.55, R * 0.035, 0, TAU);
    ctx.fill();
  }
  // glossy highlight
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath();
  ctx.ellipse(-R * 0.35, -R * 0.42 * flip, R * 0.22, R * 0.11, -0.7 * flip, 0, TAU);
  ctx.fill();
  ctx.restore();

  if (shield > 0) {
    ctx.save();
    const sr = R * 1.35 + Math.sin(t * 6) * 0.04;
    const sg = ctx.createRadialGradient(0, 0, sr * 0.6, 0, 0, sr);
    sg.addColorStop(0, 'rgba(90,220,255,0)');
    sg.addColorStop(0.85, `rgba(90,220,255,${0.35 * shield})`);
    sg.addColorStop(1, `rgba(200,250,255,${0.9 * shield})`);
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(0, 0, sr, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = `rgba(255,255,255,${0.5 * shield})`;
    ctx.lineWidth = 0.04;
    ctx.beginPath();
    ctx.arc(0, 0, sr * 0.85, -2.4 + t, -1.6 + t);
    ctx.stroke();
    ctx.restore();
  }
}

// ------------------------------------------------------------------ eyes

function eyes(ctx, dx, dy, y = -0.12, spread = 0.22, size = 0.17, pupil = '#1b2a8a') {
  for (const s of [-1, 1]) {
    const ex = s * spread;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(ex + dx * 0.05, y + dy * 0.05, size, size * 1.2, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = pupil;
    ctx.beginPath();
    ctx.arc(ex + dx * 0.09, y + dy * 0.1, size * 0.55, 0, TAU);
    ctx.fill();
  }
}

function frozenOverlay(ctx, r, amount) {
  if (amount <= 0) return;
  ctx.save();
  ctx.globalAlpha = 0.55 * amount;
  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, '#e8fbff');
  g.addColorStop(1, '#5fc8ff');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(-r, -r, r * 2, r * 2, 0.15);
  ctx.fill();
  ctx.globalAlpha = 0.9 * amount;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.035;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-r * 0.6, -r * 0.8);
  ctx.lineTo(-r * 0.2, -r * 0.4);
  ctx.stroke();
  ctx.restore();
}

// ------------------------------------------------------------------ ghosts

/**
 * opts: color, t, dir {x,y}, mode: 'normal'|'frightened'|'eaten',
 * flash (bool), frozen (0..1), glow
 */
export function drawGhost(ctx, opts) {
  const { t = 0, dir = { x: 0, y: 0 }, mode = 'normal', flash = false, frozen = 0, glow = true } = opts;
  const r = R * 0.98;
  const bob = Math.sin(t * 6 + (opts.phase || 0)) * 0.03;
  ctx.save();
  ctx.translate(0, bob);
  if (mode !== 'eaten') {
    let body = opts.color;
    if (mode === 'frightened') body = flash ? '#f2f2ff' : '#2a3cff';
    if (glow) {
      ctx.shadowColor = body;
      ctx.shadowBlur = 0.5 * glowScale;
    }
    const g = ctx.createLinearGradient(0, -r, 0, r);
    g.addColorStop(0, shade(body, 0.35));
    g.addColorStop(0.6, body);
    g.addColorStop(1, shade(body, -0.35));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, -r * 0.1, r, Math.PI, 0);
    const waves = 4;
    const bottom = r * 0.85;
    ctx.lineTo(r, bottom);
    for (let i = 0; i <= waves * 2; i++) {
      const x = r - (i / (waves * 2)) * r * 2;
      const y = bottom + (i % 2 ? -0.1 : 0.04) + Math.sin(t * 12 + i) * 0.05;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    // sheen
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.42, -r * 0.55, r * 0.18, r * 0.32, 0.5, 0, TAU);
    ctx.fill();
  }
  if (mode === 'frightened') {
    const fc = flash ? '#ff3b3b' : '#ffd6f0';
    ctx.fillStyle = fc;
    ctx.beginPath();
    ctx.arc(-0.18, -0.15, 0.07, 0, TAU);
    ctx.arc(0.18, -0.15, 0.07, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = fc;
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) ctx.lineTo(-0.3 + i * 0.1, 0.18 + (i % 2 ? -0.06 : 0.04));
    ctx.stroke();
  } else {
    eyes(ctx, dir.x, dir.y);
  }
  ctx.restore();
  frozenOverlay(ctx, r * 1.05, frozen);
}

// ------------------------------------------------------------------ monsters

export function drawSpider(ctx, opts) {
  const { t = 0, mode = 'normal', flash = false, frozen = 0, dir = { x: 0, y: 0 } } = opts;
  const body = mode === 'frightened' ? (flash ? '#f2f2ff' : '#2a3cff') : '#2b1840';
  if (mode === 'eaten') {
    eyes(ctx, dir.x, dir.y, 0, 0.14, 0.12, '#c00');
    return;
  }
  ctx.save();
  ctx.strokeStyle = mode === 'frightened' ? body : '#140a20';
  ctx.lineWidth = 0.07;
  ctx.lineCap = 'round';
  for (let s of [-1, 1])
    for (let i = 0; i < 4; i++) {
      const phase = t * 18 + i * 1.6 + (s > 0 ? Math.PI : 0);
      const a = -0.9 + i * 0.6;
      const knee = 0.45 + Math.sin(phase) * 0.06;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      const kx = s * Math.cos(a) * knee, ky = Math.sin(a) * knee - 0.2;
      ctx.lineTo(kx, ky);
      ctx.lineTo(s * Math.cos(a) * 0.72, Math.sin(a) * 0.7 + 0.25 + Math.cos(phase) * 0.06);
      ctx.stroke();
    }
  const g = ctx.createRadialGradient(-0.12, -0.15, 0.03, 0, 0, 0.42);
  g.addColorStop(0, shade(body, 0.5));
  g.addColorStop(1, body);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(0, 0.05, 0.38, 0.34, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ff2a4a';
  for (const [x, y, r] of [[-0.12, -0.08, 0.07], [0.12, -0.08, 0.07], [-0.24, -0.02, 0.045], [0.24, -0.02, 0.045]]) {
    ctx.beginPath();
    ctx.arc(x + dir.x * 0.04, y + dir.y * 0.04, r, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = '#ffd0e0';
  ctx.beginPath();
  ctx.moveTo(-0.08, 0.2);
  ctx.lineTo(-0.04, 0.32);
  ctx.lineTo(0, 0.2);
  ctx.lineTo(0.04, 0.32);
  ctx.lineTo(0.08, 0.2);
  ctx.fill();
  ctx.restore();
  frozenOverlay(ctx, 0.55, frozen);
}

export function drawBat(ctx, opts) {
  const { t = 0, mode = 'normal', flash = false, frozen = 0, dir = { x: 0, y: 0 } } = opts;
  if (mode === 'eaten') {
    eyes(ctx, dir.x, dir.y, 0, 0.12, 0.1, '#900');
    return;
  }
  const body = mode === 'frightened' ? (flash ? '#f2f2ff' : '#2a3cff') : '#5a2a8a';
  const flap = Math.sin(t * 20) * (frozen > 0 ? 0 : 1);
  ctx.save();
  ctx.fillStyle = mode === 'frightened' ? body : '#3a1460';
  for (const s of [-1, 1]) {
    ctx.save();
    ctx.scale(s, 1);
    ctx.rotate(flap * 0.45);
    ctx.beginPath();
    ctx.moveTo(0.1, -0.05);
    ctx.quadraticCurveTo(0.5, -0.5, 0.8, -0.2);
    ctx.quadraticCurveTo(0.7, 0.0, 0.62, 0.08);
    ctx.quadraticCurveTo(0.55, -0.02, 0.45, 0.12);
    ctx.quadraticCurveTo(0.36, 0.0, 0.26, 0.15);
    ctx.quadraticCurveTo(0.2, 0.05, 0.1, 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  const g = ctx.createRadialGradient(-0.06, -0.1, 0.02, 0, 0, 0.3);
  g.addColorStop(0, shade(body, 0.4));
  g.addColorStop(1, body);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(0, 0, 0.24, 0.27, 0, 0, TAU);
  ctx.fill();
  // ears
  ctx.beginPath();
  ctx.moveTo(-0.18, -0.15); ctx.lineTo(-0.14, -0.38); ctx.lineTo(-0.05, -0.22);
  ctx.moveTo(0.18, -0.15); ctx.lineTo(0.14, -0.38); ctx.lineTo(0.05, -0.22);
  ctx.fill();
  ctx.fillStyle = mode === 'frightened' ? '#ffd6f0' : '#ffe14a';
  ctx.beginPath();
  ctx.arc(-0.09 + dir.x * 0.03, -0.04 + dir.y * 0.03, 0.06, 0, TAU);
  ctx.arc(0.09 + dir.x * 0.03, -0.04 + dir.y * 0.03, 0.06, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(-0.07, 0.1); ctx.lineTo(-0.04, 0.2); ctx.lineTo(-0.01, 0.1);
  ctx.moveTo(0.01, 0.1); ctx.lineTo(0.04, 0.2); ctx.lineTo(0.07, 0.1);
  ctx.fill();
  ctx.restore();
  frozenOverlay(ctx, 0.5, frozen);
}

export function drawSlime(ctx, opts) {
  const { t = 0, mode = 'normal', flash = false, frozen = 0, dir = { x: 0, y: 0 } } = opts;
  if (mode === 'eaten') {
    eyes(ctx, dir.x, dir.y, 0, 0.14, 0.12);
    return;
  }
  const body = mode === 'frightened' ? (flash ? '#f2f2ff' : '#2a3cff') : '#3dff6e';
  const wob = frozen > 0 ? 0 : Math.sin(t * 8);
  ctx.save();
  ctx.scale(1 + wob * 0.08, 1 - wob * 0.08);
  ctx.globalAlpha = 0.92;
  const g = ctx.createRadialGradient(-0.15, -0.2, 0.03, 0, 0.05, 0.6);
  g.addColorStop(0, shade(body, 0.7));
  g.addColorStop(0.5, body);
  g.addColorStop(1, shade(body, -0.5));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-0.52, 0.42);
  ctx.bezierCurveTo(-0.6, -0.1, -0.35, -0.5, 0, -0.5);
  ctx.bezierCurveTo(0.35, -0.5, 0.6, -0.1, 0.52, 0.42);
  for (let i = 0; i <= 5; i++) ctx.lineTo(0.52 - i * 0.208, 0.42 + (i % 2 ? 0.06 : 0) + Math.sin(t * 5 + i) * 0.02);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.beginPath();
  ctx.ellipse(-0.22, -0.28, 0.1, 0.06, -0.5, 0, TAU);
  ctx.fill();
  if (mode === 'frightened') {
    ctx.fillStyle = '#ffd6f0';
    ctx.beginPath(); ctx.arc(-0.15, -0.05, 0.06, 0, TAU); ctx.arc(0.15, -0.05, 0.06, 0, TAU); ctx.fill();
  } else eyes(ctx, dir.x, dir.y, -0.05, 0.17, 0.12, '#0a3a12');
  ctx.restore();
  frozenOverlay(ctx, 0.58, frozen);
}

export function drawGolem(ctx, opts) {
  const { t = 0, mode = 'normal', frozen = 0, dir = { x: 0, y: 0 }, stunned = false } = opts;
  ctx.save();
  ctx.rotate(Math.sin(t * 5) * 0.05);
  const g = ctx.createLinearGradient(-0.5, -0.5, 0.5, 0.5);
  g.addColorStop(0, '#a8a29a');
  g.addColorStop(1, '#4a4540');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(-0.52, -0.5, 1.04, 0.98, 0.16);
  ctx.fill();
  ctx.strokeStyle = '#2e2a26';
  ctx.lineWidth = 0.035;
  ctx.beginPath();
  ctx.moveTo(-0.3, -0.5); ctx.lineTo(-0.18, -0.25); ctx.lineTo(-0.28, -0.05);
  ctx.moveTo(0.35, 0.48); ctx.lineTo(0.22, 0.2); ctx.lineTo(0.32, 0.05);
  ctx.stroke();
  ctx.fillStyle = '#6a8a4a';
  ctx.beginPath(); ctx.ellipse(-0.3, 0.32, 0.12, 0.06, 0.2, 0, TAU); ctx.fill();
  const eye = stunned || mode === 'frightened' ? '#6a8aff' : '#ff6a1a';
  ctx.shadowColor = eye;
  ctx.shadowBlur = 0.3 * glowScale;
  ctx.fillStyle = eye;
  if (stunned || mode === 'frightened') {
    ctx.strokeStyle = eye; ctx.lineWidth = 0.06;
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(s * 0.2 - 0.07, -0.18); ctx.lineTo(s * 0.2 + 0.07, -0.06);
      ctx.moveTo(s * 0.2 + 0.07, -0.18); ctx.lineTo(s * 0.2 - 0.07, -0.06); ctx.stroke();
    }
  } else {
    ctx.fillRect(-0.3 + dir.x * 0.05, -0.18 + dir.y * 0.05, 0.18, 0.1);
    ctx.fillRect(0.12 + dir.x * 0.05, -0.18 + dir.y * 0.05, 0.18, 0.1);
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#2e2a26';
  ctx.fillRect(-0.22, 0.12, 0.44, 0.08);
  ctx.restore();
  if (stunned) {
    ctx.fillStyle = '#ffe14a';
    for (let i = 0; i < 3; i++) {
      const a = t * 4 + (i * TAU) / 3;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 0.4, -0.62 + Math.sin(a) * 0.1, 0.06, 0, TAU);
      ctx.fill();
    }
  }
  frozenOverlay(ctx, 0.58, frozen);
}

export function drawWraith(ctx, opts) {
  const { t = 0, mode = 'normal', flash = false, frozen = 0, dir = { x: 0, y: 0 }, fade = 1 } = opts;
  if (mode === 'eaten') {
    eyes(ctx, dir.x, dir.y, -0.1, 0.13, 0.1, '#0f0');
    return;
  }
  const body = mode === 'frightened' ? (flash ? '#f2f2ff' : '#2a3cff') : '#cfd8ff';
  ctx.save();
  ctx.globalAlpha = 0.85 * fade;
  const g = ctx.createLinearGradient(0, -0.6, 0, 0.6);
  g.addColorStop(0, body);
  g.addColorStop(1, rgba(body.length === 7 ? body : '#cfd8ff', 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -0.62);
  ctx.bezierCurveTo(0.42, -0.62, 0.5, -0.1, 0.55, 0.55);
  for (let i = 0; i <= 6; i++) ctx.lineTo(0.55 - i * 0.183, 0.55 + Math.sin(t * 9 + i * 1.3) * 0.1 - (i % 2) * 0.12);
  ctx.bezierCurveTo(-0.5, -0.1, -0.42, -0.62, 0, -0.62);
  ctx.fill();
  ctx.fillStyle = `rgba(10,5,25,${0.9 * fade})`;
  ctx.beginPath();
  ctx.ellipse(0, -0.18, 0.28, 0.25, 0, 0, TAU);
  ctx.fill();
  const ec = mode === 'frightened' ? '#ffd6f0' : '#5dff9b';
  ctx.shadowColor = ec;
  ctx.shadowBlur = 0.4 * glowScale;
  ctx.fillStyle = ec;
  ctx.beginPath();
  ctx.ellipse(-0.1 + dir.x * 0.04, -0.18 + dir.y * 0.04, 0.055, 0.035, 0, 0, TAU);
  ctx.ellipse(0.1 + dir.x * 0.04, -0.18 + dir.y * 0.04, 0.055, 0.035, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
  frozenOverlay(ctx, 0.58, frozen);
}

export const DRAWERS = {
  ember: drawGhost, bloom: drawGhost, frost: drawGhost, moss: drawGhost,
  spider: drawSpider, bat: drawBat, slime: drawSlime, golem: drawGolem, wraith: drawWraith,
};

/** Life icon / decoy drawing helper. */
export function drawMiniPlayer(ctx, color) {
  drawPlayer(ctx, { angle: 0, mouth: 0.6, color, glow: false });
}
