// DOM user interface: menus, settings, help, high scores and game over.

import { ACTIONS, DEFAULT_KEYS, UI_THEMES, applyUiTheme, keyLabel, saveSettings } from './settings.js';
import { THEMES, getLevel, LEVEL_COUNT, MAZE_SIZES, MAZE_SIZE_ORDER } from './levels.js';
import { ITEMS } from './items.js';
import { DRAWERS, GHOST_PALETTES, drawPlayer, setGlowScale } from './sprites.js';
import { ENEMY_INFO } from './entities.js';
import { api } from './api.js';
import { esc, fmt } from './util.js';

/** Small S/M/L badge for a score entry's maze size (old entries: large). */
function sizeTag(size) {
  const z = MAZE_SIZES[size] || MAZE_SIZES.large;
  return `<span class="size-tag" title="${esc(z.label)} maze">${esc(z.short)}</span>`;
}

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const DIFF_COLORS = { super_easy: '#7dffb2', easy: '#5ef1ff', normal: '#ffd23f', hard: '#ff9a3b', super_hard: '#ff4f6d', insane: '#c45bff' };
const DIFF_DESC = {
  super_easy: 'Slow enemies, lots of hearts and treats. Perfect for learning.',
  easy: 'A relaxed chase with generous power-ups.',
  normal: 'The classic experience.',
  hard: 'Faster, smarter enemies and fewer hearts.',
  super_hard: 'Short power orbs, extra monsters, little room for error.',
  insane: 'One heart, one life, everything wants you dead.',
};

export class UI {
  constructor(app) {
    this.app = app;
    this.stack = [];
    this.current = 'menu';
    this.scoreTab = null;
    this.buildLogo();
    this.bindMenu();
    this.bindSettings();
    this.bindPauseAndGameOver();
    $$('[data-back]').forEach((b) => b.addEventListener('click', () => this.back()));
    document.addEventListener('click', (e) => {
      if (e.target.closest('.btn, .chip, .tab, .key')) this.app.audio.play('menuSelect');
    });
  }

  // ------------------------------------------------------------ screens

  show(id, push = true) {
    if (push && this.current && this.current !== id) this.stack.push(this.current);
    $$('.screen').forEach((s) => s.classList.toggle('hidden', s.id !== id));
    this.current = id;
    const focus = $(`#${id} .btn.primary, #${id} .btn`);
    if (focus && this.app.input.lastDevice !== 'touch') focus.focus({ preventScroll: true });
    if (id === 'scores') this.loadScores(this.scoreTab || this.app.settings.difficulty || 'all');
    if (id === 'help') this.buildHelp();
    if (id === 'settings') this.refreshSettings();
    if (id === 'pause') this.refreshPauseAudio();
    if (id === 'menu') this.refreshMenu();
  }

  hideAll() {
    $$('.screen').forEach((s) => s.classList.add('hidden'));
    this.current = null;
    this.stack = [];
  }

  back() {
    const prev = this.stack.pop() || 'menu';
    this.show(prev, false);
  }

  toast(msg, ms = 2200) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  buildLogo() {
    const title = this.app.config.title || 'PAXMAX';
    document.title = title;
    $('#logo').innerHTML = [...title].map((c) => `<span>${esc(c)}</span>`).join('');
    const cfg = this.app.config;
    $('#footer').textContent = `v${cfg.version || 'dev'}${cfg.offline ? ' · offline mode (high scores unavailable)' : ''}`;
  }

  // --------------------------------------------------------------- menu

