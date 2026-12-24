// Level definitions: maze parameters, visual theme, enemy roster and
// background music for each of the 12 hand-tuned levels. Beyond level 12
// the game continues with endless procedurally varied levels.

import { rng } from './util.js';
import { N_ } from './i18n.js';

// Visual themes. wallStyle selects the maze renderer (see render.js),
// ambient selects the animated background effect.
export const THEMES = {
  neon: {
    label: N_('Neon Garden'), bgTop: '#070b24', bgBottom: '#160a34', wall: '#2f7bff', wallHi: '#9cc4ff',
    glow: '#3d8bff', dot: '#ffe9b0', power: '#ffd23f', door: '#ff7ad9', ambient: 'stars', wallStyle: 'neon', accent: '#5ef1ff',
  },
  candy: {
    label: N_('Candy Caverns'), bgTop: '#2a0a26', bgBottom: '#4a1240', wall: '#ff5fa2', wallHi: '#ffffff',
    glow: '#ff7ab8', dot: '#fff2fa', power: '#7cf7ff', door: '#ffe066', ambient: 'sprinkles', wallStyle: 'candy', accent: '#ffb3d9',
  },
  frost: {
    label: N_('Frozen Labyrinth'), bgTop: '#061826', bgBottom: '#0c3550', wall: '#8fe3ff', wallHi: '#ffffff',
    glow: '#6fd6ff', dot: '#e8fbff', power: '#b5f5ff', door: '#c7a0ff', ambient: 'snow', wallStyle: 'ice', accent: '#bff3ff',
  },
  lava: {
    label: N_('Lava Depths'), bgTop: '#1a0503', bgBottom: '#3d0d05', wall: '#ff5a1f', wallHi: '#ffd08a',
    glow: '#ff3d00', dot: '#ffd9a8', power: '#ffef5c', door: '#ffb000', ambient: 'embers', wallStyle: 'solid', accent: '#ff9b4a',
  },
  swamp: {
    label: N_('Toxic Swamp'), bgTop: '#06140a', bgBottom: '#12301a', wall: '#5dff6a', wallHi: '#d2ffb0',
    glow: '#38ff6a', dot: '#e6ffd0', power: '#d4ff3a', door: '#ff5fd2', ambient: 'spores', wallStyle: 'glow', accent: '#9dff6b',
  },
  cyber: {
    label: N_('Cyber Grid'), bgTop: '#020812', bgBottom: '#04121f', wall: '#00f0ff', wallHi: '#ffffff',
    glow: '#00e1ff', dot: '#c9ffff', power: '#ff2bd6', door: '#ff2bd6', ambient: 'grid', wallStyle: 'glow', accent: '#00f0ff',
  },
  haunted: {
    label: N_('Haunted Manor'), bgTop: '#0b0712', bgBottom: '#1d1028', wall: '#9b6bff', wallHi: '#e0d0ff',
    glow: '#7f4dff', dot: '#f3e8ff', power: '#7dffb2', door: '#ff8f3a', ambient: 'mist', wallStyle: 'neon', accent: '#c6a8ff',
  },
  ocean: {
    label: N_('Deep Ocean'), bgTop: '#010c1f', bgBottom: '#03284a', wall: '#1fd1c1', wallHi: '#c2fff8',
    glow: '#16b8ff', dot: '#d8fbff', power: '#ffd36b', door: '#ff7a9c', ambient: 'bubbles', wallStyle: 'solid', accent: '#4ff3e1',
  },
  desert: {
    label: N_('Desert Ruins'), bgTop: '#2a1606', bgBottom: '#4a2c0e', wall: '#e8b35a', wallHi: '#fff1c9',
    glow: '#ffb84d', dot: '#fff4da', power: '#5ef1ff', door: '#5ef1ff', ambient: 'sand', wallStyle: 'solid', accent: '#ffd28a',
  },
  starlight: {
    label: N_('Starlight Void'), bgTop: '#000004', bgBottom: '#0a0420', wall: '#ffffff', wallHi: '#ffffff',
    glow: '#a98bff', dot: '#fff6c2', power: '#ff6bd6', door: '#6bffd8', ambient: 'warp', wallStyle: 'glow', accent: '#d9c8ff',
  },
  clockwork: {
    label: N_('Clockwork Castle'), bgTop: '#120c06', bgBottom: '#2b1d0e', wall: '#c9a227', wallHi: '#fff0b3',
    glow: '#ffcc33', dot: '#fff6d6', power: '#ff5a5a', door: '#7ad7ff', ambient: 'gears', wallStyle: 'neon', accent: '#ffd966',
  },
  rainbow: {
    label: N_('Rainbow Finale'), bgTop: '#08021a', bgBottom: '#1a0638', wall: '#ff3df0', wallHi: '#ffffff',
    glow: '#ff3df0', dot: '#ffffff', power: '#ffffff', door: '#ffffff', ambient: 'aurora', wallStyle: 'rainbow', accent: '#ff9df7',
  },
};

