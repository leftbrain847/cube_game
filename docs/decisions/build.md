# Single-file build (2026-12-19)

Snapshots and the living version are one frozen file, so `scripts/build_single.mjs` bundles `game/main.js` (with sim.js and the vendored three.js) via esbuild and inlines it into `index.html`. No CDN, no web fonts, no relative loads; `tests/build.test.mjs` enforces it. esbuild is pinned at 0.28.2 (0.24.x has advisory GHSA-67mh-4wv8-2f99).
