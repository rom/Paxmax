// Thin wrappers around the server's JSON API.

import { N_ } from './i18n.js';

async function req(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error */
  }
  if (!res.ok) throw new Error((body && body.error) || `HTTP ${res.status}`);
  return body;
}

export const api = {
  config: () => req('/api/config'),
  scores: (difficulty = 'all') => req('/api/scores?difficulty=' + encodeURIComponent(difficulty)),
  newSession: () => req('/api/session', { method: 'POST' }).then((b) => b.token),
  submit: (entry) =>
    req('/api/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry) }),
};

/** Fallback configuration if the server cannot be reached. */
export const OFFLINE_CONFIG = {
  title: 'PAXMAX',
  defaultDifficulty: 'normal',
  defaultMazeSize: 'large',
  allowLevelSelect: true,
  music: true,
  sound: true,
  extraLifeEvery: 20000,
  difficultyOrder: ['super_easy', 'easy', 'normal', 'hard', 'super_hard', 'insane'],
  difficulties: {
    super_easy: { label: N_('Super Easy'), lives: 5, maxHealth: 5, playerSpeed: 1, enemySpeed: 0.55, frightenedSeconds: 12, scoreMultiplier: 0.5, itemFrequency: 1.7, extraMonsters: -2, aggression: 0.25, invulnSeconds: 3 },
    easy: { label: N_('Easy'), lives: 4, maxHealth: 4, playerSpeed: 1, enemySpeed: 0.7, frightenedSeconds: 9, scoreMultiplier: 0.75, itemFrequency: 1.35, extraMonsters: -1, aggression: 0.45, invulnSeconds: 2.5 },
    normal: { label: N_('Normal'), lives: 3, maxHealth: 3, playerSpeed: 1, enemySpeed: 0.85, frightenedSeconds: 7, scoreMultiplier: 1, itemFrequency: 1, extraMonsters: 0, aggression: 0.7, invulnSeconds: 2 },
    hard: { label: N_('Hard'), lives: 3, maxHealth: 2, playerSpeed: 1, enemySpeed: 0.95, frightenedSeconds: 5, scoreMultiplier: 1.5, itemFrequency: 0.8, extraMonsters: 1, aggression: 0.85, invulnSeconds: 1.5 },
    super_hard: { label: N_('Super Hard'), lives: 2, maxHealth: 2, playerSpeed: 1, enemySpeed: 1.04, frightenedSeconds: 3.5, scoreMultiplier: 2, itemFrequency: 0.65, extraMonsters: 2, aggression: 0.95, invulnSeconds: 1.2 },
    insane: { label: N_('Insane'), lives: 1, maxHealth: 1, playerSpeed: 1, enemySpeed: 1.15, frightenedSeconds: 2, scoreMultiplier: 3, itemFrequency: 0.5, extraMonsters: 3, aggression: 1, invulnSeconds: 1 },
  },
  scores: { enabled: false, maxEntries: 10, nameMaxLen: 12 },
  offline: true,
};
