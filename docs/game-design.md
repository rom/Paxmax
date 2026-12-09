# Game design

## Goal and rules

* Eat every dot in the maze to clear the level. There are 12 themed
  levels, then endless mode with remixed mazes, monsters and music.
* **Power orbs** (the four big pulsing dots) frighten the enemies for a
  few seconds. Frightened enemies turn blue and flee, and you can eat
  them for 200, 400, 800, 1600, 3200 points in a chain (before the
  difficulty multiplier). The effect gets shorter on later levels.
* Touching a normal enemy costs **one heart** (two for a Golem). You are
  then briefly invulnerable. Losing all hearts costs a **life**; lives
  restart with full health. The number of hearts and lives depends on
  the difficulty.
* Extra life every 20,000 points (configurable), or from a Golden Cookie.
* Level-clear bonus: 500 points per remaining heart, plus 20 points for
  every second under the par time (150 s on a large maze, 100 s on
  medium, 60 s on small).

## Mazes

Mazes are generated from a seed, so every level is the same each time
you play it, but no maze was drawn by hand (`web/js/maze.js`):

1. The left half is a grid of cells, one tile apart with wall tiles in
   between. A ring corridor around the central ghost house is carved
   first.
2. A randomised depth-first search from the ring builds a perfect maze.
3. Crossings are opened through the centre column, and side tunnels
   that wrap around the screen are added.
4. **Braiding** removes every dead end, then extra loops are knocked out.
   A wall is only removed if no wall tile is left standing alone.
5. The left half is mirrored, the ghost house (with its door) is placed,
   and dots and the four power orbs are laid out.

Each level sets the cell grid size (`cw` × `ch`), loop density, number of
centre crossings and number of tunnels. `tools/mazecheck.mjs` checks that
every maze, at every size, is fully connected with no dead ends, and that
Pax's start and the ghost-house exit are open.

### Maze sizes

The player picks a maze size in the menu. The server's
`game.default_maze_size` sets which size new players start with. The
level definitions are written for **Large**, and the smaller sizes
shrink them (`MAZE_SIZES` in `web/js/levels.js`):

| | Small | Medium | Large |
| --- | --- | --- | --- |
| Cell grid | 4 × (`ch` − 6) | max(5, `cw` − 2) × (`ch` − 4) | `cw` × `ch` |
| Tiles (levels 1–12) | 17 × 17–21 | 21–25 × 21–25 | 25–33 × 29–33 |
| Dots per level | about 130–170 | about 220–320 | about 370–560 |
| Enemies at most | 4 | 6 | all (up to 9) |
| Tunnels / crossings at most | 1 / 1 | 2 / 2 | as designed |
| Time-bonus par | 60 s | 100 s | 150 s |

On harder difficulties the enemy cap rises by half of the extra
monsters. When the roster has to shrink, at least two ghosts are kept,
along with the level's newest monsters. Smaller mazes also get a few
more loops, so they feel open rather than cramped. The time-bonus par
shrinks with the maze, so a quick small level does not earn an outsized
bonus. High-score entries record the size they were played on.

## Levels

| # | Theme | Wall style | Ambient | New threat |
| --- | --- | --- | --- | --- |
| 1 | Neon Garden | neon tube | starfield | 3 ghosts |
| 2 | Candy Caverns | candy stripes | sprinkles | 4th ghost |
| 3 | Frozen Labyrinth | ice | snow | Spider |
| 4 | Lava Depths | solid bevel | embers | Bat |
| 5 | Toxic Swamp | glow | spores | Slime (+ Spider) |
| 6 | Cyber Grid | glow | synthwave grid | Golem |
| 7 | Haunted Manor | neon tube | mist | Wraith (+ Bat) |
| 8 | Deep Ocean | solid bevel | bubbles | crowded |
| 9 | Desert Ruins | solid bevel | sandstorm | Golem + Wraith |
| 10 | Starlight Void | glow | warp stars | 8 enemies |
| 11 | Clockwork Castle | neon tube | gears | 8 enemies |
| 12 | Rainbow Finale | rainbow (hue cycling) | aurora | all 9 |
| 13+ | Endless remix | random | random | 4 ghosts + 3–5 monsters |

Enemy speed rises with each level. The difficulty's `extra_monsters`
adds random monsters, or removes monsters and then ghosts when negative,
always keeping at least two enemies. A player may start on any level
they have reached on that difficulty (`allow_level_select`).

## Enemies

All walking enemies move from tile centre to tile centre and choose a
direction only at a centre. They never turn back except when their mode
changes, as in the arcade classics. Enemies alternate between *scatter*
(heading for their home corner) and *chase*, on a 7/20/7/20/5/20/5/∞
second schedule. Scatter phases are shorter at higher aggression.
Easier difficulties also make enemies take random turns now and then.

