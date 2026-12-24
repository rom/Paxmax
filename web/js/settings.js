// Player settings, persisted in localStorage.

import { N_, t } from './i18n.js';

const KEY = 'paxmax.settings.v1';

export const ACTIONS = {
  up: N_('Move up'),
  down: N_('Move down'),
  left: N_('Move left'),
  right: N_('Move right'),
  pause: N_('Pause / menu'),
  mute: N_('Mute sound'),
  fullscreen: N_('Fullscreen'),
};

export const DEFAULT_KEYS = {
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  pause: ['Escape', 'KeyP'],
  mute: ['KeyM', null],
  fullscreen: ['KeyF', null],
};

// UI colour themes (CSS custom properties on <html>).
export const UI_THEMES = {
  neon: { label: N_('Neon Night'), vars: { '--bg': '#05040f', '--panel': 'rgba(18,14,44,0.82)', '--fg': '#eef0ff', '--muted': '#9aa0d0', '--accent': '#5ef1ff', '--accent2': '#ff4fd8', '--good': '#5dff9b', '--warn': '#ffd23f' } },
  synthwave: { label: N_('Synthwave'), vars: { '--bg': '#12021f', '--panel': 'rgba(40,6,58,0.84)', '--fg': '#ffe9ff', '--muted': '#c79ad8', '--accent': '#ff6ad5', '--accent2': '#ffb86b', '--good': '#7dffd0', '--warn': '#fff36b' } },
  retro: { label: N_('Arcade Retro'), vars: { '--bg': '#000000', '--panel': 'rgba(0,0,0,0.88)', '--fg': '#ffffff', '--muted': '#a0a0a0', '--accent': '#ffd800', '--accent2': '#ff2020', '--good': '#20ff40', '--warn': '#ffb000' } },
  ocean: { label: N_('Ocean Breeze'), vars: { '--bg': '#021420', '--panel': 'rgba(4,36,56,0.84)', '--fg': '#e6fbff', '--muted': '#88b8c8', '--accent': '#3df5d0', '--accent2': '#5aa8ff', '--good': '#7dff9b', '--warn': '#ffd36b' } },
  candy: { label: N_('Candy Pop'), vars: { '--bg': '#2a0a2a', '--panel': 'rgba(70,16,64,0.84)', '--fg': '#fff0fb', '--muted': '#e0a8d0', '--accent': '#ff8ad8', '--accent2': '#8ae8ff', '--good': '#a8ff8a', '--warn': '#ffe066' } },
  contrast: { label: N_('High Contrast'), vars: { '--bg': '#000000', '--panel': 'rgba(0,0,0,0.95)', '--fg': '#ffffff', '--muted': '#ffffff', '--accent': '#ffff00', '--accent2': '#00ffff', '--good': '#00ff00', '--warn': '#ffff00' } },
};

export const DEFAULTS = {
  keys: DEFAULT_KEYS,
  musicVolume: 0.6,
  sfxVolume: 0.8,
  musicOn: true,
  sfxOn: true,
  uiTheme: 'neon',
  mazeTheme: 'level', // 'level' or a key of THEMES in levels.js
  playerColor: '#ffd23f',
  ghostPalette: 'classic',
  glow: 'high', // high | low | off
  particles: 'high', // high | low | off
  screenShake: true,
  reduceFlashing: false,
  crt: false,
  showFps: false,
  touchControls: 'auto', // auto | on | off
  difficulty: null,
  mazeSize: null, // small | medium | large; null = server default
  playerName: '',
  levelReached: {}, // per difficulty
  seenHelp: false,
  lang: '', // en | sv | '' = as the browser
};

function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

export function loadSettings(serverDefaults = {}) {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    saved = {};
  }
  const s = { ...clone(DEFAULTS), ...saved };
  s.keys = { ...clone(DEFAULT_KEYS), ...(saved.keys || {}) };
  if (!('musicOn' in saved) && serverDefaults.music === false) s.musicOn = false;
  if (!('sfxOn' in saved) && serverDefaults.sound === false) s.sfxOn = false;
  if (!['small', 'medium', 'large'].includes(s.mazeSize)) s.mazeSize = serverDefaults.defaultMazeSize || 'large';
  return s;
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode: settings just won't persist */
  }
}

export function applyUiTheme(name) {
  const theme = UI_THEMES[name] || UI_THEMES.neon;
  const root = document.documentElement;
  for (const [k, v] of Object.entries(theme.vars)) root.style.setProperty(k, v);
}

/** Human-friendly key label for a KeyboardEvent.code. */
export function keyLabel(code) {
  if (!code) return '—';
  const map = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: t('Space'), Escape: 'Esc', Enter: 'Enter', Backspace: '⌫', Tab: 'Tab' };
  if (map[code]) return map[code];
  return code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');
}
