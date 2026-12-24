// Small shared helpers: seeded randomness, math, easing and colours.

import { locale } from './i18n.js';

/** Deterministic PRNG (mulberry32). Returns a function producing [0,1). */
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.int = (n) => Math.floor(f() * n);
  f.range = (lo, hi) => lo + f() * (hi - lo);
  f.pick = (arr) => arr[Math.floor(f() * arr.length)];
  f.chance = (p) => f() < p;
  f.shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(f() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };
  return f;
}

/** Non-deterministic generator with the same API. */
export const rand = rng((Math.random() * 2 ** 32) >>> 0);

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const dist2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;
export const TAU = Math.PI * 2;

export const ease = {
  outCubic: (t) => 1 - (1 - t) ** 3,
  inCubic: (t) => t * t * t,
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: (t) => {
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
  },
  outElastic: (t) =>
    t === 0 || t === 1 ? t : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1,
};

/** Directions on the grid. */
export const DIRS = {
  up: { x: 0, y: -1, angle: -Math.PI / 2, name: 'up' },
  down: { x: 0, y: 1, angle: Math.PI / 2, name: 'down' },
  left: { x: -1, y: 0, angle: Math.PI, name: 'left' },
  right: { x: 1, y: 0, angle: 0, name: 'right' },
};
export const DIR_LIST = [DIRS.up, DIRS.left, DIRS.down, DIRS.right];
export const opposite = (d) =>
  d === DIRS.up ? DIRS.down : d === DIRS.down ? DIRS.up : d === DIRS.left ? DIRS.right : d === DIRS.right ? DIRS.left : null;

// ---- colours -------------------------------------------------------------

export function hexToRgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgba(hex, a = 1) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

/** Lighten (amt > 0) or darken (amt < 0) a hex colour, amt in [-1, 1]. */
export function shade(hex, amt) {
  const { r, g, b } = hexToRgb(hex);
  const f = (c) => Math.round(clamp(amt >= 0 ? c + (255 - c) * amt : c * (1 + amt), 0, 255));
  return '#' + [f(r), f(g), f(b)].map((c) => c.toString(16).padStart(2, '0')).join('');
}

export function hsl(h, s, l, a = 1) {
  return `hsla(${h},${s}%,${l}%,${a})`;
}

/** Format a score with thousands separators. */
export const fmt = (n) => Math.floor(n).toLocaleString(locale());

/** Escape text for safe insertion into HTML. */
export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
