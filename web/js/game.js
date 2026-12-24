// The game simulation: level flow, scoring, power-ups, hazards and
// collisions. Rendering lives in render.js; this module only updates state
// and reports events through callbacks and the audio engine.

import { Maze, DOT } from './maze.js';
import { getLevel } from './levels.js';
import { Player, Enemy } from './entities.js';
import { pickItem, levelFruit, FORTUNES, ITEM_BY_ID } from './items.js';
import { rand, dist2, clamp } from './util.js';
import { t } from './i18n.js';

const PLAYER_BASE_SPEED = 6.6; // tiles per second
const ENEMY_BASE_SPEED = 6.3;
const MODE_PHASES = [7, 20, 7, 20, 5, 20, 5, Infinity]; // scatter, chase, ...

export const EFFECT_INFO = {
  speed: { label: 'Speed', color: '#ffe135', icon: 'banana' },
  slow: { label: 'Sour', color: '#fff44f', icon: 'lemon' },
  magnet: { label: 'Magnet', color: '#ff3355', icon: 'candycane' },
  freeze: { label: 'Freeze', color: '#9fe8ff', icon: 'peppermint' },
  double: { label: 'x2 Score', color: '#c58a4a', icon: 'chocolate' },
  star: { label: 'Star', color: '#ff66ff', icon: 'lollipop' },
  repel: { label: 'Repel', color: '#ffa6e0', icon: 'cottoncandy' },
  decoy: { label: 'Decoy', color: '#d08040', icon: 'gingerbread' },
  timeslow: { label: 'Time', color: '#b9a7ff', icon: 'macaron' },
  power: { label: 'Power', color: '#5ef1ff', icon: 'starcookie' },
};

export class Game {
  constructor({ config, audio, particles, settings, events = {} }) {
    this.config = config;
    this.audio = audio;
    this.particles = particles;
    this.settings = settings;
    this.events = events; // onGameOver, onLevel, onLifeLost
    this.state = 'idle';
    this.paused = false;
    this.time = 0;
  }

  // -------------------------------------------------------------- setup

  start(difficultyKey, startLevel = 1, mazeSize = 'large') {
    this.difficultyKey = difficultyKey;
    this.mazeSize = mazeSize;
    this.diff = this.config.difficulties[difficultyKey];
    this.score = 0;
    this.displayScore = 0;
    this.lives = this.diff.lives;
    this.maxHealth = this.diff.maxHealth;
    this.health = this.maxHealth;
    this.nextLifeAt = this.config.extraLifeEvery || Infinity;
    this.startLevel = startLevel;
    this.stats = { dots: 0, enemies: 0, items: 0, startedAt: performance.now() };
    this.paused = false;
    this.overShown = false;
    this.loadLevel(startLevel);
  }

  loadLevel(n) {
    const def = getLevel(n, this.diff, this.mazeSize);
    this.level = def;
    this.levelNumber = n;
    this.maze = new Maze({ seed: def.seed, cw: def.cw, ch: def.ch, loops: def.loops, extraCrossings: def.crossings, tunnels: def.tunnels });
    this.items = [];
    this.hazards = new Map();
    this.milestones = [0.3, 0.7];
    this.levelTime = 0;
    this.itemTimer = this.nextItemDelay();
    this.resetActors();
    this.particles.clear();
    this.events.onLevel?.(def);
    this.enterIntro(2.6);
  }

  resetActors() {
    this.player = new Player(this.maze);
    this.enemies = this.level.roster.map((k, i) => new Enemy(k, i, this.maze));
    this.fx = { speed: 0, slow: 0, magnet: 0, freeze: 0, double: 0, star: 0, repel: 0, decoy: 0, timeslow: 0, power: 0 };
    this.fxMax = { ...this.fx };
    this.shield = false;
    this.invuln = 0;
    this.stuck = 0;
    this.decoy = null;
    this.frightTime = 0;
    this.combo = 0;
    this.modeIndex = 0;
    this.modeTimer = this.phaseLength(0);
    this.shake = 0;
    this.flash = 0;
  }

