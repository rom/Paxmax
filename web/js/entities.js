// Player and enemy movement and AI. Positions are in tile units; the
// centre of tile (i, j) is (i + 0.5, j + 0.5). Grid-bound entities move
// from tile centre to tile centre and only choose a new direction when
// they sit exactly on one, like the arcade classics.

import { DIRS, DIR_LIST, opposite, dist2, rand } from './util.js';
import { N_ } from './i18n.js';

const EPS = 1e-4;

export const GHOST_KINDS = ['ember', 'bloom', 'frost', 'moss'];
export const ENEMY_INFO = {
  ember: { name: N_('Ember'), desc: N_('Chases you relentlessly.'), speed: 1.0 },
  bloom: { name: N_('Bloom'), desc: N_('Tries to cut you off from the front.'), speed: 0.98 },
  frost: { name: N_('Frost'), desc: N_('Flanks you together with Ember.'), speed: 0.96 },
  moss: { name: N_('Moss'), desc: N_('Shy: chases from afar, wanders up close.'), speed: 0.94 },
  spider: { name: N_('Skitter'), desc: N_('Fast spider. Leaves sticky webs.'), speed: 1.08 },
  bat: { name: N_('Flutter'), desc: N_('A bat that flies through walls.'), speed: 0.62 },
  slime: { name: N_('Gloop'), desc: N_('Slow, smart, and trails slowing goo.'), speed: 0.62 },
  golem: { name: N_('Rumble'), desc: N_('Immune to power orbs: only stunned. Hits twice as hard.'), speed: 0.72 },
  wraith: { name: N_('Phantom'), desc: N_('Teleports close to you without warning.'), speed: 0.9 },
};

/** Shared grid movement for the player and walking enemies. */
class GridMover {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.dir = null;
    this.face = DIRS.left;
  }

  get tx() {
    return Math.floor(this.x);
  }

  get ty() {
    return Math.floor(this.y);
  }

  atCenter() {
    return Math.abs(this.x - (this.tx + 0.5)) < EPS && Math.abs(this.y - (this.ty + 0.5)) < EPS;
  }

  /**
   * Moves up to dist tiles. decide(tx, ty) is called on every tile
   * centre and returns the direction to continue in (or null to stop).
   */
  advance(maze, dist, decide) {
    let guard = 0;
    while (dist > EPS && guard++ < 16) {
      const tx = this.tx, ty = this.ty;
      const cx = tx + 0.5, cy = ty + 0.5;
      if (Math.abs(this.x - cx) < EPS && Math.abs(this.y - cy) < EPS) {
        this.x = cx;
        this.y = cy;
        const d = decide(tx, ty);
        this.dir = d;
        if (!d) return;
        this.face = d;
        const move = Math.min(dist, 1);
        this.x += d.x * move;
        this.y += d.y * move;
        dist -= move;
      } else {
        if (!this.dir) {
          // snap stray positions back onto the grid
          this.x = cx;
          this.y = cy;
          continue;
        }
        let d = (cx - this.x) * this.dir.x + (cy - this.y) * this.dir.y;
        if (d < -EPS) d += 1;
        const move = Math.min(dist, Math.max(d, 0));
        this.x += this.dir.x * move;
        this.y += this.dir.y * move;
        dist -= move;
        if (move === 0) dist = 0;
      }
      if (this.x < 0) this.x += maze.w;
      else if (this.x >= maze.w) this.x -= maze.w;
    }
  }
}

export class Player extends GridMover {
  constructor(maze) {
    super(maze.playerStart.x, maze.playerStart.y);
    this.face = DIRS.left;
    this.mouth = 0;
    this.moving = false;
    this.squash = 0;
  }

  update(dt, maze, want, speed) {
    // reverse instantly between tiles
    if (want && this.dir && want === opposite(this.dir) && !this.atCenter()) {
      this.dir = want;
      this.face = want;
    }
    const before = this.x + this.y;
    this.advance(maze, speed * dt, (tx, ty) => {
      if (want && maze.walkable(tx + want.x, ty + want.y)) return want;
      if (this.dir && maze.walkable(tx + this.dir.x, ty + this.dir.y)) return this.dir;
      return null;
    });
    this.moving = !!this.dir && Math.abs(this.x + this.y - before) > 1e-6;
    if (this.moving) this.mouth += dt * 14;
    this.squash *= Math.pow(0.001, dt);
  }

