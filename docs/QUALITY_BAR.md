# BloodGame — Quality Bar & Feature Definition of Done

Every feature built by an agent in BloodGame must satisfy **all 8 pillars** below before it can enter the Triple-Critic gate. Nothing ships "bare bones" or "placeholder-only — polish later."

## The 8 Pillars of a Complete Feature

### 1. Blood-First Simulation & Determinism (`sim/`)
- **Single source of truth:** All game rules, physics, timers, collisions, camera math, state machines, and event triggers live in `sim/` (Blood -> `wasm32-unknown-unknown`).
- **Zero gameplay logic in TypeScript:** `web/` only reads flat buffers, projects transforms/colors/events to Three.js & Web Audio, and forwards raw input bits & WebRTC packets.
- **Deterministic & allocation-free:** Fixed-timestep logic produces identical results across runs with the same seed and enforces `@budget(max_heap_allocs: 0)` on hot multiplayer tick + snapshot write/apply paths.
- **Clean edge cases:** Clamping, collision recovery, reset behavior, invalid inputs, and boundary conditions are handled explicitly in Blood and covered by `sim/sim_tests.blood`.

### 2. P2P Multiplayer Sync (`net.ts` + Snapshot ABI)
- Every player-visible state change (movement, action state, vehicle occupancy, projectiles/FX state, ownership) is cleanly represented in the binary snapshot/wire ABI in `sim/sim.blood`.
- Stale/out-of-order packets remain rejected; snapshot size stays compact.
- Real 2-tab WebRTC E2E verification (`web/tests/verify-p2p.mjs`) confirms Host/Client convergence within `perf-budgets.json` thresholds (`posError < 0.75 m`, `yawError < 0.08 rad`).

### 3. Stylized PBR Visual Craft (`docs/ART_BIBLE.md`)
- Matches the **"Vice Coast Golden Hour"** Stylized PBR direction: chamfered silhouettes, clear material contrast (matte vs clearcoat vs chrome vs emissive), warm key light + cool cobalt shadow fill, crisp grounding (`minY` flush at contact surface).
- Assets follow `.agents/skills/bloodgame-art-asset/SKILL.md`, pass Khronos `gltf-validator`, and respect `assets/asset-budgets.json`.
- Respects `low`, `medium`, and `high` graphics presets (`docs/PERFORMANCE_BUDGETS.md`) — stays crisp and legible even on `low` without shadows or post-processing.

### 4. Physical Feedback & Juice
A feature must never feel stiff, static, or weightless:
- **Camera dynamics:** Subtle FOV/lag/tilt/shake or framing adjustments appropriate to speed, impact, or action state (computed in Blood).
- **Motion & animation transitions:** Anticipation, smooth easing/damping, recoil/suspension lean, turning wheels, or character pose transitions — never instant teleporting pops.
- **Particles & VFX:** Impact sparks, tire dust/smoke, skid marks, boost flames, muzzle/ability flashes, or contact feedback aligned with the feature's physical cause.

### 5. Web Audio SFX Hooks
- No feature ships completely silent.
- `sim/sim.blood` emits deterministic audio/FX event triggers or continuous telemetry parameters (e.g., engine RPM/speed, tire slip intensity, collision impulse, horn/boost/interact/footstep events) via the WASM ABI.
- `web/` maps those hooks cleanly to a lightweight Web Audio API synthesizer / CC0 SFX player (zero gameplay logic in TS; handles browser autoplay unlock gracefully and exposes mute toggle).
- Headless verification asserts that the expected audio hook/event telemetry fires cleanly during the scenario (since headless Chromium runs without audible speakers).

### 6. Clean, Legible HUD / UI
- Intentional styling matching the Vice Coast theme (crisp typography, translucent dark glass backing with clean hierarchy, high contrast against both bright sky and dark asphalt).
- Shows only relevant player feedback for the feature (clear prompts, meters, status indicators, graphics preset selector) without cluttering or blocking the hero car/character.
- Responsive at `1280×720` and smaller viewports.

### 7. Feature Verification Pack
Every feature adds or updates:
- **Native Blood unit tests** in `sim/sim_tests.blood` covering happy path, determinism, edge cases, snapshot round-trip, and `@budget(max_heap_allocs: 0)` where hot loops change.
- **Auto-discovered Playwright scenario** in `web/tests/scenarios/<NN>-<slug>.mjs` producing:
  - `01-hero-3quarter.png` (beauty angle showing Stylized PBR materials, silhouette, and lighting)
  - `02-closeup-detail.png` (grounding, tire/prop contact, material close-up)
  - `03-overview.png` (spatial readability, street layout, collision bounds, multi-entity framing)
  - `04-filmstrip.png` (**6-frame labeled contact sheet** demonstrating the feature's motion, transitions, VFX, and feedback across time)
  - `05-baseline-compare.png` (automatic side-by-side comparison vs `web/test-baselines/` when a baseline exists)
  - `report.json` (telemetry, canvas stats, budget checks, audio-event assertions, error counts = 0).

### 8. Living World Depth & Systemic Interactivity (`docs/LIVING_WORLD.md`)
- **Zero static playable props:** Every prop responds to the world clock/environment and player actions (e.g., off by day / on at night, shootable & rammable, physical fall, sparks/flicker, automatic repair cooldown).
- **Zero fake buildings ever:** Any building placed anywhere must be 100% enterable and interactive; horizons use ocean, beach, palms, rocks, hills, and sky — never hollow facade boxes.
- **Unique identity:** NPCs carry distinct 3D models, archetypes, and reactive states — never soulless clones.
- **Hybrid P2P world sync:** Dynamic states ride the compact binary `state` snapshot; discrete world events ride the reliable `control` channel.
- **State-transition proof:** The 6-frame Playwright filmstrip + telemetry must prove real lifecycle transitions (not static poses).

## Quick Checklist Before Invoking Triple Critics

- [ ] `docs/features/<slug>.md` is complete (incl. Living World Depth Matrix) and up to date
- [ ] All `.glb` assets visually passed the **Stage 1.5 HDRI Studio Turntable Gate** before coding
- [ ] Shared `POOL_CAP` constants, single Client SFX path (zero double-SFX), zero static polish props, and zero-alloc `renderFrame()` checked
- [ ] `pwsh -File verify.ps1` exited `0` (all 12 steps green)
- [ ] Both `high` and `low` preset behavior checked (once presets exist)
- [ ] All PNGs (incl. state-transition filmstrip & turntables) exist in `web/test-artifacts/` and are ready for independent review
- [ ] No weakened budgets, skipped tests, silenced lints, or `ts-ignore` hacks