  enterIntro(seconds) {
    this.state = 'intro';
    this.stateTime = seconds;
    this.stateTotal = seconds;
    this.audio.duck(false);
  }

  nextItemDelay() {
    return (14 + rand() * 10) / (this.diff?.itemFrequency || 1);
  }

  phaseLength(i) {
    const base = MODE_PHASES[Math.min(i, MODE_PHASES.length - 1)];
    const scatter = i % 2 === 0;
    return scatter ? base * (1.4 - this.diff.aggression * 0.8) : base;
  }

  // ------------------------------------------------------ world queries

  get scatter() {
    return this.modeIndex % 2 === 0;
  }

  get aggression() {
    return this.diff.aggression;
  }

  get repel() {
    return this.fx.repel > 0;
  }

  get target() {
    return this.fx.decoy > 0 && this.decoy ? this.decoy : this.player;
  }

  get dotsLeftRatio() {
    return this.maze.dotCount / this.maze.totalDots;
  }

  get playerSpeed() {
    let s = PLAYER_BASE_SPEED * this.diff.playerSpeed * (1 + 0.012 * Math.min(this.levelNumber - 1, 20));
    if (this.fx.speed > 0) s *= 1.45;
    if (this.stuck > 0) s *= this.stuckFactor;
    return s;
  }

  get enemySpeed() {
    const s = ENEMY_BASE_SPEED * this.diff.enemySpeed * this.level.speed;
    return Math.min(s, PLAYER_BASE_SPEED * this.diff.playerSpeed * 1.12);
  }

  teleportSpot(enemy) {
    const p = this.player;
    const d = this.maze.bfs(p.tx, p.ty);
    const tiles = this.maze.pathTiles().filter(([x, y]) => {
      const v = d[y * this.maze.w + x];
      return v >= 5 && v <= 11;
    });
    return tiles.length ? tiles[Math.floor(rand() * tiles.length)] : null;
  }

  onTeleport(e) {
    this.audio.play('teleport');
    this.particles.burst(e.x, e.y, ['#5dff9b', '#cfd8ff'], 16, { speed: 3, life: 0.6 });
  }

  dropHazard(x, y, type) {
    if (!this.maze.walkable(x, y)) return;
    this.hazards.set(y * this.maze.w + x, { x, y, type, life: type === 'web' ? 10 : 6, max: type === 'web' ? 10 : 6 });
  }

  // ------------------------------------------------------------- scoring

  addScore(points, x, y, color = '#fff', label = null) {
    const mult = this.diff.scoreMultiplier * (this.fx.double > 0 ? 2 : 1);
    const pts = Math.max(1, Math.round(points * mult));
    this.score += pts;
    if (x != null && (label || points >= 100)) this.particles.text(x, y, label || String(pts), color);
    while (this.score >= this.nextLifeAt) {
      this.nextLifeAt += this.config.extraLifeEvery;
      this.lives++;
      this.audio.play('extraLife');
      this.particles.text(this.player.x, this.player.y - 1, t('1UP!'), '#5dff9b', { size: 1.1, life: 1.6 });
    }
    return pts;
  }

  // -------------------------------------------------------------- update