// Music descriptions consumed by music.js. Scales are named in music.js.
const SONGS = [
  { bpm: 128, root: 57, scale: 'major', prog: [0, 5, 3, 4], lead: 'square', bass: 'octave', drums: 'four', arp: true, pad: true, seed: 11 },
  { bpm: 140, root: 60, scale: 'major', prog: [0, 3, 4, 3], lead: 'triangle', bass: 'bounce', drums: 'shuffle', arp: true, pad: false, seed: 23 },
  { bpm: 104, root: 62, scale: 'lydian', prog: [0, 4, 5, 3], lead: 'sine', bass: 'pulse', drums: 'half', arp: true, pad: true, seed: 37 },
  { bpm: 150, root: 52, scale: 'phrygian', prog: [0, 1, 0, 6], lead: 'sawtooth', bass: 'driving', drums: 'rock', arp: false, pad: true, seed: 41 },
  { bpm: 112, root: 55, scale: 'dorian', prog: [0, 3, 0, 4], lead: 'square', bass: 'walking', drums: 'break', arp: false, pad: true, seed: 53 },
  { bpm: 136, root: 53, scale: 'minor', prog: [0, 5, 2, 6], lead: 'sawtooth', bass: 'driving', drums: 'four', arp: true, pad: true, seed: 67 },
  { bpm: 96, root: 50, scale: 'harmonic', prog: [0, 3, 4, 0], lead: 'triangle', bass: 'pulse', drums: 'waltz', arp: true, pad: true, seed: 71 },
  { bpm: 100, root: 58, scale: 'dorian', prog: [0, 6, 5, 6], lead: 'sine', bass: 'walking', drums: 'half', arp: true, pad: true, seed: 83 },
  { bpm: 118, root: 56, scale: 'harmonic', prog: [0, 1, 4, 0], lead: 'square', bass: 'octave', drums: 'break', arp: false, pad: true, seed: 97 },
  { bpm: 124, root: 61, scale: 'lydian', prog: [0, 1, 4, 5], lead: 'sine', bass: 'pulse', drums: 'four', arp: true, pad: true, seed: 101 },
  { bpm: 144, root: 54, scale: 'minor', prog: [0, 6, 5, 4], lead: 'square', bass: 'bounce', drums: 'march', arp: true, pad: false, seed: 113 },
  { bpm: 160, root: 60, scale: 'major', prog: [0, 4, 5, 3], lead: 'sawtooth', bass: 'driving', drums: 'rock', arp: true, pad: true, seed: 127 },
];

export const TITLE_SONG = { bpm: 116, root: 57, scale: 'minor', prog: [0, 5, 2, 6], lead: 'square', bass: 'octave', drums: 'four', arp: true, pad: true, seed: 5 };

