// Audio: everything is synthesised live with the Web Audio API, so the
// game ships without a single sound file. AudioEngine provides the mixer
// and sound effects; Music is a small step sequencer that composes a
// unique, deterministic chiptune song for every level from a short spec.

import { rng } from './util.js';

const midi = (n) => 440 * 2 ** ((n - 69) / 12);

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.musicVolume = 0.6;
    this.sfxVolume = 0.8;
    this.musicOn = true;
    this.sfxOn = true;
    this.muted = false;
    this.music = new Music(this);
  }

  /** Must be called from a user gesture (browser autoplay policy). */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.master = ctx.createGain();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      this.master.connect(comp).connect(ctx.destination);
      this.sfxBus = ctx.createGain();
      this.sfxBus.connect(this.master);
      this.musicBus = ctx.createGain();
      this.musicFilter = ctx.createBiquadFilter();
      this.musicFilter.type = 'lowpass';
      this.musicFilter.frequency.value = 20000;
      this.musicFilter.Q.value = 0.7;
      this.musicBus.connect(this.musicFilter).connect(this.master);
      // echo send used by the music lead and some effects
      this.echo = ctx.createDelay(1);
      this.echo.delayTime.value = 0.28;
      const fb = ctx.createGain();
      fb.gain.value = 0.32;
      const echoOut = ctx.createGain();
      echoOut.gain.value = 0.35;
      this.echo.connect(fb).connect(this.echo);
      this.echo.connect(echoOut).connect(this.musicBus);
      // white noise for percussion and effects
      const len = ctx.sampleRate;
      this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.applyVolumes();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 1, t, 0.02);
    this.sfxBus.gain.setTargetAtTime(this.sfxOn ? this.sfxVolume * 0.9 : 0, t, 0.02);
    this.musicBus.gain.setTargetAtTime(this.musicOn ? this.musicVolume * 0.55 : 0, t, 0.05);
  }

  configure({ musicVolume, sfxVolume, musicOn, sfxOn }) {
    Object.assign(this, { musicVolume, sfxVolume, musicOn, sfxOn });
    this.applyVolumes();
  }

  toggleMute() {
    this.muted = !this.muted;
    this.applyVolumes();
    return this.muted;
  }

  /** Muffles the music (used while enemies are frightened or paused). */
  duck(on) {
    if (!this.ctx) return;
    this.musicFilter.frequency.setTargetAtTime(on ? 900 : 20000, this.ctx.currentTime, 0.15);
  }

  // ---------------------------------------------------------- primitives

  tone({ freq, to = null, dur = 0.1, type = 'square', vol = 0.2, when = 0, attack = 0.005, bus = null, curve = 'exp' }) {
    const ctx = this.ctx;
    const t = this.now + when;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) {
      if (curve === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + dur);
      else o.frequency.linearRampToValueAtTime(to, t + dur);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(bus || this.sfxBus);
    o.start(t);
    o.stop(t + dur + 0.02);
    return o;
  }

  noise({ dur = 0.2, vol = 0.2, when = 0, freq = 2000, q = 1, type = 'bandpass', to = null, bus = null }) {
    const ctx = this.ctx;
    const t = this.now + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (to) f.frequency.exponentialRampToValueAtTime(to, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(bus || this.sfxBus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  notes(list, { type = 'square', vol = 0.15, step = 0.08, dur = 0.12 } = {}) {
    list.forEach((n, i) => n != null && this.tone({ freq: midi(n), dur, type, vol, when: i * step }));
  }

  // ---------------------------------------------------------- effects

  play(name, arg) {
    if (!this.ready || !this.sfxOn || this.muted) return;
    const fx = SFX[name];
    if (fx) fx(this, arg);
  }
}

let chompFlip = false;
const SFX = {
  chomp(a) {
    chompFlip = !chompFlip;
    a.tone({ freq: chompFlip ? 520 : 390, to: chompFlip ? 260 : 620, dur: 0.075, type: 'triangle', vol: 0.16 });
  },
  power(a) {
    a.notes([60, 64, 67, 72, 76, 79, 84], { type: 'square', vol: 0.09, step: 0.04, dur: 0.1 });
    a.tone({ freq: 80, to: 40, dur: 0.4, type: 'sine', vol: 0.35 });
  },
  eatGhost(a, combo = 1) {
    const base = 300 + combo * 120;
    a.tone({ freq: base * 2, to: base / 2, dur: 0.12, type: 'square', vol: 0.12 });
    a.tone({ freq: base, to: base * 4, dur: 0.25, type: 'sawtooth', vol: 0.1, when: 0.1 });
  },
  item(a) {
    a.notes([76, 79, 84, 88, 91], { type: 'sine', vol: 0.18, step: 0.05, dur: 0.25 });
    a.notes([88, 91, 96], { type: 'triangle', vol: 0.06, step: 0.05, dur: 0.3 });
  },
  powerup(a) {
    a.notes([67, 71, 74, 79, 83, 86, 91], { type: 'square', vol: 0.08, step: 0.035, dur: 0.12 });
    a.tone({ freq: 400, to: 1600, dur: 0.35, type: 'sine', vol: 0.1 });
  },
  extraLife(a) {
    a.notes([72, 76, 79, 84, null, 79, 84, 88], { type: 'square', vol: 0.12, step: 0.09, dur: 0.16 });
  },
  heal(a) {
    a.notes([72, 79, 84, 91], { type: 'sine', vol: 0.18, step: 0.07, dur: 0.3 });
  },
  hit(a) {
    a.noise({ dur: 0.3, vol: 0.5, freq: 900, to: 120, type: 'lowpass' });
    a.tone({ freq: 180, to: 50, dur: 0.3, type: 'square', vol: 0.25 });
  },
  shieldBreak(a) {
    a.noise({ dur: 0.4, vol: 0.35, freq: 6000, to: 1500, type: 'highpass' });
    a.notes([96, 91, 86], { type: 'triangle', vol: 0.1, step: 0.04, dur: 0.15 });
  },
  death(a) {
    for (let i = 0; i < 10; i++) a.tone({ freq: 800 - i * 60, to: 600 - i * 55, dur: 0.12, type: 'square', vol: 0.12, when: i * 0.1 });
    a.noise({ dur: 0.5, vol: 0.4, freq: 400, to: 60, type: 'lowpass', when: 1.0 });
  },
  freeze(a) {
    for (let i = 0; i < 8; i++) a.tone({ freq: 2000 + Math.random() * 2500, dur: 0.3, type: 'sine', vol: 0.05, when: i * 0.04 });
    a.noise({ dur: 0.6, vol: 0.2, freq: 8000, type: 'highpass' });
  },
  bomb(a) {
    a.noise({ dur: 1.0, vol: 0.8, freq: 1200, to: 40, type: 'lowpass' });
    a.tone({ freq: 120, to: 30, dur: 0.8, type: 'sine', vol: 0.6 });
  },
  slow(a) {
    a.tone({ freq: 600, to: 150, dur: 0.6, type: 'sawtooth', vol: 0.08, curve: 'lin' });
  },
  web(a) {
    a.noise({ dur: 0.18, vol: 0.25, freq: 300, q: 4 });
  },
  teleport(a) {
    a.tone({ freq: 200, to: 1800, dur: 0.3, type: 'sine', vol: 0.08 });
    a.noise({ dur: 0.3, vol: 0.12, freq: 3000, q: 6, to: 800 });
  },
  levelStart(a) {
    a.notes([67, 72, 76, 79, 84], { type: 'square', vol: 0.1, step: 0.11, dur: 0.18 });
  },
  levelComplete(a) {
    a.notes([72, 76, 79, 84, 79, 84, 88, 91, 96], { type: 'square', vol: 0.11, step: 0.09, dur: 0.2 });
    a.notes([48, null, 55, null, 60, null, 67, null, 72], { type: 'triangle', vol: 0.18, step: 0.09, dur: 0.3 });
  },
  gameOver(a) {
    a.notes([67, 66, 65, 64, null, 60, null, 55], { type: 'square', vol: 0.12, step: 0.18, dur: 0.3 });
    a.notes([43, 42, 41, 40, null, 36], { type: 'triangle', vol: 0.2, step: 0.18, dur: 0.4 });
  },
  menuMove(a) {
    a.tone({ freq: 880, dur: 0.04, type: 'square', vol: 0.05 });
  },
  menuSelect(a) {
    a.tone({ freq: 660, to: 1320, dur: 0.1, type: 'square', vol: 0.07 });
  },
  newHigh(a) {
    a.notes([72, 76, 79, 84, 88, 91, 96, 100], { type: 'square', vol: 0.1, step: 0.06, dur: 0.2 });
  },
};

// --------------------------------------------------------------------- music

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
};

const DRUMS = {
  four: { k: 'x...x...x...x...', s: '....x.......x...', h: '..x...x...x...x.' },
  rock: { k: 'x.....x.x.......', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.' },
  break: { k: 'x.....x...x.....', s: '....x..x.x..x..x', h: 'xxxxxxxxxxxxxxxx' },
  shuffle: { k: 'x.....x.x.....x.', s: '....x.......x...', h: 'x..x..x.x..x..x.' },
  half: { k: 'x.........x.....', s: '........x.......', h: 'x.x.x.x.x.x.x.x.' },
  waltz: { k: 'x.......x.......', s: '....x.x.....x.x.', h: '..x...x...x...x.' },
  march: { k: 'x...x...x...x...', s: '..x.x.x...x.x.xx', h: '................' },
};

const RHYTHMS = [
  // onsets with lengths (in 16th steps) for one bar
  [[0, 2], [2, 2], [4, 4], [8, 2], [10, 2], [12, 4]],
  [[0, 3], [3, 3], [6, 2], [8, 4], [12, 2], [14, 2]],
  [[0, 4], [4, 2], [6, 2], [8, 6], [14, 2]],
  [[0, 2], [2, 1], [3, 3], [6, 2], [8, 2], [10, 2], [12, 4]],
  [[0, 6], [6, 2], [8, 8]],
  [[2, 2], [4, 2], [6, 2], [8, 3], [11, 3], [14, 2]],
];

/** Composes an 8-bar loop from a song spec. Deterministic per seed. */
export function compose(spec) {
  const r = rng(spec.seed || 1);
  const scale = SCALES[spec.scale] || SCALES.major;
  const note = (deg, oct = 0) => spec.root + scale[((deg % 7) + 7) % 7] + 12 * (Math.floor(deg / 7) + oct);
  const prog = spec.prog;
  const bars = 8;
  const steps = bars * 16;
  const tracks = { lead: [], bass: [], arp: [], pad: [], kick: [], snare: [], hat: [] };

  // melody: motif A (2 bars), A', B, A''
  const makePhrase = (startDeg, barOffset) => {
    const out = [];
    let deg = startDeg;
    for (let b = 0; b < 2; b++) {
      const chord = prog[(barOffset + b) % prog.length];
      const rhythm = RHYTHMS[r.int(RHYTHMS.length)];
      for (const [on, len] of rhythm) {
        if (on % 4 === 0) {
          const tones = [chord, chord + 2, chord + 4];
          deg = tones.reduce((best, tn) => {
            const cand = tn + 7 * Math.round((deg - tn) / 7);
            return Math.abs(cand - deg) < Math.abs(best - deg) ? cand : best;
          }, chord);
        } else {
          deg += r.pick([-2, -1, -1, 1, 1, 2, 0]);
        }
        deg = Math.max(-2, Math.min(11, deg));
        out.push({ step: b * 16 + on, len, deg });
      }
    }
    return out;
  };
  const A = makePhrase(4, 0);
  const B = makePhrase(2, 4);
  const A2 = A.map((n, i) => (i >= A.length - 3 ? { ...n, deg: n.deg + r.pick([-1, 1, 2]) } : n));
  const A3 = A.map((n, i) => (i === A.length - 1 ? { ...n, deg: prog[0] + 7, len: Math.max(n.len, 4) } : n));
  [A, A2, B, A3].forEach((phrase, pi) => {
    for (const n of phrase) tracks.lead.push({ step: pi * 32 + n.step, len: n.len, note: note(n.deg, 1) });
  });

  for (let bar = 0; bar < bars; bar++) {
    const c = prog[bar % prog.length];
    const base = bar * 16;
    const root = note(c, -1);
    // bass
    for (let s = 0; s < 16; s++) {
      let n = null, len = 2;
      switch (spec.bass) {
        case 'octave': if (s % 2 === 0) n = root + (s % 4 === 2 ? 12 : 0); break;
        case 'pulse': if (s % 2 === 0) n = root; break;
        case 'driving': n = root + (s % 8 === 6 ? 7 : 0); len = 1; break;
        case 'bounce': if (s === 0 || s === 6 || s === 8 || s === 14) n = s === 6 || s === 14 ? note(c + 4, -1) : root; break;
        case 'walking': if (s % 4 === 0) { n = note(c + [0, 2, 4, 5][s / 4], -1); len = 4; } break;
      }
      if (n != null) tracks.bass.push({ step: base + s, len, note: n });
    }
    // arpeggio
    if (spec.arp) {
      const tones = [note(c, 1), note(c + 2, 1), note(c + 4, 1), note(c + 7, 1)];
      for (let s = 0; s < 16; s++) tracks.arp.push({ step: base + s, len: 1, note: tones[[0, 1, 2, 3, 2, 1][s % 6]] });
    }
    if (spec.pad) tracks.pad.push({ step: base, len: 16, notes: [note(c), note(c + 2), note(c + 4)] });
    const dr = DRUMS[spec.drums] || DRUMS.four;
    for (let s = 0; s < 16; s++) {
      if (dr.k[s] === 'x') tracks.kick.push({ step: base + s });
      if (dr.s[s] === 'x') tracks.snare.push({ step: base + s });
      if (dr.h[s] === 'x') tracks.hat.push({ step: base + s, open: s % 8 === 6 });
    }
  }
  // fill at the end of the loop
  tracks.snare.push({ step: steps - 2 }, { step: steps - 1 });

  const byStep = Array.from({ length: steps }, () => []);
  for (const [name, evs] of Object.entries(tracks)) for (const e of evs) byStep[e.step].push({ ...e, track: name });
  return { steps, byStep, bpm: spec.bpm, lead: spec.lead || 'square' };
}

export class Music {
  constructor(engine) {
    this.engine = engine;
    this.song = null;
    this.timer = null;
    this.step = 0;
    this.nextTime = 0;
    this.specKey = null;
    this.rate = 1;
  }

  play(spec) {
    const a = this.engine;
    if (!a.ctx) return;
    const key = JSON.stringify(spec);
    if (this.timer && key === this.specKey) return;
    this.stop();
    this.specKey = key;
    this.song = compose(spec);
    this.step = 0;
    this.nextTime = a.now + 0.1;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    this.specKey = null;
  }

  /** Temporarily speeds up (e.g. when few dots are left). */
  setRate(r) {
    this.rate = r;
  }

  schedule() {
    const a = this.engine;
    if (!a.ctx || a.ctx.state !== 'running') return;
    const stepDur = 60 / (this.song.bpm * this.rate) / 4;
    // if the tab was hidden we fell behind: skip ahead instead of bursting
    if (this.nextTime < a.now - 0.2) this.nextTime = a.now + 0.05;
    while (this.nextTime < a.now + 0.15) {
      for (const ev of this.song.byStep[this.step]) this.voice(ev, this.nextTime, stepDur);
      this.step = (this.step + 1) % this.song.steps;
      this.nextTime += stepDur;
    }
  }

  voice(ev, t, sd) {
    const a = this.engine;
    const ctx = a.ctx;
    const bus = a.musicBus;
    const env = (g, peak, attack, len, release = 0.05) => {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + attack);
      g.gain.setValueAtTime(peak, t + Math.max(attack, len - release));
      g.gain.exponentialRampToValueAtTime(0.0001, t + len + release);
    };
    const osc = (type, freq, dest, detune = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.detune.value = detune;
      o.connect(dest);
      return o;
    };
    switch (ev.track) {
      case 'lead': {
        const g = ctx.createGain();
        const len = ev.len * sd * 0.9;
        env(g, this.song.lead === 'sawtooth' ? 0.05 : this.song.lead === 'sine' ? 0.11 : 0.07, 0.01, len, 0.06);
        g.connect(bus);
        g.connect(a.echo);
        const o = osc(this.song.lead, midi(ev.note), g);
        if (ev.len >= 3) {
          const lfo = ctx.createOscillator();
          const lg = ctx.createGain();
          lfo.frequency.value = 5.5;
          lg.gain.setValueAtTime(0, t);
          lg.gain.linearRampToValueAtTime(midi(ev.note) * 0.012, t + len);
          lfo.connect(lg).connect(o.frequency);
          lfo.start(t);
          lfo.stop(t + len + 0.1);
        }
        o.start(t);
        o.stop(t + len + 0.1);
        break;
      }
      case 'bass': {
        const g = ctx.createGain();
        const len = ev.len * sd * 0.85;
        env(g, 0.16, 0.005, len, 0.03);
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.setValueAtTime(1400, t);
        f.frequency.exponentialRampToValueAtTime(300, t + len);
        f.connect(g).connect(bus);
        const o = osc('sawtooth', midi(ev.note), f);
        const o2 = osc('triangle', midi(ev.note), g);
        o.start(t); o2.start(t);
        o.stop(t + len + 0.05); o2.stop(t + len + 0.05);
        break;
      }
      case 'arp': {
        const g = ctx.createGain();
        env(g, 0.028, 0.003, sd * 0.5, 0.04);
        g.connect(bus);
        const o = osc('square', midi(ev.note), g);
        o.start(t);
        o.stop(t + sd);
        break;
      }
      case 'pad': {
        const g = ctx.createGain();
        const len = ev.len * sd;
        env(g, 0.035, len * 0.3, len, 0.3);
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 1100;
        f.connect(g).connect(bus);
        for (const n of ev.notes) {
          for (const d of [-8, 8]) {
            const o = osc('sawtooth', midi(n), f, d);
            o.start(t);
            o.stop(t + len + 0.4);
          }
        }
        break;
      }
      case 'kick': {
        const g = ctx.createGain();
        env(g, 0.5, 0.002, 0.18, 0.08);
        g.connect(bus);
        const o = osc('sine', 150, g);
        o.frequency.setValueAtTime(150, t);
        o.frequency.exponentialRampToValueAtTime(40, t + 0.18);
        o.start(t);
        o.stop(t + 0.3);
        break;
      }
      case 'snare':
      case 'hat': {
        const src = ctx.createBufferSource();
        src.buffer = a.noiseBuf;
        const f = ctx.createBiquadFilter();
        const g = ctx.createGain();
        const snare = ev.track === 'snare';
        f.type = snare ? 'bandpass' : 'highpass';
        f.frequency.value = snare ? 1800 : 7000;
        const len = snare ? 0.14 : ev.open ? 0.12 : 0.04;
        g.gain.setValueAtTime(snare ? 0.22 : 0.06, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + len);
        src.connect(f).connect(g).connect(bus);
        src.start(t, Math.random() * 0.5);
        src.stop(t + len + 0.02);
        if (snare) {
          const tg = ctx.createGain();
          env(tg, 0.12, 0.002, 0.06, 0.04);
          tg.connect(bus);
          const o = osc('triangle', 190, tg);
          o.start(t);
          o.stop(t + 0.15);
        }
        break;
      }
    }
  }
}