  update(dt) {
    this.time += dt;
    this.particles.update(dt);
    this.displayScore += (this.score - this.displayScore) * Math.min(1, dt * 10);
    if (Math.abs(this.score - this.displayScore) < 1) this.displayScore = this.score;
    this.shake = Math.max(0, this.shake - dt * 3);
    this.flash = Math.max(0, this.flash - dt * 2.5);
    if (this.paused || this.state === 'idle' || this.state === 'gameover') return;

    switch (this.state) {
      case 'intro':
        this.stateTime -= dt;
        if (this.stateTime <= 0) {
          this.state = 'play';
          this.audio.music.play(this.level.song);
        }
        break;
      case 'play':
        this.updatePlay(dt);
        break;
      case 'dying':
        this.stateTime -= dt;
        if (this.stateTime <= 0) {
          if (this.lives > 0) {
            this.resetActors();
            this.health = this.maxHealth;
            this.enterIntro(1.6);
          } else {
            this.state = 'gameover';
            this.audio.music.stop();
            this.audio.play('gameOver');
            this.events.onGameOver?.(this.summary());
          }
        }
        break;
      case 'clear':
        this.stateTime -= dt;
        if (this.stateTime <= 0) this.loadLevel(this.levelNumber + 1);
        break;
    }
  }

  updatePlay(dt) {
    this.levelTime += dt;
    const input = this.input;
    for (const k of Object.keys(this.fx)) {
      if (this.fx[k] > 0) {
        this.fx[k] = Math.max(0, this.fx[k] - dt);
        if (this.fx[k] === 0) this.effectEnded(k);
      }
    }
    this.invuln = Math.max(0, this.invuln - dt);
    this.stuck = Math.max(0, this.stuck - dt);

    // scatter / chase schedule (paused while enemies are frightened)
    if (this.frightTime > 0) {
      this.frightTime -= dt;
      if (this.frightTime <= 0) {
        this.frightTime = 0;
        for (const e of this.enemies) e.frightened = false;
        this.audio.duck(false);
      }
    } else {
      this.modeTimer -= dt;
      if (this.modeTimer <= 0) {
        this.modeIndex++;
        this.modeTimer = this.phaseLength(this.modeIndex);
        for (const e of this.enemies) if (e.state === 'active') e.reverse = true;
      }
    }

    // player
    const p = this.player;
    p.update(dt, this.maze, input ? input.dir : null, this.playerSpeed);
    if (this.fx.speed > 0 && p.moving && rand() < 0.6)
      this.particles.burst(p.x - p.face.x * 0.5, p.y - p.face.y * 0.5, ['#ffe135', '#ff9a1f'], 1, { speed: 1, life: 0.35, size: 0.12 });
    this.eatAt(p.tx, p.ty, p.x, p.y);
    if (this.fx.magnet > 0) this.magnet(3.2);

    // hazards
    for (const [k, h] of this.hazards) {
      h.life -= dt;
      if (h.life <= 0) this.hazards.delete(k);
    }
    const hz = this.hazards.get(p.ty * this.maze.w + p.tx);
    if (hz && this.fx.star <= 0) {
      if (this.stuck <= 0) this.audio.play('web');
      this.stuck = hz.type === 'web' ? 1.0 : 0.4;
      this.stuckFactor = hz.type === 'web' ? 0.4 : 0.6;
      if (hz.type === 'web') this.hazards.delete(p.ty * this.maze.w + p.tx);
    }

    // items
    this.itemTimer -= dt;
    if (this.itemTimer <= 0) {
      this.itemTimer = this.nextItemDelay();
      this.spawnItem(pickItem(rand, this.levelNumber));
    }
    const eatenRatio = 1 - this.dotsLeftRatio;
    if (this.milestones.length && eatenRatio >= this.milestones[0]) {
      this.milestones.shift();
      this.spawnItem(levelFruit(this.levelNumber), this.maze.playerStart);
    }
    for (const it of this.items) it.life -= dt;
    this.items = this.items.filter((it) => {
      if (it.life <= 0) return false;
      if (dist2(it.x, it.y, p.x, p.y) < 0.55) {
        this.collect(it);
        return false;
      }
      return true;
    });

    // enemies
    for (const e of this.enemies) e.update(dt, this);
    this.collide();

    if (this.maze.dotCount === 0) this.levelClear();
    this.audio.music.setRate(this.dotsLeftRatio < 0.15 ? 1.08 : 1);
  }

