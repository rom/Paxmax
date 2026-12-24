// DOM user interface: menus, settings, help, high scores and game over.

import { ACTIONS, DEFAULT_KEYS, UI_THEMES, applyUiTheme, keyLabel, saveSettings } from './settings.js';
import { THEMES, getLevel, LEVEL_COUNT, MAZE_SIZES, MAZE_SIZE_ORDER } from './levels.js';
import { ITEMS } from './items.js';
import { DRAWERS, GHOST_PALETTES, drawPlayer, setGlowScale } from './sprites.js';
import { ENEMY_INFO } from './entities.js';
import { api } from './api.js';
import { esc, fmt } from './util.js';
import { N_, t, lang, liveText, locale, onLang } from './i18n.js';

/** Small S/M/L badge for a score entry's maze size (old entries: large). */
function sizeTag(size) {
  const z = MAZE_SIZES[size] || MAZE_SIZES.large;
  return `<span class="size-tag" title="${esc(t(z.mazeLabel))}">${esc(z.short)}</span>`;
}

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const DIFF_COLORS = { super_easy: '#7dffb2', easy: '#5ef1ff', normal: '#ffd23f', hard: '#ff9a3b', super_hard: '#ff4f6d', insane: '#c45bff' };
const DIFF_DESC = {
  super_easy: N_('Slow enemies, lots of hearts and treats. Perfect for learning.'),
  easy: N_('A relaxed chase with generous power-ups.'),
  normal: N_('The classic experience.'),
  hard: N_('Faster, smarter enemies and fewer hearts.'),
  super_hard: N_('Short power orbs, extra monsters, little room for error.'),
  insane: N_('One heart, one life, everything wants you dead.'),
};