  bindMenu() {
    const cfg = this.app.config;
    const chips = $('#difficulty-chips');
    for (const key of cfg.difficultyOrder) {
      const d = cfg.difficulties[key];
      const b = document.createElement('button');
      b.className = 'chip';
      b.textContent = d.label;
      b.dataset.key = key;
      b.setAttribute('role', 'radio');
      b.style.setProperty('--chip', DIFF_COLORS[key] || '#5ef1ff');
      b.addEventListener('click', () => {
        this.app.settings.difficulty = key;
        saveSettings(this.app.settings);
        this.refreshMenu();
      });
      chips.appendChild(b);
    }
    const sizes = $('#size-chips');
    for (const key of MAZE_SIZE_ORDER) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.textContent = MAZE_SIZES[key].label;
      b.dataset.key = key;
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => {
        this.app.settings.mazeSize = key;
        saveSettings(this.app.settings);
        this.refreshMenu();
      });
      sizes.appendChild(b);
    }
    $('#level-prev').addEventListener('click', () => this.stepLevel(-1));
    $('#level-next').addEventListener('click', () => this.stepLevel(1));
    $('#btn-play').addEventListener('click', () => this.app.startGame(this.app.settings.difficulty, this.startLevel || 1));
    $('#btn-scores').addEventListener('click', () => this.show('scores'));
    $('#btn-help').addEventListener('click', () => this.show('help'));
    $('#btn-settings').addEventListener('click', () => this.show('settings'));
  }

  refreshMenu() {
    const s = this.app.settings;
    const cfg = this.app.config;
    if (!cfg.difficulties[s.difficulty]) s.difficulty = cfg.defaultDifficulty;
    $$('#difficulty-chips .chip').forEach((c) => {
      const on = c.dataset.key === s.difficulty;
      c.classList.toggle('active', on);
      c.setAttribute('aria-checked', on);
    });
    $$('#size-chips .chip').forEach((c) => {
      const on = c.dataset.key === s.mazeSize;
      c.classList.toggle('active', on);
      c.setAttribute('aria-checked', on);
    });
    $('#size-desc').textContent = MAZE_SIZES[s.mazeSize]?.desc || '';
    const d = cfg.difficulties[s.difficulty];
    $('#difficulty-desc').textContent = `${DIFF_DESC[s.difficulty] || ''} ${d.lives} ${d.lives === 1 ? 'life' : 'lives'} · ${d.maxHealth} ♥ · ×${d.scoreMultiplier} points`;
    const reached = Math.max(1, s.levelReached[s.difficulty] || 1);
    this.maxStart = cfg.allowLevelSelect ? Math.min(reached, LEVEL_COUNT) : 1;
    this.startLevel = Math.min(this.startLevel || this.maxStart, this.maxStart);
    $('#level-field').classList.toggle('hidden', this.maxStart <= 1);
    this.stepLevel(0);
  }

  stepLevel(delta) {
    this.startLevel = Math.max(1, Math.min(this.maxStart || 1, (this.startLevel || 1) + delta));
    $('#level-value').textContent = this.startLevel;
    $('#level-name').textContent = getLevel(this.startLevel).name;
  }

  // ------------------------------------------------------------ scores

  async loadScores(diff) {
    this.scoreTab = diff;
    const cfg = this.app.config;
    const tabs = $('#score-tabs');
    tabs.innerHTML = '';
    for (const key of ['all', ...cfg.difficultyOrder]) {
      const b = document.createElement('button');
      b.className = 'tab' + (key === diff ? ' active' : '');
      b.textContent = key === 'all' ? 'All' : cfg.difficulties[key].label;
      b.addEventListener('click', () => this.loadScores(key));
      tabs.appendChild(b);
    }
    const rows = $('#score-rows');
    const status = $('#score-status');
    rows.innerHTML = '';
    status.textContent = 'Loading…';
    try {
      const res = await api.scores(diff);
      if (this.scoreTab !== diff) return;
      if (!res.enabled) {
        status.textContent = 'High scores are disabled on this server.';
        return;
      }
      status.textContent = res.scores.length ? '' : 'No scores yet. Be the first!';
      rows.innerHTML = res.scores
        .map((e, i) => {
          const me = this.lastEntry && e.name === this.lastEntry.name && e.score === this.lastEntry.score && e.difficulty === this.lastEntry.difficulty;
          const medal = ['🥇', '🥈', '🥉'][i] || i + 1;
          return `<tr class="${me ? 'me' : ''}"><td>${medal}</td><td>${esc(e.name)}</td><td class="num">${fmt(e.score)}</td>` +
            `<td class="num">${e.level}${sizeTag(e.size)}</td><td>${esc(cfg.difficulties[e.difficulty]?.label || e.difficulty)}</td>` +
            `<td>${esc(new Date(e.date).toLocaleDateString())}</td></tr>`;
        })
        .join('');
    } catch (err) {
      status.textContent = 'Could not load scores: ' + err.message;
    }
  }

  // -------------------------------------------------------------- help

  buildHelp() {
    const k = this.app.settings.keys;
    const keys = (a) => k[a].filter(Boolean).map(keyLabel).join(' / ');
    $('#help-controls').innerHTML = `Move: <b>${esc(keys('up'))}</b>, <b>${esc(keys('left'))}</b>, <b>${esc(keys('down'))}</b>, <b>${esc(keys('right'))}</b> · ` +
      `Pause: <b>${esc(keys('pause'))}</b> · Mute: <b>${esc(keys('mute'))}</b> · Fullscreen: <b>${esc(keys('fullscreen'))}</b>. ` +
      'Gamepads (d-pad / stick, Start to pause) and touch swipes are supported. Keys can be changed in Settings.';
    const items = $('#help-items');
    if (!items.childElementCount) {
      for (const it of ITEMS) {
        const div = document.createElement('div');
        div.className = 'cat-item';
        const c = this.iconCanvas((ctx) => it.draw(ctx, 0));
        div.appendChild(c);
        const txt = document.createElement('div');
        txt.innerHTML = `<b>${esc(it.name)}<span class="tag">${esc(it.kind)}</span></b><small>${esc(it.desc)}${it.effect ? ` · ${it.points} pts` : ''}</small>`;
        div.appendChild(txt);
        items.appendChild(div);
      }
    }
    const enemies = $('#help-enemies');
    enemies.innerHTML = '';
    const pal = GHOST_PALETTES[this.app.settings.ghostPalette] || GHOST_PALETTES.classic;
    for (const [kind, info] of Object.entries(ENEMY_INFO)) {
      const div = document.createElement('div');
      div.className = 'cat-item';
      div.appendChild(this.iconCanvas((ctx) => DRAWERS[kind](ctx, { t: 0.3, color: pal[kind], dir: { x: 1, y: 0 }, glow: false }), 0.62));
      const txt = document.createElement('div');
      txt.innerHTML = `<b>${esc(info.name)}</b><small>${esc(info.desc)}</small>`;
      div.appendChild(txt);
      enemies.appendChild(div);
    }
  }

  iconCanvas(draw, scale = 0.9) {
    const c = document.createElement('canvas');
    const px = 88;
    c.width = c.height = px;
    const ctx = c.getContext('2d');
    setGlowScale(0);
    ctx.translate(px / 2, px / 2);
    ctx.scale(px * scale, px * scale);
    draw(ctx);
    return c;
  }

  // ----------------------------------------------------------- settings

  bindSettings() {
    const s = this.app.settings;
    $$('#settings .tab').forEach((t) =>
      t.addEventListener('click', () => {
        $$('#settings .tab').forEach((x) => x.classList.toggle('active', x === t));
        $$('#settings .tab-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== t.dataset.tab));
      }),
    );
    const uiSel = $('#set-uiTheme');
    for (const [k, v] of Object.entries(UI_THEMES)) uiSel.add(new Option(v.label, k));
    const mzSel = $('#set-mazeTheme');
    mzSel.add(new Option('Per level (recommended)', 'level'));
    for (const [k, v] of Object.entries(THEMES)) mzSel.add(new Option(v.label, k));
    const sw = $('#player-swatches');
    for (const col of ['#ffd23f', '#ff5fa2', '#5ef1ff', '#7dff6a', '#ff8a2b', '#b48bff', '#ffffff', '#ff3b3b']) {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.title = col;
      b.style.background = col;
      b.addEventListener('click', () => {
        s.playerColor = col;
        this.settingsChanged();
      });
      sw.appendChild(b);
    }
    for (const id of ['musicOn', 'sfxOn', 'screenShake', 'reduceFlashing', 'crt', 'showFps']) {
      $('#set-' + id).addEventListener('change', (e) => {
        s[id] = e.target.checked;
        this.settingsChanged();
      });
    }
    for (const id of ['musicVolume', 'sfxVolume']) {
      $('#set-' + id).addEventListener('input', (e) => {
        s[id] = parseFloat(e.target.value);
        this.settingsChanged();
      });
    }
    for (const id of ['glow', 'particles', 'touchControls', 'uiTheme', 'mazeTheme', 'ghostPalette', 'playerColor']) {
      $('#set-' + id).addEventListener(id === 'playerColor' ? 'input' : 'change', (e) => {
        s[id] = e.target.value;
        this.settingsChanged();
      });
    }
    // Quick volume controls on the pause screen (same settings as the
    // Audio tab).
    for (const [vol, on, testSound] of [['musicVolume', 'musicOn', null], ['sfxVolume', 'sfxOn', 'chomp']]) {
      const slider = $('#pause-' + vol);
      slider.addEventListener('input', () => {
        s[vol] = parseFloat(slider.value);
        s[on] = s[vol] > 0; // dragging up turns the channel back on
        if (this.app.audio.muted) this.app.audio.toggleMute(); // so the change is audible
        this.settingsChanged();
      });
      if (testSound) slider.addEventListener('change', () => this.app.audio.play(testSound));
      $('#pause-' + on).addEventListener('click', () => {
        s[on] = !s[on];
        if (s[on] && s[vol] === 0) s[vol] = 0.5;
        this.settingsChanged();
      });
    }
    $('#keys-reset').addEventListener('click', () => {
      s.keys = JSON.parse(JSON.stringify(DEFAULT_KEYS));
      this.settingsChanged();
    });
  }

  settingsChanged() {
    saveSettings(this.app.settings);
    this.app.applySettings();
    this.refreshSettings();
  }

  refreshPauseAudio() {
    const s = this.app.settings;
    for (const [vol, on, icon, offIcon] of [['musicVolume', 'musicOn', '🎵', '🎵'], ['sfxVolume', 'sfxOn', '🔊', '🔇']]) {
      const enabled = s[on] && s[vol] > 0;
      $('#pause-' + vol).value = s[vol];
      $('#pause-' + vol + '-val').textContent = enabled ? Math.round(s[vol] * 100) + '%' : 'Off';
      const b = $('#pause-' + on);
      b.textContent = enabled ? icon : offIcon;
      b.classList.toggle('off', !enabled);
      b.setAttribute('aria-pressed', String(enabled));
    }
  }

  refreshSettings() {
    this.refreshPauseAudio();
    const s = this.app.settings;
    for (const id of ['musicOn', 'sfxOn', 'screenShake', 'reduceFlashing', 'crt', 'showFps']) $('#set-' + id).checked = !!s[id];
    for (const id of ['musicVolume', 'sfxVolume', 'glow', 'particles', 'touchControls', 'uiTheme', 'mazeTheme', 'ghostPalette', 'playerColor'])
      $('#set-' + id).value = s[id];
    const rows = $('#key-rows');
    rows.innerHTML = '';
    for (const [action, label] of Object.entries(ACTIONS)) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.textContent = label;
      tr.appendChild(td);
      for (let slot = 0; slot < 2; slot++) {
        const cell = document.createElement('td');
        const b = document.createElement('button');
        b.className = 'key';
        b.textContent = keyLabel(s.keys[action][slot]);
        b.addEventListener('click', () => this.rebind(action, slot, b));
        cell.appendChild(b);
        tr.appendChild(cell);
      }
      rows.appendChild(tr);
    }
    this.drawPreview();
  }

  rebind(action, slot, btn) {
    btn.classList.add('listening');
    btn.textContent = 'Press a key…';
    this.app.input.captureNext((code) => {
      const s = this.app.settings;
      if (code === 'Escape' && !(action === 'pause' && slot === 0)) {
        this.refreshSettings();
        return;
      }
      if (code === 'Backspace') code = null;
      if (code) {
        // a key can only do one thing: remove it from other actions
        for (const keys of Object.values(s.keys)) for (let i = 0; i < 2; i++) if (keys[i] === code) keys[i] = null;
      }
      s.keys[action][slot] = code;
      this.settingsChanged();
      this.toast(`${ACTIONS[action]}: ${keyLabel(code)}`);
    });
  }

  drawPreview() {
    const c = $('#theme-preview');
    const ctx = c.getContext('2d');
    const s = this.app.settings;
    const theme = THEMES[s.mazeTheme] || THEMES.neon;
    const g = ctx.createLinearGradient(0, 0, 0, c.height);
    g.addColorStop(0, theme.bgTop);
    g.addColorStop(1, theme.bgBottom);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = theme.wall;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.shadowColor = theme.glow;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(14, 12);
    ctx.lineTo(c.width - 14, 12);
    ctx.moveTo(14, c.height - 12);
    ctx.lineTo(c.width - 14, c.height - 12);
    ctx.stroke();
    ctx.shadowBlur = 0;
    const ts = 44;
    setGlowScale(s.glow === 'off' ? 0 : 20);
    const pal = GHOST_PALETTES[s.ghostPalette] || GHOST_PALETTES.classic;
    const draw = (x, f) => {
      ctx.save();
      ctx.translate(x, c.height / 2);
      ctx.scale(ts, ts);
      f();
      ctx.restore();
    };
    draw(60, () => drawPlayer(ctx, { angle: 0, mouth: 0.7, color: s.playerColor, glow: s.glow !== 'off' }));
    ctx.fillStyle = theme.dot;
    for (let x = 110; x < 170; x += 22) ctx.fillRect(x - 3, c.height / 2 - 3, 6, 6);
    ['ember', 'bloom', 'frost', 'moss'].forEach((k, i) =>
      draw(210 + i * 66, () => DRAWERS[k](ctx, { t: i, color: pal[k], dir: { x: -1, y: 0 }, glow: s.glow !== 'off' })),
    );
  }

  // --------------------------------------------------- pause / game over

  bindPauseAndGameOver() {
    $('#btn-resume').addEventListener('click', () => this.app.resume());
    $('#btn-pause-settings').addEventListener('click', () => this.show('settings'));
    $('#btn-pause-help').addEventListener('click', () => this.show('help'));
    $('#btn-quit').addEventListener('click', () => this.app.quitToMenu());
    $('#btn-again').addEventListener('click', () =>
      this.app.startGame(this.app.settings.difficulty, this.app.game.startLevel, this.app.game.mazeSize),
    );
    $('#btn-over-scores').addEventListener('click', () => {
      this.scoreTab = this.app.settings.difficulty;
      this.show('scores');
    });
    $('#btn-menu').addEventListener('click', () => this.app.quitToMenu());
    $('#name-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.submitScore();
    });
  }

  async showGameOver(summary) {
    this.summary = summary;
    this.submitted = false;
    this.show('gameover', false);
    this.stack = [];
    const cfg = this.app.config;
    const el = $('#final-score');
    // count-up animation
    const start = performance.now();
    const tick = (now) => {
      const k = Math.min(1, (now - start) / 1200);
      el.textContent = fmt(summary.score * (1 - (1 - k) ** 3));
      if (k < 1) requestAnimationFrame(tick);
      else el.textContent = fmt(summary.score);
    };
    requestAnimationFrame(tick);
    const st = summary.stats;
    const mm = Math.floor(st.seconds / 60), ss = String(st.seconds % 60).padStart(2, '0');
    $('#final-stats').innerHTML = [
      ['Level', summary.level], ['Dots', fmt(st.dots)], ['Enemies eaten', st.enemies], ['Treats', st.items], ['Time', `${mm}:${ss}`],
      [`${MAZE_SIZES[summary.size]?.label || 'Large'} maze`, cfg.difficulties[summary.difficulty].label],
    ].map(([k, v]) => `<div class="stat"><b>${esc(v)}</b><small>${esc(k)}</small></div>`).join('');
    $('#submit-status').textContent = '';
    $('#name-form').classList.add('hidden');
    if (!cfg.scores?.enabled || cfg.offline || summary.score <= 0) return;
    try {
      const res = await api.scores(summary.difficulty);
      const list = res.scores || [];
      const max = cfg.scores.maxEntries || 10;
      if (list.length < max || summary.score > list[list.length - 1].score) {
        $('#name-form').classList.remove('hidden');
        const input = $('#name-input');
        input.maxLength = cfg.scores.nameMaxLen || 12;
        input.value = this.app.settings.playerName || '';
        input.focus();
        this.app.audio.play('newHigh');
      }
    } catch {
      /* offline: no table */
    }
  }

  async submitScore() {
    if (this.submitted) return;
    const name = $('#name-input').value.trim();
    if (!name) return;
    this.submitted = true;
    this.app.settings.playerName = name;
    saveSettings(this.app.settings);
    const status = $('#submit-status');
    status.textContent = 'Saving…';
    const s = this.summary;
    try {
      const res = await api.submit({ token: this.app.sessionToken || '', name, score: s.score, level: s.level, difficulty: s.difficulty, size: s.size });
      $('#name-form').classList.add('hidden');
      this.lastEntry = { name, score: s.score, difficulty: s.difficulty };
      status.textContent = res.rank ? `Saved! You are #${res.rank} on ${this.app.config.difficulties[s.difficulty].label}.` : 'Saved, but someone beat you to it!';
      this.app.refreshHighScore();
    } catch (err) {
      this.submitted = false;
      status.textContent = 'Could not save: ' + err.message;
    }
  }
}