// Enemy rosters: four classic ghosts plus monsters introduced over time.
const LEVELS = [
  { theme: 'neon', seed: 1001, cw: 6, ch: 14, loops: 0.55, crossings: 2, tunnels: 1, roster: ['ember', 'bloom', 'frost'], speed: 1.0,
    intro: N_('Eat every dot. Grab the glowing orbs to turn the tables!') },
  { theme: 'candy', seed: 2002, cw: 7, ch: 15, loops: 0.45, crossings: 2, tunnels: 1, roster: ['ember', 'bloom', 'frost', 'moss'], speed: 1.02,
    intro: N_('Sweet treats give powers. Watch for heart candy!') },
  { theme: 'frost', seed: 3003, cw: 7, ch: 15, loops: 0.4, crossings: 3, tunnels: 2, roster: ['ember', 'bloom', 'frost', 'moss', 'spider'], speed: 1.04,
    intro: N_('A spider spins sticky webs. Avoid them!') },
  { theme: 'lava', seed: 4004, cw: 7, ch: 16, loops: 0.35, crossings: 2, tunnels: 1, roster: ['ember', 'bloom', 'frost', 'moss', 'bat'], speed: 1.06,
    intro: N_('Bats fly straight through walls.') },
  { theme: 'swamp', seed: 5005, cw: 8, ch: 15, loops: 0.35, crossings: 2, tunnels: 2, roster: ['ember', 'bloom', 'frost', 'moss', 'slime', 'spider'], speed: 1.08,
    intro: N_('Slimes leave a gooey trail that slows you down.') },
  { theme: 'cyber', seed: 6006, cw: 8, ch: 16, loops: 0.3, crossings: 3, tunnels: 1, roster: ['ember', 'bloom', 'frost', 'moss', 'golem'], speed: 1.1,
    intro: N_('Golems shrug off power orbs: they only get stunned.') },
  { theme: 'haunted', seed: 7007, cw: 7, ch: 16, loops: 0.3, crossings: 2, tunnels: 2, roster: ['ember', 'bloom', 'frost', 'moss', 'wraith', 'bat'], speed: 1.12,
    intro: N_('Wraiths vanish and reappear wherever they please.') },
  { theme: 'ocean', seed: 8008, cw: 8, ch: 15, loops: 0.28, crossings: 2, tunnels: 1, roster: ['ember', 'bloom', 'frost', 'moss', 'slime', 'spider', 'bat'], speed: 1.14,
    intro: N_('The deep is crowded. Keep moving!') },
  { theme: 'desert', seed: 9009, cw: 8, ch: 16, loops: 0.25, crossings: 3, tunnels: 2, roster: ['ember', 'bloom', 'frost', 'moss', 'golem', 'wraith'], speed: 1.16,
    intro: N_('Ancient guardians stalk the ruins.') },
  { theme: 'starlight', seed: 10010, cw: 8, ch: 16, loops: 0.22, crossings: 2, tunnels: 1, roster: ['ember', 'bloom', 'frost', 'moss', 'spider', 'bat', 'slime', 'wraith'], speed: 1.18,
    intro: N_('Lost among the stars. Every monster wants a bite.') },
  { theme: 'clockwork', seed: 11011, cw: 8, ch: 16, loops: 0.2, crossings: 2, tunnels: 2, roster: ['ember', 'bloom', 'frost', 'moss', 'golem', 'spider', 'wraith', 'bat'], speed: 1.2,
    intro: N_('Tick tock. The castle never sleeps.') },
  { theme: 'rainbow', seed: 12012, cw: 8, ch: 16, loops: 0.2, crossings: 3, tunnels: 2, roster: ['ember', 'bloom', 'frost', 'moss', 'spider', 'bat', 'slime', 'golem', 'wraith'], speed: 1.22,
    intro: N_('The grand finale. Show them what you have got!') },
];

export const LEVEL_COUNT = LEVELS.length;
const MONSTERS = ['spider', 'bat', 'slime', 'golem', 'wraith'];
const GHOSTS = ['ember', 'bloom', 'frost', 'moss'];

/**
 * Maze size presets. 'large' is the size every level was designed for;
 * the smaller presets shrink the cell grid (fewer corridors and dots) and
 * cap the number of enemies so a small maze does not get crowded.
 * maxEnemies grows by half of a difficulty's extra monsters. timePar is
 * the level time (seconds) below which the clear bonus pays out.
 */
