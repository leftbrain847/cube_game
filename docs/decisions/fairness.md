# Field fairness (2026-12-19)

- Scatter rows keep a hidden open lane that sweeps between random targets 14-38 units away and never follows the ship. An earlier version pulled the lane toward the ship, which let a player who never steered survive ~15 s (once 95 s).
- Every 4-7 scatter rows a cube lands on the ship's current line, so flying straight crashes within seconds (tested on 30 seeds).
- Wall openings and corridor turns never shift more than the ship can cover at that level's speed (tested), and a look-ahead autopilot clears levels 2-5 patterns.
- Knobs: `CONFIG.field.lane`, `CONFIG.field.blocker`, `CONFIG.patterns`.