  eatAt(tx, ty, x, y) {
    if (dist2(x, y, tx + 0.5, ty + 0.5) > 0.16) return;
    const d = this.maze.eatDot(tx, ty);
    if (!d) return;
    this.stats.dots++;
    if (d === DOT.POWER) {
      this.addScore(50, tx + 0.5, ty + 0.5, '#ffd23f');
      this.frighten();
    } else {
      this.addScore(10);
      this.audio.play('chomp');
      this.particles.burst(tx + 0.5, ty + 0.5, this.level.themeData.dot, 3, { speed: 2, life: 0.25, size: 0.07 });
    }
  }

  magnet(radius) {
    const p = this.player;
    const r2 = radius * radius;
    const x0 = Math.max(0, Math.floor(p.x - radius)), x1 = Math.min(this.maze.w - 1, Math.ceil(p.x + radius));
    const y0 = Math.max(0, Math.floor(p.y - radius)), y1 = Math.min(this.maze.h - 1, Math.ceil(p.y + radius));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        if (this.maze.dotAt(x, y) !== DOT.DOT || dist2(x + 0.5, y + 0.5, p.x, p.y) > r2) continue;
        this.maze.eatDot(x, y);
        this.stats.dots++;
        this.addScore(10);
        const a = Math.atan2(p.y - y - 0.5, p.x - x - 0.5);
        this.particles.burst(x + 0.5, y + 0.5, '#ff6680', 2, { speed: 5, life: 0.25, size: 0.08, spread: 0.4, angle: a });
      }
  }

  frighten(seconds) {
    const dur = seconds ?? this.diff.frightenedSeconds * Math.max(0.35, 1 - 0.05 * (this.levelNumber - 1));
    this.frightTime = dur;
    this.frightMax = dur;
    this.combo = 0;
    for (const e of this.enemies) {
      if (e.state === 'active') {
        e.frightened = true;
        e.reverse = true;
      }
    }
    this.audio.play('power');
    this.audio.duck(true);
    this.flash = this.settings.reduceFlashing ? 0 : 0.5;
    this.particles.ring(this.player.x, this.player.y, '#5ef1ff', { radius: 6, life: 0.6, width: 0.3 });
  }

  spawnItem(item, at = null) {
    let x, y;
    if (at) {
      x = at.x;
      y = at.y;
    } else {
      const p = this.player;
      const tiles = this.maze.pathTiles().filter(([tx, ty]) => dist2(tx, ty, p.x, p.y) > 36 && !this.maze.isTunnel(tx, ty));
      if (!tiles.length) return;
      const [tx, ty] = tiles[Math.floor(rand() * tiles.length)];
      x = tx + 0.5;
      y = ty + 0.5;
    }
    if (this.items.some((i) => dist2(i.x, i.y, x, y) < 1)) return;
    this.items.push({ item, x, y, life: 12, max: 12, born: this.time });
    this.particles.burst(x, y, ['#ffffff', item.color], 14, { speed: 3, life: 0.6, shape: 'star', size: 0.15 });
  }

  collect(it) {
    const item = it.item;
    this.stats.items++;
    const label = item.effect && !['heal', 'fullheal', 'life'].includes(item.effect) ? t(item.name).toUpperCase() : null;
    const pts = this.addScore(item.points, it.x, it.y, item.color);
    if (label) this.particles.text(it.x, it.y - 0.9, label, item.color, { size: 0.55, life: 1.6, rise: 1.2 });
    this.particles.burst(it.x, it.y, [item.color, '#ffffff', '#ffe066'], 26, { speed: 5, life: 0.8, shape: 'star', size: 0.18 });
    this.particles.ring(it.x, it.y, item.color, { radius: 2.5, life: 0.45 });
    this.audio.play(item.effect ? 'powerup' : 'item');
    if (item.effect) this.applyEffect(item.effect, item);
    return pts;
  }

  applyEffect(effect, item = {}) {
    const p = this.player;
    const dur = item.duration || 8;
    const timed = (k, d = dur) => {
      this.fx[k] = Math.max(this.fx[k], d);
      this.fxMax[k] = Math.max(this.fx[k], this.fxMax[k] || 0, d);
    };
    switch (effect) {
      case 'heal':
        this.health = Math.min(this.maxHealth, this.health + 1);
        this.audio.play('heal');
        this.particles.text(p.x, p.y - 1, '+♥', '#ff4f8b', { size: 0.9 });
        break;
      case 'fullheal':
        this.health = this.maxHealth;
        this.audio.play('heal');
        this.particles.text(p.x, p.y - 1, t('FULL ♥'), '#ff4f8b', { size: 0.8 });
        break;
      case 'life':
        this.lives++;
        this.audio.play('extraLife');
        this.particles.text(p.x, p.y - 1, t('1UP!'), '#5dff9b', { size: 1.1, life: 1.6 });
        break;
      case 'shield':
        this.shield = true;
        break;
      case 'power':
        this.frighten();
        break;
      case 'bomb': {
        this.audio.play('bomb');
        this.shake = this.settings.screenShake ? 1 : 0;
        this.flash = this.settings.reduceFlashing ? 0 : 0.8;
        this.particles.ring(p.x, p.y, '#ff8a00', { radius: 14, life: 0.8, width: 0.5 });
        for (const e of this.enemies) {
          if (e.state !== 'active') continue;
          this.particles.burst(e.x, e.y, ['#ff8a00', '#ffee00', '#ff3b3b'], 20, { speed: 6, life: 0.7 });
          this.addScore(200, e.x, e.y, '#ffb000');
          e.eaten();
        }
        break;
      }
      case 'vacuum': {
        const before = this.score;
        this.magnet(6);
        this.particles.ring(p.x, p.y, '#ff7eb6', { radius: 6, life: 0.6, width: 0.25 });
        this.particles.text(p.x, p.y + 1, '+' + (this.score - before), '#ff7eb6', { size: 0.6 });
        break;
      }
      case 'freeze':
        timed('freeze');
        this.audio.play('freeze');
        for (const e of this.enemies) this.particles.burst(e.x, e.y, ['#e8fbff', '#9fe8ff'], 10, { speed: 2, life: 0.6, shape: 'star' });
        break;
      case 'slow':
        timed('slow');
        this.audio.play('slow');
        break;
      case 'decoy':
        timed('decoy');
        this.decoy = { x: p.x, y: p.y, face: p.face };
        break;
      case 'fortune': {
        const [eff, text] = FORTUNES[Math.floor(rand() * FORTUNES.length)];
        this.particles.text(p.x, p.y - 2, '“' + t(text) + '”', '#ffe9b0', { size: 0.5, life: 3, rise: 0.8 });
        const src = Object.values(ITEM_BY_ID).find((i) => i.effect === eff) || {};
        this.applyEffect(eff, src);
        break;
      }
      default:
        if (effect in this.fx) timed(effect);
    }
    if (effect === 'star') this.audio.duck(true);
  }

  effectEnded(k) {
    if (k === 'star' && this.frightTime <= 0) this.audio.duck(false);
    if (k === 'decoy') this.decoy = null;
  }

  collide() {
    const p = this.player;
    for (const e of this.enemies) {
      if (e.harmless || e.state === 'house' || e.state === 'leaving') continue;
      if (dist2(e.x, e.y, p.x, p.y) > 0.5) continue;
      if (this.fx.star > 0) {
        this.eatEnemy(e, 400);
      } else if (e.edible) {
        this.combo++;
        this.eatEnemy(e, 100 * 2 ** Math.min(this.combo, 5));
      } else if (e.kind === 'golem' && e.frightened) {
        // stunned golems are harmless
      } else if (this.invuln <= 0 && this.fx.freeze <= 0) {
        this.hurt(e.kind === 'golem' ? 2 : 1, e);
      }
      if (this.state !== 'play') return;
    }
  }

  eatEnemy(e, points) {
    this.stats.enemies++;
    this.addScore(points, e.x, e.y, '#5ef1ff');
    this.audio.play('eatGhost', this.combo);
    this.particles.burst(e.x, e.y, ['#2a3cff', '#ffffff', '#5ef1ff'], 22, { speed: 6, life: 0.6 });
    if (e.kind === 'golem') {
      e.sendHome();
      return;
    }
    e.eaten();
  }

  hurt(dmg, enemy) {
    const p = this.player;
    if (this.shield) {
      this.shield = false;
      this.invuln = 1.5;
      this.audio.play('shieldBreak');
      this.particles.burst(p.x, p.y, ['#9fe8ff', '#ffffff'], 30, { speed: 6, life: 0.6, shape: 'square', size: 0.12 });
      enemy.stunned = 1.5;
      return;
    }
    this.health -= dmg;
    this.shake = this.settings.screenShake ? 0.7 : 0;
    this.flash = this.settings.reduceFlashing ? 0 : 0.35;
    this.flashColor = '#ff2040';
    if (this.health <= 0) {
      this.die();
      return;
    }
    this.invuln = this.diff.invulnSeconds;
    this.audio.play('hit');
    this.particles.burst(p.x, p.y, ['#ff3b3b', '#ffd23f'], 16, { speed: 4, life: 0.5 });
    this.particles.text(p.x, p.y - 1, '-' + '♥'.repeat(dmg), '#ff3b5c', { size: 0.7 });
  }

  die() {
    this.state = 'dying';
    this.stateTime = 2.2;
    this.lives--;
    this.health = 0;
    this.audio.music.stop();
    this.audio.duck(false);
    this.audio.play('death');
    this.shake = this.settings.screenShake ? 1 : 0;
    const p = this.player;
    setTimeout(() => this.particles.burst(p.x, p.y, [this.settings.playerColor, '#ffffff', '#ff8a00'], 50, { speed: 7, life: 1.1, shape: 'star', size: 0.2 }), 1100);
    this.events.onLifeLost?.();
  }

  levelClear() {
    this.state = 'clear';
    this.stateTime = 3.4;
    this.audio.music.stop();
    this.audio.duck(false);
    this.audio.play('levelComplete');
    const p = this.player;
    const healthBonus = this.health * 500;
    // the par time shrinks with the maze, so small mazes do not earn a
    // bigger time bonus just for being quick to clear
    const par = this.level.timePar || 150;
    const timeBonus = Math.max(0, Math.round((par - this.levelTime) * 20));
    this.addScore(healthBonus + timeBonus);
    this.clearBonus = { health: healthBonus, time: timeBonus };
    this.particles.burst(p.x, p.y, ['#ffd23f', '#5ef1ff', '#ff4fd8', '#5dff9b'], 80, { speed: 9, life: 1.4, shape: 'star', size: 0.22 });
    this.events.onLevelClear?.(this.levelNumber);
  }

  summary() {
    return {
      score: this.score,
      level: this.levelNumber,
      difficulty: this.difficultyKey,
      size: this.level?.size || this.mazeSize || 'large',
      stats: { ...this.stats, seconds: Math.round((performance.now() - this.stats.startedAt) / 1000) },
    };
  }

  /** For the HUD: active timed effects with remaining fractions. */
  activeEffects() {
    const out = [];
    for (const [k, v] of Object.entries(this.fx)) if (v > 0) out.push({ key: k, frac: clamp(v / (this.fxMax[k] || v), 0, 1), left: v });
    if (this.frightTime > 0) out.push({ key: 'power', frac: this.frightTime / this.frightMax, left: this.frightTime });
    if (this.shield) out.push({ key: 'shield', frac: 1, left: Infinity });
    return out;
  }
}
