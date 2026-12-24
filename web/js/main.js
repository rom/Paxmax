// Entry point: loads the server configuration, wires the subsystems
// together and runs the main loop.

import { api, OFFLINE_CONFIG } from './api.js';
import { loadSettings, saveSettings, applyUiTheme } from './settings.js';
import { AudioEngine } from './audio.js';
import { Input } from './input.js';
import { Particles } from './particles.js';
import { Renderer } from './render.js';
import { Game } from './game.js';
import { UI } from './ui.js';
import { TITLE_SONG } from './levels.js';
import { t, pickLang, setLang } from './i18n.js';
import { mountFlags, showFlags } from './flags.js';

class App {
  async init() {
    setLang(pickLang(loadSettings().lang)); // before the page is filled in
    try {
      this.config = await api.config();
    } catch {
      this.config = OFFLINE_CONFIG;
    }
    this.settings = loadSettings(this.config);
    if (!this.config.difficulties[this.settings.difficulty]) this.settings.difficulty = this.config.defaultDifficulty;
    mountFlags((code) => {
      this.settings.lang = code;
      saveSettings(this.settings);
    });
    this.audio = new AudioEngine();
    this.input = new Input(this.settings);
    this.particles = new Particles();
    this.canvas = document.getElementById('game');
    this.renderer = new Renderer(this.canvas, this.settings);
    this.game = new Game({
      config: this.config,
      audio: this.audio,
      particles: this.particles,
      settings: this.settings,
      events: {
        onLevel: (def) => this.onLevel(def),
        onGameOver: (summary) => setTimeout(() => this.onGameOver(summary), 1400),
      },
    });
    this.game.input = this.input;
    this.mode = 'menu';
    this.ui = new UI(this);
    this.applySettings();
    this.bindInput();
    this.ui.show('menu', false);
    this.refreshHighScore();

    // Browsers only allow audio after a user gesture.
    const unlock = () => {
      this.audio.unlock();
      if (this.mode === 'menu') this.audio.music.play(TITLE_SONG);
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });

