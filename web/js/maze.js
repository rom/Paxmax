// Procedural, symmetric maze generation and grid queries.
//
// The maze is built on a grid of "cells" for the left half: cell (i, j)
// lives at tile (2i+1, 2j+1) and the tiles between cells are walls that can
// be knocked out. A randomised depth-first search makes a perfect maze,
// dead ends are then removed ("braiding") and extra loops are added, and
// finally the left half is mirrored. A ghost house sits in the middle,
// wrapped in a corridor ring, and side tunnels wrap around the screen.

import { rng, DIR_LIST } from './util.js';

export const T = { PATH: 0, WALL: 1, DOOR: 2, HOUSE: 3 };
export const DOT = { NONE: 0, DOT: 1, POWER: 2 };

export class Maze {
  constructor(opts) {
    const { seed = 1, cw = 7, ch = 15, loops = 0.3, extraCrossings = 2, tunnels = 1 } = opts;
    this.opts = opts;
    const r = rng(seed);
    const W = 4 * cw + 1;
    const H = 2 * ch + 1;
    this.w = W;
    this.h = H;
    this.cw = cw;
    this.ch = ch;
    const tiles = new Uint8Array(W * H).fill(T.WALL);
    this.tiles = tiles;
    const idx = (x, y) => y * W + x;
    const jm = Math.floor(ch / 2) - 1;
    const cx = 2 * cw; // centre column

    // --- cell bookkeeping (left half only) -----------------------------
    const isHouse = (i, j) => i === cw - 1 && (j === jm || j === jm + 1);
    const inCells = (i, j) => i >= 0 && i < cw && j >= 0 && j < ch;
    const cellTile = (i, j) => [2 * i + 1, 2 * j + 1];
    const wallBetween = (i, j, di, dj) => [2 * i + 1 + di, 2 * j + 1 + dj];
    const open = (x, y) => (tiles[idx(x, y)] = T.PATH);
    const isOpen = (x, y) => tiles[idx(x, y)] === T.PATH;
    for (let j = 0; j < ch; j++)
      for (let i = 0; i < cw; i++) if (!isHouse(i, j)) open(...cellTile(i, j));

    const visited = new Uint8Array(cw * ch);
    const ring = [];
    for (let j = jm - 1; j <= jm + 2; j++) ring.push([cw - 2, j]);
    ring.push([cw - 1, jm - 1], [cw - 1, jm + 2]);
    const link = (i, j, di, dj) => open(...wallBetween(i, j, di, dj));
    // ring around the house
    link(cw - 2, jm - 1, 1, 0);
    link(cw - 2, jm + 2, 1, 0);
    for (let j = jm - 1; j < jm + 2; j++) link(cw - 2, j, 0, 1);
    open(cx, 2 * (jm - 1) + 1); // centre crossings above and below the house
    open(cx, 2 * (jm + 2) + 1);
    for (const [i, j] of ring) visited[j * cw + i] = 1;
    visited[jm * cw + cw - 1] = visited[(jm + 1) * cw + cw - 1] = 1;

    // --- depth-first search from the ring ---------------------------------
    const stack = r.shuffle(ring.map((c) => c.slice()));
    while (stack.length) {
      const [i, j] = stack[stack.length - 1];
      const nbrs = [];
      for (const d of DIR_LIST) {
        const ni = i + d.x, nj = j + d.y;
        if (inCells(ni, nj) && !visited[nj * cw + ni]) nbrs.push([ni, nj, d]);
      }
      if (!nbrs.length) {
        stack.pop();
        continue;
      }
      const [ni, nj, d] = r.pick(nbrs);
      link(i, j, d.x, d.y);
      visited[nj * cw + ni] = 1;
      stack.push([ni, nj]);
    }

    // pillar check: knocking out a wall must not leave a lone wall tile
    const pillarOK = (x, y) => {
      if (x <= 0 || y <= 0 || x >= cx || y >= H - 1) return true;
      let walls = 0;
      for (const d of DIR_LIST) if (!isOpen(x + d.x, y + d.y)) walls++;
      return walls > 1;
    };
    const canKnock = (x, y) => {
      // the two pillars at the ends of this wall segment
      const vertical = x % 2 === 0; // wall between horizontal neighbours
      const ends = vertical ? [[x, y - 1], [x, y + 1]] : [[x - 1, y], [x + 1, y]];
      return ends.every(([px, py]) => pillarOK(px, py));
    };
    const tunnelRows = new Set();

    // extra crossings through the centre column
    const crossRows = [];
    for (let j = 1; j < ch - 1; j++) if (j < jm - 1 || j > jm + 2) crossRows.push(j);
    r.shuffle(crossRows);
    for (let k = 0, n = 0; k < crossRows.length && n < extraCrossings; k++) {
      const y = 2 * crossRows[k] + 1;
      if (pillarOK(cx, y - 1) && pillarOK(cx, y + 1)) {
        open(cx, y);
        n++;
      }
    }

    // side tunnels
    const tunnelCandidates = [];
    for (let j = 1; j < ch - 1; j++) if (j < jm - 1 || j > jm + 2) tunnelCandidates.push(j);
    tunnelCandidates.sort((a, b) => Math.abs(a - jm) - Math.abs(b - jm));
    for (let k = 0; k < tunnels && k < tunnelCandidates.length; k++) {
      const j = tunnelCandidates[k * 3 % tunnelCandidates.length];
      open(0, 2 * j + 1);
      tunnelRows.add(2 * j + 1);
    }

    // --- braid: remove dead ends ------------------------------------------
    const degree = (i, j) => {
      const [x, y] = cellTile(i, j);
      let n = 0;
      for (const d of DIR_LIST) {
        const nx = x + d.x;
        if (nx >= 0 && nx <= cx && isOpen(nx, y + d.y)) n++;
      }
      return n;
    };
    for (let pass = 0; pass < 3; pass++) {
      for (let j = 0; j < ch; j++) {
        for (let i = 0; i < cw; i++) {
          if (isHouse(i, j) || degree(i, j) > 1) continue;
          const cands = [];
          for (const d of DIR_LIST) {
            const ni = i + d.x, nj = j + d.y;
            const [wx, wy] = wallBetween(i, j, d.x, d.y);
            if (isOpen(wx, wy)) continue;
            if (ni === cw && nj >= 1 && nj < ch - 1 && (nj < jm || nj > jm + 1)) {
              // crossing into the mirrored half through the centre column
              cands.push({ x: wx, y: wy, score: 1 + (canKnock(wx, wy) ? 2 : 0) });
              continue;
            }
            if (!inCells(ni, nj) || isHouse(ni, nj)) continue;
            cands.push({ x: wx, y: wy, score: (degree(ni, nj) === 1 ? 2 : 0) + (canKnock(wx, wy) ? 3 : 0) + r() });
          }
          if (!cands.length) continue;
          cands.sort((a, b) => b.score - a.score);
          open(cands[0].x, cands[0].y);
        }
      }
    }

    // --- extra loops ---------------------------------------------------------
    const walls = [];
    for (let j = 0; j < ch; j++)
      for (let i = 0; i < cw; i++) {
        if (isHouse(i, j)) continue;
        if (i + 1 < cw && !isHouse(i + 1, j)) walls.push(wallBetween(i, j, 1, 0));
        if (j + 1 < ch && !isHouse(i, j + 1)) walls.push(wallBetween(i, j, 0, 1));
      }
    r.shuffle(walls);
    const extra = Math.round(walls.length * loops * 0.18);
    for (let k = 0, n = 0; k < walls.length && n < extra; k++) {
      const [x, y] = walls[k];
      if (!isOpen(x, y) && canKnock(x, y)) {
        open(x, y);
        n++;
      }
    }

    // --- mirror -----------------------------------------------------------
    for (let y = 0; y < H; y++) for (let x = cx + 1; x < W; x++) tiles[idx(x, y)] = tiles[idx(W - 1 - x, y)];

    // --- ghost house ---------------------------------------------------------
    const hx0 = cx - 2, hx1 = cx + 2, hy0 = 2 * jm, hy1 = 2 * jm + 4;
    for (let y = hy0; y <= hy1; y++)
      for (let x = hx0; x <= hx1; x++)
        tiles[idx(x, y)] = x === hx0 || x === hx1 || y === hy0 || y === hy1 ? T.WALL : T.HOUSE;
    tiles[idx(cx, hy0)] = T.DOOR;
    this.house = {
      x0: hx0, y0: hy0, x1: hx1, y1: hy1,
      doorX: cx, doorY: hy0,
      exitX: cx + 0.5, exitY: hy0 - 0.5, // centre of the tile above the door
      cx: cx + 0.5, cy: hy0 + 2.5, // centre of the house interior
    };
    this.tunnelRows = tunnelRows;
    this.playerStart = { x: cx + 0.5, y: 2 * (jm + 2) + 1 + 0.5 };
    // Pax's start tile and the tile above the ghost-house door must stay
    // open: on small grids the pillar fix-up would otherwise like to close
    // the centre crossings and wall Pax in.
    this._fixLonePillars(idx, new Set([idx(cx, 2 * (jm + 2) + 1), idx(cx, hy0 - 1)]));

    // --- dots ------------------------------------------------------------------
    this.dots = new Uint8Array(W * H);
    this.dotCount = 0;
    const startI = idx(cx, 2 * (jm + 2) + 1);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = idx(x, y);
        if (tiles[i] !== T.PATH || i === startI) continue;
        if (x === 0 || x === W - 1) continue; // tunnel mouths
        this.dots[i] = DOT.DOT;
        this.dotCount++;
      }
    const powers = [[1, 3], [1, H - 4], [W - 2, 3], [W - 2, H - 4]];
    for (const [x, y] of powers) {
      const i = idx(x, y);
      if (tiles[i] === T.PATH) {
        if (!this.dots[i]) this.dotCount++;
        this.dots[i] = DOT.POWER;
      }
    }
    this.totalDots = this.dotCount;
    this._bfsCache = new Map();
  }

  idx(x, y) {
    return y * this.w + x;
  }

  /**
   * Braiding occasionally leaves a wall tile with no wall neighbours,
   * which renders as an ugly dot. Re-close one adjacent wall segment
   * (mirrored) when that keeps the maze connected and dead-end free.
   */
  _fixLonePillars(idx, keepOpen = new Set()) {
    const { w: W, h: H, tiles } = this;
    const isWall = (x, y) => tiles[idx(this.wrapX(x), y)] === T.WALL || y < 0 || y >= H;
    const deg = (x, y) => DIR_LIST.reduce((n, d) => n + (this.walkable(x + d.x, y + d.y) ? 1 : 0), 0);
    const connected = () => {
      const all = this.pathTiles();
      if (!all.length) return true;
      this._bfsCache = new Map();
      const d = this.bfs(all[0][0], all[0][1]);
      return all.every(([x, y]) => d[idx(x, y)] >= 0);
    };
    for (let y = 2; y < H - 1; y += 2)
      for (let x = 2; x <= (W - 1) / 2; x += 2) {
        if (tiles[idx(x, y)] !== T.WALL || DIR_LIST.some((d) => isWall(x + d.x, y + d.y))) continue;
        for (const d of DIR_LIST) {
          const sx = x + d.x, sy = y + d.y; // segment tile next to the pillar
          if (tiles[idx(sx, sy)] !== T.PATH) continue;
          const mx = W - 1 - sx;
          if (keepOpen.has(idx(sx, sy)) || keepOpen.has(idx(mx, sy))) continue;
          tiles[idx(sx, sy)] = T.WALL;
          tiles[idx(mx, sy)] = T.WALL;
          const ends = d.x !== 0 ? [[sx, sy - 1], [sx, sy + 1]] : [[sx - 1, sy], [sx + 1, sy]];
          const ok = ends.every(([ex, ey]) => !this.walkable(ex, ey) || deg(ex, ey) >= 2) && connected();
          if (ok) break;
          tiles[idx(sx, sy)] = T.PATH;
          tiles[idx(mx, sy)] = T.PATH;
        }
      }
    this._bfsCache = new Map();
  }

  tile(x, y) {
    if (y < 0 || y >= this.h) return T.WALL;
    if (x < 0 || x >= this.w) return this.tunnelRows.has(y) ? T.PATH : T.WALL;
    return this.tiles[y * this.w + x];
  }

  /** Whether an entity may enter tile (x, y). Ghosts may use the door. */
  walkable(x, y, throughDoor = false) {
    const t = this.tile(this.wrapX(x), y);
    return t === T.PATH || (throughDoor && (t === T.DOOR || t === T.HOUSE));
  }

  wrapX(x) {
    if (x < 0) return x + this.w;
    if (x >= this.w) return x - this.w;
    return x;
  }

  isTunnel(x, y) {
    return this.tunnelRows.has(y) && (x < 3 || x > this.w - 4);
  }

  dotAt(x, y) {
    if (x < 0 || x >= this.w || y < 0 || y >= this.h) return 0;
    return this.dots[y * this.w + x];
  }

  eatDot(x, y) {
    const i = y * this.w + x;
    const d = this.dots[i];
    if (d) {
      this.dots[i] = 0;
      this.dotCount--;
    }
    return d;
  }

  /** Walkable path tiles as [x, y] pairs. */
  pathTiles() {
    const out = [];
    for (let y = 0; y < this.h; y++)
      for (let x = 1; x < this.w - 1; x++) if (this.tiles[y * this.w + x] === T.PATH) out.push([x, y]);
    return out;
  }

  /**
   * Breadth-first distances (in tiles) from (tx, ty) over walkable tiles,
   * cached. Unreachable tiles hold -1.
   */
  bfs(tx, ty) {
    const key = ty * this.w + tx;
    let d = this._bfsCache.get(key);
    if (d) return d;
    d = new Int16Array(this.w * this.h).fill(-1);
    const q = new Int32Array(this.w * this.h);
    let head = 0, tail = 0;
    d[key] = 0;
    q[tail++] = key;
    while (head < tail) {
      const cur = q[head++];
      const x = cur % this.w, y = (cur / this.w) | 0;
      for (const dir of DIR_LIST) {
        const nx = this.wrapX(x + dir.x), ny = y + dir.y;
        if (ny < 0 || ny >= this.h || !this.walkable(nx, ny)) continue;
        const ni = ny * this.w + nx;
        if (d[ni] !== -1) continue;
        d[ni] = d[cur] + 1;
        q[tail++] = ni;
      }
    }
    if (this._bfsCache.size > 64) this._bfsCache.clear();
    this._bfsCache.set(key, d);
    return d;
  }

  /** Sanity checks used by tests: connectivity, dead ends, lone pillars. */
  validate(strict = false) {
    const problems = [];
    const s = this.playerStart;
    const d = this.bfs(Math.floor(s.x), Math.floor(s.y));
    const h = this.house;
    if (!this.walkable(Math.floor(s.x), Math.floor(s.y))) problems.push('player start is not walkable');
    if (!this.walkable(Math.floor(h.exitX), Math.floor(h.exitY))) problems.push('ghost-house exit is not walkable');
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        const t = this.tiles[y * this.w + x];
        if (t === T.PATH) {
          if (d[y * this.w + x] < 0) problems.push(`unreachable ${x},${y}`);
          let n = 0;
          for (const dir of DIR_LIST) if (this.walkable(x + dir.x, y + dir.y)) n++;
          if (n < 2) problems.push(`dead end ${x},${y}`);
        } else if (t === T.WALL && x > 0 && y > 0 && x < this.w - 1 && y < this.h - 1) {
          let n = 0;
          for (const dir of DIR_LIST) if (this.tile(x + dir.x, y + dir.y) === T.WALL) n++;
          if (n === 0 && strict) problems.push(`lone pillar ${x},${y}`);
        }
      }
    return problems;
  }
}