  get mouthOpen() {
    return this.moving ? (Math.sin(this.mouth) + 1) / 2 : 0.35;
  }
}

/**
 * Enemy states: house -> leaving -> active -> (eaten -> entering -> house)
 * Enemy modes while active: scatter / chase, plus overlays (frightened).
 */
export class Enemy extends GridMover {
  constructor(kind, index, maze) {
    const h = maze.house;
    const slot = [0, -1, 1][index % 3];
    super(h.cx + slot, h.cy);
    this.kind = kind;
    this.index = index;
    this.home = { x: h.cx + slot, y: h.cy };
    this.state = 'house';
    this.release = index === 0 ? 0 : 1.5 + index * 2.2;
    this.frightened = false;
    this.stunned = 0;
    this.flying = kind === 'bat';
    this.phase = rand() * 10;
    this.fade = 1;
    this.teleportTimer = 6 + rand() * 4;
    this.dropTimer = 3 + rand() * 4;
    this.lastTile = -1;
    this.reverse = false;
    this.vx = 0;
    this.vy = 0;
    this.look = { x: 0, y: 0 };
    this.info = ENEMY_INFO[kind];
    this.isGhost = GHOST_KINDS.includes(kind);
    if (index === 0 && kind !== 'bat') {
      // the first enemy starts outside, like the classic red ghost
      this.x = h.exitX;
      this.y = h.exitY;
      this.state = 'active';
      this.dir = DIRS.left;
    }
  }

  get harmless() {
    return this.state === 'eaten' || this.state === 'entering' || this.fade < 0.5;
  }

  get edible() {
    return this.frightened && this.kind !== 'golem' && !this.harmless;
  }

  /** Scatter corner for the classic ghosts, random-ish for monsters. */
  scatterTarget(maze) {
    const corners = [
      { x: maze.w - 2, y: -2 },
      { x: 1, y: -2 },
      { x: maze.w - 1, y: maze.h + 1 },
      { x: 0, y: maze.h + 1 },
    ];
    return corners[this.index % 4];
  }

  chaseTarget(w) {
    const p = w.target; // player position, or the decoy
    const pd = w.player.face || DIRS.left;
    switch (this.kind) {
      case 'bloom':
        return { x: p.x + pd.x * 4, y: p.y + pd.y * 4 };
      case 'frost': {
        const e = w.enemies.find((g) => g.kind === 'ember') || this;
        const px = p.x + pd.x * 2, py = p.y + pd.y * 2;
        return { x: px + (px - e.x), y: py + (py - e.y) };
      }
      case 'moss':
        return dist2(this.x, this.y, p.x, p.y) > 64 ? p : this.scatterTarget(w.maze);
      default:
        return p;
    }
  }

  speedFactor(w) {
    let f = this.info.speed;
    if (this.state === 'eaten') return 2.2;
    if (this.frightened) f *= this.kind === 'golem' ? 0 : 0.58;
    if (!this.flying && w.maze.isTunnel(this.tx, this.ty)) f *= 0.5;
    if (w.fx.slow > 0) f *= 0.5;
    if (w.fx.timeslow > 0) f *= 0.55;
    if (w.repel) f *= 0.8;
    if (this.kind === 'ember' && w.dotsLeftRatio < 0.2) f *= 1.1;
    return f;
  }

