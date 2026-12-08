// Particle effects and floating score text, in maze tile coordinates.

import { rand, TAU } from './util.js';

export class Particles {
  constructor() {
    this.list = [];
    this.texts = [];
    this.quality = 1;
  }

  setQuality(q) {
    this.quality = q === 'high' ? 1 : q === 'low' ? 0.35 : 0;
  }

  clear() {
    this.list.length = 0;
    this.texts.length = 0;
  }

  burst(x, y, color, n = 12, { speed = 4, life = 0.6, size = 0.12, gravity = 0, shape = 'dot', spread = TAU, angle = 0 } = {}) {
    const count = Math.round(n * this.quality);
    for (let i = 0; i < count; i++) {
      const a = angle + (rand() - 0.5) * spread;
      const v = speed * (0.4 + rand() * 0.8);
      this.list.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life * (0.6 + rand() * 0.6), age: 0,
        size: size * (0.6 + rand() * 0.8), color: Array.isArray(color) ? color[i % color.length] : color,
        gravity, shape, rot: rand() * TAU, vr: (rand() - 0.5) * 10,
      });
    }
    if (this.list.length > 1500) this.list.splice(0, this.list.length - 1500);
  }

  ring(x, y, color, { radius = 3, life = 0.5, width = 0.15 } = {}) {
    if (!this.quality) return;
    this.list.push({ x, y, ring: true, radius, life, age: 0, color, width });
  }

  text(x, y, str, color = '#fff', { size = 0.8, life = 1.1, rise = 1.6 } = {}) {
    this.texts.push({ x, y, str, color, size, life, age: 0, rise });
  }

  update(dt) {
    for (const p of this.list) {
      p.age += dt;
      if (p.ring) continue;
      p.vy += p.gravity * dt;
      p.vx *= 1 - 1.5 * dt;
      p.vy *= 1 - 1.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    this.list = this.list.filter((p) => p.age < p.life);
    for (const t of this.texts) t.age += dt;
    this.texts = this.texts.filter((t) => t.age < t.life);
  }

  /** Draws with ctx already scaled so one unit is one tile. */
  draw(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.list) {
      const k = 1 - p.age / p.life;
      if (p.ring) {
        ctx.globalAlpha = k;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.width * k;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * (1 - k * k) + 0.2, 0, TAU);
        ctx.stroke();
        continue;
      }
      ctx.globalAlpha = Math.min(1, k * 1.5);
      ctx.fillStyle = p.color;
      const s = p.size * (0.4 + k * 0.6);
      if (p.shape === 'star') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const r = i % 2 ? s * 0.4 : s;
          ctx.lineTo(Math.cos((i * Math.PI) / 4) * r, Math.sin((i * Math.PI) / 4) * r);
        }
        ctx.fill();
        ctx.restore();
      } else if (p.shape === 'square') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-s, -s * 0.5, s * 2, s);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, s, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** Text is drawn in pixel space (ts = tile size) for crisp glyphs. */
  drawTexts(ctx, font, ts) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.texts) {
      const k = t.age / t.life;
      const pop = k < 0.15 ? 0.6 + (k / 0.15) * 0.5 : 1.1 - Math.min(0.1, (k - 0.15) * 0.3);
      ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      ctx.font = `800 ${Math.round(t.size * pop * ts)}px ${font}`;
      const y = (t.y - t.rise * Math.sqrt(k)) * ts;
      ctx.lineWidth = Math.max(2, 0.14 * ts);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.strokeText(t.str, t.x * ts, y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.str, t.x * ts, y);
    }
    ctx.restore();
  }
}
