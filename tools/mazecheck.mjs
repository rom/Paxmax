// Generates many mazes (including every built-in level) and verifies that
// each is fully connected and has no dead ends. Run: node tools/mazecheck.mjs
import { Maze } from '../web/js/maze.js';
import { getLevel, MAZE_SIZE_ORDER } from '../web/js/levels.js';

let bad = 0, count = 0;
const check = (opts, label) => {
  const problems = new Maze(opts).validate();
  count++;
  if (problems.length) {
    bad++;
    console.error(label, problems.slice(0, 5));
  }
};
for (const size of MAZE_SIZE_ORDER)
  for (let n = 1; n <= 40; n++) {
    const d = getLevel(n, null, size);
    check({ seed: d.seed, cw: d.cw, ch: d.ch, loops: d.loops, extraCrossings: d.crossings, tunnels: d.tunnels }, `${size} level ${n}`);
  }
for (let seed = 1; seed <= 300; seed++)
  for (const [cw, ch] of [[4, 8], [4, 10], [5, 11], [6, 13], [7, 15], [8, 16]])
    check({ seed, cw, ch, loops: (seed % 5) / 4, extraCrossings: 2, tunnels: 1 + (seed % 2) }, `seed ${seed} ${cw}x${ch}`);
console.log(`${count} mazes checked, ${bad} with problems`);
process.exit(bad ? 1 : 0);