  update(dt, w) {
    const maze = w.maze;
    const h = maze.house;
    if (w.fx.freeze > 0 && this.state !== 'eaten' && this.state !== 'entering') return;
    if (this.stunned > 0) {
      this.stunned -= dt;
      return;
    }
    const speed = w.enemySpeed * this.speedFactor(w);

    switch (this.state) {
      case 'house': {
        this.y = this.home.y + Math.sin(w.time * 5 + this.phase) * 0.25;
        this.x = this.home.x;
        this.release -= dt;
        if (this.release <= 0) this.state = 'leaving';
        return;
      }
      case 'leaving': {
        const s = Math.max(2.5, speed) * dt;
        if (Math.abs(this.x - h.cx) > 0.02) this.x += Math.sign(h.cx - this.x) * Math.min(s, Math.abs(h.cx - this.x));
        else {
          this.x = h.cx;
          this.y -= s;
          if (this.y <= h.exitY) {
            this.y = h.exitY;
            this.state = 'active';
            this.dir = rand() < 0.5 ? DIRS.left : DIRS.right;
            this.vx = 0;
            this.vy = 0;
          }
        }
        this.look = { x: 0, y: -1 };
        return;
      }
      case 'entering': {
        this.x = h.cx;
        this.y += 4 * dt;
        if (this.y >= h.cy) {
          this.y = h.cy;
          this.state = 'house';
          this.home = { x: h.cx, y: h.cy };
          this.release = 0.8;
          this.frightened = false;
        }
        return;
      }
    }

    if (this.flying) return this.updateFlying(dt, w, speed);

    // wraith teleport cycle: fade out, jump, fade back in
    if (this.kind === 'wraith' && this.state === 'active') {
      this.teleportTimer -= dt;
      if (this.teleportTimer <= 0) {
        const spot = w.teleportSpot(this);
        if (spot) {
          this.x = spot[0] + 0.5;
          this.y = spot[1] + 0.5;
          this.dir = null;
          w.onTeleport(this);
        }
        this.teleportTimer = 7 + rand() * 5;
        this.fade = 0;
      } else if (this.teleportTimer < 0.6) this.fade = this.teleportTimer / 0.6;
      else this.fade = Math.min(1, this.fade + dt * 1.6);
    }

    // hazards dropped by spiders and slimes
    if (this.state === 'active' && !this.frightened) {
      if (this.kind === 'spider') {
        this.dropTimer -= dt;
        if (this.dropTimer <= 0) {
          w.dropHazard(this.tx, this.ty, 'web');
          this.dropTimer = 4 + rand() * 4;
        }
      } else if (this.kind === 'slime') {
        const t = this.ty * maze.w + this.tx;
        if (t !== this.lastTile) {
          this.lastTile = t;
          w.dropHazard(this.tx, this.ty, 'slime');
        }
      }
    }

    if (this.state === 'eaten') {
      const d = maze.bfs(Math.floor(h.exitX), Math.floor(h.exitY));
      this.advance(maze, speed * dt, (tx, ty) => {
        if (tx === Math.floor(h.exitX) && ty === Math.floor(h.exitY)) {
          this.state = 'entering';
          return null;
        }
        let best = null, bestD = Infinity;
        for (const dir of DIR_LIST) {
          const nx = maze.wrapX(tx + dir.x), ny = ty + dir.y;
          if (!maze.walkable(nx, ny)) continue;
          const v = d[ny * maze.w + nx];
          if (v >= 0 && v < bestD) {
            bestD = v;
            best = dir;
          }
        }
        return best;
      });
      if (this.dir) this.look = this.dir;
      return;
    }

    this.advance(maze, speed * dt, (tx, ty) => this.decide(tx, ty, w));
    if (this.dir) this.look = this.dir;
  }