export const MAZE_SIZES = {
  small: {
    label: N_('Small'), mazeLabel: N_('Small maze'), short: 'S', desc: N_('Compact maze, quick levels, fewer enemies.'),
    cw: () => 4, ch: (ch) => ch - 6, maxEnemies: 4, maxTunnels: 1, maxCrossings: 1, loops: 0.1, timePar: 60,
  },
  medium: {
    label: N_('Medium'), mazeLabel: N_('Medium maze'), short: 'M', desc: N_('A little smaller than the classic size.'),
    cw: (cw) => Math.max(5, cw - 2), ch: (ch) => ch - 4, maxEnemies: 6, maxTunnels: 2, maxCrossings: 2, loops: 0.05, timePar: 100,
  },
  large: {
    label: N_('Large'), mazeLabel: N_('Large maze'), short: 'L', desc: N_('The full-size maze every level was designed for.'),
    cw: (cw) => cw, ch: (ch) => ch, maxEnemies: Infinity, maxTunnels: Infinity, maxCrossings: Infinity, loops: 0, timePar: 150,
  },
};
export const MAZE_SIZE_ORDER = ['small', 'medium', 'large'];

/** Shrinks a level definition to a maze size and trims its roster. */
function applySize(def, sizeKey, extraMonsters) {
  const size = MAZE_SIZES[sizeKey] || MAZE_SIZES.large;
  def.size = MAZE_SIZES[sizeKey] ? sizeKey : 'large';
  def.timePar = size.timePar;
  def.cw = size.cw(def.cw);
  def.ch = size.ch(def.ch);
  def.tunnels = Math.min(def.tunnels, size.maxTunnels);
  def.crossings = Math.min(def.crossings, size.maxCrossings);
  def.loops = Math.min(0.8, def.loops + size.loops); // smaller mazes: a bit more open
  const cap = size.maxEnemies + Math.max(0, Math.ceil(extraMonsters / 2));
  if (def.roster.length > cap) {
    // Keep at least two ghosts and the newest monsters (listed first).
    const ghosts = def.roster.filter((e) => GHOSTS.includes(e));
    const mons = def.roster.filter((e) => !GHOSTS.includes(e));
    while (ghosts.length + mons.length > cap) {
      if (ghosts.length > Math.max(2, mons.length) || !mons.length) ghosts.pop();
      else mons.pop();
    }
    def.roster = [...ghosts, ...mons];
  }
}

/**
 * Returns the full definition of level n (1-based), adjusted for the
 * difficulty's extra (or fewer) monsters and for the maze size.
 */
export function getLevel(n, difficulty, sizeKey = 'large') {
  let def;
  if (n <= LEVELS.length) {
    def = { ...LEVELS[n - 1], number: n, song: SONGS[n - 1] };
  } else {
    // Endless mode: remix themes, songs and parameters deterministically.
    const r = rng(n * 7919);
    const base = LEVELS[(n - 1) % LEVELS.length];
    const roster = [...GHOSTS, ...r.shuffle(MONSTERS.slice()).slice(0, 3 + Math.min(2, Math.floor((n - 12) / 3)))];
    const song = { ...SONGS[r.int(SONGS.length)], seed: n * 13, bpm: 120 + r.int(50) };
    def = {
      ...base, number: n, seed: n * 1013, song, roster,
      cw: 7 + r.int(2), ch: 15 + r.int(2), loops: 0.15 + r() * 0.3, crossings: 2 + r.int(2),
      speed: Math.min(1.4, 1.22 + (n - 12) * 0.02), intro: N_('Endless mode. How far can you go?'),
    };
  }
  def.themeKey = def.theme;
  def.themeData = THEMES[def.theme];
  def.name = def.themeData.label;
  let roster = def.roster.slice();
  const extra = difficulty ? difficulty.extraMonsters : 0;
  if (extra > 0) {
    const r = rng(def.seed + 99);
    for (let i = 0; i < extra; i++) roster.push(r.pick(MONSTERS));
  } else if (extra < 0) {
    // remove monsters first, then ghosts, but keep at least two enemies
    for (let i = 0; i < -extra && roster.length > 2; i++) {
      const mi = roster.findLastIndex((e) => MONSTERS.includes(e));
      roster.splice(mi >= 0 ? mi : roster.length - 1, 1);
    }
  }
  def.roster = roster;
  applySize(def, sizeKey, extra);
  return def;
}
