// Headless playthrough: an immortal bot clears levels on every difficulty
// while random power-ups fire, checking for NaN positions, stuck enemies
// and levels that cannot be finished.
// Run: node tools/simulate.mjs [levels] [maze size: small|medium|large, default large]
import { Game } from '../web/js/game.js';
import { Particles } from '../web/js/particles.js';
import { DIR_LIST } from '../web/js/util.js';
import { OFFLINE_CONFIG } from '../web/js/api.js';
import { ITEMS } from '../web/js/items.js';

const audio = { play(){}, duck(){}, music: { play(){}, stop(){}, setRate(){} } };
let problems = 0;
const LEVELS = Number(process.argv[2] || 13);
const SIZE = process.argv[3] || 'large';
let frozenAt = -99;
for (const diffKey of OFFLINE_CONFIG.difficultyOrder) {
  const cfg = structuredClone(OFFLINE_CONFIG);
  const g = new Game({ config: cfg, audio, particles: new Particles(), settings: { screenShake: true, playerColor: '#fff' }, events: {} });
  // immortal bot: greedy BFS to nearest dot
  let target = null;
  const bot = { get dir() {
    const p = g.player, m = g.maze;
    if (!target || !m.dotAt(target[0], target[1])) {
      target = null;
      const q = [[p.tx, p.ty]], seen = new Set([p.ty*m.w+p.tx]);
      while (q.length) { const [x,y] = q.shift();
        if (m.dotAt(x,y)) { target = [x,y]; break; }
        for (const d of DIR_LIST) { const nx = m.wrapX(x+d.x), ny=y+d.y; const k=ny*m.w+nx;
          if (!seen.has(k) && m.walkable(nx,ny)) { seen.add(k); q.push([nx,ny]); } } }
      if (!target) return null;
    }
    const dist = m.bfs(target[0], target[1]);
    let best = null, bv = dist[p.ty*m.w+p.tx];
    for (const d of DIR_LIST) { const nx = m.wrapX(p.tx+d.x), ny = p.ty+d.y;
      if (!m.walkable(nx, ny)) continue; const v = dist[ny*m.w+nx]; if (v >= 0 && v < bv) { bv = v; best = d; } }
    return best || p.dir; } };
  g.input = bot;
  g.start(diffKey, 1, SIZE);
  let t = 0, lastLevel = 1, levelStart = 0;
  const stuck = new Map();
  const dt = 1/60;
  while (t < 60*40 && g.levelNumber <= LEVELS) {
    g.invuln = 10; g.health = g.maxHealth;
    // random items & effects to exercise code paths
    if (Math.random() < 0.002) g.collect({ item: ITEMS[Math.floor(Math.random()*ITEMS.length)], x: g.player.x, y: g.player.y });
    g.update(dt); t += dt;
    if (g.fx.freeze > 0 || g.enemies.some((e) => e.stunned > 0)) frozenAt = t;
    if (g.levelNumber !== lastLevel) { lastLevel = g.levelNumber; levelStart = t; stuck.clear(); }
    if (t - levelStart > 400) { console.log(diffKey, 'level', g.levelNumber, 'not cleared after 400s, dots left', g.maze.dotCount); problems++; break; }
    for (const e of [g.player, ...g.enemies]) {
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) { console.log('NaN', e.kind); problems++; }
    }
    // stuck detection: distance actually travelled over 5 second windows
    for (const e of g.enemies) {
      const prev = stuck.get(e.index);
      if (prev) {
        const dx = Math.abs(e.x - prev.x), dy = Math.abs(e.y - prev.y);
        if (dx < 2 && dy < 2) prev.moved += dx + dy; // ignore tunnel wraps / teleports
        prev.x = e.x; prev.y = e.y;
      } else stuck.set(e.index, { x: e.x, y: e.y, moved: 0 });
    }
    if (g.state !== 'play') frozenAt = t; // nobody moves during intros and level clears
    if (Math.round(t * 60) % 300 === 0) {
      for (const e of g.enemies) {
        const s = stuck.get(e.index);
        if (g.state === 'play' && e.state === 'active' && !e.frightened && t - frozenAt > 6 && s.moved < 0.05) {
          console.log(diffKey, 'L' + g.levelNumber, 'stuck enemy', e.kind, e.x.toFixed(2), e.y.toFixed(2));
          problems++;
        }
        s.moved = 0;
      }
    }
    if (g.state === 'gameover') { console.log('unexpected game over'); problems++; break; }
  }
  console.log(SIZE, diffKey, 'reached level', g.levelNumber, 'score', g.score, 'sim time', Math.round(t), 's');
}
console.log('problems', problems);
process.exit(problems ? 1 : 0);