  decide(tx, ty, w) {
    const maze = w.maze;
    if (this.reverse && this.dir) {
      this.reverse = false;
      const rev = opposite(this.dir);
      if (maze.walkable(tx + rev.x, ty + rev.y)) return rev;
    }
    const back = this.dir ? opposite(this.dir) : null;
    let opts = DIR_LIST.filter((d) => d !== back && maze.walkable(tx + d.x, ty + d.y));
    if (!opts.length) opts = DIR_LIST.filter((d) => maze.walkable(tx + d.x, ty + d.y));
    if (opts.length === 1) return opts[0];
    const p = w.target;

    // fleeing: frightened enemies and everyone while repelled
    if (this.frightened || w.repel) {
      if (rand() < 0.3) return opts[Math.floor(rand() * opts.length)];
      return maxBy(opts, (d) => dist2(tx + d.x + 0.5, ty + d.y + 0.5, p.x, p.y));
    }
    // sloppiness on easier difficulties
    if (rand() < (1 - w.aggression) * 0.3) return opts[Math.floor(rand() * opts.length)];

    let target;
    switch (this.kind) {
      case 'spider':
      case 'slime':
      case 'golem': {
        const near = dist2(this.x, this.y, p.x, p.y) < (this.kind === 'spider' ? 64 : 400);
        if (!near || (w.scatter && this.kind === 'spider')) return opts[Math.floor(rand() * opts.length)];
        const d = maze.bfs(Math.floor(p.x), Math.floor(p.y));
        return minBy(opts, (o) => {
          const v = d[(ty + o.y) * maze.w + maze.wrapX(tx + o.x)];
          return v < 0 ? 1e9 : v;
        });
      }
      default:
        target = w.scatter ? this.scatterTarget(maze) : this.chaseTarget(w);
    }
    return minBy(opts, (d) => dist2(tx + d.x + 0.5, ty + d.y + 0.5, target.x, target.y));
  }

  /** Bats ignore walls and steer smoothly. */
  updateFlying(dt, w, speed) {
    let tx, ty;
    const h = w.maze.house;
    if (this.state === 'eaten') {
      tx = h.exitX;
      ty = h.exitY;
      if (dist2(this.x, this.y, tx, ty) < 0.05) {
        this.x = tx;
        this.y = ty;
        this.state = 'entering';
        return;
      }
    } else if (this.frightened || w.repel) {
      tx = this.x + (this.x - w.target.x) * 3;
      ty = this.y + (this.y - w.target.y) * 3;
    } else if (w.scatter) {
      const c = this.scatterTarget(w.maze);
      tx = c.x;
      ty = c.y;
    } else {
      tx = w.target.x;
      ty = w.target.y + Math.sin(w.time * 2 + this.phase) * 2;
    }
    const dx = tx - this.x, dy = ty - this.y;
    const len = Math.hypot(dx, dy) || 1;
    const sp = speed * (this.state === 'eaten' ? 1 : 1);
    const ax = (dx / len) * sp, ay = (dy / len) * sp;
    const k = Math.min(1, dt * 2.5);
    this.vx += (ax - this.vx) * k;
    this.vy += (ay - this.vy) * k;
    this.x += this.vx * dt;
    this.y += this.vy * dt + Math.sin(w.time * 7 + this.phase) * dt * 0.6;
    this.x = Math.max(0.5, Math.min(w.maze.w - 0.5, this.x));
    this.y = Math.max(0.5, Math.min(w.maze.h - 0.5, this.y));
    this.look = { x: Math.sign(this.vx) * (Math.abs(this.vx) > 0.2 ? 1 : 0), y: Math.sign(this.vy) * (Math.abs(this.vy) > 0.2 ? 1 : 0) };
  }

  /** Called when the player eats this enemy. */
  eaten() {
    this.state = 'eaten';
    this.frightened = false;
    this.fade = 1;
    if (!this.flying) {
      // continue from the nearest tile centre
      this.x = Math.floor(this.x) + 0.5;
      this.y = Math.floor(this.y) + 0.5;
      this.dir = null;
    }
  }

  /** Bomb / reset helper: sends the enemy straight home. */
  sendHome() {
    this.state = 'house';
    this.frightened = false;
    this.stunned = 0;
    this.fade = 1;
    this.release = 2 + rand() * 3;
    this.x = this.home.x;
    this.y = this.home.y;
    this.vx = this.vy = 0;
    this.dir = null;
  }
}

function minBy(arr, f) {
  let best = arr[0], bv = Infinity;
  for (const a of arr) {
    const v = f(a);
    if (v < bv) {
      bv = v;
      best = a;
    }
  }
  return best;
}

function maxBy(arr, f) {
  return minBy(arr, (a) => -f(a));
}