const KINDS = { fruit: N_('fruit'), candy: N_('candy'), cookie: N_('cookie') };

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
    onLang(() => {
      this.refreshFooter();
      if (this.summary) this.refreshStats();
      if (this.current) this.refresh(this.current);
    });
  }

  // ------------------------------------------------------------ screens

  show(id, push = true) {
    if (push && this.current && this.current !== id) this.stack.push(this.current);
    $$('.screen').forEach((s) => s.classList.toggle('hidden', s.id !== id));
    this.current = id;
    const focus = $(`#${id} .btn.primary, #${id} .btn`);
    if (focus && this.app.input.lastDevice !== 'touch') focus.focus({ preventScroll: true });
    this.refresh(id);
  }

  /** Fills in what the screen shows, in the current language. */
  refresh(id) {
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
    this.refreshFooter();
  }

  refreshFooter() {
    const cfg = this.app.config;
    $('#footer').textContent = `v${cfg.version || 'dev'}${cfg.offline ? ' · ' + t('offline mode (high scores unavailable)') : ''}`;
  }

  // --------------------------------------------------------------- menu

  bindMenu() {
    const cfg = this.app.config;
    const chips = $('#difficulty-chips');
    for (const key of cfg.difficultyOrder) {
      const b = document.createElement('button');
      b.className = 'chip';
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
      c.textContent = t(cfg.difficulties[c.dataset.key].label);
      c.classList.toggle('active', on);
      c.setAttribute('aria-checked', on);
    });
    $$('#size-chips .chip').forEach((c) => {
      const on = c.dataset.key === s.mazeSize;
      c.textContent = t(MAZE_SIZES[c.dataset.key].label);
      c.classList.toggle('active', on);
      c.setAttribute('aria-checked', on);
    });
    $('#size-desc').textContent = t(MAZE_SIZES[s.mazeSize]?.desc || '');
    const d = cfg.difficulties[s.difficulty];
    $('#difficulty-desc').textContent = [
      t(DIFF_DESC[s.difficulty] || ''),
      d.lives === 1 ? t('1 life') : t('{n} lives', { n: d.lives }),
      `· ${d.maxHealth} ♥ ·`,
      t('×{n} points', { n: d.scoreMultiplier.toLocaleString(locale()) }),
    ].join(' ');
    const reached = Math.max(1, s.levelReached[s.difficulty] || 1);
    this.maxStart = cfg.allowLevelSelect ? Math.min(reached, LEVEL_COUNT) : 1;
    this.startLevel = Math.min(this.startLevel || this.maxStart, this.maxStart);
    $('#level-field').classList.toggle('hidden', this.maxStart <= 1);
    this.stepLevel(0);
  }

  stepLevel(delta) {
    this.startLevel = Math.max(1, Math.min(this.maxStart || 1, (this.startLevel || 1) + delta));
    $('#level-value').textContent = this.startLevel;
    $('#level-name').textContent = t(getLevel(this.startLevel).name);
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
      b.textContent = key === 'all' ? t('All') : t(cfg.difficulties[key].label);
      b.addEventListener('click', () => this.loadScores(key));
      tabs.appendChild(b);
    }
    const rows = $('#score-rows');
    const status = $('#score-status');
    rows.innerHTML = '';
    status.textContent = t('Loading…');
    try {
      const res = await api.scores(diff);
      if (this.scoreTab !== diff) return;
      if (!res.enabled) {
        status.textContent = t('High scores are disabled on this server.');
        return;
      }
      status.textContent = res.scores.length ? '' : t('No scores yet. Be the first!');
      rows.innerHTML = res.scores
        .map((e, i) => {
          const me = this.lastEntry && e.name === this.lastEntry.name && e.score === this.lastEntry.score && e.difficulty === this.lastEntry.difficulty;
          const medal = ['🥇', '🥈', '🥉'][i] || i + 1;
          return `<tr class="${me ? 'me' : ''}"><td>${medal}</td><td>${esc(e.name)}</td><td class="num">${fmt(e.score)}</td>` +
            `<td class="num">${e.level}${sizeTag(e.size)}</td><td>${esc(t(cfg.difficulties[e.difficulty]?.label || e.difficulty))}</td>` +
            `<td>${esc(new Date(e.date).toLocaleDateString(locale()))}</td></tr>`;
        })
        .join('');
    } catch (err) {
      status.textContent = t('Could not load scores: {error}', { error: t(err.message) });
    }
  }

  // -------------------------------------------------------------- help

  buildHelp() {
    const k = this.app.settings.keys;
    const keys = (a) => k[a].filter(Boolean).map(keyLabel).join(' / ');
    const b = (a) => `<b>${esc(keys(a))}</b>`;
    $('#help-controls').innerHTML = [
      `${t('Move')}: ${b('up')}, ${b('left')}, ${b('down')}, ${b('right')}`, `${t('Pause')}: ${b('pause')}`,
      `${t('Mute')}: ${b('mute')}`, `${t('Fullscreen')}: ${b('fullscreen')}`,
    ].join(' · ') + '. ' + t('Gamepads (d-pad / stick, Start to pause) and touch swipes are supported. Keys can be changed in Settings.');
    const items = $('#help-items');
    if (items.lang !== lang()) {
      items.lang = lang();
      items.innerHTML = '';
      for (const it of ITEMS) {
        const div = document.createElement('div');
        div.className = 'cat-item';
        const c = this.iconCanvas((ctx) => it.draw(ctx, 0));
        div.appendChild(c);
        const txt = document.createElement('div');
        txt.innerHTML = `<b>${esc(t(it.name))}<span class="tag">${esc(t(KINDS[it.kind]))}</span></b><small>${esc(t(it.desc))}${it.effect ? ' · ' + t('{n} pts', { n: it.points }) : ''}</small>`;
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
      txt.innerHTML = `<b>${esc(t(info.name))}</b><small>${esc(t(info.desc))}</small>`;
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
    for (const k of Object.keys(UI_THEMES)) uiSel.add(new Option('', k));
    const mzSel = $('#set-mazeTheme');
    for (const k of ['level', ...Object.keys(THEMES)]) mzSel.add(new Option('', k));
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
      $('#pause-' + vol + '-val').textContent = enabled ? Math.round(s[vol] * 100) + '%' : t('Off');
      const b = $('#pause-' + on);
      b.textContent = enabled ? icon : offIcon;
      b.classList.toggle('off', !enabled);
      b.setAttribute('aria-pressed', String(enabled));
    }
  }

  refreshSettings() {
    this.refreshPauseAudio();
    const s = this.app.settings;
    for (const o of $('#set-uiTheme').options) o.text = t(UI_THEMES[o.value].label);
    for (const o of $('#set-mazeTheme').options) o.text = o.value === 'level' ? t('Per level (recommended)') : t(THEMES[o.value].label);
    for (const id of ['musicOn', 'sfxOn', 'screenShake', 'reduceFlashing', 'crt', 'showFps']) $('#set-' + id).checked = !!s[id];
    for (const id of ['musicVolume', 'sfxVolume', 'glow', 'particles', 'touchControls', 'uiTheme', 'mazeTheme', 'ghostPalette', 'playerColor'])
      $('#set-' + id).value = s[id];
    const rows = $('#key-rows');
    rows.innerHTML = '';
    for (const [action, label] of Object.entries(ACTIONS)) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.textContent = t(label);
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
    btn.textContent = t('Press a key…');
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
      this.toast(`${t(ACTIONS[action])}: ${keyLabel(code)}`);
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
    this.refreshStats();
    liveText($('#submit-status'), null);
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

  refreshStats() {
    const { summary } = this;
    const st = summary.stats;
    const mm = Math.floor(st.seconds / 60), ss = String(st.seconds % 60).padStart(2, '0');
    $('#final-stats').innerHTML = [
      [t('Level'), summary.level], [t('Dots'), fmt(st.dots)], [t('Enemies eaten'), st.enemies], [t('Treats'), st.items], [t('Time'), `${mm}:${ss}`],
      [t((MAZE_SIZES[summary.size] || MAZE_SIZES.large).mazeLabel), t(this.app.config.difficulties[summary.difficulty].label)],
    ].map(([k, v]) => `<div class="stat"><b>${esc(v)}</b><small>${esc(k)}</small></div>`).join('');
  }

  async submitScore() {
    if (this.submitted) return;
    const name = $('#name-input').value.trim();
    if (!name) return;
    this.submitted = true;
    this.app.settings.playerName = name;
    saveSettings(this.app.settings);
    const status = $('#submit-status');
    liveText(status, () => t('Saving…'));
    const s = this.summary;
    try {
      const res = await api.submit({ token: this.app.sessionToken || '', name, score: s.score, level: s.level, difficulty: s.difficulty, size: s.size });
      $('#name-form').classList.add('hidden');
      this.lastEntry = { name, score: s.score, difficulty: s.difficulty };
      const { label } = this.app.config.difficulties[s.difficulty];
      liveText(status, () => (res.rank ? t('Saved! You are #{rank} on {difficulty}.', { rank: res.rank, difficulty: t(label) }) : t('Saved, but someone beat you to it!')));
      this.app.refreshHighScore();
    } catch (err) {
      this.submitted = false;
      liveText(status, () => t('Could not save: {error}', { error: t(err.message) }));
    }
  }
}
