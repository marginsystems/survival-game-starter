# Ember Watch Starter

A lightweight, self-contained **Three.js + TypeScript 3D survival game starter template** built for OpenWeb Arcade and AI-assisted game authoring.

Explore a stylized low-poly alpine clearing with a real-time day/night cycle: gather wood from faceted pines and ember shards from glowing crystal boulders, stoke the central stone hearth before cold dusk falls, craft upgrades, and banish night-prowling Shadow Wisps with Ember Pulse.

## Commands

```bash
npm ci                # Install dependencies
npm run dev           # Start Vite dev server
npm run typecheck     # Run strict TypeScript typecheck
npm test              # Run pure simulation unit tests (node --test)
npm run build         # Build self-contained static bundle into dist/
npm start             # Serve dist/ via zero-dependency serve.mjs (HOST/PORT)
npm run settings      # Inspect or edit game.json (--set key=value / --reset)
```

## Controls

- **Move**: `WASD` / `Arrow Keys` (or on-screen virtual stick on touch devices)
- **Harvest / Ember Pulse**: `Space` / `E` (standing next to trees or crystals also auto-harvests)
- **Stoke Campfire**: `F` near the firepit (carrying wood into the hearth ring also auto-stokes)
- **Craft at Hearth**: `1` Upgrade Hearth (Lv.2 / Lv.3), `2` Craft Handheld Torch
- **System**: `P` / `Esc` Pause, `R` Restart, `M` Mute (also honors `?mute=1`)

## Architecture Map

- `game.json` - User-tunable starter settings (`name`, `tagline`, `accentColor`, `dayLengthSec`, `startingWood`, `coldDrain`).
- `settings.mjs` - Zero-dependency CLI helper to view or update `game.json`.
- `serve.mjs` - Zero-dependency static HTTP server for `dist/` (`HOST` / `PORT`).
- `index.html` - Full-viewport container, HUD layout, overlays, and touch controls (zero external URLs).
- `src/config.ts` - Pure config parser, hearth upgrade tiers, day/night phase helpers, and gameplay constants.
- `src/world-gen.ts` - Deterministic seeded PRNG (`createRng`) and alpine clearing layout generator (nodes + props).
- `src/sim.ts` - Pure headless survival simulation (`createSimState`, `stepSim`, harvesting, fire/warmth, wisps, crafting, debug snapshot).
- `src/textures.ts` - Procedural Canvas PBR diffuse, bump, and additive glow textures (zero external assets).
- `src/scene.ts` - Three.js stylized 3D renderer (sky dome shader, stars, terrain, animated flames, ranger, pines, crystals, wisps, particles).
- `src/audio.ts` - Procedural Web Audio synthesizer with campfire crackle and persistent mute preferences.
- `src/hud.ts` - Corner HUD controller, SVG day/night dial, upgrade buttons, toasts, and touch stick.
- `src/main.ts` - Game loop, keyboard/pointer wiring, `window.OWA?.score` reporting, and read-only `window.__GAME_DEBUG__`.
- `test/sim.test.ts` - Unit tests for pure survival mechanics.
- `test/browser-smoke.mjs` - Automated GPU Chrome playability check and 1280x720 `cover.png` capture script.

## Extension Recipes for Agents

- **Add a New Resource Type** (e.g., `berry` bushes for Hunger/Health):
  1. Add `'berry'` to `ResourceKind` in `src/world-gen.ts` and spawn bushes in `generateWorld()`.
  2. Handle `node.kind === 'berry'` inside `harvestNode()` in `src/sim.ts` (increment inventory or heal health directly).
  3. Add a mesh builder branch in `EmberScene.rebuildWorld()` in `src/scene.ts`.
- **Add a Crafting Recipe** (e.g., `3` Ember Trap or Fur Cloak):
  1. Add cost/constants to `SIM_RULES` in `src/config.ts` and state field on `PlayerState` in `src/sim.ts`.
  2. Add a pure `tryCraft*` helper in `src/sim.ts`, wire key `3` in `src/main.ts`, and add a craft pill in `index.html` + `src/hud.ts`.
- **Add Dynamic Weather** (e.g., Snowstorm / Rain):
  1. Add `weather: 'clear' | 'snow'` and timer to `SimState` in `src/sim.ts`, multiplying `coldDrain` and fire `burnRate` during storms.
  2. Add a `THREE.Points` falling snow pool and denser fog multiplier inside `EmberScene.updateAtmosphere()` in `src/scene.ts`.
- **Add Biomes or New Night Creatures**:
  1. Parameterize `SKY_KEYFRAMES` and ground texture palette in `src/scene.ts` / `src/textures.ts` by a `biome` key in `game.json`.
  2. Add a `kind: 'wisp' | 'stalker'` field to `ShadowWisp` in `src/sim.ts` with custom speed/HP/repel rules and a matching mesh builder in `src/scene.ts`.