    window.addEventListener('resize', () => this.updateInsets());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'playing') this.pause();
    });

    // ?debug exposes the app for automated tests and tinkering.
    if (new URLSearchParams(location.search).has('debug')) window.paxmax = this;

    this.last = performance.now();
    this.t = 0;
    requestAnimationFrame((now) => this.frame(now));
  }

  applySettings() {
    const s = this.settings;
    applyUiTheme(s.uiTheme);
    this.audio.configure({ musicVolume: s.musicVolume, sfxVolume: s.sfxVolume, musicOn: s.musicOn, sfxOn: s.sfxOn });
    this.particles.setQuality(s.particles);
    this.renderer.layerKey = null;
    this.updateTouchpad();
  }

  updateTouchpad() {
    const touch = matchMedia('(pointer: coarse)').matches;
    const on = this.settings.touchControls === 'on' || (this.settings.touchControls === 'auto' && touch);
    this.touchOn = on;
    showFlags(this.mode !== 'playing');
    document.getElementById('touchpad').classList.toggle('hidden', !(on && this.mode === 'playing'));
    this.updateInsets();
  }

  /**
   * Tells the renderer which edges of the screen to keep the maze away
   * from: the device's safe areas (notches, home indicator) and, when the
   * on-screen controls are enabled, the space they occupy. In portrait
   * the controls sit below the maze; in landscape they sit beside it.
   */
  updateInsets() {
    const cs = getComputedStyle(document.documentElement);
    const env = (n) => parseFloat(cs.getPropertyValue(n)) || 0;
    const ins = { top: env('--sat'), right: env('--sar'), bottom: env('--sab'), left: env('--sal') };
    this.renderer.safe = { ...ins };
    const pad = document.getElementById('touchpad');
    if (this.touchOn) {
      const W = window.innerWidth, H = window.innerHeight;
      const wasHidden = pad.classList.contains('hidden');
      pad.classList.remove('hidden'); // measure even while hidden (menus)
      const d = pad.querySelector('.dpad').getBoundingClientRect();
      const b = pad.querySelector('.pause-btn').getBoundingClientRect();
      pad.classList.toggle('hidden', wasHidden);
      if (W < H * 1.15) {
        ins.bottom = Math.max(ins.bottom, H - Math.min(d.top, b.top) + 6);
      } else {
        const side = Math.max(d.right, W - b.left) + 8;
        ins.left = Math.max(ins.left, side);
        ins.right = Math.max(ins.right, side);
      }
    }
    this.renderer.insets = ins;
  }

  bindInput() {
    const inp = this.input;
    inp.attachTouch(this.canvas);
    inp.attachPad(document.getElementById('touchpad'));
    inp.on('pause', () => {
      if (this.mode === 'playing') this.pause();
      else if (this.mode === 'paused' && this.ui.current === 'pause') this.resume();
      else if (this.mode === 'menu' && this.ui.current !== 'menu') this.ui.back();
    });
    inp.on('mute', () => this.ui.toast(this.audio.toggleMute() ? '🔇 ' + t('Muted') : '🔊 ' + t('Sound on')));
    inp.on('fullscreen', () => this.toggleFullscreen());
    inp.on('confirm', () => {
      if (this.mode === 'menu' && this.ui.current === 'menu') document.getElementById('btn-play').click();
      else if (this.mode === 'paused') this.resume();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Enter' && this.mode === 'menu' && this.ui.current === 'menu' && document.activeElement === document.body) {
        document.getElementById('btn-play').click();
      }
    });
  }

  /** Lowest point (CSS px) of the visible menu screen's content. */
  menuContentBottom() {
    const scr = document.querySelector('#ui > .screen:not(.hidden)');
    if (!scr) return 0;
    if (scr.scrollHeight > scr.clientHeight + 2) return window.innerHeight; // scrolling: no free space
    let bottom = 0;
    for (const el of scr.children) bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
    return bottom;
  }

  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  async refreshHighScore() {
    if (!this.config.scores?.enabled || this.config.offline) return;
    try {
      const res = await api.scores(this.settings.difficulty);
      this.renderer.highScore = res.scores?.[0]?.score || 0;
    } catch {
      /* ignore */
    }
  }

  async startGame(difficulty, level = 1, mazeSize = this.settings.mazeSize) {
    this.audio.unlock();
    this.audio.music.stop();
    this.settings.difficulty = difficulty;
    saveSettings(this.settings);
    this.sessionToken = null;
    if (!this.config.offline) api.newSession().then((t) => (this.sessionToken = t)).catch(() => {});
    this.refreshHighScore();
    this.input.clear();
    this.game.start(difficulty, level, mazeSize);
    this.mode = 'playing';
    this.ui.hideAll();
    this.updateTouchpad();
    this.audio.play('levelStart');
  }

  onLevel(def) {
    const s = this.settings;
    const d = this.game.difficultyKey;
    s.levelReached[d] = Math.max(s.levelReached[d] || 1, def.number);
    saveSettings(s);
  }

  onGameOver(summary) {
    if (this.mode !== 'playing') return;
    this.mode = 'gameover';
    this.game.overShown = true;
    this.updateTouchpad();
    this.ui.showGameOver(summary);
  }

  pause() {
    if (this.mode !== 'playing' || this.game.state === 'gameover') return;
    this.mode = 'paused';
    this.game.paused = true;
    this.audio.duck(true);
    this.updateTouchpad();
    this.ui.stack = [];
    this.ui.show('pause', false);
  }

  resume() {
    if (this.mode !== 'paused') return;
    this.mode = 'playing';
    this.game.paused = false;
    this.audio.duck(this.game.frightTime > 0 || this.game.fx.star > 0);
    this.ui.hideAll();
    this.input.clear();
    this.updateTouchpad();
  }

  quitToMenu() {
    this.mode = 'menu';
    this.game.state = 'idle';
    this.game.paused = false;
    this.audio.duck(false);
    this.audio.music.play(TITLE_SONG);
    this.updateTouchpad();
    this.ui.stack = [];
    this.ui.show('menu', false);
    this.refreshHighScore();
  }

  frame(now) {
    let dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;
    this.input.pollGamepads();
    if (this.mode === 'menu') {
      if (!(this.clearAt > this.t)) {
        this.clearAt = this.t + 0.25;
        this.renderer.titleClear = this.menuContentBottom();
      }
      this.renderer.drawTitle(this.t, dt);
    } else {
      // fixed-ish sub-steps keep collisions reliable on slow frames
      const steps = Math.ceil(dt / (1 / 60));
      for (let i = 0; i < steps; i++) this.game.update(dt / steps);
      this.renderer.draw(this.game, this.t, dt);
    }
    requestAnimationFrame((n) => this.frame(n));
  }
}

new App().init().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend', '<p class="noscript">' + t('Failed to start: {error}', { error: String(err.message).replace(/</g, '&lt;') }) + '</p>');
});
