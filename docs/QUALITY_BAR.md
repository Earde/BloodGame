# BloodGame — Quality Bar & Feature Definition of Done (Loop v3.5)

Every feature built by an agent in BloodGame must satisfy **all 8 pillars** below before entering the **Quad-Critic** gate. Nothing ships "bare bones" or "placeholder-only — polish later."

## The 8 Pillars of a Complete Feature

### 1. Blood-First Simulation, Reuse & Determinism (`sim/`)
- **Single source of truth:** All game rules, physics, timers, collisions, camera math, state machines, and event triggers live in `sim/` (Blood -> `wasm32-unknown-unknown`).
- **Reuse-first & thin slices:** Reuse `sim.core` primitives (`math`, `clock`, `collision`, `destructible`, `interactable`, `identity`, `cursor`, `abi`) and place feature logic in isolated `sim/game/slices/<name>/` modules — never bloat `sim/game/world/world.blood`.
- **Zero gameplay logic in TypeScript:** `web/` only reads flat buffers, projects transforms/colors/events to Three.js & Web Audio, and forwards raw input bits & WebRTC packets.
- **Deterministic & allocation-free:** Fixed-timestep logic produces identical results across runs with the same seed and enforces `@budget(max_heap_allocs: 0)` on hot multiplayer tick + snapshot write/apply paths.
- **Clean edge cases:** Covered by sibling `*_tests.blood` unit tests (e.g., `sim/game/slices/<name>/<name>_tests.blood`, `sim/game/world/world_tests.blood`).

### 2. P2P Multiplayer Sync (`web/src/engine/net.ts` + Snapshot ABI)
- Every player-visible state change rides the compact Two-Tier ABI (`sim/core/abi.blood` ↔ `web/src/engine/abi.ts`, `sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`).
- Stale/out-of-order/NaN packets remain rejected; snapshot size stays compact.
- Real 2-tab WebRTC E2E verification (`web/tests/verify-p2p.mjs`) confirms Host/Client convergence within `perf-budgets.json` thresholds (`posError < 0.75 m`, `yawError < 0.08 rad`).

### 3. Stylized PBR Visual Craft (`docs/ART_BIBLE.md`)
- Matches the **"Vice Coast Golden Hour"** Stylized PBR direction: chamfered silhouettes, clear material contrast (matte vs clearcoat vs chrome vs emissive), warm key light + cool cobalt shadow fill, crisp grounding (`minY` flush at contact surface).
- Assets follow `.agents/skills/bloodgame-art-asset/SKILL.md`, live in `assets/scripts/slices/<name>/` reusing `assets/scripts/lib/`, pass Khronos `gltf-validator`, and respect `assets/asset-budgets.json`.
- Respects `low`, `medium`, and `high` graphics presets (`docs/PERFORMANCE_BUDGETS.md`).

### 4. Physical Feedback & Juice
- **Camera dynamics:** Speed/impact-aware FOV, lag, tilt, or shake computed in Blood (`sim/game/world/camera.blood`).
- **Motion & animation transitions:** Smooth easing/damping (`ease_in_quad`, `ease_out_cubic`), recoil/lean, turning wheels — never instant pops.
- **Particles & VFX:** Impact sparks, dust/smoke, water spray, muzzle flashes, debris, or glow/trails aligned with physical causes (never raw circular blob sprites).

### 5. Web Audio SFX Hooks
- No feature ships completely silent.
- `sim/game/world/` emits deterministic audio/FX event counters and continuous parameters via the WASM ABI.
- `web/src/slices/<name>/` maps them onto `web/src/engine/audio-synth.ts` (zero double-SFX on Client; mute-safe headless telemetry check).

### 6. Clean, Legible HUD / UI
- Intentional Vice Coast aesthetic in `web/src/app/hud.ts` + `web/index.html`, crisp contrast over bright day & dark night frames, unobstructed framing around the hero subject/playfield, responsive at `1280×720` and smaller viewports.

### 7. Feature Verification Pack
Every feature adds or updates:
- **Native Blood unit tests** (`sim/core/*_tests.blood`, `sim/game/slices/<name>/*_tests.blood`, `sim/game/world/world_tests.blood`).
- **Auto-discovered Playwright scenario** in `web/tests/scenarios/<NN>-<slug>.mjs` producing:
  - `01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (6 labeled frames), `05-baseline-compare.png` (when baseline exists), and `report.json` (`assertDeltaGreater`, audio telemetry, budget checks, 0 errors).

### 8. Living World Depth & Systemic Interactivity (`docs/LIVING_WORLD.md`)
- **Zero static playable props**, **zero fake unenterable buildings**, **unique NPC identity**, **hybrid P2P world sync**, **reactive combat/interaction/UI lifecycles** appropriate to the feature archetype, and **state-transition proof** in `04-filmstrip.png` + `report.json`.

## Quick Checklist Before Invoking Quad Critics

- [ ] `docs/features/<slug>.md` is complete (incl. Reuse-First Audit & Living World Depth Matrix)
- [ ] All `.glb` assets passed the **Stage 1.5 HDRI Studio Turntable Gate** before Stage 2
- [ ] `npm --prefix web run map` updated `docs/CODEBASE_MAP.json` (structural-only, fresh)
- [ ] `pwsh -File verify.ps1` exited `0` (all **14 steps** green, incl. `verify-architecture.mjs`, `test-verify-architecture.mjs`, `blood lint --dead --entry=sim.root sim`, `verify-resources.mjs`)
- [ ] `low` and `high` preset behavior verified
- [ ] All PNGs (turntables, lookdev AOV/calibration, solo, P2P, scenario filmstrip) exist in `web/test-artifacts/`
- [ ] No weakened budgets, skipped tests, silenced lints, or `@ts-ignore` hacks
