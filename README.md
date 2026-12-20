# cube_game

A phone-first 3D cube-dodging runner (in the spirit of classic iOS cube runner games): bank a low-flying ship through an endless field of cubes. 2026-12-19 sprint day.

## Run
```
npm install
npm run build        # writes dist/cube_game.html, one self-contained page
# open dist/cube_game.html in a browser (or serve the repo and open index.html for the unbundled source)
```

## Test
```
npm test             # CI runs the same thing
```

## Deployed
- Day snapshot: `2026-12-19 - Cube Game` (frozen; never edited), public
- Living version: `live/Cube Game.html` (updated by every later change)

## Play
- Hold the left or right side of the screen to bank (keys: ← → or A D; P pauses). Tilt steering is optional and falls back to touch where motion is blocked.
- Graze cubes for close-call points; chained close calls multiply up to ×5.
- Each level is faster, denser and re-coloured. Level 2 adds a wall slalom, level 3 a winding corridor, then they alternate.

## Layout
- `index.html`: UI shell and styles (system fonts only)
- `game/sim.js`: pure game rules; every tunable lives in `CONFIG`
- `game/main.js`: three.js rendering, input, synthesized audio, UI (`PALETTES`, `VIEW`)
- `vendor/three.module.min.js`: three.js r170, vendored (MIT, `vendor/THREE_LICENSE.txt`)
- `scripts/build_single.mjs`: inlines everything into one page for snapshots

## Ship a sprint day
Set `project` in `sprint.config.json`, then freeze the day's page:
```
npm run build
node scripts/snapshot.mjs dist/cube_game.html            # this repo's config has "public": true
```
Commit `snapshots/` and merge the PR to `main` the same day, before midnight ET: the index's nightly refresh reads only `main`. Then prove it landed from an index_engine checkout: `python tools/check_day.py leftbrain847/cube_game --project "Cube Game" --public` must say `OK`.

After the day, changes refresh the living version instead (never a new snapshot):
```
npm run build && node scripts/snapshot.mjs dist/cube_game.html --live
```
