// Input: rebindable keyboard, gamepads and touch (swipe + on-screen pad).
// The game reads `input.dir` (the most recently pressed direction that is
// still held, or the last swipe) and subscribes to one-shot actions.

import { DIRS } from './util.js';

export class Input {
  constructor(settings) {
    this.settings = settings;
    this.held = []; // stack of held direction names, latest last
    this.queued = null; // last direction requested (survives key release)
    this.listeners = {};
    this.capture = null; // callback while rebinding a key
    this.enabled = true;
    this.padPrev = {};
    this.lastDevice = 'keyboard';
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => (this.held = []));
  }

  on(action, fn) {
    (this.listeners[action] ||= []).push(fn);
  }

  emit(action, arg) {
    for (const fn of this.listeners[action] || []) fn(arg);
  }

  actionFor(code) {
    for (const [action, keys] of Object.entries(this.settings.keys)) if (keys.includes(code)) return action;
    return null;
  }

  onKey(e, down) {
    if (this.capture && down) {
      e.preventDefault();
      const cb = this.capture;
      this.capture = null;
      cb(e.code);
      return;
    }
    // let form fields (name entry, settings) work normally
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const action = this.actionFor(e.code);
    if (!action) return;
    if (['up', 'down', 'left', 'right'].includes(action)) {
      e.preventDefault();
      this.lastDevice = 'keyboard';
      this.held = this.held.filter((a) => a !== action);
      if (down) {
        this.held.push(action);
        this.queued = action;
        this.emit('direction', action);
      }
    } else if (down && !e.repeat) {
      e.preventDefault();
      this.emit(action);
    }
  }

  /** Current desired direction object or null. */
  get dir() {
    const name = this.held.length ? this.held[this.held.length - 1] : this.queued;
    return name ? DIRS[name] : null;
  }

  clear() {
    this.held = [];
    this.queued = null;
  }

  /** Polls gamepads; call once per frame. */
  pollGamepads() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const b = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      let dir = null;
      if (b(12) || ay < -0.5) dir = 'up';
      else if (b(13) || ay > 0.5) dir = 'down';
      else if (b(14) || ax < -0.5) dir = 'left';
      else if (b(15) || ax > 0.5) dir = 'right';
      // prefer the dominant stick axis
      if (!b(12) && !b(13) && !b(14) && !b(15) && Math.abs(ax) > 0.5 && Math.abs(ay) > 0.5)
        dir = Math.abs(ax) > Math.abs(ay) ? (ax < 0 ? 'left' : 'right') : ay < 0 ? 'up' : 'down';
      const prev = this.padPrev[p.index] || {};
      if (dir && dir !== prev.dir) {
        this.queued = dir;
        this.lastDevice = 'gamepad';
        this.emit('direction', dir);
      }
      const start = b(9), a = b(0), back = b(8);
      if (start && !prev.start) this.emit('pause');
      if (a && !prev.a) this.emit('confirm');
      if (back && !prev.back) this.emit('mute');
      this.padPrev[p.index] = { dir, start, a, back };
    }
  }

  /** Swipe gestures on an element. */
  attachTouch(el) {
    let sx = 0, sy = 0, active = false;
    el.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      sx = t.clientX;
      sy = t.clientY;
      active = true;
      this.lastDevice = 'touch';
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (!active) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.hypot(dx, dy) < 24) return;
      const dir = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
      this.queued = dir;
      this.emit('direction', dir);
      sx = t.clientX;
      sy = t.clientY;
      e.preventDefault();
    }, { passive: false });
    el.addEventListener('touchend', () => (active = false));
  }

  /** On-screen d-pad buttons with data-dir attributes. */
  attachPad(root) {
    root.querySelectorAll('[data-dir]').forEach((btn) => {
      const press = (e) => {
        e.preventDefault();
        this.queued = btn.dataset.dir;
        this.lastDevice = 'touch';
        this.emit('direction', btn.dataset.dir);
        btn.classList.add('pressed');
      };
      btn.addEventListener('pointerdown', press);
      btn.addEventListener('pointerup', () => btn.classList.remove('pressed'));
      btn.addEventListener('pointerleave', () => btn.classList.remove('pressed'));
    });
    root.querySelectorAll('[data-action]').forEach((btn) =>
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.emit(btn.dataset.action);
      }),
    );
  }

  /** Waits for the next key press (for rebinding). */
  captureNext(cb) {
    this.capture = cb;
  }
}