| Enemy | Behaviour |
| --- | --- |
| **Ember** (red ghost) | Targets your tile. Speeds up when under 20% of the dots are left. |
| **Bloom** (pink ghost) | Targets 4 tiles ahead of you, to ambush. |
| **Frost** (cyan ghost) | Targets the point that mirrors Ember through the spot 2 tiles ahead of you, to flank. |
| **Moss** (orange ghost) | Chases from far away and retreats to its corner when close. |
| **Skitter** (spider) | Fast. Wanders, then hunts by shortest path within 8 tiles. Drops webs that slow you to 40%. |
| **Flutter** (bat) | Flies through walls, steering smoothly towards you on a wavy path. |
| **Gloop** (slime) | Slow, but always takes the shortest path. Leaves slime that slows you. |
| **Rumble** (golem) | Slow, shortest path, hits for 2 hearts. Power orbs only stun it; a Star Lollipop can smash it. |
| **Phantom** (wraith) | Fades out every 7–12 s and reappears 5–11 tiles from you. Harmless while faded. |

Eaten enemies return to the ghost house as eyes, then come back out.

## Items: fruits, candy and cookies

Bonus items appear at random spots every 14–24 s (scaled by
`item_frequency`). A level's signature fruit also appears below the
house after 30% and 70% of the dots are eaten. Items last 12 s and blink
before they vanish. Rarer and stronger items unlock on later levels.

| Item | Kind | Points | Effect |
| --- | --- | --- | --- |
| Cherries, Strawberry, Orange | fruit | 100 / 300 / 500 | – |
| Apple, Grapes | fruit | 700 / 1000 | – |
| Watermelon, Pineapple | fruit | 2000 / 3000 | – |
| Golden Pear | fruit | 5000 | rare |
| Banana | fruit | 200 | Speed ×1.45 for 8 s |
| Fire Chili | fruit | 400 | Speed ×1.45 for 12 s |
| Sour Lemon | fruit | 250 | Enemies at half speed for 8 s |
| Heart Candy | candy | 100 | +1 heart |
| Star Lollipop | candy | 500 | Invincible rainbow mode for 8 s: smash anything you touch |
| Candy Cane | candy | 300 | Dot magnet (3-tile radius) for 10 s |
| Shield Gumdrop | candy | 300 | Bubble shield that absorbs one hit and stuns the attacker |
| Ice Peppermint | candy | 400 | Freezes every enemy for 5 s |
| Chocolate Bar | candy | 300 | Double points for 15 s |
| Bomb Bonbon | candy | 500 | Blasts every active enemy home (200 points each) |
| Cotton Candy | candy | 250 | Enemies flee from you for 8 s (not edible) |
| Choc-Chip Cookie | cookie | 500 | +1 heart |
| Golden Cookie | cookie | 1000 | Extra life |
| Fortune Cookie | cookie | 300 | Random power, with a fortune message |
| Vacuum Donut | cookie | 400 | Instantly eats every dot within 6 tiles |
| Cupcake | cookie | 1500 | Full health |
| Gingerbread Decoy | cookie | 300 | Leaves a decoy that enemies chase for 8 s |
| Star Cookie | cookie | 500 | Works like a power orb |
| Time Macaron | cookie | 600 | Enemies at 55% speed for 10 s |

Active timed effects appear in the bottom HUD bar as icons with circular
countdown rings.

## Difficulty levels

| | Super Easy | Easy | Normal | Hard | Super Hard | Insane |
| --- | --- | --- | --- | --- | --- | --- |
| Lives | 5 | 4 | 3 | 3 | 2 | 1 |
| Hearts | 5 | 4 | 3 | 2 | 2 | 1 |
| Enemy speed | 0.55 | 0.70 | 0.85 | 0.95 | 1.04 | 1.15 |
| Power orb (s) | 12 | 9 | 7 | 5 | 3.5 | 2 |
| Score multiplier | ×0.5 | ×0.75 | ×1 | ×1.5 | ×2 | ×3 |
| Item frequency | 1.7 | 1.35 | 1 | 0.8 | 0.65 | 0.5 |
| Extra monsters | −2 | −1 | 0 | +1 | +2 | +3 |
| Aggression | 0.25 | 0.45 | 0.7 | 0.85 | 0.95 | 1 |

Every value can be changed, and new presets added, in the `game.difficulties`
section of the config file. High scores are kept separately per difficulty.

## Audio

* **Music**: each level has a song spec (tempo 96–160 BPM, a key, a scale,
  a 4-chord progression, lead and bass instruments, a drum pattern such
  as four-on-the-floor, rock, breakbeat, shuffle, half-time, waltz or
  march, and optional arpeggio and pad layers). The sequencer composes
  an 8-bar loop from it. The title screen has its own song. Music speeds
  up slightly when under 15% of the dots are left, and is muffled while
  enemies are frightened, during star mode and while paused.
* **Sound effects**: chomp, power orb, eating an enemy (pitch rises with
  the chain), item pickup, power-up, heal, extra life, hit, shield break,
  death, freeze, bomb, slow-down, web, teleport, level start and clear,
  game over, new high score, and menu sounds.

## Settings

Key bindings (two keys per action: move, pause, mute, fullscreen), music
and effects volume and on/off, glow quality, particle quality, screen
shake, reduce flashing (an accessibility option), CRT scanlines, FPS
counter, touch controls (auto/on/off), menu colour theme (six themes),
maze theme (per level, or one fixed theme), Pax's colour, and the ghost
palette (classic, neon, pastel or colour-blind friendly). Settings are
stored in the browser's `localStorage`.
