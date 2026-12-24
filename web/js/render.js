// Canvas renderer: themed maze walls (pre-rendered per level), animated
// ambient backgrounds, dots, items, characters, particles, HUD and
// overlays. Everything is drawn procedurally at the device pixel ratio.

import { T, DOT } from './maze.js';
import { THEMES } from './levels.js';
import { ITEM_BY_ID, itemSprite, ANIMATED } from './items.js';
import { DRAWERS, GHOST_PALETTES, drawPlayer, setGlowScale } from './sprites.js';
import { EFFECT_INFO } from './game.js';
import { TAU, rgba, shade, rand, fmt, ease, hsl, clamp } from './util.js';
import { t as tr } from './i18n.js'; // t is the time in this file

export const FONT = "'Trebuchet MS', 'Segoe UI', system-ui, -apple-system, sans-serif";

export class Renderer {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.settings = settings;
    this.dpr = 1;
    this.layerKey = null;
    this.ambient = null;
    this.ambientKind = null;
    this.fps = 60;
    this.highScore = 0;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.dpr = dpr;
    this.W = this.canvas.width;
    this.H = this.canvas.height;
    this.layerKey = null; // rebuild cached layers at the new size
    this.scanlines = null;
  }

  theme(game) {
    const key = this.settings.mazeTheme;
    if (key && key !== 'level' && THEMES[key]) return THEMES[key];
    return game.level.themeData;
  }

  /**
   * Fits the maze plus the HUD bars into the canvas, leaving out
   * this.insets (CSS pixels: safe areas and on-screen touch controls).
   * ts is the maze tile size; hu is the HUD unit, which never drops below
   * a readable size on small phones even when the tiles do.
   */
  layout(maze) {
    const d = this.dpr;
    const ins = this.insets || { top: 0, right: 0, bottom: 0, left: 0 };
    const x0 = ins.left * d, y0 = ins.top * d;
    const aw = Math.max(50, this.W - (ins.left + ins.right) * d);
    const ah = Math.max(50, this.H - (ins.top + ins.bottom) * d);
    const hudTop = 2.3, hudBottom = 1.5, minHu = 17 * d;
    let ts = Math.min(aw / (maze.w + 0.6), ah / (maze.h + hudTop + hudBottom));
    if (ts < minHu) ts = Math.min(aw / (maze.w + 0.6), (ah - (hudTop + hudBottom) * minHu) / maze.h);
    ts = Math.max(4, Math.floor(ts));
    const hu = Math.max(ts, minHu);
    const mw = maze.w * ts, mh = maze.h * ts;
    const used = mh + (hudTop + hudBottom) * hu;
    const ox = Math.round(x0 + (aw - mw) / 2);
    const oy = Math.round(y0 + hudTop * hu + Math.max(0, ah - used) / 2);
    // HUD span: the maze width, widened (within the free area) so the
    // score, level name and high score do not collide on narrow mazes.
    const hw = Math.min(aw, Math.max(mw, 21 * hu));
    const hx0 = Math.round(x0 + (aw - hw) / 2), hx1 = hx0 + Math.round(hw);
    const top = { side: false, ts, hu, ox, oy, mw, mh, hx0, hx1 };

    // Wide screens (landscape phones and tablets): move the HUD into
    // columns beside the maze so the maze gets the full height. The
    // columns may overlap the reserved touch-control strips, whose
    // controls sit at the bottom.
    const sl = (this.safe?.left || 0) * d, sr = (this.safe?.right || 0) * d;
    const ts2 = Math.max(4, Math.floor(Math.min(aw / (maze.w + 0.6), ah / (maze.h + 0.8))));
    const mw2 = maze.w * ts2, mh2 = maze.h * ts2;
    const ox2 = Math.round(x0 + (aw - mw2) / 2);
    const col = Math.min(ox2 - sl, this.W - sr - (ox2 + mw2));
    const hu2 = Math.max(minHu, Math.min(ts2 * 1.25, col / 7.5, 34 * d));
    if (ts2 > ts * 1.08 && col >= 6.5 * hu2) {
      const oy2 = Math.round(y0 + (ah - mh2) / 2);
      return {
        side: true, ts: ts2, hu: hu2, ox: ox2, oy: oy2, mw: mw2, mh: mh2,
        colW: col - hu2, cl: Math.round(ox2 - col / 2), cr: Math.round(ox2 + mw2 + col / 2),
      };
    }
    return top;
  }

  // ------------------------------------------------------------ maze layer

  buildLayers(game, L) {
    const theme = this.theme(game);
    const key = [game.levelNumber, game.maze.opts.seed, L.ts, this.W, this.H, theme.label, this.settings.glow].join('|');
    if (key === this.layerKey) return;
    this.layerKey = key;
    const maze = game.maze;
    const pad = Math.ceil(L.ts);
    const make = () => {
      const c = document.createElement('canvas');
      c.width = L.mw + pad * 2;
      c.height = L.mh + pad * 2;
      return c;
    };
    this.layer = make();
    this.flashLayer = make();
    this.layerPad = pad;
    const path = new Path2D();
    const isWall = (x, y) => x >= 0 && x < maze.w && y >= 0 && y < maze.h && maze.tile(x, y) === T.WALL;
    for (let y = 0; y < maze.h; y++)
      for (let x = 0; x < maze.w; x++) {
        if (!isWall(x, y)) continue;
        let linked = false;
        if (isWall(x + 1, y)) {
          path.moveTo(x + 0.5, y + 0.5);
          path.lineTo(x + 1.5, y + 0.5);
          linked = true;
        }
        if (isWall(x, y + 1)) {
          path.moveTo(x + 0.5, y + 0.5);
          path.lineTo(x + 0.5, y + 1.5);
          linked = true;
        }
        if (!linked && !isWall(x - 1, y) && !isWall(x, y - 1)) {
          path.moveTo(x + 0.62, y + 0.5);
          path.arc(x + 0.5, y + 0.5, 0.12, 0, TAU);
        }
      }
    this.paintWalls(this.layer, path, theme, L.ts, false);
    this.paintWalls(this.flashLayer, path, theme, L.ts, true);
    // door
    for (const c of [this.layer, this.flashLayer]) {
      const ctx = c.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.translate(pad, pad);
      ctx.scale(L.ts, L.ts);
      const h = maze.house;
      ctx.fillStyle = theme.door;
      ctx.shadowColor = theme.door;
      ctx.shadowBlur = this.settings.glow === 'off' ? 0 : L.ts * 0.4;
      ctx.fillRect(h.doorX - 0.5, h.doorY + 0.38, 2, 0.24);
    }
    this.buildDotSprites(theme, L.ts);
  }

  paintWalls(canvas, path, theme, ts, flash) {
    const ctx = canvas.getContext('2d');
    ctx.translate(this.layerPad, this.layerPad);
    ctx.scale(ts, ts);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const glowOn = this.settings.glow !== 'off';
    const blur = (k) => (glowOn ? ts * k * (this.settings.glow === 'low' ? 0.5 : 1) : 0);
    const stroke = (color, width, b = 0, glow = color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.shadowColor = glow;
      ctx.shadowBlur = b;
      ctx.stroke(path);
      ctx.shadowBlur = 0;
    };
    if (flash) {
      stroke('#ffffff', 0.42, blur(0.6), '#ffffff');
      stroke('#d8e8ff', 0.2);
      return;
    }
    switch (theme.wallStyle) {
      case 'solid': {
        ctx.save();
        ctx.translate(0.05, 0.08);
        stroke('rgba(0,0,0,0.55)', 0.66);
        ctx.restore();
        stroke(shade(theme.wall, -0.35), 0.64, blur(0.35), theme.glow);
        stroke(theme.wall, 0.5);
        ctx.save();
        ctx.translate(-0.04, -0.06);
        ctx.globalAlpha = 0.55;
        stroke(theme.wallHi, 0.14);
        ctx.restore();
        break;
      }
      case 'glow':
        ctx.globalAlpha = 0.28;
        stroke(theme.glow, 0.55, blur(0.9));
        ctx.globalAlpha = 1;
        stroke(theme.wall, 0.12, blur(0.4), theme.glow);
        stroke(theme.wallHi, 0.04);
        break;
      case 'candy':
        stroke(shade(theme.wall, -0.4), 0.62, blur(0.3), theme.glow);
        stroke('#ffffff', 0.54);
        ctx.setLineDash([0.22, 0.22]);
        stroke(theme.wall, 0.54);
        ctx.setLineDash([]);
        ctx.globalAlpha = 0.45;
        ctx.save();
        ctx.translate(-0.03, -0.06);
        stroke('#ffffff', 0.12);
        ctx.restore();
        ctx.globalAlpha = 1;
        break;
      case 'ice':
        ctx.globalAlpha = 0.5;
        stroke(theme.wall, 0.62, blur(0.5), theme.glow);
        ctx.globalAlpha = 0.85;
        stroke(shade(theme.wall, 0.3), 0.36);
        ctx.globalAlpha = 1;
        stroke('#ffffff', 0.1);
        break;
      case 'rainbow':
      case 'neon':
      default:
        stroke(theme.glow, 0.4, blur(0.55));
        stroke(theme.wall, 0.34);
        stroke(theme.bgTop, 0.17);
        ctx.globalAlpha = 0.6;
        stroke(theme.wallHi, 0.035);
        ctx.globalAlpha = 1;
    }
  }

  buildDotSprites(theme, ts) {
    const mk = (r, color, glow) => {
      const size = Math.ceil(ts * r * 2 + ts * glow * 2) + 2;
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const ctx = c.getContext('2d');
      const m = size / 2;
      if (glow > 0 && this.settings.glow !== 'off') {
        const g = ctx.createRadialGradient(m, m, 0, m, m, m);
        g.addColorStop(0, rgba(color, 0.55));
        g.addColorStop(0.45, rgba(color, 0.18));
        g.addColorStop(1, rgba(color, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, size, size);
      }
      const g2 = ctx.createRadialGradient(m - ts * r * 0.3, m - ts * r * 0.3, 0, m, m, ts * r);
      g2.addColorStop(0, '#ffffff');
      g2.addColorStop(0.5, color);
      g2.addColorStop(1, shade(color, -0.3));
      ctx.fillStyle = g2;
      ctx.beginPath();
      ctx.arc(m, m, ts * r, 0, TAU);
      ctx.fill();
      return c;
    };
    this.dotSprite = mk(0.1, theme.dot, 0.15);
    this.powerSprite = mk(0.26, theme.power, 0.5);
  }

  // ---------------------------------------------------------- background

  initAmbient(kind) {
    if (kind === this.ambientKind) return;
    this.ambientKind = kind;
    const n = { mist: 9, gears: 5, aurora: 4, grid: 0 }[kind] ?? 90;
    this.ambient = Array.from({ length: n }, () => ({
      x: rand(), y: rand(), z: rand(), s: rand(), h: rand() * 360, a: rand() * TAU,
    }));
  }

  drawBackground(theme, t) {
    const { ctx, W, H } = this;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, theme.bgTop);
    g.addColorStop(1, theme.bgBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    if (this.settings.particles === 'off') return;
    this.initAmbient(theme.ambient);
    const u = Math.min(W, H) / 100; // 1% of the short side
    ctx.save();
    const A = this.ambient;
    switch (theme.ambient) {
      case 'stars':
        for (const p of A) {
          ctx.globalAlpha = 0.3 + 0.7 * Math.abs(Math.sin(t * (0.5 + p.s * 2) + p.a));
          ctx.fillStyle = p.s > 0.8 ? theme.accent : '#ffffff';
          const x = ((p.x + t * 0.004 * (p.z + 0.2)) % 1) * W;
          ctx.fillRect(x, p.y * H, u * 0.25 * (1 + p.z), u * 0.25 * (1 + p.z));
        }
        break;
      case 'sprinkles': {
        const cols = ['#ff5fa2', '#7cf7ff', '#ffe066', '#a8ff8a', '#ffffff', '#c29bff'];
        for (const [i, p] of A.entries()) {
          const y = ((p.y + t * 0.03 * (0.4 + p.z)) % 1.1 - 0.05) * H;
          ctx.save();
          ctx.translate(p.x * W, y);
          ctx.rotate(p.a + t * (p.s - 0.5) * 2);
          ctx.globalAlpha = 0.55;
          ctx.fillStyle = cols[i % cols.length];
          ctx.fillRect(-u * 0.6, -u * 0.15, u * 1.2, u * 0.3);
          ctx.restore();
        }
        break;
      }
      case 'snow':
        ctx.fillStyle = '#ffffff';
        for (const p of A) {
          const y = ((p.y + t * 0.025 * (0.3 + p.z)) % 1.05) * H;
          const x = (p.x + Math.sin(t * 0.8 + p.a) * 0.01) * W;
          ctx.globalAlpha = 0.35 + p.z * 0.5;
          ctx.beginPath();
          ctx.arc(x, y, u * (0.15 + p.z * 0.35), 0, TAU);
          ctx.fill();
        }
        break;
      case 'embers':
      case 'spores': {
        const ember = theme.ambient === 'embers';
        for (const p of A) {
          const y = (1.05 - ((p.y + t * 0.035 * (0.3 + p.z)) % 1.1)) * H;
          const x = (p.x + Math.sin(t + p.a) * 0.015) * W;
          ctx.globalAlpha = (0.3 + 0.7 * Math.abs(Math.sin(t * 3 + p.a))) * (ember ? 0.9 : 0.45);
          ctx.fillStyle = ember ? (p.s > 0.5 ? '#ffb040' : '#ff5a1f') : p.s > 0.5 ? '#9dff6b' : '#d4ff3a';
          ctx.beginPath();
          ctx.arc(x, y, u * (ember ? 0.2 + p.z * 0.3 : 0.4 + p.z * 0.6), 0, TAU);
          ctx.fill();
        }
        break;
      }
      case 'bubbles':
        ctx.strokeStyle = 'rgba(180,250,255,0.5)';
        for (const p of A) {
          const y = (1.05 - ((p.y + t * 0.03 * (0.3 + p.z)) % 1.1)) * H;
          const x = (p.x + Math.sin(t * 1.5 + p.a) * 0.01) * W;
          ctx.globalAlpha = 0.25 + p.z * 0.4;
          ctx.lineWidth = u * 0.15;
          ctx.beginPath();
          ctx.arc(x, y, u * (0.3 + p.z * 0.9), 0, TAU);
          ctx.stroke();
        }
        break;
      case 'sand':
        ctx.fillStyle = '#ffd28a';
        for (const p of A) {
          const x = ((p.x + t * 0.06 * (0.4 + p.z)) % 1.1 - 0.05) * W;
          ctx.globalAlpha = 0.15 + p.z * 0.25;
          ctx.fillRect(x, p.y * H, u * (1 + p.z * 3), u * 0.12);
        }
        break;
      case 'warp': {
        const cx = W / 2, cy = H / 2;
        ctx.strokeStyle = '#ffffff';
        for (const p of A) {
          const z = (p.z + t * 0.08) % 1;
          const d = z * z * Math.max(W, H) * 0.7;
          const x = cx + Math.cos(p.a) * d, y = cy + Math.sin(p.a) * d;
          ctx.globalAlpha = z * 0.8;
          ctx.lineWidth = u * 0.15 * (0.5 + z);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - Math.cos(p.a) * u * 3 * z, y - Math.sin(p.a) * u * 3 * z);
          ctx.stroke();
        }
        break;
      }
      case 'grid': {
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = Math.max(1, u * 0.08);
        const horizon = H * 0.45;
        for (let i = 0; i < 14; i++) {
          const z = (i + ((t * 0.6) % 1)) / 14;
          const y = horizon + (H - horizon) * z * z;
          ctx.globalAlpha = 0.25 * z;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(W, y);
          ctx.stroke();
        }
        ctx.globalAlpha = 0.18;
        for (let i = -12; i <= 12; i++) {
          ctx.beginPath();
          ctx.moveTo(W / 2 + i * W * 0.02, horizon);
          ctx.lineTo(W / 2 + i * W * 0.15, H);
          ctx.stroke();
        }
        break;
      }
      case 'mist':
        for (const p of A) {
          const x = ((p.x + t * 0.01 * (p.z + 0.3)) % 1.4 - 0.2) * W;
          const r = u * (18 + p.s * 20);
          const g2 = ctx.createRadialGradient(x, p.y * H, 0, x, p.y * H, r);
          g2.addColorStop(0, 'rgba(160,120,255,0.12)');
          g2.addColorStop(1, 'rgba(160,120,255,0)');
          ctx.fillStyle = g2;
          ctx.fillRect(x - r, p.y * H - r, r * 2, r * 2);
        }
        break;
      case 'gears':
        ctx.strokeStyle = theme.wall;
        ctx.globalAlpha = 0.12;
        A.forEach((p, i) => {
          const r = u * (8 + p.s * 14);
          ctx.save();
          ctx.translate(p.x * W, p.y * H);
          ctx.rotate(t * (i % 2 ? 0.2 : -0.2) * (10 / (8 + p.s * 14)));
          ctx.lineWidth = u * 0.8;
          ctx.beginPath();
          const teeth = 10 + Math.round(p.s * 8);
          for (let k = 0; k <= teeth * 2; k++) {
            const a = (k / (teeth * 2)) * TAU;
            const rr = k % 2 ? r : r * 1.15;
            ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
          }
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, 0, r * 0.35, 0, TAU);
          ctx.stroke();
          ctx.restore();
        });
        break;
      case 'aurora':
        ctx.globalCompositeOperation = 'lighter';
        A.forEach((p, i) => {
          ctx.globalAlpha = 0.09;
          ctx.fillStyle = hsl((t * 20 + i * 90) % 360, 90, 55);
          ctx.beginPath();
          ctx.moveTo(0, H);
          for (let x = 0; x <= W; x += W / 40) ctx.lineTo(x, H * (0.3 + p.y * 0.3) + Math.sin(x / W * 6 + t * (0.4 + p.s) + p.a) * H * 0.08);
          ctx.lineTo(W, H);
          ctx.fill();
        });
        break;
    }
    ctx.restore();
  }

  // ------------------------------------------------------------- frame

  draw(game, t, dt) {
    const { ctx } = this;
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
    const theme = this.theme(game);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.drawBackground(theme, t);
    if (!game.maze) return;
    const L = this.layout(game.maze);
    this.L = L;
    this.buildLayers(game, L);
    const ts = L.ts;
    setGlowScale(this.settings.glow === 'off' ? 0 : this.settings.glow === 'low' ? ts * 0.4 : ts);

    ctx.save();
    if (game.shake > 0) ctx.translate((rand() - 0.5) * game.shake * ts * 0.5, (rand() - 0.5) * game.shake * ts * 0.5);

    // maze panel
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.roundRect(L.ox - ts * 0.2, L.oy - ts * 0.2, L.mw + ts * 0.4, L.mh + ts * 0.4, ts * 0.5);
    ctx.fill();

    const clearing = game.state === 'clear';
    const flashOn = clearing && game.stateTime < 2.6 && Math.floor(game.stateTime * 5) % 2 === 0 && !this.settings.reduceFlashing;
    const layer = flashOn ? this.flashLayer : this.layer;
    if (theme.wallStyle === 'rainbow' && !flashOn) ctx.filter = `hue-rotate(${(t * 40) % 360}deg)`;
    ctx.drawImage(layer, L.ox - this.layerPad, L.oy - this.layerPad);
    ctx.filter = 'none';

    this.drawDots(game, t, L);
    ctx.save();
    ctx.beginPath();
    ctx.rect(L.ox, L.oy - ts, L.mw, L.mh + ts * 2);
    ctx.clip();
    ctx.translate(L.ox, L.oy);
    ctx.scale(ts, ts);
    this.drawHazards(game, t);
    this.drawItems(game, t, ts);
    this.drawDecoy(game, t);
    this.drawEnemies(game, t);
    this.drawPlayerEntity(game, t);
    game.particles.draw(ctx);
    ctx.restore();
    ctx.save();
    ctx.translate(L.ox, L.oy);
    game.particles.drawTexts(ctx, FONT, ts);
    ctx.restore();
    ctx.restore();

    // full-screen tints
    if (game.frightTime > 0 || game.fx?.star > 0) {
      const v = ctx.createRadialGradient(this.W / 2, this.H / 2, Math.min(this.W, this.H) * 0.3, this.W / 2, this.H / 2, Math.max(this.W, this.H) * 0.75);
      v.addColorStop(0, 'rgba(40,60,255,0)');
      v.addColorStop(1, game.fx.star > 0 ? hsl((t * 200) % 360, 90, 50, 0.25) : 'rgba(40,60,255,0.22)');
      ctx.fillStyle = v;
      ctx.fillRect(0, 0, this.W, this.H);
    }
    if (game.fx?.freeze > 0) {
      ctx.fillStyle = `rgba(180,240,255,${0.08 + 0.04 * Math.sin(t * 4)})`;
      ctx.fillRect(0, 0, this.W, this.H);
    }
    if (game.flash > 0) {
      ctx.fillStyle = rgba(game.flashColor || '#ffffff', game.flash * 0.35);
      if (game.flash < 0.05) game.flashColor = null;
      ctx.fillRect(0, 0, this.W, this.H);
    }
    if (game.invuln > 0 && game.health < game.maxHealth) {
      const v = ctx.createRadialGradient(this.W / 2, this.H / 2, Math.min(this.W, this.H) * 0.35, this.W / 2, this.H / 2, Math.max(this.W, this.H) * 0.7);
      v.addColorStop(0, 'rgba(255,0,40,0)');
      v.addColorStop(1, `rgba(255,0,40,${0.25 * Math.min(1, game.invuln)})`);
      ctx.fillStyle = v;
      ctx.fillRect(0, 0, this.W, this.H);
    }

    this.drawHud(game, t, L, theme);
    this.drawOverlay(game, t, L, theme);
    this.drawPost(t);
  }

  drawDots(game, t, L) {
    const { ctx } = this;
    const maze = game.maze;
    const ts = L.ts;
    const ds = this.dotSprite, ps = this.powerSprite;
    const dh = ds.width / 2, ph = ps.width / 2;
    const pulse = 0.8 + 0.2 * Math.sin(t * 8);
    for (let y = 0; y < maze.h; y++) {
      const row = y * maze.w;
      const py = L.oy + (y + 0.5) * ts;
      for (let x = 0; x < maze.w; x++) {
        const d = maze.dots[row + x];
        if (!d) continue;
        const px = L.ox + (x + 0.5) * ts;
        if (d === DOT.DOT) ctx.drawImage(ds, px - dh, py - dh);
        else {
          const s = ps.width * pulse;
          ctx.drawImage(ps, px - s / 2, py - s / 2, s, s);
        }
      }
    }
    void ph;
  }

  drawHazards(game) {
    const { ctx } = this;
    for (const h of game.hazards.values()) {
      const a = Math.min(1, h.life / 1.5);
      ctx.save();
      ctx.translate(h.x + 0.5, h.y + 0.5);
      if (h.type === 'web') {
        ctx.globalAlpha = 0.75 * a;
        ctx.strokeStyle = '#e8e8ff';
        ctx.lineWidth = 0.035;
        for (let i = 0; i < 8; i++) {
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos((i * TAU) / 8) * 0.55, Math.sin((i * TAU) / 8) * 0.55);
          ctx.stroke();
        }
        for (const r of [0.18, 0.33, 0.48]) {
          ctx.beginPath();
          for (let i = 0; i <= 8; i++) ctx.lineTo(Math.cos((i * TAU) / 8) * r, Math.sin((i * TAU) / 8) * r);
          ctx.stroke();
        }
      } else {
        ctx.globalAlpha = 0.45 * a;
        ctx.fillStyle = '#3dff6e';
        ctx.beginPath();
        ctx.ellipse(0, 0.1, 0.5, 0.32, 0, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 0.6 * a;
        ctx.fillStyle = '#b8ffc8';
        ctx.beginPath();
        ctx.arc(-0.15, 0.02, 0.06, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawItems(game, t, ts) {
    const { ctx } = this;
    for (const it of game.items) {
      if (it.life < 3 && Math.floor(it.life * 6) % 2 === 0) continue;
      const age = game.time - it.born;
      const pop = age < 0.4 ? ease.outBack(age / 0.4) : 1;
      const bob = Math.sin(t * 3 + it.x) * 0.08;
      ctx.save();
      ctx.translate(it.x, it.y + bob);
      // halo
      if (this.settings.glow !== 'off') {
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 0.9);
        g.addColorStop(0, rgba(it.item.color, 0.45));
        g.addColorStop(1, rgba(it.item.color, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, 0.9, 0, TAU);
        ctx.fill();
        // rotating sparkle rays
        ctx.save();
        ctx.rotate(t * 0.8);
        ctx.fillStyle = rgba('#ffffff', 0.12);
        for (let i = 0; i < 6; i++) {
          ctx.rotate(TAU / 6);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(0.95, -0.12);
          ctx.lineTo(0.95, 0.12);
          ctx.fill();
        }
        ctx.restore();
      }
      const s = 1.15 * pop * (1 + 0.05 * Math.sin(t * 6));
      ctx.scale(s, s);
      if (ANIMATED.has(it.item.id)) it.item.draw(ctx, t);
      else {
        const px = Math.round(ts * 1.15 * 1.5);
        const img = itemSprite(it.item, px);
        ctx.drawImage(img, -0.5, -0.5, 1, 1);
      }
      ctx.restore();
    }
  }

  drawDecoy(game, t) {
    if (!(game.fx?.decoy > 0) || !game.decoy) return;
    const { ctx } = this;
    ctx.save();
    ctx.translate(game.decoy.x, game.decoy.y);
    ctx.globalAlpha = 0.45 + 0.2 * Math.sin(t * 10);
    drawPlayer(ctx, { angle: game.decoy.face?.angle || 0, mouth: 0.5, color: '#d08040', t, glow: false });
    ctx.restore();
  }

  enemyColor(kind) {
    const pal = GHOST_PALETTES[this.settings.ghostPalette] || GHOST_PALETTES.classic;
    return pal[kind] || '#ffffff';
  }

  drawEnemies(game, t) {
    const { ctx } = this;
    const maze = game.maze;
    const flashing = game.frightTime > 0 && game.frightTime < 2 && Math.floor(game.frightTime * 4) % 2 === 0;
    for (const e of game.enemies) {
      const mode = e.state === 'eaten' || e.state === 'entering' ? 'eaten' : e.frightened ? 'frightened' : 'normal';
      const opts = {
        t, mode, color: this.enemyColor(e.kind), dir: e.look, phase: e.phase,
        flash: flashing && !this.settings.reduceFlashing,
        frozen: game.fx.freeze > 0 ? Math.min(1, game.fx.freeze * 2) : 0,
        stunned: e.stunned > 0 || (e.kind === 'golem' && e.frightened),
        fade: e.fade, glow: this.settings.glow !== 'off',
      };
      const xs = [e.x];
      if (e.x < 1) xs.push(e.x + maze.w);
      if (e.x > maze.w - 1) xs.push(e.x - maze.w);
      for (const x of xs) {
        ctx.save();
        ctx.translate(x, e.y);
        if (e.stunned > 0 && e.kind !== 'golem') ctx.rotate(Math.sin(t * 20) * 0.15);
        DRAWERS[e.kind](ctx, opts);
        ctx.restore();
      }
    }
  }

  drawPlayerEntity(game, t) {
    const { ctx } = this;
    const p = game.player;
    if (game.invuln > 0 && Math.floor(t * 12) % 2 === 0 && game.state === 'play') return;
    const dying = game.state === 'dying' ? clamp(1 - game.stateTime / 2.2, 0, 1) * 1.25 : 0;
    if (dying > 1) return;
    const opts = {
      angle: p.face.angle, mouth: game.state === 'play' ? p.mouthOpen : 0.4, t,
      color: this.settings.playerColor, star: game.fx.star > 0,
      shield: game.shield ? 1 : 0, squash: game.stuck > 0 ? 0.12 * Math.sin(t * 30) : 0,
      dying: Math.min(dying, 0.999) || 0, glow: this.settings.glow !== 'off',
    };
    const xs = [p.x];
    if (p.x < 1) xs.push(p.x + game.maze.w);
    if (p.x > game.maze.w - 1) xs.push(p.x - game.maze.w);
    for (const x of xs) {
      ctx.save();
      ctx.translate(x, p.y);
      if (game.fx.star > 0 && this.settings.particles !== 'off') {
        for (let i = 1; i <= 3; i++) {
          ctx.globalAlpha = 0.18 / i;
          ctx.save();
          ctx.translate(-p.face.x * i * 0.3, -p.face.y * i * 0.3);
          drawPlayer(ctx, { ...opts, glow: false, shield: 0 });
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      }
      drawPlayer(ctx, opts);
      ctx.restore();
    }
  }

  // ------------------------------------------------------------- HUD

  drawHud(game, t, L, theme) {
    const { ctx } = this;
    const ts = L.hu;
    const top = L.oy - ts * 2.2;
    ctx.save();
    ctx.textBaseline = 'top';
    const label = (txt, x, y, align) => {
      ctx.textAlign = align;
      ctx.font = `700 ${Math.round(ts * 0.55)}px ${FONT}`;
      ctx.fillStyle = rgba(theme.accent, 0.85);
      ctx.fillText(txt, x, y);
    };
    const value = (txt, x, y, align, color = '#ffffff') => {
      ctx.textAlign = align;
      ctx.font = `800 ${Math.round(ts * 0.95)}px ${FONT}`;
      ctx.shadowColor = theme.glow;
      ctx.shadowBlur = this.settings.glow === 'off' ? 0 : ts * 0.4;
      ctx.fillStyle = color;
      ctx.fillText(txt, x, y);
      ctx.shadowBlur = 0;
    };
    const score = fmt(game.displayScore);
    const high = fmt(Math.max(this.highScore, game.score));
    const levelBlock = (cx, y) => {
      label(tr('LEVEL {n}', { n: game.levelNumber }), cx, y, 'center');
      ctx.textAlign = 'center';
      ctx.font = `800 ${Math.round(ts * 0.7)}px ${FONT}`;
      ctx.fillStyle = theme.wallHi;
      ctx.fillText(tr(game.level.name).toUpperCase(), cx, y + ts * 0.7);
      ctx.font = `600 ${Math.round(ts * 0.45)}px ${FONT}`;
      ctx.fillStyle = rgba('#ffffff', 0.55);
      ctx.fillText(tr(game.diff.label), cx, y + ts * 1.45);
    };
    // lives as rows of little Paxes; x0 is the centre of the first icon
    const lives = (x0, y, perRow, centered) => {
      const n = Math.min(game.lives, perRow * 2);
      for (let i = 0; i < n; i++) {
        const row = Math.floor(i / perRow), inRow = Math.min(perRow, n - row * perRow);
        const start = centered ? x0 - ((inRow - 1) * ts * 1.15) / 2 : x0;
        ctx.save();
        ctx.translate(start + (i % perRow) * ts * 1.15, y + row * ts * 1.05);
        ctx.scale(ts * 0.75, ts * 0.75);
        drawPlayer(ctx, { angle: 0, mouth: 0.5, color: this.settings.playerColor, glow: false });
        ctx.restore();
      }
      if (game.lives > n) {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = `800 ${Math.round(ts * 0.6)}px ${FONT}`;
        ctx.fillStyle = '#fff';
        const cols = Math.min(n, perRow);
        const right = centered ? x0 + ((cols - 1) * ts * 1.15) / 2 : x0 + (cols - 1) * ts * 1.15;
        ctx.fillText('+' + (game.lives - n), right + ts * 0.7, y);
        ctx.textBaseline = 'top';
      }
    };
    // hearts; x is the centre of the first (right-most when !centered) heart
    const hearts = (x, y, centered) => {
      const n = game.maxHealth;
      const start = centered ? x + ((n - 1) * ts * 1.05) / 2 : x;
      for (let i = 0; i < n; i++) {
        const full = i < game.health;
        const beat = full && game.health === 1 ? 1 + 0.12 * Math.sin(t * 10) : 1;
        this.heart(start - i * ts * 1.05, y, ts * 0.42 * beat, full);
      }
    };

    let effY, effX;
    if (L.side) {
      const per = Math.max(3, Math.floor(L.colW / (ts * 1.15)));
      let y = L.oy;
      levelBlock(L.cl, y);
      y += ts * 2.6;
      label(tr('SCORE'), L.cl, y, 'center');
      value(score, L.cl, y + ts * 0.6, 'center');
      lives(L.cl, y + ts * 2.35, per, true);
      y = L.oy;
      label(tr('HIGH SCORE'), L.cr, y, 'center');
      value(high, L.cr, y + ts * 0.6, 'center', '#ffe9b0');
      hearts(L.cr, y + ts * 2.35, true);
      effX = L.cr;
      effY = y + ts * 3.75;
    } else {
      const top = L.oy - ts * 2.2;
      label(tr('SCORE'), L.hx0, top, 'left');
      value(score, L.hx0, top + ts * 0.6, 'left');
      label(tr('HIGH SCORE'), L.hx1, top, 'right');
      value(high, L.hx1, top + ts * 0.6, 'right', '#ffe9b0');
      levelBlock((L.hx0 + L.hx1) / 2, top);
      // bottom bar: lives, effects, health
      const by = L.oy + L.mh + ts * 0.75;
      lives(L.hx0 + ts * 0.55, by, 8, false);
      hearts(L.hx1 - ts * 0.55, by, false);
      effX = (L.hx0 + L.hx1) / 2;
      effY = by;
    }
    const effects = game.activeEffects();
    const ex0 = effX - ((effects.length - 1) * ts * 1.3) / 2;
    const by = effY;
    effects.forEach((ef, i) => {
      const x = ex0 + i * ts * 1.3;
      const info = EFFECT_INFO[ef.key] || { color: '#5ef1ff', icon: 'gumdrop' };
      const icon = ef.key === 'shield' ? 'gumdrop' : info.icon;
      ctx.save();
      ctx.translate(x, by);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath();
      ctx.arc(0, 0, ts * 0.58, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = info.color || '#9fe8ff';
      ctx.lineWidth = ts * 0.1;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, ts * 0.55, -Math.PI / 2, -Math.PI / 2 + TAU * ef.frac);
      ctx.stroke();
      if (ef.left < 2 && Math.floor(t * 8) % 2 === 0) ctx.globalAlpha = 0.4;
      const img = itemSprite(ITEM_BY_ID[icon], Math.round(ts * 1.6));
      ctx.drawImage(img, -ts * 0.42, -ts * 0.42, ts * 0.84, ts * 0.84);
      ctx.restore();
    });
    ctx.restore();
  }

  heart(x, y, r, full) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(0, r * 0.9);
    ctx.bezierCurveTo(-r * 1.4, 0, -r * 0.8, -r * 1.2, 0, -r * 0.4);
    ctx.bezierCurveTo(r * 0.8, -r * 1.2, r * 1.4, 0, 0, r * 0.9);
    if (full) {
      const g = ctx.createRadialGradient(-r * 0.3, -r * 0.4, 0, 0, 0, r * 1.2);
      g.addColorStop(0, '#ffc2d6');
      g.addColorStop(0.5, '#ff2f6e');
      g.addColorStop(1, '#a0003a');
      ctx.fillStyle = g;
      ctx.fill();
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = Math.max(1, r * 0.15);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ----------------------------------------------------------- overlays

  banner(cx, cy, lines, theme, t, appear = 1) {
    const { ctx } = this;
    // readable on phones, but never wider than the maze
    const ts = Math.min(Math.max(this.L.ts, 15 * this.dpr), this.L.mw / 11);
    ctx.save();
    ctx.translate(cx, cy);
    const s = ease.outBack(clamp(appear, 0, 1));
    ctx.scale(s, s);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let y = -((lines.length - 1) * ts * 0.8) / 2;
    for (const ln of lines) {
      ctx.font = `${ln.weight || 800} ${Math.round(ts * (ln.size || 1))}px ${FONT}`;
      ctx.lineWidth = ts * 0.18;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(ln.text, 0, y);
      ctx.shadowColor = ln.glow || theme.glow;
      ctx.shadowBlur = this.settings.glow === 'off' ? 0 : ts * 0.6;
      ctx.fillStyle = ln.color || '#ffffff';
      ctx.fillText(ln.text, 0, y);
      ctx.shadowBlur = 0;
      y += ts * (ln.gap || 1.2);
    }
    ctx.restore();
  }

  drawOverlay(game, t, L, theme) {
    const cx = L.ox + L.mw / 2;
    const ts = L.ts;
    const h = game.maze.house;
    if (game.state === 'intro') {
      const total = game.stateTotal || 2.6;
      const appear = (total - game.stateTime) * 3;
      const lines = [];
      if (total > 2) {
        lines.push({ text: tr('LEVEL {n}', { n: game.levelNumber }), size: 1.6, color: theme.accent, gap: 1.3 });
        lines.push({ text: tr(game.level.name), size: 1.0, color: '#ffffff', gap: 1.0 });
        lines.push({ text: tr(game.level.intro), size: 0.5, weight: 600, color: rgba('#ffffff', 0.8), gap: 1.2 });
      }
      lines.push({ text: tr('READY!'), size: 1.1, color: '#ffe14a', glow: '#ff9a1f' });
      this.banner(cx, L.oy + (h.y1 + 3.5) * ts, lines, theme, t, appear);
    } else if (game.state === 'clear') {
      const appear = (3.4 - game.stateTime) * 3;
      this.banner(cx, L.oy + L.mh / 2, [
        { text: tr('LEVEL CLEAR!'), size: 1.6, color: '#5dff9b', glow: '#00ff88', gap: 1.4 },
        { text: tr('Health bonus  {n}', { n: fmt(game.clearBonus.health) }), size: 0.6, weight: 700, gap: 0.8 },
        { text: tr('Time bonus  {n}', { n: fmt(game.clearBonus.time) }), size: 0.6, weight: 700 },
      ], theme, t, appear);
    } else if (game.state === 'gameover' && !game.overShown) {
      this.banner(cx, L.oy + (h.y1 + 3.5) * ts, [{ text: tr('GAME OVER'), size: 1.4, color: '#ff3b5c', glow: '#ff0040' }], theme, t, 1);
    }
    if (game.paused) {
      const { ctx } = this;
      ctx.fillStyle = 'rgba(0,0,10,0.45)';
      ctx.fillRect(0, 0, this.W, this.H);
    }
  }

  drawPost(t) {
    const { ctx } = this;
    if (this.settings.crt) {
      if (!this.scanlines) {
        const c = document.createElement('canvas');
        c.width = 4;
        c.height = Math.max(2, Math.round(3 * this.dpr));
        const g = c.getContext('2d');
        g.fillStyle = 'rgba(0,0,0,0.28)';
        g.fillRect(0, 0, 4, Math.max(1, Math.round(this.dpr)));
        this.scanlines = ctx.createPattern(c, 'repeat');
      }
      ctx.fillStyle = this.scanlines;
      ctx.fillRect(0, 0, this.W, this.H);
      const v = ctx.createRadialGradient(this.W / 2, this.H / 2, Math.min(this.W, this.H) * 0.45, this.W / 2, this.H / 2, Math.max(this.W, this.H) * 0.8);
      v.addColorStop(0, 'rgba(0,0,0,0)');
      v.addColorStop(1, 'rgba(0,0,0,0.55)');
      ctx.fillStyle = v;
      ctx.fillRect(0, 0, this.W, this.H);
      ctx.fillStyle = `rgba(255,255,255,${0.012 + 0.01 * Math.sin(t * 60)})`;
      ctx.fillRect(0, 0, this.W, this.H);
    }
    if (this.settings.showFps) {
      ctx.font = `700 ${Math.round(12 * this.dpr)}px monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#0f0';
      ctx.fillText(`${Math.round(this.fps)} fps`, 6 * this.dpr, 6 * this.dpr);
    }
  }

  // ------------------------------------------------------- title screen

  /** Attract-mode parade behind the main menu. */
  drawTitle(t, dt) {
    const { ctx, W, H } = this;
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.drawBackground(THEMES.neon, t);
    // The parade runs in the free strip under the menu; when there is no
    // room (short screens, long pages) it fades into the background.
    const free = H - (this.titleClear || 0) * this.dpr;
    let ts = Math.max(24, Math.min(W, H) / 14);
    let alpha = 1;
    if (free < ts * 2.4) {
      ts = Math.max(free / 2.4, 18 * this.dpr);
      if (free < ts * 2.4) alpha = 0.16;
    }
    setGlowScale(this.settings.glow === 'off' ? 0 : ts);
    const y = H - ts * 1.25;
    ctx.save();
    ctx.globalAlpha = alpha;
    const cycle = 14;
    const k = (t % cycle) / cycle;
    const chase = k < 0.5;
    const span = W + ts * 12;
    const ph = chase ? k * 2 : (k - 0.5) * 2;
    // dots lane
    ctx.fillStyle = '#ffe9b0';
    for (let x = ts; x < W; x += ts) {
      const px = chase ? -ts * 3 + ph * span : W + ts * 3 - ph * span;
      if (chase ? x > px : x < px) {
        ctx.beginPath();
        ctx.arc(x, y, ts * 0.1, 0, TAU);
        ctx.fill();
      }
    }
    const kinds = ['ember', 'bloom', 'frost', 'moss', 'spider', 'bat'];
    const pal = GHOST_PALETTES[this.settings.ghostPalette] || GHOST_PALETTES.classic;
    const playerX = chase ? -ts * 3 + ph * span : W + ts * 14 - ph * (span + ts * 12) * 1.05;
    kinds.forEach((kind, i) => {
      const ex = chase ? playerX - ts * (2.2 + i * 1.5) : W + ts * (3 + i * 1.5) - ph * span;
      ctx.save();
      ctx.translate(ex, y + (kind === 'bat' ? Math.sin(t * 4) * ts * 0.3 : 0));
      ctx.scale(ts, ts);
      DRAWERS[kind](ctx, { t, mode: chase ? 'normal' : 'frightened', color: pal[kind], dir: { x: chase ? 1 : -1, y: 0 }, flash: !chase && Math.floor(t * 4) % 2 === 0 && k > 0.85, glow: this.settings.glow !== 'off' });
      ctx.restore();
    });
    ctx.save();
    ctx.translate(playerX, y);
    ctx.scale(ts, ts);
    drawPlayer(ctx, { angle: chase ? 0 : Math.PI, mouth: (Math.sin(t * 14) + 1) / 2, t, color: this.settings.playerColor, glow: this.settings.glow !== 'off' });
    ctx.restore();
    ctx.restore();
    this.drawPost(t);
  }
}
